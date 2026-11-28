// Real studio-server.mjs with SHORTS_MOTION_ROUTER=1: a render job records the router's shadow plan for a real
// tracked scenario, and the job itself still runs through the (stubbed) render script. Flag off adds nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const SCENARIO = 'drafts/generated/first-cold-night-10.local-scenario.json';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

function setupRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-shadow-'));
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  for (const f of fs.readdirSync(here)) if (f.endsWith('.mjs') && !f.includes('.test.')) fs.copyFileSync(path.join(here, f), path.join(root, 'scripts', f));
  fs.cpSync(path.join(repo, 'src'), path.join(root, 'src'), { recursive: true });
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(root, 'node_modules'));
  fs.copyFileSync(path.join(repo, 'package.json'), path.join(root, 'package.json'));
  fs.writeFileSync(path.join(root, 'scripts', 'make-local-video.sh'), '#!/usr/bin/env bash\necho stub; sleep 1; exit 1\n', { mode: 0o755 });
  fs.mkdirSync(path.join(root, 'drafts', 'generated'), { recursive: true });
  const scenarioFile = path.join(root, SCENARIO);
  fs.copyFileSync(path.join(repo, SCENARIO), scenarioFile);
  const shots = JSON.parse(fs.readFileSync(scenarioFile, 'utf8')).plan.shots.length;
  const work = path.join(root, 'storage', 'any-local', path.basename(SCENARIO, '.json'));
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'f.png'), 'frame');
  fs.writeFileSync(path.join(work, 'first-frames.json'), JSON.stringify({
    schemaVersion: 1, scenarioSha256: sha(scenarioFile), referenceManifestSha256: null,
    frames: Array.from({ length: shots }, (_, i) => ({ shot: i + 1, file: 'f.png', sha256: sha(path.join(work, 'f.png')) })) }));
  return root;
}

async function run(flag) {
  const root = setupRoot();
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(root, 'scripts', 'studio-server.mjs')], {
    cwd: root, stdio: 'ignore', env: { ...process.env, STUDIO_PORT: String(port), ...(flag ? { SHORTS_MOTION_ROUTER: '1' } : { SHORTS_MOTION_ROUTER: '' }) } });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 120; i++) { try { await fetch(base + '/api/state'); break; } catch { await sleep(150); } }
    const res = await fetch(base + '/api/render', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scenario: SCENARIO }) });
    const started = await res.json();
    assert.equal(started.status, 'running', JSON.stringify(started).slice(0, 300));
    return await (await fetch(base + '/api/state')).json();
  } finally {
    child.kill();
    // the stub render is detached and matches the Studio's own GPU-busy check, so wait for it before the next run
    for (let i = 0; i < 50 && spawnSync('pgrep', ['-f', 'scripts/make-local-video.sh']).status === 0; i++) await sleep(200);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('flag on: render job records a shadow route for a real scenario', { timeout: 60_000 }, async () => {
  const state = await run(true);
  assert.deepEqual(state.motionRoute.candidates, ['ltx-2.3-local'], JSON.stringify(state.motionRoute));
  assert.equal(state.motionRoute.size, '384x640');
  assert.equal(state.motionRoute.frames, 97);
  assert.match(state.motionRoute.storyBibleHash, /^[a-f0-9]{64}$/);
});

test('flag off: no motionRoute in the job state', { timeout: 60_000 }, async () => {
  const state = await run(false);
  assert.equal(state.motionRoute, undefined);
});
