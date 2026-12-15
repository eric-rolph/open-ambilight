import { validateCueStack, type Cue } from './model';
import type { Attribute } from './tracking';
import { validatePolicy, type PriorityClass } from './playbackRules';

export const modes = { manual: 'Manual GO', loop: 'Loop', once: 'One shot' };
export const mixes = { htp: 'Highest (HTP)', add: 'Add', replace: 'Replace', multiply: 'Multiply' };
export type Executor = {
  id: string;
  slot: number;
  name: string;
  steps: Cue[];
  mode: keyof typeof modes;
  beat: number;
  level: number;
  attack: number;
  release: number;
  blend: keyof typeof mixes;
  motion: boolean;
  exclusive: number;
  /** When present the step stack contributes sparse moves only. */
  trackingPriority?: number;
  priorityClass?: PriorityClass;
  assertAll?: true;
  hardLtp?: true;
};
export type TakeEvent = {
  at: number;
  executor: string;
  action: 'go' | 'off' | 'level' | 'bump' | 'release' | 'assert';
  value?: number;
};
export type ClaimStamp = { at: number; serial: number };
export type InterruptedMoves = Map<
  string,
  Map<
    Attribute,
    {
      value: string | number;
      index: number;
      weight: number;
      stamp: ClaimStamp;
    }
  >
>;
export type ExecutorFrame = {
  /** Master position before attack/release, for hard LTP and HTP scaling. */
  master?: number;
  envelope?: number;
  tracking?: {
    x: Executor;
    step: number;
    prior?: number;
    origins?: InterruptedMoves;
    raised?: ClaimStamp;
    claim: (source: number, previous: boolean) => ClaimStamp;
  };
  cue: Cue;
  previous?: Cue;
  mix: number;
  level: number;
  time: number;
  cueAge: number;
  previousAge?: number;
  blend: Executor['blend'];
  motion: boolean;
};
export const pageSize = 8;
export const maxPages = 8;
export const maxTake = 8192;
export type DeskData = {
  duration: number;
  fixtures: { id: string }[];
  executors?: Executor[];
  take?: TakeEvent[];
  bpm?: number;
};
const valid = (x: unknown, min: number, max: number) =>
  typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
const text = (s: unknown) => typeof s === 'string' && s.trim() && s.length <= 128 && !/[\x00-\x1f]/.test(s);
export function validateExecutors(s: DeskData): void {
  const xs = s.executors === undefined ? [] : s.executors;
  if (!Array.isArray(xs) || xs.length > pageSize * maxPages)
    throw Error('Use up to eight pages of eight playbacks.');
  const slots = new Set<number>(),
    ids = new Set<string>(),
    fixtures = new Set(s.fixtures.map((f) => f.id));
  let total = 0;
  for (const x of xs) {
    if (
      !x ||
      !text(x.id) ||
      !text(x.name) ||
      ids.has(x.id) ||
      !Number.isInteger(x.slot) ||
      slots.has(x.slot) ||
      !valid(x.slot, 1, pageSize * maxPages) ||
      typeof x.mode !== 'string' ||
      !Object.hasOwn(modes, x.mode) ||
      typeof x.blend !== 'string' ||
      !Object.hasOwn(mixes, x.blend) ||
      !valid(x.beat, 0.125, 64) ||
      !valid(x.level, 0, 1) ||
      !valid(x.attack, 0, 30) ||
      !valid(x.release, 0, 30) ||
      (x.trackingPriority !== undefined &&
        (!Number.isInteger(x.trackingPriority) || !valid(x.trackingPriority, 0, 100))) ||
      typeof x.motion !== 'boolean' ||
      !Number.isInteger(x.exclusive) ||
      !valid(x.exclusive, 0, 8) ||
      !Array.isArray(x.steps) ||
      !x.steps.length ||
      x.steps.length > 32
    )
      throw Error('Check playback names, slots, levels, timing and stack lengths (1–32 steps).');
    total += x.steps.length;
    if (total > 256) throw Error('Use up to 256 steps across all playbacks.');
    slots.add(x.slot);
    ids.add(x.id);
    validatePolicy(x);
    validateCueStack({ cues: x.steps, fixtures: s.fixtures, duration: 86400 }, x.trackingPriority !== undefined);
    for (const cue of x.steps) {
      if (cue.marks !== undefined) throw Error('Marks belong to main cues only. Remove playback step marks.');
      if (cue.tracking !== undefined && x.trackingPriority === undefined)
        throw Error('Snapshot mode keeps tracking in main cues only. Enable playback tracking first.');
      if (Object.keys(cue.focus).some((k) => !fixtures.has(k)))
        throw Error('Playback focus refers to a missing fixture.');
    }
  }
  const events = s.take === undefined ? [] : s.take;
  if (!Array.isArray(events) || events.length > maxTake)
    throw Error('Use up to 8,192 recorded playback events.');
  let at = 0;
  for (const e of events) {
    if (
      !e ||
      !valid(e.at, at, s.duration) ||
      !ids.has(e.executor) ||
      !['go', 'off', 'level', 'bump', 'release', 'assert'].includes(e.action) ||
      (e.action === 'assert' && xs.find((x) => x.id === e.executor)?.trackingPriority === undefined) ||
      (e.action === 'level' ? !valid(e.value, 0, 1) : e.value !== undefined)
    )
      throw Error('Check the recording. Events must be ordered, in range and linked to existing playbacks.');
    at = e.at;
  }
}
export function scaleTake(take: TakeEvent[] | undefined, scale: number, duration: number) {
  return take?.map((e) => ({ ...e, at: Math.min(duration, e.at * scale) }));
}
