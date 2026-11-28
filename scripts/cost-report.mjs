#!/usr/bin/env node
// Read-only: GPU seconds per accepted second from Studio's take registries.
// Usage: node scripts/cost-report.mjs [workDir ...]   (default: every storage/any-local/*/motion/takes.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { localTakeReport } = await tsImport('../src/media/video/LocalTakeReport.ts', import.meta.url);
const dirs = process.argv.slice(2).length ? process.argv.slice(2).map((d) => path.resolve(d))
  : (fs.existsSync(path.join(root, 'storage/any-local')) ? fs.readdirSync(path.join(root, 'storage/any-local')).map((d) => path.join(root, 'storage/any-local', d)) : []);
const rows = [];
for (const dir of dirs) {
  const file = path.join(dir, 'motion', 'takes.json');
  if (!fs.existsSync(file)) continue;
  try { rows.push({ session: path.basename(dir), ...localTakeReport(JSON.parse(fs.readFileSync(file, 'utf8'))) }); }
  catch (error) { rows.push({ session: path.basename(dir), error: error.message }); }
}
console.log(JSON.stringify(rows, null, 2));
