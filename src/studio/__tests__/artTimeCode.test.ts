import { describe, it, expect } from 'vitest';
import {
  ArtClock,
  parseArtClock,
  validateArtClock,
  validateChaseDuration,
  type ArtClockConfig,
} from '../artTimeCode';
import { codeDigits } from '../timecode';

const config: ArtClockConfig = {
  version: 1,
  protocol: 'artnet',
  bind: '127.0.0.1',
  source: '192.0.2.100',
  stream: 7,
  rate: '25',
  start: '01:00:00:00',
};
const { source } = config;
function packet(frame: number, type = 1, seconds = 0, minutes = 0, hours = 1, stream = 7) {
  return Uint8Array.of(
    65,
    114,
    116,
    45,
    78,
    101,
    116,
    0,
    0,
    151,
    0,
    14,
    0,
    stream,
    frame,
    seconds,
    minutes,
    hours,
    type,
  );
}
function acquire() {
  const clock = new ArtClock(config);
  for (let i = 0; i < 3; i++) clock.receive(packet(i), source, i * 40);
  return clock;
}
describe('ArtTimeCode settings', () => {
  it('makes a stable independent copy in review order', () => {
    const reversed = Object.fromEntries(Object.entries(config).reverse());
    const result = validateArtClock(reversed);
    reversed.stream = 99;
    expect(JSON.stringify(result)).toBe(JSON.stringify(config));
    expect(parseArtClock(JSON.stringify({ ...config, stream: 255 }))).toEqual({ ...config, stream: 255 });
    const device = { ...config };
    const clock = new ArtClock(device);
    device.source = '192.0.2.99';
    clock.receive(packet(0), source, 0);
    expect(clock.sample(0).accepted).toBe(1);
  });
  it('rejects missing, extra, inherited and mistyped fields', () => {
    for (const bad of [
      null,
      [],
      Object.create(config),
      { ...config, version: 2 },
      { ...config, protocol: 'Art-Net' },
      { ...config, port: 6454 },
      ...[undefined, 0.1, NaN, Infinity, -1, 256, '1', true].map((stream) => ({ ...config, stream })),
      ...['23.976', '29.97', '29.97DF', 30].map((rate) => ({ ...config, rate })),
      ...[null, '00:00:00;00', '00:00:00:25', '1:00:00:00', '24:00:00:00'].map((start) => ({
        ...config,
        start,
      })),
      { ...config, rate: '29.97df', start: '00:01:00;00' },
    ])
      expect(() => validateArtClock(bad)).toThrow();
  });
  it('pins the interface and sender by canonical address', () => {
    for (const bad of [
      '0.0.0.0',
      '0.1.2.3',
      '10.2.3.0',
      '10.2.3.255',
      '224.1.1.1',
      '239.2.3.4',
      '255.255.255.255',
      '10.0.01.2',
      '-10.1.1.1',
      '1.2.3.256',
      '1.2.3',
      '127.1',
      'localhost',
      '::1',
      '1.2.3.4 ',
      '1.2.3.4\n',
      false,
      1,
    ])
      for (const key of ['bind', 'source'])
        expect(() => validateArtClock({ ...config, [key]: bad })).toThrow(/IPv4/);
    expect(validateArtClock({ ...config, bind: '1.0.255.1', source: '223.255.0.254' })).toBeTruthy();
  });
  it('enforces strict integer JSON syntax, spelling collisions and the byte budget', () => {
    const text = JSON.stringify(config);
    for (const bad of [
      '{',
      '\ufeff' + text,
      text.replace('7,', '7.0,'),
      text.replace('7,', '7e0,'),
      text.replace('{', '{"start":"anything",'),
      text.replace('{', '{"str\\u0065am":3,'),
      text.padEnd(4097, ' '),
      text.replace('{', '{"x":"' + 'é'.repeat(2000) + '",'),
    ])
      expect(() => parseArtClock(bad)).toThrow();
    expect(parseArtClock(text.padEnd(4096, ' '))).toEqual(config);
  });
});

describe('ArtTimeCode input', () => {
  it('distinguishes late cues, post-roll and pre-roll across midnight for a 20-hour show', () => {
    const clock = new ArtClock({ ...config, start: '15:00:00:00' }, 20 * 3600);
    for (const [hour, position] of [
      [14, -1],
      [15, 0],
      [3, 12],
      [10, 19],
      [11, 20],
      [12, 21],
      [13, -2],
    ]) {
      clock.receive(packet(0, 1, 0, 0, hour), source, 42);
      expect(clock.sample(42).position).toBe(position * 3600);
    }
  });
  it('reserves space to cross the end, including the shorter drop-frame day', () => {
    for (const duration of [-1, Infinity, NaN, 86399, 86400]) {
      expect(() => validateChaseDuration(duration, '25')).toThrow();
      expect(() => new ArtClock(config, duration)).toThrow();
    }
    expect(() => validateChaseDuration(86398.96, '25')).not.toThrow();
    expect(() => validateChaseDuration(86398.96, '29.97df')).toThrow();
    expect(() => validateChaseDuration(86398.8, '29.97df')).not.toThrow();
  });
  it.each([
    ['24', 0, 23, 24, 1],
    ['25', 1, 24, 25, 1],
    ['29.97df', 2, 29, 30000, 1001],
    ['30', 3, 29, 30, 1],
  ] as const)('follows %s across midnight without extrapolation', (rate, type, end, n, d) => {
    const clock = new ArtClock({
      ...config,
      rate,
      stream: 0,
      start: rate === '29.97df' ? '00:00:00;00' : '00:00:00:00',
    });
    expect(clock.sample(0)).toEqual({
      state: 'waiting',
      locked: false,
      accepted: 0,
      rejected: 0,
      generation: 0,
      code: '',
      ageMs: null,
      position: null,
    });
    const p = packet(end, type, 59, 59, 23, 0);
    p[10] = 1;
    p[11] = 0;
    p[12] = 255; // Future protocol version, ignored filler.
    clock.receive(p, source, 0);
    expect(clock.sample(0)).toMatchObject({ state: 'locking', position: -d / n });
    clock.receive(packet(0, type, 0, 0, 0, 0), source, 40);
    expect(clock.sample(40)).toMatchObject({ state: 'locking', position: 0 });
    clock.receive(packet(1, type, 0, 0, 0, 0), source, 80);
    expect(clock.sample(230)).toMatchObject({
      state: 'locked',
      locked: true,
      position: d / n,
      ageMs: 150,
      accepted: 3,
    });
  });
  it('honors drop numbering and the exact 30000/1001 cadence', () => {
    const clock = new ArtClock({ ...config, rate: '29.97df', start: '01:00:59;28' });
    clock.receive(packet(28, 2, 59), source, 0);
    clock.receive(packet(29, 2, 59), source, 34);
    clock.receive(packet(0, 2, 0, 1), source, 67);
    clock.receive(packet(1, 2, 0, 1), source, 67);
    expect(clock.sample(67)).toMatchObject({ state: 'locking', accepted: 2, rejected: 2, ageMs: 33 });
    clock.receive(packet(2, 2, 0, 1), source, 67);
    expect(clock.sample(67)).toMatchObject({ state: 'locked', code: '01:01:00;02', position: 2002 / 30000 });
  });
  it('ignores foreign, malformed and stale packets without extending lock', () => {
    const clock = acquire();
    const bad = [
      packet(3).subarray(0, 18),
      new Uint8Array([...packet(3), 0]),
      packet(25),
      packet(3, 1, 60),
      packet(3, 1, 0, 60),
      packet(3, 1, 0, 0, 24),
      packet(3, 1, 0, 0, 1, 255),
      packet(3, 4),
    ];
    for (const [at, value] of [
      [0, 0],
      [7, 1],
      [8, 151],
      [9, 80],
      [11, 13],
    ]) {
      const p = packet(3);
      p[at] = value;
      bad.push(p);
    }
    for (const p of bad) clock.receive(p, source, 120);
    clock.receive(packet(3, 3), '192.0.2.4', 130);
    for (const t of [129, -1, NaN, Infinity]) clock.receive(packet(3), source, t);
    clock.receive(packet(2), source, 299);
    expect(clock.sample(329)).toMatchObject({
      locked: true,
      generation: 0,
      position: 0.08,
      ageMs: 249,
      accepted: 3,
      rejected: bad.length + 6,
    });
    clock.receive(packet(2), source, 330);
    expect(clock.sample(330)).toMatchObject({ state: 'lost', locked: false, generation: 1, ageMs: 250 });
    expect(clock.sample(1000).generation).toBe(1);
    expect(() => clock.sample(900)).toThrow(/monotonic/);
  });
  it('counts an outage even if the host never sampled it', () => {
    const clock = acquire();
    clock.receive(packet(3), source, 330);
    expect(clock.sample(330)).toMatchObject({ state: 'locking', generation: 1 });
    clock.receive(packet(4), source, 370);
    clock.receive(packet(5), source, 410);
    expect(clock.sample(410)).toMatchObject({ generation: 1, locked: true });
    const missed = acquire();
    for (let i = 3; i <= 5; i++) missed.receive(packet(i), source, 1000 + i * 40);
    expect(missed.sample(1200)).toMatchObject({ generation: 1, locked: true });
  });
  it('accepts small gaps and rejects a locate or reverse playback even on a quick relock', () => {
    const clock = acquire();
    clock.receive(packet(5), source, 198);
    expect(clock.sample(198)).toMatchObject({ locked: true, position: 0.2, generation: 0 });
    clock.receive(packet(9), source, 358);
    expect(clock.sample(358)).toMatchObject({ state: 'jump', locked: false, position: 0.36, generation: 1 });
    clock.receive(packet(10), source, 398);
    clock.receive(packet(11), source, 438);
    expect(clock.sample(438)).toMatchObject({ locked: true, generation: 1 });
    clock.receive(packet(3), source, 478);
    clock.receive(packet(4), source, 518);
    clock.receive(packet(5), source, 558);
    expect(clock.sample(558)).toMatchObject({ locked: true, generation: 2, position: 0.2 });
  });
  it('breaks lock on a valid label at the wrong rate and reacquires from three new frames', () => {
    const clock = acquire();
    clock.receive(packet(3, 3), source, 120);
    expect(clock.sample(120)).toMatchObject({
      state: 'rate',
      generation: 1,
      locked: false,
      code: '01:00:00:02',
      rejected: 1,
      ageMs: 40,
    });
    for (let i = 4; i <= 6; i++) clock.receive(packet(i), source, i * 40);
    expect(clock.sample(240)).toMatchObject({ state: 'locked', generation: 1 });
  });
  it('rejects a burst at startup and bounds accumulated clock error after lock', () => {
    const clock = new ArtClock(config);
    for (let i = 0; i < 25; i++) {
      clock.receive(packet(i), source, i);
      expect(clock.sample(i).locked).toBe(false);
    }
    const fast = acquire();
    for (let i = 3; i < 25; i++) fast.receive(packet(i), source, 80 + (i - 2) * 10);
    expect(fast.sample(301).locked).toBe(false);
    expect(fast.sample(301).generation).toBeGreaterThan(0);
  });
  it('preserves continuity across ten minutes of jitter, clock drift and sparse packet loss', () => {
    const clock = new ArtClock(config);
    for (let f = 0; f <= 15000; f++) {
      if (f % 19 === 14 || f % 19 === 15) continue;
      const [h, m, s, ff] = codeDigits(90000 + f, '25');
      const ms = 50 + f * 40.005 + Math.sin(f) * 11;
      clock.receive(packet(ff, 1, s, m, h), source, ms);
      if (f % 500 === 0 && f > 0)
        expect(clock.sample(ms)).toMatchObject({ locked: true, position: f / 25, generation: 0 });
    }
  });
});
