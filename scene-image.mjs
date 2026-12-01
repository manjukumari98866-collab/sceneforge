const fallbackImage = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 16"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#101827"/><stop offset=".52" stop-color="#34445b"/><stop offset="1" stop-color="#c27a49"/></linearGradient><radialGradient id="r"><stop stop-color="#f5cb83" stop-opacity=".7"/><stop offset="1" stop-color="#f5cb83" stop-opacity="0"/></radialGradient></defs><path fill="url(#g)" d="M0 0h9v16H0z"/><ellipse cx="4.5" cy="9" rx="5.5" ry="6" fill="url(#r)"/></svg>`);

function isRasterImage(contentType, body) {
  if (contentType.includes('image/png')) return body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (contentType.includes('image/jpeg')) return body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff;
  if (contentType.includes('image/webp')) return body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP';
  if (contentType.includes('image/gif')) return body.toString('ascii', 0, 3) === 'GIF';
  return false;
}

export function createSceneImageService({ fetchImpl = fetch, minIntervalMs = 1800, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  let queue = Promise.resolve();
  let lastRequestAt = 0;
  const cache = new Map();

  return async function getSceneImage(prompt, seed = '1') {
    const cacheKey = `${prompt}\n${seed}`;
    if (cache.has(cacheKey)) return cache.get(cacheKey);

    let releaseQueue;
    const previousRequest = queue;
    queue = new Promise(resolve => { releaseQueue = resolve; });
    await previousRequest;

    try {
      const waitMs = minIntervalMs - (Date.now() - lastRequestAt);
      if (waitMs > 0) await sleep(waitMs);
      lastRequestAt = Date.now();

      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const encodedPrompt = encodeURIComponent(`${prompt}, cinematic lighting, vertical 9:16 film frame, no text, no logos`);
          const url = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1080&height=1920&nologo=true&enhance=true&seed=${encodeURIComponent(seed)}`;
          const response = await fetchImpl(url, { signal: AbortSignal.timeout(25_000) });
          if (!response.ok) {
            const error = new Error(`Image provider returned ${response.status}`);
            error.status = response.status;
            if ([408, 429].includes(response.status)) break;
            throw error;
          }

          const body = Buffer.from(await response.arrayBuffer());
          const contentType = response.headers.get('content-type') || '';
          if (!isRasterImage(contentType, body)) break;

          const image = { body, contentType, fallback: false };
          cache.set(cacheKey, image);
          return image;
        } catch (error) {
          if (attempt === 1 || (Number.isInteger(error.status) && error.status < 500)) {
            console.warn(`Scene image request failed: ${error.message}`);
            break;
          }
        }

        if (attempt === 0) await sleep(1800);
      }

      const image = { body: fallbackImage, contentType: 'image/svg+xml; charset=utf-8', fallback: true };
      cache.set(cacheKey, image);
      return image;
    } finally {
      releaseQueue();
    }
  };
}