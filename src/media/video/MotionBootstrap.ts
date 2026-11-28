import { ConfigError } from '../../shared/errors.js';
import { LocalLtxMotionEngine } from './LocalLtxMotionEngine.js';
import { MotionEngineRegistry, type MotionEngine } from './MotionEngine.js';
import { MotionRouter, type EnginePolicy } from './MotionRouter.js';

export interface MotionBootstrapOptions {
  env?: Readonly<Record<string, string | undefined>>;
  cwd?: string;
  /** Extra engines (hosted adapters) with their routing policies; added after the local engine. */
  extra?: readonly { engine: MotionEngine; policy: EnginePolicy }[];
  /** Shadow/plan-only use: model directories are never read, so placeholders are accepted. */
  planOnly?: boolean;
}

/** Feature flag: the typed router is off unless SHORTS_MOTION_ROUTER=1. The live render path never depends on it. */
export function motionRouterEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.SHORTS_MOTION_ROUTER === '1';
}

/**
 * Builds the registry and router the Studio and CLIs can use for planning.
 * Returns null when the flag is off so callers keep the existing script path.
 */
export function createMotionRouter(options: MotionBootstrapOptions = {}): MotionRouter | null {
  const env = options.env ?? process.env;
  if (!motionRouterEnabled(env)) return null;
  const modelDir = env.SHORTS_LTX_MODEL_DIR?.trim() || (options.planOnly ? '/plan-only/ltx' : undefined);
  const gemmaDir = env.SHORTS_LTX_GEMMA_DIR?.trim() || (options.planOnly ? '/plan-only/gemma' : undefined);
  if (!modelDir || !gemmaDir) {
    throw new ConfigError('SHORTS_MOTION_ROUTER=1 requires SHORTS_LTX_MODEL_DIR and SHORTS_LTX_GEMMA_DIR.');
  }
  const registry = new MotionEngineRegistry();
  const local = new LocalLtxMotionEngine({
    outputDir: env.SHORTS_MOTION_OUTPUT_DIR?.trim() || 'storage/motion-out',
    modelDir,
    gemmaDir,
    ...(options.cwd ? { cwd: options.cwd } : {}),
  });
  registry.register(local);
  const policies: EnginePolicy[] = [
    { engineId: local.capabilities.engineId, enabled: true, privacy: 'local', priority: 0, estimatedUsdPerClip: 0 },
  ];
  for (const item of options.extra ?? []) {
    registry.register(item.engine);
    policies.push(item.policy);
  }
  return new MotionRouter(registry, policies);
}
