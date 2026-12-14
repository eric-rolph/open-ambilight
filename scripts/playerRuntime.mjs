// The portable distribution compiles this same entry point into one Node module.
import { createJiti } from 'jiti';
const runtime = await createJiti(import.meta.url).import('../src/studio/playerRuntime.ts');
export const {
  PlayerRenderer,
  unpackPlayer,
  PLAYER_LIMIT,
  PLAYER_RATE,
  buildPatch,
  parseRoutePlan,
  validateRoutePlan,
  routeCoverage,
  checkRouteHandshake,
  patchPorts,
  targetsFor,
} = runtime;
