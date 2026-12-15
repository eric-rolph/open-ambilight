import { describe, expect, it } from 'vitest';
import { readLightingCapture } from '../lightingCapture';
import { compareCapture } from '../labCapture';
import { buildPatch, encodeDmx } from '../patch';
import { fixture } from '../presets';
import { compareDestinations, drillAt, drillPhases, type Drill } from '../networkRehearsal';
import type { RoutePlan } from '../dmxRoutes';

const te = new TextEncoder();
function acn(
  cid: number,
  mode: 'data' | 'sync' | 'discovery' = 'data',
  priority = 100,
  sequence = 0,
  address = 0,
  options = 0,
) {
  const n = mode === 'data' ? 130 : mode === 'sync' ? 49 : 124;
  const p = new Uint8Array(n),
    d = new DataView(p.buffer);
  p[1] = 16;
  p.set(te.encode('ASC-E1.17'), 4);
  p[21] = mode === 'data' ? 4 : 8;
  p[22] = cid;
  p[43] = mode === 'sync' ? 1 : 2;
  for (const at of [16, 38]) d.setUint16(at, 0x7000 | (n - at));
  if (mode === 'sync') {
    d.setUint16(45, address);
    return p;
  }
  p.set(te.encode('Desk ' + cid), 44);
  if (mode === 'discovery') {
    d.setUint16(112, 0x700c);
    p[117] = 1;
    p[121] = 101;
    p[123] = 102;
    return p;
  }
  p[108] = priority;
  d.setUint16(109, address);
  p[111] = sequence;
  p[112] = options;
  p[114] = 101;
  p.set([0x70, 15, 2, 161, 0, 0, 0, 1, 0, 5, 0, 12, 29, 80, 50], 115);
  return p;
}
function art(mode: 'reply' | 'dmx' | 'sync', sequence = 0) {
  const p = new Uint8Array(mode === 'reply' ? 239 : mode === 'dmx' ? 22 : 14);
  p.set(te.encode('Art-Net'));
  p[9] = mode === 'reply' ? 0x21 : mode === 'dmx' ? 0x50 : 0x52;
  if (mode === 'reply') {
    p.set([192, 0, 2, 31], 10);
    p.set(te.encode('<node>'), 44);
    p.set(te.encode('#0001 [002]'), 108);
    p[173] = 1;
    p[174] = 128;
    p[182] = 0x8c;
    p[190] = 3;
    p[211] = 2;
  } else if (mode === 'dmx') {
    p[11] = 14;
    p[12] = sequence;
    p[14] = 3;
    p[17] = 4;
  } else p[11] = 14;
  return p;
}
function ethernet(payload: Uint8Array, dst = 31, src = 20) {
  const p = new Uint8Array(46 + payload.length),
    d = new DataView(p.buffer);
  d.setUint16(12, 0x8100);
  d.setUint16(16, 0x800);
  p[18] = 0x45;
  d.setUint16(20, 28 + payload.length);
  p[27] = 17;
  p.set([192, 0, 2, src, 192, 0, 2, dst], 30);
  d.setUint16(40, payload[0] === 65 ? 6454 : 5568);
  d.setUint16(42, 8 + payload.length);
  p.set(payload, 46);
  return p;
}
type Row = [number, Uint8Array, number?, number?];
function pcap(rows: Row[]) {
  const frames = rows.map(([, p, to, from]) => ethernet(p, to, from));
  const buf = new ArrayBuffer(24 + frames.reduce((n, p) => n + p.length + 16, 0)),
    d = new DataView(buf);
  d.setUint32(0, 0xa1b2c3d4, true);
  d.setUint16(4, 2, true);
  d.setUint16(6, 4, true);
  d.setUint32(16, 65535, true);
  d.setUint32(20, 1, true);
  let pos = 24;
  frames.forEach((p, i) => {
    const t = rows[i][0];
    d.setUint32(pos, Math.floor(t / 1000), true);
    d.setUint32(pos + 4, (t % 1000) * 1000, true);
    d.setUint32(pos + 8, p.length, true);
    d.setUint32(pos + 12, p.length, true);
    new Uint8Array(buf, pos + 16, p.length).set(p);
    pos += 16 + p.length;
  });
  return buf;
}
function pcapng() {
  const payload = ethernet(art('reply')),
    n = 32 + Math.ceil(payload.length / 4) * 4;
  const buf = new ArrayBuffer(48 + n),
    d = new DataView(buf);
  function block(start: number, kind: number, length: number) {
    d.setUint32(start, kind);
    d.setUint32(start + 4, length);
    d.setUint32(start + length - 4, length);
  }
  block(0, 0x0a0d0d0a, 28);
  d.setUint32(8, 0x1a2b3c4d);
  d.setUint16(12, 1);
  block(28, 1, 20);
  d.setUint16(36, 1);
  d.setUint32(40, 65535);
  block(48, 6, n);
  d.setUint32(68, payload.length);
  d.setUint32(72, payload.length);
  new Uint8Array(buf, 76, payload.length).set(payload);
  return buf;
}
const plan: RoutePlan = {
  version: 1,
  routes: [
    { first: 1, last: 1, protocol: 'sacn', ip: '192.0.2.31', start: 101 },
    { first: 1, last: 1, protocol: 'artnet', ip: '192.0.2.31', start: 3 },
  ],
};
const ports = [{ universe: 1, slots: 3, pieces: [{ first: 3, last: 5, name: 'test' }] }];

// Real PCAP transport envelopes with hand-authored slot values. The expected
// stream is built independently by the actual Studio encoder, with sparse U1/U3.
function record(protocol: 'artnet' | 'sacn', universe: number, seq = 1, cid = 1, sync = 0, options = 0) {
  const a = protocol === 'artnet',
    offset = a ? 18 : 126;
  const raw = new Uint8Array(offset + 512);
  const d = new DataView(raw.buffer);
  raw.set(a ? art('dmx', seq) : acn(cid, 'data', 100, seq, sync, options));
  raw.fill(0, offset);
  if (a) {
    d.setUint16(14, universe, true);
    d.setUint16(16, 512);
  } else {
    for (const at of [16, 38, 115]) d.setUint16(at, 0x7000 | (raw.length - at));
    d.setUint16(113, universe);
    d.setUint16(123, 513);
  }
  raw.set([23, 57, 198], offset + 509);
  return raw;
}
describe('Offline touring capture comparison', () => {
  const lamp = (u: number) =>
    fixture('spot', 'truss', 0.5, 0.5, 0.5, {
      id: String(u),
      name: 'Wash ' + u,
      dmxUniverse: u,
      dmxChannel: 510,
    });
  const patch = buildPatch([lamp(1)]);
  const wire = (p = patch) =>
    encodeDmx(p, new Map(p.universes.map((u) => [String(u), Uint8Array.of(23, 57, 198)])));
  const run = (rows: Row[], protocol: 'artnet' | 'sacn' = 'sacn', startMs = 0, p = patch) => {
    const probe = compareCapture(
      {
        file: pcap(rows),
        protocol,
        firstUniverse: protocol === 'artnet' ? 0 : 101,
        startMs,
      },
      5,
      p,
    );
    for (let tick = 0; tick < 5; tick++) probe.check(tick, wire(p));
    return probe.finish();
  };

  it.each(['artnet', 'sacn'] as const)(
    'maps sparse %s ports and a shifted show start with wrapping sequences',
    (protocol) => {
      const a = protocol === 'artnet',
        first = a ? 0 : 101;
      const p = buildPatch([lamp(1), lamp(3)]);
      const rows: Row[] = [
        [200, record(protocol, first, 255)],
        [201, record(protocol, first + 2, 255)],
        [225, record(protocol, first, a ? 1 : 0)],
        [226, record(protocol, first + 2, a ? 1 : 0)],
      ];
      const report = run(rows, protocol, 50, p);
      expect(report).toMatchObject({
        review: false,
        first: 2,
        last: 3,
        compared: 2048,
        gaps: 0,
        mismatched: 0,
      });
      expect(report.ports.map((x) => x.universe)).toEqual([1, 3]);
      expect(report.ports[1].maxSkewMs).toBe(1);
      expect(run(rows.slice(0, -1), protocol, 50, p)).toMatchObject({ review: true, missing: 1 });
      expect(run(rows, protocol, 100, p)).toMatchObject({ review: true, outside: 2 });
      expect(() => run([[0, record(protocol, first + 1)]], protocol)).toThrow(/No active/);
      expect(run([...rows, [226, record(protocol, first + 1)]], protocol, 50, p)).toMatchObject({
        review: true,
        other: 1,
      });
      expect(() => run(rows, protocol, 125, p)).toThrow(/show time/);
    },
  );

  const single = () => record('sacn', 101);
  const synced = () => record('sacn', 101, 1, 1, 600, 32);
  const sync = () => acn(1, 'sync', 100, 0, 600);
  it('never counts preview or stream termination as evidence of a valid output frame', () => {
    for (const options of [128, 64]) {
      const ignored = record('sacn', 101, 2, 1, 0, options);
      expect(() => run([[0, ignored]])).toThrow(/No active/);
      expect(
        run([
          [0, single()],
          [25, ignored],
        ]),
      ).toMatchObject({ review: true, compared: 512 });
    }
  });
  it('requires matching sync sender, CID, address and unicast recipient before the next frame', () => {
    expect(
      run([
        [0, synced()],
        [1, sync()],
      ]),
    ).toMatchObject({ review: false, unresolved: 0 });
    for (const row of [
      [1, acn(2, 'sync', 100, 0, 600)],
      [1, acn(1, 'sync', 100, 0, 601)],
      [1, sync(), 32],
      [1, sync(), 31, 21],
    ] as Row[])
      expect(run([[0, synced()], row])).toMatchObject({ review: true, unresolved: 1 });
    expect(
      run([
        [0, synced()],
        [26, sync()],
      ]),
    ).toMatchObject({ review: true, unresolved: 0 });
  });
  it('requires ArtSync after entering synchronous mode, including the final frame', () => {
    const rows: Row[] = [
      [0, art('sync')],
      [2, record('artnet', 0)],
    ];
    expect(run(rows, 'artnet')).toMatchObject({ review: true, unresolved: 1 });
    expect(run([...rows, [4, art('sync'), 31, 21]], 'artnet')).toMatchObject({ review: true, unresolved: 1 });
    expect(run([...rows, [4, art('sync')]], 'artnet')).toMatchObject({ review: false, unresolved: 0 });
    expect(run([...rows, [4, art('sync'), 255]], 'artnet')).toMatchObject({ review: false, unresolved: 0 });
    expect(run([...rows, [4, art('sync'), 32]], 'artnet')).toMatchObject({ review: true, unresolved: 1 });
    expect(
      run(
        [
          [0, art('sync')],
          [4000, record('artnet', 0)],
        ],
        'artnet',
      ).review,
    ).toBe(false);
  });
  it('reports duplicated ticks, mixed routes, differing sender IDs and sequence discontinuities', () => {
    for (const row of [
      [25, single(), 31, 22],
      [25, single(), 32],
      [25, record('sacn', 101, 2, 2)],
    ] as Row[]) {
      expect(run([[0, single()], row])).toMatchObject({ review: true, ports: [{ ambiguous: 1 }] });
    }
    expect(
      run([
        [0, single()],
        [5, record('sacn', 101, 2)],
      ]),
    ).toMatchObject({ review: true, ports: [{ duplicates: 1 }] });
    expect(
      run([
        [0, single()],
        [25, record('sacn', 101, 3)],
      ]),
    ).toMatchObject({ review: true, gaps: 1 });
    expect(
      run([
        [0, single()],
        [50, record('sacn', 101, 2)],
      ]),
    ).toMatchObject({ review: true, missing: 1 });
  });
  it('marks short frames and reports patched and unpatched slot drift by tick', () => {
    const short = art('dmx');
    short[14] = 0;
    expect(run([[0, short]], 'artnet')).toMatchObject({ review: true, compared: 4, ports: [{ short: 1 }] });
    const drift = single();
    drift[126] = 42;
    drift[637] = 197;
    const report = run([[5, drift]], 'sacn', 25);
    expect(report).toMatchObject({
      review: true,
      mismatched: 2,
      samples: [
        { tick: 1, channel: 1, fixture: 'Unpatched', expected: 0, observed: 42 },
        { tick: 1, channel: 512, fixture: 'Wash 1', expected: 198, observed: 197 },
      ],
    });
  });
  it('cannot pass an unchecked capture or silently compare a wrong wire universe', () => {
    const probe = compareCapture(
      { file: pcap([[0, single()]]), protocol: 'sacn', firstUniverse: 101, startMs: 0 },
      1,
      patch,
    );
    expect(probe.finish().review).toBe(true);
    const frame = wire();
    expect(() => probe.check(0, frame.slice(0, -1))).toThrow(/complete/);
    frame[9] = 2;
    expect(() => probe.check(0, frame)).toThrow(/universe/);
  });
});

describe('Lighting network rehearsal', () => {
  const drill: Drill = { primary: 100, standby: 90, incident: 'loss' };
  it('keeps abrupt loss distinct from explicit termination and simultaneous failure', () => {
    expect(drillPhases(drill).map((p) => p.state)).toEqual(['primary', 'hold', 'standby', 'primary']);
    expect(drillAt(drill, 4499)).toBe('hold');
    expect(drillAt(drill, 4500)).toBe('standby');
    expect(drillAt({ ...drill, incident: 'stop' }, 2000)).toBe('standby');
    expect(drillAt({ ...drill, incident: 'both' }, 4500)).toBe('none');
    expect(drillAt({ ...drill, incident: 'both' }, 6500)).toBe('primary');
    expect(drillAt({ ...drill, standby: 100 }, 0)).toBe('tie');
    expect(drillAt({ ...drill, standby: 101 }, 0)).toBe('standby');
    expect(() => drillAt({ ...drill, standby: 201 }, 0)).toThrow(/priority/);
  });
  it('inspects ArtPollReply, ArtSync and wraparound without a socket', () => {
    const c = readLightingCapture(
      pcap([
        [0, art('reply')],
        [2, art('dmx', 255)],
        [4, art('dmx', 1)],
        [8, art('sync')],
      ]),
    );
    expect(c.nodes[0]).toMatchObject({
      name: '<node>',
      bind: 2,
      report: '#0001 [002]',
      ports: [{ address: 3, transmitting: true, merging: true, short: true }],
    });
    expect(c.artSync).toBe(1);
    expect(c.streams[0]).toMatchObject({ packets: 2, discontinuities: 0, syncMaxDelay: 4, universe: 3 });
    expect(compareDestinations(ports, plan, c).targets[1].findings).toEqual(['Packet ends before slot 5']);
  });
  it('decodes big-endian PCAPNG sections and validates all container boundaries', () => {
    expect(readLightingCapture(pcapng()).nodes[0].bind).toBe(2);
    expect(() => readLightingCapture(pcapng().slice(0, -1))).toThrow(/truncated/);
    expect(() => readLightingCapture(pcap([[0, art('reply')]]).slice(0, -1))).toThrow(/truncated/);
    expect(() => readLightingCapture(new ArrayBuffer(2))).toThrow(/too short/);
  });
  it('requires matching CID and sync address and reads actual discovery pages', () => {
    const c = readLightingCapture(
      pcap([
        [0, acn(1, 'discovery')],
        [10, acn(1, 'data', 110, 255, 600, 32)],
        [15, acn(2, 'sync', 100, 0, 600)],
        [18, acn(1, 'sync', 100, 0, 601)],
        [20, acn(1, 'data', 110, 0, 600, 32)],
        [35, acn(1, 'sync', 100, 0, 600)],
      ]),
    );
    expect(c.discovery[0]).toMatchObject({ name: 'Desk 1', universes: [101, 102] });
    expect(c.sacnSync).toBe(3);
    expect(c.streams[0]).toMatchObject({
      priority: 110,
      unresolved: 1,
      syncRequests: 2,
      syncMaxDelay: 15,
      forced: true,
      discontinuities: 0,
    });
    expect(compareDestinations(ports, plan, c).targets[0].findings).toContain('Unpaired sync request');
  });
  it('separates per-universe identities and ignores preview, alternate start codes, bad framing and other destinations', () => {
    const pap = acn(6);
    pap[125] = 221;
    const invalid = acn(7);
    invalid[17] = 0;
    const c = readLightingCapture(
      pcap([
        [0, acn(1, 'data', 100)],
        [2, acn(2, 'data', 100)],
        [3, acn(3, 'data', 200), 41],
        [4, acn(4, 'data', 121, 0, 0, 128)],
        [5, acn(5, 'data', 201)],
        [6, pap],
        [7, invalid],
      ]),
    );
    expect(c).toMatchObject({ preview: 1, invalid: 2, unsupported: 1 });
    const { targets } = compareDestinations(ports, plan, c);
    expect(targets[0].streams).toBe(2);
    expect(targets[0].candidate).toBeUndefined();
    expect(targets[0].findings).toContain('Priority tie at 100');
    expect(targets[1].findings).toContain('No direct data in file');
  });
  it('selects the surviving sender, detects discontinuities and does not retain channel levels', () => {
    const c = readLightingCapture(
      pcap([
        [0, acn(1, 'data', 130)],
        [10, acn(3, 'data', 120)],
        [20, acn(2, 'data', 90)],
        [2500, acn(2, 'data', 90, 3)],
        [2501, acn(3, 'data', 120, 1, 0, 64)],
      ]),
    );
    expect(c.streams[0].stale).toBe(true);
    expect(c.streams[1].terminated).toBe(true);
    const t = compareDestinations(ports, plan, c).targets[0];
    expect(t.candidate).toBe('Desk 2 · 90');
    expect(t.findings).toContain('Sequence discontinuity');
    expect(JSON.stringify(c)).not.toContain('12,29,80,50');
  });
});
