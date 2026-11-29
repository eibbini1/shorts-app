// The opt-in job gate (STUDIO_JOB_GATE=1) over real HTTP: absent by default, present with one local slot when on,
// and a missing flag never changes the owner state payload.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const OWNER = 'owner-secret-token';
const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close((e) => e ? reject(e) : resolve(port)); });
});

function setupRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-gate-it-'));
  for (const dir of ['scripts', 'storage/studio-sessions', 'studio/dist', 'outputs', 'drafts/generated']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  }
  for (const file of fs.readdirSync(here).filter((n) => n.endsWith('.mjs') && !n.includes('.test.'))) {
    fs.copyFileSync(path.join(here, file), path.join(root, 'scripts', file));
  }
  fs.cpSync(path.join(repo, 'src'), path.join(root, 'src'), { recursive: true });
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(root, 'node_modules'));
  fs.copyFileSync(path.join(repo, 'package.json'), path.join(root, 'package.json'));
  return root;
}

async function start(root, extraEnv = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(root, 'scripts', 'studio-server.mjs')], {
    cwd: root, stdio: 'ignore',
    env: { ...process.env, STUDIO_PORT: String(port), STUDIO_TOKEN: OWNER, STUDIO_USERS_FILE: path.join(root, 'storage', 'studio-users.json'), ...extraEnv },
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try { await fetch(base + '/api/me'); return { child, base }; } catch { /* not up yet */ }
    await sleep(150);
  }
  child.kill();
  throw new Error('studio server did not start');
}
const stop = (server) => new Promise((resolve) => {
  if (!server || server.child.exitCode !== null) return resolve();
  server.child.once('exit', resolve);
  server.child.kill();
});
const state = async (server) => (await fetch(server.base + '/api/state', { headers: { cookie: `studio_token=${OWNER}` } })).json();

test('job gate is absent by default and reports one free local slot when enabled', { timeout: 60_000 }, async () => {
  const root = setupRoot();
  let server;
  try {
    server = await start(root);
    assert.equal((await state(server)).jobGate, undefined);
    await stop(server);

    server = await start(root, { STUDIO_JOB_GATE: '1' });
    const gate = (await state(server)).jobGate;
    assert.equal(gate['local-gpu'].slots, 1);
    assert.equal(gate['local-gpu'].globalInFlight, 0);
    assert.equal(gate.hosted.globalInFlight, 0);
  } finally {
    await stop(server);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
