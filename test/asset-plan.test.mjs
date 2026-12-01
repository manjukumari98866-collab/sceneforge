import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const plan = JSON.parse(await readFile(new URL('../public/presets/kathaai-65-asset-plan.json', import.meta.url), 'utf8'));

test('Sheru Bhai batch asset plan defines 65 unique named, tagged prompts', () => {
  assert.equal(plan.items.length, 65);
  assert.equal(new Set(plan.items.map(item => item.filename)).size, 65);
  assert.equal(new Set(plan.items.map(item => item.visualTag)).size, 65);
  assert.ok(plan.items.every(item => item.filename.endsWith('.png') && item.prompt && item.description));
  assert.match(plan.characterBible, /teal kurta/);
  assert.match(plan.styleBible, /never use a flat yellow screen/);
});

test('asset plan group counts match the requested eight batches', () => {
  const expected = new Map([['A', 12], ['B', 8], ['C', 8], ['D', 7], ['E', 8], ['F', 7], ['G', 8], ['H', 7]]);
  for (const [group, count] of expected) {
    assert.equal(plan.groups.find(item => item.id === group).count, count);
    assert.equal(plan.items.filter(item => item.group === group).length, count);
  }
});
