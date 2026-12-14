import { insert, endOf } from './edl';
import { initialCuts, type Track } from './director';
import { sceneAt, type Scene, type Score } from './score';

type Mode = 'script' | 'live' | 'record';
type Revision = { json: string; time: number };

// Only explicit takes write to the list. A hold does not change the score,
// and the audio clock never stops just because the operator pressed GO.
export class Session {
  score: Score;
  readonly first: Scene[];
  mode: Mode = 'script';
  private held?: { index: number; start: number; slot?: number };
  private bank: Scene[] = [];
  private next = 0;
  private lastRecord?: Scene;
  private past: Revision[] = [];
  private future: Revision[] = [];

  constructor(readonly music: Track) {
    this.first = initialCuts(music.map);
    this.score = {
      format: 'open-ambilight/walls-1',
      scenes: structuredClone(this.first),
      mask: 0,
      mesh: false,
      mix: 100,
    };
  }
  comparison?: 'A' | 'B';
  get length() {
    return this.music.map.duration;
  }
  get canUndo() {
    return !!this.past.length;
  }
  get canRedo() {
    return !!this.future.length;
  }
  get manualSource() {
    return this.held?.slot !== undefined;
  }
  index(t: number) {
    return this.held?.index ?? sceneAt(this.score.scenes, t);
  }
  active(t: number) {
    const h = this.held;
    const item = this.score.scenes[this.index(t)];
    return h
      ? { ...item, time: h.start, slot: h.slot ?? item.slot, inPoint: h.slot ? 0 : item.inPoint }
      : item;
  }
  end(i: number) {
    return this.held ? this.length : endOf(this.score.scenes, i, this.length);
  }
  modeTo(mode: Mode, t: number) {
    const index = this.index(t);
    this.bank = [];
    this.next = 0;
    this.lastRecord = undefined;
    if (mode === 'record') {
      // GO walks the pre-record list, even as new entries are inserted.
      this.bank = structuredClone(this.score.scenes);
      this.next = (index + 1) % this.bank.length;
    }
    this.held = mode === 'live' ? { index, start: this.score.scenes[index].time } : undefined;
    this.mode = mode;
  }
  go(t: number) {
    if (this.mode === 'record') {
      this.record(t, this.bank[this.next]);
      this.next = (this.next + 1) % this.bank.length;
    } else this.take((this.index(t) + 1) % this.score.scenes.length, t);
  }
  take(index: number, t: number, slot?: number) {
    if (this.mode === 'record') {
      const cue = this.score.scenes[index];
      this.record(t, slot ? { ...cue, slot, inPoint: 0 } : cue);
    } else {
      this.mode = 'live';
      this.held = { index, start: t, slot };
    }
  }
  private record(t: number, take: Scene) {
    let cuts = this.score.scenes;
    const i = sceneAt(cuts, t);
    // Only the last take of this armed pass can be shortened by another take.
    if (this.lastRecord === cuts[i] && t >= cuts[i].time + 0.1) {
      cuts = cuts.slice();
      cuts[i] = { ...cuts[i], pinned: false };
    }
    const next = insert(cuts, t, this.length, take);
    if (cuts !== this.score.scenes) next[i] = this.score.scenes[i];
    this.change(t, () => {
      this.score.scenes = next;
    });
    this.lastRecord = next[sceneAt(next, t)];
  }
  private group = '';
  finish() {
    this.group = '';
  }
  change(t: number, edit: () => void, group = '') {
    const json = JSON.stringify(this.score);
    edit();
    if (json === JSON.stringify(this.score)) return;
    this.lastRecord = undefined;
    this.comparison = undefined;
    if (!group || group !== this.group) this.past.push({ json, time: t });
    this.group = group;
    if (this.past.length > 50) this.past.shift();
    this.future = [];
  }
  restore(t: number, redo = false, compare = false) {
    const entry = (redo ? this.future : this.past).pop();
    if (!entry) return;
    (redo ? this.past : this.future).push({ json: JSON.stringify(this.score), time: t });
    this.comparison = compare ? (redo ? 'B' : 'A') : undefined;
    this.finish();
    this.modeTo('script', t);
    this.score = JSON.parse(entry.json);
    return entry.time;
  }
}
