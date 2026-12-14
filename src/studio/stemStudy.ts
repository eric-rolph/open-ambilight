import { measureHits } from './musicHits';
import type { SongMap } from './songScan';

const hz = 50;
const labels = new Set(['start', 'end', 'intro', 'outro', 'inst', 'verse', 'chorus', 'bridge', 'solo',
  'break', 'prechorus', 'pre_chorus', 'instrumental', 'unknown']);
export type Study = {
  sha256: string;
  beats: number[];
  downbeats: number[];
  sections: [number, string][];
  kick: Float32Array;
  drums: Float32Array;
  bass: Float32Array;
  vocals: Float32Array;
  other: Float32Array;
};
export const maxStudyBytes = 1024 * 1024;

export function readStudy(raw: unknown, sha: string | undefined, seconds: number): Study {
  const invalid = Error('Choose an Open Ambilight music analysis for this exact recording.');
  if (!raw || typeof raw !== 'object' || !sha || !/^[0-9a-f]{64}$/.test(sha)) throw invalid;
  const d = raw as Record<string, unknown>;
  if (d.version !== 1 || d.model !== 'htdemucs+harmonix-all' || d.sha256 !== sha || d.hz !== hz ||
      typeof d.seconds !== 'number' || !Number.isFinite(d.seconds) || !(d.seconds >= 5 && d.seconds <= 900) ||
      !Number.isFinite(seconds) || Math.abs(seconds - d.seconds) > 0.08 ||
      typeof d.levels !== 'string' || d.levels.length > 310000) throw invalid;
  const n = Math.ceil(d.seconds * hz);
  let bytes: string;
  try { bytes = atob(d.levels); } catch { throw invalid; }
  if (bytes.length !== n * 5) throw invalid;
  const times = (v: unknown): v is number[] => Array.isArray(v) && v.length <= 8000 &&
    v.every((t, i) => Number.isFinite(t) && t >= 0 && t < Number(d.seconds) && (!i || t > v[i - 1]));
  if (!times(d.beats) || !times(d.downbeats) ||
      !Array.isArray(d.sections) || d.sections.length > 1024 ||
      !d.sections.every(a => Array.isArray(a) && a.length === 2 && labels.has(a[1])) ||
      !times(d.sections.map(s => s[0]))) throw invalid;
  const lane = (k: number) => Float32Array.from({ length: n }, (_, i) => (bytes.charCodeAt(i * 5 + k) / 255) ** 2);
  return { sha256: sha, beats: d.beats, downbeats: d.downbeats, sections: d.sections,
    kick: lane(0), drums: lane(1), bass: lane(2), vocals: lane(3), other: lane(4) };
}

export function peakIn(a: Float32Array, from: number, to: number) {
  let peak = 0;
  for (let i = Math.max(0, Math.floor(from * hz)); i < Math.min(a.length, Math.ceil(to * hz)); i++)
    peak = Math.max(peak, a[i]);
  return peak;
}

export function withStudy(map: SongMap, study: Study, fittedKicks = false): SongMap {
  const { kick, drums, other, bass, vocals } = study;
  const normalize = (a: Float32Array) => {
    const scale = Math.max(0.12, peakIn(a, 0, map.duration));
    return a.map(v => v / scale);
  };
  const energy = drums.map((v, i) => Math.max(v, other[i], bass[i], vocals[i]));
  const treble = drums.map((v, i) => Math.sqrt(Math.max(0, v ** 2 - kick[i] ** 2)));
  let hits = measureHits(hz, energy, normalize(kick), normalize(treble), normalize(other));
  // Retain the sample-fitted grid on the supplied arrangement. For other
  // recordings use actual isolated drum attacks, including syncopation.
  if (fittedKicks) hits = hits.filter(h => h.band !== 'low').concat(
    map.hits?.filter(h => h.band === 'low') ?? []).sort((a, b) => a.time - b.time);
  return { ...map, hits, study };
}

export function sectionAt(study: Study, t: number) {
  return study.sections.findLast(([time]) => time <= t)?.[1] ?? 'start';
}

export function studyBrief(study: Study) {
  // Send only a bounded text digest with the same consent as a Director request.
  const events = study.sections.slice(0, 22).map(([t, label], i) => {
    const end = study.sections[i + 1]?.[0] ?? study.drums.length / hz;
    const parts = [study.drums, study.bass, study.vocals, study.other].map(a => Math.round(9 * peakIn(a, t, end)));
    return Math.round(t) + 's ' + label + ' ' + parts.join('');
  });
  return ' Section peaks 0-9 (drums, bass, voice, other). ' + events.join(', ') +
    '. Anticipate returns, protect vocal space, leave quiet passages open.';
}
