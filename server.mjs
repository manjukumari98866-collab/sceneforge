import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { downloadToFile } from './image-download.mjs';
import { createLocalFallbackScenes, getSceneCount, normalizeSceneBlueprint, parseVideoDuration } from './scene-blueprint.mjs';
import { validateReferenceImages } from './image-input.mjs';
import { getPresetAsset, getVisualTagCatalog, listVisualPresets, matchPresetVisual, safeVisualUrl } from './visual-matcher.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4189);
const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const maxBodyBytes = 6_500_000;
const maxStoryPromptCharacters = 8_000;
const maxGeminiCallsPerStory = 2;
const metricEventFields = new Map([
  ['story_prompt_submitted', 'storyPromptSubmissions'],
  ['video_preview_played', 'videoPreviewPlays'],
  ['video_completed', 'videoCompletions']
]);
const metrics = {
  pageViews: 0,
  apiHits: 0,
  storyPromptSubmissions: 0,
  storiesGenerated: 0,
  fallbackOccurrences: 0,
  videoPreviewPlays: 0,
  videoCompletions: 0
};
const rawMeasurementId = process.env.GA_MEASUREMENT_ID?.trim() || '';
const measurementId = /^G-[A-Z0-9]{5,20}$/i.test(rawMeasurementId) ? rawMeasurementId : '';

if (rawMeasurementId && !measurementId) {
  console.warn('[analytics] Invalid GA_MEASUREMENT_ID; external analytics disabled.');
}

function getOptionalAnalyticsScript() {
  if (!measurementId) return '';
  return `<script async src="https://www.googletagmanager.com/gtag/js?id=${measurementId}"></script>
  <script>
    window.dataLayer = window.dataLayer || [];
    function gtag(){window.dataLayer.push(arguments);}
    window.gtag = gtag;
    gtag('consent', 'default', {analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied'});
    gtag('js', new Date());
    gtag('config', '${measurementId}', {send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false, anonymize_ip: true});
  </script>`;
}

function getRequestPath(request) {
  try {
    return new URL(request.url, 'http://localhost').pathname;
  } catch {
    return '/unknown';
  }
}

function sendJson(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

async function readJson(request, bodyLimit = maxBodyBytes) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > bodyLimit) {
      const error = new Error('Request body is too large.');
      error.status = 413;
      throw error;
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    const error = new Error('Request body must be valid JSON.');
    error.status = 400;
    throw error;
  }
}

async function generateStoryWithFallback(prompt, durationSec, images = []) {
  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'].slice(0, maxGeminiCallsPerStory);
  const sceneCount = getSceneCount(durationSec);
  const systemPrompt = `You are an expert video director and multilingual storyteller. Turn the user's idea into a complete beginning-to-ending narrated video. Preserve the user's language and style in the narration: English for English prompts, Hindi for Hindi prompts, and natural Hinglish for Hinglish prompts. A short keyword or phrase is a story seed; expand it into a complete story without asking follow-up questions. Create exactly ${sceneCount} scenes whose visual durations add up to ${durationSec} seconds. Every scene narration must speak a distinct part of the actual story, fit its scene duration when spoken aloud, and avoid filler, skipped middle, or an early ending. Return ONLY valid JSON with exactly this shape: {"character":"fixed character look, age, outfit and identifying details","scenes":[{"scene_number":1,"narration":"complete spoken story segment in the user's language","character":"repeat the exact fixed character description","background":"detailed English visual description","visualTag":"short reusable visual category","motion":"zoom-in|zoom-out|pan-left|pan-right","durationSec":number}]}. Use sequential scene_number values, the same character identity and outfit in every scene, distinct story beats, vertical 9:16 framing, and no text, logos, watermarks, duplicate characters, or random objects. User idea: ${prompt}`;
  let lastError = 'Gemini could not generate the story.';
  let apiCallCount = 0;

  for (let index = 0; index < models.length; index++) {
    if (apiCallCount >= maxGeminiCallsPerStory) break;
    const model = models[index];
    try {
      console.info(`[story] trying ${model}`);
      apiCallCount++;
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': process.env.GEMINI_API_KEY
        },
        body: JSON.stringify({
          contents: [{ parts: [
            { text: `${systemPrompt}${images.length ? ` Use the attached reference images to guide the character appearance, outfit, setting, and visual details consistently across all scenes.` : ''}` },
            ...images.map(image => ({ inline_data: { mime_type: image.mimeType, data: image.data } }))
          ] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.8 }
        }),
        signal: AbortSignal.timeout(24_000)
      });
      let data;
      try {
        data = await response.json();
      } catch {
        lastError = `Gemini ${model} returned an invalid response.`;
        if (index < models.length - 1) continue;
        break;
      }
      if (!response.ok) {
        lastError = data?.error?.message || `Gemini request failed (${response.status}).`;
        const shouldFallback = [404, 429, 500, 502, 503, 504].includes(response.status);
        if (shouldFallback && index < models.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 800 * (index + 1)));
          continue;
        }
        return { error: lastError, status: response.status, apiCallCount };
      }

      const rawText = data?.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('')
        ?.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
      if (!rawText) {
        lastError = `Gemini ${model} returned an empty story response.`;
        if (index < models.length - 1) continue;
        break;
      }

      let blueprint;
      try {
        blueprint = normalizeSceneBlueprint(JSON.parse(rawText), durationSec);
      } catch (error) {
        lastError = `Gemini ${model} returned invalid JSON: ${error.message}`;
        if (index < models.length - 1) continue;
        break;
      }
      if (!blueprint) {
        lastError = `Gemini ${model} returned an incomplete scene blueprint.`;
        if (index < models.length - 1) continue;
        break;
      }

      console.info(`[story] generated ${sceneCount} scenes with ${model}`);
      return { ...blueprint, model, apiCallCount };
    } catch (error) {
      lastError = error.name === 'TimeoutError' || error.name === 'AbortError'
        ? `Gemini ${model} timed out.`
        : error.message || 'Gemini network request failed.';
      if (index < models.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 800 * (index + 1)));
        continue;
      }
    }
  }

  return { error: `All Gemini fallback models failed. ${lastError}`, status: 503, apiCallCount };
}

function runFfmpeg(ffmpegPath, args) {
  return new Promise((resolve, reject) => {
    const process = spawn(ffmpegPath, args, { stdio: 'ignore' });
    process.on('error', reject);
    process.on('close', code => code === 0 ? resolve() : reject(new Error(`FFmpeg exited (${code})`)));
  });
}

async function exportMp4(scenes) {
  let ffmpegPath = 'ffmpeg';
  try { const ffmpegStatic = await import('ffmpeg-static'); ffmpegPath = ffmpegStatic.default || ffmpegStatic; } catch {}

  const workDir = await mkdtemp(path.join(os.tmpdir(), 'sceneforge-'));
  const output = path.join(workDir, 'sceneforge.mp4');
  try {
    const parts = [];
    for (let index = 0; index < scenes.length; index++) {
      const scene = scenes[index];
      const durationSec = Math.min(60, Math.max(0.5, Number(scene.durationSec) || 2.5));
      const frameCount = Math.ceil(durationSec * 30);
      const imagePath = path.join(workDir, `scene-${index + 1}${scene.imageUrl.endsWith('.svg') ? '.svg' : '.jpg'}`);
      const clipPath = path.join(workDir, `clip-${index + 1}.mp4`);
      try {
        if (scene.imageUrl.startsWith('/presets/')) {
          const presetPath = path.join(directory, 'public', 'presets', path.basename(scene.imageUrl));
          await writeFile(imagePath, await readFile(presetPath));
        } else if (scene.imageUrl.startsWith('data:image/')) {
          const encoded = scene.imageUrl.match(/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+=*)$/);
          if (!encoded) throw new Error('Custom scene image must be a JPEG, PNG, or WebP data URL.');
          await writeFile(imagePath, Buffer.from(encoded[1], 'base64'));
        } else {
          await downloadToFile(scene.imageUrl, imagePath);
        }
        const motionFilter = {
          'zoom-in': `zoompan=z='min(zoom+0.0015,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frameCount}:s=2160x3840:fps=30`,
          'zoom-out': `zoompan=z='max(1.12-on*0.0015,1)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frameCount}:s=2160x3840:fps=30`,
          'pan-left': `zoompan=z='1.12':x='(iw-iw/zoom)*(1-on/${frameCount})':y='ih/2-(ih/zoom/2)':d=${frameCount}:s=2160x3840:fps=30`,
          'pan-right': `zoompan=z='1.12':x='(iw-iw/zoom)*on/${frameCount}':y='ih/2-(ih/zoom/2)':d=${frameCount}:s=2160x3840:fps=30`
        }[scene.motion] || `zoompan=z='min(zoom+0.0015,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frameCount}:s=2160x3840:fps=30`;
        await runFfmpeg(ffmpegPath, [
          '-y', '-loop', '1', '-i', imagePath,
          '-vf', `scale=2160:3840:force_original_aspect_ratio=increase,crop=2160:3840,${motionFilter},format=yuv420p`,
          '-t', String(durationSec), '-r', '30', '-an', '-preset', 'veryfast', clipPath
        ]);
      } catch (error) {
        if (error.status !== 422) throw error;
        console.warn(`[export] scene ${index + 1} image unavailable; using a clean background`);
        await runFfmpeg(ffmpegPath, [
          '-y', '-f', 'lavfi', '-i', `color=c=0x273449:s=2160x3840:r=30:d=${durationSec}`,
          '-vf', 'format=yuv420p', '-t', String(durationSec), '-r', '30', '-an', '-preset', 'veryfast', clipPath
        ]);
      }
      parts.push(`file '${clipPath.replace(/'/g, "'\\''")}'`);
    }

    const listPath = path.join(workDir, 'clips.txt');
    await writeFile(listPath, parts.join('\n'));
    await runFfmpeg(ffmpegPath, ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', output]);
    return { workDir, output };
  } catch (error) {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

function enrichBuiltScenes(blueprint, durationSec, storyKey) {
  const scenes = blueprint.scenes.map((scene, index) => {
    const visualTag = scene.visualTag || scene.background || scene.image_prompt || `scene-${index + 1}`;
    const preset = matchPresetVisual(scene.background || visualTag, visualTag, { storyKey });
    return {
      ...scene,
      character: blueprint.character,
      visualTag,
      motion: ['zoom-in', 'zoom-out', 'pan-left', 'pan-right'].includes(scene.motion) ? scene.motion : preset?.motion || 'zoom-in',
      durationSec: Number(scene.durationSec) || durationSec / blueprint.scenes.length,
      imageUrl: safeVisualUrl(preset?.url),
      presetId: preset?.id || 'dreamscape',
      visualMatchStrong: Boolean(preset?.strongMatch),
      visualSource: 'local-preset',
      customImageUrl: ''
    };
  });
  return { character: blueprint.character, scenes, durationSec };
}

async function handleRequest(request, response) {
  const requestUrl = new URL(request.url, 'http://localhost');
  const pathname = requestUrl.pathname;

  if (request.method === 'POST' && pathname === '/api/metrics/event') {
    try {
      const { event, metadata = {} } = await readJson(request, 4_096);
      if (!metricEventFields.has(event) || !metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        sendJson(response, 400, { error: 'Unsupported analytics event.' });
        return;
      }
      metrics[metricEventFields.get(event)]++;
      sendJson(response, 202, { success: true });
    } catch (error) {
      sendJson(response, error.status || 400, { error: error.message || 'Invalid analytics event.' });
    }
    return;
  }

  if (request.method === 'GET' && pathname === '/api/health') {
    sendJson(response, 200, {
      success: true,
      status: 'ok',
      uptimeSec: Math.floor(process.uptime()),
      timestamp: new Date().toISOString()
    });
    return;
  }

  if (request.method === 'GET' && pathname === '/api/metrics') {
    sendJson(response, 200, {
      success: true,
      uptimeSec: Math.floor(process.uptime()),
      counters: { ...metrics }
    });
    return;
  }

  if (request.method === 'GET' && pathname === '/api/scene-image') {
    const prompt = requestUrl.searchParams.get('prompt') || '';
    if (!prompt.trim() || prompt.length > 1800) {
      response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Invalid scene prompt.');
      return;
    }

    const startedAt = Date.now();
    let preset = matchPresetVisual(prompt.trim(), prompt.trim());
    let image;
    try {
      image = await getPresetAsset(decodeURIComponent(path.basename(preset.url)));
    } catch (error) {
      console.warn(`[image] matched preset unavailable; using safe fallback: ${error.message}`);
      preset = matchPresetVisual('', '');
      try {
        image = await getPresetAsset(decodeURIComponent(path.basename(preset.url)));
      } catch (fallbackError) {
        sendJson(response, 503, { error: `No local scene image is available. ${fallbackError.message}` });
        return;
      }
    }
    response.writeHead(200, {
      'Content-Type': image.contentType,
      'Content-Length': image.body.length,
      'Cache-Control': 'public, max-age=3600',
      'X-SceneForge-Fallback': preset.id === 'dreamscape' ? 'true' : 'false',
      'X-KathaAI-Fallback': preset.id === 'dreamscape' ? 'true' : 'false'
    });
    response.end(image.body);
    console.info(`[image] local preset ${preset.id} in ${Date.now() - startedAt}ms`);
    return;
  }

  if (request.method === 'POST' && (pathname === '/api/generate-story' || pathname === '/api/build-scenes')) {
    try {
      const startedAt = Date.now();
      console.info('[story] generation request started');
      const { prompt: rawPrompt, durationSec: requestedDuration, images: requestedImages } = await readJson(request);
      const prompt = typeof rawPrompt === 'string' ? rawPrompt.trim() : '';
      const durationSec = parseVideoDuration(requestedDuration || 10);
      const images = validateReferenceImages(requestedImages);
      if (!prompt || prompt.length > maxStoryPromptCharacters) {
        sendJson(response, 400, { error: `Enter a story idea of 1 to ${maxStoryPromptCharacters} characters.` });
        return;
      }
      if (!images) {
        sendJson(response, 400, { error: 'Attach up to 3 JPG, PNG, or WebP images. Each image must be under 1.5 MB after resizing.' });
        return;
      }
      if (!durationSec) {
        sendJson(response, 400, { error: 'Choose a supported video duration: 10s, 30s, 1m, 2m, or 5m.' });
        return;
      }
      const storyKey = createHash('sha256')
        .update(`${prompt.toLowerCase()}\n${durationSec}`)
        .digest('hex');

      if (!process.env.GEMINI_API_KEY) {
        const fallbackBlueprint = createLocalFallbackScenes(prompt, durationSec);
        console.info('[story] Gemini key missing; using local fallback');
        const built = enrichBuiltScenes(fallbackBlueprint, durationSec, storyKey);
        metrics.storiesGenerated++;
        metrics.fallbackOccurrences++;
        sendJson(response, 200, { success: true, ...built, durationSec, model: 'local-fallback', apiCallCount: 0, ...(images.length ? { warning: 'Local fallback cannot inspect the attached reference images.' } : {}) });
        return;
      }

      const result = await generateStoryWithFallback(prompt, durationSec, images);
      if (result.error) {
        const fallbackBlueprint = createLocalFallbackScenes(prompt.trim(), durationSec);
        console.warn(`[story] Gemini unavailable after ${Date.now() - startedAt}ms; using local fallback`);
        const built = enrichBuiltScenes(fallbackBlueprint, durationSec, storyKey);
        metrics.storiesGenerated++;
        metrics.fallbackOccurrences++;
        sendJson(response, 200, { success: true, ...built, durationSec, model: 'local-fallback', apiCallCount: result.apiCallCount, warning: images.length ? `${result.error} Local fallback cannot inspect attached images.` : result.error });
        return;
      }
      console.info(`[story] request completed in ${Date.now() - startedAt}ms`);
      const built = enrichBuiltScenes(result, durationSec, storyKey);
      metrics.storiesGenerated++;
      sendJson(response, 200, { success: true, ...built, durationSec, model: result.model, apiCallCount: result.apiCallCount });
    } catch (error) {
      console.error(`[story] request failed (${error.status || 502}): ${error.message || 'Unknown error'}`);
      sendJson(response, error.status || 502, { error: error.message || 'Failed to generate story from Gemini.' });
    }
    return;
  }

  if (request.method === 'POST' && pathname === '/api/export-mp4') {
    try {
      const { scenes } = await readJson(request);
      if (!Array.isArray(scenes) || scenes.length < 1 || scenes.length > 20) {
        sendJson(response, 400, { error: 'Invalid scenes data. Provide between 1 and 20 scenes.' });
        return;
      }

      for (const scene of scenes) {
        if (!safeVisualUrl(scene.imageUrl, '')) {
          sendJson(response, 400, { error: 'Each scene must have a local preset, image URL, or supported custom image.' });
          return;
        }
      }

      const result = await exportMp4(scenes);
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ success: true, videoUrl: `http://localhost:${port}/api/video?file=${encodeURIComponent(result.output)}` }));
    } catch (error) {
      sendJson(response, 500, { error: error.message || 'Failed to export video.' });
    }
    return;
  }

  if (request.method === 'POST' && pathname === '/api/export-video') {
    try {
      console.info('[export] MP4 export started');
      const { scenes } = await readJson(request);
      if (!Array.isArray(scenes) || scenes.length < 1 || scenes.length > 20 || scenes.some(scene => !safeVisualUrl(scene?.imageUrl, ''))) {
        sendJson(response, 400, { error: 'Valid one-to-twenty-scene data is required.' });
        return;
      }

      const result = await exportMp4(scenes);
      const mp4 = await readFile(result.output);
      response.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Disposition': 'attachment; filename="sceneforge-video.mp4"', 'Content-Length': mp4.length });
      response.end(mp4);
      await rm(result.workDir, { recursive: true, force: true }).catch(() => {});
      console.info('[export] MP4 export completed');
    } catch (error) {
      console.error(`[export] MP4 export failed: ${error.message}`);
      sendJson(response, 500, { error: error.message || 'MP4 export failed.' });
    }
    return;
  }

  if (request.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    try {
      const html = await readFile(path.join(directory, 'index.html'));
      metrics.pageViews++;
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(html.toString().replace('<!-- SCENEFORGE_OPTIONAL_ANALYTICS -->', getOptionalAnalyticsScript()));
    } catch {
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Could not load the app.');
    }
    return;
  }

  if (request.method === 'GET' && pathname === '/api/presets') {
    try {
      const presets = listVisualPresets();
      sendJson(response, 200, { success: true, presets });
    } catch (error) {
      sendJson(response, 500, { error: error.message || 'Failed to list presets.' });
    }
    return;
  }

  if (request.method === 'GET' && pathname === '/api/visual-tags') {
    try {
      sendJson(response, 200, { success: true, tags: getVisualTagCatalog() });
    } catch (error) {
      sendJson(response, 500, { error: error.message || 'Failed to load visual tag catalog.' });
    }
    return;
  }

  if (request.method === 'GET' && pathname === '/api/preset-asset-plan') {
    try {
      const assetPlan = await readFile(path.join(directory, 'public', 'presets', 'kathaai-65-asset-plan.json'));
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="kathaai-65-asset-plan.json"',
        'Content-Length': assetPlan.length,
        'Cache-Control': 'public, max-age=3600'
      });
      response.end(assetPlan);
    } catch (error) {
      sendJson(response, 500, { error: error.message || 'Failed to load the visual asset plan.' });
    }
    return;
  }

  if (request.method === 'POST' && pathname === '/api/match-preset-visual') {
    try {
      const { background = '', visualTag = '', storyKey = '' } = await readJson(request);
      if (typeof background !== 'string' || background.length > 1800
        || typeof visualTag !== 'string' || visualTag.length > 180
        || typeof storyKey !== 'string' || storyKey.length > 128) {
        sendJson(response, 400, { error: 'Background, visualTag, or storyKey is invalid.' });
        return;
      }
      const preset = matchPresetVisual(background, visualTag, { storyKey });
      sendJson(response, 200, { success: true, preset });
    } catch (error) {
      sendJson(response, 500, { error: error.message || 'Visual matching failed.' });
    }
    return;
  }

  if (request.method === 'GET' && pathname.startsWith('/presets/')) {
    const match = pathname.match(/^\/presets\/([a-z0-9][a-z0-9-]*\.(?:svg|png|jpe?g|webp))$/i);
    if (!match) {
      response.writeHead(404, { 'Content-Type': 'text/plain' });
      response.end('Preset not found.');
      return;
    }
    try {
      const asset = await getPresetAsset(match[1]);
      response.writeHead(200, {
        'Content-Type': asset.contentType,
        'Content-Length': asset.body.length,
        'Cache-Control': 'public, max-age=86400, immutable',
        'X-Content-Type-Options': 'nosniff'
      });
      response.end(asset.body);
    } catch (error) {
      const status = error.status || 500;
      response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end(status === 404 ? 'Preset not found.' : 'Could not load preset.');
    }
    return;
  }

  response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end('Not found.');
}

const server = createServer((request, response) => {
  const requestPath = getRequestPath(request);
  if (requestPath.startsWith('/api/')) metrics.apiHits++;
  response.on('error', error => {
    console.error(`[http] response error for ${request.method} ${requestPath}: ${error.message}`);
  });
  void handleRequest(request, response).catch(error => {
    console.error(`[http] request failed for ${request.method} ${requestPath}: ${error.stack || error.message}`);
    if (response.destroyed || response.writableEnded) return;
    if (response.headersSent) {
      response.destroy(error);
      return;
    }
    sendJson(response, error.status || 500, { error: 'The server could not complete this request. Please try again.' });
  });
});

server.on('clientError', (error, socket) => {
  console.warn(`[http] invalid client request: ${error.message}`);
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
});

server.listen(port, host, () => {
  const healthHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  console.info(`[server] SceneForge ready on ${host}:${port} (PID ${process.pid})`);
  console.info(`[server] Health check: http://${healthHost}:${port}/api/health`);
});
server.on('error', error => {
  console.error(`[server] Could not start on ${host}:${port}: ${error.message}`);
  process.exitCode = 1;
});

const keepAliveLog = setInterval(() => {
  console.info(`[server] keep-alive: listening on ${host}:${port}; uptime ${Math.floor(process.uptime())}s`);
}, 5 * 60_000);
keepAliveLog.unref();

process.on('unhandledRejection', reason => {
  console.error(`[process] unhandled promise rejection: ${reason instanceof Error ? reason.stack : String(reason)}`);
});

let handlingUncaughtException = false;
process.on('uncaughtException', error => {
  console.error('[process] uncaught exception; closing the server safely:', error.stack || error.message);
  if (handlingUncaughtException) return;
  handlingUncaughtException = true;
  clearInterval(keepAliveLog);
  server.close(() => {
    process.exitCode = 1;
  });
  const shutdownTimeout = setTimeout(() => server.closeAllConnections(), 10_000);
  shutdownTimeout.unref();
});