import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultDirectory = fileURLToPath(new URL('../storage/learning/', import.meta.url));
const types = [
  ['overhead', /overhead|top.down/i], ['mid-air', /mid.air|floating|suspended/i],
  ['pour', /\bpour/i], ['macro-close-up', /macro|close.up/i], ['hero', /\bhero\b/i],
];
const rules = [
  ['premature-result', /bare bun|already (?:assembled|stacked|finished|cut)|premature/i,
    'Show only the starting state of this beat. Exclude items that arrive in later beats.'],
  ['invisible-check', /smoky|taste|cannot (?:tell|distinguish)|not visible/i,
    'Use only observable first-frame checks. Describe visible shape, position and contact.'],
  ['extra-subject', /extra (?:hand|finger|person)|duplicate/i,
    'State the expected subject count and keep any unused hand outside the frame.'],
];

export async function readStillAdvice(directory = process.env.STILL_LESSONS_DIR || defaultDirectory) {
  let file;
  try {
    file = await open(join(directory, 'still-rejections.jsonl'));
    const { size } = await file.stat();
    const buffer = Buffer.alloc(Math.min(size, 64 * 1024));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, size - buffer.length);
    const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n');
    if (size > buffer.length) lines.shift();
    return lines.flatMap((line) => {
      try { return [JSON.parse(line)]; } catch { return []; }
    });
  } catch {
    return [];
  } finally {
    await file?.close();
  }
}

export function stillAdviceFor(rows, text) {
  const shotType = types.find(([, pattern]) => pattern.test(text))?.[0];
  if (!shotType) return [];
  return rules.flatMap(([id, pattern, advice]) =>
    rows.some((row) => row?.shotType === shotType && typeof row.reason === 'string' && pattern.test(row.reason))
      ? [{ id, shotType, advice }] : []);
}

// Passing still prompts (storage/learning/still-recipes.jsonl, written by still_lessons.py) as structure examples
// for the planner. Clean recipes only (not auto-repaired), newest first, same shot type as the beat.
export async function readStillRecipes(directory = process.env.STILL_LESSONS_DIR || defaultDirectory) {
  let file;
  try {
    file = await open(join(directory, 'still-recipes.jsonl'));
    const text = await file.readFile('utf8');
    return text.split('\n').flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
  } catch {
    return [];
  } finally {
    await file?.close();
  }
}

export function recipesFor(rows, text, limit = 2) {
  const shotType = types.find(([, pattern]) => pattern.test(text))?.[0];
  if (!shotType) return [];
  const seen = new Set();
  return rows.filter((row) => row?.shotType === shotType && !row.repaired && typeof row.prompt === 'string')
    .reverse()
    .filter((row) => { const key = row.prompt.slice(0, 80); if (seen.has(key)) return false; seen.add(key); return true; })
    .slice(0, limit)
    .map((row) => ({ shotType, prompt: row.prompt.split('\n\nAutomatic frame correction')[0].slice(0, 420) }));
}
