import {
  AiCueStep,
  AiDirectorConfig,
  AiProviderKind,
  AiShowCueSheet,
  ConcertAccentId,
  ConcertPaletteId,
  ConcertPhaserId,
  ConcertWashId,
  MatricksSymmetryId,
  MusicGenreProfile,
  SongSection,
  StageGroupRole,
} from '../types';
import {
  CONCERT_ACCENTS,
  CONCERT_GENRES,
  CONCERT_PALETTES,
  CONCERT_PHASERS,
  CONCERT_SYMMETRIES,
  CONCERT_WASHES,
} from './concertRig';

const CUE_CACHE_KEY = 'open-ambilight-ai-cues-v1';

const VALID_PALETTES = new Set(CONCERT_PALETTES.map((p) => p.id));
const VALID_WASHES = new Set(CONCERT_WASHES.map((w) => w.id));
const VALID_PHASERS = new Set(CONCERT_PHASERS.map((p) => p.id));
const VALID_ACCENTS = new Set(CONCERT_ACCENTS.map((a) => a.id));
const VALID_SYMMETRIES = new Set(CONCERT_SYMMETRIES.map((s) => s.id));
const VALID_GENRES = new Set(CONCERT_GENRES.map((g) => g.id));
const VALID_SECTIONS = new Set<SongSection>(['breakdown', 'verse', 'build', 'drop']);
const VALID_GROUPS = new Set<StageGroupRole>(['center', 'wings', 'truss', 'floor', 'rim', 'ambient']);

/**
 * Builds an ultra-compact (~150-token) prompt so Cloudflare Workers AI (10k Neurons/day),
 * Gemini Flash-Lite, Groq, or Ollama returns a full choreographed song light show in ~250 tokens!
 */
export function buildCompactCuePrompt(track: string, artist: string, moodHint = ''): string {
  return [
    `You are a Red Rocks concert lighting designer. Return ONLY compact JSON (no markdown) for "${track}" by "${artist}"${moodHint ? ` (${moodHint})` : ''}.`,
    `Allowed IDs:`,
    `genre: edm_redrocks|house_club|rock_metal|hiphop_trap|synthwave_pop|lofi_acoustic`,
    `palette: red_rocks|cyber_laser|odesza_gold|bass_temple|blood_tungsten|outrun_neon|arctic_beam|molten_solar|emerald_forest|royal_velvet|acoustic_hearth|festival_prism`,
    `wash: canyon_wash|bass_horizon|velvet_void|liquid_plasma|eq_5band|dual_stage|ember_glow|spectrum_curtain`,
    `phaser: squeeze_fanout|melody_comet|truss_rocket|daft_matrix|odesza_drumline|laser_intersect|vocal_followspot|moving_lasers|kick_shockwave|bpm_chase|bass_clash|firework_bursts|color_bump|vocal_ribbons`,
    `accent: none|pyro_cannon|blinders|hihat_starlight|snare_strobe|rim_flash|strip_hop_strobe|prism_kick`,
    `symmetry: linear|center_wings|dual_wings|per_strip|odd_even_strips|strip_cascade|ping_pong|center_out_strips`,
    `groups: center|wings|truss|floor|rim|ambient`,
    `JSON schema: {"genre":"...","palette":"...","bpm":128,"storyArc":"1 sentence","cues":[{"atSec":0,"section":"breakdown|verse|build|drop","label":"Intro","wash":"...","phaser":"...","accent":"...","symmetry":"...","groups":["center"]}]} (5-6 cues across song).`,
  ].join('\n');
}

function normalizeCueSheet(
  raw: any,
  trackTitle: string,
  artist: string,
  source: AiProviderKind
): AiShowCueSheet {
  const genre: MusicGenreProfile = VALID_GENRES.has(raw?.genre) ? raw.genre : 'edm_redrocks';
  const palette: ConcertPaletteId = VALID_PALETTES.has(raw?.palette) ? raw.palette : 'red_rocks';
  const bpm = Math.max(65, Math.min(185, Math.round(Number(raw?.bpm) || 124)));
  const storyArc =
    typeof raw?.storyArc === 'string' && raw.storyArc.trim()
      ? raw.storyArc.trim().slice(0, 180)
      : `Dynamic concert choreography tailored for ${trackTitle}`;

  const rawCues: any[] = Array.isArray(raw?.cues) ? raw.cues : [];
  const cues: AiCueStep[] = rawCues
    .slice(0, 10)
    .map((c, idx) => {
      const section: SongSection = VALID_SECTIONS.has(c?.section) ? c.section : idx === 0 ? 'breakdown' : 'verse';
      const groups: StageGroupRole[] | undefined = Array.isArray(c?.groups)
        ? (c.groups.filter((g: any) => VALID_GROUPS.has(g)) as StageGroupRole[])
        : undefined;
      return {
        atSec: Math.max(0, Math.round(Number(c?.atSec ?? idx * 32))),
        section,
        label: typeof c?.label === 'string' ? c.label.slice(0, 28) : `Cue ${idx + 1}`,
        palette: VALID_PALETTES.has(c?.palette) ? (c.palette as ConcertPaletteId) : undefined,
        wash: VALID_WASHES.has(c?.wash) ? (c.wash as ConcertWashId) : 'canyon_wash',
        phaser: VALID_PHASERS.has(c?.phaser) ? (c.phaser as ConcertPhaserId) : 'squeeze_fanout',
        accent: VALID_ACCENTS.has(c?.accent) ? (c.accent as ConcertAccentId) : 'hihat_starlight',
        symmetry: VALID_SYMMETRIES.has(c?.symmetry) ? (c.symmetry as MatricksSymmetryId) : 'center_wings',
        groups: groups && groups.length > 0 ? groups : undefined,
      };
    })
    .sort((a, b) => a.atSec - b.atSec);

  if (cues.length === 0) {
    return buildOfflineCueSheet(trackTitle, artist);
  }

  return { trackTitle, artist, genre, palette, storyArc, bpm, cues, source };
}

function extractJsonObject(text: string): any {
  const cleaned = text.replace(/```json|```/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('AI response did not contain JSON');
  }
  return JSON.parse(cleaned.slice(start, end + 1));
}

/**
 * Zero-token offline song-aware Show Director (instant fallback & zero-key testing).
 */
export function buildOfflineCueSheet(trackTitle: string, artist = '', moodHint = ''): AiShowCueSheet {
  const q = `${trackTitle} ${artist} ${moodHint}`.toLowerCase();

  if (/lofi|lo-fi|chill|acoustic|piano|jazz|folk|ambient|sleep|bon iver|khruangbin/.test(q)) {
    return {
      trackTitle,
      artist,
      genre: 'lofi_acoustic',
      palette: 'acoustic_hearth',
      bpm: 86,
      storyArc: 'Intimate candlelit vocal spotlight warming gently into an amber horizon glow.',
      source: 'offline',
      cues: [
        { atSec: 0, section: 'breakdown', label: 'Warm Intro', wash: 'ember_glow', phaser: 'vocal_followspot', accent: 'none', symmetry: 'center_wings', groups: ['center'] },
        { atSec: 28, section: 'verse', label: 'Acoustic Verse', wash: 'canyon_wash', phaser: 'vocal_ribbons', accent: 'none', symmetry: 'linear', groups: ['center', 'floor'] },
        { atSec: 65, section: 'build', label: 'Harmonic Swell', wash: 'liquid_plasma', phaser: 'melody_comet', accent: 'hihat_starlight', symmetry: 'center_out_strips', groups: ['center', 'wings', 'floor'] },
        { atSec: 95, section: 'drop', label: 'Golden Chorus', palette: 'odesza_gold', wash: 'ember_glow', phaser: 'vocal_followspot', accent: 'hihat_starlight', symmetry: 'center_wings', groups: ['center', 'wings', 'truss', 'floor'] },
        { atSec: 150, section: 'breakdown', label: 'Gentle Outro', wash: 'ember_glow', phaser: 'vocal_ribbons', accent: 'none', symmetry: 'linear', groups: ['center'] },
      ],
    };
  }

  if (/daft|house|techno|club|deadmau5|disclosure|fisher|fred again|justice|cyber|trance/.test(q)) {
    return {
      trackTitle,
      artist,
      genre: 'house_club',
      palette: 'cyber_laser',
      bpm: 126,
      storyArc: 'Minimalist velvet club pulse building into crisp Daft Punk geometric blocks & interlocking lasers.',
      source: 'offline',
      cues: [
        { atSec: 0, section: 'breakdown', label: 'Minimal Intro', wash: 'velvet_void', phaser: 'bpm_chase', accent: 'hihat_starlight', symmetry: 'ping_pong', groups: ['center'] },
        { atSec: 32, section: 'verse', label: '4-on-Floor Groove', wash: 'dual_stage', phaser: 'daft_matrix', accent: 'strip_hop_strobe', symmetry: 'odd_even_strips', groups: ['center', 'wings'] },
        { atSec: 64, section: 'build', label: 'Riser Squeeze', wash: 'spectrum_curtain', phaser: 'squeeze_fanout', accent: 'snare_strobe', symmetry: 'dual_wings', groups: ['truss', 'wings', 'center'] },
        { atSec: 88, section: 'drop', label: 'Laser Club Drop', palette: 'outrun_neon', wash: 'velvet_void', phaser: 'laser_intersect', accent: 'blinders', symmetry: 'center_wings', groups: ['center', 'wings', 'truss', 'floor', 'rim'] },
        { atSec: 148, section: 'drop', label: 'Peak Warehouse', palette: 'cyber_laser', wash: 'eq_5band', phaser: 'daft_matrix', accent: 'strip_hop_strobe', symmetry: 'ping_pong', groups: ['center', 'wings', 'truss', 'floor'] },
      ],
    };
  }

  if (/rock|metal|metallica|nirvana|foo fighters|linkin|guitar|punk|ac\/dc|tool|queen/.test(q)) {
    return {
      trackTitle,
      artist,
      genre: 'rock_metal',
      palette: 'blood_tungsten',
      bpm: 134,
      storyArc: 'Moody raw tungsten verse escalating into crimson arena blinders & pyro guitar solos.',
      source: 'offline',
      cues: [
        { atSec: 0, section: 'breakdown', label: 'Guitar Intro', wash: 'velvet_void', phaser: 'melody_comet', accent: 'none', symmetry: 'center_wings', groups: ['center'] },
        { atSec: 25, section: 'verse', label: 'Driving Verse', wash: 'ember_glow', phaser: 'color_bump', accent: 'rim_flash', symmetry: 'odd_even_strips', groups: ['center', 'wings'] },
        { atSec: 58, section: 'build', label: 'Pre-Chorus Climb', wash: 'bass_horizon', phaser: 'truss_rocket', accent: 'snare_strobe', symmetry: 'strip_cascade', groups: ['truss', 'wings', 'floor'] },
        { atSec: 82, section: 'drop', label: 'Arena Chorus', palette: 'molten_solar', wash: 'dual_stage', phaser: 'daft_matrix', accent: 'pyro_cannon', symmetry: 'center_wings', groups: ['center', 'wings', 'truss', 'floor', 'rim'] },
        { atSec: 135, section: 'drop', label: 'Guitar Solo', palette: 'blood_tungsten', wash: 'velvet_void', phaser: 'moving_lasers', accent: 'blinders', symmetry: 'center_out_strips', groups: ['center', 'wings', 'truss', 'floor'] },
      ],
    };
  }

  if (/odesza|illenium|flume|porter|rufus|pretty lights|sunrise|golden|pop|synthwave|weeknd/.test(q)) {
    return {
      trackTitle,
      artist,
      genre: 'synthwave_pop',
      palette: 'odesza_gold',
      bpm: 118,
      storyArc: 'Cinematic golden vocal spotlight rising into marching Red Rocks drumlines & festival fireworks.',
      source: 'offline',
      cues: [
        { atSec: 0, section: 'breakdown', label: 'Cinematic Intro', wash: 'canyon_wash', phaser: 'vocal_followspot', accent: 'hihat_starlight', symmetry: 'center_wings', groups: ['center'] },
        { atSec: 30, section: 'verse', label: 'Melodic Verse', wash: 'liquid_plasma', phaser: 'melody_comet', accent: 'none', symmetry: 'center_out_strips', groups: ['center', 'wings'] },
        { atSec: 62, section: 'build', label: 'Marching Build', wash: 'bass_horizon', phaser: 'truss_rocket', accent: 'rim_flash', symmetry: 'strip_cascade', groups: ['truss', 'wings', 'floor'] },
        { atSec: 86, section: 'drop', label: 'Golden Drop', palette: 'odesza_gold', wash: 'canyon_wash', phaser: 'odesza_drumline', accent: 'pyro_cannon', symmetry: 'center_wings', groups: ['center', 'wings', 'truss', 'floor', 'rim'] },
        { atSec: 142, section: 'drop', label: 'Finale Fireworks', palette: 'festival_prism', wash: 'spectrum_curtain', phaser: 'firework_bursts', accent: 'blinders', symmetry: 'dual_wings', groups: ['center', 'wings', 'truss', 'floor', 'rim'] },
      ],
    };
  }

  // Default: Red Rocks EDM / Bass Showpiece
  return {
    trackTitle,
    artist,
    genre: 'edm_redrocks',
    palette: 'red_rocks',
    bpm: 128,
    storyArc: 'Red Rocks Amphitheatre arc: dark canyon spotlight -> 5-tier truss squeeze -> explosive laser & pyro drop.',
    source: 'offline',
    cues: [
      { atSec: 0, section: 'breakdown', label: 'Canyon Intro', wash: 'velvet_void', phaser: 'vocal_followspot', accent: 'hihat_starlight', symmetry: 'center_wings', groups: ['center'] },
      { atSec: 28, section: 'verse', label: 'Bass Groove', wash: 'canyon_wash', phaser: 'kick_shockwave', accent: 'rim_flash', symmetry: 'ping_pong', groups: ['center', 'floor', 'wings'] },
      { atSec: 56, section: 'build', label: 'Red Rocks Squeeze', wash: 'bass_horizon', phaser: 'squeeze_fanout', accent: 'snare_strobe', symmetry: 'strip_cascade', groups: ['truss', 'wings', 'center'] },
      { atSec: 78, section: 'drop', label: 'Pyro Laser Drop', palette: 'cyber_laser', wash: 'velvet_void', phaser: 'laser_intersect', accent: 'pyro_cannon', symmetry: 'center_wings', groups: ['center', 'wings', 'truss', 'floor', 'rim'] },
      { atSec: 132, section: 'drop', label: 'Full Rig Climax', palette: 'red_rocks', wash: 'eq_5band', phaser: 'truss_rocket', accent: 'blinders', symmetry: 'center_out_strips', groups: ['center', 'wings', 'truss', 'floor', 'rim'] },
    ],
  };
}

function getCacheKey(track: string, artist: string): string {
  return `${track.trim().toLowerCase()}::${artist.trim().toLowerCase()}`;
}

function readCachedCue(track: string, artist: string): AiShowCueSheet | null {
  try {
    const raw = localStorage.getItem(CUE_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    return map[getCacheKey(track, artist)] || null;
  } catch {
    return null;
  }
}

function writeCachedCue(sheet: AiShowCueSheet): void {
  try {
    const raw = localStorage.getItem(CUE_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[getCacheKey(sheet.trackTitle, sheet.artist)] = sheet;
    // Keep last 40 song cue sheets locally so replays cost 0 tokens!
    const keys = Object.keys(map);
    if (keys.length > 40) delete map[keys[0]];
    localStorage.setItem(CUE_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

/**
 * Generates (or retrieves from cache) a compact ~250-token AI Song Show Cue Sheet
 * across Cloudflare Workers AI, Google Gemini Flash, Groq, Local Ollama, or Offline Smart fallback.
 */
export async function generateAiShowCueSheet(
  trackTitle: string,
  artist: string,
  config: AiDirectorConfig,
  moodHint = '',
  forceRefresh = false
): Promise<{ sheet: AiShowCueSheet; statusNote: string }> {
  const cleanTrack = trackTitle.trim() || 'Live EDM Set';
  const cleanArtist = artist.trim();

  if (!forceRefresh) {
    const cached = readCachedCue(cleanTrack, cleanArtist);
    if (cached && (config.provider === 'offline' || cached.source === config.provider)) {
      return { sheet: cached, statusNote: `⚡ Loaded from local cache (0 tokens used!)` };
    }
  }

  if (config.provider === 'offline') {
    const sheet = buildOfflineCueSheet(cleanTrack, cleanArtist, moodHint);
    writeCachedCue(sheet);
    return { sheet, statusNote: '✨ Generated locally (0 tokens, Offline Smart Director)' };
  }

  const prompt = buildCompactCuePrompt(cleanTrack, cleanArtist, moodHint);

  try {
    if (config.provider === 'cloudflare') {
      const url = config.cloudflareUrl.trim().replace(/\/+$/, '');
      if (!url) throw new Error('Enter your deployed Cloudflare Worker URL first');
      const res = await fetch(`${url}/api/cue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ track: cleanTrack, artist: cleanArtist, mood: moodHint }),
      });
      if (!res.ok) throw new Error(`Cloudflare Worker HTTP ${res.status}`);
      const data = await res.json();
      const sheet = normalizeCueSheet(data.cueSheet || data, cleanTrack, cleanArtist, 'cloudflare');
      writeCachedCue(sheet);
      const hitMsg = data.cached ? '☁️ Cloudflare KV Cache HIT (0 Neurons!)' : '☁️ Generated via Cloudflare Workers AI (~25 Neurons)';
      return { sheet, statusNote: hitMsg };
    }

    if (config.provider === 'gemini') {
      const key = config.apiKey.trim();
      if (!key) throw new Error('Paste your free Google AI Studio Gemini API key first');
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-lite:generateContent?key=${encodeURIComponent(key)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 360, temperature: 0.6 },
        }),
      });
      if (!res.ok) throw new Error(`Gemini API HTTP ${res.status}`);
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const sheet = normalizeCueSheet(extractJsonObject(text), cleanTrack, cleanArtist, 'gemini');
      writeCachedCue(sheet);
      return { sheet, statusNote: '✨ Choreographed by Google Gemini Flash-Lite (~300 tokens)' };
    }

    if (config.provider === 'groq') {
      const key = config.apiKey.trim();
      if (!key) throw new Error('Paste your free Groq API key first');
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          messages: [{ role: 'user', content: prompt }],
          max_tokens: 340,
          temperature: 0.6,
        }),
      });
      if (!res.ok) throw new Error(`Groq API HTTP ${res.status}`);
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content || '';
      const sheet = normalizeCueSheet(extractJsonObject(text), cleanTrack, cleanArtist, 'groq');
      writeCachedCue(sheet);
      return { sheet, statusNote: '⚡ Choreographed by Groq Llama-3.1-8B (~300 tokens)' };
    }

    if (config.provider === 'ollama') {
      const base = (config.ollamaUrl || 'http://localhost:11434').trim().replace(/\/+$/, '');
      const model = (config.ollamaModel || 'llama3.2').trim();
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      const data = await res.json();
      const text = data?.message?.content || '';
      const sheet = normalizeCueSheet(extractJsonObject(text), cleanTrack, cleanArtist, 'ollama');
      writeCachedCue(sheet);
      return { sheet, statusNote: `🖥️ Choreographed locally via Ollama (${model}, $0 unlimited!)` };
    }
  } catch (err: any) {
    const fallback = buildOfflineCueSheet(cleanTrack, cleanArtist, moodHint);
    return {
      sheet: fallback,
      statusNote: `⚠️ ${err?.message || 'AI request failed'} — smoothly fell back to Offline Smart Director`,
    };
  }

  const fallback = buildOfflineCueSheet(cleanTrack, cleanArtist, moodHint);
  return { sheet: fallback, statusNote: '✨ Offline Smart Director' };
}

/**
 * Selects the active cue from an AI Show Cue Sheet using elapsed playback time
 * and real-time audio section awareness (if a DROP hits early, jumps cleanly to the drop cue!).
 */
export function selectActiveAiCue(
  sheet: AiShowCueSheet,
  elapsedSec: number,
  liveSection?: SongSection
): { cue: AiCueStep; cueIndex: number } {
  const cues = sheet.cues;
  if (cues.length === 0) {
    return {
      cueIndex: 0,
      cue: {
        atSec: 0,
        section: 'verse',
        label: 'Default',
        wash: 'canyon_wash',
        phaser: 'squeeze_fanout',
        accent: 'hihat_starlight',
        symmetry: 'center_wings',
      },
    };
  }

  // If live audio detects an explosive DROP right now, prefer the matching drop cue!
  if (liveSection === 'drop') {
    const dropIdx = cues.findIndex((c) => c.section === 'drop' && c.atSec >= elapsedSec - 40);
    if (dropIdx !== -1) return { cue: cues[dropIdx], cueIndex: dropIdx };
  }

  let idx = 0;
  for (let i = 0; i < cues.length; i++) {
    if (elapsedSec >= cues[i].atSec) idx = i;
  }
  return { cue: cues[idx], cueIndex: idx };
}
