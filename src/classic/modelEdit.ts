import {
  kinds,
  limits,
  profiles,
  uid,
  type Kind,
  type Node3D,
  type Light,
  type Profile,
  type Scene,
  type Vec,
} from './modelTypes';
import {
  hostEdges,
  localToWorld,
  worldToLocal,
  nearestAnchor,
  pointAt,
  pathLength,
  pathPoints,
  vec,
} from './modelGeometry';

const appearance: Record<Kind, [number, number, number, string]> = {
  house: [7, 4.2, 6, '#b99779'],
  block: [6, 4, 5, '#a5a8b3'],
  window: [1.55, 1.35, 0.13, '#ffc27f'],
  door: [1.08, 2.28, 0.18, '#654438'],
  tree: [2.7, 4.8, 2.7, '#275a43'],
  path: [5, 0.045, 0.05, '#716f75'],
  stage: [12, 0.68, 7, '#232534'],
  truss: [8, 0.32, 0.32, '#6a758b'],
  rock: [6, 7, 4, '#964b36'],
  speaker: [0.84, 2.2, 0.69, '#20222b'],
  light: [3, 0.1, 0.1, '#ffda93'],
};
const dimensions: Partial<Record<Profile, [number, number, number]>> = {
  permanent: [6, 0.1, 0.1],
  string: [6, 0.1, 0.1],
  batten: [1, 0.12, 0.19],
  hybrid: [0.6, 0.26, 0.19],
  bar: [1.22, 0.12, 0.12],
  tube: [1.2, 0.09, 0.09],
  icicle: [5, 0.5, 0.09],
  panel: [4, 2.4, 0.12],
  curtain: [4, 2.5, 0.1],
  arch: [4, 2.5, 0.1],
  ring: [3, 3, 0.12],
  window: [1.6, 1.3, 0.1],
  gable: [6, 1.9, 0.1],
  tree: [2.6, 4.2, 2.6],
  pathway: [7, 0.3, 0.2],
};
export function defaultLight(profile: Profile): Light {
  const p = profiles[profile];
  return {
    profile,
    group: p.group,
    ledCount:
      profile === 'batten' ? 20 : profile === 'hybrid' ? 12 : p.beam ? 1 : p.kind === 'matrix' ? 240 : 48,
    outputTarget: 'primary',
    dmxUniverse: 0,
    dmxChannel: 1,
    pan: 0,
    tilt: p.beam ? 23 : 0,
    zoom: p.zoom || 12,
    roll: 0,
    intensity: 1,
  };
}

export function makeNode(kind: Kind, at?: Vec, profile: Profile = 'strip'): Node3D {
  if (!Object.hasOwn(kinds, kind) || !Object.hasOwn(profiles, profile))
    throw Error('Unknown item or light profile.');
  const base = appearance[kind],
    p = profiles[profile];
  const [width, height, depth] =
    kind !== 'light' ? base : (dimensions[profile] ?? (p.beam ? [p.size, p.size * 1.4, p.size] : base));
  const location =
    at ?? vec(0, kind === 'truss' ? 5 : kind === 'window' || kind === 'light' ? 2 : height * 0.5, 0);
  const n: Node3D = {
    id: uid(),
    name: kind === 'light' ? p.name : kinds[kind],
    kind,
    x: location.x,
    y: location.y,
    z: location.z,
    width,
    height,
    depth,
    color: base[3],
    roof: kind === 'house' ? 1.9 : 0,
    yaw: 0,
    enabled: true,
    locked: false,
    points: [],
  };
  if (kind === 'path') n.points = [vec(n.x - width / 2, n.y, n.z), vec(n.x + width / 2, n.y, n.z)];
  if (kind === 'light') {
    n.light = defaultLight(profile);
    if (!p.beam && p.kind !== 'matrix')
      n.light.ledCount = Math.max(2, Math.round(pathLength(pathPoints(n)) / p.spacing));
  }
  return n;
}

function endAddress(start: number, l: Light) {
  const width = profiles[l.profile].channels;
  const fit = Math.floor((512 - (start % 512)) / width);
  if (l.ledCount <= fit) return start + l.ledCount * width;
  const per = Math.floor(512 / width),
    remaining = l.ledCount - fit;
  return (
    (Math.floor(start / 512) + 1 + Math.floor((remaining - 1) / per)) * 512 +
    (((remaining - 1) % per) + 1) * width
  );
}
function slot(l: Light) {
  return l.dmxUniverse * 512 + l.dmxChannel - 1;
}
function assign(l: Light, next: number) {
  const address = (next % 512) + profiles[l.profile].channels > 512 ? (Math.floor(next / 512) + 1) * 512 : next;
  const end = endAddress(address, l);
  if (end > 32768 * 512) throw Error('The patch exceeds the available universes.');
  l.dmxUniverse = Math.floor(address / 512);
  l.dmxChannel = (address % 512) + 1;
  return end;
}
export function autoPatch(scene: Scene): void {
  let next = 0;
  for (const { light } of scene.nodes) if (light) next = assign(light, next);
}
export function appendNodes(scene: Scene, nodes: Node3D[]) {
  if (scene.nodes.length + nodes.length > limits.nodes) throw Error('This scene exceeds 8,192 items.');
  let next = 0,
    pixels = 0,
    points = 0;
  for (const n of scene.nodes) {
    points += n.points.length;
    if (n.light) {
      pixels += n.light.ledCount;
      next = Math.max(next, endAddress(slot(n.light), n.light));
    }
  }
  for (const n of nodes) {
    points += n.points.length;
    if (n.light) {
      pixels += n.light.ledCount;
      next = assign(n.light, next);
    }
  }
  if (pixels > limits.pixels || points > limits.points)
    throw Error('Reduce the number of pixels or control points.');
  scene.nodes.push(...nodes);
}
export function addNode(scene: Scene, kind: Kind, at?: Vec, profile: Profile = 'strip'): Node3D {
  const n = makeNode(kind, at, profile);
  appendNodes(scene, [n]);
  return n;
}
function find(scene: Scene, id: string) {
  const n = scene.nodes.find((n) => n.id === id);
  if (!n) throw Error('The selected item no longer exists.');
  return n;
}

function bounds(n: Node3D) {
  if (!n.points.length) return;
  const min = vec(Infinity, Infinity, Infinity),
    max = vec(-Infinity, -Infinity, -Infinity);
  for (const p of n.points) {
    const q = worldToLocal(n, p);
    for (const k of ['x', 'y', 'z'] as const) {
      min[k] = Math.min(min[k], q[k]);
      max[k] = Math.max(max[k], q[k]);
    }
  }
  const center = localToWorld(
    n,
    vec(
      (min.x + max.x) / 2,
      n.kind === 'block' ? min.y + n.height / 2 : (min.y + max.y) / 2,
      (min.z + max.z) / 2,
    ),
  );
  Object.assign(n, center);
  n.width = Math.max(0.01, max.x - min.x);
  n.depth = Math.max(0.01, max.z - min.z);
  if (n.kind !== 'block') n.height = Math.max(0.01, max.y - min.y);
}
export function setPoints(n: Node3D, points: Vec[]) {
  if (
    points.length > limits.perPath ||
    points.length < (n.kind === 'block' ? 3 : 2) ||
    points.some((p) => ![p.x, p.y, p.z].every(Number.isFinite)) ||
    pathLength(points) < 0.001
  )
    throw Error('Choose a non-empty path with 2–8,192 points, or at least 3 for a building.');
  n.points = points.map((p) => vec(p.x, p.y, p.z));
  bounds(n);
}
export function addLightPath(scene: Scene, points: Vec[], profile: Profile = 'strip'): Node3D {
  const n = makeNode('light', undefined, profile);
  setPoints(n, points);
  n.light!.ledCount = Math.max(2, Math.round(pathLength(points) / profiles[profile].spacing));
  appendNodes(scene, [n]);
  return n;
}

function follow(n: Node3D, host: Node3D) {
  const route = pathPoints(host, n.edge);
  n.yaw = host.yaw;
  const spec = profiles[n.light!.profile];
  if (spec.beam || spec.kind === 'matrix') {
    n.anchor ??= nearestAnchor(route, n);
    Object.assign(n, pointAt(route, n.anchor));
    if (spec.kind === 'matrix' && host.kind === 'truss' && host.width >= host.height) n.y -= n.height / 2;
    n.points = [];
  } else {
    delete n.anchor;
    setPoints(n, route);
  }
}
export function bindLight(n: Node3D, host: Node3D, edge?: string) {
  const edges = hostEdges(host);
  const key = edge || Object.keys(edges)[0];
  if (!n.light || !key || !Object.hasOwn(edges, key))
    throw Error('Select a light and an available mounting edge.');
  n.parentId = host.id;
  n.edge = key;
  delete n.anchor;
  follow(n, host);
}
export function snapLight(scene: Scene, lightId: string, hostId: string, edge?: string): void {
  const light = find(scene, lightId);
  if (light.locked) throw Error('Unlock the light to attach it.');
  bindLight(light, find(scene, hostId), edge);
}
export function detachNode(scene: Scene, id: string): void {
  const n = find(scene, id);
  delete n.parentId;
  delete n.edge;
  delete n.anchor;
  delete n.generated;
}
export type Changes = Partial<Omit<Node3D, 'light'>> & { light?: Partial<Light> };
const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
function descendants(scene: Scene) {
  const map = new Map<string, Node3D[]>();
  for (const n of scene.nodes)
    if (n.parentId) {
      if (!map.has(n.parentId)) map.set(n.parentId, []);
      map.get(n.parentId)!.push(n);
    }
  return map;
}

// World-space points keep drag handles stable. To follow a parent, first
// undo the old pose, scale along its axes, then apply the new pose.
function movePoint(p: Vec, old: Node3D, next: Node3D): Vec {
  const q = worldToLocal(old, p);
  return localToWorld(
    next,
    vec((q.x * next.width) / old.width, (q.y * next.height) / old.height, (q.z * next.depth) / old.depth),
  );
}
function inherit(n: Node3D, old: Node3D, parent: Node3D) {
  if (n.edge && n.light) {
    follow(n, parent);
    return;
  }
  const a = ((n.yaw - old.yaw) * Math.PI) / 180;
  const x = parent.width / old.width,
    z = parent.depth / old.depth;
  const ux = x * Math.cos(a),
    uz = z * Math.sin(a);
  const position = movePoint(n, old, parent);
  n.width *= Math.hypot(ux, uz);
  n.depth *= Math.hypot(x * Math.sin(a), z * Math.cos(a));
  n.height *= parent.height / old.height;
  n.roof *= parent.height / old.height;
  n.yaw = wrap(parent.yaw + (Math.atan2(uz, ux) * 180) / Math.PI);
  Object.assign(n, position);
  n.points = n.points.map((p) => movePoint(p, old, parent));
  bounds(n);
}

export function updateNode(scene: Scene, id: string, changes: Changes): void {
  const n = find(scene, id);
  if (n.locked && changes.locked !== false) return;
  const old = { ...n };
  const changed = Object.keys(changes) as (keyof Changes)[];
  const moved = changed.some((k) =>
    ['x', 'y', 'z', 'width', 'height', 'depth', 'yaw', 'roof', 'points'].includes(k),
  );
  if (changes.light && !n.light) throw Error('Only lights have a profile.');
  if (changes.light?.ledCount !== undefined) {
    const count = changes.light.ledCount;
    if (
      !Number.isInteger(count) ||
      count < 1 ||
      scene.nodes.reduce((sum, q) => sum + (q === n ? count : (q.light?.ledCount ?? 0)), 0) > limits.pixels
    )
      throw Error('Use at least one pixel and up to 250,000 pixels per scene.');
  }
  for (const k of ['x', 'y', 'z', 'width', 'height', 'depth', 'yaw', 'roof'] as const) {
    const v = changes[k];
    if (v !== undefined && (!Number.isFinite(v) || (['width', 'height', 'depth'].includes(k) && v <= 0)))
      throw Error('Enter positive sizes and finite coordinates.');
  }
  if (changes.light?.profile && !Object.hasOwn(profiles, changes.light.profile))
    throw Error('Choose a known light profile.');
  for (const k of [
    'name',
    'x',
    'y',
    'z',
    'width',
    'height',
    'depth',
    'yaw',
    'roof',
    'color',
    'enabled',
    'locked',
  ] as const)
    if (changes[k] !== undefined) Object.assign(n, { [k]: changes[k] });
  if (changes.light && n.light) n.light = { ...n.light, ...changes.light };
  if (moved) {
    if (changes.points) setPoints(n, changes.points);
    else if (old.points.length) n.points = old.points.map((p) => movePoint(p, old, n));
    delete n.edge;
    delete n.anchor;
    const children = descendants(scene);
    const apply = (from: Node3D, to: Node3D) => {
      for (const child of children.get(to.id) ?? []) {
        const before = { ...child };
        inherit(child, from, to);
        apply(before, child);
      }
    };
    apply(old, n);
  } else if (n.edge && n.parentId && changes.light?.profile) follow(n, find(scene, n.parentId));
}

function subtree(scene: Scene, id: string) {
  const children = descendants(scene);
  const all = [find(scene, id)];
  for (let i = 0; i < all.length; i++) all.push(...(children.get(all[i].id) ?? []));
  return all;
}
export function removeNode(scene: Scene, id: string): void {
  const all = subtree(scene, id);
  if (all[0].locked) throw Error('Unlock this item first.');
  const ids = new Set(all.map((n) => n.id));
  scene.nodes = scene.nodes.filter((n) => !ids.has(n.id));
}
export function duplicateNode(scene: Scene, id: string): Node3D {
  const copies = structuredClone(subtree(scene, id));
  const ids = new Map(copies.map((n) => [n.id, uid()]));
  for (const n of copies) {
    n.id = ids.get(n.id)!;
    if (n.parentId && ids.has(n.parentId)) n.parentId = ids.get(n.parentId)!;
    else {
      delete n.parentId;
      delete n.edge;
      delete n.anchor;
    }
    delete n.generated;
    n.locked = false;
  }
  const root = copies[0];
  root.name = root.name.slice(0, 121) + ' copy';
  updateNode({ ...scene, nodes: copies }, root.id, { x: root.x + 0.7, z: root.z + 0.32 });
  appendNodes(scene, copies);
  return root;
}
