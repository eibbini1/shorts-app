import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalLtxMotionEngine } from '../LocalLtxMotionEngine.js';
import type { MotionConditioningAsset, MotionRequest } from '../MotionEngine.js';

interface GoldenCase {
  name: string;
  seed: number;
  first: string;
  last: string | null;
  prompt: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  args: string[];
}
const golden = JSON.parse(
  readFileSync(path.resolve(process.cwd(), 'data/test-fixtures/ltx-command-golden.json'), 'utf8'),
) as { model: string; gemma: string; output: string; cases: GoldenCase[] };

describe('LocalLtxMotionEngine.buildArgs matches the live Python command', () => {
  for (const item of golden.cases) {
    it(item.name, () => {
      const engine = new LocalLtxMotionEngine({
        outputDir: '/tmp/ltx-parity-out',
        modelDir: golden.model,
        gemmaDir: golden.gemma,
        cliPath: '/bin/true',
      });
      const asset = (role: MotionConditioningAsset['role'], localPath: string) => ({
        asset: { kind: 'image' as const, role, uri: localPath, sha256: 'x' },
        localPath,
      });
      const conditioning = [asset('first-frame', item.first), ...(item.last ? [asset('last-frame', item.last)] : [])];
      const request: MotionRequest = {
        prompt: item.prompt,
        mode: item.last ? 'i2v_first_last_frame' : 'i2v_first_frame',
        width: item.width,
        height: item.height,
        fps: item.fps,
        frameCount: item.frames,
        seed: item.seed,
        audio: 'silent',
        conditioning: [],
      };
      const build = (engine as unknown as {
        buildArgs(r: MotionRequest, c: typeof conditioning, o: string): string[];
      }).buildArgs.bind(engine);
      expect(build(request, conditioning, golden.output)).toEqual(item.args);
    });
  }
});
