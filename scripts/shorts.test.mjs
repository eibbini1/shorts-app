import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, loadStages, parseArgs, run, EXIT_REVIEW_DECLINED } from './shorts.mjs';

const config = loadStages();
const silent = () => {};
const okExec = (calls) => (cmd, args) => { calls.push([cmd, ...args]); return { status: 0 }; };

test('every stage command in stages.json points at an existing script', async () => {
  const { existsSync } = await import('node:fs');
  for (const lane of Object.values(config.lanes)) {
    for (const st of lane.stages) {
      for (const tok of st.cmd) if (/^scripts\//.test(tok)) assert.ok(existsSync(new URL(`../${tok}`, import.meta.url)), tok);
    }
  }
});

test('ai lane with a scenario skips drafting and fills the scenario path', () => {
  const steps = buildPlan(config, parseArgs(['run', '--scenario', 'drafts/generated/x.local-scenario.json']));
  assert.equal(steps.find((s) => s.id === 'plan').skipped, 'scenario supplied');
  assert.deepEqual(steps.find((s) => s.id === 'preflight').argv.slice(-1), ['drafts/generated/x.local-scenario.json']);
});

test('ai lane needs a scenario or an idea; --from/--to are validated', () => {
  assert.throws(() => buildPlan(config, parseArgs(['run'])), /scenario/);
  assert.throws(() => buildPlan(config, parseArgs(['run', '--scenario', 's', '--from', 'nope'])), /--from/);
  const steps = buildPlan(config, parseArgs(['run', '--scenario', 's', '--from', 'render', '--to', 'render']));
  assert.deepEqual(steps.map((s) => s.id), ['render']);
});

test('attended: a declined review gate stops the run with exit 10 and runs nothing after it', async () => {
  const calls = [];
  const code = await run(parseArgs(['run', '--scenario', 's.json', '--dry-run']), { exec: okExec(calls), prompt: async () => false, log: silent });
  assert.equal(code, 0); // dry-run never asks
  const real = parseArgs(['run', '--scenario', 's.json', '--from', 'first-frames']);
  const stopCode = await run(real, { exec: okExec(calls), prompt: async () => false, log: silent });
  assert.equal(stopCode, EXIT_REVIEW_DECLINED);
  assert.equal(calls.filter((c) => c.join(' ').includes('make-local-video.sh --scenario s.json')).length, 1);
});

test('unattended: review gates auto-approve and every stage runs; a failure stops the run', async () => {
  const calls = [];
  const opts = parseArgs(['run', '--scenario', 's.json', '--unattended']);
  let asked = 0;
  assert.equal(await run(opts, { exec: okExec(calls), prompt: async () => { asked++; return false; }, log: silent }), 0);
  assert.equal(asked, 0);
  assert.equal(calls.length, 5); // doctor, preflight, first-frames, render, final-review (plan skipped)
  const failing = (cmd, args) => ({ status: args.includes('scripts/preflight-short.py') ? 7 : 0 });
  assert.equal(await run(opts, { exec: failing, prompt: async () => true, log: silent }), 7);
});

test('only the plan stage may read stdin (ffmpeg would swallow review answers)', () => {
  const steps = buildPlan(config, parseArgs(['run', '--idea', 'x']));
  assert.deepEqual(steps.filter((s) => s.interactive).map((s) => s.id), ['plan']);
});

test('stock lane passes build args after -- and gate args through', () => {
  const steps = buildPlan(config, parseArgs(['run', '--lane', 'stock', '--clips', 'c', '--out', 'o.mp4', '--gate-args', '--sources S.md', '--', '--size', '1080x1920']));
  assert.deepEqual(steps[0].argv.slice(-2), ['--size', '1080x1920']);
  assert.deepEqual(steps[1].argv.slice(-2), ['--sources', 'S.md']);
});
