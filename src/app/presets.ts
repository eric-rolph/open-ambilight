import { AppMode, AppSettings, RGB, SceneMeta } from '../types';
import { remapStripPixels } from '../driver/protocol';

export interface MoodPreset {
  name: string;
  hex: string;
}

export const MOOD_PRESETS: readonly MoodPreset[] = [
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

export const MODE_PANEL_IDS: Readonly<Record<AppMode, string>> = {
  playlist: 'panelPlaylist',
  scene: 'panelScene',
  solid: 'panelSolid',
  zones: 'panelZones',
  stage: 'panelStage',
  painter: 'panelPainter',
  screen: 'panelScreen',
  audio: 'panelAudio',
  telemetry: 'panelTelemetry',
  focus: 'panelFocus',
};

export interface PlaylistProgress {
  sceneIndex: number;
  progressRatio: number;
  totalCycle: number;
}

export function filterScenesByCategory(scenes: readonly SceneMeta[], category = 'all'): SceneMeta[] {
  if (category === 'all') {
    return [...scenes];
  }
  return scenes.filter((scene) => scene.category === category);
}

export function getModeHeroTitle(
  mode: AppMode,
  settings: Pick<AppSettings, 'solidColor' | 'selectedSceneId'>,
  scenes?: readonly SceneMeta[]
): string | null {
  if (mode === 'solid') {
    return `Static Solid Color: ${settings.solidColor.toUpperCase()}`;
  }
  if (mode === 'screen') {
    return '🖥️ Screen Edge Ambilight Mirroring';
  }
  if (mode === 'audio') {
    return '🎵 Sound & Music Reactive Visualizer';
  }
  if (mode === 'scene' && scenes) {
    const found = scenes.find((scene) => scene.id === settings.selectedSceneId);
    return found ? found.name : null;
  }
  return null;
}

export function computePlaylistProgress(
  simulatedTime: number,
  sceneDuration: number,
  sceneCount: number
): PlaylistProgress {
  if (sceneCount <= 0 || sceneDuration <= 0) {
    return { sceneIndex: 0, progressRatio: 0, totalCycle: 0 };
  }
  const totalCycle = sceneCount * sceneDuration;
  const normalizedTime = ((simulatedTime % totalCycle) + totalCycle) % totalCycle;
  const sceneIndex = Math.floor(normalizedTime / sceneDuration);
  const progressRatio = (normalizedTime % sceneDuration) / sceneDuration;
  return { sceneIndex, progressRatio, totalCycle };
}

export function stepPlaylistTime(
  simulatedTime: number,
  sceneDuration: number,
  sceneCount: number,
  delta: -1 | 1
): number {
  if (sceneCount <= 0 || sceneDuration <= 0) {
    return 0;
  }
  const { sceneIndex } = computePlaylistProgress(simulatedTime, sceneDuration, sceneCount);
  const nextIndex = (sceneIndex + delta + sceneCount) % sceneCount;
  return nextIndex * sceneDuration;
}

export function stepSelectedSceneId(
  currentSceneId: string,
  scenes: readonly SceneMeta[],
  delta: -1 | 1
): string {
  if (scenes.length === 0) {
    return currentSceneId;
  }
  const currentIndex = scenes.findIndex((scene) => scene.id === currentSceneId);
  const safeIndex = currentIndex >= 0 ? currentIndex : 0;
  const nextIndex = (safeIndex + delta + scenes.length) % scenes.length;
  return scenes[nextIndex].id;
}

export function applyPreviewCalibration(
  pixels: RGB[],
  reverseStrip: boolean,
  startOffset: number,
  whiteBalance: readonly [number, number, number]
): RGB[] {
  const [wbR, wbG, wbB] = whiteBalance;
  return remapStripPixels(pixels, reverseStrip, startOffset).map(
    ([r, g, b]) => [r * wbR, g * wbG, b * wbB] as RGB
  );
}
