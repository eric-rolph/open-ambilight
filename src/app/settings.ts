import { AppMode, AppSettings, AudioVisualizerStyle, PreviewLayout } from '../types';

export const STORAGE_KEY = 'open-ambilight-settings-v1';

export const MIN_LED_COUNT = 10;
export const MAX_LED_COUNT = 600;
export const MIN_BRIGHTNESS = 0.05;
export const MAX_BRIGHTNESS = 1.0;
export const MIN_SCENE_DURATION = 8;
export const MAX_SCENE_DURATION = 60;
export const MIN_CROSSFADE_DURATION = 0.2;
export const MAX_CROSSFADE_DURATION = 3.0;
export const MIN_SCREEN_SMOOTHING = 0.1;
export const MAX_SCREEN_SMOOTHING = 1.0;
export const MIN_AUDIO_SENSITIVITY = 0.2;
export const MAX_AUDIO_SENSITIVITY = 3.0;
export const MIN_WHITE_BALANCE = 0.4;
export const MAX_WHITE_BALANCE = 1.0;

export const VALID_MODES: readonly AppMode[] = ['playlist', 'scene', 'solid', 'zones', 'stage', 'painter', 'screen', 'audio', 'telemetry', 'focus'];
export const VALID_COLOR_ORDERS: readonly AppSettings['colorOrder'][] = ['RGB', 'GRB', 'BGR', 'BRG', 'RBG', 'GBR', 'GRBW', 'RGBW'];
export const VALID_AUDIO_STYLES: readonly AudioVisualizerStyle[] = ['redrocks', 'concert', 'spectrum', 'wave', 'vu', 'bands'];
export const VALID_PREVIEW_LAYOUTS: readonly PreviewLayout[] = ['strips', 'strip', 'monitor'];
export const VALID_BAUD_RATES: readonly number[] = [115200, 230400, 500000, 921600];

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const DEFAULT_SETTINGS: Readonly<AppSettings> = {
  ledCount: 150,
  stripSegments: 4,
  brightness: 0.85,
  isPowerOn: true,
  animationSpeed: 1.0,
  baudRate: 115200,
  serialProtocol: 'adalight',
  chipset: 'standard_rgb',
  colorOrder: 'RGB',
  applyGamma: true,
  dimmingCurve: 'cie1931',
  gammaValue: 2.2,
  dimToWarm: false,
  spatialDither: true,
  kelvin: 2700,
  maxCurrentMa: 3000,
  sceneDuration: 24,
  crossfadeDuration: 1.2,
  shufflePlaylist: false,
  enabledScenes: [],
  favoriteScenes: [],
  selectedSceneId: 'nerf_duel',
  activeMode: 'playlist',
  solidColor: '#00e5ff',
  gradient: {
    enabled: false,
    stops: ['#00e5ff', '#7c3aed', '#ff007f'],
    motion: 'flow',
    speed: 1.0,
  },
  zones: [
    { id: 1, name: 'Strip 1', color: '#00e5ff', brightness: 1.0, enabled: true },
    { id: 2, name: 'Strip 2', color: '#ff007f', brightness: 1.0, enabled: true },
    { id: 3, name: 'Strip 3', color: '#7c3aed', brightness: 1.0, enabled: true },
    { id: 4, name: 'Strip 4', color: '#10b981', brightness: 1.0, enabled: true },
  ],
  chainSegments: [
    { id: 'seg-1', name: 'Strip 1', ledCount: 24, flowMode: 'chain', reverse: false, brightness: 1.0, colorOrder: 'inherit', enabled: true, zoneColor: '#00e5ff' },
    { id: 'seg-2', name: 'Strip 2', ledCount: 24, flowMode: 'chain', reverse: false, brightness: 1.0, colorOrder: 'inherit', enabled: true, zoneColor: '#ff007f' },
    { id: 'seg-3', name: 'Strip 3', ledCount: 24, flowMode: 'chain', reverse: false, brightness: 1.0, colorOrder: 'inherit', enabled: true, zoneColor: '#7c3aed' },
    { id: 'seg-4', name: 'Strip 4', ledCount: 24, flowMode: 'chain', reverse: false, brightness: 1.0, colorOrder: 'inherit', enabled: true, zoneColor: '#10b981' },
  ],
  applyChainToAllModes: true,
  screenCaptureFps: 30,
  screenSmoothing: 0.35,
  fourSidedMonitor: false,
  audioSensitivity: 1.0,
  audioStyle: 'spectrum',
  previewLayout: 'monitor',
  reverseStrip: false,
  startOffset: 0,
  whiteBalance: [1.0, 1.0, 1.0],
  hardwareBackend: 'webhid-msi',
  autoReconnect: true,
  msiHeader: 'jargb1',
  asusChannel: 0,
  wledHost: '192.168.1.50',
  bridgeUrl: 'http://localhost:8080',
  colorGrading: { hueShift: 0, saturation: 1.0, temporalSmoothing: 0.0 },
  beatPulseOverlay: false,
  beatOverlayMode: 'pump',
  musicRoutine: 'auto',
  concertRig: {
    genre: 'auto',
    palette: 'red_rocks',
    wash: 'canyon_wash',
    phaser: 'squeeze_fanout',
    accent: 'hihat_starlight',
    symmetry: 'center_wings',
    autoEvolve: true,
    evolveBeats: 16,
    useSectionDirector: true,
    negativeSpaceScaling: true,
    pitchSynesthesia: true,
  },
  scheduleEnabled: false,
  scheduleRules: [],
  painterMotion: 'static',
  painterSpeed: 1.0,
  painterPixels: [],
  pomodoro: { workMinutes: 25, breakMinutes: 5, workColor: '#38bdf8', breakColor: '#34d399' },
  telemetryCpuStrips: 2,
  uiMode: 'pro',
  stageLayout: {
    presetName: 'classic_house',
    useSpatialMapping: true,
    stageSource: 'holiday',
    activeHolidayId: 'xmas_victorian_hearth',
    fixtures: [],
  },
  aiDirector: {
    provider: 'cloudflare',
    cloudflareUrl: '',
    cloudflareModel: '@cf/meta/llama-3.1-8b-instruct-fast',
    apiKey: '',
    customBaseUrl: 'https://openrouter.ai/api/v1',
    customModel: 'gemini-2.0-flash-lite',
    ollamaUrl: 'http://localhost:11434',
    ollamaModel: 'llama3.2',
    styleDirective: '',
    compactness: 'balanced',
    customPromptTemplate: '',
    autoDetectSpotify: false,
  },
};

export function createDefaultSettings(): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    enabledScenes: [...DEFAULT_SETTINGS.enabledScenes],
    favoriteScenes: [...DEFAULT_SETTINGS.favoriteScenes],
    gradient: { ...DEFAULT_SETTINGS.gradient, stops: [...DEFAULT_SETTINGS.gradient.stops] },
    zones: DEFAULT_SETTINGS.zones.map((z) => ({ ...z })),
    chainSegments: DEFAULT_SETTINGS.chainSegments.map((s) => ({ ...s })),
    whiteBalance: [...DEFAULT_SETTINGS.whiteBalance] as [number, number, number],
    colorGrading: { ...DEFAULT_SETTINGS.colorGrading },
    scheduleRules: DEFAULT_SETTINGS.scheduleRules.map((r) => ({ ...r })),
    painterPixels: [...DEFAULT_SETTINGS.painterPixels],
    pomodoro: { ...DEFAULT_SETTINGS.pomodoro },
    concertRig: { ...DEFAULT_SETTINGS.concertRig },
    stageLayout: {
      ...DEFAULT_SETTINGS.stageLayout,
      fixtures: DEFAULT_SETTINGS.stageLayout.fixtures.map((f) => ({ ...f })),
    },
    aiDirector: { ...DEFAULT_SETTINGS.aiDirector },
  };
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  let num: number;
  if (typeof value === 'number') {
    num = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return fallback;
    num = Number(trimmed);
  } else {
    return fallback;
  }
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function clampLedCount(value: unknown, fallback = DEFAULT_SETTINGS.ledCount): number {
  const num = typeof value === 'number' ? value : parseInt(String(value), 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(MIN_LED_COUNT, Math.min(MAX_LED_COUNT, Math.round(num)));
}

export function clampStartOffset(value: unknown, ledCount: number): number {
  const safeCount = Math.max(1, Math.floor(ledCount));
  const num = typeof value === 'number' ? value : parseInt(String(value), 10);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(safeCount - 1, Math.floor(num)));
}

export function normalizeHexColor(value: unknown, fallback = DEFAULT_SETTINGS.solidColor): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  const match6 = /^#?([0-9a-fA-F]{6})$/.exec(trimmed);
  if (match6) {
    return `#${match6[1].toLowerCase()}`;
  }
  const match3 = /^#?([0-9a-fA-F]{3})$/.exec(trimmed);
  if (match3) {
    const [r, g, b] = match3[1].toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

export function sanitizeWhiteBalance(
  raw: unknown,
  fallback: readonly [number, number, number] = DEFAULT_SETTINGS.whiteBalance
): [number, number, number] {
  if (!Array.isArray(raw) || raw.length !== 3) {
    return [fallback[0], fallback[1], fallback[2]];
  }
  return [
    clampNumber(raw[0], MIN_WHITE_BALANCE, MAX_WHITE_BALANCE, fallback[0]),
    clampNumber(raw[1], MIN_WHITE_BALANCE, MAX_WHITE_BALANCE, fallback[1]),
    clampNumber(raw[2], MIN_WHITE_BALANCE, MAX_WHITE_BALANCE, fallback[2]),
  ];
}

function isOneOf<T extends string | number>(value: unknown, allowed: readonly T[]): value is T {
  return (allowed as readonly unknown[]).includes(value);
}

/**
 * Sanitize and migrate untrusted/persisted settings JSON into a valid AppSettings object.
 */
export function sanitizeSettings(raw: unknown, validSceneIds?: readonly string[]): AppSettings {
  const defaults = createDefaultSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaults;
  }

  const parsed = raw as Record<string, unknown>;
  const ledCount = clampLedCount(parsed.ledCount, defaults.ledCount);
  const baudRateCandidate = typeof parsed.baudRate === 'number' ? parsed.baudRate : Number(parsed.baudRate);
  const baudRate = isOneOf(baudRateCandidate, VALID_BAUD_RATES) ? baudRateCandidate : defaults.baudRate;

  const rawSceneId = typeof parsed.selectedSceneId === 'string' ? parsed.selectedSceneId : defaults.selectedSceneId;
  const selectedSceneId =
    validSceneIds && validSceneIds.length > 0
      ? validSceneIds.includes(rawSceneId)
        ? rawSceneId
        : validSceneIds[0]
      : rawSceneId || defaults.selectedSceneId;

  return {
    ...defaults,
    ledCount,
    brightness: clampNumber(parsed.brightness, MIN_BRIGHTNESS, MAX_BRIGHTNESS, defaults.brightness),
    baudRate,
    colorOrder: isOneOf(parsed.colorOrder, VALID_COLOR_ORDERS) ? parsed.colorOrder : defaults.colorOrder,
    applyGamma: typeof parsed.applyGamma === 'boolean' ? parsed.applyGamma : defaults.applyGamma,
    sceneDuration: Math.round(
      clampNumber(parsed.sceneDuration, MIN_SCENE_DURATION, MAX_SCENE_DURATION, defaults.sceneDuration)
    ),
    crossfadeDuration: clampNumber(
      parsed.crossfadeDuration,
      MIN_CROSSFADE_DURATION,
      MAX_CROSSFADE_DURATION,
      defaults.crossfadeDuration
    ),
    selectedSceneId,
    activeMode: isOneOf(parsed.activeMode, VALID_MODES) ? parsed.activeMode : defaults.activeMode,
    solidColor: normalizeHexColor(parsed.solidColor, defaults.solidColor),
    screenCaptureFps: Math.round(clampNumber(parsed.screenCaptureFps, 10, 60, defaults.screenCaptureFps)),
    screenSmoothing: clampNumber(
      parsed.screenSmoothing,
      MIN_SCREEN_SMOOTHING,
      MAX_SCREEN_SMOOTHING,
      defaults.screenSmoothing
    ),
    fourSidedMonitor:
      typeof parsed.fourSidedMonitor === 'boolean' ? parsed.fourSidedMonitor : defaults.fourSidedMonitor,
    audioSensitivity: clampNumber(
      parsed.audioSensitivity,
      MIN_AUDIO_SENSITIVITY,
      MAX_AUDIO_SENSITIVITY,
      defaults.audioSensitivity
    ),
    audioStyle: isOneOf(parsed.audioStyle, VALID_AUDIO_STYLES) ? parsed.audioStyle : defaults.audioStyle,
    previewLayout: isOneOf(parsed.previewLayout, VALID_PREVIEW_LAYOUTS)
      ? parsed.previewLayout
      : defaults.previewLayout,
    reverseStrip: typeof parsed.reverseStrip === 'boolean' ? parsed.reverseStrip : defaults.reverseStrip,
    startOffset: clampStartOffset(parsed.startOffset, ledCount),
    whiteBalance: sanitizeWhiteBalance(parsed.whiteBalance, defaults.whiteBalance),
  };
}

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadSettings(
  storage: StorageLike | null = getDefaultStorage(),
  validSceneIds?: readonly string[]
): AppSettings {
  if (!storage) {
    return createDefaultSettings();
  }
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      return createDefaultSettings();
    }
    const parsed: unknown = JSON.parse(raw);
    return sanitizeSettings(parsed, validSceneIds);
  } catch {
    return createDefaultSettings();
  }
}

export function saveSettings(
  settings: AppSettings,
  storage: StorageLike | null = getDefaultStorage()
): boolean {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    // ignore storage quota / private mode errors
    return false;
  }
}
