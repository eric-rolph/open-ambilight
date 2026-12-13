import type { StageFixture, StageFixtureKind, StageLayoutConfig } from '../types';
import {
  emptyScene,
  format,
  kinds,
  limits,
  packages,
  profiles,
  type Light,
  type Node3D,
  type Scene,
  type Vec,
  type Profile,
} from './modelTypes';
import { hostEdges, pathLength, vec } from './modelGeometry';
import { makeNode } from './modelEdit';
import { fromGeoJSON } from './modelGIS';
export { fromGeoJSON };

type Dict = Record<string, unknown>;
const object = (value: unknown): value is Dict => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (v: unknown, max = 128): v is string =>
  typeof v === 'string' && !!v.trim() && v.length <= max && !/[\x00-\x1f\x7f<>]/.test(v);
const identifier = (v: unknown): v is string =>
  text(v) && /^[\w.@:-]+$/.test(v) && !['constructor', 'prototype', '__proto__'].includes(v);
const num = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const size = (v: unknown) => num(v, 0.00001, limits.extent);
const position = (v: unknown) => num(v, -limits.extent * 2, limits.extent * 2);
const own = (dict: object, key: unknown) => typeof key === 'string' && Object.hasOwn(dict, key);
const roles = ['center', 'wings', 'truss', 'floor', 'rim', 'ambient'];
const outputs = ['primary', 'wled', 'ddp', 'artnet', 'sacn', 'govee', 'lifx', 'ha'];
const profileFor: Record<StageFixtureKind, Profile> = {
  strip: 'strip',
  ring: 'ring',
  matrix: 'panel',
  arch: 'arch',
  spot: 'spot',
  moving_head: 'head',
  gable: 'gable',
  window: 'window',
  tree: 'tree',
  pathway: 'pathway',
};
const check = (ok: unknown, message: string) => {
  if (!ok) throw Error(message);
};
const keys = (o: object, allowed: string[]) => Object.keys(o).every((k) => allowed.includes(k));
function validLight(l: Light) {
  return (
    object(l) &&
    keys(l, [
      'profile',
      'group',
      'ledCount',
      'outputTarget',
      'dmxUniverse',
      'dmxChannel',
      'pan',
      'tilt',
      'roll',
      'intensity',
      'playback',
      'reverse',
      'breakup',
      'zoom',
    ]) &&
    own(profiles, l.profile) &&
    roles.includes(l.group) &&
    outputs.includes(l.outputTarget) &&
    Number.isInteger(l.ledCount) &&
    num(l.ledCount, 1, limits.pixels) &&
    Number.isInteger(l.dmxUniverse) &&
    num(l.dmxUniverse, 0, 32767) &&
    Number.isInteger(l.dmxChannel) &&
    num(l.dmxChannel, 1, 512) &&
    num(l.pan, -360, 360) &&
    num(l.tilt, -180, 180) &&
    num(l.zoom, 1, 120) &&
    num(l.roll, -360, 360) &&
    (l.playback === undefined || ['follow', 'steady', 'breathe', 'chase'].includes(l.playback)) &&
    (l.breakup === undefined || typeof l.breakup === 'boolean') &&
    (l.reverse === undefined || typeof l.reverse === 'boolean') &&
    num(l.intensity, 0, 1)
  );
}
const nodeKeys = [
  'id',
  'name',
  'kind',
  'x',
  'y',
  'z',
  'width',
  'height',
  'depth',
  'roof',
  'yaw',
  'color',
  'enabled',
  'locked',
  'points',
  'parentId',
  'edge',
  'anchor',
  'generated',
  'light',
];
function validVec(v: Vec) {
  return object(v) && position(v.x) && position(v.y) && position(v.z);
}
export function validateScene(raw: unknown): Scene {
  const scene = raw as Scene;
  check(
    object(raw) &&
      keys(raw, ['format', 'name', 'mode', 'width', 'height', 'depth', 'nodes']) &&
      scene.format === format &&
      text(scene.name) &&
      ['home', 'stage'].includes(scene.mode) &&
      [scene.width, scene.height, scene.depth].every(size) &&
      Array.isArray(scene.nodes) &&
      scene.nodes.length <= limits.nodes,
    'Choose a valid Open Ambilight scene-1 document.',
  );
  const byId = new Map<string, Node3D>();
  let pixels = 0,
    points = 0;
  for (const [index, n] of scene.nodes.entries()) {
    const item = 'Check scene item ' + (index + 1) + '.';
    check(
      object(n) &&
        keys(n, nodeKeys) &&
        own(kinds, n.kind) &&
        identifier(n.id) &&
        text(n.name) &&
        !byId.has(n.id) &&
        validVec(n) &&
        [n.width, n.height, n.depth].every(size) &&
        num(n.yaw, -360, 360) &&
        num(n.roof, 0, limits.extent) &&
        typeof n.color === 'string' &&
        /^#[a-fA-F0-9]{6}$/.test(n.color) &&
        typeof n.enabled === 'boolean' &&
        typeof n.locked === 'boolean' &&
        Array.isArray(n.points) &&
        n.points.length <= limits.perPath &&
        (n.generated === undefined || own(packages, n.generated)),
      item,
    );
    check(
      n.points.length === 0
        ? n.kind !== 'path'
        : n.points.length >= (n.kind === 'block' ? 3 : 2) && ['path', 'block', 'light'].includes(n.kind),
      item,
    );
    points += n.points.length;
    check(
      points <= limits.points &&
        n.points.every((p) => validVec(p) && keys(p, ['x', 'y', 'z'])) &&
        (!n.points.length || pathLength(n.points) >= 0.001),
      'Invalid or excessive path points.',
    );
    if (n.kind === 'light') {
      check(validLight(n.light!), item);
      pixels += n.light!.ledCount;
      check(pixels <= limits.pixels, 'Use at most 250,000 pixels per scene.');
    } else check(n.light === undefined && n.generated === undefined, item);
    byId.set(n.id, n);
  }
  for (const n of scene.nodes) {
    let current = n;
    const seen = new Set<string>();
    while (current.parentId !== undefined) {
      const parent = byId.get(current.parentId);
      check(
        parent && parent.kind !== 'light' && !seen.has(current.id) && seen.size < 32,
        'Missing or circular attachment.',
      );
      seen.add(current.id);
      current = parent!;
    }
    if (n.edge !== undefined)
      check(n.light && n.parentId && own(hostEdges(byId.get(n.parentId)!), n.edge), 'Invalid attachment edge.');
    if (n.anchor !== undefined) check(n.edge && num(n.anchor, 0, 1), 'Invalid attachment position.');
  }
  return scene;
}

const clamp = (n: number) => Number(Math.min(1, Math.max(0, n)).toFixed(10));
export function toFixtures(scene: Scene): StageFixture[] {
  const byId = new Map(scene.nodes.map((n) => [n.id, n]));
  const out: StageFixture[] = [];
  for (const n of scene.nodes) {
    if (!n.light) continue;
    const l = n.light;
    let kind = profiles[l.profile].kind;
    const host = n.parentId ? byId.get(n.parentId) : undefined;
    if (!profiles[l.profile].beam && n.edge === 'front' && host?.kind === 'house') kind = 'gable';
    if (!profiles[l.profile].beam && n.edge === 'outline' && (host?.kind === 'window' || host?.kind === 'door'))
      kind = 'window';
    out.push({
      id: n.id,
      name: n.name,
      kind,
      group: l.group,
      ledCount: l.ledCount,
      x: clamp(0.5 + n.x / scene.width),
      y: clamp(1 - n.y / scene.height),
      width: Math.max(0.001, clamp(n.width / scene.width)),
      height: Math.max(0.001, clamp(n.height / scene.height)),
      rotation: l.roll,
      outputTarget: l.outputTarget,
      dmxUniverse: l.dmxUniverse,
      dmxChannel: l.dmxChannel,
      enabled: n.enabled,
    });
  }
  return out;
}
export function toLayout(scene: Scene, previous?: StageLayoutConfig): StageLayoutConfig {
  return {
    useSpatialMapping: true,
    stageSource: 'auto',
    activeHolidayId: '',
    ...previous,
    presetName: scene.name,
    fixtures: toFixtures(scene),
  };
}

function readFixtures(scene: Scene, fixtures: StageFixture[], studio = false) {
  check(Array.isArray(fixtures) && fixtures.length <= limits.nodes, 'Check the fixture list.');
  for (const f of fixtures) {
    check(
      object(f) &&
        own(profileFor, f.kind) &&
        num(f.x, 0, 1) &&
        num(f.y, 0, 1) &&
        num(f.width, 0.000001, 2) &&
        num(f.height, 0.000001, 2),
      'Invalid Classic or Studio fixture.',
    );
    const full = f as StageFixture & {
      depth: number;
      tilt: number;
      pan: number;
      zoom?: number;
      gobo?: string;
      optic?: 'batten' | 'hybrid';
    };
    if (studio)
      check(
        num(full.depth, 0, 1) && num(full.pan, -180, 180) && num(full.tilt, -90, 90),
        'Invalid Studio position.',
      );
    const p = vec(
      (f.x - 0.5) * scene.width,
      (1 - f.y) * scene.height,
      studio ? (0.5 - full.depth) * scene.depth : 0,
    );
    const n = makeNode(
      'light',
      p,
      studio && f.kind === 'strip' && (full.optic === 'batten' || full.optic === 'hybrid')
        ? full.optic
        : profileFor[f.kind],
    );
    Object.assign(n, {
      name: f.name,
      id: f.id,
      width: f.width * scene.width,
      height: f.height * scene.height,
      enabled: f.enabled,
    });
    Object.assign(n.light!, {
      group: f.group,
      ledCount: f.ledCount,
      outputTarget: f.outputTarget,
      dmxUniverse: studio ? f.dmxUniverse - 1 : f.dmxUniverse,
      dmxChannel: f.dmxChannel,
      roll: f.rotation,
    });
    if (studio) {
      if (full.gobo === 'dots' || full.gobo === 'petals') n.light!.breakup = true;
      if (full.optic === 'batten')
        n.width =
          f.width *
          Math.hypot(
            scene.width * Math.cos((f.rotation * Math.PI) / 180),
            scene.height * Math.sin((f.rotation * Math.PI) / 180),
          );
      n.light!.pan = full.pan;
      n.light!.tilt = f.group === 'floor' ? 180 - full.tilt : full.tilt;
      if (n.light!.tilt > 180) n.light!.tilt -= 360;
      if (full.zoom !== undefined) n.light!.zoom = full.zoom;
    }
    scene.nodes.push(n);
  }
  return validateScene(scene);
}
export function fromFixtures(fixtures: StageFixture[], name = 'Classic layout'): Scene {
  return readFixtures(emptyScene(name, 'stage', 22, 10, 9), fixtures);
}
export function exportScene(scene: Scene) {
  return JSON.stringify(validateScene(scene), null, 2);
}
export function importScene(raw: unknown): Scene {
  if (typeof raw === 'string') {
    if (raw.length > 32 * 1024 * 1024) throw Error('Choose a JSON document under 32 MB.');
    try {
      raw = JSON.parse(raw);
    } catch {
      throw Error('Could not read this JSON document.');
    }
  }
  if (!object(raw)) throw Error('Choose a scene, fixture layout or GeoJSON polygon document.');
  if (raw.format === format) return structuredClone(validateScene(raw));
  if (raw.format === 'open-ambilight/6' && object(raw.venue)) {
    const v = raw.venue;
    check(text(raw.name) && size(v.width) && size(v.height) && size(v.depth), 'Invalid Studio venue.');
    return readFixtures(
      emptyScene(raw.name as string, 'stage', v.width as number, v.height as number, v.depth as number),
      raw.fixtures as StageFixture[],
      true,
    );
  }
  if (raw.format !== undefined) throw Error('Unsupported scene version.');
  if (['FeatureCollection', 'Feature', 'Polygon', 'MultiPolygon'].includes(String(raw.type)))
    return validateScene(fromGeoJSON(raw));
  const settings = object(raw.settings) ? raw.settings : raw;
  const layout = object(settings.stageLayout) ? settings.stageLayout : settings;
  if (Array.isArray(layout.fixtures))
    return fromFixtures(
      layout.fixtures as StageFixture[],
      text(layout.presetName) ? layout.presetName : undefined,
    );
  throw Error('No scene, fixture layout or polygon geometry was found.');
}
