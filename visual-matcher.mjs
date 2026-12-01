import { readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const presetDirectory = fileURLToPath(new URL('./public/presets/', import.meta.url));
const assetPlanPath = path.join(presetDirectory, 'kathaai-65-asset-plan.json');
const imageTypes = new Map([
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp']
]);
const presetDefinitions = [
  { id: 'forest', label: 'Forest', keywords: ['forest', 'woods', 'tree', 'jungle', 'river', 'nature', 'mountain', 'village', 'वन', 'जंगल', 'पेड़', 'पेड़', 'नदी', 'पहाड़', 'pahad'] },
  { id: 'city', label: 'City', keywords: ['city', 'street', 'urban', 'building', 'office', 'school', 'market', 'road', 'शहर', 'सड़क', 'बाजार', 'बाज़ार', 'इमारत', 'shehar', 'shahar', 'sadak', 'bazaar'] },
  { id: 'home', label: 'Home', keywords: ['home', 'house', 'room', 'kitchen', 'family', 'bedroom', 'indoor', 'cozy', 'घर', 'कमरा', 'रसोई', 'परिवार', 'ghar', 'kamra', 'rasoi', 'parivaar'] },
  { id: 'fantasy', label: 'Fantasy', keywords: ['magic', 'fantasy', 'dragon', 'castle', 'space', 'dream', 'fairy', 'wizard', 'जादू', 'जादुई', 'ड्रैगन', 'किला', 'परी', 'सपना', 'jaadu', 'jadui', 'pari', 'sapna', 'qila'] },
  { id: 'coast', label: 'Coast', keywords: ['sea', 'ocean', 'beach', 'coast', 'boat', 'island', 'water', 'sunset', 'समुद्र', 'समुंदर', 'सागर', 'नाव', 'द्वीप', 'पानी', 'samundar', 'samandar', 'sagar', 'kashti'] },
  { id: 'dreamscape', label: 'Cinematic', keywords: [] }
];
const directoryCacheTtlMs = 15_000;
const resultCacheTtlMs = 5 * 60_000;
const contentCacheTtlMs = 60 * 60_000;
const maxMatchCacheEntries = 1_000;
const maxContentCacheEntries = 128;
const cameraMotions = ['zoom-in', 'zoom-out', 'pan-left', 'pan-right'];
const matchCache = new Map();
const contentCache = new Map();
const pendingReads = new Map();

let presetDirectoryCache = { expiresAt: 0, files: new Map() };
let assetPlanCache = null;

function readAssetPlan() {
  if (assetPlanCache) return assetPlanCache;
  try {
    const raw = requireAssetPlan();
    const parsed = JSON.parse(raw);
    assetPlanCache = Array.isArray(parsed.items) ? parsed.items : [];
  } catch (error) {
    console.warn(`[visual-matcher] Could not read preset asset plan: ${error.message}`);
    assetPlanCache = [];
  }
  return assetPlanCache;
}

function requireAssetPlan() {
  return readFileSync(assetPlanPath, 'utf8');
}

function getPresetDirectory() {
  if (presetDirectoryCache.expiresAt > Date.now()) return presetDirectoryCache.files;

  const files = new Map();
  for (const name of readdirSyncSafe()) {
    const extension = path.extname(name).toLowerCase();
    if (!imageTypes.has(extension) || !/^[a-z0-9][a-z0-9-]*\.(?:svg|png|jpe?g|webp)$/i.test(name)) continue;
    files.set(name.toLowerCase(), {
      filename: name,
      contentType: imageTypes.get(extension)
    });
  }
  const previous = presetDirectoryCache.files;
  const directoryChanged = previous.size !== files.size
    || [...files].some(([name, file]) => previous.get(name)?.filename !== file.filename);
  if (directoryChanged) {
    matchCache.clear();
    contentCache.clear();
  }
  presetDirectoryCache = { expiresAt: Date.now() + directoryCacheTtlMs, files };
  return files;
}

function readdirSyncSafe() {
  try {
    return readdirSync(presetDirectory);
  } catch (error) {
    console.error(`[visual-matcher] Could not list public/presets: ${error.message}`);
    return [];
  }
}

function normalizeText(value) {
  return typeof value === 'string'
    ? value.toLowerCase().replace(/[_-]+/g, ' ').replace(/[^\p{L}\p{M}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()
    : '';
}

function fallbackDefinition() {
  const available = getPresetDirectory();
  const preferred = ['dreamscape.svg', 'default-scene.png', 'default-scene.svg'];
  for (const filename of preferred) {
    const entry = available.get(filename);
    if (entry) {
      const definition = presetDefinitions.find(item => item.id === path.parse(filename).name);
      return {
        id: path.parse(filename).name,
        label: definition?.label || 'Safe fallback',
        url: `/presets/${encodeURIComponent(entry.filename)}`
      };
    }
  }
  const first = available.values().next().value;
  if (!first) throw new Error('No safe visual presets are available in public/presets.');
  return {
    id: path.parse(first.filename).name,
    label: 'Safe fallback',
    url: `/presets/${encodeURIComponent(first.filename)}`
  };
}

function cacheResult(key, value) {
  if (matchCache.size >= maxMatchCacheEntries) matchCache.delete(matchCache.keys().next().value);
  const result = {
    ...value,
    motion: value.motion || cameraMotions[[...key].reduce((sum, character) => sum + character.charCodeAt(0), 0) % cameraMotions.length]
  };
  matchCache.set(key, { value: result, expiresAt: Date.now() + resultCacheTtlMs });
  return result;
}

// Add new visualTags and filenames to the asset plan; a tag becomes matchable only after its image exists here.
function getAvailablePlannedVisual(text, availableFiles) {
  let best = null;
  let bestScore = 0;
  for (const item of readAssetPlan()) {
    const filename = typeof item.filename === 'string' ? item.filename.toLowerCase() : '';
    if (!availableFiles.has(filename)) continue;

    const tag = normalizeText(item.visualTag);
    const description = normalizeText(item.description);
    const prompt = normalizeText(item.prompt);
    const filenameWords = normalizeText(path.parse(filename).name);
    const matches = [tag, filenameWords, description, prompt]
      .filter(term => term.length >= 4 && text.includes(term));
    const score = matches.reduce((total, term) => total + Math.max(1, term.split(' ').length), 0);
    if (score > bestScore) {
      bestScore = score;
      const file = availableFiles.get(filename);
      best = {
        id: path.parse(filename).name,
        label: item.description || path.parse(filename).name,
        url: `/presets/${encodeURIComponent(file.filename)}`
      };
    }
  }
  return best;
}

export function listVisualPresets() {
  const available = getPresetDirectory();
  return [...available.values()].map(file => {
    const id = path.parse(file.filename).name;
    const definition = presetDefinitions.find(item => item.id === id);
    return {
      id,
      label: definition?.label || id.replace(/[-_]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase()),
      url: `/presets/${encodeURIComponent(file.filename)}`
    };
  });
}

export function getVisualTagCatalog() {
  const available = getPresetDirectory();
  return readAssetPlan().map(item => {
    const file = available.get(item.filename.toLowerCase());
    return {
      visualTag: item.visualTag,
      filename: item.filename,
      group: item.group,
      available: Boolean(file),
      url: file ? `/presets/${encodeURIComponent(file.filename)}` : null
    };
  });
}

function resultForPlannedAsset(item, file, strongMatch) {
  return {
    id: path.parse(file.filename).name,
    label: item.description || path.parse(file.filename).name,
    url: `/presets/${encodeURIComponent(file.filename)}`,
    visualTag: item.visualTag,
    strongMatch
  };
}

export function matchPresetVisual(background = '', visualTag = '', { storyKey = '' } = {}) {
  const text = normalizeText(`${background} ${visualTag}`);
  const cacheKey = `${normalizeText(storyKey)}|${text}`;
  const available = getPresetDirectory();
  const cached = matchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  if (cached) matchCache.delete(cacheKey);

  const requestedTag = normalizeText(visualTag);
  const plannedItems = readAssetPlan();
  // Exact planned tags win over broad keyword matches, but only when their local image is present.
  const exactPlanned = plannedItems.find(item =>
    normalizeText(item.visualTag) === requestedTag && available.has(item.filename.toLowerCase())
  );
  if (exactPlanned) {
    return cacheResult(cacheKey, resultForPlannedAsset(
      exactPlanned,
      available.get(exactPlanned.filename.toLowerCase()),
      true
    ));
  }
  const planned = getAvailablePlannedVisual(text, available);
  if (planned) return cacheResult(cacheKey, { ...planned, strongMatch: true });

  const words = new Set(text.split(' '));
  const generic = presetDefinitions
    .map(definition => {
      const filename = `${definition.id}.svg`;
      if (!available.has(filename)) return null;
      const score = definition.keywords.reduce((total, word) => total + (words.has(word) ? 1 : 0), 0);
      return { definition, score, file: available.get(filename) };
    })
    .filter(Boolean)
    .sort((left, right) => right.score - left.score)[0];

  if (generic?.score > 0) {
    return cacheResult(cacheKey, {
      id: generic.definition.id,
      label: generic.definition.label,
      url: `/presets/${encodeURIComponent(generic.file.filename)}`,
      strongMatch: generic.score >= 2
    });
  }
  return cacheResult(cacheKey, { ...fallbackDefinition(), strongMatch: false });
}

export function safeVisualUrl(value, fallback) {
  const safeFallback = fallback === undefined ? fallbackDefinition().url : fallback;
  if (typeof value !== 'string') return safeFallback;
  if (/^\/presets\/[a-z0-9][a-z0-9-]*\.(?:svg|png|jpe?g|webp)$/i.test(value)) {
    const filename = path.basename(value).toLowerCase();
    return getPresetDirectory().has(filename) ? `/presets/${encodeURIComponent(getPresetDirectory().get(filename).filename)}` : safeFallback;
  }
  if (/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)) return value;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : safeFallback;
  } catch {
    return safeFallback;
  }
}

export async function getPresetAsset(filename) {
  if (typeof filename !== 'string' || path.basename(filename) !== filename) {
    const error = new Error('Invalid preset filename.');
    error.status = 400;
    throw error;
  }
  const file = getPresetDirectory().get(filename.toLowerCase());
  if (!file) {
    const error = new Error('Preset not found.');
    error.status = 404;
    throw error;
  }

  const now = Date.now();
  const cached = contentCache.get(file.filename);
  if (cached && cached.expiresAt > now) return cached.value;
  if (cached) contentCache.delete(file.filename);
  if (pendingReads.has(file.filename)) return pendingReads.get(file.filename);

  const pending = readFile(path.join(presetDirectory, file.filename))
    .then(body => {
      const value = { body, contentType: file.contentType };
      if (contentCache.size >= maxContentCacheEntries) contentCache.delete(contentCache.keys().next().value);
      contentCache.set(file.filename, { value, expiresAt: Date.now() + contentCacheTtlMs });
      return value;
    })
    .catch(error => {
      if (error.code === 'ENOENT') {
        presetDirectoryCache.expiresAt = 0;
        const notFound = new Error('Preset not found.');
        notFound.status = 404;
        throw notFound;
      }
      throw error;
    })
    .finally(() => pendingReads.delete(file.filename));
  pendingReads.set(file.filename, pending);
  return pending;
}
