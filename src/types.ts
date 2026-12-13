export type RGB = [number, number, number]; // 0.0 to 1.0

export type AppMode = 'playlist' | 'scene' | 'solid' | 'zones' | 'stage' | 'painter' | 'screen' | 'audio' | 'telemetry' | 'focus';

export type UiExperienceMode = 'pro' | 'simple';

export type AudioVisualizerStyle = 'redrocks' | 'concert' | 'spectrum' | 'wave' | 'vu' | 'bands';

export type BeatOverlayMode = 'pump' | 'kinetic' | 'shockwave' | 'sparkle';

export type SongSection = 'breakdown' | 'verse' | 'build' | 'drop';

export type MusicGenreProfile =
  | 'auto'
  | 'edm_redrocks'
  | 'house_club'
  | 'dnb_dubstep'
  | 'rock_metal'
  | 'hiphop_trap'
  | 'synthwave_pop'
  | 'classical_cinematic'
  | 'lofi_acoustic';

export type ConcertPaletteId =
  | 'red_rocks'
  | 'cyber_laser'
  | 'odesza_gold'
  | 'bass_temple'
  | 'blood_tungsten'
  | 'outrun_neon'
  | 'arctic_beam'
  | 'molten_solar'
  | 'emerald_forest'
  | 'royal_velvet'
  | 'acoustic_hearth'
  | 'festival_prism';

export type ConcertWashId =
  | 'canyon_wash'
  | 'bass_horizon'
  | 'velvet_void'
  | 'liquid_plasma'
  | 'eq_5band'
  | 'dual_stage'
  | 'ember_glow'
  | 'spectrum_curtain';

export type ConcertPhaserId =
  | 'squeeze_fanout'
  | 'moving_lasers'
  | 'kick_shockwave'
  | 'bpm_chase'
  | 'bass_clash'
  | 'firework_bursts'
  | 'color_bump'
  | 'vocal_ribbons'
  | 'melody_comet'
  | 'truss_rocket'
  | 'daft_matrix'
  | 'odesza_drumline'
  | 'laser_intersect'
  | 'vocal_followspot'
  | 'disco_marquee'
  | 'orchestral_swell'
  | 'dnb_razor_scan'
  | 'psychedelic_prism';

export type ConcertTextureId =
  | 'none'
  | 'champagne_glitter'
  | 'fairy_twinkle'
  | 'camera_pop_strobe'
  | 'club_dual_strobe'
  | 'hyper_strobe'
  | 'stutter_gate'
  | 'plasma_crackle'
  | 'mirror_ball'
  | 'meteor_rain'
  | 'warm_bokeh'
  | 'heartbeat_pulse';

export type CueTransitionStyle = 'snap_cut' | 'blackout_slam' | 'smooth_fade' | 'center_wipe';

export type ConcertAccentId =
  | 'none'
  | 'blinders'
  | 'hihat_starlight'
  | 'snare_strobe'
  | 'rim_flash'
  | 'strip_hop_strobe'
  | 'prism_kick'
  | 'pyro_cannon';

export type MatricksSymmetryId =
  | 'linear'
  | 'center_wings'
  | 'dual_wings'
  | 'per_strip'
  | 'odd_even_strips'
  | 'strip_cascade'
  | 'ping_pong'
  | 'center_out_strips';

export interface ConcertRigConfig {
  genre: MusicGenreProfile;
  palette: ConcertPaletteId;
  customPalette?: [string, string, string]; // Bespoke song-specific hex palette [primary, secondary, accent]
  wash: ConcertWashId;
  phaser: ConcertPhaserId;
  accent: ConcertAccentId;
  texture?: ConcertTextureId; // 6th orthogonal optical texture / sparkle / strobe layer
  symmetry: MatricksSymmetryId;
  transition?: CueTransitionStyle; // Musical cue transition style (snap_cut, blackout_slam, smooth_fade, center_wipe)
  sparkleDensity?: number; // 0..1 continuous Lighting DNA knob
  strobeIntensity?: number; // 0..1 continuous Lighting DNA knob
  contrast?: number; // 0..1 negative space / shadow contrast shaping
  motionSpeed?: number; // 0.25..2.5 continuous phaser speed multiplier
  trailDecay?: number; // 0..0.92 phosphor trail persistence (crisp vs dreamy)
  autoEvolve: boolean;
  evolveBeats: number; // e.g. 16 or 32 beats between automatic phrase evolutions
  useSectionDirector: boolean; // Verse -> Build Squeeze -> Micro-Blackout -> Drop Explosion
  negativeSpaceScaling: boolean; // Active Strip Scaling: 1 strip breakdown -> 5-tier build -> all 5 drop
  pitchSynesthesia: boolean; // Bend palette timbre with melodic spectral centroid
}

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
  songSection: SongSection;
  buildTension: number; // 0..1 rising pre-drop tension
  dropImpact: number; // 0..1 explosive drop release decay
  beatCount: number; // cumulative detected beat counter
  bpmEstimate: number; // 70..175 estimated BPM
  beatPhase?: number; // 0..1 PLL phase-locked beat grid position (0 = exact downbeat)
  barBeat?: number; // 0..3 current beat within a 4/4 musical bar
  barCount?: number; // cumulative 4-beat bar counter
  dominantPitch: number; // 0..1 log-scaled melodic peak frequency (130 Hz .. 3.2 kHz)
  spectralCentroid: number; // 0..1 overall timbre brightness (dark bass -> shimmering lead)
  silenceSec: number; // seconds of inter-track silence for smooth Track-End Afterglow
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

export type StageFixtureKind =
  | 'strip'
  | 'ring'
  | 'matrix'
  | 'arch'
  | 'spot'
  | 'moving_head'
  | 'gable'
  | 'window'
  | 'tree'
  | 'pathway';

export type StageGroupRole = 'center' | 'wings' | 'truss' | 'floor' | 'rim' | 'ambient';

export type HolidayMotionStyle =
  | 'twinkle'
  | 'icicle_drip'
  | 'barber_pole'
  | 'fireworks'
  | 'flicker_hearth'
  | 'aurora_wave'
  | 'lightning_storm'
  | 'architectural_pools'
  | 'parade_chase'
  | 'lantern_float';

export interface HolidayZoneRule {
  palette: string[];
  motion?: HolidayMotionStyle;
  brightness?: number;
  twinkle?: number;
}

export interface HolidayLightingDesign {
  id: string;
  name: string;
  holidayTag: string;
  category: 'winter' | 'autumn' | 'spring_summer' | 'cultural' | 'architectural' | 'custom';
  description: string;
  palette: string[];
  motion: HolidayMotionStyle;
  speed: number;
  twinkle: number;
  sparkleColor: string;
  zones?: Partial<Record<StageGroupRole, HolidayZoneRule>>;
  source?: AiProviderKind | 'preset';
  promptUsed?: string;
}

export type StageOutputTarget = 'primary' | 'wled' | 'ddp' | 'artnet' | 'sacn' | 'govee' | 'lifx' | 'ha';

export interface ProjectedFixture extends StageFixture {
  /** Designer-only projection in physical wiring order. Omitted from saved layouts. */
  projection?: {x:number;y:number}[];
  mount?: {pan:number;tilt:number;zoom:number;depth:number;optic?:'batten'|'hybrid'};
}
export interface StageFixture {
  id: string;
  name: string;
  kind: StageFixtureKind;
  group: StageGroupRole;
  ledCount: number;
  x: number; // 0..1 normalized stage X
  y: number; // 0..1 normalized stage Y
  width: number; // 0.04..0.9 normalized width/diameter
  height: number; // 0.04..0.5 normalized height
  rotation: number; // degrees -180..180
  outputTarget: StageOutputTarget;
  dmxUniverse: number;
  dmxChannel: number;
  enabled: boolean;
}

export interface StageLayoutConfig {
  presetName: string;
  useSpatialMapping: boolean;
  stageSource: 'auto' | 'holiday' | 'color';
  activeHolidayId: string;
  fixtures: StageFixture[];
}

export type AiProviderKind = 'cloudflare' | 'gemini' | 'groq' | 'openai_compat' | 'ollama' | 'offline';

export type AiCompactness = 'compact' | 'balanced' | 'rich';

export interface AiCueStep {
  atSec: number;
  section: SongSection;
  label: string;
  palette?: ConcertPaletteId;
  customPalette?: [string, string, string]; // Bespoke song-specific hex colors [primary, secondary, accent]
  wash: ConcertWashId;
  phaser: ConcertPhaserId;
  accent: ConcertAccentId;
  texture?: ConcertTextureId;
  symmetry: MatricksSymmetryId;
  transition?: CueTransitionStyle;
  sparkleDensity?: number;
  strobeIntensity?: number;
  contrast?: number;
  motionSpeed?: number;
  trailDecay?: number;
  groups?: StageGroupRole[];
}

export interface AiShowCueSheet {
  trackTitle: string;
  artist: string;
  genre: MusicGenreProfile;
  palette: ConcertPaletteId;
  customPalette?: [string, string, string];
  storyArc: string;
  bpm: number;
  cues: AiCueStep[];
  source: AiProviderKind;
}

export interface AiDirectorConfig {
  provider: AiProviderKind;
  cloudflareUrl: string;
  cloudflareModel: string;
  apiKey: string;
  customBaseUrl: string;
  customModel: string;
  ollamaUrl: string;
  ollamaModel: string;
  styleDirective: string;
  compactness: AiCompactness;
  customPromptTemplate: string;
  autoDetectSpotify: boolean;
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
  concertRig: ConcertRigConfig;
  scheduleEnabled: boolean;
  scheduleRules: ScheduleRule[];
  painterMotion: PainterMotion;
  painterSpeed: number;
  painterPixels: string[];
  pomodoro: PomodoroConfig;
  telemetryCpuStrips: number; // how many strips mapped to CPU (rest to GPU)
  uiMode: UiExperienceMode; // opens in 'pro' full-featured studio, toggleable to 'simple'
  stageLayout: StageLayoutConfig;
  aiDirector: AiDirectorConfig;
}
