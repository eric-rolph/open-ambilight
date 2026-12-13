import { describe, expect, it } from 'vitest';
import { effectsCsv, effectsMidi, effectsVtt, powerCsv } from '../bundle';
import { makeFx } from '../fx';
import { createShow } from '../presets';

function example() {
  const s = createShow('desk');
  s.bpm = 120;
  s.duration = 60;
  s.effects = [
    { ...makeFx('confetti', 4, 60, 120, 3), name: '=A1 & "confetti" --> <b>' },
    { ...makeFx('snow', 0.125, 60, 120, 5), name: 'Café' },
    { ...makeFx('fog', 2, 60, 120, 12), name: 'Draft only', enabled: false },
  ];
  return s;
}

// Independent byte-level parser. Refuse every status except meta and every
// event type except tempo, marker and end of track.
function inspect(bytes: Uint8Array) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decode = (start: number, end: number) => new TextDecoder().decode(bytes.slice(start, end));
  expect(decode(0, 4)).toBe('MThd');
  expect(data.getUint32(4)).toBe(6);
  expect(data.getUint16(8)).toBe(0);
  expect(data.getUint16(10)).toBe(1);
  const ppq = data.getUint16(12);
  expect(ppq).toBe(480);
  expect(decode(14, 18)).toBe('MTrk');
  expect(data.getUint32(18)).toBe(bytes.length - 22);
  let index = 22,
    ticks = 0,
    tempo = 0;
  function quantity() {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const byte = data.getUint8(index++);
      value = value * 128 + (byte & 127);
      if (!(byte & 128)) return value;
    }
    throw Error('Invalid variable length');
  }
  const markers: { time: number; text: string }[] = [];
  const seconds = () => (ticks * tempo) / ppq / 1e6;
  while (index < bytes.length) {
    ticks += quantity();
    expect(bytes[index++]).toBe(255);
    const type = bytes[index++],
      size = quantity();
    if (type === 81) {
      expect(size).toBe(3);
      expect(ticks).toBe(0);
      tempo = data.getUint16(index) * 256 + bytes[index + 2];
    } else if (type === 6) {
      markers.push({ time: seconds(), text: decode(index, index + size) });
    } else if (type === 47) {
      expect(size).toBe(0);
      expect(index).toBe(bytes.length);
      return { markers, tempo, end: seconds() };
    } else throw Error('Unexpected event type ' + type);
    index += size;
  }
  throw Error('Missing track end');
}

describe('human-readable effects planning timelines', () => {
  it('orders by measured time with stable source numbers, formula-safe CSV and escaped WebVTT', () => {
    const s = example(),
      csv = effectsCsv(s),
      subtitles = effectsVtt(s);
    expect(csv.indexOf('FX 2')).toBeLessThan(csv.indexOf('FX 1'));
    expect(csv).toContain('00:00:00.125');
    expect(csv).toContain('"Draft only","Muted"');
    expect(csv).toContain('"\'=A1 & ""confetti""');
    s.fixtures[0].circuit = ' @Formula';
    expect(powerCsv(s)).toContain('"\' @Formula"');
    expect(subtitles).toMatch(/^WEBVTT\n\n00:00:00.125 --> 00:00:05.125/);
    expect(subtitles).toContain('FX 2 · Café');
    expect(subtitles).toContain('&amp; "confetti" --&gt; &lt;b&gt;');
    expect(subtitles).not.toContain('Draft only');
    expect(subtitles.match(/-->/g)).toHaveLength(2);
  });
  it('outputs tempo and ordered IN/OUT meta markers without any playback or device messages', () => {
    const s = example();
    const file = inspect(effectsMidi(s));
    expect(file.tempo).toBe(500000);
    expect(file.end).toBe(60);
    expect(file.markers.map((x) => x.time)).toEqual([0.125, 4, 5.125, 7]);
    expect(file.markers[0].text).toBe('IN FX 2 Cafe (snow)');
    expect(file.markers[3].text).toMatch(/^OUT FX 1 /);
    expect(file.markers.some((x) => x.text.includes('Draft only'))).toBe(false);
  });
  it('supports four-byte delta time at maximum duration and long marker names', () => {
    const s = example();
    s.duration = 86400;
    s.bpm = 240;
    s.effects = [{ ...makeFx('snow', 86399, 86400, 240, 1), name: 'a'.repeat(128) }];
    const { markers, end } = inspect(effectsMidi(s));
    expect(end).toBe(86400);
    expect(markers.map((m) => m.time)).toEqual([86399, 86400]);
    expect(markers[0].text.length).toBeGreaterThan(127);
    expect(effectsVtt(s)).toContain('23:59:59.000 --> 24:00:00.000');
  });
  it('checks invalid clips and supports empty projects', () => {
    const s = example();
    s.effects![0].duration = -1;
    for (const exportFile of [effectsMidi, effectsCsv, effectsVtt]) expect(() => exportFile(s)).toThrow();
    s.effects = [];
    expect(effectsVtt(s)).toBe('WEBVTT\n\n');
    expect(inspect(effectsMidi(s)).markers).toEqual([]);
  });
});
