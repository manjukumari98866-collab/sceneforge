import assert from 'node:assert/strict';
import test from 'node:test';
import { createSceneImageService } from '../scene-image.mjs';

test('returns a clean gradient instead of a rate-limit response', async () => {
  let requests = 0;
  const getSceneImage = createSceneImageService({
    fetchImpl: async () => {
      requests++;
      return new Response('free image every 45 seconds', { status: 429, headers: { 'content-type': 'text/plain' } });
    },
    minIntervalMs: 0,
    sleep: async () => {}
  });

  const image = await getSceneImage('A girl beside a river');

  assert.equal(requests, 1);
  assert.equal(image.fallback, true);
  assert.match(image.contentType, /image\/svg\+xml/);
  assert.match(image.body.toString(), /linearGradient/);
  assert.doesNotMatch(image.body.toString(), /free image every 45 seconds/);
});

test('retries a transient provider error and accepts a valid raster image', async () => {
  let requests = 0;
  let delays = 0;
  const getSceneImage = createSceneImageService({
    fetchImpl: async () => {
      requests++;
      if (requests === 1) return new Response('temporary error', { status: 503 });
      return new Response(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]), {
        status: 200,
        headers: { 'content-type': 'image/png' }
      });
    },
    minIntervalMs: 0,
    sleep: async () => { delays++; }
  });

  const image = await getSceneImage('A crane flying at sunset');

  assert.equal(requests, 2);
  assert.equal(delays, 1);
  assert.equal(image.fallback, false);
  assert.equal(image.contentType, 'image/png');
});