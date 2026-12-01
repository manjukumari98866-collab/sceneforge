import assert from 'node:assert/strict';
import test from 'node:test';
import { getPresetAsset, getVisualTagCatalog, listVisualPresets, matchPresetVisual, safeVisualUrl } from '../visual-matcher.mjs';

test('matches common backgrounds to reusable local presets', () => {
  const forest = matchPresetVisual('A quiet forest beside a river', 'woods');
  assert.equal(forest.id, 'forest');
  assert.ok(['zoom-in', 'zoom-out', 'pan-left', 'pan-right'].includes(forest.motion));
  assert.equal(matchPresetVisual('A family in their kitchen', 'home').id, 'home');
  assert.equal(matchPresetVisual('research', '').id, 'dreamscape');
  assert.equal(matchPresetVisual('An unknown scene', '').id, 'dreamscape');
  assert.ok(listVisualPresets().every(preset => preset.url.startsWith('/presets/')));
});

test('matches short Hindi and Hinglish prompts and safely falls back for unknown keywords', () => {
  assert.equal(matchPresetVisual('जंगल में नदी', '').id, 'forest');
  assert.equal(matchPresetVisual('ghar mein parivaar', '').id, 'home');
  assert.equal(matchPresetVisual('समुद्र किनारे नाव', '').id, 'coast');
  assert.equal(matchPresetVisual('xyz', '').id, 'dreamscape');
});

test('loads all planned visual tags and reports only files actually present', () => {
  const catalog = getVisualTagCatalog();
  assert.equal(catalog.length, 65);
  assert.equal(new Set(catalog.map(item => item.visualTag)).size, 65);
  assert.ok(catalog.every(item => item.filename.endsWith('.png')));
  assert.ok(catalog.every(item => item.available === Boolean(item.url)));
  const missingSheruImage = catalog.find(item => item.visualTag === 'sheru_happy_greeting');
  assert.equal(missingSheruImage.filename, 'sheru-smile-wave.png');
  assert.equal(missingSheruImage.available, false);
  const fallback = matchPresetVisual('', 'sheru_happy_greeting');
  assert.equal(fallback.id, 'dreamscape');
  assert.equal(fallback.strongMatch, false);
});

test('accepts supported visuals and rejects unsafe protocols or unknown preset files', () => {
  assert.equal(safeVisualUrl('/presets/city.svg'), '/presets/city.svg');
  assert.equal(safeVisualUrl('javascript:alert(1)', ''), '');
  assert.equal(safeVisualUrl('/presets/not-real.svg', ''), '');
  assert.equal(safeVisualUrl('data:image/jpeg;base64,Zm9v'), 'data:image/jpeg;base64,Zm9v');
});

test('looks up only existing preset assets and reuses cached file contents', async () => {
  const first = await getPresetAsset('forest.svg');
  const second = await getPresetAsset('forest.svg');
  assert.equal(first.contentType, 'image/svg+xml');
  assert.match(first.body.toString(), /<svg/);
  assert.strictEqual(second, first);
  await assert.rejects(getPresetAsset('../server.mjs'), error => error.status === 400);
  await assert.rejects(getPresetAsset('not-a-preset.svg'), error => error.status === 404);
});
