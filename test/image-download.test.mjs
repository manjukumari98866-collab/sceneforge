import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import { downloadToFile } from '../image-download.mjs';

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('retries a temporary image-provider error', async t => {
  let attempts = 0;
  const server = createServer((request, response) => {
    attempts++;
    if (attempts === 1) {
      response.writeHead(503).end('temporarily unavailable');
      return;
    }
    response.writeHead(200, { 'Content-Type': 'image/jpeg' });
    response.end(Buffer.from([0xff, 0xd8, 0xff, 0x00]));
  });
  const baseUrl = await listen(server);
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'sceneforge-test-'));
  t.after(async () => {
    await rm(workDir, { recursive: true, force: true });
    server.close();
  });

  const outputPath = path.join(workDir, 'scene.jpg');
  await downloadToFile(baseUrl, outputPath);

  assert.equal(attempts, 2);
  assert.deepEqual(await readFile(outputPath), Buffer.from([0xff, 0xd8, 0xff, 0x00]));
});

test('does not retry a permanent image-provider error', async t => {
  let attempts = 0;
  const server = createServer((request, response) => {
    attempts++;
    response.writeHead(404).end('not found');
  });
  const baseUrl = await listen(server);
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'sceneforge-test-'));
  t.after(async () => {
    await rm(workDir, { recursive: true, force: true });
    server.close();
  });

  await assert.rejects(downloadToFile(baseUrl, path.join(workDir, 'scene.jpg')), /Image download failed \(404\)/);
  assert.equal(attempts, 1);
});

test('rejects SVG fallback visuals for MP4 image input', async t => {
  const server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    response.end('<svg></svg>');
  });
  const baseUrl = await listen(server);
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'sceneforge-test-'));
  t.after(async () => {
    await rm(workDir, { recursive: true, force: true });
    server.close();
  });

  await assert.rejects(downloadToFile(baseUrl, path.join(workDir, 'scene.jpg')), error => error.status === 422);
});