import './style.css';
import { setupShell,sceneCards } from './classic/shell';
import { createShow as concertStudy } from './studio/presets';
import { Designer, escapeText, study } from './classic/designer';
import { ClassicMusic } from './classic/music';
import {
  AiCompactness,
  AiProviderKind,
  AiShowCueSheet,
  AlertOverlay,
  AppMode,
  AppSettings,
  AudioVisualizerStyle,
  BeatOverlayMode,
  ChainSegment,
  ColorOrder,
  ConcertAccentId,
  ConcertPaletteId,
  ConcertPhaserId,
  ConcertTextureId,
  ConcertWashId,
  ConnectionStatus,
  CueTransitionStyle,
  CustomPattern,
  DimmingCurve,
  GradientMotion,
  HardwareBackend,
  HolidayLightingDesign,
  HolidayMotionStyle,
  LedChipsetId,
  MatricksSymmetryId,
  MsiHeaderId,
  MusicGenreProfile,
  MusicRoutineId,
  PainterMotion,
  PcTelemetrySnapshot,
  PreviewLayout,
  RGB,
  SceneMeta,
  ScheduleAction,
  ScheduleRule,
  SegmentFlowMode,
  SerialProtocol,
  StageFixtureKind,
  StageGroupRole,
  StageOutputTarget,
  StripZone,
  UserProfile,
} from './types';
import { WebSerialDriver } from './driver/webSerial';
import { WebHidMsiDriver } from './driver/webHidMsi';
import { WebHidAsusDriver } from './driver/webHidAsus';
import { WledDriver } from './driver/wledDriver';
import { BridgeClientDriver } from './driver/bridgeClient';
import { ScreenCaptureDriver } from './driver/screenCapture';
import { AudioReactiveDriver } from './driver/audioReactive';
import {
  applyChainTopology,
  applyDimToWarm,
  buildPerPixelColorOrders,
  computePowerLimitScale,
  estimateFrameCurrentMa,
  getTotalChainLeds,
  kelvinToHex,
  LED_CHIPSET_PRESETS,
  parseChainShorthand,
  remapStripPixels,
  renderChainZonesFrame,
  renderGradientFrame,
  renderHardwareTestFrame,
  THEATRICAL_GEL_SWATCHES,
} from './driver/protocol';
import { applyAlertOverlay, applyPostProcessing } from './driver/postProcess';
import {
  DEFAULT_SCHEDULE_RULES,
  findTriggeredRule,
  formatTimeHHMM,
  renderSunriseFrame,
} from './app/scheduler';
import {
  renderPainterFrame,
  renderPomodoroFrame,
  renderTelemetryFrame,
} from './engine/focusMode';
import { BeatOverlayProcessor, ConcertMusicEngine, MUSIC_ROUTINES } from './engine/musicShow';
import {
  CONCERT_ACCENTS,
  CONCERT_GENRES,
  CONCERT_PALETTES,
  CONCERT_PHASERS,
  CONCERT_SYMMETRIES,
  CONCERT_TEXTURES,
  CONCERT_TRANSITIONS,
  CONCERT_WASHES,
  ModularConcertEngine,
  mutateConcertLook,
} from './engine/concertRig';
import { createStagePreset, renderStageFixtures } from './engine/stageDesigner';
import {
  generatePromptedLightingDesign,
  HOLIDAY_DESIGNS,
  HOLIDAY_MOTION_LABELS,
  loadSavedHolidayDesigns,
  PROMPT_DESIGN_EXAMPLES,
  renderHolidayDesignOnStage,
  saveHolidayDesignList,
} from './engine/holidayDesigner';
import {
  AI_PROVIDER_CATALOG,
  generateAiShowCueSheet,
  loadStickyAiVault,
  PROMPT_STYLE_PRESETS,
  saveStickyAiVault,
  selectActiveAiCue,
  testAiProviderConnection,
} from './engine/aiShowDirector';
import { AnimationEngine, SCENE_METADATA } from './engine/engine';
import { VirtualStrip } from './components/VirtualStrip';
import { StageCanvas } from './components/StageCanvas';
import { generateQrSvg } from './components/qrCode';
import { hexToRgb, hsvToRgb } from './engine/math';

const STORAGE_KEY = 'open-ambilight-settings-v2'+(study?'.'+study:'');
const PROFILES_KEY = 'open-ambilight-profiles-v2';
const CUSTOM_PATTERNS_KEY = 'open-ambilight-patterns-v3';

const DEFAULT_ZONES: StripZone[] = [
  { id: 1, name: 'Strip 1 (Left / Top)', color: '#00e5ff', brightness: 1.0, enabled: true },
  { id: 2, name: 'Strip 2 (Top / Right)', color: '#ff007f', brightness: 1.0, enabled: true },
  { id: 3, name: 'Strip 3 (Right / Rear)', color: '#7c3aed', brightness: 1.0, enabled: true },
  { id: 4, name: 'Strip 4 (Bottom / Desk)', color: '#10b981', brightness: 1.0, enabled: true },
];

const DEFAULT_CHAIN_SEGMENTS: ChainSegment[] = [
  { id: 'seg-1', name: 'Strip 1', ledCount: 24, flowMode: 'chain', reverse: false, brightness: 1.0, colorOrder: 'inherit', enabled: true, zoneColor: '#00e5ff' },
  { id: 'seg-2', name: 'Strip 2', ledCount: 24, flowMode: 'chain', reverse: false, brightness: 1.0, colorOrder: 'inherit', enabled: true, zoneColor: '#ff007f' },
  { id: 'seg-3', name: 'Strip 3', ledCount: 24, flowMode: 'chain', reverse: false, brightness: 1.0, colorOrder: 'inherit', enabled: true, zoneColor: '#7c3aed' },
  { id: 'seg-4', name: 'Strip 4', ledCount: 24, flowMode: 'chain', reverse: false, brightness: 1.0, colorOrder: 'inherit', enabled: true, zoneColor: '#10b981' },
];

const SEGMENT_PALETTE = ['#00e5ff', '#ff007f', '#7c3aed', '#10b981', '#f59e0b', '#3b82f6', '#ef4444', '#a855f7'];

function makeChainPreset(key: string): ChainSegment[] {
  const mk = (idx: number, name: string, ledCount: number, flowMode: SegmentFlowMode = 'chain', reverse = false): ChainSegment => ({
    id: `seg-${Date.now()}-${idx}`,
    name,
    ledCount,
    flowMode,
    reverse,
    brightness: 1.0,
    colorOrder: 'inherit',
    enabled: true,
    zoneColor: SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length],
  });
  switch (key) {
    case 'mix24_60':
      return [mk(0, 'Strip 1 (24)', 24), mk(1, 'Strip 2 (24)', 24), mk(2, 'Main Strip (60)', 60)];
    case 'pc_fans_strips':
      return [
        mk(0, 'Rear Fan', 12),
        mk(1, 'Top Fan', 12),
        mk(2, 'AIO Pump', 16),
        mk(3, 'Case Strip A', 24),
        mk(4, 'Case Strip B', 30),
      ];
    case 'neon_plus_2':
      return [mk(0, '1m Neon Bar', 70), mk(1, 'Strip 2', 24), mk(2, 'Strip 3', 24)];
    case 'dual_mirror':
      return [mk(0, 'Left Strip (30)', 30, 'mirror'), mk(1, 'Right Strip (60)', 60, 'mirror')];
    case 'single150':
      return [mk(0, 'Full Monitor Strip', 150)];
    case '5x24':
      return [
        mk(0, 'Strip 1', 24),
        mk(1, 'Strip 2', 24),
        mk(2, 'Strip 3', 24),
        mk(3, 'Strip 4', 24),
        mk(4, 'Strip 5', 24),
      ];
    case '4x24':
    default:
      return DEFAULT_CHAIN_SEGMENTS.map((s) => ({ ...s }));
  }
}

const DEFAULT_SETTINGS: AppSettings = {
  ledCount: 96, // 4 strips x 24 LEDs
  stripSegments: 4,
  brightness: 0.9,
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
  enabledScenes: SCENE_METADATA.map((s) => s.id),
  favoriteScenes: ['pacman', 'super_mario', 'sonic_hedgehog', 'nerf_duel', 'frogger'],
  selectedSceneId: 'aurora',
  activeMode: 'scene',
  solidColor: '#00e5ff',
  gradient: {
    enabled: true,
    stops: ['#00e5ff', '#7c3aed', '#ff007f'],
    motion: 'flow',
    speed: 1.0,
  },
  zones: DEFAULT_ZONES.map((z) => ({ ...z })),
  chainSegments: DEFAULT_CHAIN_SEGMENTS.map((s) => ({ ...s })),
  applyChainToAllModes: true,
  screenCaptureFps: 30,
  screenSmoothing: 0.35,
  fourSidedMonitor: false,
  audioSensitivity: 1.0,
  audioStyle: 'redrocks',
  previewLayout: 'strips',
  reverseStrip: false,
  startOffset: 0,
  whiteBalance: [1.0, 1.0, 1.0],
  hardwareBackend: 'webhid-msi',
  msiHeader: 'jargb1',
  asusChannel: 0,
  wledHost: '192.168.1.50',
  bridgeUrl:
    window.location.hostname &&
    !(window.location.port === '5191' && ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname)) &&
    window.location.hostname !== 'eric-rolph.github.io' &&
    !window.location.hostname.endsWith('.github.io')
      ? window.location.origin
      : 'http://localhost:8080',
  autoReconnect: false,
  colorGrading: {
    hueShift: 0,
    saturation: 1.0,
    temporalSmoothing: 0.0,
  },
  beatPulseOverlay: false,
  beatOverlayMode: 'pump',
  musicRoutine: 'auto',
  concertRig: {
    genre: 'auto',
    palette: 'red_rocks',
    wash: 'canyon_wash',
    phaser: 'squeeze_fanout',
    accent: 'hihat_starlight',
    texture: 'champagne_glitter',
    symmetry: 'center_wings',
    transition: 'smooth_fade',
    sparkleDensity: 0.5,
    strobeIntensity: 0.55,
    contrast: 0.25,
    motionSpeed: 1.0,
    trailDecay: 0.2,
    autoEvolve: true,
    evolveBeats: 16,
    useSectionDirector: true,
    negativeSpaceScaling: true,
    pitchSynesthesia: true,
  },
  scheduleEnabled: false,
  scheduleRules: DEFAULT_SCHEDULE_RULES.map((r) => ({ ...r })),
  painterMotion: 'static',
  painterSpeed: 1.0,
  painterPixels: [],
  pomodoro: {
    workMinutes: 25,
    breakMinutes: 5,
    workColor: '#00e5ff',
    breakColor: '#10b981',
  },
  telemetryCpuStrips: 2,
  uiMode: 'pro',
  stageLayout: {
    presetName: 'classic_house',
    useSpatialMapping: true,
    stageSource: 'holiday',
    activeHolidayId: 'xmas_victorian_hearth',
    fixtures: createStagePreset('classic_house'),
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

const MOOD_PRESETS = [
  { name: 'Warm Amber', hex: '#FFA040' },
  { name: 'Warm White (3000K)', hex: '#FFE0B0' },
  { name: 'Daylight (5000K)', hex: '#F0F8FF' },
  { name: 'Cyberpunk Neon', hex: '#00F0FF' },
  { name: 'Synthwave Magenta', hex: '#FF007F' },
  { name: 'Matrix Terminal', hex: '#00FF66' },
  { name: 'Deep Oceanic', hex: '#0044FF' },
  { name: 'Sunset Peach', hex: '#FF5E36' },
  { name: 'Violet Haze', hex: '#9933FF' },
];

const GRADIENT_PRESETS: Array<{ name: string; stops: string[]; motion: GradientMotion }> = [
  { name: 'Cyberpunk Pulse', stops: ['#00E5FF', '#7C3AED', '#FF007F'], motion: 'flow' },
  { name: 'Miami Sunset', stops: ['#FF512F', '#F09819', '#FF0080'], motion: 'flow' },
  { name: 'Northern Lights', stops: ['#00FF87', '#00B4D8', '#7209B7'], motion: 'mirror' },
  { name: 'Fire & Ice', stops: ['#FF2E00', '#FFB703', '#00D4FF'], motion: 'mirror' },
  { name: 'Full RGB Spectrum', stops: ['#FF0000', '#00FF00', '#0066FF', '#FF00AA'], motion: 'flow' },
  { name: 'Vaporwave Dream', stops: ['#FF71CE', '#01CDFE', '#B967FF'], motion: 'breathe' },
  { name: 'Emerald Matrix', stops: ['#002B18', '#00FF66', '#00B4D8'], motion: 'chase' },
  { name: 'Cozy Fireplace', stops: ['#4A0800', '#FF4500', '#FFB300'], motion: 'breathe' },
];

function cloneDefaultSettings(): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    enabledScenes: [...DEFAULT_SETTINGS.enabledScenes],
    favoriteScenes: [...DEFAULT_SETTINGS.favoriteScenes],
    gradient: { ...DEFAULT_SETTINGS.gradient, stops: [...DEFAULT_SETTINGS.gradient.stops] },
    zones: DEFAULT_ZONES.map((z) => ({ ...z })),
    chainSegments: DEFAULT_CHAIN_SEGMENTS.map((s) => ({ ...s })),
    whiteBalance: [...DEFAULT_SETTINGS.whiteBalance],
    colorGrading: { ...DEFAULT_SETTINGS.colorGrading },
    scheduleRules: DEFAULT_SCHEDULE_RULES.map((r) => ({ ...r })),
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

function resizeChain(segments:ChainSegment[], count:number){
  const desired=Math.max(count,segments.length);
  const total=segments.reduce((sum,s)=>sum+s.ledCount,0);
  let cursor=0,allocated=0;
  for(const s of segments){
    cursor+=s.ledCount;
    const target=Math.round(cursor/total*(desired-segments.length));
    s.ledCount=1+target-allocated;
    allocated=target;
  }
}

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return cloneDefaultSettings();
    const parsed = JSON.parse(raw);
    const merged: AppSettings = {
      ...cloneDefaultSettings(),
      ...parsed,
      gradient: {
        ...DEFAULT_SETTINGS.gradient,
        ...(parsed?.gradient || {}),
        stops:
          Array.isArray(parsed?.gradient?.stops) && parsed.gradient.stops.length >= 2
            ? parsed.gradient.stops.slice(0, 4)
            : [...DEFAULT_SETTINGS.gradient.stops],
      },
      zones:
        Array.isArray(parsed?.zones) && parsed.zones.length >= 2
          ? parsed.zones
          : DEFAULT_ZONES.map((z) => ({ ...z })),
      chainSegments:
        Array.isArray(parsed?.chainSegments) && parsed.chainSegments.length >= 1
          ? parsed.chainSegments
          : DEFAULT_CHAIN_SEGMENTS.map((s) => ({ ...s })),
      enabledScenes:
        Array.isArray(parsed?.enabledScenes) && parsed.enabledScenes.length > 0
          ? parsed.enabledScenes.filter((id:string) => SCENE_METADATA.some(s=>s.id===id))
          : [...DEFAULT_SETTINGS.enabledScenes],
      favoriteScenes: Array.isArray(parsed?.favoriteScenes)
        ? parsed.favoriteScenes
        : [...DEFAULT_SETTINGS.favoriteScenes],
      whiteBalance:
        Array.isArray(parsed?.whiteBalance) && parsed.whiteBalance.length === 3
          ? [Number(parsed.whiteBalance[0]), Number(parsed.whiteBalance[1]), Number(parsed.whiteBalance[2])]
          : [...DEFAULT_SETTINGS.whiteBalance],
      colorGrading: {
        ...DEFAULT_SETTINGS.colorGrading,
        ...(parsed?.colorGrading || {}),
      },
      scheduleRules:
        Array.isArray(parsed?.scheduleRules) && parsed.scheduleRules.length > 0
          ? parsed.scheduleRules
          : DEFAULT_SCHEDULE_RULES.map((r) => ({ ...r })),
      painterPixels: Array.isArray(parsed?.painterPixels) ? parsed.painterPixels : [],
      pomodoro: {
        ...DEFAULT_SETTINGS.pomodoro,
        ...(parsed?.pomodoro || {}),
      },
      concertRig: {
        ...DEFAULT_SETTINGS.concertRig,
        ...(parsed?.concertRig || {}),
      },
      stageLayout: {
        ...DEFAULT_SETTINGS.stageLayout,
        ...(parsed?.stageLayout || {}),
        fixtures:
          Array.isArray(parsed?.stageLayout?.fixtures) && parsed.stageLayout.fixtures.length > 0
            ? parsed.stageLayout.fixtures
            : createStagePreset('5x24_desk'),
      },
      aiDirector: loadStickyAiVault({
        ...DEFAULT_SETTINGS.aiDirector,
        ...(parsed?.aiDirector || {}),
      }),
    };
    // Earlier manual LED count changes only updated the count field. Keep all
    // existing segment options while repairing the actual output length.
    if(merged.applyChainToAllModes && merged.ledCount!==getTotalChainLeds(merged.chainSegments) &&
       Number.isInteger(merged.ledCount)&&merged.ledCount>=merged.chainSegments.length&&merged.ledCount<=1000){
      resizeChain(merged.chainSegments,merged.ledCount);
    }
    return merged;
  } catch {
    const def = cloneDefaultSettings();
    def.aiDirector = loadStickyAiVault(def.aiDirector);
    return def;
  }
}

function loadCustomPatterns(): CustomPattern[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PATTERNS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomPatterns(patterns: CustomPattern[]): void {
  try {
    localStorage.setItem(CUSTOM_PATTERNS_KEY, JSON.stringify(patterns));
  } catch {
    // ignore
  }
}

function rgbToHexStr(rgb: RGB): string {
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0');
  return `#${h(rgb[0])}${h(rgb[1])}${h(rgb[2])}`;
}

function saveSettings(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

function loadProfiles(): UserProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveProfiles(profiles: UserProfile[]): void {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
  } catch {
    // ignore
  }
}

const settings: AppSettings = loadSettings();
if(!SCENE_METADATA.some(s=>s.id===settings.selectedSceneId))settings.selectedSceneId='aurora';
if(!settings.enabledScenes.length)settings.enabledScenes=SCENE_METADATA.map(s=>s.id);
const route:Record<string,AppMode>={'#scenes':'scene','#music':'audio','#designer':'stage'};
if(route[location.hash])settings.activeMode=route[location.hash];
setupShell();
let userProfiles: UserProfile[] = loadProfiles();
let customPatterns: CustomPattern[] = loadCustomPatterns();

let isPaused = false;
let isHwTestActive = false;
let hwTestStartTime = 0;
let deferredPrompt: any = null;
let activeSceneCategory = 'all';
let sceneSearchQuery = '';
let sleepEndTimeMs: number | null = null;
let shuffledOrder: SceneMeta[] = [];

// v3.0 Runtime States
let prevGradedFrame: RGB[] | null = null;
let activeAlert: AlertOverlay | null = null;
let lastSeenAlertId = 0;
let sunriseStartMs: number | null = null;
let sunriseDurationMs = 25000;
let lastTriggeredRuleKey: string | null = null;

// Pixel Painter state
let painterTool: 'brush' | 'eraser' | 'picker' = 'brush';
let painterBrushColor = '#00e5ff';
let painterBrushSize = 2;

// PC Telemetry state
let telemetryDemoMode = false;
let telemetrySnapshot: PcTelemetrySnapshot = {
  cpuLoad: 24,
  gpuLoad: 32,
  gpuTemp: 46,
  ramLoad: 38,
  gpuName: 'Demo Simulation (run bridge.py for live)',
  live: false,
};

// Pomodoro Focus Timer state
let pomoRunning = false;
let pomoPhase: 'work' | 'break' = 'work';
let pomoRemainingSec = settings.pomodoro.workMinutes * 60;
let pomoLastTickMs = performance.now();

// 2-Way Phone Sync state
let twoWaySyncEnabled = false;
let lastRemoteStateTs = 0;
let suppressStatePush = false;

// v4.0/4.3 Stage, House, Holiday & AI Show Director state
let selectedStageFixtureId: string | null = settings.stageLayout.fixtures[0]?.id || null;
let savedHolidayDesigns: HolidayLightingDesign[] = loadSavedHolidayDesigns();
let activeHolidayCategory = 'all';
let activeHolidayDesign: HolidayLightingDesign =
  [...HOLIDAY_DESIGNS, ...savedHolidayDesigns].find((d) => d.id === settings.stageLayout.activeHolidayId) || {
    ...HOLIDAY_DESIGNS[0],
  };
let activeAiCueSheet: AiShowCueSheet | null = null;
let aiCuePlaying = false;
let aiCueStartMs = 0;
let aiLastAppliedCueIdx = -1;
let aiPendingCueIdx: number | null = null;
let aiPendingSinceMs = 0;
let aiActiveStageGroups: StageGroupRole[] | null = null;
let lastAutoSpotifyKey = '';
let aiAutoFollowBusy = false;
let spotifyPollTick = 0;

// Drivers & Engines
const engine = new AnimationEngine(settings.ledCount);
const serialDriver = new WebSerialDriver((st, msg) => handleHardwareStatus('serial', st, msg));
const webHidDriver = new WebHidMsiDriver((st, msg) => handleHardwareStatus('webhid-msi', st, msg));
const asusHidDriver = new WebHidAsusDriver((st, msg) => handleHardwareStatus('webhid-asus', st, msg));
const wledDriver = new WledDriver((st, msg) => handleHardwareStatus('wled', st, msg));
const bridgeDriver = new BridgeClientDriver((st, msg) => handleHardwareStatus('bridge', st, msg));
const screenDriver = new ScreenCaptureDriver();
const audioDriver = new AudioReactiveDriver();
const concertMusicEngine = new ConcertMusicEngine();
const modularConcertEngine = new ModularConcertEngine();
const beatOverlayProcessor = new BeatOverlayProcessor();

// DOM elements
const container = document.getElementById('stripCanvasContainer')!;
const virtualStrip = new VirtualStrip(container);
const stageCanvasContainer = document.getElementById('stageCanvasContainer')!;
const stageCanvas = new StageCanvas(
  stageCanvasContainer,
  (fid) => {
    selectedStageFixtureId = fid;
    renderStageInspector();
  },
  (fid, nx, ny) => {
    const fix = settings.stageLayout.fixtures.find((f) => f.id === fid);
    if (fix) {
      fix.x = nx;
      fix.y = ny;
      renderStageInspector();
      saveSettings();
    }
  }
);

const uiModeToggleBtn = document.getElementById('uiModeToggleBtn') as HTMLButtonElement;
const powerBtn = document.getElementById('powerBtn') as HTMLButtonElement;
const sleepTimerSelect = document.getElementById('sleepTimerSelect') as HTMLSelectElement;
const sleepCountdownBadge = document.getElementById('sleepCountdownBadge')!;
const backendSelect = document.getElementById('backendSelect') as HTMLSelectElement;
const connectBtn = document.getElementById('connectBtn') as HTMLButtonElement;
const connectionPill = document.getElementById('connectionPill')!;
const pwaInstallBtn = document.getElementById('pwaInstallBtn') as HTMLButtonElement;

const activeSceneTitle = document.getElementById('activeSceneTitle')!;
const previewLayoutBtn = document.getElementById('previewLayoutBtn') as HTMLButtonElement;
const hwTestBtn = document.getElementById('hwTestBtn') as HTMLButtonElement;
const fpsBadge = document.getElementById('fpsBadge')!;
const txFpsBadge = document.getElementById('txFpsBadge')!;
const ledCountBadge = document.getElementById('ledCountBadge')!;
const powerDrawBadge = document.getElementById('powerDrawBadge')!;
const protocolBadge = document.getElementById('protocolBadge')!;

const playlistProgressBar = document.getElementById('playlistProgressBar')!;
const playlistCurrentNum = document.getElementById('playlistCurrentNum')!;
const playPauseBtn = document.getElementById('playPauseBtn')!;
const playPauseIcon = document.getElementById('playPauseIcon')!;
const playPauseText = document.getElementById('playPauseText')!;
const prevSceneBtn = document.getElementById('prevSceneBtn')!;
const nextSceneBtn = document.getElementById('nextSceneBtn')!;
const shuffleBtn = document.getElementById('shuffleBtn') as HTMLButtonElement;

const speedInput = document.getElementById('speedInput') as HTMLInputElement;
const speedValue = document.getElementById('speedValue')!;
const brightnessInput = document.getElementById('brightnessInput') as HTMLInputElement;
const brightnessValue = document.getElementById('brightnessValue')!;

const sceneDurInput = document.getElementById('sceneDurInput') as HTMLInputElement;
const sceneDurValue = document.getElementById('sceneDurValue')!;
const crossfadeInput = document.getElementById('crossfadeInput') as HTMLInputElement;
const crossfadeValue = document.getElementById('crossfadeValue')!;
const playlistChecklist = document.getElementById('playlistChecklist')!;
const playlistActiveCount = document.getElementById('playlistActiveCount')!;
const plSelectAllBtn = document.getElementById('plSelectAllBtn')!;
const plSelectTheatricalBtn = document.getElementById('plSelectTheatricalBtn')!;
const plSelectSoothingBtn = document.getElementById('plSelectSoothingBtn')!;
const plSelectGamesBtn = document.getElementById('plSelectGamesBtn')!;
const plSelectAmbientBtn = document.getElementById('plSelectAmbientBtn')!;
const plSelectFavsBtn = document.getElementById('plSelectFavsBtn')!;

const sceneSearchInput = document.getElementById('sceneSearchInput') as HTMLInputElement;
const scenesGrid = document.getElementById('scenesGrid')!;

const gradientEnableToggle = document.getElementById('gradientEnableToggle') as HTMLInputElement;
const gradientBuilderBox = document.getElementById('gradientBuilderBox')!;
const gradientStopsContainer = document.getElementById('gradientStopsContainer')!;
const addStopBtn = document.getElementById('addStopBtn') as HTMLButtonElement;
const gradientMotionSelect = document.getElementById('gradientMotionSelect') as HTMLSelectElement;
const gradientSpeedInput = document.getElementById('gradientSpeedInput') as HTMLInputElement;
const gradientSpeedValue = document.getElementById('gradientSpeedValue')!;
const gradientPresetsGrid = document.getElementById('gradientPresetsGrid')!;
const solidColorInput = document.getElementById('solidColorInput') as HTMLInputElement;
const solidHexInput = document.getElementById('solidHexInput') as HTMLInputElement;
const kelvinInput = document.getElementById('kelvinInput') as HTMLInputElement;
const kelvinLabel = document.getElementById('kelvinLabel')!;
const gelSwatchesGrid = document.getElementById('gelSwatchesGrid')!;
const moodPresetsGrid = document.getElementById('moodPresetsGrid')!;

const applyChainAllToggle = document.getElementById('applyChainAllToggle') as HTMLInputElement;
const chainSummaryBadge = document.getElementById('chainSummaryBadge')!;
const chainShorthandInput = document.getElementById('chainShorthandInput') as HTMLInputElement;
const applyChainShorthandBtn = document.getElementById('applyChainShorthandBtn')!;
const addSegmentBtn = document.getElementById('addSegmentBtn')!;
const zoneMirrorBtn = document.getElementById('zoneMirrorBtn')!;
const zoneRainbowBtn = document.getElementById('zoneRainbowBtn')!;
const zoneAllOnBtn = document.getElementById('zoneAllOnBtn')!;
const zonesEditorGrid = document.getElementById('zonesEditorGrid')!;

const toggleScreenBtn = document.getElementById('toggleScreenBtn') as HTMLButtonElement;
const perimeterLayoutSelect = document.getElementById('perimeterLayoutSelect') as HTMLSelectElement;
const screenSmoothInput = document.getElementById('screenSmoothInput') as HTMLInputElement;
const screenSmoothValue = document.getElementById('screenSmoothValue')!;

const toggleAudioBtn = document.getElementById('toggleAudioBtn') as HTMLButtonElement;
const toggleSystemAudioBtn = document.getElementById('toggleSystemAudioBtn') as HTMLButtonElement;
const audioStyleSelect = document.getElementById('audioStyleSelect') as HTMLSelectElement;
const audioSensInput = document.getElementById('audioSensInput') as HTMLInputElement;
const audioSensValue = document.getElementById('audioSensValue')!;

const profileNameInput = document.getElementById('profileNameInput') as HTMLInputElement;
const saveProfileBtn = document.getElementById('saveProfileBtn')!;
const exportProfilesBtn = document.getElementById('exportProfilesBtn')!;
const importProfilesBtn = document.getElementById('importProfilesBtn')!;
const importProfilesFile = document.getElementById('importProfilesFile') as HTMLInputElement;
const profilesList = document.getElementById('profilesList')!;

const ledCountInput = document.getElementById('ledCountInput') as HTMLInputElement;
const chipsetSelect = document.getElementById('chipsetSelect') as HTMLSelectElement;
const maxCurrentSelect = document.getElementById('maxCurrentSelect') as HTMLSelectElement;
const msiHeaderSelect = document.getElementById('msiHeaderSelect') as HTMLSelectElement;
const asusChannelSelect = document.getElementById('asusChannelSelect') as HTMLSelectElement;
const serialProtocolSelect = document.getElementById('serialProtocolSelect') as HTMLSelectElement;
const colorOrderSelect = document.getElementById('colorOrderSelect') as HTMLSelectElement;
const baudRateSelect = document.getElementById('baudRateSelect') as HTMLSelectElement;
const wledHostInput = document.getElementById('wledHostInput') as HTMLInputElement;
const bridgeUrlInput = document.getElementById('bridgeUrlInput') as HTMLInputElement;
const openRgbTargetRow = document.getElementById('openRgbTargetRow')!;
const openRgbTargetSelect = document.getElementById('openRgbTargetSelect') as HTMLSelectElement;
const dimmingCurveSelect = document.getElementById('dimmingCurveSelect') as HTMLSelectElement;
const gammaToggle = document.getElementById('gammaToggle') as HTMLInputElement;
const gammaValueInput = document.getElementById('gammaValueInput') as HTMLInputElement;
const gammaValueLabel = document.getElementById('gammaValueLabel')!;
const dimToWarmToggle = document.getElementById('dimToWarmToggle') as HTMLInputElement;
const spatialDitherToggle = document.getElementById('spatialDitherToggle') as HTMLInputElement;
const startOffsetInput = document.getElementById('startOffsetInput') as HTMLInputElement;
const startOffsetValue = document.getElementById('startOffsetValue')!;
const reverseStripToggle = document.getElementById('reverseStripToggle') as HTMLInputElement;
const wbRInput = document.getElementById('wbRInput') as HTMLInputElement;
const wbGInput = document.getElementById('wbGInput') as HTMLInputElement;
const wbBInput = document.getElementById('wbBInput') as HTMLInputElement;
const wbRValue = document.getElementById('wbRValue')!;
const wbGValue = document.getElementById('wbGValue')!;
const wbBValue = document.getElementById('wbBValue')!;

// v3.0 DOM Elements
const gradeHueInput = document.getElementById('gradeHueInput') as HTMLInputElement;
const gradeHueValue = document.getElementById('gradeHueValue')!;
const gradeSatInput = document.getElementById('gradeSatInput') as HTMLInputElement;
const gradeSatValue = document.getElementById('gradeSatValue')!;
const gradeSmoothInput = document.getElementById('gradeSmoothInput') as HTMLInputElement;
const gradeSmoothValue = document.getElementById('gradeSmoothValue')!;
const gradeResetBtn = document.getElementById('gradeResetBtn')!;
const beatCaptureSystemBtn = document.getElementById('beatCaptureSystemBtn') as HTMLButtonElement;
const beatDemoBtn = document.getElementById('beatDemoBtn') as HTMLButtonElement;
const beatPulseToggle = document.getElementById('beatPulseToggle') as HTMLInputElement;
const beatOverlayModeSelect = document.getElementById('beatOverlayModeSelect') as HTMLSelectElement;
const beatMetersBox = document.getElementById('beatMetersBox')!;
const audioQuickStatus = document.getElementById('audioQuickStatus')!;
const dotKick = document.getElementById('dotKick')!;
const dotSnare = document.getElementById('dotSnare')!;
const dotAir = document.getElementById('dotAir')!;

const toggleDemoAudioBtn = document.getElementById('toggleDemoAudioBtn') as HTMLButtonElement;
const toggleBridgeAudioBtn = document.getElementById('toggleBridgeAudioBtn') as HTMLButtonElement;
const audioSourceBadge = document.getElementById('audioSourceBadge')!;
const songSectionBadge = document.getElementById('songSectionBadge')!;
const bpmBadge = document.getElementById('bpmBadge')!;
const meterKickPct = document.getElementById('meterKickPct')!;
const meterKickBar = document.getElementById('meterKickBar')!;
const meterSnarePct = document.getElementById('meterSnarePct')!;
const meterSnareBar = document.getElementById('meterSnareBar')!;
const meterAirPct = document.getElementById('meterAirPct')!;
const meterAirBar = document.getElementById('meterAirBar')!;
const meterPitchPct = document.getElementById('meterPitchPct')!;
const meterPitchBar = document.getElementById('meterPitchBar')!;
const musicAutoRotateBtn = document.getElementById('musicAutoRotateBtn') as HTMLButtonElement;
const concertRoutinesGrid = document.getElementById('concertRoutinesGrid')!;

// Red Rocks / GrandMA3 Busking Console DOM refs
const rigAutoEvolveToggle = document.getElementById('rigAutoEvolveToggle') as HTMLInputElement;
const rigSectionDirectorToggle = document.getElementById('rigSectionDirectorToggle') as HTMLInputElement;
const rigNegativeSpaceToggle = document.getElementById('rigNegativeSpaceToggle') as HTMLInputElement;
const rigPitchSynesthesiaToggle = document.getElementById('rigPitchSynesthesiaToggle') as HTMLInputElement;
const genreDirectorPills = document.getElementById('genreDirectorPills')!;
const puntBlinderBtn = document.getElementById('puntBlinderBtn') as HTMLButtonElement;
const puntBlackoutBtn = document.getElementById('puntBlackoutBtn') as HTMLButtonElement;
const puntMutateBtn = document.getElementById('puntMutateBtn') as HTMLButtonElement;
const puntNextPaletteBtn = document.getElementById('puntNextPaletteBtn') as HTMLButtonElement;
const puntNextSymmetryBtn = document.getElementById('puntNextSymmetryBtn') as HTMLButtonElement;
const activePaletteSwatches = document.getElementById('activePaletteSwatches')!;
const rigPaletteSelect = document.getElementById('rigPaletteSelect') as HTMLSelectElement;
const rigWashSelect = document.getElementById('rigWashSelect') as HTMLSelectElement;
const rigPhaserSelect = document.getElementById('rigPhaserSelect') as HTMLSelectElement;
const rigAccentSelect = document.getElementById('rigAccentSelect') as HTMLSelectElement;
const rigTextureSelect = document.getElementById('rigTextureSelect') as HTMLSelectElement;
const rigSymmetrySelect = document.getElementById('rigSymmetrySelect') as HTMLSelectElement;
const rigTransitionSelect = document.getElementById('rigTransitionSelect') as HTMLSelectElement;
const beatDotEls = [
  document.getElementById('beatDot0')!,
  document.getElementById('beatDot1')!,
  document.getElementById('beatDot2')!,
  document.getElementById('beatDot3')!,
];

// v4.0/4.3 Stage, House & Holiday Pre-Viz Studio DOM refs
const stageSourceHolidayBtn = document.getElementById('stageSourceHolidayBtn') as HTMLButtonElement;
const stageSourceAutoBtn = document.getElementById('stageSourceAutoBtn') as HTMLButtonElement;
const stageSpatialMapToggle = document.getElementById('stageSpatialMapToggle') as HTMLInputElement;
const stageUploadBackdropBtn = document.getElementById('stageUploadBackdropBtn')!;
const stageClearBackdropBtn = document.getElementById('stageClearBackdropBtn')!;
const stageBackdropFile = document.getElementById('stageBackdropFile') as HTMLInputElement;
const stageInspectorContent = document.getElementById('stageInspectorContent')!;
const holidayActiveSwatches = document.getElementById('holidayActiveSwatches')!;
const holidayPromptInput = document.getElementById('holidayPromptInput') as HTMLInputElement;
const holidayPromptRunBtn = document.getElementById('holidayPromptRunBtn') as HTMLButtonElement;
const holidaySaveDesignBtn = document.getElementById('holidaySaveDesignBtn') as HTMLButtonElement;
const holidayPromptChips = document.getElementById('holidayPromptChips')!;
const holidayMotionSelect = document.getElementById('holidayMotionSelect') as HTMLSelectElement;
const holidaySpeedInput = document.getElementById('holidaySpeedInput') as HTMLInputElement;
const holidaySpeedVal = document.getElementById('holidaySpeedVal')!;
const holidayTwinkleInput = document.getElementById('holidayTwinkleInput') as HTMLInputElement;
const holidayTwinkleVal = document.getElementById('holidayTwinkleVal')!;
const holidayDesignStatus = document.getElementById('holidayDesignStatus')!;
const holidayGalleryGrid = document.getElementById('holidayGalleryGrid')!;

const aiAutoFollowSpotifyToggle = document.getElementById('aiAutoFollowSpotifyToggle') as HTMLInputElement;
const aiCuePlayToggle = document.getElementById('aiCuePlayToggle') as HTMLInputElement;
const aiTrackInput = document.getElementById('aiTrackInput') as HTMLInputElement;
const aiArtistInput = document.getElementById('aiArtistInput') as HTMLInputElement;
const aiProviderSelect = document.getElementById('aiProviderSelect') as HTMLSelectElement;
const aiGenerateBtn = document.getElementById('aiGenerateBtn') as HTMLButtonElement;
const aiDetectSpotifyBtn = document.getElementById('aiDetectSpotifyBtn') as HTMLButtonElement;
const aiProviderConfigRow = document.getElementById('aiProviderConfigRow')!;
const aiProviderFreeNote = document.getElementById('aiProviderFreeNote')!;
const aiSetupLink = document.getElementById('aiSetupLink') as HTMLAnchorElement;
const aiTestConnBtn = document.getElementById('aiTestConnBtn') as HTMLButtonElement;
const aiCopyPairLinkBtn = document.getElementById('aiCopyPairLinkBtn') as HTMLButtonElement;
const aiEndpointInput = document.getElementById('aiEndpointInput') as HTMLInputElement;
const aiKeyOrModelInput = document.getElementById('aiKeyOrModelInput') as HTMLInputElement;
const aiModelInput = document.getElementById('aiModelInput') as HTMLInputElement;
const aiModelSuggestions = document.getElementById('aiModelSuggestions')!;
const aiStylePresetsBox = document.getElementById('aiStylePresetsBox')!;
const aiCompactnessSelect = document.getElementById('aiCompactnessSelect') as HTMLSelectElement;
const aiTogglePromptEditBtn = document.getElementById('aiTogglePromptEditBtn') as HTMLButtonElement;
const aiStyleDirectiveInput = document.getElementById('aiStyleDirectiveInput') as HTMLInputElement;
const aiCustomPromptBox = document.getElementById('aiCustomPromptBox') as HTMLTextAreaElement;
const aiCueStatus = document.getElementById('aiCueStatus')!;
const aiCueTimeline = document.getElementById('aiCueTimeline')!;

const painterToolBrush = document.getElementById('painterToolBrush')!;
const painterToolEraser = document.getElementById('painterToolEraser')!;
const painterToolPicker = document.getElementById('painterToolPicker')!;
const painterColorInput = document.getElementById('painterColorInput') as HTMLInputElement;
const painterSwatches = document.getElementById('painterSwatches')!;
const painterBrushSizeInput = document.getElementById('painterBrushSize') as HTMLInputElement;
const painterBrushSizeVal = document.getElementById('painterBrushSizeVal')!;
const painterMotionSelect = document.getElementById('painterMotionSelect') as HTMLSelectElement;
const painterSpeedInput = document.getElementById('painterSpeedInput') as HTMLInputElement;
const painterSpeedVal = document.getElementById('painterSpeedVal')!;
const painterFillBtn = document.getElementById('painterFillBtn')!;
const painterMirrorBtn = document.getElementById('painterMirrorBtn')!;
const painterRainbowBtn = document.getElementById('painterRainbowBtn')!;
const painterClearBtn = document.getElementById('painterClearBtn')!;
const painterPatternName = document.getElementById('painterPatternName') as HTMLInputElement;
const painterSavePatternBtn = document.getElementById('painterSavePatternBtn')!;
const painterSavedPatterns = document.getElementById('painterSavedPatterns')!;

const telemetryStatusBadge = document.getElementById('telemetryStatusBadge')!;
const telemetryDemoToggle = document.getElementById('telemetryDemoToggle') as HTMLInputElement;
const telCpuVal = document.getElementById('telCpuVal')!;
const telGpuTempVal = document.getElementById('telGpuTempVal')!;
const telGpuLoadVal = document.getElementById('telGpuLoadVal')!;
const telRamVal = document.getElementById('telRamVal')!;
const telGpuNameVal = document.getElementById('telGpuNameVal')!;
const telemetryCpuStripsSelect = document.getElementById('telemetryCpuStripsSelect') as HTMLSelectElement;

const pomoPhaseBadge = document.getElementById('pomoPhaseBadge')!;
const pomoTimerDisplay = document.getElementById('pomoTimerDisplay')!;
const pomoStartPauseBtn = document.getElementById('pomoStartPauseBtn')!;
const pomoResetBtn = document.getElementById('pomoResetBtn')!;
const pomoSwitchPhaseBtn = document.getElementById('pomoSwitchPhaseBtn')!;
const pomoWorkMins = document.getElementById('pomoWorkMins') as HTMLInputElement;
const pomoBreakMins = document.getElementById('pomoBreakMins') as HTMLInputElement;
const pomoWorkColor = document.getElementById('pomoWorkColor') as HTMLInputElement;
const pomoBreakColor = document.getElementById('pomoBreakColor') as HTMLInputElement;
const alertColorInput = document.getElementById('alertColorInput') as HTMLInputElement;
const alertStyleSelect = document.getElementById('alertStyleSelect') as HTMLSelectElement;
const testAlertBtn = document.getElementById('testAlertBtn')!;

const scheduleEnableToggle = document.getElementById('scheduleEnableToggle') as HTMLInputElement;
const scheduleClockBadge = document.getElementById('scheduleClockBadge')!;
const previewSunriseBtn = document.getElementById('previewSunriseBtn')!;
const addScheduleRuleBtn = document.getElementById('addScheduleRuleBtn')!;
const resetScheduleBtn = document.getElementById('resetScheduleBtn')!;
const scheduleRulesList = document.getElementById('scheduleRulesList')!;

const autoReconnectToggle = document.getElementById('autoReconnectToggle') as HTMLInputElement;
const phoneQrContainer = document.getElementById('phoneQrContainer')!;
const phoneQrUrlText = document.getElementById('phoneQrUrlText')!;
const refreshQrBtn = document.getElementById('refreshQrBtn') as HTMLButtonElement;
const twoWaySyncToggle = document.getElementById('twoWaySyncToggle') as HTMLInputElement;

function rebuildPlaylistOrder(): void {
  const enabledSet = new Set(settings.enabledScenes);
  const filtered = SCENE_METADATA.filter((s) => enabledSet.has(s.id));
  const base = filtered.length > 0 ? [...filtered] : [...SCENE_METADATA];
  if (settings.shufflePlaylist) {
    for (let i = base.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [base[i], base[j]] = [base[j], base[i]];
    }
  }
  shuffledOrder = base;
}

function getAnyConnectedBackend(): HardwareBackend | null {
  if (webHidDriver.getStatus() === 'connected') return 'webhid-msi';
  if (asusHidDriver.getStatus() === 'connected') return 'webhid-asus';
  if (serialDriver.getStatus() === 'connected') return 'serial';
  if (wledDriver.getStatus() === 'connected') return 'wled';
  if (bridgeDriver.getStatus() === 'connected') return 'bridge';
  return null;
}

async function disconnectAllBackends(): Promise<void> {
  if (webHidDriver.getStatus() !== 'disconnected') await webHidDriver.disconnect();
  if (asusHidDriver.getStatus() !== 'disconnected') await asusHidDriver.disconnect();
  if (serialDriver.getStatus() !== 'disconnected') await serialDriver.disconnect();
  if (wledDriver.getStatus() !== 'disconnected') await wledDriver.disconnect();
  if (bridgeDriver.getStatus() !== 'disconnected') await bridgeDriver.disconnect();
  openRgbTargetRow.classList.add('hidden');
}

function getConnectButtonLabel(backend: HardwareBackend): string {
  if (backend === 'webhid-msi') return 'Connect MSI ARGB';
  if (backend === 'webhid-asus') return 'Connect ASUS Aura';
  if (backend === 'wled') return 'Connect WLED';
  if (backend === 'bridge') return 'Connect Bridge';
  return 'Connect USB MCU';
}

function updateProtocolBadge(): void {
  if (settings.hardwareBackend === 'webhid-msi') {
    const names: Record<MsiHeaderId, string> = {
      jargb1: 'MSI JARGB_V2_1',
      jargb2: 'MSI JARGB_V2_2',
      jargb3: 'MSI JARGB_V2_3',
      jaf: 'MSI JAF_1',
    };
    protocolBadge.textContent = names[settings.msiHeader];
  } else if (settings.hardwareBackend === 'webhid-asus') {
    protocolBadge.textContent = `ASUS Aura Ch${settings.asusChannel + 1}`;
  } else if (settings.hardwareBackend === 'wled') {
    const info = wledDriver.getDeviceInfo();
    protocolBadge.textContent = info ? `WLED ${info.name}` : `WLED ${settings.wledHost}`;
  } else if (settings.hardwareBackend === 'bridge') {
    protocolBadge.textContent = bridgeDriver.getBackendDetail() || 'Universal Bridge';
  } else {
    protocolBadge.textContent = `${settings.serialProtocol.toUpperCase()} ${settings.baudRate}`;
  }
}

function updatePowerUI(): void {
  powerBtn.setAttribute('aria-pressed',String(settings.isPowerOn));
  if (settings.isPowerOn) {
    powerBtn.textContent = '⏻ ON';
    powerBtn.className =
      'px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 transition-all cursor-pointer active:scale-95';
  } else {
    powerBtn.textContent = '⏻ OFF';
    powerBtn.className =
      'px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/40 transition-all cursor-pointer active:scale-95';
  }
}

function updatePreviewButtonText(): void {
  const segCount = Math.max(1, settings.chainSegments.length);
  const map: Record<PreviewLayout, string> = {
    strips: `View: ${segCount}-Strip Chain`,
    monitor: 'View: Monitor Halo',
    strip: 'View: Linear Strip',
  };
  previewLayoutBtn.textContent = map[settings.previewLayout];
}

function updateShuffleUI(): void {
  shuffleBtn.setAttribute('aria-pressed',String(settings.shufflePlaylist));
  if (settings.shufflePlaylist) {
    shuffleBtn.className =
      'px-2.5 py-1 rounded bg-fuchsia-500/25 text-fuchsia-300 border border-fuchsia-500/50 cursor-pointer transition-colors';
  } else {
    shuffleBtn.className =
      'px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 cursor-pointer transition-colors';
  }
}

function syncAllControlsFromSettings(): void {
  brightnessInput.value = String(Math.round(settings.brightness * 100));
  brightnessValue.textContent = `${Math.round(settings.brightness * 100)}%`;
  speedInput.value = String(settings.animationSpeed);
  speedValue.textContent = `${settings.animationSpeed.toFixed(2).replace(/\.00$/, '.0')}x`;
  ledCountInput.value = String(settings.ledCount);
  ledCountBadge.textContent = `${settings.ledCount} LEDs`;
  chipsetSelect.value = settings.chipset;
  colorOrderSelect.value = settings.colorOrder;
  maxCurrentSelect.value = String(settings.maxCurrentMa);
  serialProtocolSelect.value = settings.serialProtocol;
  baudRateSelect.value = String(settings.baudRate);
  backendSelect.value = settings.hardwareBackend;
  msiHeaderSelect.value = settings.msiHeader;
  asusChannelSelect.value = String(settings.asusChannel);
  wledHostInput.value = settings.wledHost;
  bridgeUrlInput.value = settings.bridgeUrl;
  gammaToggle.checked = settings.applyGamma;
  dimmingCurveSelect.value = settings.dimmingCurve;
  gammaValueInput.value = String(settings.gammaValue);
  gammaValueLabel.textContent = settings.gammaValue.toFixed(1);
  dimToWarmToggle.checked = settings.dimToWarm;
  spatialDitherToggle.checked = settings.spatialDither;
  kelvinInput.value = String(settings.kelvin);
  kelvinLabel.textContent = formatKelvinLabel(settings.kelvin);
  sceneDurInput.value = String(settings.sceneDuration);
  sceneDurValue.textContent = `${settings.sceneDuration} seconds`;
  crossfadeInput.value = String(settings.crossfadeDuration);
  crossfadeValue.textContent = `${settings.crossfadeDuration.toFixed(1)} seconds`;
  perimeterLayoutSelect.value = settings.fourSidedMonitor ? '4' : '3';
  screenSmoothInput.value = String(Math.round(settings.screenSmoothing * 100));
  screenSmoothValue.textContent = `${Math.round(settings.screenSmoothing * 100)}%`;
  audioStyleSelect.value = settings.audioStyle;
  audioSensInput.value = String(settings.audioSensitivity);
  audioSensValue.textContent = `${settings.audioSensitivity.toFixed(1)}x`;
  startOffsetInput.max = String(Math.max(0, settings.ledCount - 1));
  startOffsetInput.value = String(settings.startOffset);
  startOffsetValue.textContent = String(settings.startOffset);
  reverseStripToggle.checked = settings.reverseStrip;
  wbRInput.value = String(Math.round(settings.whiteBalance[0] * 100));
  wbGInput.value = String(Math.round(settings.whiteBalance[1] * 100));
  wbBInput.value = String(Math.round(settings.whiteBalance[2] * 100));
  wbRValue.textContent = `${wbRInput.value}%`;
  wbGValue.textContent = `${wbGInput.value}%`;
  wbBValue.textContent = `${wbBInput.value}%`;

  solidColorInput.value = settings.solidColor;
  solidHexInput.value = settings.solidColor.toUpperCase();
  gradientEnableToggle.checked = settings.gradient.enabled;
  gradientMotionSelect.value = settings.gradient.motion;
  gradientSpeedInput.value = String(settings.gradient.speed);
  gradientSpeedValue.textContent = `${settings.gradient.speed.toFixed(1)}x`;
  gradientBuilderBox.style.opacity = settings.gradient.enabled ? '1' : '0.45';

  applyChainAllToggle.checked = settings.applyChainToAllModes;

  // v3.0 controls sync
  gradeHueInput.value = String(Math.round(settings.colorGrading.hueShift));
  gradeHueValue.textContent = `${Math.round(settings.colorGrading.hueShift)}°`;
  gradeSatInput.value = String(Math.round(settings.colorGrading.saturation * 100));
  gradeSatValue.textContent = `${Math.round(settings.colorGrading.saturation * 100)}%`;
  gradeSmoothInput.value = String(Math.round(settings.colorGrading.temporalSmoothing * 100));
  gradeSmoothValue.textContent = `${Math.round(settings.colorGrading.temporalSmoothing * 100)}%`;
  beatPulseToggle.checked = settings.beatPulseOverlay;
  beatOverlayModeSelect.value = settings.beatOverlayMode;

  painterMotionSelect.value = settings.painterMotion;
  painterSpeedInput.value = String(settings.painterSpeed);
  painterSpeedVal.textContent = `${settings.painterSpeed.toFixed(1)}x`;
  ensurePainterPixelsLength();

  telemetryCpuStripsSelect.value = String(settings.telemetryCpuStrips);
  pomoWorkMins.value = String(settings.pomodoro.workMinutes);
  pomoBreakMins.value = String(settings.pomodoro.breakMinutes);
  pomoWorkColor.value = settings.pomodoro.workColor;
  pomoBreakColor.value = settings.pomodoro.breakColor;
  updatePomodoroUI();

  scheduleEnableToggle.checked = settings.scheduleEnabled;
  autoReconnectToggle.checked = settings.autoReconnect;

  engine.setLedCount(settings.ledCount);
  virtualStrip.setLayout(settings.previewLayout, settings.fourSidedMonitor, settings.chainSegments.length, settings.chainSegments);
  updatePowerUI();
  updatePreviewButtonText();
  updateShuffleUI();
  updateProtocolBadge();

  if (!getAnyConnectedBackend()) {
    connectBtn.textContent = getConnectButtonLabel(settings.hardwareBackend);
  }

  rebuildPlaylistOrder();
  renderPlaylistChecklist();
  renderSceneCards();
  renderGradientStops();
  renderZonesEditor();
  renderProfilesList();
  renderCustomPatternsList();
  renderScheduleRules();
  renderConcertRoutines();
  syncConcertRigUI();
  stageSpatialMapToggle.checked = settings.stageLayout.useSpatialMapping;
  aiProviderSelect.value = settings.aiDirector.provider;
  syncAiProviderFields();
  renderStageInspector();
  applyUiMode(false);
  resetPhoneQr();
  setMode(settings.activeMode, false);
}

function renderPlaylistChecklist(): void {
  const enabledSet = new Set(settings.enabledScenes);
  const favSet = new Set(settings.favoriteScenes);
  playlistActiveCount.textContent = `${enabledSet.size} / ${SCENE_METADATA.length} enabled`;

  playlistChecklist.innerHTML = SCENE_METADATA.map((s, idx) => {
    const checked = enabledSet.has(s.id) ? 'checked' : '';
    const star = favSet.has(s.id) ? '<span class="text-amber-400">★</span>' : '';
    return `
      <label class="flex items-center space-x-2 px-2 py-1 rounded bg-white/[0.03] hover:bg-white/[0.08] cursor-pointer transition-colors">
        <input type="checkbox" data-pl-scene="${s.id}" ${checked} class="pl-scene-cb accent-cyan-400 rounded" />
        <span class="font-mono text-[10px] text-slate-500 w-5">${idx + 1}.</span>
        <span class="text-slate-200 truncate flex-1">${s.name}</span>
        ${star}
      </label>
    `;
  }).join('');

  playlistChecklist.querySelectorAll('.pl-scene-cb').forEach((el) => {
    el.addEventListener('change', (ev) => {
      const input = ev.currentTarget as HTMLInputElement;
      const id = input.getAttribute('data-pl-scene')!;
      const set = new Set(settings.enabledScenes);
      if (input.checked) set.add(id);
      else if (set.size > 1) set.delete(id);
      else input.checked = true;
      settings.enabledScenes = SCENE_METADATA.map((s) => s.id).filter((x) => set.has(x));
      rebuildPlaylistOrder();
      playlistActiveCount.textContent = `${settings.enabledScenes.length} / ${SCENE_METADATA.length} enabled`;
      saveSettings();
    });
  });
}

let cardObserver:IntersectionObserver|undefined;
let gallery:SceneMeta[]=[];
function renderSceneCards(): void {
  const favSet = new Set(settings.favoriteScenes);
  const q = sceneSearchQuery.trim().toLowerCase();

  const filtered = SCENE_METADATA.filter((s) => {
    if (activeSceneCategory === 'favorites' && !favSet.has(s.id)) return false;
    if (activeSceneCategory !== 'all' && activeSceneCategory !== 'favorites' && s.category !== activeSceneCategory) {
      return false;
    }
    if (q && !s.name.toLowerCase().includes(q) && !s.description.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  gallery = filtered.slice().sort((a,b)=>{
    const order=['ambient-flow','soothing','theatrical','cosmic-physics','arcade-action','retro-game'];
    return order.indexOf(a.category)-order.indexOf(b.category);
  });
  cardObserver?.disconnect();
  cardObserver=sceneCards(scenesGrid,gallery,settings.selectedSceneId,favSet);
  scenesGrid.querySelectorAll('.fav-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = (e.currentTarget as HTMLElement).getAttribute('data-fav')!;
      const set = new Set(settings.favoriteScenes);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      settings.favoriteScenes = Array.from(set);
      saveSettings();
      renderSceneCards();
      renderPlaylistChecklist();
    });
  });

  scenesGrid.querySelectorAll('.scene-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).getAttribute('data-id')!;
      settings.selectedSceneId = id;
      engine.restart();
      simulatedTime=0;
      prevGradedFrame=null;
      isHwTestActive = false;
      updateHwTestButton();
      setMode('scene');
      saveSettings();
      renderSceneCards();
    });
  });
}

function renderGradientStops(): void {
  gradientStopsContainer.innerHTML = settings.gradient.stops
    .map(
      (hex, idx) => `
      <div class="flex items-center bg-black/50 border border-white/10 rounded-lg p-1 space-x-1">
        <input type="color" data-stop-idx="${idx}" value="${hex}" class="grad-stop-input w-7 h-6 rounded cursor-pointer bg-transparent border-0" />
        ${
          settings.gradient.stops.length > 2
            ? `<button data-remove-stop="${idx}" class="remove-stop-btn text-[10px] text-slate-400 hover:text-red-400 px-1 cursor-pointer" title="Remove stop">✕</button>`
            : ''
        }
      </div>
    `
    )
    .join('');

  addStopBtn.disabled = settings.gradient.stops.length >= 4;
  addStopBtn.style.opacity = settings.gradient.stops.length >= 4 ? '0.4' : '1';

  gradientStopsContainer.querySelectorAll('.grad-stop-input').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      const el = e.currentTarget as HTMLInputElement;
      const idx = parseInt(el.getAttribute('data-stop-idx')!, 10);
      settings.gradient.stops[idx] = el.value;
      settings.gradient.enabled = true;
      gradientEnableToggle.checked = true;
      gradientBuilderBox.style.opacity = '1';
      saveSettings();
    });
  });

  gradientStopsContainer.querySelectorAll('.remove-stop-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt((e.currentTarget as HTMLElement).getAttribute('data-remove-stop')!, 10);
      if (settings.gradient.stops.length > 2) {
        settings.gradient.stops.splice(idx, 1);
        renderGradientStops();
        saveSettings();
      }
    });
  });
}

function syncLedCountFromChain(persist = true): void {
  const total = Math.max(1, Math.min(1000, getTotalChainLeds(settings.chainSegments)));
  settings.ledCount = total;
  settings.stripSegments = settings.chainSegments.length;
  engine.setLedCount(total);
  ledCountInput.value = String(total);
  ledCountBadge.textContent = `${total} LEDs`;
  startOffsetInput.max = String(Math.max(0, total - 1));
  if (settings.startOffset >= total) {
    settings.startOffset = 0;
    startOffsetInput.value = '0';
    startOffsetValue.textContent = '0';
  }
  virtualStrip.setLayout(settings.previewLayout, settings.fourSidedMonitor, settings.chainSegments.length, settings.chainSegments);
  updatePreviewButtonText();
  webHidDriver.updateLedCount(total);
  if (persist) saveSettings();
}

function renderZonesEditor(): void {
  const segs = settings.chainSegments;
  const totalLeds = getTotalChainLeds(segs);
  const lengthsSummary = segs.map((s) => s.ledCount).join(' + ');
  chainSummaryBadge.textContent = `${segs.length} segment${segs.length === 1 ? '' : 's'} (${lengthsSummary}) = ${totalLeds} LEDs`;

  let cursor = 0;
  zonesEditorGrid.innerHTML = segs
    .map((s, idx) => {
      const start = cursor;
      const end = cursor + Math.max(1, Math.round(s.ledCount)) - 1;
      cursor = end + 1;
      return `
      <div class="p-3.5 rounded-xl bg-black/40 border ${s.enabled ? 'border-white/15' : 'border-white/5 opacity-60'} space-y-2.5">
        <div class="flex items-center justify-between gap-1.5">
          <input type="text" data-seg-name="${idx}" value="${s.name}" class="seg-name bg-transparent border-b border-white/10 focus:border-cyan-400 text-xs font-bold text-white focus:outline-none w-28" />
          <div class="flex items-center space-x-1 text-[10px]">
            <button data-seg-move="${idx}:-1" class="seg-move px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-slate-300 cursor-pointer" title="Move Earlier in Chain">&larr;</button>
            <button data-seg-move="${idx}:1" class="seg-move px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-slate-300 cursor-pointer" title="Move Later in Chain">&rarr;</button>
            ${
              segs.length > 1
                ? `<button data-seg-del="${idx}" class="seg-del px-1.5 py-0.5 rounded bg-red-500/15 hover:bg-red-500/30 text-red-300 cursor-pointer" title="Remove Segment">✕</button>`
                : ''
            }
          </div>
        </div>

        <div class="flex items-center justify-between text-[10px] font-mono text-slate-400">
          <span>LEDs #${start}–${end}</span>
          <label class="flex items-center space-x-1 text-slate-200 cursor-pointer">
            <input type="checkbox" data-seg-on="${idx}" ${s.enabled ? 'checked' : ''} class="seg-on accent-cyan-400" />
            <span>${s.enabled ? 'ON' : 'MUTED'}</span>
          </label>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="block text-[10px] font-mono text-slate-400 mb-0.5">LED Count</label>
            <input type="number" min="1" max="1000" data-seg-len="${idx}" value="${s.ledCount}" class="seg-len w-full bg-black/50 border border-white/10 rounded px-2 py-1 font-mono text-xs text-cyan-300 focus:outline-none focus:border-cyan-400" />
          </div>
          <div>
            <label class="block text-[10px] font-mono text-slate-400 mb-0.5">Flow Mode</label>
            <select data-seg-flow="${idx}" class="seg-flow w-full bg-black/50 border border-white/10 rounded px-1.5 py-1 font-mono text-[11px] text-white cursor-pointer">
              <option value="chain" ${s.flowMode === 'chain' ? 'selected' : ''}>Chain Flow</option>
              <option value="mirror" ${s.flowMode === 'mirror' ? 'selected' : ''}>Mirror Full</option>
              <option value="mirror-rev" ${s.flowMode === 'mirror-rev' ? 'selected' : ''}>Mirror Flip</option>
            </select>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2 items-center">
          <div>
            <label class="block text-[10px] font-mono text-slate-400 mb-0.5">Color Order</label>
            <select data-seg-order="${idx}" class="seg-order w-full bg-black/50 border border-white/10 rounded px-1.5 py-1 font-mono text-[10px] text-slate-200 cursor-pointer">
              <option value="inherit" ${s.colorOrder === 'inherit' ? 'selected' : ''}>Inherit Global</option>
              <option value="RGB" ${s.colorOrder === 'RGB' ? 'selected' : ''}>RGB</option>
              <option value="GRB" ${s.colorOrder === 'GRB' ? 'selected' : ''}>GRB</option>
              <option value="BGR" ${s.colorOrder === 'BGR' ? 'selected' : ''}>BGR</option>
              <option value="BRG" ${s.colorOrder === 'BRG' ? 'selected' : ''}>BRG</option>
              <option value="RBG" ${s.colorOrder === 'RBG' ? 'selected' : ''}>RBG</option>
              <option value="GBR" ${s.colorOrder === 'GBR' ? 'selected' : ''}>GBR</option>
            </select>
          </div>
          <label class="flex items-center space-x-1.5 text-[11px] text-slate-300 pt-3 cursor-pointer">
            <input type="checkbox" data-seg-rev="${idx}" ${s.reverse ? 'checked' : ''} class="seg-rev accent-fuchsia-400" />
            <span>Reverse ⇄</span>
          </label>
        </div>

        <div class="flex items-center justify-between gap-2 pt-1 border-t border-white/5">
          <div class="flex items-center space-x-1.5">
            <input type="color" data-seg-color="${idx}" value="${s.zoneColor}" class="seg-color w-8 h-7 rounded cursor-pointer bg-transparent border-0" title="Static Zone Color" />
            <span class="font-mono text-[10px] uppercase text-slate-400">${s.zoneColor}</span>
          </div>
          <div class="flex items-center space-x-1.5 flex-1 justify-end">
            <span class="text-[10px] font-mono text-slate-400">${Math.round(s.brightness * 100)}%</span>
            <input type="range" min="10" max="100" value="${Math.round(s.brightness * 100)}" data-seg-bright="${idx}" class="seg-bright w-16 accent-cyan-400 cursor-pointer" />
          </div>
        </div>
      </div>
    `;
    })
    .join('');

  zonesEditorGrid.querySelectorAll('.seg-name').forEach((el) => {
    el.addEventListener('change', (e) => {
      const inp = e.currentTarget as HTMLInputElement;
      const idx = parseInt(inp.getAttribute('data-seg-name')!, 10);
      settings.chainSegments[idx].name = inp.value.trim() || `Strip ${idx + 1}`;
      virtualStrip.setLayout(settings.previewLayout, settings.fourSidedMonitor, settings.chainSegments.length, settings.chainSegments);
      saveSettings();
    });
  });

  zonesEditorGrid.querySelectorAll('.seg-len').forEach((el) => {
    el.addEventListener('change', (e) => {
      const inp = e.currentTarget as HTMLInputElement;
      const idx = parseInt(inp.getAttribute('data-seg-len')!, 10);
      settings.chainSegments[idx].ledCount = Math.max(1, Math.min(1000, parseInt(inp.value, 10) || 24));
      syncLedCountFromChain(true);
      renderZonesEditor();
    });
  });

  zonesEditorGrid.querySelectorAll('.seg-flow').forEach((el) => {
    el.addEventListener('change', (e) => {
      const sel = e.currentTarget as HTMLSelectElement;
      const idx = parseInt(sel.getAttribute('data-seg-flow')!, 10);
      settings.chainSegments[idx].flowMode = sel.value as SegmentFlowMode;
      virtualStrip.setLayout(settings.previewLayout, settings.fourSidedMonitor, settings.chainSegments.length, settings.chainSegments);
      saveSettings();
    });
  });

  zonesEditorGrid.querySelectorAll('.seg-order').forEach((el) => {
    el.addEventListener('change', (e) => {
      const sel = e.currentTarget as HTMLSelectElement;
      const idx = parseInt(sel.getAttribute('data-seg-order')!, 10);
      settings.chainSegments[idx].colorOrder = sel.value as 'inherit' | ColorOrder;
      saveSettings();
    });
  });

  zonesEditorGrid.querySelectorAll('.seg-rev').forEach((el) => {
    el.addEventListener('change', (e) => {
      const inp = e.currentTarget as HTMLInputElement;
      const idx = parseInt(inp.getAttribute('data-seg-rev')!, 10);
      settings.chainSegments[idx].reverse = inp.checked;
      virtualStrip.setLayout(settings.previewLayout, settings.fourSidedMonitor, settings.chainSegments.length, settings.chainSegments);
      saveSettings();
    });
  });

  zonesEditorGrid.querySelectorAll('.seg-on').forEach((el) => {
    el.addEventListener('change', (e) => {
      const inp = e.currentTarget as HTMLInputElement;
      const idx = parseInt(inp.getAttribute('data-seg-on')!, 10);
      settings.chainSegments[idx].enabled = inp.checked;
      virtualStrip.setLayout(settings.previewLayout, settings.fourSidedMonitor, settings.chainSegments.length, settings.chainSegments);
      renderZonesEditor();
      saveSettings();
    });
  });

  zonesEditorGrid.querySelectorAll('.seg-color').forEach((el) => {
    el.addEventListener('input', (e) => {
      const inp = e.currentTarget as HTMLInputElement;
      const idx = parseInt(inp.getAttribute('data-seg-color')!, 10);
      settings.chainSegments[idx].zoneColor = inp.value;
      settings.chainSegments[idx].enabled = true;
      saveSettings();
    });
  });

  zonesEditorGrid.querySelectorAll('.seg-bright').forEach((el) => {
    el.addEventListener('input', (e) => {
      const inp = e.currentTarget as HTMLInputElement;
      const idx = parseInt(inp.getAttribute('data-seg-bright')!, 10);
      settings.chainSegments[idx].brightness = parseInt(inp.value, 10) / 100;
      saveSettings();
    });
  });

  zonesEditorGrid.querySelectorAll('.seg-move').forEach((el) => {
    el.addEventListener('click', (e) => {
      const [iStr, dStr] = (e.currentTarget as HTMLElement).getAttribute('data-seg-move')!.split(':');
      const idx = parseInt(iStr, 10);
      const dir = parseInt(dStr, 10);
      const target = idx + dir;
      if (target < 0 || target >= settings.chainSegments.length) return;
      const arr = settings.chainSegments;
      [arr[idx], arr[target]] = [arr[target], arr[idx]];
      virtualStrip.setLayout(settings.previewLayout, settings.fourSidedMonitor, arr.length, arr);
      renderZonesEditor();
      saveSettings();
    });
  });

  zonesEditorGrid.querySelectorAll('.seg-del').forEach((el) => {
    el.addEventListener('click', (e) => {
      const idx = parseInt((e.currentTarget as HTMLElement).getAttribute('data-seg-del')!, 10);
      if (settings.chainSegments.length > 1) {
        settings.chainSegments.splice(idx, 1);
        syncLedCountFromChain(true);
        renderZonesEditor();
      }
    });
  });
}

function renderProfilesList(): void {
  if (userProfiles.length === 0) {
    profilesList.innerHTML = `<span class="text-slate-500">No saved profiles yet — name your current lighting setup above and click Save Profile.</span>`;
    return;
  }

  profilesList.innerHTML = userProfiles
    .map(
      (p) => `
      <div class="flex items-center bg-white/5 border border-white/10 rounded-lg overflow-hidden">
        <button data-load-profile="${p.id}" class="load-profile-btn px-3 py-1.5 text-slate-200 hover:bg-cyan-500/20 hover:text-cyan-300 font-medium cursor-pointer transition-colors">
          ${p.name}
        </button>
        <button data-del-profile="${p.id}" class="del-profile-btn px-2 py-1.5 text-slate-500 hover:text-red-400 hover:bg-red-500/10 cursor-pointer" title="Delete profile">✕</button>
      </div>
    `
    )
    .join('');

  profilesList.querySelectorAll('.load-profile-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).getAttribute('data-load-profile')!;
      const found = userProfiles.find((p) => p.id === id);
      if (!found) return;
      Object.assign(settings, found.settings);
      saveSettings();
      syncAllControlsFromSettings();
    });
  });

  profilesList.querySelectorAll('.del-profile-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).getAttribute('data-del-profile')!;
      userProfiles = userProfiles.filter((p) => p.id !== id);
      saveProfiles(userProfiles);
      renderProfilesList();
    });
  });
}

function updateHwTestButton(): void {
  if (isHwTestActive) {
    hwTestBtn.textContent = '⏹ Stop Test';
    hwTestBtn.className =
      'px-2.5 py-1 bg-red-500/25 hover:bg-red-500/35 text-red-300 rounded border border-red-500/50 cursor-pointer transition-colors';
  } else {
    hwTestBtn.textContent = '🧪 Strip Test';
    hwTestBtn.className =
      'px-2.5 py-1 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 rounded border border-amber-500/40 cursor-pointer transition-colors';
  }
}

function setMode(mode: AppMode, persist = true): void {
  const from=settings.activeMode;
  if(mode!=='audio'&&mode!=='stage'&&music.active)music.stop();
  if(mode==='audio'&&!music.active&&!audioDriver.getRunning()&&!document.querySelector('#legacy-controls[open]'))music.preview();
  settings.activeMode = mode;
  document.body.dataset.mode=mode;
  if(from!==mode) {
    prevGradedFrame=null;
    if(mode==='scene'||mode==='playlist'){simulatedTime=0;engine.restart()}
    if(route[location.hash]) history.replaceState(null,'',location.pathname+location.search);
  }
  document.querySelectorAll('.mode-tab').forEach(tab=>tab.setAttribute('aria-pressed',String(tab.getAttribute('data-mode')===mode)));
  document.querySelectorAll('.mode-panel').forEach((panel) => panel.classList.add('hidden'));
  const panelMap: Record<AppMode, string> = {
    playlist: 'panelPlaylist',
    scene: 'panelScene',
    solid: 'panelSolid',
    zones: 'panelZones',
    stage: 'panelStage',
    painter: 'panelPainter',
    telemetry: 'panelTelemetry',
    focus: 'panelFocus',
    screen: 'panelScreen',
    audio: 'panelAudio',
  };
  document.getElementById(panelMap[mode])?.classList.remove('hidden');
  virtualStrip.setPaintMode(mode === 'painter');
  if (mode === 'painter') {
    ensurePainterPixelsLength();
  }
  void designer.show(mode==='stage'&&!plan.open);
  if(mode==='stage'){
    if(music.active&&plan.open)plan.open=false;
    if(music.active){music.setStage(true);designer.setSource('music')}
    else refreshDesignerSource();
    window.requestAnimationFrame(() => stageCanvas.resize());
  }
  if(mode==='scene')renderSceneCards();

  if (persist) {
    saveSettings();
    pushTwoWayState();
  }
}

// --- v4.0 Pro/Simple Mode, Stage Designer & AI Director Helpers ---

function applyUiMode(persist = true): void {
  const isSimple = settings.uiMode === 'simple';
  uiModeToggleBtn.textContent = isSimple ? 'Simple mode' : 'Pro mode';
  uiModeToggleBtn.className = isSimple
    ? 'px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 transition-all cursor-pointer active:scale-95'
    : 'px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-200 border border-indigo-400/40 transition-all cursor-pointer active:scale-95';

  document.querySelectorAll('.pro-only').forEach((el) => {
    if (isSimple) el.classList.add('hidden');
    else el.classList.remove('hidden');
  });

  if (isSimple && !['playlist', 'scene', 'solid', 'stage', 'audio'].includes(settings.activeMode)) {
    setMode('playlist', false);
  }
  if (persist) saveSettings();
}

function renderStageInspector(): void {
  const fix = settings.stageLayout.fixtures.find((f) => f.id === selectedStageFixtureId);
  stageCanvas.setSelectedId(fix ? fix.id : null);
  if (!fix) {
    const totalLeds = settings.stageLayout.fixtures.reduce((s, f) => s + (f.enabled ? f.ledCount : 0), 0);
    stageInspectorContent.innerHTML = `<div class="space-y-2"><p class="text-slate-400">Click or drag any fixture on the 2D stage to inspect or reposition it.</p><div class="font-mono text-cyan-300">${settings.stageLayout.fixtures.length} fixtures &bull; ${totalLeds} active LEDs</div></div>`;
    return;
  }

  const groups: Array<[StageGroupRole, string]> = [
    ['truss', 'truss (Roof Peaks / Truss)'],
    ['center', 'center (Main Eaves / Center)'],
    ['wings', 'wings (Windows / Wings)'],
    ['rim', 'rim (Porch Columns / Rim)'],
    ['floor', 'floor (Pathway / Floor)'],
    ['ambient', 'ambient (Yard Trees / Ambient)'],
  ];
  const targets: Array<[StageOutputTarget, string]> = [
    ['primary', 'Primary Strip (WebHID / USB)'],
    ['wled', 'WLED Wi-Fi UDP'],
    ['ddp', 'DDP 60 FPS'],
    ['artnet', 'Art-Net DMX Stage'],
    ['sacn', 'sACN / E1.31 Stage'],
    ['govee', 'Govee LAN Smart Light'],
    ['lifx', 'LIFX LAN Smart Light'],
    ['ha', 'Home Assistant (Matter/Hue/Zigbee)'],
  ];

  stageInspectorContent.innerHTML = `
    <div class="space-y-2.5 font-mono">
      <div class="flex items-center justify-between gap-2">
        <input id="fixNameInp" type="text" value="${escapeText(fix.name)}" class="flex-1 bg-black/50 border border-white/15 rounded px-2 py-1 text-white text-xs" />
        <label class="flex items-center space-x-1 text-slate-300 cursor-pointer"><input id="fixOnCb" type="checkbox" ${fix.enabled ? 'checked' : ''} class="accent-cyan-400" /><span>ON</span></label>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="block text-[10px] text-slate-400 mb-0.5">Zone / Group Role</label>
          <select id="fixGroupSel" class="w-full bg-black/60 border border-white/15 rounded px-1.5 py-1 text-cyan-300">
            ${groups.map(([g, lbl]) => `<option value="${g}" ${fix.group === g ? 'selected' : ''}>${lbl}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="block text-[10px] text-slate-400 mb-0.5">LED Count</label>
          <input id="fixLedsInp" type="number" min="1" max="300" value="${fix.ledCount}" class="w-full bg-black/60 border border-white/15 rounded px-2 py-1 text-white" />
        </div>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="block text-[10px] text-slate-400 mb-0.5">Rotation (${fix.rotation}°)</label>
          <input id="fixRotInp" type="range" min="-180" max="180" step="5" value="${fix.rotation}" class="w-full accent-cyan-400" />
        </div>
        <div>
          <label class="block text-[10px] text-slate-400 mb-0.5">Size (${Math.round(fix.width * 100)}%)</label>
          <input id="fixSizeInp" type="range" min="6" max="90" step="2" value="${Math.round(fix.width * 100)}" class="w-full accent-fuchsia-400" />
        </div>
      </div>
      <div>
        <label class="block text-[10px] text-slate-400 mb-0.5">Output Controller / Protocol</label>
        <select id="fixTargetSel" class="w-full bg-black/60 border border-white/15 rounded px-1.5 py-1 text-emerald-300">
          ${targets.map(([v, lbl]) => `<option value="${v}" ${fix.outputTarget === v ? 'selected' : ''}>${lbl}</option>`).join('')}
        </select>
      </div>
      <div class="flex items-center justify-between pt-2 border-t border-white/10 text-[10px] text-slate-400">
        <span>Pos (${Math.round(fix.x * 100)}%, ${Math.round(fix.y * 100)}%) &bull; ${fix.kind}</span>
        ${
          settings.stageLayout.fixtures.length > 1
            ? `<button id="fixDelBtn" class="px-2 py-0.5 rounded bg-red-500/20 hover:bg-red-500/35 text-red-300 cursor-pointer">Delete</button>`
            : ''
        }
      </div>
    </div>
  `;

  document.getElementById('fixNameInp')?.addEventListener('change', (e) => {
    fix.name = (e.currentTarget as HTMLInputElement).value.trim() || fix.name;
    saveSettings();
  });
  document.getElementById('fixOnCb')?.addEventListener('change', (e) => {
    fix.enabled = (e.currentTarget as HTMLInputElement).checked;
    saveSettings();
  });
  document.getElementById('fixGroupSel')?.addEventListener('change', (e) => {
    fix.group = (e.currentTarget as HTMLSelectElement).value as StageGroupRole;
    saveSettings();
  });
  document.getElementById('fixLedsInp')?.addEventListener('change', (e) => {
    fix.ledCount = Math.max(1, Math.min(300, parseInt((e.currentTarget as HTMLInputElement).value, 10) || 24));
    saveSettings();
  });
  document.getElementById('fixRotInp')?.addEventListener('input', (e) => {
    fix.rotation = parseInt((e.currentTarget as HTMLInputElement).value, 10) || 0;
    renderStageInspector();
    saveSettings();
  });
  document.getElementById('fixSizeInp')?.addEventListener('input', (e) => {
    const val = (parseInt((e.currentTarget as HTMLInputElement).value, 10) || 30) / 100;
    fix.width = val;
    if (fix.kind === 'ring') fix.height = val;
    renderStageInspector();
    saveSettings();
  });
  document.getElementById('fixTargetSel')?.addEventListener('change', (e) => {
    fix.outputTarget = (e.currentTarget as HTMLSelectElement).value as StageOutputTarget;
    saveSettings();
  });
  document.getElementById('fixDelBtn')?.addEventListener('click', () => {
    settings.stageLayout.fixtures = settings.stageLayout.fixtures.filter((f) => f.id !== fix.id);
    selectedStageFixtureId = settings.stageLayout.fixtures[0]?.id || null;
    renderStageInspector();
    saveSettings();
  });
}

function syncStageSourceUI(): void {
  const isHol = settings.stageLayout.stageSource === 'holiday';
  if(!plan.open && settings.activeMode==='stage'){
    if(isHol&&music.active)music.stop();
    refreshDesignerSource();
  }
  stageSourceHolidayBtn.className = isHol
    ? 'px-2.5 py-1 rounded-md bg-fuchsia-500 text-black font-bold cursor-pointer'
    : 'px-2.5 py-1 rounded-md text-slate-300 hover:text-white cursor-pointer';
  stageSourceAutoBtn.className = !isHol
    ? 'px-2.5 py-1 rounded-md bg-cyan-500 text-black font-bold cursor-pointer'
    : 'px-2.5 py-1 rounded-md text-slate-300 hover:text-white cursor-pointer';
}

function syncHolidayControlsUI(): void {
  holidayMotionSelect.value = activeHolidayDesign.motion;
  holidaySpeedInput.value = String(activeHolidayDesign.speed);
  holidaySpeedVal.textContent = `${activeHolidayDesign.speed.toFixed(2).replace(/\.00$/, '.0')}x`;
  holidayTwinkleInput.value = String(Math.round(activeHolidayDesign.twinkle * 100));
  holidayTwinkleVal.textContent = `${Math.round(activeHolidayDesign.twinkle * 100)}%`;
  holidayActiveSwatches.innerHTML =
    activeHolidayDesign.palette
      .map(
        (hex) =>
          `<span class="w-3.5 h-3.5 rounded-full border border-white/30" style="background:${hex}" title="${hex}"></span>`
      )
      .join('') + `<span class="ml-1 text-fuchsia-200">${activeHolidayDesign.holidayTag}</span>`;
}

function selectHolidayDesign(design: HolidayLightingDesign, statusMsg?: string): void {
  activeHolidayDesign = JSON.parse(JSON.stringify(design));
  settings.stageLayout.activeHolidayId = design.id;
  settings.stageLayout.stageSource = 'holiday';
  syncStageSourceUI();
  syncHolidayControlsUI();
  holidayDesignStatus.textContent = statusMsg || `${design.name} — ${design.description}`;
  renderHolidayGallery();
  saveSettings();
}

function renderHolidayGallery(): void {
  const all = [...savedHolidayDesigns, ...HOLIDAY_DESIGNS];
  const filtered =
    activeHolidayCategory === 'all' ? all : all.filter((d) => d.category === activeHolidayCategory);

  if (filtered.length === 0) {
    holidayGalleryGrid.innerHTML = `<div class="col-span-full p-4 rounded-xl bg-black/35 border border-white/10 text-xs text-slate-400">No saved AI designs yet — type a prompt above, click ✨ Pre-Visualize, then click 💾 Save!</div>`;
    return;
  }

  holidayGalleryGrid.innerHTML = filtered
    .map((d) => {
      const isSelected = d.id === activeHolidayDesign.id && settings.stageLayout.stageSource === 'holiday';
      const isSaved = savedHolidayDesigns.some((s) => s.id === d.id);
      const gradStops = d.palette.length >= 2 ? d.palette.join(', ') : `${d.palette[0] || '#ffb85c'}, #ffffff`;
      return `
        <div class="relative group">
          <button data-hol-id="${d.id}" class="hol-card w-full h-full p-3 rounded-xl border text-left transition-all cursor-pointer space-y-1.5 ${
            isSelected
              ? 'bg-fuchsia-950/45 border-fuchsia-400/80 shadow-lg shadow-fuchsia-500/15'
              : 'bg-black/40 border-white/10 hover:border-white/25'
          }">
            <div class="h-1.5 w-full rounded-full" style="background:linear-gradient(90deg, ${gradStops})"></div>
            <div class="flex items-center justify-between gap-1">
              <span class="font-bold text-xs text-white truncate">${d.name}</span>
              <span class="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-slate-300 shrink-0">${d.holidayTag}</span>
            </div>
            <p class="text-[11px] text-slate-400 leading-snug line-clamp-2">${d.description}</p>
          </button>
          ${
            isSaved
              ? `<button data-hol-del="${d.id}" class="hol-del-btn absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/75 hover:bg-red-500/70 text-[10px] text-slate-300 cursor-pointer" title="Delete saved design">✕</button>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  holidayGalleryGrid.querySelectorAll('.hol-card').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).getAttribute('data-hol-id')!;
      const found = [...savedHolidayDesigns, ...HOLIDAY_DESIGNS].find((x) => x.id === id);
      if (found) selectHolidayDesign(found);
    });
  });

  holidayGalleryGrid.querySelectorAll('.hol-del-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = (e.currentTarget as HTMLElement).getAttribute('data-hol-del')!;
      savedHolidayDesigns = savedHolidayDesigns.filter((x) => x.id !== id);
      saveHolidayDesignList(savedHolidayDesigns);
      renderHolidayGallery();
    });
  });
}

function syncAiProviderFields(): void {
  const ai = settings.aiDirector;
  const info = AI_PROVIDER_CATALOG.find((x) => x.id === ai.provider) || AI_PROVIDER_CATALOG[0];

  aiProviderFreeNote.textContent = info.freeTierSummary;
  if (info.setupUrl) {
    aiSetupLink.href = info.setupUrl;
    aiSetupLink.classList.remove('hidden');
  } else {
    aiSetupLink.classList.add('hidden');
  }

  aiModelSuggestions.innerHTML = info.modelOptions.map((m) => `<option value="${m}"></option>`).join('');
  aiAutoFollowSpotifyToggle.checked = settings.aiDirector.autoDetectSpotify;
  aiCompactnessSelect.value = ai.compactness || 'balanced';
  aiStyleDirectiveInput.value = ai.styleDirective || '';
  aiCustomPromptBox.value = ai.customPromptTemplate || '';

  if (ai.provider === 'offline') {
    aiProviderConfigRow.classList.add('hidden');
    return;
  }
  aiProviderConfigRow.classList.remove('hidden');

  const showCopyPair = ai.provider === 'cloudflare' && Boolean(ai.cloudflareUrl.trim());
  aiCopyPairLinkBtn.classList.toggle('hidden', !showCopyPair);

  if (ai.provider === 'cloudflare') {
    aiEndpointInput.classList.remove('hidden');
    aiKeyOrModelInput.classList.add('hidden');
    aiModelInput.classList.remove('hidden');
    aiEndpointInput.value = ai.cloudflareUrl;
    aiEndpointInput.placeholder = 'Private Cloudflare Worker URL (https://...workers.dev)';
    aiModelInput.value = ai.cloudflareModel || info.defaultModel;
    aiModelInput.placeholder = '@cf/meta/llama-3.1-8b-instruct-fast';
  } else if (ai.provider === 'ollama') {
    aiEndpointInput.classList.remove('hidden');
    aiKeyOrModelInput.classList.add('hidden');
    aiModelInput.classList.remove('hidden');
    aiEndpointInput.value = ai.ollamaUrl || 'http://localhost:11434';
    aiEndpointInput.placeholder = 'http://localhost:11434';
    aiModelInput.value = ai.ollamaModel || info.defaultModel;
    aiModelInput.placeholder = 'llama3.2';
  } else if (ai.provider === 'openai_compat') {
    aiEndpointInput.classList.remove('hidden');
    aiKeyOrModelInput.classList.remove('hidden');
    aiModelInput.classList.remove('hidden');
    aiEndpointInput.value = ai.customBaseUrl || 'https://openrouter.ai/api/v1';
    aiEndpointInput.placeholder = 'OpenAI-Compatible Base URL (https://openrouter.ai/api/v1)';
    aiKeyOrModelInput.value = ai.apiKey;
    aiKeyOrModelInput.placeholder = 'API Key (OpenRouter / Mistral / DeepSeek / LM Studio)';
    aiModelInput.value = ai.customModel || info.defaultModel;
    aiModelInput.placeholder = info.defaultModel;
  } else {
    // gemini or groq
    aiEndpointInput.classList.add('hidden');
    aiKeyOrModelInput.classList.remove('hidden');
    aiModelInput.classList.remove('hidden');
    aiKeyOrModelInput.value = ai.apiKey;
    aiKeyOrModelInput.placeholder =
      ai.provider === 'gemini' ? 'Paste free Google AI Studio API Key...' : 'Paste free Groq API Key...';
    aiModelInput.value = ai.customModel || info.defaultModel;
    aiModelInput.placeholder = info.defaultModel;
  }
}

function applyAiCueIndex(sheet: AiShowCueSheet, idx: number): void {
  const cue = sheet.cues[idx];
  if (!cue) return;
  aiLastAppliedCueIdx = idx;
  aiPendingCueIdx = null;
  const trans: CueTransitionStyle =
    cue.transition || (cue.section === 'drop' ? 'blackout_slam' : cue.section === 'build' ? 'center_wipe' : 'smooth_fade');
  modularConcertEngine.triggerCrossfade(prevGradedFrame, trans);
  settings.concertRig = {
    ...settings.concertRig,
    genre: sheet.genre,
    palette: cue.palette || sheet.palette,
    customPalette: cue.customPalette || sheet.customPalette,
    wash: cue.wash,
    phaser: cue.phaser,
    accent: cue.accent,
    texture: cue.texture || 'none',
    symmetry: cue.symmetry,
    transition: trans,
    sparkleDensity: cue.sparkleDensity ?? 0.5,
    strobeIntensity: cue.strobeIntensity ?? 0.55,
    contrast: cue.contrast ?? 0.3,
    motionSpeed: cue.motionSpeed ?? 1.0,
    trailDecay: cue.trailDecay ?? 0.25,
  };
  aiActiveStageGroups = cue.groups || null;
  settings.audioStyle = 'redrocks';
  audioStyleSelect.value = 'redrocks';
  syncConcertRigUI();
  renderAiCueTimeline();
}

function renderAiCueTimeline(): void {
  if (!activeAiCueSheet) {
    aiCueTimeline.innerHTML = '';
    return;
  }
  const sheet = activeAiCueSheet;
  aiCueTimeline.innerHTML = sheet.cues
    .map((c, idx) => {
      const mm = Math.floor(c.atSec / 60);
      const ss = String(c.atSec % 60).padStart(2, '0');
      const isActive = idx === aiLastAppliedCueIdx;
      return `
        <button data-ai-cue="${idx}" class="ai-cue-pill px-2.5 py-1 rounded-lg border text-left cursor-pointer transition-all ${
          isActive
            ? 'bg-fuchsia-500 text-black border-fuchsia-300 font-bold shadow-md shadow-fuchsia-500/20'
            : 'bg-black/45 border-white/10 text-slate-300 hover:border-fuchsia-400/50'
        }">
          <div>${mm}:${ss} ${c.label}</div>
          <div class="text-[9px] opacity-75">${c.phaser} &bull; ${c.groups ? c.groups.join(',') : 'ALL'}</div>
        </button>
      `;
    })
    .join('');

  aiCueTimeline.querySelectorAll('.ai-cue-pill').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt((e.currentTarget as HTMLElement).getAttribute('data-ai-cue')!, 10);
      if (activeAiCueSheet) applyAiCueIndex(activeAiCueSheet, idx);
    });
  });
}

// --- v3.0 Feature Helpers ---

function ensurePainterPixelsLength(): void {
  const n = settings.ledCount;
  if (settings.painterPixels.length === 0) {
    // Initialize with a pleasant soft starter canvas so the strip isn't pitch black on first open
    settings.painterPixels = Array.from({ length: n }, (_, i) =>
      rgbToHexStr(hsvToRgb((i / Math.max(1, n)) * 0.75, 0.85, 0.35))
    );
  } else if (settings.painterPixels.length < n) {
    while (settings.painterPixels.length < n) settings.painterPixels.push('#000000');
  } else if (settings.painterPixels.length > n) {
    settings.painterPixels = settings.painterPixels.slice(0, n);
  }
}

function updatePainterToolUI(): void {
  const activeCls = 'px-3 py-1.5 rounded-lg bg-cyan-500 text-black font-semibold cursor-pointer';
  const idleCls = 'px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer';
  painterToolBrush.className = painterTool === 'brush' ? activeCls : idleCls;
  painterToolEraser.className = painterTool === 'eraser' ? activeCls : idleCls;
  painterToolPicker.className = painterTool === 'picker' ? activeCls : idleCls;
}

function renderCustomPatternsList(): void {
  if (customPatterns.length === 0) {
    painterSavedPatterns.innerHTML = `<span class="text-slate-500">No saved pixel patterns yet — paint on the strip above and click Save Pattern.</span>`;
    return;
  }
  painterSavedPatterns.innerHTML = customPatterns
    .map(
      (p) => `
      <div class="flex items-center bg-white/5 border border-white/10 rounded-lg overflow-hidden">
        <button data-load-pat="${p.id}" class="load-pat-btn px-3 py-1 text-slate-200 hover:bg-cyan-500/20 hover:text-cyan-300 font-medium cursor-pointer">${p.name}</button>
        <button data-del-pat="${p.id}" class="del-pat-btn px-2 py-1 text-slate-500 hover:text-red-400 cursor-pointer">✕</button>
      </div>
    `
    )
    .join('');

  painterSavedPatterns.querySelectorAll('.load-pat-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).getAttribute('data-load-pat')!;
      const pat = customPatterns.find((x) => x.id === id);
      if (!pat) return;
      settings.painterPixels = [...pat.pixels];
      settings.painterMotion = pat.motion;
      settings.painterSpeed = pat.speed;
      ensurePainterPixelsLength();
      painterMotionSelect.value = pat.motion;
      painterSpeedInput.value = String(pat.speed);
      painterSpeedVal.textContent = `${pat.speed.toFixed(1)}x`;
      setMode('painter');
      saveSettings();
    });
  });

  painterSavedPatterns.querySelectorAll('.del-pat-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).getAttribute('data-del-pat')!;
      customPatterns = customPatterns.filter((x) => x.id !== id);
      saveCustomPatterns(customPatterns);
      renderCustomPatternsList();
    });
  });
}

function updatePomodoroUI(): void {
  const sec = Math.max(0, Math.ceil(pomoRemainingSec));
  const mm = Math.floor(sec / 60).toString().padStart(2, '0');
  const ss = (sec % 60).toString().padStart(2, '0');
  pomoTimerDisplay.textContent = `${mm}:${ss}`;
  pomoPhaseBadge.textContent = pomoPhase === 'work' ? 'FOCUS' : 'BREAK';
  pomoPhaseBadge.className =
    pomoPhase === 'work'
      ? 'px-2.5 py-1 rounded-full text-xs font-mono bg-cyan-950/70 text-cyan-300 border border-cyan-700/50'
      : 'px-2.5 py-1 rounded-full text-xs font-mono bg-emerald-950/70 text-emerald-300 border border-emerald-700/50';
  pomoStartPauseBtn.textContent = pomoRunning ? '⏸ Pause' : '▶ Start';
}

function triggerLocalAlert(color: string, durationMs = 2500, style: AlertOverlay['style'] = 'pulse'): void {
  activeAlert = {
    color,
    durationMs,
    style,
    startedAtMs: performance.now(),
  };
}

function renderScheduleRules(): void {
  const actionLabels: Record<ScheduleAction, string> = {
    sunrise: '🌅 Sunrise Ramp',
    circadian: '☀️ Circadian Day',
    soothing: '🌿 Soothing Playlist',
    theatrical: '🎭 Theatrical Playlist',
    playlist: '✨ Full Playlist',
    power_off: '⏻ Lights Off',
  };

  scheduleRulesList.innerHTML = settings.scheduleRules
    .map(
      (r, idx) => `
      <div class="p-3 rounded-xl bg-black/40 border ${r.enabled ? 'border-white/15' : 'border-white/5 opacity-55'} flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <input type="checkbox" data-sch-on="${idx}" ${r.enabled ? 'checked' : ''} class="sch-on accent-amber-400" />
          <input type="time" data-sch-time="${idx}" value="${r.time}" class="sch-time bg-black/60 border border-white/15 rounded px-2 py-1 font-mono text-amber-300" />
          <select data-sch-act="${idx}" class="sch-act bg-black/60 border border-white/15 rounded px-2 py-1 font-mono text-white cursor-pointer">
            ${(Object.keys(actionLabels) as ScheduleAction[])
              .map((a) => `<option value="${a}" ${r.action === a ? 'selected' : ''}>${actionLabels[a]}</option>`)
              .join('')}
          </select>
        </div>
        <div class="flex items-center gap-2 font-mono text-[11px]">
          <span class="text-slate-400">${Math.round((r.brightness ?? 0.8) * 100)}%</span>
          <input type="range" min="10" max="100" step="5" value="${Math.round((r.brightness ?? 0.8) * 100)}" data-sch-br="${idx}" class="sch-br w-14 accent-cyan-400 cursor-pointer" />
          <label class="flex items-center space-x-1 text-amber-200 cursor-pointer" title="Enable Dim-to-Warm">
            <input type="checkbox" data-sch-dtw="${idx}" ${r.dimToWarm ? 'checked' : ''} class="sch-dtw accent-amber-400" />
            <span>🕯️</span>
          </label>
          <button data-sch-del="${idx}" class="sch-del px-1.5 py-0.5 rounded bg-red-500/15 hover:bg-red-500/30 text-red-300 cursor-pointer">✕</button>
        </div>
      </div>
    `
    )
    .join('');

  scheduleRulesList.querySelectorAll('.sch-on').forEach((el) => {
    el.addEventListener('change', (e) => {
      const inp = e.currentTarget as HTMLInputElement;
      settings.scheduleRules[parseInt(inp.getAttribute('data-sch-on')!, 10)].enabled = inp.checked;
      renderScheduleRules();
      saveSettings();
    });
  });
  scheduleRulesList.querySelectorAll('.sch-time').forEach((el) => {
    el.addEventListener('change', (e) => {
      const inp = e.currentTarget as HTMLInputElement;
      settings.scheduleRules[parseInt(inp.getAttribute('data-sch-time')!, 10)].time = inp.value || '08:00';
      saveSettings();
    });
  });
  scheduleRulesList.querySelectorAll('.sch-act').forEach((el) => {
    el.addEventListener('change', (e) => {
      const sel = e.currentTarget as HTMLSelectElement;
      settings.scheduleRules[parseInt(sel.getAttribute('data-sch-act')!, 10)].action = sel.value as ScheduleAction;
      saveSettings();
    });
  });
  scheduleRulesList.querySelectorAll('.sch-br').forEach((el) => {
    el.addEventListener('input', (e) => {
      const inp = e.currentTarget as HTMLInputElement;
      settings.scheduleRules[parseInt(inp.getAttribute('data-sch-br')!, 10)].brightness = parseInt(inp.value, 10) / 100;
      renderScheduleRules();
      saveSettings();
    });
  });
  scheduleRulesList.querySelectorAll('.sch-dtw').forEach((el) => {
    el.addEventListener('change', (e) => {
      const inp = e.currentTarget as HTMLInputElement;
      settings.scheduleRules[parseInt(inp.getAttribute('data-sch-dtw')!, 10)].dimToWarm = inp.checked;
      saveSettings();
    });
  });
  scheduleRulesList.querySelectorAll('.sch-del').forEach((el) => {
    el.addEventListener('click', (e) => {
      const idx = parseInt((e.currentTarget as HTMLElement).getAttribute('data-sch-del')!, 10);
      settings.scheduleRules.splice(idx, 1);
      renderScheduleRules();
      saveSettings();
    });
  });
}

function executeScheduleRule(rule: ScheduleRule): void {
  if (rule.action === 'power_off') {
    sunriseStartMs = null;
    settings.isPowerOn = false;
    updatePowerUI();
    saveSettings();
    return;
  }

  settings.isPowerOn = true;
  if (typeof rule.brightness === 'number') {
    settings.brightness = rule.brightness;
    brightnessInput.value = String(Math.round(settings.brightness * 100));
    brightnessValue.textContent = `${Math.round(settings.brightness * 100)}%`;
  }
  if (typeof rule.dimToWarm === 'boolean') {
    settings.dimToWarm = rule.dimToWarm;
    dimToWarmToggle.checked = settings.dimToWarm;
  }
  updatePowerUI();

  if (rule.action === 'sunrise') {
    sunriseDurationMs = 15 * 60 * 1000; // 15-minute circadian sunrise ramp
    sunriseStartMs = performance.now();
  } else {
    sunriseStartMs = null;
    if (rule.action === 'soothing') {
      settings.enabledScenes = SCENE_METADATA.filter((s) => s.category === 'soothing').map((s) => s.id);
      rebuildPlaylistOrder();
      renderPlaylistChecklist();
      setMode('playlist');
    } else if (rule.action === 'theatrical') {
      settings.enabledScenes = SCENE_METADATA.filter((s) => s.category === 'theatrical').map((s) => s.id);
      rebuildPlaylistOrder();
      renderPlaylistChecklist();
      setMode('playlist');
    } else if (rule.action === 'playlist') {
      settings.enabledScenes = SCENE_METADATA.map((s) => s.id);
      rebuildPlaylistOrder();
      renderPlaylistChecklist();
      setMode('playlist');
    } else if (rule.action === 'circadian') {
      settings.selectedSceneId = 'circadian_sky';
      setMode('scene');
      renderSceneCards();
    }
  }
  saveSettings();
}

function syncConcertRigUI(): void {
  const rig = settings.concertRig;
  rigAutoEvolveToggle.checked = rig.autoEvolve;
  rigSectionDirectorToggle.checked = rig.useSectionDirector;
  rigNegativeSpaceToggle.checked = rig.negativeSpaceScaling;
  rigPitchSynesthesiaToggle.checked = rig.pitchSynesthesia;
  rigPaletteSelect.value = rig.palette;
  rigWashSelect.value = rig.wash;
  rigPhaserSelect.value = rig.phaser;
  rigAccentSelect.value = rig.accent;
  rigTextureSelect.value = rig.texture || 'none';
  rigSymmetrySelect.value = rig.symmetry;
  rigTransitionSelect.value = rig.transition || 'smooth_fade';

  const pal = CONCERT_PALETTES.find((p) => p.id === rig.palette) || CONCERT_PALETTES[0];
  const sw1 = rig.customPalette?.[0] || pal.primary;
  const sw2 = rig.customPalette?.[1] || pal.secondary;
  const sw3 = rig.customPalette?.[2] || pal.accent;
  const swLabel = rig.customPalette ? '✨ Bespoke AI Hex' : pal.name;
  activePaletteSwatches.innerHTML = `
    <span class="w-3.5 h-3.5 rounded-full border border-white/30" style="background:${sw1}" title="Primary ${sw1}"></span>
    <span class="w-3.5 h-3.5 rounded-full border border-white/30" style="background:${sw2}" title="Secondary ${sw2}"></span>
    <span class="w-3.5 h-3.5 rounded-full border border-white/30" style="background:${sw3}" title="Accent ${sw3}"></span>
    <span class="ml-1 text-slate-300">${swLabel}</span>
  `;

  genreDirectorPills.innerHTML = CONCERT_GENRES.map((g) => {
    const active = g.id === rig.genre;
    return `
      <button data-genre-id="${g.id}" class="genre-pill px-2.5 py-1 rounded-lg font-medium transition-all cursor-pointer ${
        active
          ? 'bg-cyan-500 text-black font-bold shadow-md shadow-cyan-500/20'
          : 'bg-white/5 hover:bg-white/15 text-slate-300 border border-white/10'
      }" title="${g.shortDesc}">${g.name}</button>
    `;
  }).join('');

  genreDirectorPills.querySelectorAll('.genre-pill').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).getAttribute('data-genre-id') as MusicGenreProfile;
      settings.concertRig.genre = id;
      settings.concertRig = mutateConcertLook(settings.concertRig);
      settings.audioStyle = 'redrocks';
      audioStyleSelect.value = 'redrocks';
      modularConcertEngine.triggerCrossfade(prevGradedFrame);
      syncConcertRigUI();
      saveSettings();
    });
  });
}

function renderConcertRoutines(): void {
  const isAuto = settings.musicRoutine === 'auto' && settings.audioStyle === 'concert';
  musicAutoRotateBtn.className = isAuto
    ? 'px-3 py-1 rounded-lg text-xs font-semibold bg-cyan-500 text-black shadow-md shadow-cyan-500/20 cursor-pointer'
    : 'px-3 py-1 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer';

  concertRoutinesGrid.innerHTML = MUSIC_ROUTINES.map((r) => {
    const selected = settings.musicRoutine === r.id && settings.audioStyle === 'concert';
    return `
      <button data-music-routine="${r.id}" class="music-routine-card p-3 rounded-xl border text-left transition-all cursor-pointer ${
        selected
          ? 'bg-cyan-950/50 border-cyan-400/80 shadow-lg shadow-cyan-500/10'
          : 'bg-black/35 border-white/10 hover:border-white/25'
      }">
        <div class="flex items-center justify-between gap-1 mb-1">
          <span class="font-bold text-xs text-white truncate">${r.name}</span>
          <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-fuchsia-500/20 text-fuchsia-300 shrink-0">${r.tag}</span>
        </div>
        <p class="text-[11px] text-slate-400 leading-snug">${r.description}</p>
      </button>
    `;
  }).join('');

  concertRoutinesGrid.querySelectorAll('.music-routine-card').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).getAttribute('data-music-routine') as MusicRoutineId;
      settings.musicRoutine = id;
      settings.audioStyle = 'concert';
      audioStyleSelect.value = 'concert';
      renderConcertRoutines();
      saveSettings();
    });
  });
}

let phoneRequest = 0;

function resetPhoneQr(message = 'Waiting for LAN address'): void {
  phoneRequest++;
  refreshQrBtn.disabled = false;
  phoneQrContainer.replaceChildren();
  phoneQrContainer.hidden = true;
  phoneQrUrlText.textContent = message;
}

async function detectLanQr(): Promise<void> {
  resetPhoneQr('Finding phone address…');
  const request = phoneRequest;
  const bridge = settings.bridgeUrl;
  refreshQrBtn.disabled = true;
  try {
    const info = await bridgeDriver.fetchBridgeInfo(bridge);
    if (request !== phoneRequest || bridge !== settings.bridgeUrl) return;
    if (!info?.lanUrl) {
      resetPhoneQr('Bridge unavailable. Check its address and browser permissions.');
      return;
    }
    // A phone would resolve a desktop loopback address to itself.
    const url = new URL(info.lanUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        /^(?:localhost\.?$|127\.|0\.0\.0\.0$|\[::1?\]$)/i.test(url.hostname))
      throw Error('The bridge needs a LAN address.');
    phoneQrContainer.innerHTML = generateQrSvg(url.origin, 86);
    phoneQrContainer.hidden = false;
    phoneQrUrlText.textContent = url.origin;
  } catch {
    if (request === phoneRequest) resetPhoneQr('No phone address found. Check the bridge network.');
  } finally {
    if (request === phoneRequest) refreshQrBtn.disabled = false;
  }
}

function pushTwoWayState(): void {
  if (!twoWaySyncEnabled || suppressStatePush) return;
  void bridgeDriver.pushRemoteState(
    {
      mode: settings.activeMode,
      sceneId: settings.selectedSceneId,
      brightness: settings.brightness,
      isPowerOn: settings.isPowerOn,
      speed: settings.animationSpeed,
      solidColor: settings.solidColor,
    },
    settings.bridgeUrl
  );
}

async function attemptAutoReconnect(): Promise<void> {
  if (!settings.autoReconnect || getAnyConnectedBackend()) return;
  if (settings.hardwareBackend === 'webhid-msi') {
    await webHidDriver.tryAutoReconnect(settings.ledCount, settings.msiHeader);
  } else if (settings.hardwareBackend === 'webhid-asus') {
    await asusHidDriver.tryAutoReconnect(settings.asusChannel);
  } else if (settings.hardwareBackend === 'serial') {
    await serialDriver.tryAutoReconnect(settings.baudRate, settings.serialProtocol);
  }
}

function setSolidColor(hex: string): void {
  settings.solidColor = hex;
  settings.gradient.enabled = false;
  gradientEnableToggle.checked = false;
  gradientBuilderBox.style.opacity = '0.45';
  solidColorInput.value = hex;
  solidHexInput.value = hex.toUpperCase();
  if (settings.activeMode !== 'solid') {
    setMode('solid');
  }
  saveSettings();
}

function handleHardwareStatus(backend: HardwareBackend, status: ConnectionStatus, message?: string): void {
  // Ignore disconnect noise from non-active backend
  if (backend !== settings.hardwareBackend && status === 'disconnected' && getAnyConnectedBackend()) {
    return;
  }

  if (status === 'connected') {
    connectionPill.className =
      'hidden sm:flex items-center space-x-2 px-3 py-1.5 rounded-full text-xs font-mono bg-emerald-950/50 text-emerald-400 border border-emerald-800/50';
    connectionPill.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span><span>${message || 'Hardware Live'}</span>`;
    connectBtn.textContent = 'Disconnect';
    connectBtn.className =
      'px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-red-500 hover:bg-red-400 text-white transition-all shadow-md active:scale-95 cursor-pointer';
    txFpsBadge.classList.remove('hidden');
    updateProtocolBadge();
  } else if (status === 'connecting') {
    connectionPill.className =
      'hidden sm:flex items-center space-x-2 px-3 py-1.5 rounded-full text-xs font-mono bg-amber-950/50 text-amber-400 border border-amber-800/50';
    connectionPill.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-400 animate-spin"></span><span>${message || 'Connecting...'}</span>`;
  } else {
    connectionPill.className =
      'hidden sm:flex items-center space-x-2 px-3 py-1.5 rounded-full text-xs font-mono bg-red-950/40 text-red-400 border border-red-800/40';
    connectionPill.innerHTML = '<span class="w-2 h-2 rounded-full bg-red-500"></span><span>Simulator Only</span>';
    connectBtn.textContent = getConnectButtonLabel(settings.hardwareBackend);
    connectBtn.className =
      'px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-black transition-all shadow-md shadow-cyan-500/20 active:scale-95 cursor-pointer';
    txFpsBadge.classList.add('hidden');
    updateProtocolBadge();
    if (message && status === 'error') {
      alert(message);
    }
  }
}

function formatKelvinLabel(k: number): string {
  if (k <= 2100) return `${k}K Candle`;
  if (k <= 3000) return `${k}K Warm`;
  if (k <= 4500) return `${k}K Neutral`;
  if (k <= 6200) return `${k}K Daylight`;
  return `${k}K Cool Sky`;
}

function initUI(): void {
  // Rosco / LEE Theatrical Gel Swatchbook
  gelSwatchesGrid.innerHTML = THEATRICAL_GEL_SWATCHES.map(
    (gel) => `
    <button data-hex="${gel.hex}" class="gel-btn p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 flex items-center space-x-2 text-left cursor-pointer transition-all" title="${gel.code} ${gel.name}">
      <span class="w-4 h-4 rounded border border-white/25 shadow-sm shrink-0" style="background-color: ${gel.hex}"></span>
      <div class="min-w-0">
        <div class="text-[10px] font-mono text-slate-400 leading-none">${gel.code}</div>
        <div class="text-[11px] font-medium text-slate-200 truncate">${gel.name}</div>
      </div>
    </button>
  `
  ).join('');

  document.querySelectorAll('.gel-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const hex = (e.currentTarget as HTMLElement).getAttribute('data-hex')!;
      setSolidColor(hex);
    });
  });

  // Kelvin Blackbody Slider & Quick Presets
  const applyKelvin = (k: number) => {
    settings.kelvin = Math.max(1800, Math.min(9000, k));
    kelvinInput.value = String(settings.kelvin);
    kelvinLabel.textContent = formatKelvinLabel(settings.kelvin);
    setSolidColor(kelvinToHex(settings.kelvin));
  };
  kelvinInput.addEventListener('input', () => applyKelvin(parseInt(kelvinInput.value, 10) || 2700));
  document.querySelectorAll('.kelvin-preset-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const k = parseInt((e.currentTarget as HTMLElement).getAttribute('data-kelvin')!, 10);
      applyKelvin(k);
    });
  });

  // Mood presets
  moodPresetsGrid.innerHTML = MOOD_PRESETS.map(
    (preset) => `
    <button data-hex="${preset.hex}" class="mood-btn p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 flex items-center space-x-2 text-left cursor-pointer transition-all">
      <span class="w-4 h-4 rounded-full border border-white/20 shadow-sm shrink-0" style="background-color: ${preset.hex}"></span>
      <span class="text-xs font-medium text-slate-200 truncate">${preset.name}</span>
    </button>
  `
  ).join('');

  document.querySelectorAll('.mood-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const hex = (e.currentTarget as HTMLElement).getAttribute('data-hex')!;
      setSolidColor(hex);
    });
  });

  // Gradient presets
  gradientPresetsGrid.innerHTML = GRADIENT_PRESETS.map(
    (gp, idx) => `
    <button data-gp="${idx}" class="gp-btn p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-left cursor-pointer transition-all space-y-1.5">
      <div class="h-2.5 w-full rounded-full" style="background: linear-gradient(90deg, ${gp.stops.join(', ')})"></div>
      <div class="text-[11px] font-medium text-slate-200 truncate">${gp.name}</div>
    </button>
  `
  ).join('');

  document.querySelectorAll('.gp-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt((e.currentTarget as HTMLElement).getAttribute('data-gp')!, 10);
      const gp = GRADIENT_PRESETS[idx];
      settings.gradient.enabled = true;
      settings.gradient.stops = [...gp.stops];
      settings.gradient.motion = gp.motion;
      gradientEnableToggle.checked = true;
      gradientMotionSelect.value = gp.motion;
      gradientBuilderBox.style.opacity = '1';
      renderGradientStops();
      setMode('solid');
      saveSettings();
    });
  });

  // Mode tabs
  document.querySelectorAll('.mode-tab').forEach((tab) => {
    tab.addEventListener('click', (e) => {
      const mode = (e.currentTarget as HTMLElement).getAttribute('data-mode') as AppMode;
      isHwTestActive = false;
      updateHwTestButton();
      setMode(mode);
    });
  });

  // Pro / Simple UI Mode Toggle
  uiModeToggleBtn.addEventListener('click', () => {
    settings.uiMode = settings.uiMode === 'pro' ? 'simple' : 'pro';
    applyUiMode(true);
  });

  // Power toggle
  powerBtn.addEventListener('click', () => {
    settings.isPowerOn = !settings.isPowerOn;
    if (!settings.isPowerOn) sunriseStartMs = null;
    updatePowerUI();
    saveSettings();
    pushTwoWayState();
  });

  // Sleep timer
  sleepTimerSelect.addEventListener('change', () => {
    const mins = parseInt(sleepTimerSelect.value, 10);
    if (mins > 0) {
      sleepEndTimeMs = Date.now() + mins * 60 * 1000;
      sleepCountdownBadge.classList.remove('hidden');
      if (!settings.isPowerOn) {
        settings.isPowerOn = true;
        updatePowerUI();
      }
    } else {
      sleepEndTimeMs = null;
      sleepCountdownBadge.classList.add('hidden');
    }
  });

  // Backend selector & Connect button
  backendSelect.addEventListener('change', async () => {
    const newBackend = backendSelect.value as HardwareBackend;
    if (newBackend !== settings.hardwareBackend) {
      await disconnectAllBackends();
      settings.hardwareBackend = newBackend;
      connectBtn.textContent = getConnectButtonLabel(newBackend);
      updateProtocolBadge();
      saveSettings();
    }
  });

  connectBtn.addEventListener('click', async () => {
    const connected = getAnyConnectedBackend();
    if (connected) {
      await disconnectAllBackends();
      return;
    }
    if (settings.hardwareBackend === 'webhid-msi') {
      await webHidDriver.connect(settings.ledCount, settings.msiHeader);
    } else if (settings.hardwareBackend === 'webhid-asus') {
      await asusHidDriver.connect(settings.asusChannel);
    } else if (settings.hardwareBackend === 'wled') {
      const info = await wledDriver.connect(settings.wledHost);
      if (info && info.ledCount > 0 && info.ledCount !== settings.ledCount) {
        applyLedCount(info.ledCount);
      }
      if (info?.isRgbw && settings.colorOrder !== 'GRBW' && settings.colorOrder !== 'RGBW') {
        settings.colorOrder = 'RGBW';
        colorOrderSelect.value = 'RGBW';
        saveSettings();
      }
    } else if (settings.hardwareBackend === 'bridge') {
      const ok = await bridgeDriver.connect(settings.bridgeUrl);
      if (ok) {
        const zones = await bridgeDriver.fetchOpenRgbDevices();
        if (zones.length > 0) {
          openRgbTargetRow.classList.remove('hidden');
          openRgbTargetSelect.innerHTML =
            '<option value="-1:-1">All Detected OpenRGB Devices</option>' +
            zones
              .map(
                (z) =>
                  `<option value="${z.deviceIndex}:${z.zoneIndex}">${z.deviceName} — ${z.zoneName} (${z.ledCount} LEDs)</option>`
              )
              .join('');
        } else {
          openRgbTargetRow.classList.add('hidden');
        }
      }
    } else {
      await serialDriver.connect(settings.baudRate, settings.serialProtocol);
    }
  });

  // Preview layout cycle
  previewLayoutBtn.addEventListener('click', () => {
    const order: PreviewLayout[] = ['strips', 'monitor', 'strip'];
    const nextIdx = (order.indexOf(settings.previewLayout) + 1) % order.length;
    settings.previewLayout = order[nextIdx];
    virtualStrip.setLayout(settings.previewLayout, settings.fourSidedMonitor, settings.chainSegments.length, settings.chainSegments);
    updatePreviewButtonText();
    saveSettings();
  });

  // Strip Hardware Diagnostic Test
  hwTestBtn.addEventListener('click', () => {
    isHwTestActive = !isHwTestActive;
    hwTestStartTime = performance.now();
    updateHwTestButton();
  });

  // Speed & Brightness
  speedInput.addEventListener('input', () => {
    settings.animationSpeed = parseFloat(speedInput.value);
    speedValue.textContent = `${settings.animationSpeed.toFixed(2).replace(/\.00$/, '.0')}x`;
    saveSettings();
    pushTwoWayState();
  });

  brightnessInput.addEventListener('input', () => {
    settings.brightness = parseInt(brightnessInput.value, 10) / 100;
    brightnessValue.textContent = `${brightnessInput.value}%`;
    saveSettings();
    pushTwoWayState();
  });

  // Playlist controls
  sceneDurInput.addEventListener('input', () => {
    settings.sceneDuration = parseInt(sceneDurInput.value, 10);
    sceneDurValue.textContent = `${settings.sceneDuration} seconds`;
    saveSettings();
  });
  crossfadeInput.addEventListener('input', () => {
    settings.crossfadeDuration = parseFloat(crossfadeInput.value);
    crossfadeValue.textContent = `${settings.crossfadeDuration.toFixed(1)} seconds`;
    saveSettings();
  });

  shuffleBtn.addEventListener('click', () => {
    settings.shufflePlaylist = !settings.shufflePlaylist;
    rebuildPlaylistOrder();
    updateShuffleUI();
    saveSettings();
  });

  plSelectAllBtn.addEventListener('click', () => {
    settings.enabledScenes = SCENE_METADATA.map((s) => s.id);
    rebuildPlaylistOrder();
    renderPlaylistChecklist();
    saveSettings();
  });
  plSelectTheatricalBtn.addEventListener('click', () => {
    settings.enabledScenes = SCENE_METADATA.filter((s) => s.category === 'theatrical').map((s) => s.id);
    rebuildPlaylistOrder();
    renderPlaylistChecklist();
    saveSettings();
  });
  plSelectSoothingBtn.addEventListener('click', () => {
    settings.enabledScenes = SCENE_METADATA.filter((s) => s.category === 'soothing').map((s) => s.id);
    rebuildPlaylistOrder();
    renderPlaylistChecklist();
    saveSettings();
  });
  plSelectGamesBtn.addEventListener('click', () => {
    settings.enabledScenes = SCENE_METADATA.filter((s) => s.category === 'retro-game' || s.category === 'arcade-action').map(
      (s) => s.id
    );
    rebuildPlaylistOrder();
    renderPlaylistChecklist();
    saveSettings();
  });
  plSelectAmbientBtn.addEventListener('click', () => {
    settings.enabledScenes = SCENE_METADATA.filter(
      (s) => s.category === 'theatrical' || s.category === 'soothing' || s.category === 'ambient-flow' || s.category === 'cosmic-physics'
    ).map((s) => s.id);
    rebuildPlaylistOrder();
    renderPlaylistChecklist();
    saveSettings();
  });
  plSelectFavsBtn.addEventListener('click', () => {
    if (settings.favoriteScenes.length > 0) {
      settings.enabledScenes = [...settings.favoriteScenes];
      rebuildPlaylistOrder();
      renderPlaylistChecklist();
      saveSettings();
    }
  });

  playPauseBtn.addEventListener('click', () => {
    if(music.active){void music.playPause();return}
    isPaused = !isPaused;
    playPauseIcon.textContent = isPaused ? '▶' : '⏸';
    playPauseText.textContent = isPaused ? 'Play' : 'Pause';
  });

  const stepScene = (dir: 1 | -1) => {
    isHwTestActive = false;
    updateHwTestButton();
    if (settings.activeMode === 'playlist') {
      const list = shuffledOrder.length > 0 ? shuffledOrder : SCENE_METADATA;
      const totalCycle = list.length * settings.sceneDuration;
      const curIdx = Math.floor((((simulatedTime % totalCycle) + totalCycle) % totalCycle) / settings.sceneDuration);
      const newIdx = (curIdx + dir + list.length) % list.length;
      simulatedTime = newIdx * settings.sceneDuration;
    } else {
      if(settings.activeMode!=='scene'||!gallery.length)return;
      const i=gallery.findIndex(s=>s.id===settings.selectedSceneId);
      const idx=i===-1?(dir===1?0:gallery.length-1):(i+dir+gallery.length)%gallery.length;
      settings.selectedSceneId=gallery[idx].id;
      engine.restart();simulatedTime=0;prevGradedFrame=null;
      setMode('scene');
    }
  };

  prevSceneBtn.addEventListener('click', () => stepScene(-1));
  nextSceneBtn.addEventListener('click', () => stepScene(1));

  // Scene explorer search & category filters
  sceneSearchInput.addEventListener('input', () => {
    sceneSearchQuery = sceneSearchInput.value;
    renderSceneCards();
  });

  document.querySelectorAll('.scene-filter').forEach((pill) => {
    pill.addEventListener('click', (e) => {
      const el=e.currentTarget as HTMLElement;
      activeSceneCategory=el.dataset.cat!;
      document.querySelectorAll('.scene-filter').forEach(p=>p.setAttribute('aria-pressed',String(p===el)));
      renderSceneCards();
    });
  });

  // Gradient & solid listeners
  gradientEnableToggle.addEventListener('change', () => {
    settings.gradient.enabled = gradientEnableToggle.checked;
    gradientBuilderBox.style.opacity = settings.gradient.enabled ? '1' : '0.45';
    saveSettings();
  });
  addStopBtn.addEventListener('click', () => {
    if (settings.gradient.stops.length < 4) {
      const palette = ['#00e5ff', '#ff007f', '#f59e0b', '#10b981'];
      settings.gradient.stops.push(palette[settings.gradient.stops.length % palette.length]);
      renderGradientStops();
      saveSettings();
    }
  });
  gradientMotionSelect.addEventListener('change', () => {
    settings.gradient.motion = gradientMotionSelect.value as GradientMotion;
    saveSettings();
  });
  gradientSpeedInput.addEventListener('input', () => {
    settings.gradient.speed = parseFloat(gradientSpeedInput.value);
    gradientSpeedValue.textContent = `${settings.gradient.speed.toFixed(1)}x`;
    saveSettings();
  });
  solidColorInput.addEventListener('input', () => setSolidColor(solidColorInput.value));
  solidHexInput.addEventListener('change', () => setSolidColor(solidHexInput.value));

  // Heterogeneous Daisy-Chain Builder & Multi-Zone listeners
  applyChainAllToggle.addEventListener('change', () => {
    settings.applyChainToAllModes = applyChainAllToggle.checked;
    saveSettings();
  });

  document.querySelectorAll('.chain-preset-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const key = (e.currentTarget as HTMLElement).getAttribute('data-chain-preset')!;
      settings.chainSegments = makeChainPreset(key);
      syncLedCountFromChain(true);
      renderZonesEditor();
    });
  });

  applyChainShorthandBtn.addEventListener('click', () => {
    const counts = parseChainShorthand(chainShorthandInput.value);
    if (counts.length === 0) {
      alert('Enter strip lengths separated by commas or +, e.g. "12, 16, 24, 60" or "4x24".');
      return;
    }
    settings.chainSegments = counts.map((cnt, idx) => ({
      id: `seg-${Date.now()}-${idx}`,
      name: `Strip ${idx + 1}`,
      ledCount: cnt,
      flowMode: 'chain',
      reverse: false,
      brightness: 1.0,
      colorOrder: 'inherit',
      enabled: true,
      zoneColor: SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length],
    }));
    chainShorthandInput.value = '';
    syncLedCountFromChain(true);
    renderZonesEditor();
  });

  addSegmentBtn.addEventListener('click', () => {
    if (settings.chainSegments.length >= 12) return;
    const idx = settings.chainSegments.length;
    settings.chainSegments.push({
      id: `seg-${Date.now()}-${idx}`,
      name: `Strip ${idx + 1}`,
      ledCount: 24,
      flowMode: 'chain',
      reverse: false,
      brightness: 1.0,
      colorOrder: 'inherit',
      enabled: true,
      zoneColor: SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length],
    });
    syncLedCountFromChain(true);
    renderZonesEditor();
  });

  zoneMirrorBtn.addEventListener('click', () => {
    if (settings.chainSegments.length === 0) return;
    const first = settings.chainSegments[0];
    settings.chainSegments.forEach((s) => {
      s.zoneColor = first.zoneColor;
      s.brightness = first.brightness;
      s.enabled = first.enabled;
    });
    renderZonesEditor();
    saveSettings();
  });

  zoneRainbowBtn.addEventListener('click', () => {
    const rainbow = ['#ff2e63', '#ff9f1c', '#00f5d4', '#3a86ff', '#9b5de5', '#00ff87'];
    settings.chainSegments.forEach((s, idx) => {
      s.zoneColor = rainbow[idx % rainbow.length];
      s.enabled = true;
      s.brightness = 1.0;
    });
    renderZonesEditor();
    saveSettings();
  });

  zoneAllOnBtn.addEventListener('click', () => {
    settings.chainSegments.forEach((s) => {
      s.enabled = true;
    });
    virtualStrip.setLayout(settings.previewLayout, settings.fourSidedMonitor, settings.chainSegments.length, settings.chainSegments);
    renderZonesEditor();
    saveSettings();
  });

  // Strip LED presets
  document.querySelectorAll('.led-preset-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const el = e.currentTarget as HTMLElement;
      const count = parseInt(el.getAttribute('data-leds')!, 10);
      const segs = parseInt(el.getAttribute('data-segs')!, 10);
      applyLedCount(count, segs);
    });
  });

  const applyLedCount = (count: number, segs?: number) => {
    const clamped = Math.max(10, Math.min(1000, count));
    if (segs && segs >= 1) {
      const baseLen = Math.floor(clamped / segs);
      const rem = clamped - baseLen * segs;
      settings.chainSegments = Array.from({ length: segs }, (_, idx) => ({
        id: `seg-${Date.now()}-${idx}`,
        name: `Strip ${idx + 1}`,
        ledCount: baseLen + (idx === segs - 1 ? rem : 0),
        flowMode: 'chain',
        reverse: false,
        brightness: 1.0,
        colorOrder: 'inherit',
        enabled: true,
        zoneColor: SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length],
      }));
      syncLedCountFromChain(true);
      renderZonesEditor();
      return;
    }
    // Resize the actual topology, including all rows of a multi-strip layout.
    // Keep each segment represented and distribute rounding across boundaries.
    resizeChain(settings.chainSegments,clamped);
    syncLedCountFromChain(true);
    renderZonesEditor();
  };

  ledCountInput.addEventListener('change', () => {
    applyLedCount(parseInt(ledCountInput.value, 10) || 96);
  });

  chipsetSelect.addEventListener('change', () => {
    const id = chipsetSelect.value as LedChipsetId;
    settings.chipset = id;
    const preset = LED_CHIPSET_PRESETS.find((p) => p.id === id);
    if (preset) {
      settings.colorOrder = preset.colorOrder;
      colorOrderSelect.value = preset.colorOrder;
    }
    saveSettings();
  });

  maxCurrentSelect.addEventListener('change', () => {
    settings.maxCurrentMa = parseInt(maxCurrentSelect.value, 10) || 0;
    saveSettings();
  });

  msiHeaderSelect.addEventListener('change', () => {
    settings.msiHeader = msiHeaderSelect.value as MsiHeaderId;
    webHidDriver.setHeader(settings.msiHeader);
    updateProtocolBadge();
    saveSettings();
  });

  asusChannelSelect.addEventListener('change', () => {
    settings.asusChannel = parseInt(asusChannelSelect.value, 10) || 0;
    asusHidDriver.setChannel(settings.asusChannel);
    updateProtocolBadge();
    saveSettings();
  });

  serialProtocolSelect.addEventListener('change', () => {
    settings.serialProtocol = serialProtocolSelect.value as SerialProtocol;
    serialDriver.setProtocol(settings.serialProtocol);
    updateProtocolBadge();
    saveSettings();
  });

  colorOrderSelect.addEventListener('change', () => {
    settings.colorOrder = colorOrderSelect.value as ColorOrder;
    saveSettings();
  });

  baudRateSelect.addEventListener('change', () => {
    settings.baudRate = parseInt(baudRateSelect.value, 10);
    updateProtocolBadge();
    saveSettings();
  });

  wledHostInput.addEventListener('change', () => {
    settings.wledHost = wledHostInput.value.trim() || '192.168.1.50';
    updateProtocolBadge();
    saveSettings();
  });

  bridgeUrlInput.addEventListener('change', () => {
    settings.bridgeUrl = bridgeUrlInput.value.trim() || 'http://localhost:8080';
    resetPhoneQr();
    saveSettings();
  });

  openRgbTargetSelect.addEventListener('change', async () => {
    const [dStr, zStr] = openRgbTargetSelect.value.split(':');
    await bridgeDriver.selectOpenRgbTarget(parseInt(dStr, 10), parseInt(zStr, 10));
  });

  dimmingCurveSelect.addEventListener('change', () => {
    settings.dimmingCurve = dimmingCurveSelect.value as DimmingCurve;
    settings.applyGamma = settings.dimmingCurve !== 'linear';
    gammaToggle.checked = settings.applyGamma;
    saveSettings();
  });

  gammaToggle.addEventListener('change', () => {
    settings.applyGamma = gammaToggle.checked;
    settings.dimmingCurve = gammaToggle.checked ? 'gamma' : 'linear';
    dimmingCurveSelect.value = settings.dimmingCurve;
    saveSettings();
  });

  gammaValueInput.addEventListener('input', () => {
    settings.gammaValue = parseFloat(gammaValueInput.value);
    gammaValueLabel.textContent = settings.gammaValue.toFixed(1);
    saveSettings();
  });

  dimToWarmToggle.addEventListener('change', () => {
    settings.dimToWarm = dimToWarmToggle.checked;
    saveSettings();
  });

  spatialDitherToggle.addEventListener('change', () => {
    settings.spatialDither = spatialDitherToggle.checked;
    saveSettings();
  });

  // Calibration controls
  startOffsetInput.addEventListener('input', () => {
    settings.startOffset = parseInt(startOffsetInput.value, 10) || 0;
    startOffsetValue.textContent = String(settings.startOffset);
    saveSettings();
  });
  reverseStripToggle.addEventListener('change', () => {
    settings.reverseStrip = reverseStripToggle.checked;
    saveSettings();
  });
  const updateWB = () => {
    settings.whiteBalance = [
      parseInt(wbRInput.value, 10) / 100,
      parseInt(wbGInput.value, 10) / 100,
      parseInt(wbBInput.value, 10) / 100,
    ];
    wbRValue.textContent = `${wbRInput.value}%`;
    wbGValue.textContent = `${wbGInput.value}%`;
    wbBValue.textContent = `${wbBInput.value}%`;
    saveSettings();
  };
  wbRInput.addEventListener('input', updateWB);
  wbGInput.addEventListener('input', updateWB);
  wbBInput.addEventListener('input', updateWB);

  // Screen & Audio listeners
  perimeterLayoutSelect.addEventListener('change', () => {
    settings.fourSidedMonitor = perimeterLayoutSelect.value === '4';
    virtualStrip.setLayout(settings.previewLayout, settings.fourSidedMonitor, settings.stripSegments);
    saveSettings();
  });
  screenSmoothInput.addEventListener('input', () => {
    settings.screenSmoothing = parseInt(screenSmoothInput.value, 10) / 100;
    screenSmoothValue.textContent = `${screenSmoothInput.value}%`;
    saveSettings();
  });

  toggleScreenBtn.addEventListener('click', async () => {
    if (screenDriver.getRunning()) {
      screenDriver.stop();
      toggleScreenBtn.textContent = 'Start Screen Capture';
      toggleScreenBtn.className = toggleScreenBtn.className.replace('bg-red-500', 'bg-cyan-500');
    } else {
      const ok = await screenDriver.start();
      if (ok) {
        toggleScreenBtn.textContent = 'Stop Screen Capture';
        toggleScreenBtn.className = toggleScreenBtn.className.replace('bg-cyan-500', 'bg-red-500');
      }
    }
  });

  const showAudioStatus = (msg: string, isInfo = false) => {
    if (!msg) {
      audioQuickStatus.classList.add('hidden');
      audioQuickStatus.textContent = '';
      return;
    }
    audioQuickStatus.textContent = msg;
    audioQuickStatus.className = isInfo
      ? 'mt-2 px-3 py-1.5 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-[11px] font-mono text-emerald-200'
      : 'mt-2 px-3 py-1.5 rounded-lg bg-amber-950/60 border border-amber-500/40 text-[11px] font-mono text-amber-200';
  };

  const syncAudioButtons = () => {
    const active = audioDriver.getRunning();
    const src = audioDriver.getSourceKind();

    toggleAudioBtn.textContent = active && src === 'mic' ? '⏹ Stop Microphone' : '🎙️ Use Microphone';
    toggleAudioBtn.className =
      active && src === 'mic'
        ? 'px-5 py-2.5 rounded-lg font-semibold bg-red-500 hover:bg-red-400 text-white transition-all cursor-pointer shadow-lg shadow-red-500/20'
        : 'px-5 py-2.5 rounded-lg font-semibold bg-fuchsia-500/25 hover:bg-fuchsia-500/40 text-fuchsia-200 border border-fuchsia-500/40 transition-all cursor-pointer';

    toggleSystemAudioBtn.textContent =
      active && src === 'system' ? '⏹ Stop PC / Spotify Audio' : '🎧 Capture PC / Spotify Audio';
    toggleSystemAudioBtn.className =
      active && src === 'system'
        ? 'px-5 py-2.5 rounded-lg font-semibold bg-red-500 hover:bg-red-400 text-white transition-all cursor-pointer shadow-lg shadow-red-500/20'
        : 'px-5 py-2.5 rounded-lg font-semibold bg-gradient-to-r from-indigo-500 to-cyan-500 hover:from-indigo-400 hover:to-cyan-400 text-black transition-all cursor-pointer shadow-lg shadow-cyan-500/20';

    toggleDemoAudioBtn.textContent = active && src === 'demo' ? '⏹ Stop Sim Beat' : '🥁 128 BPM Sim Beat';
    toggleDemoAudioBtn.className =
      active && src === 'demo'
        ? 'px-5 py-2.5 rounded-lg font-semibold bg-red-500 hover:bg-red-400 text-white transition-all cursor-pointer shadow-lg shadow-red-500/20'
        : 'px-5 py-2.5 rounded-lg font-semibold bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 border border-amber-500/40 transition-all cursor-pointer';

    toggleBridgeAudioBtn.textContent = active && src === 'bridge' ? '⏹ Stop Bridge Audio' : '🔌 Bridge PC Audio';
    toggleBridgeAudioBtn.className =
      active && src === 'bridge'
        ? 'px-5 py-2.5 rounded-lg font-semibold bg-red-500 hover:bg-red-400 text-white transition-all cursor-pointer shadow-lg shadow-red-500/20'
        : 'px-5 py-2.5 rounded-lg font-semibold bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-500/40 transition-all cursor-pointer';

    beatCaptureSystemBtn.textContent =
      active && src === 'system'
        ? '⏹ Stop PC Audio'
        : active && src === 'mic'
          ? '⏹ Stop Mic Audio'
          : '🎧 Capture PC / Spotify';
    beatCaptureSystemBtn.className =
      active && (src === 'system' || src === 'mic')
        ? 'px-2.5 py-1 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-400/50 font-semibold cursor-pointer transition-colors'
        : 'px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/35 text-indigo-200 border border-indigo-400/40 font-semibold cursor-pointer transition-colors';

    beatDemoBtn.textContent = active && src === 'demo' ? '⏹ Stop Sim' : '🥁 Sim Beat';
    beatDemoBtn.className =
      active && src === 'demo'
        ? 'px-2.5 py-1 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-400/50 font-semibold cursor-pointer transition-colors'
        : 'px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 font-semibold cursor-pointer transition-colors';

    if (active) {
      audioSourceBadge.textContent =
        src === 'system'
          ? '● Live PC / Spotify Audio'
          : src === 'bridge'
            ? '● Bridge Digital PC Audio'
            : src === 'demo'
              ? '● 128 BPM Beat Sim'
              : '● Live Microphone';
      audioSourceBadge.className =
        'px-2.5 py-1 rounded-full text-xs font-mono bg-emerald-950/70 text-emerald-300 border border-emerald-600/50';
      beatMetersBox.classList.remove('hidden');
      beatMetersBox.classList.add('flex');
    } else {
      audioSourceBadge.textContent = 'Audio Off';
      audioSourceBadge.className =
        'px-2.5 py-1 rounded-full text-xs font-mono bg-white/5 text-slate-400 border border-white/10';
      beatMetersBox.classList.add('hidden');
      beatMetersBox.classList.remove('flex');
    }
  };
  audioDriver.setOnStateChange(() => syncAudioButtons());

  toggleAudioBtn.addEventListener('click', async () => {
    if (audioDriver.getRunning() && audioDriver.getSourceKind() === 'mic') {
      audioDriver.stop();
      showAudioStatus('');
    } else {
      if (audioDriver.getRunning()) audioDriver.stop();
      if(music.active)music.stop();
      const ok = await audioDriver.start();
      showAudioStatus(ok ? '' : audioDriver.getLastError());
    }
    syncAudioButtons();
  });
  toggleSystemAudioBtn.addEventListener('click', async () => {
    if (audioDriver.getRunning() && audioDriver.getSourceKind() === 'system') {
      audioDriver.stop();
      showAudioStatus('');
    } else {
      if (audioDriver.getRunning()) audioDriver.stop();
      if(music.active)music.stop();
      const ok = await audioDriver.startSystemAudio(true);
      showAudioStatus(audioDriver.getLastError(), ok && Boolean(audioDriver.getLastError()));
    }
    syncAudioButtons();
  });
  toggleDemoAudioBtn.addEventListener('click', () => {
    if (audioDriver.getRunning() && audioDriver.getSourceKind() === 'demo') {
      audioDriver.stop();
      showAudioStatus('');
    } else {
      if(music.active)music.stop();
      audioDriver.startDemoBeat();
      showAudioStatus('🥁 128 BPM Concert Beat Simulator running (Verse -> Build-Up -> Drop)!', true);
    }
    syncAudioButtons();
  });

  let bridgeAudioTimer: number | null = null;
  let bridgeAudioInFlight = false;
  const stopBridgeAudioPoll = () => {
    if (bridgeAudioTimer !== null) {
      window.clearInterval(bridgeAudioTimer);
      bridgeAudioTimer = null;
    }
    bridgeAudioInFlight = false;
  };
  toggleBridgeAudioBtn.addEventListener('click', async () => {
    if (audioDriver.getRunning() && audioDriver.getSourceKind() === 'bridge') {
      stopBridgeAudioPoll();
      audioDriver.stop();
      showAudioStatus('');
      syncAudioButtons();
      return;
    }
    const probe = await bridgeDriver.fetchAudioSpectrum(settings.bridgeUrl);
    if (!probe || !probe.active) {
      showAudioStatus(
        probe?.error ||
          `Bridge PC Audio unreachable at ${settings.bridgeUrl}. Start "python bridge.py" on your PC (works alongside direct WebHID!).`
      );
      return;
    }
    if(music.active)music.stop();
    audioDriver.startBridgeAudio();
    audioDriver.feedBridgeBins(probe.bins);
    showAudioStatus(`🔌 Pure Bridge PC Audio connected: ${probe.device}`, true);
    stopBridgeAudioPoll();
    bridgeAudioTimer = window.setInterval(async () => {
      if (audioDriver.getSourceKind() !== 'bridge') {
        stopBridgeAudioPoll();
        return;
      }
      if (bridgeAudioInFlight) return;
      bridgeAudioInFlight = true;
      try {
        const res = await bridgeDriver.fetchAudioSpectrum(settings.bridgeUrl);
        if (res?.active && res.bins.length > 0) {
          audioDriver.feedBridgeBins(res.bins);
        }
      } finally {
        bridgeAudioInFlight = false;
      }
    }, 33);
    syncAudioButtons();
  });
  musicAutoRotateBtn.addEventListener('click', () => {
    settings.musicRoutine = 'auto';
    settings.audioStyle = 'concert';
    audioStyleSelect.value = 'concert';
    renderConcertRoutines();
    saveSettings();
  });
  audioStyleSelect.addEventListener('change', () => {
    settings.audioStyle = audioStyleSelect.value as AudioVisualizerStyle;
    renderConcertRoutines();
    saveSettings();
  });

  // Populate & wire Red Rocks / GrandMA3 6-Layer Busking Console
  rigPaletteSelect.innerHTML = CONCERT_PALETTES.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  rigWashSelect.innerHTML = CONCERT_WASHES.map((w) => `<option value="${w.id}">${w.name}</option>`).join('');
  rigPhaserSelect.innerHTML = CONCERT_PHASERS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  rigAccentSelect.innerHTML = CONCERT_ACCENTS.map((a) => `<option value="${a.id}">${a.name}</option>`).join('');
  rigTextureSelect.innerHTML = CONCERT_TEXTURES.map((tx) => `<option value="${tx.id}">${tx.name}</option>`).join('');
  rigSymmetrySelect.innerHTML = CONCERT_SYMMETRIES.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
  rigTransitionSelect.innerHTML = CONCERT_TRANSITIONS.map((tr) => `<option value="${tr.id}">${tr.name}</option>`).join('');

  const ensureRedRocksActive = () => {
    if (settings.audioStyle !== 'redrocks') {
      settings.audioStyle = 'redrocks';
      audioStyleSelect.value = 'redrocks';
    }
  };

  rigAutoEvolveToggle.addEventListener('change', () => {
    settings.concertRig.autoEvolve = rigAutoEvolveToggle.checked;
    saveSettings();
  });
  rigSectionDirectorToggle.addEventListener('change', () => {
    settings.concertRig.useSectionDirector = rigSectionDirectorToggle.checked;
    saveSettings();
  });
  rigNegativeSpaceToggle.addEventListener('change', () => {
    settings.concertRig.negativeSpaceScaling = rigNegativeSpaceToggle.checked;
    saveSettings();
  });
  rigPitchSynesthesiaToggle.addEventListener('change', () => {
    settings.concertRig.pitchSynesthesia = rigPitchSynesthesiaToggle.checked;
    saveSettings();
  });
  rigPaletteSelect.addEventListener('change', () => {
    ensureRedRocksActive();
    settings.concertRig.palette = rigPaletteSelect.value as ConcertPaletteId;
    settings.concertRig.customPalette = undefined;
    modularConcertEngine.triggerCrossfade(prevGradedFrame, settings.concertRig.transition || 'smooth_fade');
    syncConcertRigUI();
    saveSettings();
  });
  rigWashSelect.addEventListener('change', () => {
    ensureRedRocksActive();
    settings.concertRig.wash = rigWashSelect.value as ConcertWashId;
    modularConcertEngine.triggerCrossfade(prevGradedFrame, settings.concertRig.transition || 'smooth_fade');
    saveSettings();
  });
  rigPhaserSelect.addEventListener('change', () => {
    ensureRedRocksActive();
    settings.concertRig.phaser = rigPhaserSelect.value as ConcertPhaserId;
    saveSettings();
  });
  rigAccentSelect.addEventListener('change', () => {
    ensureRedRocksActive();
    settings.concertRig.accent = rigAccentSelect.value as ConcertAccentId;
    saveSettings();
  });
  rigTextureSelect.addEventListener('change', () => {
    ensureRedRocksActive();
    settings.concertRig.texture = rigTextureSelect.value as ConcertTextureId;
    saveSettings();
  });
  rigSymmetrySelect.addEventListener('change', () => {
    ensureRedRocksActive();
    settings.concertRig.symmetry = rigSymmetrySelect.value as MatricksSymmetryId;
    saveSettings();
  });
  rigTransitionSelect.addEventListener('change', () => {
    settings.concertRig.transition = rigTransitionSelect.value as CueTransitionStyle;
    saveSettings();
  });

  // Live LD Punting Buttons (Press & Hold Blinder / Blackout, Mutate, Quick Cycles)
  puntBlinderBtn.addEventListener('pointerdown', () => modularConcertEngine.setBlinderHeld(true));
  const releaseBlinder = () => modularConcertEngine.setBlinderHeld(false);
  puntBlinderBtn.addEventListener('pointerup', releaseBlinder);
  puntBlinderBtn.addEventListener('pointerleave', releaseBlinder);
  puntBlinderBtn.addEventListener('pointercancel', releaseBlinder);

  puntBlackoutBtn.addEventListener('pointerdown', () => modularConcertEngine.setBlackoutHeld(true));
  const releaseBlackout = () => modularConcertEngine.setBlackoutHeld(false);
  puntBlackoutBtn.addEventListener('pointerup', releaseBlackout);
  puntBlackoutBtn.addEventListener('pointerleave', releaseBlackout);
  puntBlackoutBtn.addEventListener('pointercancel', releaseBlackout);

  puntMutateBtn.addEventListener('click', () => {
    ensureRedRocksActive();
    modularConcertEngine.triggerCrossfade(prevGradedFrame);
    settings.concertRig = mutateConcertLook(settings.concertRig);
    syncConcertRigUI();
    saveSettings();
  });
  puntNextPaletteBtn.addEventListener('click', () => {
    ensureRedRocksActive();
    const idx = CONCERT_PALETTES.findIndex((p) => p.id === settings.concertRig.palette);
    settings.concertRig.palette = CONCERT_PALETTES[(idx + 1) % CONCERT_PALETTES.length].id;
    modularConcertEngine.triggerCrossfade(prevGradedFrame);
    syncConcertRigUI();
    saveSettings();
  });
  puntNextSymmetryBtn.addEventListener('click', () => {
    ensureRedRocksActive();
    const idx = CONCERT_SYMMETRIES.findIndex((s) => s.id === settings.concertRig.symmetry);
    settings.concertRig.symmetry = CONCERT_SYMMETRIES[(idx + 1) % CONCERT_SYMMETRIES.length].id;
    syncConcertRigUI();
    saveSettings();
  });
  audioSensInput.addEventListener('input', () => {
    settings.audioSensitivity = parseFloat(audioSensInput.value);
    audioSensValue.textContent = `${settings.audioSensitivity.toFixed(1)}x`;
    saveSettings();
  });

  // Profile Save / Export / Import
  saveProfileBtn.addEventListener('click', () => {
    const name = profileNameInput.value.trim() || `Profile ${userProfiles.length + 1}`;
    const profile: UserProfile = {
      id: `${Date.now()}`,
      name,
      savedAt: new Date().toISOString(),
      settings: JSON.parse(JSON.stringify(settings)),
    };
    userProfiles.push(profile);
    saveProfiles(userProfiles);
    profileNameInput.value = '';
    renderProfilesList();
  });

  exportProfilesBtn.addEventListener('click', () => {
    const payload = { version: 2, settings, profiles: userProfiles };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'open-ambilight-backup.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  importProfilesBtn.addEventListener('click', () => importProfilesFile.click());
  importProfilesFile.addEventListener('change', async () => {
    const file = importProfilesFile.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed.settings) {
        Object.assign(settings, parsed.settings);
        saveSettings();
      }
      if (Array.isArray(parsed.profiles)) {
        userProfiles = parsed.profiles;
        saveProfiles(userProfiles);
      }
      syncAllControlsFromSettings();
    } catch {
      alert('Invalid Open Ambilight JSON backup file.');
    }
    importProfilesFile.value = '';
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||document.querySelector('dialog[open]')||
      e.ctrlKey||e.metaKey||e.altKey||(tag==='BUTTON'&&e.code==='Space')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      playPauseBtn.click();
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      stepScene(1);
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      stepScene(-1);
    } else if (e.key === 'p' || e.key === 'P') {
      powerBtn.click();
    } else if ((e.key === 'b' || e.key === 'B') && settings.activeMode === 'audio') {
      modularConcertEngine.setBlinderHeld(true);
    } else if ((e.key === 'm' || e.key === 'M') && settings.activeMode === 'audio') {
      puntMutateBtn.click();
    } else if (e.code === 'ArrowUp') {
      e.preventDefault();
      const next = Math.min(100, Math.round(settings.brightness * 100) + 5);
      brightnessInput.value = String(next);
      brightnessInput.dispatchEvent(new Event('input'));
    } else if (e.code === 'ArrowDown') {
      e.preventDefault();
      const next = Math.max(5, Math.round(settings.brightness * 100) - 5);
      brightnessInput.value = String(next);
      brightnessInput.dispatchEvent(new Event('input'));
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === 'b' || e.key === 'B') {
      modularConcertEngine.setBlinderHeld(false);
    }
  });

  // PWA Install Prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    pwaInstallBtn.classList.remove('hidden');
  });
  pwaInstallBtn.addEventListener('click', async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') pwaInstallBtn.classList.add('hidden');
      deferredPrompt = null;
    }
  });

  // --- v3.0 Feature Event Listeners ---

  // 1. Global Color Grading & Beat Pulse Overlay
  gradeHueInput.addEventListener('input', () => {
    settings.colorGrading.hueShift = parseInt(gradeHueInput.value, 10) || 0;
    gradeHueValue.textContent = `${settings.colorGrading.hueShift}°`;
    saveSettings();
  });
  gradeSatInput.addEventListener('input', () => {
    settings.colorGrading.saturation = (parseInt(gradeSatInput.value, 10) || 100) / 100;
    gradeSatValue.textContent = `${gradeSatInput.value}%`;
    saveSettings();
  });
  gradeSmoothInput.addEventListener('input', () => {
    settings.colorGrading.temporalSmoothing = (parseInt(gradeSmoothInput.value, 10) || 0) / 100;
    gradeSmoothValue.textContent = `${gradeSmoothInput.value}%`;
    saveSettings();
  });
  gradeResetBtn.addEventListener('click', () => {
    settings.colorGrading = { hueShift: 0, saturation: 1.0, temporalSmoothing: 0.0 };
    prevGradedFrame = null;
    gradeHueInput.value = '0';
    gradeHueValue.textContent = '0°';
    gradeSatInput.value = '100';
    gradeSatValue.textContent = '100%';
    gradeSmoothInput.value = '0';
    gradeSmoothValue.textContent = '0%';
    saveSettings();
  });
  beatCaptureSystemBtn.addEventListener('click', async () => {
    if (audioDriver.getRunning() && (audioDriver.getSourceKind() === 'system' || audioDriver.getSourceKind() === 'mic')) {
      audioDriver.stop();
      showAudioStatus('');
    } else {
      if (audioDriver.getRunning()) audioDriver.stop();
      if(music.active)music.stop();
      const ok = await audioDriver.startSystemAudio(true);
      if (ok) {
        if (settings.activeMode !== 'audio' && !settings.beatPulseOverlay) {
          settings.beatPulseOverlay = true;
          beatPulseToggle.checked = true;
          saveSettings();
        }
        showAudioStatus(audioDriver.getLastError(), Boolean(audioDriver.getLastError()));
      } else {
        showAudioStatus(audioDriver.getLastError() || 'Unable to start PC audio capture.');
      }
    }
    syncAudioButtons();
  });
  beatDemoBtn.addEventListener('click', () => {
    if (audioDriver.getRunning() && audioDriver.getSourceKind() === 'demo') {
      audioDriver.stop();
      showAudioStatus('');
    } else {
      if(music.active)music.stop();
      audioDriver.startDemoBeat();
      if (settings.activeMode !== 'audio' && !settings.beatPulseOverlay) {
        settings.beatPulseOverlay = true;
        beatPulseToggle.checked = true;
        saveSettings();
      }
      showAudioStatus('🥁 128 BPM Beat Sim active — Beat FX & Red Rocks Director are live!', true);
    }
    syncAudioButtons();
  });
  beatPulseToggle.addEventListener('change', async () => {
    settings.beatPulseOverlay = beatPulseToggle.checked;
    if (settings.beatPulseOverlay && !audioDriver.getRunning()) {
      if(music.active)music.stop();
      const ok = await audioDriver.startSystemAudio(true);
      if (!ok) {
        settings.beatPulseOverlay = false;
        beatPulseToggle.checked = false;
        showAudioStatus(audioDriver.getLastError() || 'Click 🥁 Sim Beat or open in Chrome/Edge to capture Spotify audio.');
      } else {
        showAudioStatus(audioDriver.getLastError(), Boolean(audioDriver.getLastError()));
      }
      syncAudioButtons();
    } else if (!settings.beatPulseOverlay) {
      showAudioStatus('');
    }
    saveSettings();
  });
  beatOverlayModeSelect.addEventListener('change', () => {
    settings.beatOverlayMode = beatOverlayModeSelect.value as BeatOverlayMode;
    saveSettings();
  });

  // 2. Interactive Per-LED Pixel Painter
  const quickSwatches = ['#ff0055', '#ff6b00', '#ffd600', '#00e676', '#00e5ff', '#3d5afe', '#d500f9', '#ffffff'];
  painterSwatches.innerHTML = quickSwatches
    .map(
      (hex) =>
        `<button data-swatch="${hex}" class="painter-swatch w-5 h-5 rounded-full border border-white/25 cursor-pointer hover:scale-110 transition-transform" style="background:${hex}" title="${hex}"></button>`
    )
    .join('');
  painterSwatches.querySelectorAll('.painter-swatch').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      painterBrushColor = (e.currentTarget as HTMLElement).getAttribute('data-swatch')!;
      painterColorInput.value = painterBrushColor;
      painterTool = 'brush';
      updatePainterToolUI();
    });
  });

  painterColorInput.addEventListener('input', () => {
    painterBrushColor = painterColorInput.value;
    painterTool = 'brush';
    updatePainterToolUI();
  });
  painterToolBrush.addEventListener('click', () => {
    painterTool = 'brush';
    updatePainterToolUI();
  });
  painterToolEraser.addEventListener('click', () => {
    painterTool = 'eraser';
    updatePainterToolUI();
  });
  painterToolPicker.addEventListener('click', () => {
    painterTool = 'picker';
    updatePainterToolUI();
  });
  painterBrushSizeInput.addEventListener('input', () => {
    painterBrushSize = parseInt(painterBrushSizeInput.value, 10) || 1;
    painterBrushSizeVal.textContent = String(painterBrushSize);
  });
  painterMotionSelect.addEventListener('change', () => {
    settings.painterMotion = painterMotionSelect.value as PainterMotion;
    saveSettings();
  });
  painterSpeedInput.addEventListener('input', () => {
    settings.painterSpeed = parseFloat(painterSpeedInput.value) || 1.0;
    painterSpeedVal.textContent = `${settings.painterSpeed.toFixed(1)}x`;
    saveSettings();
  });

  virtualStrip.setPaintHandler((ledIdx) => {
    if (settings.activeMode !== 'painter') return;
    ensurePainterPixelsLength();
    if (painterTool === 'picker') {
      const picked = settings.painterPixels[ledIdx] || '#00e5ff';
      painterBrushColor = picked;
      painterColorInput.value = picked;
      painterTool = 'brush';
      updatePainterToolUI();
      return;
    }
    const color = painterTool === 'eraser' ? '#000000' : painterBrushColor;
    const half = Math.floor((painterBrushSize - 1) / 2);
    for (let d = -half; d <= painterBrushSize - 1 - half; d++) {
      const k = ledIdx + d;
      if (k >= 0 && k < settings.painterPixels.length) {
        settings.painterPixels[k] = color;
      }
    }
    saveSettings();
  });

  painterFillBtn.addEventListener('click', () => {
    ensurePainterPixelsLength();
    settings.painterPixels = settings.painterPixels.map(() => painterBrushColor);
    saveSettings();
  });
  painterMirrorBtn.addEventListener('click', () => {
    ensurePainterPixelsLength();
    const n = settings.painterPixels.length;
    for (let i = 0; i < Math.floor(n / 2); i++) {
      settings.painterPixels[n - 1 - i] = settings.painterPixels[i];
    }
    saveSettings();
  });
  painterRainbowBtn.addEventListener('click', () => {
    ensurePainterPixelsLength();
    const n = settings.painterPixels.length;
    settings.painterPixels = Array.from({ length: n }, (_, i) =>
      rgbToHexStr(hsvToRgb(i / Math.max(1, n), 1.0, 1.0))
    );
    saveSettings();
  });
  painterClearBtn.addEventListener('click', () => {
    ensurePainterPixelsLength();
    settings.painterPixels = settings.painterPixels.map(() => '#000000');
    saveSettings();
  });
  painterSavePatternBtn.addEventListener('click', () => {
    ensurePainterPixelsLength();
    const name = painterPatternName.value.trim() || `Pattern ${customPatterns.length + 1}`;
    customPatterns.push({
      id: `pat-${Date.now()}`,
      name,
      pixels: [...settings.painterPixels],
      motion: settings.painterMotion,
      speed: settings.painterSpeed,
    });
    saveCustomPatterns(customPatterns);
    painterPatternName.value = '';
    renderCustomPatternsList();
  });

  // 3. PC Hardware Telemetry Mode
  telemetryDemoToggle.addEventListener('change', () => {
    telemetryDemoMode = telemetryDemoToggle.checked;
  });
  telemetryCpuStripsSelect.addEventListener('change', () => {
    settings.telemetryCpuStrips = parseInt(telemetryCpuStripsSelect.value, 10) || 2;
    saveSettings();
  });

  // 4. Pomodoro Focus Timer & Webhook Alerts
  pomoStartPauseBtn.addEventListener('click', () => {
    pomoRunning = !pomoRunning;
    pomoLastTickMs = performance.now();
    if (pomoRunning && settings.activeMode !== 'focus') {
      setMode('focus');
    }
    updatePomodoroUI();
  });
  pomoResetBtn.addEventListener('click', () => {
    pomoRunning = false;
    pomoPhase = 'work';
    pomoRemainingSec = settings.pomodoro.workMinutes * 60;
    updatePomodoroUI();
  });
  pomoSwitchPhaseBtn.addEventListener('click', () => {
    pomoPhase = pomoPhase === 'work' ? 'break' : 'work';
    pomoRemainingSec = (pomoPhase === 'work' ? settings.pomodoro.workMinutes : settings.pomodoro.breakMinutes) * 60;
    updatePomodoroUI();
  });
  pomoWorkMins.addEventListener('change', () => {
    settings.pomodoro.workMinutes = Math.max(1, Math.min(120, parseInt(pomoWorkMins.value, 10) || 25));
    if (!pomoRunning && pomoPhase === 'work') {
      pomoRemainingSec = settings.pomodoro.workMinutes * 60;
      updatePomodoroUI();
    }
    saveSettings();
  });
  pomoBreakMins.addEventListener('change', () => {
    settings.pomodoro.breakMinutes = Math.max(1, Math.min(60, parseInt(pomoBreakMins.value, 10) || 5));
    if (!pomoRunning && pomoPhase === 'break') {
      pomoRemainingSec = settings.pomodoro.breakMinutes * 60;
      updatePomodoroUI();
    }
    saveSettings();
  });
  pomoWorkColor.addEventListener('input', () => {
    settings.pomodoro.workColor = pomoWorkColor.value;
    saveSettings();
  });
  pomoBreakColor.addEventListener('input', () => {
    settings.pomodoro.breakColor = pomoBreakColor.value;
    saveSettings();
  });
  testAlertBtn.addEventListener('click', () => {
    const col = alertColorInput.value || '#22d3ee';
    const sty = (alertStyleSelect.value as AlertOverlay['style']) || 'pulse';
    triggerLocalAlert(col, 2500, sty);
    void bridgeDriver.sendAlert(col, 2500, sty, settings.bridgeUrl);
  });

  // 5. Daily Routine & Sunrise Scheduler
  scheduleEnableToggle.addEventListener('change', () => {
    settings.scheduleEnabled = scheduleEnableToggle.checked;
    saveSettings();
  });
  previewSunriseBtn.addEventListener('click', () => {
    if (sunriseStartMs !== null) {
      sunriseStartMs = null;
      previewSunriseBtn.textContent = '🌅 Preview Sunrise Ramp';
    } else {
      settings.isPowerOn = true;
      updatePowerUI();
      sunriseDurationMs = 25000; // 25s accelerated preview
      sunriseStartMs = performance.now();
      previewSunriseBtn.textContent = '⏹ Stop Sunrise';
    }
  });
  addScheduleRuleBtn.addEventListener('click', () => {
    settings.scheduleRules.push({
      id: `sch-${Date.now()}`,
      time: formatTimeHHMM(new Date()),
      label: 'Custom Routine',
      enabled: true,
      action: 'soothing',
      brightness: 0.7,
      dimToWarm: false,
    });
    renderScheduleRules();
    saveSettings();
  });
  resetScheduleBtn.addEventListener('click', () => {
    settings.scheduleRules = DEFAULT_SCHEDULE_RULES.map((r) => ({ ...r }));
    renderScheduleRules();
    saveSettings();
  });

  // 6. Auto-Reconnect, Phone QR & 2-Way LAN Sync
  autoReconnectToggle.addEventListener('change', () => {
    settings.autoReconnect = autoReconnectToggle.checked;
    saveSettings();
  });
  refreshQrBtn.addEventListener('click', () => {
    void detectLanQr();
  });
  twoWaySyncToggle.addEventListener('change', () => {
    twoWaySyncEnabled = twoWaySyncToggle.checked;
    if (twoWaySyncEnabled) pushTwoWayState();
  });

  // 7. v4.0/4.3 2D House, Stage, Holiday & AI Prompt Pre-Viz Studio Listeners
  holidayMotionSelect.innerHTML = (Object.entries(HOLIDAY_MOTION_LABELS) as Array<[HolidayMotionStyle, string]>)
    .map(([id, label]) => `<option value="${id}">${label}</option>`)
    .join('');
  holidayPromptChips.innerHTML = PROMPT_DESIGN_EXAMPLES.map(
    (ex, idx) =>
      `<button data-hol-ex="${idx}" class="hol-ex-chip px-2 py-0.5 rounded bg-white/5 hover:bg-fuchsia-500/20 text-slate-300 hover:text-fuchsia-200 border border-white/10 cursor-pointer">${ex.label}</button>`
  ).join('');

  const runHolidayPrompt = async (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    holidayPromptRunBtn.disabled = true;
    holidayPromptRunBtn.textContent = 'Designing...';
    holidayDesignStatus.textContent = `✨ Designing multi-zone architectural preview for "${clean.slice(0, 70)}"...`;
    try {
      const { design, statusNote } = await generatePromptedLightingDesign(
        clean,
        settings.stageLayout.presetName,
        settings.aiDirector
      );
      selectHolidayDesign(design, `${statusNote} — ${design.description}`);
    } finally {
      holidayPromptRunBtn.disabled = false;
      holidayPromptRunBtn.textContent = '✨ Pre-Visualize';
    }
  };

  holidayPromptChips.querySelectorAll('.hol-ex-chip').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt((e.currentTarget as HTMLElement).getAttribute('data-hol-ex')!, 10);
      const ex = PROMPT_DESIGN_EXAMPLES[idx];
      if (!ex) return;
      holidayPromptInput.value = ex.prompt;
      void runHolidayPrompt(ex.prompt);
    });
  });
  holidayPromptRunBtn.addEventListener('click', () => {
    void runHolidayPrompt(holidayPromptInput.value || PROMPT_DESIGN_EXAMPLES[0].prompt);
  });
  holidayPromptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void runHolidayPrompt(holidayPromptInput.value);
    }
  });
  holidaySaveDesignBtn.addEventListener('click', () => {
    const toSave: HolidayLightingDesign = {
      ...JSON.parse(JSON.stringify(activeHolidayDesign)),
      id: `saved-${Date.now()}`,
      category: 'custom',
    };
    savedHolidayDesigns = [toSave, ...savedHolidayDesigns].slice(0, 30);
    saveHolidayDesignList(savedHolidayDesigns);
    activeHolidayDesign = toSave;
    settings.stageLayout.activeHolidayId = toSave.id;
    holidayDesignStatus.textContent = `💾 Saved "${toSave.name}" to ⭐ Saved AI designs!`;
    renderHolidayGallery();
    saveSettings();
  });
  holidayMotionSelect.addEventListener('change', () => {
    const m = holidayMotionSelect.value as HolidayMotionStyle;
    activeHolidayDesign.motion = m;
    // Update uniform motion cleanly if user tweaks primary motion dropdown
    if (activeHolidayDesign.zones) {
      for (const k of Object.keys(activeHolidayDesign.zones) as StageGroupRole[]) {
        const z = activeHolidayDesign.zones[k];
        if (z) z.motion = m;
      }
    }
    settings.stageLayout.stageSource = 'holiday';
    syncStageSourceUI();
  });
  holidaySpeedInput.addEventListener('input', () => {
    activeHolidayDesign.speed = parseFloat(holidaySpeedInput.value) || 0.75;
    holidaySpeedVal.textContent = `${activeHolidayDesign.speed.toFixed(2).replace(/\.00$/, '.0')}x`;
  });
  holidayTwinkleInput.addEventListener('input', () => {
    const val = (parseInt(holidayTwinkleInput.value, 10) || 0) / 100;
    activeHolidayDesign.twinkle = val;
    if (activeHolidayDesign.zones) {
      for (const k of Object.keys(activeHolidayDesign.zones) as StageGroupRole[]) {
        const z = activeHolidayDesign.zones[k];
        if (z) z.twinkle = val;
      }
    }
    holidayTwinkleVal.textContent = `${Math.round(val * 100)}%`;
  });
  document.querySelectorAll('.hol-cat-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      activeHolidayCategory = (e.currentTarget as HTMLElement).getAttribute('data-hol-cat') || 'all';
      document.querySelectorAll('.hol-cat-btn').forEach((b) => {
        const on = b.getAttribute('data-hol-cat') === activeHolidayCategory;
        b.className = on
          ? 'hol-cat-btn px-2.5 py-1 rounded-md bg-cyan-500 text-black font-bold cursor-pointer'
          : 'hol-cat-btn px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/15 text-slate-300 cursor-pointer';
      });
      renderHolidayGallery();
    });
  });

  stageSourceHolidayBtn.addEventListener('click', () => {
    settings.stageLayout.stageSource = 'holiday';
    syncStageSourceUI();
    renderHolidayGallery();
    saveSettings();
  });
  stageSourceAutoBtn.addEventListener('click', () => {
    settings.stageLayout.stageSource = 'auto';
    syncStageSourceUI();
    renderHolidayGallery();
    saveSettings();
  });
  stageSpatialMapToggle.addEventListener('change', () => {
    settings.stageLayout.useSpatialMapping = stageSpatialMapToggle.checked;
    saveSettings();
  });
  document.querySelectorAll('.stage-preset-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const key = (e.currentTarget as HTMLElement).getAttribute('data-stage-preset')!;
      settings.stageLayout.presetName = key;
      settings.stageLayout.fixtures = createStagePreset(key);
      selectedStageFixtureId = settings.stageLayout.fixtures[0]?.id || null;
      if (key === 'classic_house' || key === 'modern_home' || key === 'holiday_yard') {
        settings.stageLayout.stageSource = 'holiday';
        syncStageSourceUI();
      }
      renderStageInspector();
      saveSettings();
    });
  });
  document.querySelectorAll('.stage-add-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const kind = (e.currentTarget as HTMLElement).getAttribute('data-add-fix') as StageFixtureKind;
      const idx = settings.stageLayout.fixtures.length + 1;
      const id = `fix-${Date.now()}`;
      const defaultGroup: StageGroupRole =
        kind === 'moving_head' || kind === 'gable'
          ? 'truss'
          : kind === 'tree'
            ? 'ambient'
            : kind === 'pathway'
              ? 'floor'
              : kind === 'window'
                ? 'wings'
                : 'center';
      settings.stageLayout.fixtures.push({
        id,
        name: `${kind.replace('_', ' ')} ${idx}`,
        kind,
        group: defaultGroup,
        ledCount: kind === 'moving_head' ? 1 : kind === 'tree' ? 36 : kind === 'matrix' ? 36 : kind === 'pathway' ? 12 : 24,
        x: 0.25 + ((idx * 0.13) % 0.5),
        y: kind === 'pathway' ? 0.86 : kind === 'gable' ? 0.28 : 0.35 + ((idx * 0.14) % 0.4),
        width: kind === 'moving_head' ? 0.05 : kind === 'tree' ? 0.16 : kind === 'window' ? 0.14 : 0.32,
        height:
          kind === 'tree'
            ? 0.34
            : kind === 'gable' || kind === 'window' || kind === 'ring' || kind === 'matrix'
              ? 0.18
              : 0.05,
        rotation: 0,
        outputTarget: 'primary',
        dmxUniverse: 0,
        dmxChannel: 1,
        enabled: true,
      });
      selectedStageFixtureId = id;
      renderStageInspector();
      saveSettings();
    });
  });
  syncStageSourceUI();
  syncHolidayControlsUI();
  renderHolidayGallery();
  stageUploadBackdropBtn.addEventListener('click', () => stageBackdropFile.click());
  stageBackdropFile.addEventListener('change', () => {
    const file = stageBackdropFile.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') stageCanvas.setBackdropDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
    stageBackdropFile.value = '';
  });
  stageClearBackdropBtn.addEventListener('click', () => stageCanvas.setBackdropDataUrl(null));

  // 8. v4.0/4.1 AI Song-to-Cue-Sheet Show Director Listeners (with sticky vault + flexible prompting)
  const persistAi = () => {
    saveStickyAiVault(settings.aiDirector);
    saveSettings();
  };

  aiStylePresetsBox.innerHTML = PROMPT_STYLE_PRESETS.map(
    (p, idx) =>
      `<button data-style-preset="${idx}" class="ai-style-chip px-2 py-0.5 rounded bg-white/5 hover:bg-fuchsia-500/20 text-slate-300 hover:text-fuchsia-200 border border-white/10 text-[11px] cursor-pointer">${p.label}</button>`
  ).join('');
  aiStylePresetsBox.querySelectorAll('.ai-style-chip').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt((e.currentTarget as HTMLElement).getAttribute('data-style-preset')!, 10);
      settings.aiDirector.styleDirective = PROMPT_STYLE_PRESETS[idx].directive;
      aiStyleDirectiveInput.value = settings.aiDirector.styleDirective;
      persistAi();
    });
  });

  aiProviderSelect.addEventListener('change', () => {
    const nextProv = aiProviderSelect.value as AiProviderKind;
    settings.aiDirector.provider = nextProv;
    const info = AI_PROVIDER_CATALOG.find((x) => x.id === nextProv);
    if (info && (nextProv === 'gemini' || nextProv === 'groq' || nextProv === 'openai_compat')) {
      settings.aiDirector.customModel = info.defaultModel;
    }
    syncAiProviderFields();
    persistAi();
  });
  aiEndpointInput.addEventListener('change', () => {
    const val = aiEndpointInput.value.trim();
    if (settings.aiDirector.provider === 'cloudflare') {
      settings.aiDirector.cloudflareUrl = val;
    } else if (settings.aiDirector.provider === 'ollama') {
      settings.aiDirector.ollamaUrl = val || 'http://localhost:11434';
    } else if (settings.aiDirector.provider === 'openai_compat') {
      settings.aiDirector.customBaseUrl = val || 'https://openrouter.ai/api/v1';
    }
    syncAiProviderFields();
    persistAi();
  });
  aiKeyOrModelInput.addEventListener('change', () => {
    settings.aiDirector.apiKey = aiKeyOrModelInput.value.trim();
    persistAi();
  });
  aiModelInput.addEventListener('change', () => {
    const val = aiModelInput.value.trim();
    if (settings.aiDirector.provider === 'cloudflare') {
      settings.aiDirector.cloudflareModel = val || '@cf/meta/llama-3.1-8b-instruct-fast';
    } else if (settings.aiDirector.provider === 'ollama') {
      settings.aiDirector.ollamaModel = val || 'llama3.2';
    } else {
      settings.aiDirector.customModel = val;
    }
    persistAi();
  });
  aiCompactnessSelect.addEventListener('change', () => {
    settings.aiDirector.compactness = aiCompactnessSelect.value as AiCompactness;
    persistAi();
  });
  aiStyleDirectiveInput.addEventListener('change', () => {
    settings.aiDirector.styleDirective = aiStyleDirectiveInput.value.trim();
    persistAi();
  });
  aiCustomPromptBox.addEventListener('change', () => {
    settings.aiDirector.customPromptTemplate = aiCustomPromptBox.value;
    persistAi();
  });
  aiTogglePromptEditBtn.addEventListener('click', () => {
    aiCustomPromptBox.classList.toggle('hidden');
  });
  aiTestConnBtn.addEventListener('click', async () => {
    aiTestConnBtn.textContent = 'Testing...';
    const res = await testAiProviderConnection(settings.aiDirector);
    aiCueStatus.textContent = res.message;
    aiTestConnBtn.textContent = '🔌 Test Connection';
  });
  aiCopyPairLinkBtn.addEventListener('click', async () => {
    const cfUrl = settings.aiDirector.cloudflareUrl.trim();
    if (!cfUrl) return;
    const base = `${window.location.origin}${window.location.pathname}`;
    const pairLink = `${base}#pair_cf=${encodeURIComponent(cfUrl)}`;
    try {
      await navigator.clipboard.writeText(pairLink);
      aiCueStatus.textContent = '🔗 Private Pair Link copied! Open it once on any browser/phone to save your Worker permanently (never sent to GitHub).';
    } catch {
      aiCueStatus.textContent = `Private Pair Link: ${pairLink}`;
    }
  });
  aiCuePlayToggle.addEventListener('change', () => {
    aiCuePlaying = aiCuePlayToggle.checked;
    if (aiCuePlaying) aiCueStartMs = performance.now();
    else aiActiveStageGroups = null;
  });
  const runAiGeneration = async (track: string, artist: string) => {
    const cleanKey = `${artist.trim().toLowerCase()}::${track.trim().toLowerCase()}`;
    lastAutoSpotifyKey = cleanKey;
    aiAutoFollowBusy = true;
    aiGenerateBtn.disabled = true;
    aiGenerateBtn.textContent = 'Choreographing...';
    aiCueStatus.textContent = `Designing custom emotional light show for "${artist ? `${artist} — ` : ''}${track}"...`;
    try {
      const { sheet, statusNote } = await generateAiShowCueSheet(track, artist, settings.aiDirector);
      activeAiCueSheet = sheet;
      aiCueStartMs = performance.now();
      aiCuePlaying = true;
      aiCuePlayToggle.checked = true;
      aiCueStatus.textContent = `${statusNote} — "${sheet.storyArc}"`;
      const liveSnap = audioDriver.getRunning() ? audioDriver.analyzeFrame(settings.audioSensitivity, 0.016) : null;
      const { cueIndex } = selectActiveAiCue(
        sheet,
        0,
        liveSnap?.active ? liveSnap.songSection : undefined,
        liveSnap?.beatCount || 0
      );
      applyAiCueIndex(sheet, cueIndex);
    } finally {
      aiAutoFollowBusy = false;
      aiGenerateBtn.disabled = false;
      aiGenerateBtn.textContent = '✨ Generate Show';
    }
  };
  const pollSpotifyAutoFollow = async (forceCheck = false) => {
    if (aiAutoFollowBusy || (music.active&&!forceCheck)) return;
    if (!forceCheck && !settings.aiDirector.autoDetectSpotify) return;
    const np = await bridgeDriver.fetchNowPlaying(settings.bridgeUrl);
    if (!np || !np.playing || !np.track) return;
    const key = `${(np.artist || '').trim().toLowerCase()}::${np.track.trim().toLowerCase()}`;
    if (!forceCheck && key === lastAutoSpotifyKey) return;
    aiTrackInput.value = np.track;
    aiArtistInput.value = np.artist || '';
    await runAiGeneration(np.track, np.artist || '');
  };
  aiAutoFollowSpotifyToggle.addEventListener('change', () => {
    settings.aiDirector.autoDetectSpotify = aiAutoFollowSpotifyToggle.checked;
    persistAi();
    if (settings.aiDirector.autoDetectSpotify) {
      void pollSpotifyAutoFollow(false);
    }
  });
  aiGenerateBtn.addEventListener('click', () => {
    void runAiGeneration(aiTrackInput.value || 'Red Rocks Live Set', aiArtistInput.value || '');
  });
  aiDetectSpotifyBtn.addEventListener('click', async () => {
    const np = await bridgeDriver.fetchNowPlaying(settings.bridgeUrl);
    if (!np || !np.playing) {
      aiCueStatus.textContent =
        'Spotify window not detected via bridge.py. Run "python bridge.py" while Spotify plays, or type any song title above!';
      return;
    }
    aiTrackInput.value = np.track;
    aiArtistInput.value = np.artist;
    await runAiGeneration(np.track, np.artist);
  });

  syncAllControlsFromSettings();

  // Phone pairing is requested explicitly in Outputs. Only resume opted-in services.
  void attemptAutoReconnect();
  if (settings.aiDirector.autoDetectSpotify && (settings.activeMode === 'audio' || settings.activeMode === 'stage')) {
    window.setTimeout(() => void pollSpotifyAutoFollow(false), 1200);
  }

  // Background 1.5s loop: Scheduler clock, Telemetry poll, Webhook Alert poll & 2-Way Sync
  window.setInterval(async () => {
    const nowDate = new Date();
    scheduleClockBadge.textContent = formatTimeHHMM(nowDate);

    // Check Daily Schedule Rules
    if (settings.scheduleEnabled) {
      const hit = findTriggeredRule(settings.scheduleRules, nowDate, lastTriggeredRuleKey);
      if (hit) {
        lastTriggeredRuleKey = hit.key;
        executeScheduleRule(hit.rule);
      }
    }

    // Poll PC Telemetry when Telemetry tab is open
    if (settings.activeMode === 'telemetry') {
      const live = telemetryDemoMode ? null : await bridgeDriver.fetchTelemetry(settings.bridgeUrl);
      if (live) {
        telemetrySnapshot = live;
        telemetryStatusBadge.textContent = '● Live Bridge';
        telemetryStatusBadge.className =
          'px-2.5 py-1 rounded-full bg-emerald-950/70 text-emerald-300 border border-emerald-700/50';
      } else {
        const s = performance.now() * 0.001;
        telemetrySnapshot = {
          cpuLoad: Math.round(28 + 26 * Math.sin(s * 0.45) + 12 * Math.sin(s * 1.3)),
          gpuLoad: Math.round(45 + 30 * Math.sin(s * 0.35 + 1.2)),
          gpuTemp: Math.round(52 + 18 * Math.sin(s * 0.25 + 0.5)),
          ramLoad: 44,
          gpuName: telemetryDemoMode ? 'Demo Simulation Mode' : 'Demo (run python bridge.py for live)',
          live: false,
        };
        telemetryStatusBadge.textContent = 'Demo Simulation';
        telemetryStatusBadge.className =
          'px-2.5 py-1 rounded-full bg-amber-950/60 text-amber-300 border border-amber-700/50';
      }
      telCpuVal.textContent = `${Math.round(telemetrySnapshot.cpuLoad)}%`;
      telGpuTempVal.textContent = `${Math.round(telemetrySnapshot.gpuTemp)}°C`;
      telGpuLoadVal.textContent = `${Math.round(telemetrySnapshot.gpuLoad)}%`;
      telRamVal.textContent = `${Math.round(telemetrySnapshot.ramLoad)}%`;
      telGpuNameVal.textContent = telemetrySnapshot.gpuName;
    }

    // Continuous Auto-Follow Spotify (polls every ~3s when in Music Reactive or Stage mode)
    spotifyPollTick = (spotifyPollTick + 1) % 2;
    if (
      spotifyPollTick === 0 &&
      settings.aiDirector.autoDetectSpotify &&
      (settings.activeMode === 'audio' || settings.activeMode === 'stage')
    ) {
      void pollSpotifyAutoFollow(false);
    }

    // Poll Webhook Alerts + 2-Way Phone Sync if bridge or sync active
    if (twoWaySyncEnabled || bridgeDriver.getStatus() === 'connected' || settings.activeMode === 'focus') {
      const incoming = await bridgeDriver.pollAlert(settings.bridgeUrl);
      if (incoming && incoming.id > lastSeenAlertId) {
        lastSeenAlertId = incoming.id;
        activeAlert = incoming.alert;
      }
    }

    if (twoWaySyncEnabled) {
      const remote = await bridgeDriver.fetchRemoteState(settings.bridgeUrl);
      if (remote && remote.updatedAt && remote.updatedAt > lastRemoteStateTs) {
        lastRemoteStateTs = remote.updatedAt;
        suppressStatePush = true;
        try {
          if (typeof remote.isPowerOn === 'boolean' && remote.isPowerOn !== settings.isPowerOn) {
            settings.isPowerOn = remote.isPowerOn;
            updatePowerUI();
          }
          if (typeof remote.brightness === 'number' && Math.abs(remote.brightness - settings.brightness) > 0.01) {
            settings.brightness = Math.max(0.05, Math.min(1, remote.brightness));
            brightnessInput.value = String(Math.round(settings.brightness * 100));
            brightnessValue.textContent = `${Math.round(settings.brightness * 100)}%`;
          }
          if (typeof remote.speed === 'number' && Math.abs(remote.speed - settings.animationSpeed) > 0.02) {
            settings.animationSpeed = Math.max(0.25, Math.min(2.5, remote.speed));
            speedInput.value = String(settings.animationSpeed);
            speedValue.textContent = `${settings.animationSpeed.toFixed(1)}x`;
          }
          if (typeof remote.sceneId === 'string' && remote.sceneId !== settings.selectedSceneId) {
            settings.selectedSceneId = remote.sceneId;
            renderSceneCards();
          }
          if (typeof remote.mode === 'string' && remote.mode !== settings.activeMode) {
            setMode(remote.mode as AppMode, false);
          }
        } finally {
          suppressStatePush = false;
        }
      }
    }
  }, 1500);
}

// Main Animation & Multi-Backend Hardware Stream Loop
let frameCount = 0;
let lastFpsTime = performance.now();
let lastNow = performance.now();
let simulatedTime = 0;

function animate(now: number) {
  requestAnimationFrame(animate);

  // The first animation frame can predate module initialization.
  const delta = Math.max(0, Math.min(0.1, (now - lastNow) * 0.001));
  lastNow = now;

  // Sample live AGC audio analysis once per frame (used by Concert Show + Beat Overlay FX + live meters)
  const score=music.active?music.tick(now):undefined;
  const state=music.active?'on':'off';
  if(document.body.dataset.music!==state)document.body.dataset.music=state;
  const audioAnalysis = score?.analysis ?? (audioDriver.getRunning()
    ? audioDriver.analyzeFrame(settings.audioSensitivity, now)
    : audioDriver.getLastAnalysis());
  const pauseLabel=(music.active?!music.playing:isPaused)?'Play':'Pause';
  if(playPauseText.textContent!==pauseLabel){
    playPauseText.textContent=pauseLabel;
    playPauseIcon.textContent=pauseLabel==='Play'?'▶':'Ⅱ';
  }

  // Update miniature Kick / Snare / Air beat dots & Panel F meters when audio is active
  if (audioAnalysis.active) {
    const kPct = Math.round(Math.max(audioAnalysis.kickOnset, audioAnalysis.bass) * 100);
    const sPct = Math.round(Math.max(audioAnalysis.snareOnset, audioAnalysis.mid) * 100);
    const aPct = Math.round(Math.max(audioAnalysis.hihatOnset, audioAnalysis.treble) * 100);
    dotKick.style.backgroundColor = `rgba(244, 63, 94, ${0.22 + (kPct / 100) * 0.78})`;
    dotKick.style.transform = `scale(${1 + audioAnalysis.kickOnset * 0.45})`;
    dotSnare.style.backgroundColor = `rgba(251, 191, 36, ${0.22 + (sPct / 100) * 0.78})`;
    dotSnare.style.transform = `scale(${1 + audioAnalysis.snareOnset * 0.45})`;
    dotAir.style.backgroundColor = `rgba(34, 211, 238, ${0.22 + (aPct / 100) * 0.78})`;
    dotAir.style.transform = `scale(${1 + audioAnalysis.hihatOnset * 0.45})`;
    if (settings.activeMode === 'audio') {
      meterKickPct.textContent = `${kPct}%`;
      meterKickBar.style.width = `${kPct}%`;
      meterSnarePct.textContent = `${sPct}%`;
      meterSnareBar.style.width = `${sPct}%`;
      meterAirPct.textContent = `${aPct}%`;
      meterAirBar.style.width = `${aPct}%`;
      const pPct = Math.round(audioAnalysis.dominantPitch * 100);
      meterPitchPct.textContent = `${pPct}%`;
      meterPitchBar.style.width = `${pPct}%`;
      bpmBadge.textContent = `${audioAnalysis.bpmEstimate} BPM`;
      const secStyles: Record<typeof audioAnalysis.songSection, [string, string]> = {
        drop: ['🔥 DROP!', 'px-2.5 py-1 rounded-full text-xs font-mono bg-rose-500/30 text-rose-200 border border-rose-400/60 font-bold'],
        build: ['⚡ BUILD-UP', 'px-2.5 py-1 rounded-full text-xs font-mono bg-amber-500/25 text-amber-200 border border-amber-400/50'],
        verse: ['🎵 VERSE', 'px-2.5 py-1 rounded-full text-xs font-mono bg-indigo-950/70 text-indigo-300 border border-indigo-700/50'],
        breakdown: ['🌙 BREAKDOWN', 'px-2.5 py-1 rounded-full text-xs font-mono bg-slate-800/80 text-slate-300 border border-white/15'],
      };
      const [secLabel, secCls] = secStyles[audioAnalysis.songSection];
      songSectionBadge.textContent = secLabel;
      songSectionBadge.className = secCls;
      const curBeat = audioAnalysis.barBeat ?? 0;
      const bPhase = audioAnalysis.beatPhase ?? 0;
      const pulseScale = 1 + Math.exp(-bPhase * 5.0) * 0.45;
      for (let b = 0; b < 4; b++) {
        const isHit = b === curBeat;
        beatDotEls[b].style.backgroundColor = isHit
          ? b === 0
            ? '#f43f5e'
            : '#22d3ee'
          : 'rgba(148, 163, 184, 0.25)';
        beatDotEls[b].style.transform = isHit ? `scale(${pulseScale})` : 'scale(1)';
      }
    }
  }

  // Kinetic Speed Surge: kicks accelerate any active scene dynamically!
  const kineticMul =
    settings.beatPulseOverlay && settings.activeMode !== 'audio'
      ? beatOverlayProcessor.getKineticSpeedMultiplier(settings.beatOverlayMode, audioAnalysis, delta)
      : 1.0;

  if (!isPaused&&!score) {
    simulatedTime += delta * settings.animationSpeed * kineticMul;
  }
  const t = simulatedTime;

  // Sleep timer countdown + smooth 30s fade-out
  let effectiveBrightness = settings.isPowerOn ? settings.brightness : 0;
  if (sleepEndTimeMs !== null) {
    const remainingMs = sleepEndTimeMs - Date.now();
    if (remainingMs <= 0) {
      sleepEndTimeMs = null;
      sleepTimerSelect.value = '0';
      sleepCountdownBadge.classList.add('hidden');
      settings.isPowerOn = false;
      updatePowerUI();
      saveSettings();
      effectiveBrightness = 0;
    } else {
      const remSec = Math.ceil(remainingMs / 1000);
      const mins = Math.floor(remSec / 60);
      const secs = remSec % 60;
      sleepCountdownBadge.textContent = `${mins}:${secs.toString().padStart(2, '0')}`;
      if (remainingMs < 30000) {
        effectiveBrightness *= remainingMs / 30000;
      }
    }
  }

  // FPS & Hardware TX Telemetry
  frameCount++;
  if (now - lastFpsTime >= 1000) {
    fpsBadge.textContent = `${frameCount} FPS`;
    frameCount = 0;
    lastFpsTime = now;

    const activeHw = getAnyConnectedBackend();
    if (activeHw === 'webhid-msi') txFpsBadge.textContent = `TX ${webHidDriver.getTxFps()} FPS`;
    else if (activeHw === 'webhid-asus') txFpsBadge.textContent = `TX ${asusHidDriver.getTxFps()} FPS`;
    else if (activeHw === 'serial') txFpsBadge.textContent = `TX ${serialDriver.getTxFps()} FPS`;
    else if (activeHw === 'wled') txFpsBadge.textContent = `TX ${wledDriver.getTxFps()} FPS`;
    else if (activeHw === 'bridge') txFpsBadge.textContent = `TX ${bridgeDriver.getTxFps()} FPS`;
  }

  // Pomodoro countdown tick
  if (pomoRunning) {
    const dtSec = Math.max(0, (now - pomoLastTickMs) * 0.001);
    pomoLastTickMs = now;
    pomoRemainingSec -= dtSec;
    if (pomoRemainingSec <= 0) {
      const completedPhase = pomoPhase;
      pomoPhase = pomoPhase === 'work' ? 'break' : 'work';
      pomoRemainingSec = (pomoPhase === 'work' ? settings.pomodoro.workMinutes : settings.pomodoro.breakMinutes) * 60;
      triggerLocalAlert(
        completedPhase === 'work' ? settings.pomodoro.breakColor : settings.pomodoro.workColor,
        4000,
        'pulse'
      );
    }
    updatePomodoroUI();
  }

  let framePixels: RGB[];
  const in3D=settings.activeMode==='stage'&&!plan.open;
  const showClock=in3D&&!!score;
  if(stagePosition.hidden===showClock)stagePosition.hidden=!showClock;
  if(showClock&&score&&now-stageClockMs>50){
    stageClockMs=now;
    stageSeek.hidden=!music.canSeek;
    if(!stageSeek.matches(':active'))stageSeek.value=String(score.progress);
    stageClock.textContent=music.positionLabel;
    stageCue.textContent=score.cue;
    stagePause.textContent=music.playing?'Pause':'Play';
  }
  if(in3D&&(!settings.isPowerOn||sunriseStartMs!==null||isHwTestActive))designer.paint([],t,0,0);

  if (!settings.isPowerOn) {
    framePixels = new Array<RGB>(settings.ledCount).fill([0, 0, 0]);
    activeSceneTitle.textContent = '⏻ Lights Off (Standby)';
    playlistCurrentNum.textContent = 'Power Off';
    playlistProgressBar.style.width = '0%';
  } else if (sunriseStartMs !== null) {
    const progress = Math.min(1, (now - sunriseStartMs) / Math.max(1000, sunriseDurationMs));
    framePixels = renderSunriseFrame(settings.ledCount, progress, t);
    activeSceneTitle.textContent = `🌅 Sunrise Wake-Up Ramp (${Math.round(progress * 100)}%)`;
    playlistCurrentNum.textContent = 'Circadian Sunrise';
    playlistProgressBar.style.width = `${progress * 100}%`;
    if (progress >= 1) {
      sunriseStartMs = null;
      previewSunriseBtn.textContent = '🌅 Preview Sunrise Ramp';
    }
  } else if (isHwTestActive) {
    const testRes = renderHardwareTestFrame(settings.ledCount, (now - hwTestStartTime) * 0.001);
    framePixels = testRes.pixels;
    activeSceneTitle.textContent = testRes.label;
    playlistCurrentNum.textContent = 'Diagnostic Mode';
    playlistProgressBar.style.width = '100%';
  } else if(score&&(settings.activeMode==='audio'||in3D)){
    framePixels=in3D?designer.paint(score.rendered,music.playhead,effectiveBrightness,settings.ledCount,score.frame.aim):score.pixels;
    activeSceneTitle.textContent=score.title;
    playlistCurrentNum.textContent=score.cue;
    playlistProgressBar.style.width=`${score.progress*100}%`;
  } else if (settings.activeMode === 'playlist') {
    const res = engine.renderPlaylist(t, settings.sceneDuration, settings.crossfadeDuration, shuffledOrder);
    framePixels = res.pixels;
    activeSceneTitle.textContent = res.currentScene.name;
    playlistProgressBar.style.width = `${res.sceneProgress * 100}%`;
    playlistCurrentNum.textContent = `Scene ${res.sceneIdx + 1} of ${res.totalScenes}`;
  } else if (settings.activeMode === 'scene') {
    framePixels = engine.renderScene(settings.selectedSceneId, t);
    const found = SCENE_METADATA.find((s) => s.id === settings.selectedSceneId);
    if (found) {
      activeSceneTitle.textContent = found.name;
      const sceneIdx = gallery.findIndex(s=>s.id===settings.selectedSceneId);
      playlistCurrentNum.textContent=sceneIdx===-1?'Outside filter':`Scene ${sceneIdx+1} of ${gallery.length}`;
      playlistProgressBar.style.width = '100%';
    }
  } else if (settings.activeMode === 'solid') {
    if (settings.gradient.enabled) {
      framePixels = renderGradientFrame(settings.ledCount, t, settings.gradient);
      activeSceneTitle.textContent = `🌈 Gradient Studio (${settings.gradient.motion})`;
      playlistCurrentNum.textContent = `${settings.gradient.stops.length}-Stop Gradient`;
    } else {
      const rgb = hexToRgb(settings.solidColor);
      framePixels = new Array<RGB>(settings.ledCount).fill(rgb);
      activeSceneTitle.textContent = `Static Color: ${settings.solidColor.toUpperCase()}`;
      playlistCurrentNum.textContent = 'Solid Color Mode';
    }
    playlistProgressBar.style.width = '100%';
  } else if (settings.activeMode === 'zones') {
    framePixels = renderChainZonesFrame(settings.chainSegments);
    const activeZ = settings.chainSegments.filter((s) => s.enabled).length;
    activeSceneTitle.textContent = `🧩 Daisy-Chain Zones (${activeZ}/${settings.chainSegments.length} Active)`;
    playlistCurrentNum.textContent = `${settings.chainSegments.length} Mixed Segments`;
    playlistProgressBar.style.width = '100%';
  } else if (in3D) {
    if(designer.sourceMode==='scene'&&aiCuePlaying&&activeAiCueSheet&&audioAnalysis.active){
      const {cueIndex}=selectActiveAiCue(activeAiCueSheet,(now-aiCueStartMs)/1000,audioAnalysis.songSection,audioAnalysis.beatCount);
      if(cueIndex!==aiLastAppliedCueIdx)applyAiCueIndex(activeAiCueSheet,cueIndex);
    }
    const holiday=designer.sourceMode==='holiday';
    const fixtures=designer.fixtures;
    const base=holiday?[]:audioAnalysis.active&&designer.sourceMode==='scene'?
      modularConcertEngine.render(settings.ledCount,settings.concertRig,audioAnalysis,t,settings.chainSegments.map(s=>s.ledCount)).pixels:
      engine.renderScene(settings.selectedSceneId,t);
    const res=holiday?renderHolidayDesignOnStage(fixtures,activeHolidayDesign,t):
      renderStageFixtures(fixtures,base,audioAnalysis,settings.concertRig,aiActiveStageGroups,t);
    framePixels=designer.paint(res.rendered,t,effectiveBrightness,settings.ledCount);
    activeSceneTitle.textContent=holiday?activeHolidayDesign.name:designer.sourceMode==='color'?'Fixture colors':
      audioAnalysis.active?'Classic audio':SCENE_METADATA.find(s=>s.id===settings.selectedSceneId)?.name??'Scene';
    playlistCurrentNum.textContent=designer.name;
  } else if (settings.activeMode === 'stage') {
    if (settings.stageLayout.stageSource === 'holiday') {
      const holRes = renderHolidayDesignOnStage(settings.stageLayout.fixtures, activeHolidayDesign, t);
      stageCanvas.render(holRes.rendered, effectiveBrightness, settings.stageLayout.presetName);
      if (settings.stageLayout.useSpatialMapping && holRes.primaryPixels.length > 0) {
        // Resample smoothly across all physical LEDs so every strip/segment glows in sync with the house design!
        const src = holRes.primaryPixels;
        framePixels = Array.from({ length: settings.ledCount }, (_, i) => {
          const idx = Math.min(src.length - 1, Math.floor((i / Math.max(1, settings.ledCount)) * src.length));
          return src[idx];
        });
      } else {
        framePixels = engine.renderScene(settings.selectedSceneId, t);
      }
      activeSceneTitle.textContent = `${activeHolidayDesign.name}`;
      playlistCurrentNum.textContent = `${activeHolidayDesign.holidayTag} • ${settings.stageLayout.fixtures.length} Zones`;
      playlistProgressBar.style.width = '100%';
    } else {
      if (aiCuePlaying && activeAiCueSheet) {
        const elapsedSec = (now - aiCueStartMs) * 0.001;
        const { cueIndex } = selectActiveAiCue(
          activeAiCueSheet,
          elapsedSec,
          audioAnalysis.active ? audioAnalysis.songSection : undefined,
          audioAnalysis.beatCount
        );
        if (cueIndex !== aiLastAppliedCueIdx) {
          applyAiCueIndex(activeAiCueSheet, cueIndex);
        }
      }
      // Drive the 2D Stage Designer from live Red Rocks concert engine when audio is running, or current scene!
      const effectiveRigCfg =
        aiCuePlaying && activeAiCueSheet ? { ...settings.concertRig, autoEvolve: false } : settings.concertRig;
      const baseStagePixels = audioAnalysis.active
        ? modularConcertEngine.render(
            settings.ledCount,
            effectiveRigCfg,
            audioAnalysis,
            t,
            settings.chainSegments.map((s) => s.ledCount)
          ).pixels
        : engine.renderScene(settings.selectedSceneId, t);
      const stageRes = renderStageFixtures(
        settings.stageLayout.fixtures,
        baseStagePixels,
        audioAnalysis,
        settings.concertRig,
        aiActiveStageGroups,
        t
      );
      stageCanvas.render(stageRes.rendered, effectiveBrightness, settings.stageLayout.presetName);
      framePixels =
        settings.stageLayout.useSpatialMapping && stageRes.primaryPixels.length > 0
          ? Array.from({ length: settings.ledCount }, (_, i) => {
              const src = stageRes.primaryPixels;
              const idx = Math.min(src.length - 1, Math.floor((i / Math.max(1, settings.ledCount)) * src.length));
              return src[idx];
            })
          : baseStagePixels;
      activeSceneTitle.textContent = `🏟️ 2D Stage & House Designer (${settings.stageLayout.fixtures.length} Fixtures)`;
      playlistCurrentNum.textContent = settings.stageLayout.useSpatialMapping ? '2D Spatial Live' : '2D Pre-Viz';
      playlistProgressBar.style.width = '100%';
    }
  } else if (settings.activeMode === 'painter') {
    ensurePainterPixelsLength();
    framePixels = renderPainterFrame(
      settings.painterPixels,
      settings.ledCount,
      settings.painterMotion,
      settings.painterSpeed,
      t
    );
    activeSceneTitle.textContent = `🖌️ Pixel Painter (${settings.painterMotion})`;
    playlistCurrentNum.textContent = 'Click & drag above to paint';
    playlistProgressBar.style.width = '100%';
  } else if (settings.activeMode === 'telemetry') {
    framePixels = renderTelemetryFrame(
      settings.ledCount,
      telemetrySnapshot,
      t,
      Math.max(1, settings.chainSegments.length),
      settings.telemetryCpuStrips
    );
    activeSceneTitle.textContent = `🌡️ CPU ${Math.round(telemetrySnapshot.cpuLoad)}% • GPU ${Math.round(telemetrySnapshot.gpuTemp)}°C`;
    playlistCurrentNum.textContent = telemetrySnapshot.live ? 'Live PC Telemetry' : 'Demo Telemetry';
    playlistProgressBar.style.width = `${Math.min(100, Math.max(0, telemetrySnapshot.gpuLoad))}%`;
  } else if (settings.activeMode === 'focus') {
    const totalSec = Math.max(
      1,
      (pomoPhase === 'work' ? settings.pomodoro.workMinutes : settings.pomodoro.breakMinutes) * 60
    );
    const elapsedProg = Math.max(0, Math.min(1, 1 - pomoRemainingSec / totalSec));
    framePixels = renderPomodoroFrame(settings.ledCount, pomoPhase, elapsedProg, settings.pomodoro, t);
    activeSceneTitle.textContent = `🍅 Pomodoro ${pomoPhase === 'work' ? 'Focus' : 'Break'} (${pomoTimerDisplay.textContent})`;
    playlistCurrentNum.textContent = pomoRunning ? 'Timer Running' : 'Timer Paused';
    playlistProgressBar.style.width = `${(1 - elapsedProg) * 100}%`;
  } else if (settings.activeMode === 'screen') {
    framePixels = screenDriver.sampleFrame(settings.ledCount, settings.screenSmoothing, settings.fourSidedMonitor);
    activeSceneTitle.textContent = '🖥️ Screen Edge Ambilight Mirroring';
    playlistCurrentNum.textContent = settings.fourSidedMonitor ? '4-Sided Screen Mirror' : '3-Sided Screen Mirror';
    playlistProgressBar.style.width = '100%';
  } else if (settings.activeMode === 'audio') {
    const segLengths = settings.chainSegments.map((s) => s.ledCount);
    // Advance AI Song Cue Sheet Timeline locked to live song sections with Bar-1 Phrase Quantization!
    let activeAiCueLabel = '';
    if (aiCuePlaying && activeAiCueSheet) {
      const elapsedSec = (now - aiCueStartMs) * 0.001;
      const { cue, cueIndex } = selectActiveAiCue(
        activeAiCueSheet,
        elapsedSec,
        audioAnalysis.active ? audioAnalysis.songSection : undefined,
        audioAnalysis.beatCount
      );
      if (cueIndex !== aiLastAppliedCueIdx) {
        const immediate =
          !audioAnalysis.active ||
          cue.section === 'drop' ||
          cue.section === 'build' ||
          (audioAnalysis.barBeat ?? 0) === 0;
        if (immediate) {
          applyAiCueIndex(activeAiCueSheet, cueIndex);
        } else {
          if (aiPendingCueIdx !== cueIndex) {
            aiPendingCueIdx = cueIndex;
            aiPendingSinceMs = now;
          } else if (now - aiPendingSinceMs >= 850) {
            applyAiCueIndex(activeAiCueSheet, cueIndex);
          }
        }
      }
      const shownCue = activeAiCueSheet.cues[aiLastAppliedCueIdx] || cue;
      activeAiCueLabel = `${shownCue.section.toUpperCase()}: ${shownCue.label}`;
    }
    if (settings.audioStyle === 'redrocks') {
      const effectiveRigCfg =
        aiCuePlaying && activeAiCueSheet ? { ...settings.concertRig, autoEvolve: false } : settings.concertRig;
      const rigRes = modularConcertEngine.render(
        settings.ledCount,
        effectiveRigCfg,
        audioAnalysis,
        t,
        segLengths
      );
      framePixels = rigRes.pixels;
      if (rigRes.mutatedConfig && !(aiCuePlaying && activeAiCueSheet)) {
        modularConcertEngine.triggerCrossfade(prevGradedFrame);
        settings.concertRig = rigRes.mutatedConfig;
        syncConcertRigUI();
        saveSettings();
      }
      const palMeta = CONCERT_PALETTES.find((p) => p.id === settings.concertRig.palette) || CONCERT_PALETTES[0];
      const phMeta = CONCERT_PHASERS.find((p) => p.id === settings.concertRig.phaser) || CONCERT_PHASERS[0];
      const symMeta = CONCERT_SYMMETRIES.find((s) => s.id === settings.concertRig.symmetry) || CONCERT_SYMMETRIES[0];
      if (aiCuePlaying && activeAiCueSheet && activeAiCueLabel) {
        const songName = activeAiCueSheet.artist
          ? `${activeAiCueSheet.artist} — ${activeAiCueSheet.trackTitle}`
          : activeAiCueSheet.trackTitle;
        activeSceneTitle.textContent = `🤖 ${songName} • [${activeAiCueLabel}]`;
        playlistCurrentNum.textContent = `${palMeta.name} • ${phMeta.name} • ${audioAnalysis.bpmEstimate} BPM`;
      } else {
        activeSceneTitle.textContent = `⛰️ ${palMeta.name} • ${phMeta.name}`;
        playlistCurrentNum.textContent = `${symMeta.name} • ${audioAnalysis.bpmEstimate} BPM`;
      }
      playlistProgressBar.style.width = `${Math.round(audioAnalysis.overall * 100)}%`;
    } else if (settings.audioStyle === 'concert') {
      const concertRes = concertMusicEngine.render(
        settings.ledCount,
        settings.musicRoutine,
        audioAnalysis,
        t,
        segLengths,
        settings.sceneDuration
      );
      framePixels = concertRes.pixels;
      activeSceneTitle.textContent = `🎧 ${concertRes.activeRoutine.name}`;
      playlistCurrentNum.textContent =
        settings.musicRoutine === 'auto'
          ? `Concert Auto-Show (${concertRes.activeRoutine.tag})`
          : `Concert Locked (${concertRes.activeRoutine.tag})`;
      playlistProgressBar.style.width = `${Math.round(audioAnalysis.overall * 100)}%`;
    } else {
      framePixels = audioDriver.sampleFrame(
        settings.ledCount,
        settings.audioSensitivity,
        t,
        settings.audioStyle,
        segLengths
      );
      activeSceneTitle.textContent = '🎵 Sound & Music Reactive Visualizer';
      playlistCurrentNum.textContent = `Audio Reactive (${settings.audioStyle})`;
      playlistProgressBar.style.width = '100%';
    }
  } else {
    framePixels = new Array<RGB>(settings.ledCount).fill([0, 0, 0]);
  }

  // 0. Apply Heterogeneous Daisy-Chain Topology across animated modes
  if (
    settings.isPowerOn &&
    settings.activeMode !== 'zones' &&
    settings.activeMode !== 'painter' &&
    settings.applyChainToAllModes &&
    settings.chainSegments.length > 0
  ) {
    framePixels = applyChainTopology(framePixels, settings.chainSegments);
  }

  // 0.5 Global Color Grading (Hue Shift, Saturation/Pastel, Temporal Smoothing) & Beat-Sync FX Overlay
  if (settings.isPowerOn) {
    framePixels = applyPostProcessing(framePixels, prevGradedFrame, settings.colorGrading, 0);
    if (settings.beatPulseOverlay && settings.activeMode !== 'audio' && audioAnalysis.active) {
      framePixels = beatOverlayProcessor.applyOverlay(
        framePixels,
        settings.beatOverlayMode,
        audioAnalysis,
        t,
        delta
      );
    }
    prevGradedFrame = framePixels;

    // Non-destructive Webhook / Pomodoro Alert Overlay
    if (activeAlert) {
      if (now - activeAlert.startedAtMs >= activeAlert.durationMs) {
        activeAlert = null;
      } else {
        framePixels = applyAlertOverlay(framePixels, activeAlert, now);
      }
    }
  } else {
    prevGradedFrame = null;
  }

  // 1. Power limiter estimate & Virtual Simulator Canvas
  const pScale = computePowerLimitScale(framePixels, effectiveBrightness, settings.maxCurrentMa, settings.whiteBalance);
  const limitedBrightness = effectiveBrightness * pScale;
  if (frameCount === 1) {
    const estMa = estimateFrameCurrentMa(framePixels, limitedBrightness, settings.whiteBalance);
    const estAmps = (estMa / 1000).toFixed(2);
    powerDrawBadge.textContent = pScale < 0.99 ? `⚡${estAmps}A (Cap)` : `~${estAmps}A`;
  }

  const previewPixels = remapStripPixels(framePixels, settings.reverseStrip, settings.startOffset).map(([r, g, b]) => {
    let pr = r * settings.whiteBalance[0];
    let pg = g * settings.whiteBalance[1];
    let pb = b * settings.whiteBalance[2];
    if (settings.dimToWarm) {
      [pr, pg, pb] = applyDimToWarm(pr, pg, pb, limitedBrightness);
    }
    return [pr, pg, pb] as RGB;
  });
  if(!in3D)virtualStrip.render(previewPixels, limitedBrightness, isPaused && ['scene','playlist'].includes(settings.activeMode));

  // 2. Stream to Active Physical Hardware Backend (with CIE 1931, Dim-to-Warm, Spatial Dithering & mixed-chipset orders)
  const perPixelColorOrders = buildPerPixelColorOrders(settings.chainSegments, settings.colorOrder);
  const hwOpts = {
    perPixelColorOrders,
    dimmingCurve: settings.dimmingCurve,
    gammaValue: settings.gammaValue,
    dimToWarm: settings.dimToWarm,
    spatialDither: settings.spatialDither,
    maxCurrentMa: settings.maxCurrentMa,
    whiteBalance: settings.whiteBalance,
    reverse: settings.reverseStrip,
    startOffset: settings.startOffset,
  };

  if (webHidDriver.getStatus() === 'connected') {
    webHidDriver.sendFrame(framePixels, effectiveBrightness, settings.colorOrder, settings.applyGamma, hwOpts);
  } else if (asusHidDriver.getStatus() === 'connected') {
    asusHidDriver.sendFrame(framePixels, effectiveBrightness, settings.colorOrder, settings.applyGamma, hwOpts);
  } else if (serialDriver.getStatus() === 'connected') {
    serialDriver.sendFrame(framePixels, effectiveBrightness, settings.colorOrder, settings.applyGamma, hwOpts);
  } else if (wledDriver.getStatus() === 'connected') {
    wledDriver.sendFrame(framePixels, effectiveBrightness, settings.colorOrder, settings.applyGamma, hwOpts);
  } else if (bridgeDriver.getStatus() === 'connected') {
    bridgeDriver.sendFrame(framePixels, effectiveBrightness, settings.colorOrder, settings.applyGamma, hwOpts);
  }
}

const plan=document.getElementById('plan-tools') as HTMLDetailsElement;
const musicHost=document.getElementById('classic-music')!;
function refreshDesignerSource(){
  designer.setSource(music.active?'music':settings.stageLayout.stageSource==='holiday'?'holiday':
    settings.stageLayout.stageSource==='color'?'color':'scene');
}
function holidayChoices(){
  return [...savedHolidayDesigns,...HOLIDAY_DESIGNS,activeHolidayDesign];
}
const designer:Designer=new Designer({
  original:()=>settings.stageLayout.fixtures,
  choices:()=>Object.fromEntries((settings.stageLayout.stageSource==='holiday'?holidayChoices():SCENE_METADATA).map(s=>[s.id,s.name])),
  lookId:()=>settings.stageLayout.stageSource==='holiday'?activeHolidayDesign.id:settings.selectedSceneId,
  look:id=>{
    if(settings.stageLayout.stageSource==='holiday'){
      const look=holidayChoices().find(l=>l.id===id);
      if(look)selectHolidayDesign(look);
    }else{
      settings.selectedSceneId=id;engine.restart();simulatedTime=0;
      renderSceneCards();saveSettings();
    }
  },
  source:source=>{
    if(source==='music'){
      if(audioDriver.getRunning())audioDriver.stop();
      music.setStage(true);music.preview();setMode('audio');
      return;
    }
    if(music.active)music.stop();
    if(audioDriver.getRunning())audioDriver.stop();
    settings.stageLayout.stageSource=source==='holiday'?'holiday':source==='color'?'color':'auto';
    syncStageSourceUI();refreshDesignerSource();renderHolidayGallery();saveSettings();
  }
});
const music:ClassicMusic=new ClassicMusic(musicHost,()=>({
  ...settings,stageLayout:{...settings.stageLayout,fixtures:designer.fixtures}
}),()=>{
  if(audioDriver.getRunning())audioDriver.stop();
  isPaused=false;isHwTestActive=false;updateHwTestButton();
  if(settings.activeMode!=='audio')setMode('audio');
});
plan.addEventListener('toggle',()=>{
  if(plan.open&&music.active)music.stop();
  document.getElementById('designer')!.hidden=plan.open;
  void designer.show(settings.activeMode==='stage'&&!plan.open);
  if(plan.open)requestAnimationFrame(()=>stageCanvas.resize());
  else refreshDesignerSource();
});
const stagePosition=document.getElementById('d-position')!;
const stageSeek=document.getElementById('d-seek') as HTMLInputElement;
const stageClock=document.getElementById('d-clock')!;
const stageCue=document.getElementById('d-cue')!;
const stagePause=document.getElementById('d-pause')!;
let stageClockMs=-Infinity;
stagePause.onclick=()=>void music.playPause();
stageSeek.oninput=()=>music.seekFraction(+stageSeek.value);
const legacy=document.getElementById('legacy-controls') as HTMLDetailsElement;
legacy.addEventListener('toggle',()=>{
  if(legacy.open&&music.active)music.stop();
  if(!legacy.open&&settings.activeMode==='audio'&&!audioDriver.getRunning()&&!music.active)music.preview();
});
document.getElementById('to-designer')!.onclick=async()=>{
  if(audioDriver.getRunning())audioDriver.stop();
  music.setStage(true);
  if(!music.active)await music.playPause();
  plan.open=false;
  setMode('stage');window.scrollTo(0,0);
};
window.addEventListener('hashchange',()=>{if(route[location.hash])setMode(route[location.hash])});
window.addEventListener('pagehide',e=>{if(!e.persisted){designer.dispose();music.dispose()}});
initUI();
if(study && settings.activeMode==='stage' && !plan.open){
  const t=Number(new URLSearchParams(location.search).get('at'));
  music.rehearse(concertStudy(study),Number.isFinite(t)?t:0);
  refreshDesignerSource();
}
requestAnimationFrame(animate);

// Register Offline-First PWA Service Worker so the app works without internet after first visit
if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost')) {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      const cacheCurrentBundles = () => {
        const urls: string[] = [window.location.href];
        document.querySelectorAll('script[src], link[rel="stylesheet"][href]').forEach((el) => {
          const raw = el.getAttribute('src') || el.getAttribute('href');
          if (raw) {
            try {
              const abs = new URL(raw, window.location.href);
              if (abs.origin === window.location.origin) urls.push(abs.href);
            } catch {
              // ignore invalid URL
            }
          }
        });
        const target = reg.active || navigator.serviceWorker.controller;
        target?.postMessage({ type: 'CACHE_ASSETS', urls });
        document.getElementById('offlineReadyBadge')?.classList.remove('hidden');
      };

      if (reg.active) {
        cacheCurrentBundles();
      } else {
        navigator.serviceWorker.ready.then(cacheCurrentBundles);
      }
    } catch {
      // ignore SW registration failure in restricted contexts
    }
  });
}
