import type { Aim } from './heads';
import type { ClaimTrace } from './claimTrace';
import type { ExecutorFrame } from './executors';
import type { PoseTiming } from './transition';

// One optional read-only tap at the fixture under inspection. Store only
// numbers or copies, never references to the reusable frame or cue objects.
export type FadeProbe = { cell:number; level?:number; color?:number; lane?:'up'|'down'|'together' };
export type MixStep = {
  slot?: number;
  step?: number;
  mode: ExecutorFrame['blend'];
  mix: number;
  level: number;
  motion: boolean;
  rgb:number[];
  pose?:Aim;
};
export type RenderProbe = ClaimTrace & {
  /** Optional whole-rig audit. Physical targets by fixture ordinal before
   * the motor drive. NaN means release to the encoder's narrow endpoint. */
  zoomTargets?: Float64Array;
  fixture:string;
  fade:FadeProbe;
  timing?:{position:number;beam:number;detail?:PoseTiming};
  main?:number[];
  mainPose?:Aim;
  layers:MixStep[];
  claimed?:number[];
  gain?:number[];
  marked?:Aim;
  goal?:Aim;
  lyrics?:boolean;
  programmer?:boolean;
  pickup?:boolean;
};

export function sampleCell(buffer:Uint8Array | Float64Array, cell:number, gain=1) {
  const i=(cell-1)*3;
  return [buffer[i]*gain,buffer[i+1]*gain,buffer[i+2]*gain];
}

// Snapshot both native blades and the body before subsequent bus overlays.
export function samplePose(aim?:Aim) {
  return aim && { ...aim, native: aim.native && { ...aim.native } };
}
