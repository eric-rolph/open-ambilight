import { transferWall, type CadWallPlan } from './cadWall';
import type { Show } from './model';
import { bindWall } from './projectWall';
import { wallSource } from './wallCommands';

// A moved festival panel breaks the stock demo surface. Offer to carry its
// actual shot list onto the new rig, but never create a track on import alone.
export function reviseWall(source: Show, revised: Show, plan?: CadWallPlan) {
  if (source.wallScore) return transferWall(source, revised, plan);
  const implicit =
    source.name === 'Nightfall' &&
    source.fixtures.length === 400 &&
    source.fixtures[0]?.id === 'night-amphitheatre-1' &&
    wallSource(source);
  if (!implicit) return transferWall(source, revised, plan);
  const result = transferWall({ ...source, wallScore: bindWall(source, implicit) }, revised, plan);
  // The stock track is also selected by patch identity. Adding a spare
  // spotlight can retire the demo even when no panel moved.
  if (
    result.report &&
    (revised.fixtures.length !== 400 ||
      revised.name !== source.name ||
      revised.fixtures[0]?.id !== source.fixtures[0]?.id ||
      !wallSource(revised))
  )
    result.report.active = true;
  return plan ? result : { ...result, show: revised };
}
