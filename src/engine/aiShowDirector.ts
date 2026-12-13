import {
  AiCompactness,
  AiCueStep,
  AiDirectorConfig,
  AiProviderKind,
  AiShowCueSheet,
  ConcertAccentId,
  ConcertPaletteId,
  ConcertPhaserId,
  ConcertTextureId,
  ConcertWashId,
  CueTransitionStyle,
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
  CONCERT_TEXTURES,
  CONCERT_TRANSITIONS,
  CONCERT_WASHES,
} from './concertRig';

const CUE_CACHE_KEY = 'open-ambilight-ai-cues-v3';
const AI_VAULT_KEY = 'open-ambilight-ai-vault-v1';

const VALID_PALETTES = new Set(CONCERT_PALETTES.map((p) => p.id));
const VALID_WASHES = new Set(CONCERT_WASHES.map((w) => w.id));
const VALID_PHASERS = new Set(CONCERT_PHASERS.map((p) => p.id));
const VALID_ACCENTS = new Set(CONCERT_ACCENTS.map((a) => a.id));
const VALID_TEXTURES = new Set(CONCERT_TEXTURES.map((tx) => tx.id));
const VALID_TRANSITIONS = new Set(CONCERT_TRANSITIONS.map((tr) => tr.id));
const VALID_SYMMETRIES = new Set(CONCERT_SYMMETRIES.map((s) => s.id));
const VALID_GENRES = new Set(CONCERT_GENRES.map((g) => g.id));
const VALID_SECTIONS = new Set<SongSection>(['breakdown', 'verse', 'build', 'drop']);
const VALID_GROUPS = new Set<StageGroupRole>(['center', 'wings', 'truss', 'floor', 'rim', 'ambient']);

export interface AiProviderInfo {
  id: AiProviderKind;
  name: string;
  freeTierSummary: string;
  setupUrl: string;
  defaultModel: string;
  modelOptions: string[];
}

export const AI_PROVIDER_CATALOG: readonly AiProviderInfo[] = [
  {
    id: 'cloudflare',
    name: '☁️ Cloudflare Workers AI + KV (Default)',
    freeTierSummary: '10,000 free Neurons/day + 100k KV cache reads/day (0 Neurons on cached songs!)',
    setupUrl: 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai',
    defaultModel: '@cf/meta/llama-3.1-8b-instruct-fast',
    modelOptions: [
      '@cf/meta/llama-3.1-8b-instruct-fast',
      '@cf/meta/llama-3.2-3b-instruct',
      '@cf/meta/llama-3.1-8b-instruct',
      '@cf/qwen/qwen2.5-coder-32b-instruct',
    ],
  },
  {
    id: 'gemini',
    name: '💎 Google Gemini API (AI Studio Free)',
    freeTierSummary: 'Free Google AI Studio key ($0, no credit card) — Flash & Flash-Lite models',
    setupUrl: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-2.0-flash-lite',
    modelOptions: ['gemini-2.0-flash-lite', 'gemini-2.0-flash', 'gemini-2.5-flash'],
  },
  {
    id: 'groq',
    name: '⚡ Groq Cloud (Free Ultra-Fast)',
    freeTierSummary: 'Free tier (~30 RPM, ~200k tokens/day) — sub-second Llama inference',
    setupUrl: 'https://console.groq.com/keys',
    defaultModel: 'llama-3.1-8b-instant',
    modelOptions: ['llama-3.1-8b-instant', 'llama-3.3-70b-versatile', 'gemma2-9b-it'],
  },
  {
    id: 'openai_compat',
    name: '🌐 OpenRouter / Any OpenAI-Compatible API',
    freeTierSummary: 'Connect OpenRouter (:free models), Mistral, Together, DeepSeek, LM Studio, or vLLM',
    setupUrl: 'https://openrouter.ai/keys',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    modelOptions: [
      'meta-llama/llama-3.3-70b-instruct:free',
      'google/gemma-3-27b-it:free',
      'mistralai/mistral-small-3.1-24b-instruct:free',
    ],
  },
  {
    id: 'ollama',
    name: '🖥️ Local Ollama (Unlimited $0 Offline GPU)',
    freeTierSummary: '100% private & unlimited on your own GPU (http://localhost:11434)',
    setupUrl: 'https://ollama.com/download',
    defaultModel: 'llama3.2',
    modelOptions: ['llama3.2', 'qwen2.5:7b', 'gemma3:4b', 'mistral'],
  },
  {
    id: 'offline',
    name: '✨ Offline Smart Director (0 Tokens)',
    freeTierSummary: 'Instant built-in genre & song-arc heuristic choreographer with zero network needed',
    setupUrl: '',
    defaultModel: 'built-in',
    modelOptions: ['built-in'],
  },
];

export const PROMPT_STYLE_PRESETS: readonly { label: string; directive: string }[] = [
  {
    label: '⛰️ Red Rocks Epic',
    directive: 'Use dramatic negative space in verses, build squeeze tension, and unleash lasers + pyro on drops.',
  },
  {
    label: '🌌 ODESZA Cinematic',
    directive: 'Warm golden swells, vocal follow-spot, drumline cadence, and wide center-wings halos.',
  },
  {
    label: '🤖 Daft Punk Minimal',
    directive: 'Crisp velvet void contrast, geometric matrix snaps, interlocking lasers, and ping-pong strips.',
  },
  {
    label: '🕯️ Cozy Acoustic',
    directive: 'Zero harsh strobes; gentle candlelight washes, vocal ribbons, and soft pitch-tracking melody comet.',
  },
  {
    label: '🔥 Max Rave Chaos',
    directive: 'High-energy blinders, strip-hop strobes, escalating BPM chases, and dual-wings symmetry.',
  },
];

const SCHEMA_SNIPPET = [
  `Allowed IDs:`,
  `genre: edm_redrocks|house_club|dnb_dubstep|rock_metal|hiphop_trap|synthwave_pop|classical_cinematic|lofi_acoustic`,
  `palette: red_rocks|cyber_laser|odesza_gold|bass_temple|blood_tungsten|outrun_neon|arctic_beam|molten_solar|emerald_forest|royal_velvet|acoustic_hearth|festival_prism`,
  `wash: canyon_wash|bass_horizon|velvet_void|liquid_plasma|eq_5band|dual_stage|ember_glow|spectrum_curtain`,
  `phaser: squeeze_fanout|melody_comet|truss_rocket|daft_matrix|odesza_drumline|laser_intersect|vocal_followspot|moving_lasers|kick_shockwave|bpm_chase|bass_clash|firework_bursts|color_bump|vocal_ribbons|disco_marquee|orchestral_swell|dnb_razor_scan|psychedelic_prism`,
  `accent: none|pyro_cannon|blinders|hihat_starlight|snare_strobe|rim_flash|strip_hop_strobe|prism_kick`,
  `texture: none|champagne_glitter|fairy_twinkle|camera_pop_strobe|club_dual_strobe|hyper_strobe|stutter_gate|plasma_crackle|mirror_ball|meteor_rain|warm_bokeh|heartbeat_pulse`,
  `transition: snap_cut|blackout_slam|center_wipe|smooth_fade`,
  `symmetry: linear|center_wings|dual_wings|per_strip|odd_even_strips|strip_cascade|ping_pong|center_out_strips`,
  `groups: center|wings|truss|floor|rim|ambient`,
  `JSON schema: {"genre":"...","palette":"...","customPalette":["#primaryHex","#secondaryHex","#accentHex"],"bpm":128,"storyArc":"1 vivid sentence","cues":[{"atSec":0,"section":"breakdown|verse|build|drop","label":"Emotional Beat","customPalette":["#hex1","#hex2","#hex3"],"wash":"...","phaser":"...","accent":"...","texture":"...","symmetry":"...","transition":"...","sparkle":0.5,"strobe":0.5,"contrast":0.4,"speed":1.0,"decay":0.3,"groups":["center"]}]}`,
].join('\n');

/**
 * Sticky local AI credential vault: survives app updates, setting migrations, and profile loads
 * so you never have to re-enter your private Cloudflare Worker URL or free API keys!
 * Also reads gitignored local env default (VITE_DEFAULT_CLOUDFLARE_URL) on private local builds.
 */
export function loadStickyAiVault(base: AiDirectorConfig): AiDirectorConfig {
  const envCfUrl =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_DEFAULT_CLOUDFLARE_URL
      ? String((import.meta as any).env.VITE_DEFAULT_CLOUDFLARE_URL).trim()
      : '';

  let stored: Partial<AiDirectorConfig> = {};
  try {
    const raw = localStorage.getItem(AI_VAULT_KEY);
    if (raw) stored = JSON.parse(raw);
  } catch {
    stored = {};
  }

  // Support 1-click private bookmark/pairing via URL hash (#pair_cf=https://...) — hashes never leave the browser!
  let hashCfUrl = '';
  try {
    if (typeof window !== 'undefined' && window.location.hash.includes('pair_cf=')) {
      const m = /pair_cf=([^&]+)/.exec(window.location.hash);
      if (m) {
        hashCfUrl = decodeURIComponent(m[1]).trim();
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    }
  } catch {
    // ignore
  }

  const merged: AiDirectorConfig = {
    ...base,
    ...stored,
    cloudflareUrl: hashCfUrl || stored.cloudflareUrl || base.cloudflareUrl || envCfUrl,
  };

  if (hashCfUrl) {
    merged.provider = 'cloudflare';
    saveStickyAiVault(merged);
  }
  return merged;
}

export function saveStickyAiVault(config: AiDirectorConfig): void {
  try {
    localStorage.setItem(AI_VAULT_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

/**
 * Flexible adaptive prompt builder:
 *  - Adapts cue count & detail to token budget (`compact` | `balanced` | `rich`)
 *  - Injects live user style directives
 *  - Supports full custom prompt templates (`{{track}}`, `{{artist}}`, `{{mood}}`, `{{directive}}`, `{{schema}}`)
 */
export function buildCompactCuePrompt(
  track: string,
  artist: string,
  moodHint = '',
  directive = '',
  compactness: AiCompactness = 'balanced',
  customTemplate = ''
): string {
  const cleanTemplate = customTemplate.trim();
  if (cleanTemplate) {
    return cleanTemplate
      .replace(/\{\{track\}\}/gi, track)
      .replace(/\{\{artist\}\}/gi, artist || 'Unknown Artist')
      .replace(/\{\{mood\}\}/gi, moodHint || 'concert')
      .replace(/\{\{directive\}\}/gi, directive || 'balanced dynamic arc')
      .replace(/\{\{schema\}\}/gi, SCHEMA_SNIPPET);
  }

  const cueCount = compactness === 'compact' ? '4 cues' : compactness === 'rich' ? '6 cues' : '5 cues';
  const lines = [
    `You are a headlining Red Rocks concert lighting designer choreographing the exact song "${track}" by "${artist}"${moodHint ? ` (${moodHint})` : ''}.`,
    `Think about how THIS specific song actually sounds (its real tempo, signature synths/vocals/guitars, emotional contrast, build-ups, and drops) and design distinct looks for breakdown, verse, build, and drop sections (include at least 1 breakdown, 1 verse, 1 build, and 2 distinct drop/climax looks with realistic song timestamps and varied palettes, accents, and symmetries—never repeat the exact same look).`,
    `Return ONLY minified single-line valid JSON (no newlines, no markdown).`,
  ];
  if (directive.trim()) {
    lines.push(`Director Style Directive: ${directive.trim()}`);
  }
  lines.push(`${SCHEMA_SNIPPET} (${cueCount}).`);
  return lines.join('\n');
}

function normalizeSection(raw: unknown, idx: number): SongSection {
  if (typeof raw === 'string') {
    const lower = raw.toLowerCase();
    if (VALID_SECTIONS.has(lower as SongSection)) return lower as SongSection;
    if (lower.includes('intro') || lower.includes('outro') || lower.includes('bridge')) return 'breakdown';
    if (lower.includes('chorus') || lower.includes('climax') || lower.includes('peak')) return 'drop';
    if (lower.includes('pre') || lower.includes('riser')) return 'build';
  }
  return idx === 0 ? 'breakdown' : 'verse';
}

function sanitizeHexTriplet(raw: unknown): [string, string, string] | undefined {
  if (!Array.isArray(raw) || raw.length < 3) return undefined;
  const ok = raw.slice(0, 3).map((s) => (typeof s === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.trim()) ? s.trim().toLowerCase() : null));
  if (ok.some((v) => v === null)) return undefined;
  return [ok[0]!, ok[1]!, ok[2]!];
}

export function normalizeCueSheet(
  raw: any,
  trackTitle: string,
  artist: string,
  source: AiProviderKind
): AiShowCueSheet {
  const genre: MusicGenreProfile = VALID_GENRES.has(raw?.genre) ? raw.genre : 'edm_redrocks';
  const palette: ConcertPaletteId = VALID_PALETTES.has(raw?.palette) ? raw.palette : 'red_rocks';
  const customPalette = sanitizeHexTriplet(raw?.customPalette);
  const bpm = Math.max(65, Math.min(185, Math.round(Number(raw?.bpm) || 124)));
  const storyArc =
    typeof raw?.storyArc === 'string' && raw.storyArc.trim()
      ? raw.storyArc.trim().slice(0, 180)
      : `Dynamic concert choreography tailored for ${trackTitle}`;

  const clampNum = (v: unknown, lo: number, hi: number): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : undefined;

  const rawCues: any[] = Array.isArray(raw?.cues) ? raw.cues : [];
  const cues: AiCueStep[] = rawCues
    .slice(0, 10)
    .map((c, idx) => {
      const section = normalizeSection(c?.section, idx);
      const groups: StageGroupRole[] | undefined = Array.isArray(c?.groups)
        ? (c.groups.filter((g: any) => VALID_GROUPS.has(g)) as StageGroupRole[])
        : undefined;
      const defaultTrans: CueTransitionStyle =
        section === 'drop' ? 'blackout_slam' : section === 'build' ? 'center_wipe' : 'smooth_fade';
      const sparkleDensity = clampNum(c?.sparkle ?? c?.sparkleDensity, 0, 1);
      const strobeIntensity = clampNum(c?.strobe ?? c?.strobeIntensity, 0, 1);
      let texture: ConcertTextureId = VALID_TEXTURES.has(c?.texture) ? (c.texture as ConcertTextureId) : 'none';
      if (texture === 'none') {
        if ((strobeIntensity ?? 0) >= 0.65 && (section === 'drop' || section === 'build')) {
          texture = genre === 'dnb_dubstep' ? 'stutter_gate' : 'camera_pop_strobe';
        } else if ((sparkleDensity ?? 0) >= 0.45) {
          texture =
            genre === 'classical_cinematic' || genre === 'lofi_acoustic' ? 'fairy_twinkle' : 'champagne_glitter';
        }
      }
      return {
        atSec: Math.max(0, Math.round(Number(c?.atSec ?? idx * 28))),
        section,
        label: typeof c?.label === 'string' ? c.label.slice(0, 28) : `Cue ${idx + 1}`,
        palette: VALID_PALETTES.has(c?.palette) ? (c.palette as ConcertPaletteId) : undefined,
        customPalette: sanitizeHexTriplet(c?.customPalette),
        wash: VALID_WASHES.has(c?.wash) ? (c.wash as ConcertWashId) : 'canyon_wash',
        phaser: VALID_PHASERS.has(c?.phaser) ? (c.phaser as ConcertPhaserId) : 'squeeze_fanout',
        accent: VALID_ACCENTS.has(c?.accent) ? (c.accent as ConcertAccentId) : 'hihat_starlight',
        texture,
        symmetry: VALID_SYMMETRIES.has(c?.symmetry) ? (c.symmetry as MatricksSymmetryId) : 'center_wings',
        transition: VALID_TRANSITIONS.has(c?.transition) ? (c.transition as CueTransitionStyle) : defaultTrans,
        sparkleDensity,
        strobeIntensity,
        contrast: clampNum(c?.contrast, 0, 1),
        motionSpeed: clampNum(c?.speed ?? c?.motionSpeed, 0.25, 2.5),
        trailDecay: clampNum(c?.decay ?? c?.trailDecay, 0, 0.92),
        groups: groups && groups.length > 0 ? groups : undefined,
      };
    })
    .sort((a, b) => a.atSec - b.atSec);

  if (cues.length === 0) {
    return buildOfflineCueSheet(trackTitle, artist);
  }

  return { trackTitle, artist, genre, palette, customPalette, storyArc, bpm, cues, source };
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

function getCacheKey(track: string, artist: string, directive = ''): string {
  return `${track.trim().toLowerCase()}::${artist.trim().toLowerCase()}::${directive.trim().toLowerCase().slice(0, 32)}`;
}

function readCachedCue(track: string, artist: string, directive = ''): AiShowCueSheet | null {
  try {
    const raw = localStorage.getItem(CUE_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    return map[getCacheKey(track, artist, directive)] || null;
  } catch {
    return null;
  }
}

function writeCachedCue(sheet: AiShowCueSheet, directive = ''): void {
  try {
    const raw = localStorage.getItem(CUE_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[getCacheKey(sheet.trackTitle, sheet.artist, directive)] = sheet;
    const keys = Object.keys(map);
    if (keys.length > 50) delete map[keys[0]];
    localStorage.setItem(CUE_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export async function testAiProviderConnection(config: AiDirectorConfig): Promise<{ ok: boolean; message: string }> {
  try {
    if (config.provider === 'offline') {
      return { ok: true, message: '✓ Offline Smart Director ready (0 tokens, works without internet)' };
    }
    if (config.provider === 'cloudflare') {
      const url = config.cloudflareUrl.trim().replace(/\/+$/, '');
      if (!url) return { ok: false, message: 'Paste your private Cloudflare Worker URL (e.g. https://...workers.dev)' };
      const res = await fetch(`${url}/health`);
      if (!res.ok) return { ok: false, message: `Worker responded HTTP ${res.status}` };
      const data = await res.json();
      return {
        ok: Boolean(data?.ok),
        message: `✓ Cloudflare Worker Online • KV Cache ${data?.kvBound ? 'Bound (0-Neuron replays!)' : 'Off'}`,
      };
    }
    if (config.provider === 'ollama') {
      const base = (config.ollamaUrl || 'http://localhost:11434').trim().replace(/\/+$/, '');
      const res = await fetch(`${base}/api/tags`);
      if (!res.ok) return { ok: false, message: `Ollama HTTP ${res.status}` };
      const data = await res.json();
      const count = Array.isArray(data?.models) ? data.models.length : 0;
      return { ok: true, message: `✓ Local Ollama Online (${count} local model${count === 1 ? '' : 's'} ready)` };
    }
    if (!config.apiKey.trim()) {
      return { ok: false, message: `Paste your free ${config.provider.toUpperCase()} API key to connect.` };
    }
    return { ok: true, message: `✓ API key saved locally in browser vault (never uploaded to GitHub)` };
  } catch (err: any) {
    return { ok: false, message: `Connection failed: ${err?.message || 'unreachable'}` };
  }
}

export async function generateAiShowCueSheet(
  trackTitle: string,
  artist: string,
  config: AiDirectorConfig,
  moodHint = '',
  forceRefresh = false
): Promise<{ sheet: AiShowCueSheet; statusNote: string }> {
  const cleanTrack = trackTitle.trim() || 'Live EDM Set';
  const cleanArtist = artist.trim();
  const directive = config.styleDirective || '';

  if (!forceRefresh && !config.customPromptTemplate.trim()) {
    const cached = readCachedCue(cleanTrack, cleanArtist, directive);
    if (cached && (config.provider === 'offline' || cached.source === config.provider)) {
      return { sheet: cached, statusNote: `⚡ Loaded from browser cache (0 tokens used!)` };
    }
  }

  if (config.provider === 'offline') {
    const sheet = buildOfflineCueSheet(cleanTrack, cleanArtist, `${moodHint} ${directive}`);
    writeCachedCue(sheet, directive);
    return { sheet, statusNote: '✨ Generated locally (0 tokens, Offline Smart Director)' };
  }

  const prompt = buildCompactCuePrompt(
    cleanTrack,
    cleanArtist,
    moodHint,
    directive,
    config.compactness,
    config.customPromptTemplate
  );
  const maxTokens = config.compactness === 'compact' ? 480 : config.compactness === 'rich' ? 880 : 680;

  try {
    if (config.provider === 'cloudflare') {
      const url = config.cloudflareUrl.trim().replace(/\/+$/, '');
      if (!url) throw new Error('No Cloudflare Worker URL configured yet — paste your private Worker URL or pick another free provider');
      const res = await fetch(`${url}/api/cue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          track: cleanTrack,
          artist: cleanArtist,
          mood: moodHint,
          directive,
          compactness: config.compactness,
          model: config.cloudflareModel || '@cf/meta/llama-3.1-8b-instruct-fast',
          customPrompt: config.customPromptTemplate.trim() ? prompt : '',
          forceRefresh,
        }),
      });
      if (!res.ok) throw new Error(`Cloudflare Worker HTTP ${res.status}`);
      const data = await res.json();
      const sheet = normalizeCueSheet(data.cueSheet || data, cleanTrack, cleanArtist, 'cloudflare');
      writeCachedCue(sheet, directive);
      const hitMsg = data.cached
        ? '☁️ Cloudflare KV Cache HIT (0 Neurons!)'
        : `☁️ Choreographed via Cloudflare Workers AI (${data.model || 'Llama-3.1-8B'})`;
      return { sheet, statusNote: hitMsg };
    }

    if (config.provider === 'gemini') {
      const key = config.apiKey.trim();
      if (!key) throw new Error('Paste your free Google AI Studio API key first');
      const model = (config.customModel || 'gemini-2.0-flash-lite').trim();
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: maxTokens, temperature: 0.5, responseMimeType: 'application/json' },
        }),
      });
      if (!res.ok) throw new Error(`Gemini API HTTP ${res.status}`);
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const sheet = normalizeCueSheet(extractJsonObject(text), cleanTrack, cleanArtist, 'gemini');
      writeCachedCue(sheet, directive);
      return { sheet, statusNote: `💎 Choreographed by Google ${model}` };
    }

    if (config.provider === 'groq' || config.provider === 'openai_compat') {
      const key = config.apiKey.trim();
      if (!key) throw new Error(`Paste your free ${config.provider === 'groq' ? 'Groq' : 'OpenRouter/OpenAI'} API key first`);
      const baseUrl =
        config.provider === 'groq'
          ? 'https://api.groq.com/openai/v1'
          : (config.customBaseUrl || 'https://openrouter.ai/api/v1').trim().replace(/\/+$/, '');
      const model =
        config.customModel.trim() ||
        (config.provider === 'groq' ? 'llama-3.1-8b-instant' : 'meta-llama/llama-3.3-70b-instruct:free');
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: 'Return strictly valid minified JSON matching the requested schema.' },
            { role: 'user', content: prompt },
          ],
          max_tokens: maxTokens,
          temperature: 0.5,
        }),
      });
      if (!res.ok) throw new Error(`${config.provider === 'groq' ? 'Groq' : 'API'} HTTP ${res.status}`);
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content || '';
      const sheet = normalizeCueSheet(extractJsonObject(text), cleanTrack, cleanArtist, config.provider);
      writeCachedCue(sheet, directive);
      return { sheet, statusNote: `⚡ Choreographed by ${model}` };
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
          format: 'json',
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      const data = await res.json();
      const text = data?.message?.content || '';
      const sheet = normalizeCueSheet(extractJsonObject(text), cleanTrack, cleanArtist, 'ollama');
      writeCachedCue(sheet, directive);
      return { sheet, statusNote: `🖥️ Choreographed locally via Ollama (${model}, $0 unlimited!)` };
    }
  } catch (err: any) {
    const fallback = buildOfflineCueSheet(cleanTrack, cleanArtist, `${moodHint} ${directive}`);
    return {
      sheet: fallback,
      statusNote: `⚠️ ${err?.message || 'AI request failed'} — smoothly fell back to Offline Smart Director`,
    };
  }

  const fallback = buildOfflineCueSheet(cleanTrack, cleanArtist, `${moodHint} ${directive}`);
  return { sheet: fallback, statusNote: '✨ Offline Smart Director' };
}

export function selectActiveAiCue(
  sheet: AiShowCueSheet,
  elapsedSec: number,
  liveSection?: SongSection,
  beatCount = 0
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

  // When live audio analysis is running, lock directly onto the AI's custom look for the
  // currently heard song section (breakdown / verse / build / drop) — even if you joined mid-song!
  // If the AI choreographed multiple distinct looks for that section (e.g. Drop 1 vs Drop 2),
  // rotate cleanly on 16-beat musical phrases.
  if (liveSection) {
    const matchingIndices: number[] = [];
    for (let i = 0; i < cues.length; i++) {
      if (cues[i].section === liveSection) matchingIndices.push(i);
    }
    if (matchingIndices.length > 0) {
      const phraseSlot = Math.floor(Math.max(0, beatCount) / 16) % matchingIndices.length;
      const chosenIdx = matchingIndices[phraseSlot];
      return { cue: cues[chosenIdx], cueIndex: chosenIdx };
    }
  }

  let idx = 0;
  for (let i = 0; i < cues.length; i++) {
    if (elapsedSec >= cues[i].atSec) idx = i;
  }
  return { cue: cues[idx], cueIndex: idx };
}
