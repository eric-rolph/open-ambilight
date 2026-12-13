import { studies } from '../studio/rockPlots';
import type { StageFixtureKind, StageGroupRole, StageOutputTarget } from '../types';

export const format = 'open-ambilight/scene-1' as const;
export const kinds = {
  house: 'Gable house',
  block: 'Building',
  window: 'Window',
  door: 'Door',
  tree: 'Tree',
  path: 'Path',
  stage: 'Stage deck',
  truss: 'Truss',
  rock: 'Sandstone',
  speaker: 'Speaker',
  light: 'Light',
};
export type Kind = keyof typeof kinds;

function spec(
  name: string,
  kind: StageFixtureKind,
  spacing: number,
  size: number,
  watts: number,
  group: StageGroupRole,
  zoom = 0,
) {
  const moving = kind === 'moving_head';
  return { name, kind, spacing, size, watts, group, zoom, beam: zoom > 0, moving, channels: moving ? 8 : 3 };
}
// Generic planning estimates per emitter. No device identity, connection
// credentials or physical control macros are included in these profiles.
export const profiles = {
  strip: spec('RGB pixel strip', 'strip', 1 / 30, 0.034, 0.24, 'center'),
  permanent: spec('Permanent eave lights · Govee style', 'strip', 0.5, 0.095, 1.15, 'rim'),
  string: spec('Festoon string', 'strip', 0.45, 0.115, 1.1, 'ambient'),
  icicle: spec('Icicle drops', 'strip', 0.089, 0.043, 0.12, 'rim'),
  rope: spec('Neon rope', 'strip', 0.055, 0.047, 0.33, 'rim'),
  batten: { ...spec('Tilting pixel batten', 'strip', 0.05, 0.075, 1.4, 'truss', 5), moving: true },
  hybrid: spec('Hybrid color panel', 'strip', 0.05, 0.09, 2.8, 'wings', 42),
  bar: spec('Pixel batten', 'strip', 0.065, 0.071, 1.35, 'truss'),
  panel: spec('LED video wall', 'matrix', 0.1, 0.08, 0.57, 'center'),
  arch: spec('Pixel arch', 'arch', 0.12, 0.065, 0.31, 'center'),
  ring: spec('Halo ring', 'ring', 0.09, 0.062, 0.34, 'center'),
  tree: spec('Spiral tree wrap', 'tree', 0.15, 0.072, 0.26, 'ambient'),
  pathway: spec('Garden stakes', 'pathway', 0.82, 0.13, 2.5, 'floor'),
  spot: spec('Profile spot', 'spot', 1, 0.24, 125, 'truss', 18),
  wash: spec('Wide wash', 'spot', 1, 0.29, 165, 'wings', 45),
  head: spec('Moving head', 'moving_head', 1, 0.33, 345, 'truss', 12),
  beam: spec('Narrow moving beam', 'moving_head', 1, 0.29, 240, 'truss', 5),
  flood: spec('Architectural flood', 'spot', 1, 0.27, 62, 'floor', 59),
  par: spec('LED PAR', 'spot', 1, 0.24, 90, 'floor', 29),
  tube: spec('Pixel tube', 'strip', 0.043, 0.069, 0.52, 'wings'),
  curtain: spec('Curtain lights', 'matrix', 0.18, 0.053, 0.21, 'rim'),
  window: spec('Window surround', 'window', 0.11, 0.055, 0.25, 'wings'),
  gable: spec('Roofline strip', 'gable', 0.11, 0.062, 0.28, 'rim'),
};
export type Profile = keyof typeof profiles;
export const templates: Record<string, string> = {
  house: 'Family home',
  roof120: '120-light roofline',
  modern: 'Modern home',
  garden: 'Garden party',
  stage: 'Club stage',
  theatre: 'Proscenium theatre',
  festival: 'Touring festival',
  ...studies,
  red_rocks_stage: 'Red Rocks · inspired',
  blank: 'Empty site',
};
export const packages: Record<string, string> = {
  outline: 'Rooflines & windows',
  festive: 'Holiday display',
  landscape: 'Garden lighting',
  stage: 'Concert lights',
  touring: 'Touring production',
};

export type Vec = { x: number; y: number; z: number };
export interface Light {
  profile: Profile;
  group: StageGroupRole;
  ledCount: number;
  outputTarget: StageOutputTarget;
  /** Classic uses zero-based universes and one-based slots. */
  dmxUniverse: number;
  dmxChannel: number;
  pan: number;
  tilt: number;
  zoom: number;
  roll: number;
  intensity: number;
  playback?: 'follow' | 'steady' | 'breathe' | 'chase';
  reverse?: boolean;
  breakup?: boolean;
}
export interface Node3D extends Vec {
  id: string;
  name: string;
  kind: Kind;
  width: number;
  height: number;
  depth: number;
  yaw: number;
  roof: number;
  color: string;
  enabled: boolean;
  locked: boolean;
  points: Vec[];
  parentId?: string;
  edge?: string;
  anchor?: number;
  generated?: string;
  light?: Light;
}
export interface Scene {
  format: typeof format;
  name: string;
  mode: 'home' | 'stage';
  width: number;
  height: number;
  depth: number;
  nodes: Node3D[];
}

export const limits = { nodes: 8192, pixels: 250000, points: 150000, perPath: 8192, extent: 5000 };
export const uid = () =>
  crypto.randomUUID?.() ?? 'item-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
export function emptyScene(
  name: string,
  mode: Scene['mode'] = 'home',
  width = 24,
  height = 11,
  depth = 18,
): Scene {
  return { format, name, mode, width, height, depth, nodes: [] };
}
