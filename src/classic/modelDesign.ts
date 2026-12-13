import { isStudy, rockRoom, touringPlot, type Study } from '../studio/rockPlots';
import { appendNodes, bindLight, makeNode, setPoints } from './modelEdit';
import { localToWorld, pathLength, pathPoints, pointAt, vec } from './modelGeometry';
import {
  emptyScene,
  packages,
  profiles,
  templates,
  type Kind,
  type Node3D,
  type Profile,
  type Scene,
  type Vec,
} from './modelTypes';
import type { StageGroupRole } from '../types';

const frost = ['#4b91ff', '#55e6ff', '#f5eeff', '#b69cff'];
const amber = ['#ffd18e', '#ffcc99', '#ff9f68', '#fff3ce'];
const neon = ['#267aff', '#49cfff', '#a855ff', '#ff56ae'];
type Add = (kind: Kind, name: string, p: Vec, size: Vec, color?: string, parent?: Node3D) => Node3D;
function architecture(scene: Scene): Add {
  return (kind, name, p, size, color, parent) => {
    const n = makeNode(kind, p);
    n.name = name;
    n.width = size.x;
    n.height = size.y;
    n.depth = size.z;
    if (color) n.color = color;
    if (parent) n.parentId = parent.id;
    scene.nodes.push(n);
    return n;
  };
}
function residential(scene: Scene, modern: boolean, garden: boolean) {
  const add = architecture(scene);
  const body = add(
    modern ? 'block' : 'house',
    modern ? 'Cedar residence' : 'Main house',
    vec(-2.15, 2.9, -2.1),
    vec(9, 5.8, 7.6),
    modern ? '#b49982' : '#a78f85',
  );
  body.roof = modern ? 0 : 2.3;
  const garage = add(
    modern ? 'block' : 'house',
    'Garage',
    vec(5.53, 1.7, -1.25),
    vec(6.34, 3.4, 7.35),
    '#897d78',
  );
  garage.roof = modern ? 0 : 1.46;
  const window = (host: Node3D, x: number, y: number, w: number, h: number, id: number, yaw = 0) => {
    const p = vec(x, y, host.z + host.depth / 2 + 0.062);
    if (yaw) {
      p.z = x;
      p.x = host.x + Math.sign(yaw) * (host.width / 2 + 0.062);
    }
    const pane = add('window', 'Window ' + id, p, vec(w, h, 0.126), '#eeb579', host);
    pane.yaw = yaw;
  };
  for (const [i, x] of [-4.85, 0.55].entries()) {
    window(body, x, 1.66, modern ? 2.49 : 1.55, modern ? 2.15 : 1.39, i + 1);
    window(body, x, 4.3, modern ? 2.51 : 1.5, 1.41, i + 3);
  }
  window(body, -2.15, 4.3, 1.43, 1.39, 5);
  window(body, -0.22, 1.66, 1.4, 1.37, 6, -90);
  window(body, -3.46, 4.3, 1.68, 1.48, 7, -90);
  add('door', 'Front door', vec(-2.15, 1.19, 1.78), vec(1.29, 2.38, 0.16), '#344355', body);
  add('door', 'Garage door', vec(5.53, 1.28, 2.5), vec(5.31, 2.56, 0.18), '#405568', garage);
  if (modern) {
    const over = add('block', 'Upper storey', vec(4.87, 4.67, -1.43), vec(4.98, 2.33, 6.41), '#667281', garage);
    window(over, 4.85, 4.76, 3.5, 1.22, 8);
  }
  const path = add('path', 'Front walk', vec(), vec(1, 0.04, 5), '#65707f');
  setPoints(path, [
    vec(-2.15, 0.018, 1.84),
    vec(-2.15, 0.018, 3.44),
    vec(-1.63, 0.018, 4.62),
    vec(0.49, 0.018, 6.29),
    vec(0.72, 0.018, 8.7),
  ]);
  for (const [i, [x, z, h]] of [
    [-8.62, 1.07, 5.12],
    [-6.34, 5.48, 3.08],
    [9.6, -3.8, 5.34],
    [8.75, 5.45, 3.18],
  ].entries()) {
    add(
      'tree',
      'Evergreen ' + (i + 1),
      vec(x, h / 2, z),
      vec(h * 0.53, h, h * 0.53),
      i % 2 ? '#296058' : '#285445',
    );
  }
  if (garden)
    for (let i = 0; i < 4; i++) {
      const h = 2.5 + 0.41 * i;
      add('tree', 'Garden pine ' + (i + 1), vec(-9.42 + i * 5.75, h / 2, 7.48), vec(1.8, h, 1.8), '#305951');
    }
}

function concert(scene: Scene, festival: boolean, canyon: boolean) {
  const add = architecture(scene);
  const w = scene.width * (canyon ? 0.72 : 0.84),
    h = scene.height * 0.83,
    d = scene.depth * (canyon ? 0.66 : 0.72);
  const deck = add('stage', 'Main deck', vec(0, 0.35, 0), vec(w, 0.7, d));
  const bars = festival ? 6 : canyon ? 3 : 2;
  const banks = festival ? 3 : 1;
  for (let i = 0; i < bars; i++) {
    const z = (0.32 - (0.73 * i) / (bars - 1)) * d;
    add(
      'truss',
      'Fly bar ' + (i + 1),
      vec(0, h - i * (festival ? 0.65 : 0.93), z),
      vec(w * 0.9, 0.38, 0.38),
      '#637081',
      deck,
    );
  }
  for (const side of [-1, 1]) {
    const label = side < 0 ? 'Left' : 'Right';
    for (let i = 0; i < banks; i++) {
      add(
        'truss',
        label + ' tower ' + (i + 1),
        vec(side * w * (0.45 - i * 0.035), 0.35 + h / 2, d * (0.32 - i * 0.32)),
        vec(0.39, h - 0.7, 0.39),
        '#5e6877',
        deck,
      );
    }
    add(
      'speaker',
      label + ' line array',
      vec(side * w * 0.401, h * 0.7, d * 0.398),
      vec(w * 0.038, h * 0.255, 0.75),
      '#1e222b',
      deck,
    );
    if (canyon)
      for (let j = 0; j < 7; j++) {
        const height = scene.height * (0.896 - j * 0.115 + 0.076 * Math.cos(j * 0.85));
        const crag = add(
          'rock',
          label + ' sandstone ' + (j + 1),
          vec(side * scene.width * (0.437 - j * 0.053), height / 2, -scene.depth * (0.36 + 0.007 * j)),
          vec(w * 0.122, height, d * 0.14),
          j % 2 ? '#964733' : '#ac5b3e',
        );
        crag.yaw = side * (14 + j * 4);
      }
  }
}

function packageLights(scene: Scene, packageId: string, hosts: Node3D[]) {
  const lights: Node3D[] = [];
  const festive = packageId === 'festive',
    garden = packageId === 'landscape',
    touring = packageId === 'touring';
  const concert = packageId === 'stage' || touring;
  const palette = concert ? neon : festive ? frost : amber;
  const create = (host: Node3D, profile: Profile, name: string, group: StageGroupRole, p: Vec) => {
    const n = makeNode('light', p, profile);
    n.name = name.slice(0, 120);
    n.parentId = host.id;
    n.generated = packageId;
    n.yaw = host.yaw;
    n.light!.group = group;
    n.color = palette[lights.length % palette.length];
    lights.push(n);
    return n;
  };
  const outline = (host: Node3D, profile: Profile, edge: string, label: string, group: StageGroupRole) => {
    const n = create(host, profile, host.name + ' · ' + label, group, host);
    bindLight(n, host, edge);
    n.light!.ledCount = Math.max(2, Math.round(pathLength(n.points) / profiles[profile].spacing));
    return n;
  };
  for (const host of hosts) {
    const w = host.width,
      h = host.height,
      d = host.depth;
    const at = (x: number, y: number, z: number) => localToWorld(host, vec(x, y, z));
    if (!concert) {
      if (host.kind === 'house' || host.kind === 'block') {
        if (!garden) {
          outline(host, 'permanent', host.kind === 'house' ? 'front' : 'roof', 'Roofline', 'truss');
          if (host.kind === 'house')
            for (const side of ['left', 'right']) outline(host, 'permanent', side, side + ' eaves', 'rim');
          if (festive) outline(host, 'icicle', host.kind === 'house' ? 'eaves' : 'front', 'Icicles', 'center');
        }
        if (festive || garden)
          for (const side of [-1, 1]) {
            const n = create(
              host,
              'flood',
              host.name + ' · Uplight ' + (side < 0 ? 'L' : 'R'),
              'floor',
              at(side * w * 0.392, -h / 2 + 0.13, d / 2 + 1.2),
            );
            Object.assign(n.light!, { pan: 180, tilt: 154, zoom: 42, intensity: 0.66 });
          }
      } else if (!garden && (host.kind === 'window' || host.kind === 'door'))
        outline(host, 'window', 'outline', 'Trim', 'wings');
      else if ((festive || garden) && host.kind === 'tree') outline(host, 'tree', 'spiral', 'Wrap', 'ambient');
      else if (host.kind === 'path')
        for (const side of ['left', 'right']) outline(host, 'pathway', side, side + ' stakes', 'floor');
      else if (host.kind === 'truss') outline(host, 'string', 'rail', 'Festoon', 'truss');
      continue;
    }
    if (host.kind === 'truss') {
      const horizontal = w >= h;
      const path = pathPoints(host, 'rail');
      const count = touring ? (horizontal ? 32 : 12) : horizontal ? 12 : 5;
      for (let i = 0; i < count; i++) {
        const f = (i + 1) / (count + 1);
        const n = create(
          host,
          horizontal ? (i % 3 ? 'beam' : 'head') : 'wash',
          host.name + ' · ' + (i + 1),
          horizontal ? 'truss' : 'wings',
          pointAt(path, f),
        );
        bindLight(n, host, 'rail');
        Object.assign(n.light!, {
          pan: horizontal ? (f - 0.5) * -102 : host.x < 0 ? 68 : -68,
          tilt: horizontal ? 18 + (i % 4) * 7 : 54,
          zoom: horizontal ? (i % 3 ? 6 : 14) : 18,
        });
      }
      outline(host, 'bar', 'top', 'Pixel rail', 'rim');
    }
    if (host.kind === 'stage') {
      outline(host, 'strip', 'front', 'Apron', 'floor');
      const count = touring ? 32 : 8;
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        const n = create(
          host,
          i % 3 ? 'beam' : 'par',
          'Footlight ' + (i + 1),
          'floor',
          at((t - 0.5) * w * 0.86, h / 2 + 0.25, d * 0.17),
        );
        Object.assign(n.light!, { tilt: 152, pan: 180 + (t - 0.5) * -72 });
      }
      if (touring)
        for (let i = 0; i < 16; i++) {
          const n = create(
            host,
            'spot',
            'Cross wash ' + (i + 1),
            'floor',
            at(((i + 0.5) / 16 - 0.5) * w * 0.91, h / 2 + 0.23, -d * 0.331),
          );
          Object.assign(n.light!, { tilt: 127, pan: (i - 7.5) * -6, zoom: 24 });
        }
      const v = scene.height * 0.4;
      if (touring) {
        for (let j = 0; j < 6; j++)
          for (let i = 0; i < 12; i++) {
            const n = create(
              host,
              'panel',
              'Video tile ' + (1 + j * 12 + i),
              'center',
              at((i - 5.5) * w * 0.043, h / 2 + v * (0.36 + 0.155 * j), -d * 0.44),
            );
            n.width = w * 0.042;
            n.height = v * 0.151;
            n.light!.ledCount = 64;
          }
        for (const side of [-1, 1]) {
          const n = create(
            host,
            'tube',
            'Side neon ' + (side < 0 ? 'L' : 'R'),
            'wings',
            at(side * w * 0.3, h / 2 + v * 0.71, -d * 0.41),
          );
          n.width = v * 0.87;
          n.light!.roll = 90;
        }
      }
      for (const i of touring ? [0] : [0, 1]) {
        const n = create(
          host,
          'ring',
          'Centre halo ' + (i + 1),
          'center',
          at(0, h / 2 + v * 0.75, -d * 0.342 + i * 0.22),
        );
        n.width = n.height = v * (0.74 - 0.114 * i);
        n.light!.ledCount = 112;
      }
    }
  }
  return lights;
}

/** Regenerate only the selected scope, preserving hand-placed lights and their patch. */
export function autoLight(scene: Scene, packageId: string, hostId?: string): void {
  if (!Object.hasOwn(packages, packageId)) throw Error('Unknown lighting package.');
  const ids = new Set<string>();
  if (hostId) {
    ids.add(hostId);
    for (let pass = 0; pass < 32; pass++) {
      const before = ids.size;
      for (const n of scene.nodes) if (n.parentId && ids.has(n.parentId)) ids.add(n.id);
      if (before === ids.size) break;
    }
  }
  const hosts = scene.nodes.filter((n) => n.kind !== 'light' && (!hostId || ids.has(n.id)));
  const lights = packageLights(scene, packageId, hosts);
  if (!lights.length) throw Error('Select a compatible structure, path or rig for this package.');
  const next = {
    ...scene,
    nodes: scene.nodes.filter((n) => !n.generated || n.locked || (hostId && !ids.has(n.id))),
  };
  appendNodes(next, lights);
  scene.nodes = next.nodes;
}

function concertStudy(scene: Scene, id: Study) {
  Object.assign(scene, { width: rockRoom.width, height: rockRoom.height, depth: rockRoom.depth });
  concert(scene, false, true);
  const deck = scene.nodes.find((n) => n.kind === 'stage')!;
  // Match the physical supports to the study, including the extra batten rows.
  scene.nodes = scene.nodes.filter((n) => !(n.kind === 'truss' && n.width > n.height));
  const bars = new Map<string, Node3D>();
  const add = architecture(scene);
  const lights = touringPlot(id).map((u) => {
    const y = (1 - u.y) * scene.height,
      z = (0.5 - u.z) * scene.depth;
    const wall = u.type === 'batten';
    const sign = u.x < 0.5 ? -1 : 1;
    const key = u.y + '/' + (wall ? sign : u.z);
    if (u.role !== 'floor' && !bars.has(key)) {
      const at = wall ? vec(sign * 5.015, y, -3.97) : vec(0, y + 0.41, z);
      const bar = add(
        'truss',
        'Fly bar ' + (bars.size + 1),
        at,
        vec(wall ? 10.38 : 21.5, 0.32, 0.32),
        '#637081',
        deck,
      );
      if (wall) bar.yaw = -sign * 14.83;
      bars.set(key, bar);
    }
    const n = makeNode('light', vec((u.x - 0.5) * scene.width, y, z), u.type);
    n.name = u.label;
    n.parentId = bars.get(key)?.id ?? deck.id;
    n.generated = 'touring';
    if (u.focus === 'Breakup') n.light!.breakup = true;
    if (u.type === 'batten') n.light!.roll = 90;
    n.color = neon[u.row % neon.length];
    const tilt = u.role === 'floor' ? 180 - u.tilt : u.tilt;
    Object.assign(n.light!, { group: u.role, pan: u.pan, tilt: tilt > 180 ? tilt - 360 : tilt, zoom: u.zoom });
    return n;
  });
  appendNodes(scene, lights);
  return scene;
}

export function createScene(template = 'house'): Scene {
  if (!Object.hasOwn(templates, template)) throw Error('Unknown scene template.');
  const stage = isStudy(template) || ['stage', 'theatre', 'festival', 'red_rocks_stage'].includes(template);
  const scene = emptyScene(templates[template], stage ? 'stage' : 'home');
  if (isStudy(template)) return concertStudy(scene, template);
  if (template === 'blank') return scene;
  if (stage) {
    const festival = template === 'festival',
      canyon = template === 'red_rocks_stage';
    if (festival) Object.assign(scene, { width: 48, height: 18, depth: 28 });
    else if (canyon) Object.assign(scene, { width: 39, height: 15, depth: 21 });
    else Object.assign(scene, { width: 24, height: 11, depth: 14 });
    concert(scene, festival, canyon);
    autoLight(scene, festival ? 'touring' : 'stage');
    if (template === 'theatre') {
      for (const n of scene.nodes)
        if (n.light && n.light.group === 'truss') {
          n.light.profile = 'spot';
          n.light.zoom = 27;
          n.color = '#ffd5a2';
        }
    }
  } else {
    residential(scene, template === 'modern', template === 'garden');
    if (template === 'roof120') {
      const [home, garage] = scene.nodes;
      const runs = [
        [home, 'front', 36, '#ffb864'],
        [home, 'eaves', 32, '#58dcdc'],
        [garage, 'front', 28, '#ff8bb6'],
        [garage, 'eaves', 24, '#85baff'],
      ] as const;
      appendNodes(
        scene,
        runs.map(([host, edge, count, color]) => {
          const n = makeNode('light', undefined, 'permanent');
          bindLight(n, host, edge);
          n.name = host.name + (edge === 'front' ? ' peak' : ' eaves');
          n.color = color;
          n.light!.ledCount = count;
          n.light!.group = edge === 'front' ? 'truss' : 'rim';
          return n;
        }),
      );
    } else
      autoLight(scene, template === 'garden' ? 'landscape' : template === 'modern' ? 'outline' : 'festive');
  }
  return scene;
}
