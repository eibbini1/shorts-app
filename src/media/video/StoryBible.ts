import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { MotionConditioningAsset, MotionEngineCapabilities } from './MotionEngine.js';
import type { ScenarioV1 } from './ScenarioV1.js';

export const STORY_BIBLE_V1_VERSION = 1 as const;

const line = z.string().trim().min(1).max(500);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/i);

export const StoryBibleCharacterSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: line,
  /** Fixed visual description reused verbatim in every shot prompt. */
  appearance: z.string().trim().min(1).max(1000),
  /** Approved reference still; only used when an engine declares reference_image support. */
  referenceUri: z.string().trim().min(1).optional(),
  referenceSha256: sha256.optional(),
}).strict();

export const StoryBibleV1Schema = z.object({
  version: z.literal(STORY_BIBLE_V1_VERSION),
  id: z.string().trim().min(1).max(64),
  style: line,
  characters: z.array(StoryBibleCharacterSchema).min(1).max(8),
  /** Approved first frame that every provider starts from; the canonical conditioning. */
  canonicalFirstFrame: z.object({ uri: z.string().trim().min(1), sha256 }).strict(),
}).strict().superRefine((bible, ctx) => {
  const seen = new Set<string>();
  bible.characters.forEach((character, index) => {
    if (seen.has(character.id)) ctx.addIssue({ code: 'custom', path: ['characters', index, 'id'], message: `duplicate character id "${character.id}"` });
    seen.add(character.id);
    if (Boolean(character.referenceUri) !== Boolean(character.referenceSha256)) {
      ctx.addIssue({ code: 'custom', path: ['characters', index], message: 'referenceUri and referenceSha256 must be given together' });
    }
  });
});

export type StoryBibleV1 = z.infer<typeof StoryBibleV1Schema>;

export function parseStoryBibleV1(raw: unknown): StoryBibleV1 {
  return StoryBibleV1Schema.parse(raw);
}

/** Stable hash: cache keys and manifests change exactly when the bible's content changes, whatever the key order. */
export function storyBibleHash(bible: StoryBibleV1): string {
  return createHash('sha256').update(canonicalJson(bible)).digest('hex');
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Text carried identically into every provider's prompt so characters read the same across engines. */
export function identityPromptPrefix(bible: StoryBibleV1): string {
  const people = bible.characters.map((character) => `${character.name}: ${character.appearance}`).join('. ');
  return `${people}. Style: ${bible.style}.`;
}

export interface ReferencePlan {
  /** Always the canonical first frame, so every engine starts from the same approved image. */
  conditioning: MotionConditioningAsset[];
  /** Character references an engine could use as extra reference images (only if it declares reference_image). */
  referencesUsable: string[];
  referencesDropped: { characterId: string; reason: string }[];
}

/**
 * Reference reuse is capability-gated: extra character references are listed as usable only for an engine whose
 * modes include reference_image. Conditioning itself stays the canonical first frame, because a mode cannot mix
 * first-frame and reference conditioning (see motionRequestIssues).
 */
export function planReferenceReuse(bible: StoryBibleV1, capabilities: MotionEngineCapabilities): ReferencePlan {
  const supportsReferences = capabilities.modes.includes('reference_image');
  const plan: ReferencePlan = {
    conditioning: [{ kind: 'image', role: 'first-frame', uri: bible.canonicalFirstFrame.uri, sha256: bible.canonicalFirstFrame.sha256 }],
    referencesUsable: [],
    referencesDropped: [],
  };
  for (const character of bible.characters) {
    if (!character.referenceUri) continue;
    if (supportsReferences) plan.referencesUsable.push(character.id);
    else plan.referencesDropped.push({ characterId: character.id, reason: `${capabilities.engineId} does not declare reference_image` });
  }
  return plan;
}

/**
 * Derives the v1 contract from what the live pipeline already writes (storyArc.protagonist / visualBible), so there is
 * one source of truth. Returns null for scenarios without a story arc (e.g. template or food scenarios).
 * The hash is recorded for manifests and cross-provider comparison; it is intentionally not part of the Python clip
 * cache identity, because that would invalidate every cached clip and the visual bible already feeds the prompt hash.
 */
export function storyBibleFromScenario(
  scenario: ScenarioV1,
  canonicalFirstFrame: { uri: string; sha256: string },
): StoryBibleV1 | null {
  const arc = (scenario as { storyArc?: { protagonist?: unknown; visualBible?: unknown } }).storyArc;
  const protagonist = typeof arc?.protagonist === 'string' ? arc.protagonist.trim() : '';
  const visualBible = typeof arc?.visualBible === 'string' ? arc.visualBible.trim() : '';
  if (!protagonist || !visualBible) return null;
  const slug = protagonist.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64) || 'protagonist';
  return parseStoryBibleV1({
    version: STORY_BIBLE_V1_VERSION,
    id: slug,
    style: (scenario.style ?? scenario.settings.look ?? 'unspecified').slice(0, 500) || 'unspecified',
    characters: [{ id: slug, name: protagonist.slice(0, 500), appearance: visualBible }],
    canonicalFirstFrame,
  });
}
