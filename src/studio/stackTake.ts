import { cueDuration } from './transition';
import { triggerLabel, validateShow, type Show } from './model';

export type StackAction = 'go' | 'auto' | 'back' | 'midi';
export type StackCall = Readonly<{
  index: number;
  callNumber?: number;
  at: number;
  action: StackAction;
  name: string;
  planned: number;
}>;

const maxCalls = 4096;
const precision = 1e-6;
const seconds = (v: number) => Number(v.toFixed(6));

function cell(value: string | number): string {
  if (typeof value === 'number') return String(value);
  const text = value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  const guard = /^(?:'|\s*[=+\-@＝＋－＠]|\s*[\t\r\n])/u.test(text) ? "'" : '';
  return '"' + guard + text.replaceAll('"', '""') + '"';
}

function capturePlan(source: Show) {
  const { name, bpm, duration, cues } = validateShow(source);
  return {
    name,
    bpm,
    duration,
    cues: cues.map(({ id, name, time, fade, transition, recipes, trigger, notes, callNumber }, index) => ({
      id,
      callNumber,
      name,
      time,
      fade: cueDuration({fade, transition, recipes}),
      notes,
      trigger: index ? triggerLabel(trigger) : 'GO',
    })),
  };
}

/** One caller's rehearsal against a seekable song. The caller supplies track
 * seconds, never the stack's independent animation clock or elapsed wall time. */
export class StackTake {
  private readonly plan: ReturnType<typeof capturePlan>;
  private readonly calls: StackCall[] = [];
  private view?: readonly StackCall[];
  private missed = false;

  constructor(private readonly source: Show) {
    this.plan = capturePlan(source);
  }

  get rows(): readonly StackCall[] {
    return (this.view ??= Object.freeze(this.calls.slice()));
  }

  get full() {
    return this.calls.length >= maxCalls;
  }

  /** O(1) on the recall path. Keep finite out-of-range calls for the crew log.
   * A bad clock or target must not interrupt GO or permit a partial retiming. */
  record(index: number, trackSeconds: number, action: StackAction): boolean {
    if (this.full) return false;
    if (
      !Number.isInteger(index) ||
      !this.plan.cues[index] ||
      !Number.isFinite(trackSeconds) ||
      (action !== 'go' && action !== 'auto' && action !== 'back' && action !== 'midi')
    ) {
      this.missed = true;
      return false;
    }
    const { name, time, callNumber } = this.plan.cues[index];
    this.calls.push(Object.freeze({ index, at: trackSeconds, action, name, planned: time, ...(callNumber === undefined ? {} : {callNumber}) }));
    this.view = undefined;
    return true;
  }

  csv(): string {
    const header =
      'Show,Call,Cue,Look,Source,Planned (s),Called (s),Offset (s),Fade (s),Live stack,BPM,Duration (s),Notes,Cue ID';
    const rows = this.calls.map(({ index, at, action, name, planned }, i) => {
      const cue = this.plan.cues[index];
      return [
        this.plan.name,
        i + 1,
        cue.callNumber ?? index + 1,
        name,
        action,
        seconds(planned),
        seconds(at),
        seconds(at - planned),
        cue.fade,
        cue.trigger,
        this.plan.bpm,
        this.plan.duration,
        cue.notes,
        cue.id,
      ]
        .map(cell)
        .join(',');
    });
    return '\uFEFF' + [header, ...rows, ''].join('\r\n');
  }

  preview(): { show: Show; changed: number } {
    if (this.missed)
      throw Error('A call lacked a valid cue or track time. Export the log and record a new take.');
    if (!this.calls.length) throw Error('Record one or more GO calls against the track first.');
    const { cues, duration } = this.plan;
    const current = this.source;
    if (
      current.duration !== duration ||
      current.cues.length !== cues.length ||
      cues.some((cue, i) => cue.id !== current.cues[i].id || cue.time !== current.cues[i].time)
    )
      throw Error('The cue order, timing or song length changed. Export the log and record a new take.');

    const times = cues.map((cue) => cue.time);
    let changed = 0;
    for (const [i, call] of this.calls.entries()) {
      const { index, at, action, planned } = call;
      const last = this.calls[i - 1];
      if (action === 'back' || (last && index <= last.index))
        throw Error(
          'Call ' + (i + 1) + ' goes back or repeats a cue. Export the log or record each cue once in order.',
        );
      if (at < 0 || at >= duration || (index > 0 && at === 0))
        throw Error(
          'Cue ' +
            (index + 1) +
            ' falls outside the timeline. Call it after the start and before the track ends.',
        );
      if (last && at <= last.at)
        throw Error(
          'Call ' + (i + 1) + ' repeats or reverses track time. Record again with the song moving forward.',
        );
      // Cue 1 always anchors the track at zero. Ignore floating point noise
      // from converting a playhead fraction back to song seconds.
      if (index && Math.abs(at - planned) >= precision) {
        times[index] = at;
        changed++;
      }
    }

    // Check after placing every call. Adjacent cues can move together across
    // an old start time as long as the final order remains strictly increasing.
    for (let i = 1; i < times.length; i++) {
      if (times[i] <= times[i - 1])
        throw Error(
          'Cues ' +
            i +
            ' and ' +
            (i + 1) +
            ' collide or cross. Rehearse both in order or keep skipped cues clear.',
        );
    }
    if (!changed)
      throw Error('No timing changes. Cue 1 stays at zero. Call a later cue at a different track time.');

    // Preserve current fader settings and independent playback step timings,
    // even if an in-memory step shares a cue object with the main timeline.
    const show = structuredClone(current);
    show.cues = show.cues.map((cue, i) => ({ ...cue, time: times[i] }));
    return { show: validateShow(show), changed };
  }
}
