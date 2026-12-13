import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioAudio } from '../audio';
import { createShow } from '../presets';
import { makeExecutor } from '../executorDesign';
import { compatibleRig, createSetItem, emptySet, type SetItem } from '../setlist';
import {
  SetRun,
  attached,
  filesForSet,
  fileKey,
  nextIn,
  prepareItem,
  reference,
  setCompatibility,
} from '../setRun';

// No Web Audio, real transport, browser UI or connected output. Each fake
// deck advances only when the test explicitly sets its playhead.
const audio = vi.hoisted(() => {
  const decks: Deck[] = [];
  const waiting: Promise<void>[] = [];
  class Deck {
    time = 0;
    duration = 120;
    playing = false;
    muted = true;
    silentClock = false;
    constructor() {
      decks.push(this);
    }
    standby = vi.fn(async (source: string, duration: number, _bpm: number, _offset: number, _file?: File) => {
      this.duration = duration;
      this.silentClock = source === 'clock';
      await waiting.shift();
    });
    play = vi.fn(async () => {
      this.playing = true;
    });
    pause = vi.fn(() => {
      this.playing = false;
    });
    seek = vi.fn((v: number) => {
      this.time = v;
    });
    dispose = vi.fn(() => {
      this.playing = false;
    });
    setMuted = vi.fn((value: boolean) => {
      this.muted = value;
    });
  }
  return { decks, waiting, Deck };
});
vi.mock('../audio', () => ({ StudioAudio: audio.Deck }));
vi.mock('../ui', () => ({
  btn: () => '',
  opts: () => '',
  esc: String,
  pad: String,
  clock: (t: number) => String(t),
}));

function deferred() {
  let resolve!: () => void, reject!: (e: Error) => void;
  const promise = new Promise<void>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}
const player = (deck: InstanceType<typeof audio.Deck>) => deck as unknown as StudioAudio;
function set() {
  const list = emptySet(),
    show = createShow('strip120');
  list.items = Array.from({ length: 4 }, (_, i) => {
    const item = createSetItem(show, 'demo');
    item.name = item.show.name = 'Song ' + (i + 1);
    item.skip = i === 1;
    item.end = 'next';
    return item;
  });
  return list;
}
function desk(list = set(), replayTakes?: boolean) {
  const current = new audio.Deck();
  current.playing = true;
  const host = {
    replayTakes,
    install: vi.fn(),
    draw: vi.fn(),
    warn: vi.fn(),
    canGo: vi.fn((_item: SetItem, _automatic: boolean) => ''),
  };
  const run = new SetRun(list, 0, player(current), host);
  const end = () => {
    current.playing = false;
    current.time = current.duration;
    run.tick(true);
  };
  run.start();
  return { run, list, current, host, end, standby: audio.decks[1] };
}
beforeEach(() => {
  vi.stubGlobal('document', { getElementById: () => null });
});
afterEach(() => {
  audio.decks.length = 0;
  audio.waiting.length = 0;
  filesForSet.clear();
  vi.unstubAllGlobals();
});

describe('Set run readiness and ordering', () => {
  function withTake() {
    const list = set();
    const s = list.items[0].show;
    const x = makeExecutor(1, [s.cues[0]]);
    s.executors = [x];
    s.take = [{ at: 0, executor: x.id, action: 'go' }];
    return list;
  }

  it('requires a session opt-in even if imported data contains an opt-in flag', () => {
    const list = Object.assign(withTake(), { replayTakes: true });
    Object.assign(list.items[0], { replayTakes: true });
    const { run } = desk(list);
    expect(run.replayTakes).toBe(false);
    expect(run.header(false, '', false)).not.toContain('Take replay');
  });

  it('keeps the opt-in across guarded GO changes until explicitly stopped, without editing songs', async () => {
    const list = withTake();
    const saved = structuredClone(list);
    const { run, host } = desk(list, true);
    expect(run.header(false, '', false)).toContain('Take replay');
    await settle();
    host.canGo.mockReturnValueOnce('Hold');
    await run.go();
    expect(run.index).toBe(0);
    await run.go();
    expect(run.index).toBe(2);
    expect(run.header(false, '', false)).toContain('No take');
    expect(run.replayTakes).toBe(true);
    run.stopTakes();
    expect(run.replayTakes).toBe(false);
    await run.queue(0);
    await run.go();
    expect(run.index).toBe(0);
    expect(run.replayTakes).toBe(false);
    expect(list).toEqual(saved);
  });

  it('disposes the opt-in and does not enable replay for an empty recording bank', () => {
    const { run } = desk(withTake(), true);
    expect(run.replayTakes).toBe(true);
    run.dispose();
    expect(run.replayTakes).toBe(false);
    expect(desk(set(), true).run.replayTakes).toBe(false);
  });
  it('checks exact DMX identities separately from equivalent rig geometry and ignores skipped routes', () => {
    const list = set();
    expect(nextIn(list, -1)).toBe(0);
    expect(nextIn(list, 0)).toBe(2);
    expect(nextIn(list, 3)).toBe(-1);
    list.items[1].show = createShow('arena');
    expect(setCompatibility(list)).toBe('');
    list.items[2].show = createShow('strip120');
    expect(compatibleRig(list.items[0].show, list.items[2].show)).toBe(true);
    expect(setCompatibility(list)).toMatch(/Song 3.*IDs/);
    list.items[2].show.master = 0;
    expect(setCompatibility(list)).toMatch(/Song 3.*rig/);
    list.items.forEach((item) => (item.skip = true));
    expect(setCompatibility(list)).toMatch(/enable/i);
    list.items[0].skip = false;
    list.items[0].show = createShow('blank');
    expect(setCompatibility(list)).toMatch(/patch/i);
  });
  it('requires both filename and size to prepare a local recording and forwards its grid', async () => {
    const song = set().items[0];
    const file = { name: 'bridge.wav', size: 383904 } as File;
    song.audio = 'file';
    song.file = reference(file);
    song.offset = 0.12;
    filesForSet.set(fileKey({ ...song.file, size: 42 }), file);
    expect(attached(song)).toBeUndefined();
    const deck = new audio.Deck();
    await expect(prepareItem(song, player(deck))).rejects.toThrow(/Relink/);
    expect(deck.standby).not.toHaveBeenCalled();
    filesForSet.set(fileKey(file), file);
    expect(await prepareItem(song, player(deck))).toBe(deck);
    expect(deck.standby).toHaveBeenCalledWith('file', song.show.duration, song.show.bpm, 0.12, file);
  });
  it('installs a clone, skips disabled songs and advances on a natural ending only', async () => {
    const { run, list, current, host, standby, end } = desk();
    expect(run.ready).toBe(false);
    expect(run.standby).toBe(2);
    expect(host.install.mock.calls[0][0]).not.toBe(list.items[0].show);
    await settle();
    expect(run.ready).toBe(true);
    current.time = current.duration - 1;
    current.playing = false;
    run.tick(true);
    current.time = current.duration;
    run.tick(false);
    expect(standby.play).not.toHaveBeenCalled();
    end();
    await settle();
    expect(host.canGo.mock.calls).toEqual([
      [list.items[2], true],
      [list.items[2], true],
    ]);
    expect(run.index).toBe(2);
    expect(run.standby).toBe(3);
    expect(current.dispose).toHaveBeenCalledTimes(1);
    expect(standby.setMuted).not.toHaveBeenCalled();
    expect(host.install.mock.calls[1][0]).not.toBe(list.items[2].show);
    await run.go();
    expect(run.index).toBe(3);
    expect(run.standby).toBe(-1);
    expect(run.ready).toBe(false);
  });
  it('holds a song at its ending, clears holding on rewind and allows a manual GO', async () => {
    const list = set();
    list.items[0].end = 'hold';
    const { run, current, end, standby } = desk(list);
    await settle();
    end();
    await settle();
    expect(standby.play).not.toHaveBeenCalled();
    expect(run.header(false, '', false)).toContain('Holding');
    current.time = 0;
    run.tick(false);
    expect(run.header(false, '', false)).not.toContain('Holding');
    await run.go();
    expect(run.index).toBe(2);
  });
  it('cancels auto next when manually queuing a valid song and leaves a valid queue intact after an invalid selection', async () => {
    const { run, standby, host, end } = desk();
    await run.queue(3);
    expect(standby.dispose).toHaveBeenCalledOnce();
    await expect(run.queue(1)).rejects.toThrow(/enabled/);
    expect(run.standby).toBe(3);
    end();
    await settle();
    expect(host.canGo).not.toHaveBeenCalled();
    expect(run.index).toBe(0);
    await run.go();
    expect(host.canGo.mock.calls[0][1]).toBe(false);
    expect(run.index).toBe(3);
  });
  it('does not auto-start a late standby after the ending, and clears a canceled standby', async () => {
    const load = deferred();
    audio.waiting.push(load.promise);
    const { run, host, end, standby } = desk();
    end();
    await settle();
    expect(host.warn).toHaveBeenCalledWith(expect.stringMatching(/ready/i));
    load.resolve();
    await settle();
    expect(run.ready).toBe(true);
    expect(standby.play).not.toHaveBeenCalled();
    await run.queue(-1);
    expect(run.ready).toBe(false);
    expect(standby.dispose).toHaveBeenCalledOnce();
  });
  it('discards stale decode failures and keeps a missing local file from taking over', async () => {
    const load = deferred();
    audio.waiting.push(load.promise);
    const list = set();
    list.items[3].audio = 'file';
    const { run, host, current } = desk(list);
    await run.queue(3);
    expect(run.ready).toBe(false);
    expect(host.warn).toHaveBeenCalledWith(expect.stringMatching(/Relink/));
    await run.queue(2);
    load.reject(Error('Old decoder'));
    await settle();
    expect(host.warn).toHaveBeenCalledTimes(1);
    expect(run.ready).toBe(true);
    expect(run.standby).toBe(2);
    expect(current.dispose).not.toHaveBeenCalled();
  });
});
describe('Set transition guards', () => {
  it('starts and disposes only once and cannot resurrect a closed program', async () => {
    const { run, current, standby, host } = desk();
    run.start();
    expect(host.install).toHaveBeenCalledOnce();
    expect(audio.decks).toHaveLength(2);
    run.dispose();
    run.dispose();
    run.start();
    await settle();
    await run.go();
    expect(host.install).toHaveBeenCalledOnce();
    expect(current.dispose).toHaveBeenCalledOnce();
    expect(standby.dispose).toHaveBeenCalledOnce();
    expect(run.ready).toBe(false);
  });
  it('refuses entry into a skipped or absent song', () => {
    const host = { warn: vi.fn(), draw: vi.fn(), install: vi.fn(), canGo: () => '' };
    for (const i of [1, 9])
      expect(() => new SetRun(set(), i, player(new audio.Deck()), host).start()).toThrow(/enabled/);
    expect(host.install).not.toHaveBeenCalled();
  });
  it('keeps the original program on first and second canGo failures and retries from zero', async () => {
    const { run, host, current, standby } = desk();
    await settle();
    host.canGo.mockReturnValueOnce('Output busy');
    await run.go();
    expect(standby.play).not.toHaveBeenCalled();
    expect(host.warn).toHaveBeenCalledWith('Output busy');
    host.canGo.mockReturnValueOnce('').mockReturnValueOnce('Connection changed');
    await run.go();
    expect(host.warn).toHaveBeenCalledWith('Connection changed');
    expect(standby.pause).toHaveBeenCalledOnce();
    expect(standby.seek).toHaveBeenCalledWith(0);
    expect(current.dispose).not.toHaveBeenCalled();
    expect(host.install).toHaveBeenCalledOnce();
    expect(run.ready).toBe(true);
    await run.go();
    expect(run.index).toBe(2);
  });
  it('does not repeatedly retry automatic GO after a denied natural ending', async () => {
    const { run, host, standby, end } = desk();
    await settle();
    host.canGo.mockReturnValueOnce('Hold');
    end();
    end();
    await settle();
    expect(standby.play).not.toHaveBeenCalled();
    expect(host.warn).toHaveBeenCalledOnce();
    await run.go();
    expect(run.index).toBe(2);
  });
  it('preserves the current program on suspended playback or rejected resume and allows manual retry', async () => {
    const { run, standby, current, host } = desk();
    await settle();
    standby.play.mockResolvedValueOnce(undefined);
    await run.go();
    expect(host.warn).toHaveBeenCalledWith(expect.stringMatching(/GO again/));
    standby.play.mockRejectedValueOnce(Error('Resume timeout'));
    await expect(run.go()).rejects.toThrow(/timeout/);
    expect(run.ready).toBe(true);
    expect(standby.seek).toHaveBeenCalledWith(0);
    expect(current.dispose).not.toHaveBeenCalled();
    await run.go();
    expect(run.index).toBe(2);
  });
  it('blocks repeated GO and queue changes while starting and drops a stale resume after closing', async () => {
    const { run, current, standby, host } = desk();
    await settle();
    const gate = deferred();
    standby.play.mockReturnValueOnce(gate.promise);
    const go = run.go();
    expect(run.ready).toBe(false);
    expect(run.header(false, '', false)).toContain('Starting');
    await run.go();
    await run.queue(3);
    expect(run.standby).toBe(2);
    expect(standby.play).toHaveBeenCalledOnce();
    run.dispose();
    gate.resolve();
    await go;
    expect(current.dispose).toHaveBeenCalledOnce();
    expect(standby.dispose).toHaveBeenCalledOnce();
    expect(host.install).toHaveBeenCalledOnce();
    expect(standby.setMuted).not.toHaveBeenCalled();
  });
  it('cancels an automatic change if the operator restarts the current song while playback is pending', async () => {
    const { run, current, standby, end } = desk();
    await settle();
    const gate = deferred();
    standby.play.mockImplementationOnce(async () => {
      await gate.promise;
      standby.playing = true;
    });
    end();
    current.time = 1;
    current.playing = true;
    run.tick(false);
    gate.resolve();
    await settle();
    expect(run.index).toBe(0);
    expect(current.dispose).not.toHaveBeenCalled();
    expect(standby.playing).toBe(false);
    expect(standby.seek).toHaveBeenCalledWith(0);
    expect(run.ready).toBe(true);
  });
  it('respects a monitor mute changed during the pending start', async () => {
    const { run, current, standby } = desk();
    await settle();
    current.muted = false;
    const gate = deferred();
    standby.play.mockImplementationOnce(async () => {
      await gate.promise;
      standby.playing = true;
    });
    const go = run.go();
    current.muted = true;
    gate.resolve();
    await go;
    expect(run.index).toBe(2);
    expect(standby.setMuted).not.toHaveBeenCalled();
  });
  it.each([false, true])('preserves the monitor mute (%s) through silent clock segments', async (muted) => {
    const list = set();
    list.items[1].skip = false;
    list.items[1].audio = list.items[2].audio = 'clock';
    const { run, current } = desk(list);
    current.muted = muted;
    await settle();
    await run.go();
    await settle();
    await run.go();
    await settle();
    await run.go();
    expect(run.index).toBe(3);
    for (const deck of audio.decks.slice(1, 3)) expect(deck.setMuted).not.toHaveBeenCalled();
    expect(audio.decks[3].muted).toBe(muted);
  });
});
