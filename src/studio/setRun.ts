import { StudioAudio } from './audio';
import type { SetItem, SetList } from './setlist';
import { setCompatibility } from './setRig';
import { btn, clock, esc, opts, pad } from './ui';
import type { Show } from './model';
import { fileKey, reference } from './audioIdentity';

export { fileKey, reference, setCompatibility };
export const filesForSet = new Map<string, File>();
export function attached(item: SetItem) {
  if (!item.file) return;
  const key = fileKey(item.file);
  const file = filesForSet.get(key);
  return file && fileKey(file) === key ? file : undefined;
}
export function retainSetFiles(...lists: SetList[]) {
  const used = new Set<string>();
  for (const list of lists) for (const { file } of list.items) if (file) used.add(fileKey(file));
  for (const key of filesForSet.keys()) if (!used.has(key)) filesForSet.delete(key);
}
export function nextIn(list: SetList, index: number) {
  return list.items.findIndex((item, k) => k > index && !item.skip);
}

export async function prepareItem(item: SetItem, player: StudioAudio) {
  const file = attached(item);
  if (item.audio === 'file' && !file) throw Error('Relink music for ' + item.name + ' or choose Show clock.');
  await player.standby(item.audio, item.show.duration, item.show.bpm, item.offset, file);
  return player;
}

interface Host {
  /** Session opt-in from the set editor. Never read this from show or set JSON. */
  replayTakes?: boolean;
  install: (show: Show, player: StudioAudio) => void;
  draw: () => void;
  warn: (e: unknown) => void;
  canGo: (item: SetItem, automatic: boolean) => string;
}

/** One program deck and one standby deck. A late decode cannot take over
 * the stage. Auto-advance is triggered only by an observed natural ending. */
export class SetRun {
  private pending?: StudioAudio;
  private preparing = false;
  private busy = false;
  private error = '';
  private ended = false;
  private selection = -1;
  private current: number;
  private deck: StudioAudio;
  private started = false;
  // A silent clock has no monitor control, so carry the last audible
  // deck's preference across any number of clock-only items.
  private monitorMuted = true;
  private done = false;
  private auto = true;
  private takes = false;
  readonly issue: string;
  constructor(
    readonly list: SetList,
    index: number,
    player: StudioAudio,
    private host: Host,
  ) {
    this.current = index;
    this.deck = player;
    this.issue = setCompatibility(list);
    this.takes = host.replayTakes === true && list.items.some((it) => !it.skip && !!it.show.take?.length);
  }
  get replayTakes() {
    return this.started && !this.done && this.takes;
  }
  stopTakes() {
    if (!this.replayTakes) return;
    this.takes = false;
    this.host.draw();
  }
  get item() {
    return this.list.items[this.current];
  }
  get index() {
    return this.current;
  }
  get standby() {
    return this.selection;
  }
  get ready() {
    return !this.busy && !this.preparing && !!this.pending && !this.error;
  }
  get transition() {
    return this.error
      ? 'Check audio'
      : this.preparing
        ? 'Preparing…'
        : this.busy
          ? 'Starting…'
          : this.ended
            ? 'Holding'
            : this.auto && this.item.end === 'next' && this.selection !== -1
              ? 'Auto next'
              : 'Manual GO';
  }
  get nextItem() {
    return this.list.items[this.selection] as SetItem | undefined;
  }
  start() {
    if (this.done || this.started) return;
    if (!this.item || this.item.skip) throw Error('Choose an enabled song.');
    this.started = true;
    this.host.install(structuredClone(this.item.show), this.deck);
    void this.queue(nextIn(this.list, this.current), true);
  }
  async queue(index: number, ordered = false) {
    if (this.done || this.busy) return;
    if (index !== -1 && (!this.list.items[index] || this.list.items[index].skip))
      throw Error('Choose an enabled song.');
    this.pending?.dispose();
    this.pending = undefined;
    this.error = '';
    this.selection = index;
    this.auto = ordered;
    this.preparing = index !== -1;
    this.host.draw();
    if (index === -1) return;
    const player = (this.pending = new StudioAudio(this.host.warn));
    try {
      await prepareItem(this.list.items[index], player);
    } catch (e) {
      if (this.pending !== player || this.done) return;
      this.error = e instanceof Error ? e.message : 'Standby failed.';
      this.host.warn(this.error);
    }
    if (this.pending === player && !this.done) {
      this.preparing = false;
      this.host.draw();
    }
  }
  async go(automatic = false) {
    if (this.done || this.busy) return;
    const next = this.list.items[this.selection];
    if (!next || !this.ready || !this.pending) {
      this.host.warn(this.error || 'Wait for the next song to be ready.');
      return;
    }
    const reason = this.host.canGo(next, automatic);
    if (reason) {
      this.host.warn(reason);
      return;
    }
    const player = this.pending;
    const current = this.deck;
    const show = structuredClone(next.show);
    this.busy = true;
    this.host.draw();
    // Resume the Web Audio clock before releasing the current song. The new
    // monitor stays muted until both the switch and its second check succeed.
    try {
      await player.play();
      if (this.done || player !== this.pending) return;
      const check = this.host.canGo(next, automatic);
      // A rewind or restart while audio permission was pending cancels
      // the original end event. Leave the queued song ready at its start.
      if (automatic && (current.playing || current.time < current.duration - 0.0001)) {
        player.pause();
        player.seek(0);
        return;
      }
      if (check || !player.playing) {
        player.pause();
        player.seek(0);
        this.host.warn(check || 'Press GO again to allow playback.');
        return;
      }
      if (!current.silentClock) this.monitorMuted = current.muted;
      current.dispose();
      this.current = this.selection;
      this.selection = -1;
      this.deck = player;
      this.pending = undefined;
      this.ended = false;
      this.host.install(show, player);
      if (!this.done && !this.monitorMuted && !player.silentClock) player.setMuted(false);
    } catch (error) {
      if (this.done) return;
      if (this.pending === player) {
        player.pause();
        player.seek(0);
      }
      throw error;
    } finally {
      this.busy = false;
      if (!this.done) {
        if (this.deck === player) void this.queue(nextIn(this.list, this.current), true);
        else this.host.draw();
      }
    }
  }
  tick(wasPlaying: boolean, showTime?: number) {
    if (this.done) return;
    const ended = wasPlaying && !this.deck.playing && this.deck.time >= this.deck.duration - 0.0001;
    if (ended && !this.ended) {
      this.ended = true;
      this.host.draw();
      if (this.auto && this.item.end === 'next' && this.selection !== -1)
        void this.go(true).catch(this.host.warn);
    } else if (this.ended && this.deck.time < this.deck.duration - 0.001) {
      this.ended = false;
      this.host.draw();
    }
    const el = document.getElementById('sr-left');
    if (el) {
      const t =
        this.item.show.duration -
        (showTime ?? (this.item.show.duration * this.deck.time) / this.deck.duration);
      const value = clock(Math.ceil(t));
      if (el.textContent !== value) el.textContent = value;
    }
  }
  dispose() {
    if (this.done) return;
    this.done = true;
    this.deck.dispose();
    this.pending?.dispose();
    this.pending = undefined;
  }
  header(blackout: boolean, connection: string, connecting: boolean, external = false) {
    const names: Record<string, string> = {};
    for (const [i, it] of this.list.items.entries()) if (!it.skip) names[i] = pad(i + 1) + ' · ' + it.name;
    names[-1] = 'End of set';
    const state = external ? 'MIDI hold' : this.error ? 'Missing audio' : this.transition;
    const replay = this.replayTakes
      ? this.item.show.take?.length
        ? 'Take replay · '
        : 'Takes on · No take · '
      : '';
    return `<div class="sr-program"><button type="button" data-act="runExit" title="Exit set and return to the project" aria-label="Exit set">×</button>
    <div><small>${replay}${pad(this.current + 1)} / ${pad(this.list.items.length)} · ${esc(this.list.name)}</small><strong>${esc(this.item.name)}</strong></div>
    <span id="sr-left">${clock(this.item.show.duration)}</span></div>
    <div class="sr-standby"><label><small class="${this.error ? 'sr-alert' : ''}">Up next · ${state}</small><select id="sr-queue" aria-label="Standby song" ${this.busy ? 'disabled' : ''}>${opts(names, this.selection)}</select></label>
    ${btn('runGo', 'SkipForward', 'GO song', 'Start standby song now (Shift+Enter)', 'primary', this.ready && !external ? '' : 'disabled')}</div>
    <div class="sr-tools">${btn('outputs', 'Radio', connection ? 'Live output' : connecting ? 'Connecting' : 'Preview', 'Output routing', connection ? 'output armed' : 'output')}${btn('black', 'Power', blackout ? 'Restore' : 'Blackout', 'Blackout / restore (B)', 'black ' + (blackout ? 'on' : ''))}</div>`;
  }
}
