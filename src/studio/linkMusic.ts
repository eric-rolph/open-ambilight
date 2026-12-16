import type { Show } from './model';
import { recordingHash, recordingLength } from './nightfallRecording';
import type { TraceMusicData } from './outputTrace';
import { PLAYER_AUDIO_BINS, PLAYER_AUDIO_HZ } from './playerAudioSpectrum';

type LinkMusic = { audio: TraceMusicData['audio']; sensitivity: number; bins?: string };
// This is a memory-only JSON exchange. Limit the decoded spectrum separately
// from the show and account for base64 expansion in scripts/mcp/studioLink.mjs.
const maxBytes = 16 * 1024 * 1024;
const invalid = (): never => { throw Error('Output check analysis does not match the shared show.'); };

function check(show: Show, audio: LinkMusic['audio'], sensitivity: number, length?: number) {
  if (!Number.isFinite(sensitivity) || sensitivity < 0.2 || sensitivity > 3 ||
      !Number.isFinite(show.duration) || show.duration < 1 || show.duration > 86400 ||
      !['recording','nightfall','measured','clock'].includes(audio)) invalid();
  if (audio === 'recording') {
    if (!length || length > maxBytes || length % PLAYER_AUDIO_BINS ||
        Math.abs(length / (PLAYER_AUDIO_BINS * PLAYER_AUDIO_HZ) - show.duration) > 0.13) invalid();
  } else if (length !== undefined) invalid();
  if (audio === 'measured' && (show.beatSha256 !== recordingHash ||
      Math.abs(show.duration - recordingLength) >= 0.001)) invalid();
  if (audio === 'nightfall' && show.beatSha256) invalid();
}

// Copy only the active view, never its backing buffer, file or transport.
// Multiples of three ensure only the final base64 chunk can contain padding.
export function linkMusic(show: Show, { audio, sensitivity, bins }: TraceMusicData): LinkMusic {
  if (bins !== undefined && !(bins instanceof Uint8Array)) invalid();
  if (bins && bins.length > maxBytes) throw Error('The spectrum exceeds 16 MiB. Share without Output check analysis.');
  check(show, audio, sensitivity, bins?.length);
  if (!bins) return { audio, sensitivity };
  const parts: string[] = [], chunk = 24 * 1024;
  for (let i = 0; i < bins.length; i += chunk)
    parts.push(btoa(String.fromCharCode(...bins.subarray(i, i + chunk))));
  return { audio, sensitivity, bins: parts.join('') };
}

// The wire value is untrusted. Bound allocations before atob, reject base64
// aliases and never echo parser input to a tool, diagnostic or error message.
export function readLinkMusic(value: unknown, show: Show): TraceMusicData | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const { audio, sensitivity, bins } = value as LinkMusic;
  const keys = audio === 'recording' ? ['audio','sensitivity','bins'] : ['audio','sensitivity'];
  if (Object.keys(value).length !== keys.length || !keys.every(k => Object.hasOwn(value, k))) invalid();
  if (audio !== 'recording') {
    check(show, audio, sensitivity);
    return { audio, sensitivity };
  }
  if (typeof bins !== 'string' || bins.length > 4 * Math.ceil(maxBytes / 3) || bins.length % 4) return invalid();
  const length = bins.length / 4 * 3 - (bins.endsWith('==') ? 2 : bins.endsWith('=') ? 1 : 0);
  check(show, audio, sensitivity, length);
  let raw: string;
  try { raw = atob(bins); } catch { return invalid(); }
  if (raw.length !== length || btoa(raw) !== bins) invalid();
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = raw.charCodeAt(i);
  return { audio, sensitivity, bins: bytes };
}
