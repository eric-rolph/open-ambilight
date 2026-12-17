import { allocFseq, fseqHeaderSize, readFseq } from './fseq';
import { wallCapture, wallProducer } from './fseqWall';
import type { AudioAnalysisFrame } from '../types';
import { validFraming } from './framing';
import type { Show } from './model';
import { recordingAnalysis, recordingHash, recordingLength } from './nightfallRecording';
import type { TraceSource } from './outputTrace';
import { buildPatch, encodeDmx, type Patch } from './patch';
import { PLAYER_AUDIO_BINS, PLAYER_AUDIO_HZ } from './playerAudioSpectrum';
import { PlayerCore } from './playerCore';
import { playerSignal } from './playerRenderer';

export type FseqRequest = {
  show: Show;
  start: number;
  end: number;
  stepMs: number;
  audio: TraceSource;
  sensitivity: number;
  bins?: Uint8Array;
  wallLevel?: number;
};
export type FseqProgress = (fraction: number) => void;

function layout(
  patch: Patch,
  duration: number,
  start: number,
  end: number,
  stepMs: number,
  wallLevel?: number,
) {
  if (
    !Number.isFinite(duration) ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    end > duration
  )
    throw Error('Choose a nonempty interval inside this timeline.');
  if (![20, 25, 40, 50, 100].includes(stepMs))
    throw Error('Use a frame interval of 20, 25, 40, 50 or 100 ms.');
  if (!patch.valid) throw Error('Check the lighting patch. ' + patch.errors[0]);
  let last = 0,
    enabled = 0;
  for (const { endUniverse, endChannel, fixture: f } of patch.rows) {
    last = Math.max(last, (endUniverse - 1) * 512 + endChannel);
    if (!f.enabled) continue;
    if (
      f.personality &&
      !f.personality.catalog &&
      f.personality.channels.some((ch) => ch.role === 'fixed' && ch.value)
    )
      throw Error('Review ' + f.name + '. Custom nonzero fixed controls cannot be rendered to FSEQ.');
    enabled++;
  }
  if (!enabled) throw Error('No enabled lighting fixtures to render.');
  // Align Studio's dense frames to four bytes. Retain U1/1, gaps and disabled allocations.
  const channels = Math.ceil(last / 4) * 4;
  const frames = Math.max(1, Math.ceil(((end - start) * 1000) / stepMs - 1e-9));
  const warmup = Math.max(0, Math.ceil((start * 1000) / stepMs - 1e-9));
  const bytes = fseqHeaderSize(wallProducer(start, wallLevel)) + channels * frames;
  if (bytes > 512 * 1024 * 1024)
    throw Error('FSEQ exceeds 512 MiB. Shorten the interval, lower the rate or review gaps in the patch.');
  if (frames > 500000) throw Error('Limit FSEQ exports to 500,000 frames. Choose a shorter interval.');
  if (channels > 1048576)
    throw Error('FSEQ supports up to 1,048,576 linear channels. Review high universe numbers.');
  return { channels, frames, stepMs, bytes, universes: patch.universes, enabled, warmup };
}

export function fseqSize(show: Show, start: number, end: number, stepMs: number, wallLevel?: number) {
  return layout(buildPatch(show.fixtures), show.duration, start, end, stepMs, wallLevel);
}

function makePlayer(
  { show, audio, sensitivity, bins }: FseqRequest,
  sample: (a: AudioAnalysisFrame) => void,
) {
  if (
    !['measured', 'clock', 'nightfall', 'recording'].includes(audio) ||
    !Number.isFinite(sensitivity) ||
    sensitivity < 0.2 ||
    sensitivity > 3
  )
    throw Error('Choose a supported audio source and sensitivity from 0.2 to 3.');
  if (
    audio === 'measured' &&
    (show.beatSha256 !== recordingHash || Math.abs(show.duration - recordingLength) >= 0.001)
  )
    throw Error('Nightfall analysis requires the matching recorded timeline.');
  if (
    audio === 'recording' &&
    (!(bins instanceof Uint8Array) ||
      Math.abs(bins.length / (PLAYER_AUDIO_BINS * PLAYER_AUDIO_HZ) - show.duration) > 0.13)
  )
    throw Error('Choose a recording analysis that matches the show duration.');
  const probe =
    audio === 'measured'
      ? (t: number) => recordingAnalysis(t, sensitivity)
      : playerSignal({ show, audio, sensitivity, mode: 'timeline' }, bins ?? new Uint8Array());
  // Only lighting fixtures reach the encoder. The detached timeline has no stage FX or network transport.
  const core = new PlayerCore({ ...show, effects: undefined }, 'timeline', (t) => {
    const music = probe(t);
    sample(music);
    return music;
  });
  core.command('go', 0);
  return core;
}

// Copy only enabled, allocated spans. Never copy OAD headers, address records, motor hold
// masks, disabled fixture poses or padding. Coalesce adjacent spans in the same universe.
function routes(patch: Patch) {
  const spans = patch.rows
    .flatMap(({ fixture, spans, channels }) => {
      const width = fixture.personality ? channels : channels / fixture.ledCount;
      return fixture.enabled
        ? spans.map(({ offset, count, universe, channel }) => ({
            src: offset,
            dst: (universe - 1) * 512 + channel - 1,
            length: count * width,
          }))
        : [];
    })
    .sort((a, b) => a.src - b.src);
  const merged: typeof spans = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && last.src + last.length === span.src && last.dst + last.length === span.dst)
      last.length += span.length;
    else merged.push(span);
  }
  return merged;
}

function capture(q: FseqRequest, progress?: FseqProgress) {
  const { start, end, stepMs } = q;
  let music: AudioAnalysisFrame | undefined;
  const startPlayer = () =>
    makePlayer(q, (a) => {
      music = a;
    });
  let player = startPlayer();
  const size = layout(player.patch, q.show.duration, start, end, stepMs, q.wallLevel);
  const wall = wallCapture(q);
  const applied = wall && new Uint8Array(size.frames);
  const { warmup, frames } = size;
  // Decimal time fields may land a fraction of a nanosecond off the frame grid.
  const ms = start * 1000;
  const origin = Math.abs(ms - Math.round(ms)) < 1e-7 ? Math.round(ms) : ms;
  const spans = routes(player.patch);
  let cursor = -1,
    packet: Uint8Array<ArrayBuffer> | undefined;
  const every = Math.max(1, Math.ceil((warmup + frames) / 500));
  function tick(ms: number, done: number) {
    const frame = player.tick(ms);
    if (done % every === 0 && done < warmup + frames) progress?.(done / (warmup + frames));
    return frame;
  }
  function readPacket(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= frames)
      throw Error('Choose a frame within the FSEQ interval.');
    if (index < cursor) {
      player = startPlayer();
      cursor = -1;
    }
    // Replay history on the requested grid so motion damping, detector envelopes and
    // recorded takes at an aligned excerpt match the same frames in a whole-show export.
    if (cursor === -1) {
      for (let i = 0; i < warmup; i++) tick(i * stepMs, i + 1);
    }
    if (cursor < index) {
      for (let i = cursor + 1; i < index; i++) tick(origin + i * stepMs, warmup + i + 1);
      const frame = tick(origin + index * stepMs, warmup + index + 1);
      for (const a of frame.aim.values()) {
        if (
          (a.framing !== undefined && !validFraming(a.framing)) ||
          ![a.pan, a.tilt, a.zoom ?? 0, a.focusDistance ?? 0, a.iris ?? 1, a.frost ?? 0].every(
            Number.isFinite,
          )
        )
          throw Error('Invalid motor target. Check the lighting show.');
      }
      const status = player.status();
      const rgb =
        wall && !status.blackout
          ? wall.render(frame, player.preview, status.cue - 1, status.time, music)
          : frame.rgb;
      if (applied) applied[index] = Number(rgb !== frame.rgb);
      packet = encodeDmx(player.patch, rgb, status.blackout, frame.aim, packet);
      cursor = index;
    }
    return packet!;
  }
  function write(index: number, out: Uint8Array) {
    const bytes = readPacket(index);
    for (const { src, dst, length } of spans) out.set(bytes.subarray(src, src + length), dst);
  }
  return { size, write, readPacket, patch: player.patch, applied, destroy: () => wall?.destroy() };
}

/** Sample a caller-owned frame. Advance on the timeline, restart history for reverse seeks. */
export function createFseqSampler(req: FseqRequest) {
  const { size, write, destroy } = capture(structuredClone(req));
  return Object.assign(
    (frameIndex: number) => {
      const frame = new Uint8Array(size.channels);
      write(frameIndex, frame);
      return frame;
    },
    { destroy },
  );
}

/** Fill a single FSEQ allocation in order. No parallel flat copy of the file is needed. */
export function renderFseq(req: FseqRequest, progress?: FseqProgress, report?: (frames: Uint8Array) => void) {
  progress?.(0);
  const { size, write, applied, destroy } = capture(req, progress);
  try {
    const { file, data } = allocFseq(size, wallProducer(req.start, req.wallLevel));
    for (let i = 0; i < size.frames; i++) write(i, data.subarray(i * size.channels, (i + 1) * size.channels));
    if (applied) {
      if (!applied.includes(1))
        throw Error(
          'Programmed lighting owns every frame in this range. Choose another range or disable the wall.',
        );
      report?.(applied);
    }
    progress?.(1);
    return file;
  } finally {
    destroy();
  }
}

export type FseqComparison = {
  frames: number;
  channels: number;
  stepMs: number;
  mismatchedFrames: number;
  mismatchedChannels: number;
  changedValues: number;
  maxDelta: number;
  /** Zero-based file frame, one-based absolute channel. */
  first?: { frame: number; channel: number; studio: number; file: number };
};

/** Compare against the encoded Studio packet directory, independent of the FSEQ writer's
 * span routing. Checks muted fixtures and every address gap, including sparse holes. */
export function compareFseq(req: FseqRequest, bytes: Uint8Array, progress?: FseqProgress): FseqComparison {
  progress?.(0);
  const file = readFseq(bytes);
  const { size, readPacket, patch, destroy } = capture(req, progress);
  try {
    const { frames, channels, stepMs } = size;
    if (file.frames !== frames || file.channels !== channels || file.stepMs !== stepMs)
      throw Error('The frame count, channel count and step must match the Studio interval.');
    const result: FseqComparison = {
      frames,
      channels,
      stepMs,
      mismatchedFrames: 0,
      mismatchedChannels: 0,
      changedValues: 0,
      maxDelta: 0,
    };
    const seen = new Uint8Array(channels),
      studio = new Uint8Array(channels);
    // Only disabled motion/custom fixtures can retain pose bytes, and neither splits
    // across universes. A disabled strip may share its universe tail with other lights.
    const muted = patch.rows
      .filter((row) => !row.fixture.enabled && (row.custom || row.fixture.profile === 'head'))
      .map((row) => {
        const end = (row.endUniverse - 1) * 512 + row.endChannel;
        return { start: end - row.channels, end };
      });
    for (let frame = 0; frame < frames; frame++) {
      const actual = file.frame(frame),
        packet = readPacket(frame);
      const view = new DataView(packet.buffer, packet.byteOffset, packet.length);
      for (let j = 0; j < view.getUint16(4); j++) {
        const record = 8 + 514 * j,
          offset = (view.getUint16(record) - 1) * 512;
        studio.set(packet.subarray(record + 2, record + 2 + Math.min(512, channels - offset)), offset);
      }
      for (const span of muted) studio.fill(0, span.start, span.end);
      let changed = false;
      for (let k = 0; k < channels; k++) {
        if (actual[k] === studio[k]) continue;
        changed = true;
        if (!seen[k]) {
          seen[k] = 1;
          result.mismatchedChannels++;
        }
        result.changedValues++;
        result.maxDelta = Math.max(result.maxDelta, Math.abs(actual[k] - studio[k]));
        result.first ??= { frame, channel: k + 1, studio: studio[k], file: actual[k] };
      }
      if (changed) result.mismatchedFrames++;
    }
    progress?.(1);
    return result;
  } finally {
    destroy();
  }
}
