import { describe, it, expect } from 'vitest';
import { inspectLtc, LtcDecoder, type LtcFrame, ltcWav, ltcWord, maxFrames } from '../ltc';
import { fps, framesPerDay, parseCode, rates, type Rate } from '../timecode';

// libltc 1.3.2, little-endian bytes of LTCFrame after ltc_frame_set_parity.
// Keep fixed, independent vectors so that a shared encoder/decoder bug fails.
const ndf = '0302090d04030201fcbf';
const pal = '0302090504030209fcbf';
const df = '0306090504030201fcbf';
function unpack(hex: string) {
  const bytes = hex.match(/../g)!.map((x) => parseInt(x, 16));
  return Uint8Array.from({ length: 80 }, (_, i) => (bytes[i >> 3] >> (i % 8)) & 1);
}
// Independent square-wave reference. Zero flips polarity at the cell start,
// one flips at both the start and midpoint.
function square(hex: string, rate: Rate = '30') {
  const bitPeriod = 48000 / (80 * fps(rate));
  const audio = new Float32Array(Math.round(80 * bitPeriod));
  let sign = 0.2;
  unpack(hex).forEach((bit, i) => {
    audio.fill(-sign, Math.round(i * bitPeriod), Math.round((i + 1) * bitPeriod));
    if (bit) audio.fill(sign, Math.round((i + 0.5) * bitPeriod), Math.round((i + 1) * bitPeriod));
    else sign = -sign;
  });
  return audio;
}
async function channel(wav: Blob) {
  return Float32Array.from(new Int16Array(await wav.arrayBuffer(), 44), (v) => v / 32768);
}
function stream(data: Float32Array, rate: Rate = '30', hz = 48000) {
  const d = new LtcDecoder(rate, hz);
  const out: LtcFrame[] = [];
  for (let at = 0, k = 0; at < data.length; k++) {
    const n = [1, 37, 128, 231, 17, 1024][k % 6];
    out.push(...d.push(data.subarray(at, at + n)));
    at += n;
  }
  return out.concat(d.flush());
}

describe('linear timecode', () => {
  it.each(rates)('%s matches the libltc reference, including parity and the DF bit', (rate) => {
    const code = rate === '29.97df' ? '12:34:59;23' : '12:34:59:23';
    const hex = rate === '29.97df' ? df : rate === '25' ? pal : ndf;
    const frame = parseCode(code, rate);
    expect(ltcWord(frame, rate)).toEqual(unpack(hex));
    const audio = square(hex, rate);
    expect(stream(audio, rate)).toEqual([
      { code, frame, reverse: false, drop: rate === '29.97df', start: 0, end: audio.length },
    ]);
  });

  it.each(rates)(
    '%s file round trips across WAV chunks and midnight with exact sample lengths',
    async (rate) => {
      const day = framesPerDay(rate),
        count = 350;
      const file = ltcWav(day - 100, count, rate, 44100);
      const report = await inspectLtc(file, rate);
      const samples = Math.round(
        (count * 44100 * (rate.includes('.') ? 1001 : 1)) /
          (Math.round(fps(rate)) * (rate.includes('.') ? 1000 : 1)),
      );
      expect(file.type).toBe('audio/wav');
      expect(file.size).toBe(44 + samples * 2);
      expect(report).toMatchObject({
        count,
        sampleRate: 44100,
        duration: samples / 44100,
        breaks: 0,
        first: { frame: day - 100, start: 0 },
        last: { frame: 249, end: samples },
      });
      const reversed = stream((await channel(file)).reverse(), rate, 44100);
      expect(reversed).toHaveLength(count);
      expect(reversed.every((f, i) => f.reverse && f.frame === (day + 249 - i) % day)).toBe(true);
    },
  );
  it('rounds half samples exactly at fractional rates', () => {
    expect(ltcWav(0, 40, '23.976', 44100).size).toBe(44 + 73574 * 2);
    expect(ltcWav(0, 350, '29.97', 44100).size).toBe(44 + 515015 * 2);
  });
  it.each([47040, 48960])(
    'tracks a drifting %i Hz source through noise, gain and polarity changes',
    async (hz) => {
      const pcm = await channel(ltcWav(1770, 100, '29.97df', hz));
      const signal = pcm.map(
        (v, i) =>
          0.015 -
          v * (0.12 + 0.03 * ((i / 6000) % 3)) +
          0.0015 * Math.cos(i / 1.1) +
          0.0006 * Math.sin(i / 7.7),
      );
      const output = stream(signal, '29.97df');
      expect(output).toHaveLength(100);
      expect(output.every((x, i) => x.frame === 1770 + i)).toBe(true);
      expect(output[30].code).toBe('00:01:00;02');
    },
  );
  it('rejects impossible BCD digits, missing sync, illegal DF labels and a mismatched drop flag', () => {
    for (const hex of ['0a00000000000000fcbf', '0302090d04030201fcbe', df])
      expect(stream(square(hex))).toEqual([]);
    for (const hex of ['0004000001000000fcbf', ndf])
      expect(stream(square(hex, '29.97df'), '29.97df')).toEqual([]);
    expect(stream(square(ndf, '24'), '25')).toEqual([]);
  });
  it('resets the sample origin and rejects truncated, silent and broken words', async () => {
    const pcm = square(ndf);
    const decoder = new LtcDecoder('30', 48000);
    expect(decoder.push(pcm.subarray(0, -7))).toEqual([]);
    expect(decoder.flush()).toEqual([]);
    expect(decoder.push(new Float32Array(2000))).toEqual([]);
    decoder.reset();
    expect([...decoder.push(pcm), ...decoder.flush()][0].start).toBe(0);
    expect(decoder.flush()).toEqual([]);
    const data = await channel(ltcWav(100, 5));
    data[3600] = NaN;
    expect(stream(data).map((f) => f.frame)).toEqual([100, 101, 103, 104]);
  });
  it('preserves complete end words before digital silence and on high-rate drifting lines', async () => {
    const pcm = await channel(ltcWav(100, 3, '30', 192000));
    const padded = new Float32Array(pcm.length * 2 + 103);
    padded.set(pcm);
    padded.set(pcm, pcm.length + 103);
    const offline = new LtcDecoder('30', 188160, true);
    const cues = [...offline.push(padded), ...offline.flush()];
    expect(cues.map((f) => f.frame)).toEqual([100, 101, 102, 100, 101, 102]);
    expect(cues[2].end).toBe(pcm.length);
    expect(cues[3].start).toBe(pcm.length + 103);
    expect(cues[5].end).toBe(padded.length);
    const live = new LtcDecoder('30', 188160);
    expect(live.push(pcm).map((f) => f.frame)).toEqual([100, 101]);
    expect(live.push(new Float32Array(192000))).toEqual([]);
  });
  it('bounds output before allocation and validates its inputs', () => {
    expect(maxFrames()).toBe(108000);
    expect(maxFrames('29.97df')).toBe(107892);
    expect(maxFrames('25', 96000)).toBe(45000);
    for (const n of [0, -1, 0.5, NaN, Infinity, maxFrames() + 1]) expect(() => ltcWav(0, n)).toThrow();
    for (const n of [-1, NaN, 1.5, framesPerDay()]) expect(() => ltcWav(n, 1)).toThrow();
    for (const hz of [8000, 44100.5, Infinity, 768000]) expect(() => ltcWav(0, 1, '30', hz)).toThrow();
  });
});

describe('offline channel inspection', () => {
  it.each([
    [1, 8],
    [1, 24],
    [1, 32],
    [3, 32],
    [3, 64],
  ])('reads uncompressed WAVE_FORMAT_EXTENSIBLE subtype %i at %i bits', async (format, bits) => {
    const samples = square(ndf);
    const width = bits / 8;
    const payload = new DataView(new ArrayBuffer(samples.length * width));
    samples.forEach((v, i) => {
      const k = i * width;
      if (format === 3) {
        if (bits === 32) payload.setFloat32(k, v, true);
        else payload.setFloat64(k, v, true);
      } else if (bits === 8) payload.setUint8(k, 128 + Math.round(v * 128));
      else if (bits === 24) {
        const n = Math.round(v * 8388608);
        payload.setUint8(k, n & 255);
        payload.setInt16(k + 1, n >> 8, true);
      } else payload.setInt32(k, v * 2147483648, true);
    });
    const header = new DataView(await ltcWav(0, 1).slice(0, 44).arrayBuffer());
    header.setUint32(4, 60 + payload.byteLength, true);
    header.setUint32(16, 40, true);
    header.setUint16(20, 0xfffe, true);
    header.setUint32(28, width * 48000, true);
    header.setUint16(32, width, true);
    header.setUint16(34, bits, true);
    header.setUint32(40, payload.byteLength, true);
    const extension = new Uint8Array([
      22,
      0,
      bits,
      0,
      4,
      0,
      0,
      0,
      format,
      0,
      0,
      0,
      0,
      0,
      16,
      0,
      128,
      0,
      0,
      170,
      0,
      56,
      155,
      113,
    ]);
    const wav = new Blob([header.buffer.slice(0, 36), extension, header.buffer.slice(36), payload.buffer]);
    expect(await inspectLtc(wav)).toMatchObject({ count: 1, first: { code: '12:34:59:23' } });
  });
  it('reads the second channel of a stereo WAV with leading silence, odd padded metadata and a jump', async () => {
    const file = ltcWav(100, 6);
    const header = new DataView(await file.slice(0, 44).arrayBuffer());
    const prefix = 357;
    const sound = new Int16Array((prefix + 6 * 1600) * 2);
    const left = new Int16Array(await file.arrayBuffer(), 44);
    const right = new Int16Array(await ltcWav(300, 3).arrayBuffer(), 44);
    left.set(right, 3 * 1600);
    left.forEach((v, i) => (sound[(prefix + i) * 2 + 1] = v));
    const junk = Uint8Array.from([74, 85, 78, 75, 1, 0, 0, 0, 0, 0]);
    header.setUint32(4, 36 + junk.length + sound.byteLength, true);
    header.setUint16(22, 2, true);
    header.setUint32(28, 4 * 48000, true);
    header.setUint16(32, 4, true);
    header.setUint32(40, sound.byteLength, true);
    const stereo = new Blob([header.buffer.slice(0, 36), junk, header.buffer.slice(36), sound]);
    await expect(inspectLtc(stereo)).rejects.toThrow(/No complete/);
    await expect(inspectLtc(stereo, '30', 2)).rejects.toThrow(/channel/);
    expect(await inspectLtc(stereo, '30', 1)).toMatchObject({
      first: { start: prefix, end: prefix + 1600, frame: 100 },
      last: { frame: 302, end: prefix + 9600 },
      count: 6,
      breaks: 1,
      duration: (prefix + 9600) / 48000,
    });
  });
  it('rejects truncated files and incompatible channels or encodings', async () => {
    const wav = ltcWav(0, 3);
    await expect(inspectLtc(wav.slice(0, -1))).rejects.toThrow(/Truncated/);
    await expect(inspectLtc(wav, '29.97df')).rejects.toThrow(/No complete/);
    await expect(inspectLtc(new Blob(['unrelated data']))).rejects.toThrow(/RIFF/);
    const mp3 = new Blob([wav.slice(0, 20), Uint8Array.from([85, 0]), wav.slice(22)]);
    await expect(inspectLtc(mp3)).rejects.toThrow(/uncompressed PCM/);
  });
});
