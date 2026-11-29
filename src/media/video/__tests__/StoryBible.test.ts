import { describe, expect, it } from 'vitest';
import { LOCAL_LTX_CAPABILITIES } from '../LocalLtxMotionEngine.js';
import type { MotionEngineCapabilities } from '../MotionEngine.js';
import { readFileSync } from 'node:fs';
import { identityPromptPrefix, parseStoryBibleV1, planReferenceReuse, storyBibleFromScenario, storyBibleHash } from '../StoryBible.js';
import { parseScenarioV1 } from '../ScenarioV1.js';

const SHA = 'a'.repeat(64);
const BIBLE = {
  version: 1, id: 'crumb', style: 'warm claymation, soft key light',
  characters: [{ id: 'crumb', name: 'Crumb', appearance: 'tiny clay chef in a white hat', referenceUri: 'refs/crumb.png', referenceSha256: SHA }],
  canonicalFirstFrame: { uri: 'stills/first.png', sha256: 'b'.repeat(64) },
};

describe('StoryBible v1', () => {
  it('parses a valid bible and rejects unknown versions, duplicate ids and half-specified references', () => {
    expect(parseStoryBibleV1(BIBLE).id).toBe('crumb');
    expect(() => parseStoryBibleV1({ ...BIBLE, version: 2 })).toThrow();
    expect(() => parseStoryBibleV1({ ...BIBLE, characters: [BIBLE.characters[0], BIBLE.characters[0]] })).toThrow(/duplicate/);
    expect(() => parseStoryBibleV1({ ...BIBLE, characters: [{ id: 'x', name: 'X', appearance: 'y', referenceUri: 'r.png' }] })).toThrow(/together/);
  });

  it('hashes by content, not key order, and changes when content changes', () => {
    const a = parseStoryBibleV1(BIBLE);
    const reordered = parseStoryBibleV1({ canonicalFirstFrame: BIBLE.canonicalFirstFrame, characters: BIBLE.characters, style: BIBLE.style, id: BIBLE.id, version: 1 });
    expect(storyBibleHash(reordered)).toBe(storyBibleHash(a));
    expect(storyBibleHash(parseStoryBibleV1({ ...BIBLE, style: 'glossy 3d' }))).not.toBe(storyBibleHash(a));
  });

  it('builds the same identity prefix for every engine', () => {
    expect(identityPromptPrefix(parseStoryBibleV1(BIBLE))).toBe('Crumb: tiny clay chef in a white hat. Style: warm claymation, soft key light.');
  });

  it('drops references for engines without reference_image and lists them for engines that declare it', () => {
    const bible = parseStoryBibleV1(BIBLE);
    const local = planReferenceReuse(bible, LOCAL_LTX_CAPABILITIES);
    expect(local.conditioning).toHaveLength(1);
    expect(local.conditioning[0]).toMatchObject({ role: 'first-frame', sha256: 'b'.repeat(64) });
    expect(local.referencesUsable).toEqual([]);
    expect(local.referencesDropped[0]).toMatchObject({ characterId: 'crumb' });

    const withRefs: MotionEngineCapabilities = { ...LOCAL_LTX_CAPABILITIES, engineId: 'ref-engine', modes: [...LOCAL_LTX_CAPABILITIES.modes, 'reference_image'] };
    const hosted = planReferenceReuse(bible, withRefs);
    expect(hosted.referencesUsable).toEqual(['crumb']);
    expect(hosted.referencesDropped).toEqual([]);
  });

  it('derives the contract from a real scenario draft and is stable across runs', () => {
    const raw = JSON.parse(readFileSync('drafts/generated/first-cold-night-10.local-scenario.json', 'utf8'));
    const scenario = parseScenarioV1(raw);
    const frame = { uri: 'stills/shot-00.png', sha256: 'c'.repeat(64) };
    const bible = storyBibleFromScenario(scenario, frame);
    expect(bible).not.toBeNull();
    expect(bible!.characters[0]!.appearance).toBe(raw.storyArc.visualBible.trim());
    expect(storyBibleHash(storyBibleFromScenario(scenario, frame)!)).toBe(storyBibleHash(bible!));
    expect(storyBibleHash(storyBibleFromScenario(scenario, { ...frame, sha256: 'd'.repeat(64) })!)).not.toBe(storyBibleHash(bible!));
  });

  it('returns null when a scenario has no story arc', () => {
    const raw = JSON.parse(readFileSync('drafts/generated/first-cold-night-10.local-scenario.json', 'utf8'));
    delete raw.storyArc;
    const scenario = parseScenarioV1(raw);
    expect(storyBibleFromScenario(scenario, { uri: 'a', sha256: 'e'.repeat(64) })).toBeNull();
  });
});
