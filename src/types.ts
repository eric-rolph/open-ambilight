export type RGB = [number, number, number]; // 0.0 to 1.0

export type AppMode = 'playlist' | 'scene' | 'solid' | 'zones' | 'screen' | 'audio';

export type AudioVisualizerStyle = 'spectrum' | 'wave' | 'vu';

export type PreviewLayout = 'strips' | 'monitor' | 'strip';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export type HardwareBackend = 'webhid-msi' | 'webhid-asus' | 'serial' | 'wled' | 'bridge';

export type SerialProtocol = 'adalight' | 'tpm2';

export type ColorOrder = 'RGB' | 'GRB' | 'BGR' | 'BRG' | 'RBG' | 'GBR' | 'GRBW' | 'RGBW';

export type LedChipsetId = 'standard_rgb' | 'ws2812b' | 'sk6812_rgbw' | 'ws2811_12v' | 'ws2815' | 'apa102';

export type MsiHeaderId = 'jargb1' | 'jargb2' | 'jargb3' | 'jaf';

export type GradientMotion = 'static' | 'flow' | 'breathe' | 'chase' | 'mirror';

export interface GradientConfig {
  enabled: boolean;
  stops: string[]; // 2 to 4 hex colors
  motion: GradientMotion;
  speed: number; // 0.2 to 3.0
}

export interface StripZone {
  id: number;
  name: string;
  color: string; // hex
  brightness: number; // 0.0 to 1.0
  enabled: boolean;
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
  category: 'retro-game' | 'arcade-action' | 'cosmic-physics' | 'ambient-flow';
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
  gammaValue: number; // 1.0 to 2.8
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
  msiHeader: MsiHeaderId;
  asusChannel: number; // 0, 1, 2 for ASUS Aura Gen2 ARGB headers
  wledHost: string; // e.g. 192.168.1.50 or wled.local
  bridgeUrl: string;
}
