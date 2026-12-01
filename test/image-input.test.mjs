import assert from 'node:assert/strict';
import test from 'node:test';
import { validateReferenceImages } from '../image-input.mjs';

test('accepts a bounded list of supported reference images', () => {
  const images = [{ mimeType: 'image/jpeg', data: Buffer.from('small image').toString('base64') }];
  assert.deepEqual(validateReferenceImages(images), images);
});

test('rejects too many, unsupported, malformed, or oversized reference images', () => {
  const valid = { mimeType: 'image/jpeg', data: Buffer.from('image').toString('base64') };
  assert.equal(validateReferenceImages([valid, valid, valid, valid]), null);
  assert.equal(validateReferenceImages([{ mimeType: 'text/plain', data: 'aGVsbG8=' }]), null);
  assert.equal(validateReferenceImages([{ mimeType: 'image/jpeg', data: 'not base64!' }]), null);
  assert.equal(validateReferenceImages([{ mimeType: 'image/jpeg', data: Buffer.alloc(1_500_001).toString('base64') }]), null);
});