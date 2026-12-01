import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalFallbackScenes, getSceneCount, normalizeSceneBlueprint, parseVideoDuration, VIDEO_DURATIONS } from '../scene-blueprint.mjs';

test('fallback blueprints cover each supported duration exactly', () => {
  for (const durationSec of VIDEO_DURATIONS) {
    const blueprint = createLocalFallbackScenes('A girl helps a crane', durationSec);
    assert.equal(blueprint.scenes.length, getSceneCount(durationSec));
    assert.ok(Math.abs(blueprint.scenes.reduce((total, scene) => total + scene.durationSec, 0) - durationSec) < 0.001);
    assert.ok(blueprint.scenes.every(scene => scene.image_prompt.includes(blueprint.character)));
  }
});

test('local fallback keeps English, Hindi, and Hinglish narration aligned with prompt language', () => {
  const english = createLocalFallbackScenes('A brave traveler finds a hidden city', 10);
  const hindi = createLocalFallbackScenes('एक बहादुर यात्री को छिपा हुआ शहर मिलता है', 10);
  const hinglish = createLocalFallbackScenes('Ek bahadur yatri ko chhupa hua shehar milta hai', 10);

  assert.match(english.scenes[0].narration, /The story begins with/);
  assert.match(english.scenes[1].narration, /Our hero takes the first step/);
  assert.match(hindi.scenes[0].narration, /आज की कहानी है/);
  assert.match(hindi.scenes[1].narration, /हमारा नायक/);
  assert.match(hinglish.scenes[0].narration, /Aaj ki kahani hai/);
  assert.match(hinglish.scenes[1].narration, /Hamara hero/);
});

test('duration aliases resolve to bounded scene counts and exact total time', () => {
  const expected = new Map([['10s', [10, 4]], ['30s', [30, 6]], ['1m', [60, 10]], ['2m', [120, 15]], ['5m', [300, 20]]]);
  for (const [label, [seconds, count]] of expected) {
    assert.equal(parseVideoDuration(label), seconds);
    assert.equal(getSceneCount(seconds), count);
    const blueprint = createLocalFallbackScenes('A short adventure', seconds);
    assert.equal(blueprint.scenes.length, count);
    assert.equal(blueprint.scenes.reduce((total, scene) => total + scene.durationSec, 0), seconds);
  }
  assert.equal(parseVideoDuration('12m'), null);
});

test('normalizes Gemini blueprint duration and validates motion choices', () => {
  const result = normalizeSceneBlueprint({
    character: 'A girl in a red raincoat',
    scenes: Array.from({ length: 4 }, (_, index) => ({
      narration: `Scene ${index + 1}`,
      background: `River scene ${index + 1}`,
      motion: index === 0 ? 'invalid-motion' : 'pan-left',
      durationSec: 2
    }))
  }, 10);

  assert.ok(result);
  assert.equal(result.scenes[0].motion, 'zoom-in');
  assert.equal(result.scenes[1].motion, 'pan-left');
  assert.ok(Math.abs(result.scenes.reduce((total, scene) => total + scene.durationSec, 0) - 10) < 0.001);
  assert.ok(result.scenes.every(scene => scene.image_prompt.startsWith('A girl in a red raincoat.')));
  assert.ok(result.scenes.every(scene => scene.character === result.character && scene.visualTag === scene.background));
});

test('rejects incomplete or wrong-count Gemini blueprints', () => {
  assert.equal(normalizeSceneBlueprint({ character: 'Hero', scenes: [] }, 10), null);
  assert.equal(normalizeSceneBlueprint({ character: '', scenes: [] }, 10), null);
});

test('bounds extreme model scene durations while preserving the requested total', () => {
  const blueprint = normalizeSceneBlueprint({
    character: 'Hero',
    scenes: Array.from({ length: 4 }, () => ({
      narration: 'A story beat.',
      background: 'A quiet forest.',
      durationSec: Number.MAX_VALUE
    }))
  }, 10);
  assert.ok(blueprint);
  assert.ok(blueprint.scenes.every(scene => Number.isFinite(scene.durationSec) && scene.durationSec > 0));
  assert.equal(blueprint.scenes.reduce((sum, scene) => sum + scene.durationSec, 0), 10);
});