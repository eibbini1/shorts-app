import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readStillAdvice, stillAdviceFor } from './still-planner-advice.mjs';

test('historical advice changes only matching shot types and excludes raw ledger text', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'still-advice-'));
  try {
    const shot = 'Overhead burger build';
    assert.deepEqual(stillAdviceFor(await readStillAdvice(dir), shot), []);
    await writeFile(join(dir, 'still-rejections.jsonl'),
      'broken row\n' + JSON.stringify({ shotType: 'overhead', reason: 'bare bun missing, private story text' }) + '\nnull\n');
    const rows = await readStillAdvice(dir);
    const advised = stillAdviceFor(rows, shot);
    assert.deepEqual(advised.map(({ id, shotType }) => [id, shotType]), [['premature-result', 'overhead']]);
    assert.doesNotMatch(JSON.stringify(advised), /private story text/);
    assert.deepEqual(stillAdviceFor(rows, 'Macro shot of the crust'), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('recipesFor returns clean, newest, same-type passing prompts without correction text', async () => {
  const { recipesFor } = await import('./still-planner-advice.mjs');
  const rows = [
    { shotType: 'macro-close-up', repaired: false, prompt: 'Old macro of a crust.' },
    { shotType: 'macro-close-up', repaired: true, prompt: 'Repaired macro.\n\nAutomatic frame correction 2: x' },
    { shotType: 'overhead', repaired: false, prompt: 'Overhead plate.' },
    { shotType: 'macro-close-up', repaired: false, prompt: 'New macro of a glaze.\n\nAutomatic frame correction 2: y' },
  ];
  const found = recipesFor(rows, 'Macro close-up of the glaze', 2);
  assert.deepEqual(found.map((item) => item.prompt), ['New macro of a glaze.', 'Old macro of a crust.']);
  assert.deepEqual(recipesFor(rows, 'A wide establishing view'), []);
});
