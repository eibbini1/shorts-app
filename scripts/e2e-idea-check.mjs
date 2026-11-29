#!/usr/bin/env node
// End-to-end idea check with local models only: idea -> studio refiner (qwen3:8b) -> story planner -> prompt lint.
// Prints the refined brief and the saved scenario path. No media is rendered.
//   node scripts/e2e-idea-check.mjs "idea text" ID [--look night] [--seconds 10] [--model gemma-local]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createIdeaRefiner } from './studio-refine-idea.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  look: { type: 'string', default: 'custom' }, seconds: { type: 'string', default: '10' },
  model: { type: 'string', default: 'gemma-local' }, audio: { type: 'string', default: 'asmr' },
  brief: { type: 'string' }, 'save-brief': { type: 'string' } } });
const [idea, id] = positionals;
if (!idea || !id) { console.error('usage: e2e-idea-check.mjs "idea" ID'); process.exit(2); }
// --brief reuses a saved refinement so planner models can be compared on identical input.
const brief = values.brief ? JSON.parse(readFileSync(values.brief, 'utf8'))
  : await createIdeaRefiner().refine({ prompt: idea, look: values.look, seconds: values.seconds });
if (values['save-brief']) writeFileSync(values['save-brief'], JSON.stringify(brief, null, 2));
console.log(JSON.stringify({ decision: brief.decision, refinedPrompt: brief.refinedPrompt, hook: brief.hook,
  mustShow: brief.mustShow, obstacle: brief.obstacle, turn: brief.turn, ending: brief.ending,
  question: brief.question, choices: brief.choices?.length }, null, 2));
const pick = brief.decision === 'ready' ? brief : brief.choices[0];
const topic = brief.decision === 'ready' ? brief.refinedPrompt : pick.prompt;
execFileSync('node', ['scripts/story-scenario.mjs', topic, id, '--model', values.model, '--seconds', values.seconds,
  '--audio', values.audio, '--hook', pick.hook, '--must-show', pick.mustShow, '--obstacle', pick.obstacle,
  '--turn', pick.turn, '--ending', pick.ending, ...(values.look !== 'custom' ? ['--look', values.look] : [])],
  { stdio: 'inherit' });
const scenario = `drafts/generated/${id}.local-scenario.json`;
// Same order as make-local-video.sh: master-prompt refinement, then the prompt gate.
execFileSync('python3', ['scripts/refine-prompts.py', scenario, '--in-place'], { stdio: 'inherit' });
execFileSync('python3', ['scripts/prompt-lint.py', scenario], { stdio: 'inherit' });
console.log(scenario);
