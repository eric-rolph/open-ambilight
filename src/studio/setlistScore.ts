import { numberIn, validateShow, type Show } from './model';
import { scanTrack, type SongMap } from './songScan';
import { arrangeMap } from './motif';
import { identifyAudio, reference } from './audioIdentity';
import {
  activeRoles,
  initialDirection,
  musicScore,
  stageMap,
  styles,
  chapters,
  type Direction,
} from './score';
import { scoreFx, type FxStyle } from './fxScore';
import { designSongPage } from './songPlaybacks';
import { maxPages, pageSize } from './executors';

export interface SetlistScoreOptions {
  style: Direction['style'];
  fx: boolean;
  desk: boolean;
  variation: number;
}

const atmospheres: Record<Direction['style'], FxStyle> = {
  prism: 'festival',
  nocturne: 'cinema',
  inferno: 'festival',
  chrome: 'club',
  lagoon: 'cinema',
  candy: 'festival',
  velvet: 'cinema',
  ice: 'winter',
};

function plan(base: Show, options: SetlistScoreOptions) {
  if (
    !Object.hasOwn(styles, options.style) ||
    !Number.isSafeInteger(options.variation) ||
    options.variation < 0
  )
    throw Error('Choose a Director style and a nonnegative whole variation number.');
  const groups = activeRoles(base.fixtures);
  if (!groups.length) throw Error('Enable a fixture in your base rig before generating songs.');
  if (!options.desk) return { groups, page: 0 };
  const used = new Set((base.executors ?? []).map((x) => Math.ceil(x.slot / pageSize)));
  for (let page = 1; page <= maxPages; page++) if (!used.has(page)) return { groups, page };
  throw Error('Free one complete playback page in the base show or turn off song playbacks.');
}

function checkAnalysis(map: SongMap) {
  if (
    !numberIn(map.duration, 1, 86400) ||
    !numberIn(map.bpm, 40, 240) ||
    !numberIn(map.offset, 0, 60 / map.bpm)
  )
    throw Error('Check the track length, tempo and beat offset. Analyze this file again.');
  if (!Array.isArray(map.moments) || !map.moments.length || map.moments.length > 512)
    throw Error('Choose a song with 1–512 analyzed sections.');
  const unit = (v: number) => numberIn(v, 0, 1);
  const p = map.profile;
  if (
    p &&
    (![p.low, p.air, p.tone, p.attacks].every(unit) ||
      !Number.isInteger(p.pitch) ||
      !numberIn(p.pitch, 0, 11))
  )
    throw Error('Invalid musical profile. Analyze this file again.');
  for (const [i, m] of map.moments.entries()) {
    if (
      !m ||
      !chapters.includes(m.scene) ||
      !Number.isFinite(m.time) ||
      (i === 0 ? m.time !== 0 : m.time <= map.moments[i - 1].time) ||
      m.time >= map.duration ||
      ![m.energy, m.bass, m.brightness, m.confidence].every(unit) ||
      !Number.isSafeInteger(m.motif) ||
      m.motif < 0 ||
      (m.phrase !== undefined && (!Number.isSafeInteger(m.phrase) || m.phrase < 0)) ||
      typeof m.reason !== 'string'
    )
      throw Error(
        'Check the timing and musical analysis for section ' + (i + 1) + '. Analyze this file again.',
      );
  }
}

// Track identity and structure, independent of batch order. The chosen
// variation advances Director's normal color and orchestration sequence.
function songSeed(name: string, map: SongMap, variation: number) {
  const text = JSON.stringify([
    name.normalize('NFC'),
    map.bpm,
    map.duration,
    map.moments.map((m) => [m.scene, m.time, m.motif]),
  ]);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (((hash >>> 0) % 360) + (variation % 360)) % 360;
}

/** A new, editable song draft. Preserve the rig and programmed playbacks,
 * never carry timed events or visual effects over from a different recording. */
export function scoreSong(base: Show, map: SongMap, name: string, options: SetlistScoreOptions): Show {
  const { groups, page } = plan(base, options);
  checkAnalysis(map);
  map = arrangeMap(map);
  const title =
    name
      .replace(/[\x00-\x1f]/g, ' ')
      .trim()
      .slice(0, 256)
      .replace(/[\uD800-\uDBFF]$/, '') || 'Untitled song';
  const seed = songSeed(title, map, options.variation);
  const concept = musicScore(options.style, seed, map.bpm, map.moments, groups, map.profile);
  const cues = stageMap(
    map,
    concept,
    { ...initialDirection, style: options.style, quality: 'offline' },
    groups,
    base.fixtures,
  );
  // Disconnect draft objects from the base and sibling songs. Copy neither
  // the old cues nor their orphaned takes, especially for large setlists.
  const {
    cues: oldCues,
    effects: oldEffects,
    lyrics: oldLyrics,
    take: oldTake,
    beatSha256: oldRecording,
    timecode: oldClock,
    ...rig
  } = base;
  const show: Show = {
    ...structuredClone(rig),
    name: title,
    bpm: map.bpm,
    beatOffset: map.offset,
    ...(oldClock ? { timecode: { ...oldClock, markers: [] } } : {}),
    duration: map.duration,
    cues,
  };
  if (options.fx) {
    show.effects = scoreFx(show, atmospheres[options.style], map);
    for (const clip of show.effects) clip.seed = (clip.seed + seed * 337) % 65536;
  }
  if (page) {
    try {
      const bank = designSongPage(show, page);
      show.executors = [...(show.executors ?? []), ...bank.executors].sort((a, b) => a.slot - b.slot);
      show.take = bank.take;
    } catch (error) {
      throw Error(
        (error instanceof Error ? error.message + ' ' : '') +
          'Check the playback bank or turn off song playbacks.',
      );
    }
  }
  return validateShow(show);
}

// Web Audio decoding has no AbortSignal argument. Reject promptly on cancel
// and discard late results. The analysis worker handles its own termination.
export function cancellable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason ?? new DOMException('Cancelled', 'AbortError'));
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Decode without opening an audio sink. Callers retain only the analysis
 * and let the decoded audio go before moving to the next song. */
export async function decodeScoreAudio(
  file: File,
  signal: AbortSignal,
  stage: (text: string) => void,
): Promise<AudioBuffer> {
  signal.throwIfAborted();
  if (!file.size) throw Error('The file is empty. Choose a local audio recording.');
  stage('Reading local file');
  let data: ArrayBuffer;
  try {
    data = await cancellable(file.arrayBuffer(), signal);
    signal.throwIfAborted();
    await cancellable(identifyAudio(file, data), signal);
  } catch {
    signal.throwIfAborted();
    throw Error('Unable to read this file. Check that it is available on this computer and select it again.');
  }
  stage('Decoding audio');
  if (typeof OfflineAudioContext === 'undefined')
    throw Error('Use a browser with offline Web Audio decoding to analyze local songs.');
  let audio: AudioBuffer;
  try {
    // The worker uses a 10 ms envelope and pitch sketch. Decode at 24 kHz
    // to retain its treble band while bounding the PCM cost of long tracks.
    const context = new OfflineAudioContext(1, 1, 24000);
    audio = await cancellable(context.decodeAudioData(data), signal);
  } catch {
    signal.throwIfAborted();
    throw Error('Cannot decode this track. Try an unprotected WAV or MP3 file supported by your browser.');
  }
  signal.throwIfAborted();
  if (!numberIn(audio.duration, 1, 7200)) throw Error('Choose a song between one second and two hours long.');
  return audio;
}

export async function scoreFile(
  base: Show,
  file: File,
  options: SetlistScoreOptions,
  signal: AbortSignal,
  progress?: (text: string) => void,
): Promise<{ show: Show; offset: number }> {
  function stage(text: string) {
    signal.throwIfAborted();
    progress?.(text);
    signal.throwIfAborted();
  }
  signal.throwIfAborted();
  const settings = { ...options };
  plan(base, settings);
  const audio = await decodeScoreAudio(file, signal, stage);
  stage('Finding the beat, sections and repeated phrases');
  let map: SongMap;
  try {
    map = await scanTrack(audio, signal);
  } catch (error) {
    signal.throwIfAborted();
    const reason = error instanceof Error ? error.message + ' ' : '';
    throw Error(reason + 'Song analysis failed. Retry the file or use a shorter local recording.');
  }
  stage('Scoring ' + map.moments.length + ' sections at ' + map.bpm + ' BPM');
  const show = scoreSong(base, map, file.name.replace(/\.[^.]+$/, ''), settings);
  const sha = reference(file).sha256;
  if (sha) show.beatSha256 = sha;
  return { show, offset: map.offset };
}
