import { createSpectrum, PLAYER_AUDIO_BINS } from './playerAudioSpectrum';

export type SpectrumBlock = {
  channels: Float32Array[];
  ends: Uint32Array;
};

/** Retain only the smoothed spectrum between blocks. The incoming PCM
 * already includes any overlap, including partial windows at the boundaries. */
export function createBlockReader(channelCount: number) {
  const spectrum = createSpectrum(channelCount);
  return ({ channels, ends }: SpectrumBlock) => {
    const bins = new Uint8Array(ends.length * PLAYER_AUDIO_BINS);
    const source = {
      copyFromChannel(out: Float32Array, channel: number, start: number) {
        out.set(channels[channel].subarray(start, start + out.length));
      },
    };
    for (let i = 0; i < ends.length; i++)
      bins.set(spectrum.sample(source, ends[i]), i * PLAYER_AUDIO_BINS);
    return bins;
  };
}

if (typeof self !== 'undefined' && typeof document === 'undefined') {
  let read: ReturnType<typeof createBlockReader> | undefined;
  self.onmessage = ({ data }: MessageEvent<SpectrumBlock>) => {
    try {
      read ??= createBlockReader(data.channels.length);
      const bytes = read(data);
      self.postMessage(bytes, { transfer: [bytes.buffer] });
    } catch (e) {
      self.postMessage({ error: e instanceof Error ? e.message : 'Music analysis failed.' });
    }
  };
}
