export type RGB = [number, number, number]; // 0.0 to 1.0

export type AppMode = 'playlist' | 'scene' | 'solid' | 'zones' | 'painter' | 'screen' | 'audio' | 'telemetry' | 'focus';

export type AudioVisualizerStyle = 'concert' | 'spectrum' | 'wave' | 'vu' | 'bands';

export type BeatOverlayMode = 'pump' | 'kinetic' | 'shockwave' | 'sparkle';

export type MusicRoutineId =
  | 'auto'
  | 'stack5'
  | 'shockwave_arena'
  | 'concert_lasers'
  | 'firework_beats'
  | 'liquid_plasma'
  | 'bass_clash'
  | 'synthwave_eq'
  | 'lofi_candle';

export interface AudioAnalysisFrame {
  active: boolean;
  bass: number; // 0..1 AGC-normalized bass energy
  mid: number; // 0..1 AGC-normalized mid/vocal energy
  treble: number; // 0..1 AGC-normalized treble/hi-hat energy
  bands5: [number, number, number, number, number]; // Sub, Kick, Synth, Vocals, Air
  kickOnset: number; // 0..1 sharp kick drum transient
  snareOnset: number; // 0..1 sharp snare/clap transient
  hihatOnset: number; // 0..1 sharp hi-hat/sparkle transient
  overall: number; // 0..1 overall loudness
}

export type PreviewLayout = 'strips' | 'monitor' | 'strip';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export type HardwareBackend = 'webhid-msi' | 'webhid-asus' | 'serial' | 'wled' | 'bridge';

export type SerialProtocol = 'adalight' | 'tpm2';

export type ColorOrder = 'RGB' | 'GRB' | 'BGR' | 'BRG' | 'RBG' | 'GBR' | 'GRBW' | 'RGBW';

export type DimmingCurve = 'cie1931' | 'gamma' | 'linear';

export type LedChipsetId = 'standard_rgb' | 'ws2812b' | 'sk6812_rgbw' | 'ws2811_12v' | 'ws2815' | 'apa102';

export type MsiHeaderId = 'jargb1' | 'jargb2' | 'jargb3' | 'jaf';

export type GradientMotion = 'static' | 'flow' | 'breathe' | 'chase' | 'mirror';

export interface GradientConfig {
  enabled: boolean;
  stops: string[]; // 2 to 4 hex colors
  motion: GradientMotion;
  speed: number; // 0.2 to 3.0
}

export type SegmentFlowMode = 'chain' | 'mirror' | 'mirror-rev';

export interface StripZone {
  id: number;
  name: string;
  color: string; // hex
  brightness: number; // 0.0 to 1.0
  enabled: boolean;
}

export interface ChainSegment {
  id: string;
  name: string;
  ledCount: number; // 1..300 LEDs per segment in the daisy chain
  flowMode: SegmentFlowMode; // 'chain' = continuous flow, 'mirror' = full show mirrored, 'mirror-rev' = mirrored + flipped
  reverse: boolean; // Flip physical direction of just this segment
  brightness: number; // Per-segment brightness trim (0.05..1.0)
  colorOrder: 'inherit' | ColorOrder; // Override wire color order for mixed-chipset daisy chains
  enabled: boolean; // Mute/hide segment (e.g. hidden cable-routing LEDs)
  zoneColor: string; // Independent color used in Multi-Zone Painter mode
}

export type PainterMotion = 'static' | 'scroll' | 'breathe' | 'twinkle' | 'mirror';

export interface ColorGradingConfig {
  hueShift: number; // -180 to +180 degrees
  saturation: number; // 0.0 (grayscale) to 1.5 (vivid), <0.7 = soft pastel
  temporalSmoothing: number; // 0.0 (instant) to 0.85 (creamy smooth motion)
}

export interface CustomPattern {
  id: string;
  name: string;
  pixels: string[]; // hex color per LED
  motion: PainterMotion;
  speed: number;
}

export type ScheduleAction =
  | 'playlist'
  | 'soothing'
  | 'theatrical'
  | 'circadian'
  | 'sunrise'
  | 'power_off';

export interface ScheduleRule {
  id: string;
  enabled: boolean;
  time: string; // "HH:MM" 24-hour
  label: string;
  action: ScheduleAction;
  brightness?: number;
  dimToWarm?: boolean;
}

export interface PomodoroConfig {
  workMinutes: number;
  breakMinutes: number;
  workColor: string;
  breakColor: string;
}

export interface PcTelemetrySnapshot {
  cpuLoad: number; // 0..100
  gpuLoad: number; // 0..100
  gpuTemp: number; // Celsius
  ramLoad: number; // 0..100
  gpuName: string;
  live: boolean;
}

export interface AlertOverlay {
  color: string;
  startedAtMs: number;
  durationMs: number;
  style: 'pulse' | 'flash' | 'wipe';
}

export interface UserProfile {
  id: string;
  name: string;
  savedAt: string;
  settings: Partial<AppSettings>;
}

export interface SceneMeta {
  id: string;
  name: string;
  category: 'theatrical' | 'soothing' | 'retro-game' | 'arcade-action' | 'cosmic-physics' | 'ambient-flow';
  defaultDuration: number; // in seconds
  description: string;
  badge?: string;
}

export interface AppSettings {
  ledCount: number;
  stripSegments: number; // e.g. 4 strips x 24 LEDs = 96 LEDs
  brightness: number; // 0.0 to 1.0
  isPowerOn: boolean;
  animationSpeed: number; // 0.25 to 2.5
  baudRate: number;
  serialProtocol: SerialProtocol;
  chipset: LedChipsetId;
  colorOrder: ColorOrder;
  applyGamma: boolean;
  dimmingCurve: DimmingCurve;
  gammaValue: number; // 1.0 to 2.8
  dimToWarm: boolean; // Disney/Broadway incandescent red-shift when dimming
  spatialDither: boolean; // Sub-bit error diffusion for smooth low-end fades
  kelvin: number; // 1800K to 9000K blackbody color temperature
  maxCurrentMa: number; // 0 = unlimited, else safe mA cap (e.g. 3000 for JARGB_V2)
  sceneDuration: number; // default per scene in playlist
  crossfadeDuration: number;
  shufflePlaylist: boolean;
  enabledScenes: string[]; // empty means all 23 enabled
  favoriteScenes: string[];
  selectedSceneId: string;
  activeMode: AppMode;
  solidColor: string; // hex
  gradient: GradientConfig;
  zones: StripZone[];
  chainSegments: ChainSegment[];
  applyChainToAllModes: boolean;
  screenCaptureFps: number;
  screenSmoothing: number; // EMA alpha (0.1 = ultra smooth, 1.0 = raw instant)
  fourSidedMonitor: boolean;
  audioSensitivity: number;
  audioStyle: AudioVisualizerStyle;
  previewLayout: PreviewLayout;
  reverseStrip: boolean;
  startOffset: number;
  whiteBalance: [number, number, number];
  hardwareBackend: HardwareBackend;
  autoReconnect: boolean;
  msiHeader: MsiHeaderId;
  asusChannel: number; // 0, 1, 2 for ASUS Aura Gen2 ARGB headers
  wledHost: string; // e.g. 192.168.1.50 or wled.local
  bridgeUrl: string;
  colorGrading: ColorGradingConfig;
  beatPulseOverlay: boolean;
  beatOverlayMode: BeatOverlayMode;
  musicRoutine: MusicRoutineId;
  scheduleEnabled: boolean;
  scheduleRules: ScheduleRule[];
  painterMotion: PainterMotion;
  painterSpeed: number;
  painterPixels: string[];
  pomodoro: PomodoroConfig;
  telemetryCpuStrips: number; // how many strips mapped to CPU (rest to GPU)
}
