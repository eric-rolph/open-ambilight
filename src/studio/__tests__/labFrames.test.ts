import { describe, expect, it } from 'vitest';
import { decodeLabFrame, LabFrames } from '../labFrames';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { createShow, fixture } from '../presets';

describe('rehearsal frame review', () => {
  it('keeps the first peak per cue and the first global ready peak, even on a different tick', () => {
    const snapshots = new LabFrames();
    const wire = new Uint8Array(17).subarray(5, 8);
    function sample(tick: number, cue: number, ms: number, ready: number) {
      wire.fill(tick);
      snapshots.capture(tick, cue, wire, ms, ready);
    }
    sample(0, 0, 0, 0);
    sample(1, 0, 31, 18);
    sample(2, 0, 26, 24);
    sample(3, 0, 31, 24);
    sample(4, 1, 27, 11);
    sample(5, 1, 30, 12);
    sample(6, 1, 30, 24);
    wire.fill(255);
    const frames = snapshots.frames();
    expect([...frames.keys()].sort()).toEqual([1, 2, 5]);
    const transfer = Array.from(frames.values(), bytes => bytes.buffer);
    const received = structuredClone(frames, { transfer });
    for (const [tick, data] of received) {
      expect(data.buffer.byteLength).toBe(3);
      expect(data).toEqual(Uint8Array.of(tick, tick, tick));
    }
    expect(wire).toEqual(Uint8Array.of(255, 255, 255));
  });

  it('drops obsolete ready peaks without losing the corresponding cue maximum', () => {
    const snapshots = new LabFrames();
    snapshots.capture(0, 0, Uint8Array.of(100), 32, 31);
    snapshots.capture(1, 0, Uint8Array.of(101), 33, 18);
    expect(snapshots.frames().size).toBe(2);
    snapshots.capture(2, 1, Uint8Array.of(102), 34, 32);
    expect([...snapshots.frames().keys()]).toEqual([1, 2]);
    snapshots.capture(3, 1, Uint8Array.of(103), 35, 34);
    expect([...snapshots.frames().keys()]).toEqual([1, 3]);
  });

  it('bounds large captures and preserves both global peaks when no additional cue fits', () => {
    const snapshots = new LabFrames();
    const wire = new Uint8Array(700_000);
    const sample = (tick: number, index: number, ms: number, ready: number) => {
      wire[0] = tick;
      snapshots.capture(tick, index, wire, ms, ready);
    };
    for (let tick = 0; tick < 40; tick++) sample(tick, tick, 100 - tick, 1);
    sample(40, 39, 60, 35);
    let frames = snapshots.frames();
    expect(frames.size * wire.byteLength).toBeLessThanOrEqual(16 * 1024 * 1024);
    expect(frames.get(0)?.[0]).toBe(0);
    expect(frames.get(40)?.[0]).toBe(40);
    sample(41, 40, 123, 33);
    sample(42, 40, 123, 35);
    frames = snapshots.frames();
    expect(frames.get(41)?.[0]).toBe(41);
    expect(frames.get(40)?.[0]).toBe(40);
    expect(frames.has(42)).toBe(false);
    expect(frames.size * wire.byteLength).toBeLessThanOrEqual(16 * 1024 * 1024);
  });

  it('replays emitted pixels and motor positions without applying levels or timeline effects again', () => {
    const show = createShow('blank');
    const matrix = fixture('matrix', 'center'), head = fixture('moving_head', 'truss');
    show.fixtures = autoPatch([matrix, head]);
    show.master = 0.1;
    show.levels.center = 0;
    show.levels.truss = 0.5;
    const original = structuredClone(show);
    const patch = buildPatch(show.fixtures);
    const pixels = Uint8Array.from({ length: matrix.ledCount * 3 }, (_, i) => i % 256);
    const colors = new Map([[matrix.id, pixels], [head.id, Uint8Array.of(255, 100, 70)]]);
    const aims = new Map([[head.id, { pan: 42, tilt: -34 }]]);
    const wire = encodeDmx(patch, colors, false, aims);
    const frame = decodeLabFrame(show, patch, wire);
    expect(frame.matrixImage).toBe(true);
    expect(frame.fxTime).toBe(-1);
    expect(frame.rgb).toEqual(colors);
    expect(frame.aim.get(head.id)?.pan).toBeCloseTo(42, 2);
    expect(frame.aim.get(head.id)?.tilt).toBeCloseTo(-34, 2);
    expect(show).toEqual(original);
    wire.fill(0);
    expect(frame.rgb).toEqual(colors);
    expect(() => decodeLabFrame(show, patch, wire)).toThrow(/Damaged DMX/);
  });
});
