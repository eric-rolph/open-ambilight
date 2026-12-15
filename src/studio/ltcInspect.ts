import { checkSampleRate, LtcDecoder, type LtcFrame } from './ltcDecoder';
import { fps, framesPerDay, type Rate } from './timecode';

export interface LtcReport {
  first: LtcFrame;
  last: LtcFrame;
  count: number;
  sampleRate: number;
  duration: number;
  breaks: number;
  groupChanges: number;
}

async function read(file: Blob, offset: number, length: number) {
  const data = await file.slice(offset, offset + length).arrayBuffer();
  if (data.byteLength !== length) throw Error('Incomplete WAV data.');
  return new DataView(data);
}

function pcmFormat(data: DataView) {
  if (data.byteLength < 16) throw Error('Incomplete WAV format.');
  let format = data.getUint16(0, true);
  const channels = data.getUint16(2, true),
    sampleRate = data.getUint32(4, true);
  const stride = data.getUint16(12, true),
    bits = data.getUint16(14, true),
    width = bits / 8;
  if (format === 0xfffe) {
    // WAVE_FORMAT_EXTENSIBLE. Only the standard PCM/IEEE subtypes qualify.
    if (
      data.byteLength < 40 ||
      data.getUint16(16, true) < 22 ||
      data.getUint32(28) !== 0x00001000 ||
      data.getUint32(32) !== 0x800000aa ||
      data.getUint32(36) !== 0x00389b71
    )
      throw Error('Unsupported extended WAV encoding.');
    format = data.getUint32(24, true);
  }
  checkSampleRate(sampleRate);
  if (
    !channels ||
    channels > 64 ||
    stride !== width * channels ||
    data.getUint32(8, true) !== sampleRate * stride ||
    !((format === 1 && [8, 16, 24, 32].includes(bits)) || (format === 3 && [32, 64].includes(bits)))
  )
    throw Error('Use uncompressed PCM or floating-point WAV audio.');
  return { format, channels, sampleRate, stride, width };
}

async function readHeader(file: Blob) {
  const header = await read(file, 0, 12);
  if (header.getUint32(0) !== 0x52494646 || header.getUint32(8) !== 0x57415645)
    throw Error('Choose an uncompressed RIFF/WAVE file.');
  const end = 8 + header.getUint32(4, true);
  if (end > file.size) throw Error('Truncated WAV file.');
  let pcm: ReturnType<typeof pcmFormat> | undefined;
  let chunks = 0;
  for (let p = 12; p + 8 <= end;) {
    if (++chunks > 4096) throw Error('Too many WAV chunks.');
    const chunk = await read(file, p, 8);
    const id = chunk.getUint32(0),
      size = chunk.getUint32(4, true);
    p += 8;
    if (p + size > end) throw Error('Truncated WAV payload.');
    if (id === 0x666d7420) pcm = pcmFormat(await read(file, p, Math.min(40, size)));
    if (id === 0x64617461) {
      if (!pcm || !size || size % pcm.stride !== 0) throw Error('Missing or incomplete WAV samples.');
      return { ...pcm, offset: p, samples: size / pcm.stride };
    }
    p += size + (size & 1);
  }
  throw Error('Missing WAV audio data.');
}

/** Read just the selected interleaved channel in bounded slices. No media
 * elements or AudioContext: inspection cannot monitor the signal to speakers. */
export async function inspectLtc(file: Blob, rate: Rate = '30', channel = 0): Promise<LtcReport> {
  const { format, channels, sampleRate, stride, width, offset, samples } = await readHeader(file);
  if (!Number.isInteger(channel) || channel < 0 || channel >= channels)
    throw Error('Choose a channel present in this ' + channels + '-channel WAV.');
  const decoder = new LtcDecoder(rate, sampleRate, true);
  const day = framesPerDay(rate),
    period = sampleRate / fps(rate);
  let first: LtcFrame | undefined,
    last: LtcFrame | undefined,
    breaks = 0,
    groupChanges = 0,
    count = 0;
  const append = (frames: LtcFrame[]) => {
    for (const f of frames) {
      if (
        last &&
        (f.reverse !== last.reverse ||
          f.frame !== (last.frame + (last.reverse ? -1 : 1) + day) % day ||
          Math.abs(f.start - last.end) > period / 3)
      )
        breaks++;
      if (last && f.groups !== last.groups) groupChanges++;
      first ??= f;
      last = f;
      count++;
    }
  };
  const block = Math.min(131072, Math.floor(1048576 / stride));
  const audio = new Float32Array(block);
  for (let at = 0; at < samples; at += block) {
    const n = Math.min(samples - at, block);
    const data = await read(file, offset + at * stride, n * stride);
    for (let i = 0, k = channel * width; i < n; i++, k += stride) {
      if (format === 3) audio[i] = width === 4 ? data.getFloat32(k, true) : data.getFloat64(k, true);
      else if (width === 1) audio[i] = (data.getUint8(k) - 128) / 128;
      else if (width === 2) audio[i] = data.getInt16(k, true) / 32768;
      else if (width === 3) audio[i] = (data.getInt16(k + 1, true) * 256 + data.getUint8(k)) / 8388608;
      else audio[i] = data.getInt32(k, true) / 2147483648;
    }
    append(decoder.push(audio.subarray(0, n)));
  }
  append(decoder.flush());
  if (!first || !last)
    throw Error('No complete LTC frames at this rate. Check the audio channel and drop-frame setting.');
  return { first, last, count, sampleRate, duration: samples / sampleRate, breaks, groupChanges };
}
