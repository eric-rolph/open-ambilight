import { afterEach, describe, expect, it, vi } from 'vitest';
import { cadChannel, packCadChannels, type CadChannels } from '../cadChannels';
import { cadTimeline } from '../cadTimeline';
import type { CadRequest, CadResponse } from '../cadTimeline.worker';
import { createShow, fixture, makeLayer } from '../presets';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { vl3600 } from '../vl3600';
import { productionNightfall } from '../nightfallRig';
import { tracePlayer } from '../outputTrace';
import { makeExecutor } from '../executorDesign';

const music = { audio: 'clock', sensitivity: 1 } as const;
function strip() {
  const s = createShow('blank');
  s.master = s.levels.center = 1;
  s.duration = 6;
  s.fixtures = [
    fixture('strip', 'center', 0.5, 0.3, 0.1, { id: 'strip', dmxUniverse: 3, dmxChannel: 509, ledCount: 2 }),
  ];
  s.cues = ['#ffffff', '#0000ff'].map((color, i) => ({
    id: 'look' + i,
    name: 'Look ' + i,
    time: i * 2,
    fade: i,
    notes: '',
    focus: {},
    layers: [makeLayer({ effect: 'solid', signal: 'off', level: 1, colors: [color, color, color] })],
  }));
  return s;
}

function rows(s: CadChannels) {
  return Array.from({ length: s.count }, (_, i) => cadChannel(s, i));
}
afterEach(() => vi.unstubAllGlobals());

describe('channel inspection in synchronized CAD rehearsal', () => {
  it('distinguishes darkness, missing, reassigned and unchanged bytes even over a padded split', () => {
    const a = strip();
    a.master = 0;
    const b = structuredClone(a);
    b.fixtures[0].dmxChannel = 506;
    const run = cadTimeline(a, b, 0, music);
    const snap = run.channels();
    expect(snap.count).toBe(9);
    expect(rows(snap).map((r) => [r.universe, r.channel, r.beforeSlot, r.afterSlot])).toEqual([
      [3, 506, -1, 0],
      [3, 507, -1, 1],
      [3, 508, -1, 2],
      [3, 509, 0, 3],
      [3, 510, 1, 4],
      [3, 511, 2, 5],
      [4, 1, 3, -1],
      [4, 2, 4, -1],
      [4, 3, 5, -1],
    ]);
    expect(cadChannel(snap, 0)).toMatchObject({
      beforeOwner: -1,
      afterOwner: 0,
      from: -1,
      to: 0,
      reassigned: false,
    });
    expect(cadChannel(snap, 3)).toMatchObject({
      beforeOwner: 0,
      afterOwner: 0,
      from: 0,
      to: 0,
      reassigned: true,
    });
    expect(cadChannel(snap, 6)).toMatchObject({
      beforeOwner: 0,
      afterOwner: -1,
      from: 0,
      to: -1,
      reassigned: false,
    });
    expect(rows(snap).some((r) => r.changed)).toBe(false);
    expect(run.current.delta).toMatchObject({ assigned: 3, released: 3, reassigned: 3, changed: 0 });
    expect(() => cadChannel(snap, 9)).toThrow();
    expect(() => cadChannel(snap, -1)).toThrow();
  });

  it('joins nested, sparse spans by physical address and compares owner IDs rather than row order', () => {
    const stripA = strip().fixtures[0];
    const first = { ...stripA, id: 'first', dmxUniverse: 1, dmxChannel: 1, ledCount: 4 };
    const last = { ...stripA, id: 'last', dmxUniverse: 32768, dmxChannel: 510, ledCount: 1 };
    const a = buildPatch([last, first]);
    const b = buildPatch([
      { ...first, id: 'split', dmxChannel: 3, ledCount: 1 },
      last,
      { ...first, id: 'tail', dmxChannel: 11, ledCount: 2 },
    ]);
    const left = encodeDmx(a, new Map([['first', Uint8Array.from({ length: 12 }, (_, i) => i + 1)]]));
    const right = encodeDmx(b, new Map([['tail', new Uint8Array([11, 0, 0, 0, 0, 255])]]));
    const packed = packCadChannels(a, b, left, right, 0.25);
    expect(packed.count).toBe(19);
    expect(packed.data.byteLength).toBe(19 * 16);
    expect(
      rows(packed)
        .slice(0, 16)
        .map((r) => r.channel),
    ).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(cadChannel(packed, 10)).toMatchObject({ from: 11, to: 11, reassigned: true, changed: false });
    expect(cadChannel(packed, 11)).toMatchObject({ from: 12, to: 0, reassigned: true, changed: true });
    expect(cadChannel(packed, 15)).toMatchObject({ from: -1, to: 255, reassigned: false, changed: false });
    expect(cadChannel(packed, 18)).toMatchObject({
      universe: 32768,
      channel: 512,
      beforeOwner: 0,
      afterOwner: 1,
      beforeSlot: 2,
      afterSlot: 2,
      reassigned: false,
    });
    expect(() => packCadChannels(a, b, left.slice(0, 20), right, 0)).toThrow(/patch/);
    left[8]++;
    expect(() => packCadChannels(a, b, left, right, 0)).toThrow(/patch/);
  });

  it('preserves large cell offsets and RGBW extraction beyond 65535 channels', () => {
    const f = { ...strip().fixtures[0], ledCount: 200000, profile: 'rgbw' as const, dmxChannel: 1 };
    const patch = buildPatch([f]);
    const colors = new Uint8Array(f.ledCount * 3);
    colors.set([200, 199, 197], colors.length - 3);
    const left = encodeDmx(patch, new Map([[f.id, colors]]));
    const right = encodeDmx(patch, new Map());
    const snap = packCadChannels(patch, patch, left, right, 1);
    expect(snap.count).toBe(800000);
    expect(cadChannel(snap, 799996)).toMatchObject({ beforeSlot: 799996, from: 3, to: 0, changed: true });
    expect(cadChannel(snap, 799999)).toMatchObject({ afterSlot: 799999, from: 197, to: 0, changed: true });
  });

  it('keeps the current physical pose, all fine bytes and the full muted allocation, omitting the hold mask', () => {
    const a = strip();
    a.fixtures = [
      applyPersonality(fixture('moving_head', 'center', 0.4, 0.2, 0.1, { id: 'head' }), vl3600(true), true),
    ];
    a.cues[1].focus = { head: { pan: 61, tilt: 2 } };
    const b = structuredClone(a);
    b.fixtures[0].enabled = false;
    const run = cadTimeline(a, b, 1, music);
    const actual = tracePlayer(a, music, 2);
    actual.read(0);
    for (let i = 1; i <= 20; i++) {
      run.next();
      const packet = actual.read(i * 25);
      const snapshot = run.channels();
      expect(snapshot.count).toBe(a.fixtures[0].personality!.channels.length);
      expect(rows(snapshot).map((r) => r.from)).toEqual([...packet.slice(10, 10 + snapshot.count)]);
      expect(rows(snapshot).every((r) => r.to === 0)).toBe(true);
      expect(rows(snapshot).filter((r) => r.changed).length).toBe(run.current.delta.changed);
    }
    expect(run.current.delta.changed).toBeGreaterThan(0);
  });

  it('retains a precise in point inside the last 0.001 percent of a long cue', () => {
    const a = strip();
    a.duration = 7202;
    const run = cadTimeline(a, a, 1, music, 7199.95 / 7200);
    expect(run.current.age).toBeCloseTo(7199.95, 8);
    expect(run.current.last).toBe(false);
    expect(run.next().age).toBeCloseTo(7199.975, 8);
    expect(run.current.last).toBe(true);
  });

  it('transfers a copy only on request and resets within the same worker without consuming a frame', async () => {
    const received: CadResponse[] = [];
    const scope = {
      postMessage: (m: CadResponse, options?: StructuredSerializeOptions) => {
        received.push(structuredClone(m, options));
        if ('channels' in m) expect(m.channels.data.byteLength).toBe(0);
      },
      onmessage: undefined as ((event: { data: CadRequest }) => void) | undefined,
    };
    vi.stubGlobal('self', scope);
    await import('../cadTimeline.worker');
    const send = (data: CadRequest) => {
      scope.onmessage!({ data });
      expect(received).toHaveLength(1);
      return received.pop()!;
    };
    const before = strip(),
      after = structuredClone(before);
    after.master = 0;
    const start = { kind: 'start', before, after, index: 1, music, fraction: 0 } as const;
    expect(send({ kind: 'channels', request: 1 })).toHaveProperty('error');
    const first = send(start);
    expect(first).not.toHaveProperty('channels');
    expect(first).toMatchObject({ sample: { at: 2 } });
    const snap = send({ kind: 'channels', request: 7 });
    if (!('channels' in snap)) throw Error('Expected a channel response.');
    expect(snap.request).toBe(7);
    expect(cadChannel(snap.channels, 0).from).toBe(255);
    expect(send({ kind: 'channels', request: 8 })).toEqual({ ...snap, request: 8 });
    expect(send({ kind: 'next' })).toMatchObject({ sample: { at: 2.025 } });
    const located = send({ kind: 'locate', fraction: 0.125 });
    const expected = cadTimeline(before, after, 1, music, 0.125);
    expect(located).toEqual({ sample: expected.current });
    expect(send({ kind: 'channels', request: 9 })).toEqual({ channels: expected.channels(), request: 9 });
    expect(send({ kind: 'next' })).toEqual({ sample: expected.next() });
    expect(send({ kind: 'locate', fraction: 0 })).toEqual(first);
    expect(cadChannel(snap.channels, 0).from).toBe(255);
    expect(send({ kind: 'locate', fraction: NaN })).toHaveProperty('error');
    expect(send({ kind: 'channels', request: 10 })).toHaveProperty('error');
    expect(send(start)).toEqual(first);

    const show = strip();
    show.fixtures = [fixture('moving_head', 'center', 0.45, 0.1, 0.4, { id: 'motor', panRate: 20 })];
    show.cues[0].focus.motor = { pan: -60, tilt: 10 };
    show.cues[1].focus.motor = { pan: 60, tilt: 15 };
    const look = makeExecutor(3, [show.cues[0]]);
    show.executors = [look];
    show.take = [{ executor: look.id, at: 2.15, action: 'go' }];
    const motor = { ...start, before: show, after: show };
    const initial = send(motor);
    const packet = send({ kind: 'channels', request: 11 });
    for (let i = 0; i < 12; i++) send({ kind: 'next' });
    expect(send({ kind: 'channels', request: 11 })).not.toEqual(packet);
    expect(send({ kind: 'locate', fraction: 0 })).toEqual(initial);
    expect(send({ kind: 'channels', request: 11 })).toEqual(packet);
    const take = send({ kind: 'locate', fraction: 0.15 });
    expect(send({ ...motor, fraction: 0.15 })).toEqual(take);
  });

  it('agrees with every addressed byte on the touring rig when a mode moves and a row is reordered', () => {
    const a = productionNightfall(false, 'redrocks'),
      b = structuredClone(a);
    const moved = b.fixtures.shift()!;
    moved.dmxUniverse = 102;
    moved.dmxChannel = 1;
    b.fixtures.push(moved);
    b.master = 0;
    const run = cadTimeline(a, b, 0, music, 0.5);
    const snap = run.channels();
    const left = tracePlayer(a, music, snap.at).read(0);
    const right = tracePlayer(b, music, snap.at).read(0);
    expect(run.current.delta).toMatchObject({ assigned: 65, released: 65, reassigned: 0 });
    expect(snap.count).toBe(40440 + 65);
    const wire = (packet: Uint8Array) => {
      const view = new DataView(packet.buffer, packet.byteOffset);
      const offsets = new Map<number, number>();
      for (let i = 0; i < view.getUint16(4); i++) offsets.set(view.getUint16(8 + i * 514), 10 + i * 514);
      return (u: number, c: number) => packet[offsets.get(u)! + c - 1];
    };
    const from = wire(left),
      to = wire(right);
    let previous = -1,
      changed = 0;
    for (let i = 0; i < snap.count; i++) {
      const r = cadChannel(snap, i);
      const address = (r.universe - 1) * 512 + r.channel;
      if (
        address <= previous ||
        (r.beforeOwner !== -1 && r.from !== from(r.universe, r.channel)) ||
        (r.afterOwner !== -1 && r.to !== to(r.universe, r.channel))
      )
        throw Error('Address or encoded value mismatch at ' + r.universe + '.' + r.channel);
      previous = address;
      if (r.changed) changed++;
    }
    expect(changed).toBe(run.current.delta.changed);
  }, 15000);
});
