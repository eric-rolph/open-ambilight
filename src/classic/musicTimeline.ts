import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { clamp, cueAt, type Cue, type Show, uid, validateShow } from '../studio/model';
import { forRig } from './musicRig';

export type Score = Pick<Show, 'name' | 'duration' | 'bpm' | 'cues'>;
export function readScore(json: string): Score {
  const { name, duration, bpm, cues } = validateShow(JSON.parse(json));
  return { name, duration, bpm, cues };
}
export function writeScore(score: Score, show: Show, stage: boolean): string {
  const { name, bpm, duration, cues } = score;
  const title =
    name
      .replace(/[\x00-\x1f]/g, ' ')
      .trim()
      .slice(0, 256) || 'Classic show';
  const project = validateShow({
    ...show,
    name: title,
    bpm: clamp(bpm || 128, 40, 240),
    duration,
    cues: cues.map((c) => forRig(c, show.fixtures, stage)),
  });
  return JSON.stringify(project, null, 2);
}

export function lead(cue: Cue) {
  const i = cue.layers.findIndex((l) => /^(Lead|Gather|Hold the line)/.test(l.name));
  return Math.max(0, i);
}

export function fitScore(score: Score, duration: number): Score {
  const ratio = duration / score.duration;
  return {
    ...score,
    duration,
    cues: score.cues.map((c) => ({ ...c, time: c.time * ratio, fade: Math.min(120, c.fade * ratio) })),
  };
}

// Immutable cue replacements also invalidate the renderer's per-cue routing cache.
export class CueEditor {
  private history: Cue[][] = [];
  constructor(public score: Score) {}
  get canUndo() {
    return this.history.length > 0;
  }
  undo() {
    const cues = this.history.pop();
    if (cues) this.score = { ...this.score, cues };
  }
  private record(cues: Cue[]) {
    this.history.push(this.score.cues);
    if (this.history.length > 32) this.history.shift();
    this.score = { ...this.score, cues };
  }
  edit(i: number, mutate: (copy: Cue) => void) {
    const cues = this.score.cues.slice();
    const c = structuredClone(cues[i]);
    mutate(c);
    if (!c.name.trim() || c.name.length > 256) throw Error('Enter a cue name.');
    if (!(c.fade >= 0 && c.fade <= 120)) throw Error('Use a fade between 0 and 120 seconds.');
    if (
      !(i === 0
        ? c.time === 0
        : c.time > cues[i - 1].time && c.time < (cues[i + 1]?.time ?? this.score.duration))
    )
      throw Error('Set the start between the previous cue and the next one.');
    cues[i] = c;
    this.record(cues);
  }
  add(time: number) {
    const cues = this.score.cues.slice();
    if (cues.length >= 512) throw Error('A Studio show can have up to 512 cues.');
    if (!(time > 0 && time < this.score.duration) || cues.some((c) => Math.abs(time - c.time) < 0.01))
      throw Error('Move the playhead between cues to add a new one.');
    const index = cueAt(cues, time);
    const c = structuredClone(cues[index]);
    c.id = uid();
    c.time = time;
    c.name = 'New cue';
    c.notes = '';
    c.fade = 0;
    cues.splice(index + 1, 0, c);
    this.record(cues);
    return index + 1;
  }
  remove(i: number) {
    if (i <= 0 || i >= this.score.cues.length) throw Error('The first cue anchors the show.');
    this.record(this.score.cues.filter((_, j) => i !== j));
  }
}

// Imported projects contain lighting data only. Use the show's real duration,
// without stretching the 120s demo song over an unrelated cue sheet.
export class SilentClock {
  playing = false;
  private position = 0;
  private start = 0;
  constructor(
    readonly duration: number,
    readonly bpm: number,
  ) {}
  read(now: number, loop: boolean) {
    if (!this.playing) return this.position;
    const elapsed = this.position + Math.max(0, now - this.start) / 1000;
    if (loop) return elapsed % this.duration;
    if (elapsed >= this.duration) {
      this.playing = false;
      this.position = this.duration;
      return this.position;
    }
    return elapsed;
  }
  seek(time: number, now: number) {
    this.position = clamp(time, 0, this.duration);
    this.start = now;
  }
  play(now: number) {
    if (this.position >= this.duration) this.position = 0;
    this.start = now;
    this.playing = true;
  }
  pause(now: number, loop: boolean) {
    this.seek(this.read(now, loop), now);
    this.playing = false;
  }
  analysis(time: number) {
    const beat = (time * this.bpm) / 60;
    const count = Math.floor(beat);
    const phase = beat - count;
    const hit = Math.exp(-6 * phase);
    return {
      ...EMPTY_AUDIO_ANALYSIS,
      bpmEstimate: this.bpm,
      beatCount: count,
      barCount: Math.floor(count / 4),
      barBeat: count % 4,
      beatPhase: phase,
      kickOnset: hit,
      bass: 0.3 + 0.65 * hit,
      mid: 0.54,
      treble: 0.32,
      overall: 0.6,
      snareOnset: count % 2 ? hit : 0,
      hihatOnset: Math.exp(-8 * ((phase * 2) % 1)),
      bands5: [0.42, 0.4 + 0.5 * hit, 0.56, 0.48, 0.36] as [number, number, number, number, number],
    };
  }
}
