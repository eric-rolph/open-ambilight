import type { ClaimStamp } from './executors';
import { priorityNames, type PriorityClass } from './playbackRules';
import type { Attribute, Instruction } from './tracking';

/** A single tracked playback's effect at the mixer, before master level,
 * programmer overrides, motor limits and the output encoder. Steps and
 * slots are one-based. Pixel samples are linear RGB in 0–255, levels are
 * fractions, angles are in degrees, blades are normalized travel. */
export type ClaimValue = number | string | number[] | null;
export type ClaimRecord = {
  attr: Attribute;
  lane: Attribute;
  slot: number;
  step: number;
  sourceStep: number;
  sourceAttr: Attribute;
  fromStep?: number;
  assertStep?: number;
  phase?: 'attack' | 'release';
  /** The outgoing handover was interrupted at this emitter. The numeric
   * sample is a level, or linear RGB ratios before rescaling to the peak. */
  frozen?: number | number[];
  action?: ClaimStamp['action'];
  owner?: Instruction['owner'];
  kind?: Instruction['kind'];
  protected?: boolean;
  priority: number;
  priorityClass: PriorityClass;
  mode: 'htp' | 'hard' | 'ltp' | 'snap';
  at: number;
  serial: number;
  /** mix is the local transition clock. weight is the actual takeover
   * fraction. HTP keeps its dimmer bid separate from lower-stack coverage. */
  mix: number;
  weight: number;
  envelope: number;
  master: number;
  bid?: number;
  from?: number | string;
  to?: number | string;
  before: ClaimValue;
  after: ClaimValue;
  status: 'winner' | 'blend' | 'overridden' | 'inactive' | 'excluded' | 'tie';
  reason: string;
};
export type ClaimTrace = { cell: number; claims: ClaimRecord[] };

// The mixer already sorted these low to high. Explain its actual tie break
// instead of sorting again (which can also lose the exceptional cell order).
function precedence(upper: ClaimRecord, lower: ClaimRecord) {
  const tier = upper.priorityClass;
  if (tier !== lower.priorityClass) return priorityNames[tier] + ' priority';
  if (tier !== 'htp' && tier !== 'super' && tier !== 'swap' && upper.priority !== lower.priority)
    return 'higher priority P' + upper.priority;
  if (Math.round((upper.at - lower.at) * 1e7)) return 'later claim';
  if (upper.serial !== lower.serial) return 'later action at the same time';
  if (upper.slot !== lower.slot) return 'higher slot at equal priority and time';
  return 'cell override';
}

function action(r: ClaimRecord) {
  if (r.action === 'raised') return 'Master raised';
  if (r.action === 'assert') return 'Playback Assert';
  if (r.action === 'reclaim') return 'Targeted Assert';
  if (r.assertStep !== undefined) return 'Assert on step ' + r.assertStep;
  return '';
}

function describe(rows: ClaimRecord[]) {
  const htp = rows.filter(r => r.mode === 'htp');
  // The largest dimmer bid and the strongest envelope may belong to
  // different playbacks. Even a losing bid can mask the underlying level.
  const peak = Math.max(...htp.map(r => r.bid!));
  const cover = Math.max(...htp.map(r => r.weight));
  const brightest = htp.filter(r => r.bid === peak);
  const masks = htp.filter(r => r.weight === cover);
  let override: ClaimRecord | undefined, fade: ClaimRecord | undefined;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    const parts = [action(r)];
    if (r.phase === 'release' || r.to === undefined) parts.push('Releasing');
    if (r.phase === 'attack') parts.push('Attack');
    if (r.frozen !== undefined) parts.push('Interrupted fade');
    if (r.sourceAttr !== r.attr) parts.push('Fixture-wide move');
    if (r.mode === 'hard') parts.push('Hard LTP from zero');
    if (r.mode === 'snap') parts.push(r.from !== undefined && r.from !== r.to && r.after === r.from
      ? 'Holding prior wheel position' : 'Wheel engaged');
    if (r.mode === 'htp') {
      const best = r.bid === peak;
      const masksBase = r.weight === cover && masks.length === 1;
      parts.push(best ? (brightest.length > 1 ? 'Equal HTP bids' : 'Highest HTP bid') :
        'Lower HTP bid than playback ' + brightest[0].slot);
      if (!best && masksBase) parts.push('Sets the fade over the lower level');
      r.status = !best ? (masksBase ? 'blend' : 'overridden') :
        brightest.length > 1 ? 'tie' : cover < 1 || fade ? 'blend' : 'winner';
    } else {
      const lower = rows[i-1]?.mode === 'htp' ? brightest[0] : rows[i-1];
      const full = r.weight === 1;
      r.status = full && !fade ? 'winner' : 'blend';
      if (!override && lower) parts.push(precedence(r, lower));
      if (!full && !override) parts.push('Blends over ' + (lower ? 'playback ' + lower.slot : 'the base mix'));
    }
    if (override) {
      r.status = 'overridden';
      parts.push('Overridden by playback ' + override.slot + ' · ' + precedence(override, r));
    } else if (fade && r.status !== 'overridden') parts.push('Under playback ' + fade.slot + ' fade');
    if (r.mode === 'htp') {
      // Treat the HTP group as one stage, after all bids have been reported.
      if (rows[i-1]?.mode !== 'htp') {
        if (cover === 1) override = brightest[0];
        else fade = brightest[0];
      }
    } else if (r.weight === 1) override = r;
    else fade = r;
    r.reason = parts.filter(Boolean).join(' · ') || 'Only tracked claim';
  }
}

/** Explain the subset added in this pass. RGB and pose use separate calls
 * to mixClaims and neither may rewrite the other's contribution records. */
export function finishClaims(records: ClaimRecord[], start: number) {
  const active = new Map<Attribute, ClaimRecord[]>();
  for (let i = start; i < records.length; i++) {
    const r = records[i];
    if (r.status === 'inactive' || r.status === 'excluded') continue;
    const lane = active.get(r.lane);
    if (lane) lane.push(r);
    else active.set(r.lane, [r]);
  }
  for (const lane of active.values()) describe(lane);
}
