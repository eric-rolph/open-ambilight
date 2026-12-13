import { analyzeSpectrumBins, createAgcOnsetState, EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import type { AudioAnalysisFrame } from '../types';
import { createSpectrum } from './playerAudioSpectrum';

const fps = 60;
const block = 4 * fps;

/** Read local PCM without a transport, output node, clock or whole-song analysis pass.
 * Keep one probe per track/grid. Repeated seeks and before/after comparisons always
 * give the same frame, even if playback or rendering runs at a different frame rate. */
export function fileProbe(
  buffer: AudioBuffer,
  bpm: number,
  offset: number,
  sensitivity: number,
): (seconds: number) => AudioAnalysisFrame {
  const { sampleRate, numberOfChannels, length } = buffer;
  if (!(sampleRate > 0 && numberOfChannels > 0 && length > 0)) throw Error('Choose a decoded recording.');
  const tempo = Number.isFinite(bpm) && bpm > 0 ? bpm : 120;
  const pickup = Number.isFinite(offset) ? offset : 0;
  const gain = Number.isFinite(sensitivity) ? sensitivity : 1;
  const analyzer = createSpectrum(numberOfChannels);
  // Never retain a channel view that starting a fresh playback node could detach.
  const source = typeof buffer.copyFromChannel === 'function' ? buffer : {
    copyFromChannel(out: Float32Array, channel: number, start: number) {
      out.set(buffer.getChannelData(channel).subarray(start, start + out.length));
    },
  };
  function spectrum(tick: number) {
    return analyzer.sample(source, Math.min(length, Math.round(((tick + 1) * sampleRate) / fps)));
  }

  // Replay a fixed four-second history for each block. This bounds a cold seek
  // independently of track length while preserving onset, AGC and section memory.
  // Cache recent blocks for scrubbing, comparison and repeat executor checks.
  let agc = createAgcOnsetState();
  let anchor = 0;
  let next = 0;
  const cache: AudioAnalysisFrame[] = [];
  const tags = new Int32Array(4 * block).fill(-1);
  function sample(tick: number) {
    const slot = tick % tags.length;
    if (tags[slot] === tick) return cache[slot];
    const first = tick - (tick % block);
    if (first !== anchor || tick < next) {
      anchor = first;
      next = Math.max(0, first - block);
      analyzer.reset();
      agc = createAgcOnsetState();
    }
    for (; next <= tick; next++) {
      const frame = analyzeSpectrumBins(spectrum(next), gain, agc, ((next + 1) * 1000) / fps);
      if (next >= first) {
        const i = next % tags.length;
        tags[i] = next;
        cache[i] = frame;
      }
    }
    return cache[slot];
  }

  return (seconds) => {
    const time = Number.isFinite(seconds) ? seconds : 0;
    const beat = Math.max(0, ((time - pickup) * tempo) / 60);
    const frame =
      Number.isFinite(seconds) && time >= 0 && time < length / sampleRate
        ? sample(Math.floor(time * fps))
        : EMPTY_AUDIO_ANALYSIS;
    return {
      ...frame,
      bands5: [...frame.bands5],
      bpmEstimate: tempo,
      beatCount: Math.floor(beat),
      beatPhase: beat % 1,
      barBeat: Math.floor(beat) % 4,
      barCount: Math.floor(beat / 4),
    };
  };
}
