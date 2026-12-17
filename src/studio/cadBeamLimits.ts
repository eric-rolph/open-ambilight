import { zoomMotor, type beamRig } from './cadBeam';
import type { BeamKey } from './cadBeamFollow';
import { solveWidthKeys, poseAlongPath, type WidthKey } from './cadBeamWidthFollow';
import { lensDiameters, zoomDemand } from './cadBeamPace';
import type { Aim } from './heads';

export type LensWindow = {
  secondsFromGo: number;
  limitDegPerSecond: number;
  minDiameter: number;
  maxDiameter: number;
};

/** Suggest an interval for a single width edit. Hold neighbouring DMX
 * targets fixed, intersect their forward/backward travel with the profile
 * stops, and round *inwards* to whole steps of the actual mode. The full
 * optics and speed check still runs on every returned proposal. */
export function lensWindow(
  rig: ReturnType<typeof beamRig>,
  id: string,
  path: readonly BeamKey[],
  widths: readonly WidthKey[],
  optics: Aim,
  index: number,
  rate: number,
): LensWindow {
  const lane = solveWidthKeys(rig, id, path, widths, optics);
  if (zoomDemand(lane, rate).over)
    throw Error('Fit the widths to the zoom limit or edit the highlighted moves first.');
  const selected = lane[index];
  if (!selected) throw Error('Choose a width mark first.');
  const { start, end, last } = zoomMotor(rig.heads.get(id)!.f);
  const origin = Math.min(start, end),
    step = Math.abs(end - start) / last;
  let lo = 0,
    hi = last;
  for (const other of [lane[index - 1], lane[index + 1]]) {
    if (!other) continue;
    const travel = Math.abs(selected.time - other.time) * rate;
    lo = Math.max(lo, Math.ceil((other.value - travel - origin - 1e-10) / step));
    hi = Math.min(hi, Math.floor((other.value + travel - origin + 1e-10) / step));
  }
  const pose = poseAlongPath(rig, id, path, selected.time);
  const current = Math.round((selected.value - origin) / step);
  if (!Number.isFinite(current) || lo > current || hi < current)
    throw Error('Review the selected zoom step and lens limit.');
  const { minDiameter, maxDiameter } = lensDiameters(
    rig,
    id,
    { ...optics, ...pose },
    origin + lo * step,
    origin + hi * step,
    selected.value,
  );
  return {
    secondsFromGo: selected.time,
    limitDegPerSecond: rate,
    minDiameter: Math.min(widths[index].diameter, minDiameter),
    maxDiameter: Math.max(widths[index].diameter, maxDiameter),
  };
}
