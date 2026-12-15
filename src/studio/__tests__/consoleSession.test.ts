import { it, expect } from 'vitest';
import { createShow } from '../presets';
import { observerCommand, reviewSession, sampleSession } from '../consoleSession';

it('checks Eos labels against the open show without changing playback', () => {
  const show = createShow('strip120');
  show.cues[0].name = 'Lake';
  const original = structuredClone(show);
  const snapshot = sampleSession(show, 'eos');
  const report = reviewSession(show, snapshot);
  expect(report.summary).toContain('Ping reply · 6 ms');
  expect(report.lines[0].detail).toContain('Studio label #1');
  expect(show).toEqual(original);
  const long = { ...snapshot.rows[0], value: 'fire · ' + '🌙'.repeat(128) };
  expect(reviewSession(show, { ...snapshot, rows: [long] }).lines[0].issue).toBe(true);
  show.cues[1].name = 'Lake';
  expect(reviewSession(show, snapshot).lines[0].detail).toContain('Ambiguous label');
  expect(
    reviewSession(show, { ...snapshot, status: 'stale', ageMs: 3600, rttMs: null }).lines.every(
      (r) => r.issue,
    ),
  ).toBe(true);
});

it('requires consistent transport status and prevents stale snapshots claiming fresh replies', () => {
  const show = createShow('strip120');
  const data = sampleSession(show, 'ma3');
  const report = reviewSession(show, data);
  expect(report.summary).toContain('Passive');
  expect(report.lines[0].detail).toContain('128/255');
  expect(reviewSession(show, { ...data, ageMs: 10000, status: 'silent', rows: [] }).summary).toContain(
    'No recent feedback',
  );
  for (const patch of [
    { rows: Array(65).fill(data.rows[0]) },
    { rows: [{ ...data.rows[0], value: 42 }] },
    { status: 'responding' },
    { mode: 'query' },
    { rttMs: 1 },
    { ageMs: 3300 },
    { ageMs: 10001, status: 'silent' },
    { source: 'localhost' },
  ])
    expect(() => reviewSession(show, { ...data, ...patch })).toThrow();
});

it('identifies TCP framing and ignores evidence from disconnected streams', () => {
  const show = createShow('strip120');
  const snapshot = sampleSession(show, 'eos');
  const stream = { ...snapshot.stream!, framing: 'slip' as const, port: 3037, connection: 3, failures: 2 };
  const result = reviewSession(show, { ...snapshot, stream });
  expect(result.summary).toContain('SLIP');
  expect(result.summary).toContain('2 link failures');
  expect(result.lines.some((r) => r.label === 'Selected parameter · pan')).toBe(true);
  for (const change of [
    { port: 0 },
    { port: 65536 },
    { connection: 0 },
    { state: 'retrying' },
    { watchFocus: 1 },
    { framing: 'raw' },
  ]) {
    expect(() => reviewSession(show, { ...snapshot, stream: { ...stream, ...change } })).toThrow();
  }
  const down = reviewSession(show, {
    ...snapshot,
    stream: { ...stream, state: 'retrying' },
    status: 'waiting',
    ageMs: null,
    rttMs: null,
    rows: [],
  });
  expect(down.summary).toContain('No link');
  expect(() => reviewSession(show, { ...sampleSession(show, 'ma3'), stream })).toThrow();
});

it('builds opt-in observer commands using validated arguments only', () => {
  const base = {
    source: '127.0.0.1',
    bind: '127.0.0.1',
    port: '3032',
    transport: 'length',
    focus: false,
    prefix: '',
    faderRange: '',
  };
  expect(observerCommand(base)).toContain('--eos-tcp 3032 --framing length');
  expect(observerCommand(base)).not.toContain('--patch');
  expect(observerCommand({ ...base, patch: { channel: '17', part: '0' } })).toContain('--patch 17 0');
  expect(observerCommand({ ...base, transport: 'slip', focus: true })).toContain(
    '--framing slip --watch-focus',
  );
  expect(observerCommand({ ...base, transport: 'ma3', prefix: 'Mix', faderRange: '255' })).toContain(
    '--listen 3032 --prefix Mix --fader-range 255',
  );
  for (const change of [
    { patch: { channel: '0', part: '1' } },
    { patch: { channel: '1;exit', part: '1' } },
    { patch: { channel: '1', part: '-1' } },
    { patch: { channel: '1', part: '1' }, transport: 'udp' },
    { source: '192.0.2.15' },
    { transport: 'udp', focus: true },
    { source: '127.0.0.1&cmd' },
    { port: '80 -v' },
    { port: '65536' },
    { port: '0' },
    { bind: '224.0.0.10' },
    { transport: 'ma3', prefix: '--help' },
    { transport: 'ma3', faderRange: '3;cmd' },
    { transport: 'fake' },
  ]) {
    expect(() => observerCommand({ ...base, ...change })).toThrow();
  }
});

it('compares Eos channel parts with pre-route Studio spans and requires matching TCP evidence', () => {
  const show = createShow('strip120');
  Object.assign(show.fixtures[0], { dmxUniverse: 2, dmxChannel: 1 });
  const base = sampleSession(show, 'eos');
  const watchPatch = { channel: 17, part: 1 };
  const patch = {
    ...watchPatch,
    uid: '00000000-0000-0000-0000-000000000017',
    index: -1,
    label: 'Wash',
    manufacturer: 'Maker',
    model: 'Panel',
    start: 513,
    intensity: 0,
    end: 872,
    partCount: 1,
    ageMs: 180,
    position: { xyz: [1, 2, 3], orientation: [4, 5, 6], fpe: 1 },
    beam: {
      angle: 8,
      color: 'Amber',
      shutters: [0.25, 12],
      gobo: '1',
      name: 'Moon',
      rotation: 12,
      hidden: false,
    },
  };
  const data = { ...base, stream: { ...base.stream, watchPatch }, patch };
  const result = reviewSession(show, data);
  const lines = result.lines.slice(-4);
  expect(lines[0].detail).toContain('Maker · Panel');
  expect(lines[1].label).toContain('U2.1 – U2.360');
  expect(lines[1].detail).toContain('Same span');
  expect(lines[1].issue).toBe(false);
  expect(lines[2].detail).toContain('4, 5, 6');
  expect(lines[3].detail).toContain('Moon');
  expect(reviewSession(show, { ...data, patch: undefined }).summary).toContain('Awaiting patch 17');
  for (const end of [null, 831])
    expect(reviewSession(show, { ...data, patch: { ...patch, end } }).lines.at(-3)?.issue).toBe(true);
  for (const change of [
    { end: 512 },
    { part: 0 },
    { uid: 'bad' },
    { position: null },
    { beam: { ...patch.beam, shutters: [1] } },
  ])
    expect(() => reviewSession(show, { ...data, patch: { ...patch, ...change } })).toThrow();
  expect(() => reviewSession(show, { ...base, patch })).toThrow();
  expect(() => reviewSession(show, { ...sampleSession(show, 'ma3'), patch })).toThrow();
});

it('recognizes both monitor families and keeps inputs separate from feedback', () => {
  const show = createShow('strip120');
  const ma = sampleSession(show, 'ma3');
  const inputs = [
    ['Key input', '/Mix/DataPool4/Page3/Key212', 'Pressed'],
    ['Encoder input', '/Encoder212', '-12%'],
    ['Executor', '/DataPool4/Fader212', '72.5 raw'],
    ['Button', '/13.13.1.6.42 · Flash', 'Pressed · Light 7 Hold'],
  ];
  const rows = inputs.map(([kind, address, value]) => ({ kind, address, value, ageMs: 100 }));
  const report = reviewSession(show, { ...ma, rows });
  expect(report.lines[2].label).toContain('Fader input');
  expect(report.lines[3].detail).toContain('Light 7 Hold');
  expect(() => reviewSession(show, { ...ma, rows: [{ ...rows[0], address: '/cmd' }] })).toThrow();
  expect(() => reviewSession(show, { ...ma, rows: [{ ...rows[0], address: '/Encoder200' }] })).toThrow();
});
