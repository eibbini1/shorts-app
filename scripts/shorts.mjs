#!/usr/bin/env node
// Unified pipeline entry point. Wraps existing scripts in Studio order (see scripts/stages.json).
//   node scripts/shorts.mjs list
//   node scripts/shorts.mjs run --lane ai --idea ID [--studio ID] [--unattended] [--dry-run]
//   node scripts/shorts.mjs run --lane stock --clips DIR --out FILE [--gate-args "--clips a.mp4 ..."] -- <fast-lane-build args>
// Default is attended: review stages stop and ask. --unattended approves them and stops only on a failed stage.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const EXIT_REVIEW_DECLINED = 10;

export function loadStages(file = join(ROOT, 'scripts', 'stages.json')) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function parseArgs(argv) {
  const opts = { cmd: argv[0] || 'list', lane: 'ai', unattended: false, dryRun: false, passthrough: [] };
  const rest = argv.slice(1);
  const flags = new Map([['--lane', 'lane'], ['--scenario', 'scenario'], ['--idea', 'idea'], ['--studio', 'studio'],
    ['--answers', 'answers'], ['--model', 'model'], ['--clips', 'clips'], ['--out', 'out'], ['--from', 'from'], ['--to', 'to'],
    ['--gate-args', 'gateArgs']]);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--') { opts.passthrough = rest.slice(i + 1); break; }
    if (a === '--unattended') opts.unattended = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (flags.has(a)) {
      if (i + 1 >= rest.length) throw new Error(`${a} needs a value`);
      opts[flags.get(a)] = rest[++i];
    } else throw new Error(`Unknown option ${a}`);
  }
  return opts;
}

function fill(token, ctx) {
  return token.replace(/\{(\w+)\}/g, (_, k) => (ctx[k] === undefined ? `{${k}}` : ctx[k]));
}

// Pure: turns the stage table plus options into an ordered list of steps (no side effects).
export function buildPlan(config, opts) {
  const lane = config.lanes[opts.lane];
  if (!lane) throw new Error(`Unknown lane "${opts.lane}". Use: ${Object.keys(config.lanes).join(', ')}`);
  const ids = lane.stages.map((s) => s.id);
  const from = opts.from ? ids.indexOf(opts.from) : 0;
  const to = opts.to ? ids.indexOf(opts.to) : ids.length - 1;
  if (from < 0 || to < 0) throw new Error(`--from/--to must be one of: ${ids.join(', ')}`);
  if (from > to) throw new Error('--from comes after --to');
  const ctx = { scenario: opts.scenario, clips: opts.clips, out: opts.out };
  const steps = [];
  lane.stages.forEach((st, index) => {
    if (index < from || index > to) return;
    const step = { id: st.id, title: st.title, gate: st.gate, review: st.review, produces: st.produces, interactive: !!st.interactive, argv: [], skipped: null };
    if (st.skipIf && opts[st.skipIf]) step.skipped = `${st.skipIf} supplied`;
    let argv = st.cmd.map((t) => fill(t, ctx));
    for (const name of st.args || []) if (opts[name]) argv.push(`--${name}`, opts[name]);
    if (st.passthrough) argv = argv.concat(opts.passthrough);
    if (st.extra === 'gateArgs' && opts.gateArgs) argv = argv.concat(opts.gateArgs.split(/\s+/).filter(Boolean));
    step.argv = argv;
    steps.push(step);
  });
  if (opts.lane === 'stock' && !opts.dryRun) {
    if (!opts.clips || !opts.out) throw new Error('stock lane needs --clips DIR and --out FILE');
  }
  if (opts.scenario && !existsSync(resolve(ROOT, opts.scenario)) && !opts.dryRun) throw new Error(`Scenario file not found: ${opts.scenario}`);
  if (opts.lane === 'ai' && !opts.scenario && !opts.idea && !opts.dryRun && from === 0) {
    throw new Error('ai lane needs --scenario FILE, or --idea ID to draft one');
  }
  return steps;
}

function newestScenario(since) {
  const dir = join(ROOT, 'drafts', 'generated');
  const files = readdirSync(dir).filter((f) => f.endsWith('.local-scenario.json'))
    .map((f) => ({ f: join(dir, f), t: statSync(join(dir, f)).mtimeMs })).filter((x) => x.t >= since)
    .sort((a, b) => b.t - a.t);
  return files[0]?.f;
}

function ask(question) {
  return new Promise((res) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    let answered = false;
    rl.question(`${question} [y/N] `, (a) => { answered = true; rl.close(); res(/^y(es)?$/i.test(a.trim())); });
    rl.on('close', () => { if (!answered) res(false); });
  });
}

export async function run(opts, { exec = spawnSync, prompt = ask, log = console.log } = {}) {
  const config = loadStages();
  const steps = buildPlan(config, opts);
  const ctx = { scenario: opts.scenario, clips: opts.clips, out: opts.out };
  const record = { lane: opts.lane, unattended: opts.unattended, dryRun: opts.dryRun, startedAt: new Date().toISOString(), stages: [] };
  log(`Lane: ${config.lanes[opts.lane].title}`);
  log(opts.unattended ? 'Mode: UNATTENDED (review gates auto-approved; stops on any failed stage)' : 'Mode: attended (review gates ask)');
  let code = 0;
  for (const step of steps) {
    const argv = step.argv.map((t) => fill(t, ctx));
    const entry = { id: step.id, gate: step.gate, status: 'pending' };
    record.stages.push(entry);
    if (step.skipped) { entry.status = `skipped (${step.skipped})`; log(`- ${step.id}: skipped (${step.skipped})`); continue; }
    log(`\n== ${step.id}: ${step.title}`);
    log(`   ${argv.join(' ')}`);
    if (opts.dryRun) { entry.status = 'dry-run'; if (step.gate === 'review') log(`   [gate] ${step.review}`); continue; }
    const started = Date.now() - 1000;
    // Only interactive stages may read stdin; otherwise ffmpeg and others swallow the answers meant for review gates.
    const r = exec(argv[0], argv.slice(1), { cwd: ROOT, stdio: [step.interactive ? 'inherit' : 'ignore', 'inherit', 'inherit'] });
    if (r.status !== 0) { entry.status = `failed (${r.status})`; code = r.status || 1; log(`Stage ${step.id} failed (exit ${code}). Stopping.`); break; }
    entry.status = 'ok';
    if (step.produces === 'scenario' && !ctx.scenario) {
      ctx.scenario = newestScenario(started);
      if (!ctx.scenario) { entry.status = 'failed (no scenario produced)'; code = 3; log('No scenario file found after planning.'); break; }
      log(`   scenario: ${ctx.scenario}`);
    }
    if (step.gate === 'review') {
      if (opts.unattended) { entry.gate = 'review (auto-approved)'; log(`   [gate] auto-approved (unattended): ${step.review}`); }
      else if (!(await prompt(`[gate] ${step.review}`))) { entry.status = 'stopped at review'; code = EXIT_REVIEW_DECLINED; log(`Stopped at review gate "${step.id}". Re-run with --from ${step.id} after fixing.`); break; }
    }
  }
  record.finishedAt = new Date().toISOString();
  record.exitCode = code;
  if (!opts.dryRun) {
    const dir = join(ROOT, 'storage', 'shorts-runs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${record.startedAt.replace(/[:.]/g, '-')}.json`), JSON.stringify({ ...record, scenario: ctx.scenario }, null, 2));
  }
  return code;
}

function list() {
  const config = loadStages();
  for (const [name, lane] of Object.entries(config.lanes)) {
    console.log(`\n${name}: ${lane.title}`);
    lane.stages.forEach((s, i) => console.log(`  ${i + 1}. ${s.id.padEnd(13)} ${s.gate === 'review' ? '[review]' : '[auto]  '} ${s.title}`));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.cmd === 'list') list();
    else if (opts.cmd === 'run') process.exit(await run(opts));
    else { console.error('Usage: shorts.mjs list | run [options]'); process.exit(2); }
  } catch (e) { console.error(e.message); process.exit(2); }
}
