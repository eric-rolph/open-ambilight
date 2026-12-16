import { describe, expect, it } from 'vitest';
import { exportBundle, parseBundle } from '../bundle';
import { assignment, midiLevel, PadGestures, type ExecutorControls } from '../executorControls';
import { makeExecutor } from '../executorDesign';
import { PlaybackRack } from '../executorRuntime';
import { validateExecutors, type Executor } from '../executors';
import { createShow } from '../presets';

function desk(controls?: ExecutorControls) {
  const show = createShow('strip120');
  const x: Executor = {
    ...makeExecutor(1, show.cues.slice(0, 2)),
    level: 0.4,
    attack: 1,
    release: 1,
    controls,
  };
  const y: Executor = { ...makeExecutor(9, show.cues.slice(0, 2)), mode: 'loop', beat: 1 };
  show.executors = [x, y];
  show.bpm = 120;
  const log: string[] = [];
  const pads = new PadGestures((z, a) => log.push(z.slot + ':' + a));
  return { x, y, show, rack: new PlaybackRack(), pads, log };
}

describe('Per-slot surface bindings', () => {
  it('keeps the original GO, full bump and off defaults without editing the show', () => {
    const { x, pads, log } = desk();
    for (const pad of ['go', 'flash', 'off'] as const) {
      pads.down('1', x, pad);
      pads.up('1');
    }
    expect(log).toEqual(['1:go', '1:bump', '1:release', '1:off']);
    expect(x.controls).toBeUndefined();
  });
  it('combines simultaneous controls and releases a shared hold once', () => {
    const { x, pads, log } = desk({
      go: { press: 'temp', release: 'toggle' },
      flash: { press: 'swop', release: 'none' },
    });
    pads.down('1', x, 'go');
    pads.down('m36', x, 'go');
    pads.down('m44', x, 'flash');
    pads.down('m44', x, 'flash');
    pads.down('ptr1', x, 'flash');
    pads.up('m44');
    pads.up('ptr1');
    pads.up('1');
    expect(log).toEqual(['1:temp', '1:swop', '1:temp']);
    pads.up('m36');
    pads.up('m36');
    expect(log.slice(-2)).toEqual(['1:release', '1:toggle']);
  });
  it('binds release-only actions and suppresses launches on focus loss or cancellation', () => {
    const { x, pads, log } = desk({
      go: { press: 'none', release: 'go' },
      flash: { press: 'swop', release: 'learn' },
      off: { press: 'go', release: 'off' },
    });
    pads.down('one', x, 'go');
    pads.up('one', true);
    expect(log).toEqual([]);
    pads.down('one', x, 'go');
    pads.up('one');
    pads.down('two', x, 'flash');
    pads.cancel();
    pads.up('two');
    pads.down('three', x, 'off');
    pads.cancel();
    expect(log).toEqual(['1:go', '1:swop', '1:release', '1:go', '1:off']);
  });
  it('never relaunches a stopped hold on a delayed release', () => {
    const { x, pads, log } = desk({ flash: { press: 'swop', release: 'learn' } });
    pads.down('m44', x, 'flash');
    pads.forget(x);
    pads.up('m44');
    expect(log).toEqual(['1:swop']);
  });
  it('handles bounded absolute and relative MIDI input without recording idle ticks', () => {
    const { x } = desk();
    expect(midiLevel(x, 1, 32)).toBeCloseTo(32 / 127);
    x.controls = { encoder: 'relative' };
    expect(midiLevel(x, 0.4, 1)).toBeCloseTo(0.41);
    expect(midiLevel(x, 0.4, 127)).toBeCloseTo(0.39);
    expect(midiLevel(x, 1, 2)).toBe(1);
    expect(midiLevel(x, 0, 125)).toBe(0);
    x.controls.encoder = 'offset';
    expect(midiLevel(x, 0.4, 65)).toBeCloseTo(0.41);
    expect(midiLevel(x, 0.4, 63)).toBeCloseTo(0.39);
    for (const tick of [-1, 0, 64, 128, NaN]) expect(midiLevel(x, 0.4, tick)).toBeUndefined();
  });
  it('rejects unknown functions, held actions on key-up and malformed controls', () => {
    const { x, show } = desk();
    for (const c of [
      null,
      3,
      [],
      { go: [] },
      { go: null },
      { w: 1 },
      { go: { press: 'constructor', release: 'none' } },
      { off: { press: 'go', release: 'temp' } },
      { go: { press: 'go', release: 'off', extra: 1 } },
      { encoder: 'constructor' },
      { master: 1.5 },
      { master: 9 },
      { master: '1' },
      { protect: 'no' },
    ]) {
      x.controls = c as ExecutorControls;
      expect(() => validateExecutors(show)).toThrow(/button|playback/);
    }
  });
  it('preserves bindings and hold events in a playback bank', () => {
    const { x, show } = desk({
      go: { press: 'toggle', release: 'none' },
      flash: { press: 'temp', release: 'go' },
      off: { press: 'learn', release: 'off' },
      encoder: 'relative',
      protect: true,
      master: 8,
    });
    show.take = [
      { at: 0, executor: x.id, action: 'temp' },
      { at: 1, executor: x.id, action: 'swop' },
      { at: 2, executor: x.id, action: 'release' },
    ];
    const bank = parseBundle(exportBundle(show, 'playbacks'));
    if (bank.kind !== 'playbacks') throw Error('Expected a playback bank');
    expect(bank.executors[0].controls).toEqual(x.controls);
    expect(assignment(bank.executors[0], 'go').press).toBe('toggle');
    expect(bank.take).toEqual(show.take);
  });
});

describe('Temp and Swop performance', () => {
  it('follows the fader, fade-in and release for Temp and preserves an existing latch', () => {
    const { x, rack } = desk();
    rack.change(x, 'temp', 1, 120);
    expect(rack.advance(1.5, 120)[0].level).toBeCloseTo(0.2);
    rack.change(x, 'level', 1.5, 120, 0.6);
    expect(rack.advance(1.5, 120)[0].level).toBeCloseTo(0.3);
    rack.change(x, 'release', 1.5, 120);
    expect(rack.advance(2, 120)[0].level).toBeCloseTo(0.15);
    rack.change(x, 'go', 3, 120);
    rack.change(x, 'temp', 4, 120);
    rack.change(x, 'release', 5, 120);
    expect(rack.status(x, 5, 120)).toMatchObject({ on: true, bump: false, output: 0.6 });
  });
  it('resumes underlying tracked runs at the correct beat across reverse seeks', () => {
    const { x, y, show, rack } = desk();
    y.trackingPriority = 0;
    show.take = [
      { at: 0, executor: y.id, action: 'go' },
      { at: 1, executor: x.id, action: 'swop' },
      { at: 2.6, executor: x.id, action: 'release' },
    ];
    expect(rack.read(show, 1.1)).toHaveLength(1);
    expect(rack.read(show, 2.2)[0]).toMatchObject({ level: 1, master: 1 });
    expect(rack.status(y, 2.2, 120)).toMatchObject({ on: true, muted: true, output: 0 });
    expect(rack.read(show, 2.7)[0]).toMatchObject({ tracking: { step: 1 }, time: 2.7 });
    expect(rack.read(show, 1.6)).toHaveLength(1);
    expect(rack.read(show, 0.7)[0].tracking!.x).toBe(y);
  });
  it('keeps protected playbacks audible, supports multiple swops and cancels with off', () => {
    const { x, y, rack } = desk();
    const z = { ...y, slot: 3, id: 'third', controls: { protect: true } };
    rack.change(z, 'go', 0, 120);
    rack.change(y, 'go', 0, 120);
    rack.change(x, 'swop', 1, 120);
    expect(rack.sample(1, 120)).toHaveLength(2);
    rack.change(y, 'swop', 1.1, 120);
    expect(rack.sample(1.1, 120)).toHaveLength(3);
    rack.change(y, 'release', 1.2, 120);
    expect(rack.sample(1.2, 120)).toHaveLength(2);
    rack.change(x, 'off', 1.3, 120);
    expect(rack.held()).toHaveLength(0);
    expect(rack.sample(1.3, 120)).toHaveLength(3);
  });
});
