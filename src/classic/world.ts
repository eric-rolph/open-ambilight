import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { RGB } from '../types';
import {
  detachNode,
  hostEdges,
  localToWorld,
  nearestAnchor,
  profiles,
  pathPoints,
  pointAt,
  snapLight,
  updateNode,
  type Node3D,
  type Scene,
  type Vec,
} from './model';
import { V, vector, solid, environment, discard } from './worldGeometry';
import { Luminaires, type AimMap } from './worldLights';
import { flatScene } from './worldFallback';
import { Audience } from './worldAudience';
import { RockWash } from './worldRock';

type Tool = 'select' | 'orbit' | 'draw';
type View = 'home' | 'front' | 'top' | 'side' | 'fit' | 'audience';
type Axis = 'width' | 'height' | 'depth';
type Handle = { point: T.Vector3; axis?: Axis; index?: number; x: number; y: number };
type Events = {
  select: (id: string | null) => void;
  start: () => void;
  change: () => void;
  commit: () => void;
  point: (point: Vec) => void;
  message: (message: string) => void;
};
interface Drag {
  pointer: number;
  initial: T.Vector2;
  source: Node3D;
  handle?: Handle;
  started: boolean;
  plane: T.Plane;
  hit: T.Vector3;
  elevate: boolean;
  snap?: { host: string; edge: string };
}
const X = V(1),
  Y = V(0, 1),
  Z = V(0, 0, 1);
const ground = new T.Plane(Y, 0);
const axes: Record<Axis, T.Vector3> = { width: X, height: Y, depth: Z };
const plain = ({ x, y, z }: Vec): Vec => ({ x, y, z });
const safe = (v: number) => Math.max(-5000, Math.min(5000, v));
const name = (n: Node3D) =>
  [
    n.kind,
    n.width,
    n.height,
    n.depth,
    n.roof,
    n.color,
    ...(n.points.length ? [n.x, n.y, n.z, JSON.stringify(n.points)] : []),
  ].join('/');
const axisOf = (n: Node3D, key: Axis) => axes[key].clone().applyAxisAngle(Y, (n.yaw * Math.PI) / 180);
const corners = (n: Node3D) => {
  const roll = n.points.length ? 0 : ((n.light?.roll ?? 0) * Math.PI) / 180;
  const c = Math.cos(roll),
    s = Math.sin(roll);
  return Array.from({ length: 8 }, (_, i) => {
    const x = (i & 1 ? 0.5 : -0.5) * n.width;
    const y = (i & 2 ? 0.5 : -0.5) * n.height;
    return localToWorld(n, {
      x: c * x + s * y,
      y: -s * x + c * y,
      z: (i & 4 ? 0.5 : -0.5) * n.depth,
    });
  });
};

export class World {
  snap = true;
  private readonly host: HTMLElement;
  private readonly events: Events;
  private readonly view = new T.PerspectiveCamera(40, 1, 0.04, 10000);
  private readonly graph = new T.Scene();
  private readonly controls: OrbitControls;
  private readonly ray = new T.Raycaster();
  private readonly canvas = document.createElement('canvas');
  private readonly overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private readonly resize: ResizeObserver;
  private readonly abort = new AbortController();
  private readonly solids = new Map<string, { shape: string; object: T.Group }>();
  private renderer?: T.WebGLRenderer;
  private fallback?: CanvasRenderingContext2D;
  private field?: T.Group;
  private lamps?: Luminaires;
  private audience?: Audience;
  private readonly stone = new RockWash();
  private currentView: View = 'home';
  private model?: Scene;
  private selected: string | null = null;
  private signature = '';
  private lighting = '';
  private action: Tool = 'select';
  private handles: Handle[] = [];
  private drag?: Drag;
  private empty?: T.Vector2;
  private width = 1;
  private height = 1;
  private ratio = 1;
  private budget = 2100000;
  private quality = 'auto';
  setQuality(mode: string) {
    this.quality = mode;
    this.measure();
  }
  private fit = true;
  private redraw = true;
  private stroke: Vec[] = [];

  constructor(host: HTMLElement, events: Events) {
    this.host = host;
    this.events = events;
    const { canvas, overlay } = this;
    canvas.style.cssText =
      'position:absolute;inset:0;display:block;width:100%;height:100%;touch-action:none;outline:none';
    canvas.setAttribute(
      'aria-label',
      'Interactive lighting scene. Drag a fixture to place it, drag empty space to orbit, or right-drag to pan.',
    );
    overlay.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;font:600 11px Inter,system-ui,sans-serif';
    overlay.setAttribute('aria-hidden', 'true');
    host.append(canvas, overlay);
    try {
      const context = canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        powerPreference: 'high-performance',
      });
      if (!context) throw Error();
      this.renderer = new T.WebGLRenderer({ canvas, context, antialias: false });
      this.renderer.outputColorSpace = T.SRGBColorSpace;
    } catch {
      const flat = document.createElement('canvas');
      flat.style.cssText = canvas.style.cssText;
      flat.setAttribute('aria-label', 'Lighting scene in compatibility mode');
      canvas.replaceWith(flat);
      this.canvas = flat;
      this.fallback = flat.getContext('2d')!;
      queueMicrotask(() => events.message('WebGL is unavailable. Using a simplified preview.'));
    }
    this.view.position.set(7, 8, 25);
    this.controls = new OrbitControls(this.view, this.canvas);
    this.controls.target.set(0, 3, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.16;
    this.controls.maxPolarAngle = Math.PI * 0.499;
    this.controls.minDistance = 0.35;
    this.controls.addEventListener('start', () => {
      this.fit = false;
    });
    this.controls.addEventListener('change', () => {
      this.redraw = true;
    });
    this.controls.update();
    const opt = { signal: this.abort.signal, capture: true };
    this.canvas.addEventListener('pointerdown', this.down, opt);
    this.canvas.addEventListener('pointermove', this.move, opt);
    this.canvas.addEventListener('pointerup', this.up, opt);
    this.canvas.addEventListener('pointercancel', this.up, opt);
    this.canvas.addEventListener('lostpointercapture', this.up, opt);
    this.canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        events.message('Graphics context interrupted. Waiting for the browser to restore it.');
      },
      opt,
    );
    this.canvas.addEventListener(
      'webglcontextrestored',
      () => {
        this.redraw = true;
      },
      opt,
    );
    this.resize = new ResizeObserver(() => this.measure());
    this.resize.observe(host);
    this.measure();
    this.tool('select');
  }

  private measure() {
    const w = this.host.clientWidth,
      h = this.host.clientHeight;
    if (!w || !h) return;
    const first = this.width === 1;
    this.width = w;
    this.height = h;
    const limit = this.quality === 'detail' ? 2600000 : this.quality === 'fast' ? 475000 : this.budget;
    this.ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(limit / (w * h)));
    this.view.aspect = w / h;
    this.view.updateProjectionMatrix();
    if (this.renderer) {
      this.renderer.setPixelRatio(this.ratio);
      this.renderer.setSize(w, h, false);
    } else {
      this.canvas.width = Math.round(w * this.ratio);
      this.canvas.height = Math.round(h * this.ratio);
    }
    if (first || this.fit) this.camera(this.currentView);
    this.redraw = true;
  }

  set(model: Scene, selected: string | null) {
    const prior = this.model;
    this.model = model;
    this.selected = selected;
    const signature = [
      model.mode,
      model.width,
      model.height,
      model.depth,
      model.nodes.some((n) => n.kind === 'rock'),
    ].join('/');
    const reset = this.signature !== signature || !prior || prior.name !== model.name;
    if (this.signature !== signature) {
      this.signature = signature;
      if (this.field) discard(this.field);
      if (this.audience) discard(this.audience.group);
      this.audience = undefined;
      this.field = environment(model);
      this.graph.add(this.field);
      this.graph.fog = new T.FogExp2(0x17243c, 0.006 * Math.min(1, 30 / Math.max(model.width, model.depth)));
    }
    // Heavy overlapping translucent volumes are fill-rate bound. Give
    // environments and regular rigs a larger pixel budget than touring arrays.
    const heads = model.nodes.filter((n) => n.light && n.enabled && profiles[n.light.profile].beam).length;
    const budget = heads > 120 ? 700000 : heads > 30 ? 1200000 : 2100000;
    this.sync(prior !== model);
    if (budget !== this.budget) {
      this.budget = budget;
      this.measure();
    }
    if (reset) this.camera('home');
    this.redraw = true;
  }

  private sync(replace = false) {
    if (!this.model) return;
    const ids = new Set<string>();
    for (const n of this.model.nodes) {
      if (n.light || !n.enabled) continue;
      ids.add(n.id);
      const shape = name(n),
        prior = this.solids.get(n.id);
      if (prior?.shape === shape) {
        prior.object.position.copy(n);
        prior.object.rotation.y = n.points.length ? 0 : (n.yaw * Math.PI) / 180;
        for (const mesh of prior.object.children) if (mesh.userData.contact) mesh.position.y = -n.y + 0.001;
      } else {
        if (prior) discard(prior.object);
        const object = solid(n);
        if (n.kind === 'rock') this.stone.bind(object);
        this.solids.set(n.id, { shape, object });
        this.graph.add(object);
      }
    }
    for (const [id, entry] of this.solids)
      if (!ids.has(id)) {
        discard(entry.object);
        this.solids.delete(id);
      }
    // Placement is mutated in place, so receivers only need rebuilding when
    // they enter or leave the scene. Light layouts also depend on site scale.
    const receivers = this.model.nodes.filter(
      (n) => n.enabled && ['stage', 'house', 'block'].includes(n.kind),
    );
    const deck = this.renderer && this.model.mode === 'stage' && receivers.find((n) => n.kind === 'stage');
    if (
      this.audience &&
      (!deck || deck.width !== this.audience.width || deck.depth !== this.audience.depth)
    ) {
      discard(this.audience.group);
      this.audience = undefined;
    }
    if (deck && !this.drag && deck.width >= 6 && deck.width <= 100) {
      if (!this.audience) {
        this.audience = new Audience(
          deck,
          this.model.nodes.some((n) => n.kind === 'rock'),
        );
        this.graph.add(this.audience.group);
      } else this.audience.place(deck);
    }
    const signature = JSON.stringify([
      this.signature,
      receivers.map((n) => n.id),
      this.model.nodes.filter((n) => n.light),
    ]);
    if (replace || signature !== this.lighting) {
      this.lighting = signature;
      if (this.lamps) discard(this.lamps.group);
      this.lamps = new Luminaires(this.model);
      this.graph.add(this.lamps.group);
    }
    this.redraw = true;
  }

  tool(mode: Tool) {
    this.action = mode;
    this.canvas.style.cursor = mode === 'draw' ? 'crosshair' : 'grab';
    this.redraw = true;
  }

  /** Optional in-progress polyline supplied by the authoring UI. */
  path(points: Vec[]) {
    this.stroke = points;
    this.redraw = true;
  }

  camera(view: View) {
    if (!this.model) return;
    const model = this.model;
    this.currentView = view;
    const bounds = new T.Box3();
    for (const n of model.nodes) {
      if (n.kind === 'rock' || !n.enabled) continue;
      for (const p of corners(n)) bounds.expandByPoint(vector(p));
      if (n.roof) bounds.expandByPoint(V(n.x, n.y + n.height / 2 + n.roof, n.z));
    }
    if (bounds.isEmpty())
      bounds.set(
        V(-model.width / 2, 0, -model.depth / 2),
        V(model.width / 2, model.height * 0.65, model.depth / 2),
      );
    const center = bounds.getCenter(V());
    const span = bounds.getSize(V());
    const full = view === 'home' || view === 'fit' || view === 'audience';
    const outward =
      view === 'top'
        ? V(0, 1, 0.001)
        : view === 'side'
          ? V(1, 0.001, 0)
          : view === 'front'
            ? V(0, 0.001, 1)
            : model.mode === 'home'
              ? V(0.294, 0.191, 1)
              : V(0.115, 0.177, 1);
    outward.normalize();
    const right = Y.clone().cross(outward).normalize(),
      up = outward.clone().cross(right).normalize();
    const tangent = Math.tan((this.view.fov * Math.PI) / 360);
    let distance = 1.85;
    for (let i = 0; i < 8; i++) {
      const q = V(
        span.x * (i & 1 ? 0.5 : -0.5),
        span.y * (i & 2 ? 0.5 : -0.5),
        span.z * (i & 4 ? 0.5 : -0.5),
      );
      distance = Math.max(
        distance,
        q.dot(outward) +
          (Math.max(Math.abs(q.dot(right)) / this.view.aspect, Math.abs(q.dot(up))) * 1.13) / tangent,
      );
    }
    this.fit = full;
    this.controls.maxPolarAngle = Math.PI * 0.499;
    if (view === 'audience') {
      const deck = model.nodes.find((n) => n.enabled && n.kind === 'stage');
      if (deck) {
        // Look over the tiers from an elevated mixing position. The extra
        // headroom lets a fan of high aerials clear the upper lighting bar.
        const front = deck.depth * 0.5;
        const aimY = deck.y + deck.height * 0.5 + span.y * 0.46;
        const inset = Math.max((deck.width * 0.54) / (this.view.aspect * tangent), (span.y * 0.68) / tangent);
        const eyeY = Math.max(
          2.7,
          2.19 + (this.audience?.slope ?? 0.108) * Math.max(0, inset - (this.audience?.gap ?? 2.5)),
        );
        center.set(deck.x, aimY, deck.z);
        outward.copy(axisOf(deck, 'depth')).multiplyScalar(front + inset);
        outward.y = eyeY - aimY;
        distance = outward.length();
        outward.normalize();
        this.controls.maxPolarAngle = Math.acos(Math.max(-0.55, Math.min(0, (0.28 - aimY) / distance)));
      }
    }
    this.controls.maxDistance = Math.max(75, distance * 5);
    this.view.far = Math.max(1000, distance * 12);
    this.view.near = Math.max(0.016, distance / 3500);
    this.view.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.view.position.copy(center).addScaledVector(outward, distance);
    this.controls.update();
    this.view.updateMatrixWorld();
    this.redraw = true;
  }

  update(colors: Map<string, RGB[]>, seconds: number, brightness: number, aims?: AimMap) {
    if (!this.model || !this.lamps || !this.host.clientWidth || !this.host.clientHeight) return;
    if (this.currentView === 'audience') {
      const eyeFloor = (0.28 - this.controls.target.y) / Math.max(0.1, this.controls.getDistance());
      this.controls.maxPolarAngle = Math.acos(Math.max(-0.55, Math.min(0, eyeFloor)));
    }
    this.controls.update();
    this.view.updateMatrixWorld();
    const focal = (this.ratio * this.height * 0.5) / Math.tan((this.view.fov * Math.PI) / 360);
    const present =
      ['home', 'audience', 'fit'].includes(this.currentView) &&
      !this.selected &&
      this.action !== 'draw' &&
      !this.drag;
    this.audience?.begin(this.view, present);
    this.stone.begin();
    this.lamps.update(colors, brightness, focal, aims, seconds, this.audience, this.stone);
    this.audience?.finish();
    if (this.renderer) this.renderer.render(this.graph, this.view);
    else if (this.fallback)
      flatScene(
        this.fallback,
        this.model,
        this.lamps,
        colors,
        brightness,
        this.ratio,
        (p) => this.project(p),
        aims,
      );
    if (this.redraw) {
      this.guides();
      this.redraw = false;
    }
  }

  private project(p: Vec) {
    const v = vector(p).project(this.view);
    return { x: (v.x + 1) * 0.5 * this.width, y: (1 - v.y) * 0.5 * this.height, z: v.z };
  }
  private pixelSize(p: Vec) {
    return (
      (2 * Math.tan((this.view.fov * Math.PI) / 360) * this.view.position.distanceTo(vector(p))) / this.height
    );
  }

  private guides() {
    const n = this.model?.nodes.find((q) => q.id === this.selected);
    this.handles = [];
    const svg: string[] = [];
    const path = (list: Vec[], color = '#67e6f4', dash = false) => {
      if (list.length < 2) return;
      const pts = list
        .map((p) => {
          const q = this.project(p);
          return q.x.toFixed(1) + ',' + q.y.toFixed(1);
        })
        .join(' ');
      svg.push(
        `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round" ${dash ? 'stroke-dasharray="4 4"' : ''}/>`,
      );
    };
    const dot = (p: Vec, index: number) => {
      const { x, y, z } = this.project(p);
      if (z > 1 || z < -1) return;
      svg.push(`<circle cx="${x}" cy="${y}" r="5" stroke="#c9faff" stroke-width="1.8" fill="#075964"/>`);
      this.handles.push({ x, y, index, point: vector(p) });
    };
    if (n) {
      const box = corners(n);
      const editable = !n.locked && this.action === 'select';
      if (n.points.length && n.kind !== 'block') {
        path(n.points, '#90f6ff', true);
      } else {
        for (const edge of [
          [0, 1, 3, 2, 0],
          [4, 5, 7, 6, 4],
          [0, 4],
          [1, 5],
          [2, 6],
          [3, 7],
        ])
          path(
            edge.map((i) => box[i]),
            '#7be7f3',
            true,
          );
        if (n.kind === 'house') path(pathPoints(n, 'front'));
      }
      if (editable) {
        if (n.points.length) {
          const step = Math.max(1, Math.ceil(n.points.length / 150));
          for (let i = 0; i < n.points.length; i += step) dot(n.points[i], i);
        }
        if (['house', 'block', 'stage', 'tree', 'rock', 'speaker'].includes(n.kind)) {
          const marks: [Axis, string, string, Vec][] = [
            ['width', 'W', '#6de7ee', { x: n.width * 0.5, y: 0, z: n.depth * 0.5 }],
            ['depth', 'D', '#ffbf69', { x: -n.width * 0.5, y: -n.height * 0.5, z: n.depth * 0.5 }],
            [
              'height',
              'H',
              '#97eb9d',
              { x: 0, y: n.height * 0.5 + (n.kind === 'house' ? n.roof : 0), z: n.depth * 0.5 },
            ],
          ];
          for (const [axis, label, color, local] of marks) {
            const point = vector(localToWorld(n, local)),
              projected = this.project(point);
            const v = this.project(point.clone().add(axisOf(n, axis)));
            const dir = new T.Vector2(v.x - projected.x, v.y - projected.y);
            if (dir.length() < 0.7) dir.set(axis === 'depth' ? -1 : 0, axis === 'depth' ? 0.65 : -1);
            dir.normalize();
            const x = Math.max(37, Math.min(this.width - 37, projected.x + dir.x * 46));
            const y = Math.max(15, Math.min(this.height - 15, projected.y + dir.y * 34));
            svg.push(`<path d="M${projected.x} ${projected.y} L${x} ${y}" stroke="${color}" stroke-width="1.8"/>
              <circle cx="${projected.x}" cy="${projected.y}" r="4.5" fill="${color}" stroke="#102336"/>
              <g transform="translate(${x},${y})"><rect x="-34" y="-11" width="68" height="22" rx="7" fill="#0a1625" stroke="${color}"/>
              <text text-anchor="middle" y="4" fill="${color}">${label} ${+n[axis].toFixed(2)} m</text></g>`);
            this.handles.push({ point, axis, x: projected.x, y: projected.y }, { point, axis, x, y });
          }
        }
      }
    }
    if (this.action === 'draw' && this.stroke.length) {
      path(this.stroke, '#ffe292');
      for (const p of this.stroke) {
        const a = this.project(p);
        svg.push(`<circle cx="${a.x}" cy="${a.y}" r="4" fill="#ffe292" stroke="#232327"/>`);
      }
    }
    this.overlay.innerHTML = svg.join('');
  }

  private aim(e: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    const p = new T.Vector2(e.clientX - rect.left, e.clientY - rect.top);
    this.view.updateMatrixWorld();
    this.ray.setFromCamera(new T.Vector2((p.x * 2) / this.width - 1, 1 - (p.y * 2) / this.height), this.view);
    return p;
  }

  private surface(exclude?: string) {
    const objects: T.Object3D[] = [];
    for (const [id, { object }] of this.solids) {
      if (exclude === id) continue;
      object.updateMatrixWorld();
      objects.push(object);
    }
    const [hit] = this.ray.intersectObjects(objects, true);
    if (!hit) return;
    const id = hit.object.parent?.userData.id;
    const n = this.model?.nodes.find((n) => n.id === id);
    const normal = hit.face?.normal.clone().transformDirection(hit.object.matrixWorld) ?? Y.clone();
    if (normal.dot(this.ray.ray.direction) > 0) normal.negate();
    return { id, node: n, point: hit.point.addScaledVector(normal, 0.034), distance: hit.distance };
  }

  private handle(p: T.Vector2) {
    return this.handles.find((h, i) => {
      const axisLabel = h.axis && i > 0 && h.axis === this.handles[i - 1].axis;
      return axisLabel
        ? Math.abs(p.x - h.x) <= 35 && Math.abs(p.y - h.y) <= 13
        : Math.hypot(p.x - h.x, p.y - h.y) < 10;
    });
  }

  private pick() {
    const surface = this.surface(),
      point = V();
    let best = Infinity,
      id: string | null = surface?.id ?? null;
    const tolerance = (2 * Math.tan((this.view.fov * Math.PI) / 360)) / this.height;
    const eye = this.view.position;
    for (const run of this.lamps?.runs ?? []) {
      for (const p of run.points) {
        point.copy(p);
        const distance = eye.distanceTo(point);
        if (surface && distance > surface.distance + 0.19) continue;
        const gap = Math.sqrt(this.ray.ray.distanceSqToPoint(point));
        const radius = distance * tolerance * (run.beam >= 0 ? 12 : 7);
        if (gap < radius && gap < best) {
          best = gap;
          id = run.node.id;
        }
      }
    }
    return id;
  }

  private planeFor(source: Node3D, point: T.Vector3) {
    const { kind } = source;
    const horizontal = kind !== 'window' && kind !== 'door' && kind !== 'light';
    const normal =
      horizontal && this.view.position.y - this.controls.target.y > 0.4
        ? Y
        : kind === 'window' || kind === 'door'
          ? axisOf(source, 'depth')
          : this.view.getWorldDirection(V());
    return new T.Plane().setFromNormalAndCoplanarPoint(normal, point);
  }

  private down = (e: PointerEvent) => {
    if (!this.model || e.button !== 0 || !e.isPrimary || this.drag) return;
    const p = this.aim(e);
    this.empty = undefined;
    if (this.action === 'orbit') {
      this.fit = false;
      return;
    }
    if (this.action === 'draw') {
      e.stopImmediatePropagation();
      const hit = this.surface();
      const at = hit?.point ?? this.ray.ray.intersectPlane(ground, V());
      if (at) {
        const point = plain(at);
        if (this.snap && !hit) {
          point.x = this.round(at.x);
          point.z = this.round(at.z);
        }
        this.events.point(point);
      }
      return;
    }
    const handle = this.handle(p);
    const id = handle ? this.selected : this.pick();
    const n = this.model.nodes.find((n) => n.id === id);
    if (!n) {
      this.empty = p;
      this.fit = false;
      return;
    }
    e.stopImmediatePropagation();
    if (id !== this.selected) {
      this.selected = id;
      this.redraw = true;
      this.events.select(id);
    }
    if (n.locked) return;
    const origin = handle?.point ?? vector(n);
    const plane = this.planeFor(n, origin);
    this.drag = {
      pointer: e.pointerId,
      initial: p,
      source: structuredClone(n),
      handle,
      started: false,
      plane,
      hit: this.ray.ray.intersectPlane(plane, V()) ?? origin,
      elevate: e.shiftKey,
    };
    this.controls.enabled = false;
    this.canvas.setPointerCapture(e.pointerId);
    this.canvas.style.cursor = 'grabbing';
  };

  private round(value: number) {
    return safe(this.snap ? Math.round(10 * value) / 10 : value);
  }

  private along(p: Vec, axis: T.Vector3, delta: T.Vector2) {
    const a = this.project(p),
      b = this.project(vector(p).add(axis));
    const screen = new T.Vector2(b.x - a.x, b.y - a.y);
    return screen.length() < 0.18 / this.pixelSize(p)
      ? -delta.y * this.pixelSize(p)
      : delta.dot(screen) / screen.lengthSq();
  }

  private edit(d: Drag, delta: T.Vector2) {
    const scene = this.model!,
      n = d.source;
    const { handle } = d;
    d.snap = undefined;
    if (handle?.axis) {
      const key = handle.axis,
        axis = axisOf(n, key);
      const length = Math.max(0.15, this.round(n[key] + this.along(handle.point, axis, delta)));
      const center = vector(n).addScaledVector(axis, (length - n[key]) * 0.5);
      updateNode(scene, n.id, { [key]: length, ...plain(center) });
      return;
    }
    const from = handle?.point ?? vector(n);
    const dest = from.clone();
    const pointEdit = handle?.index !== undefined;
    if (d.elevate) {
      dest.y = this.round(from.y + this.along(from, Y, delta));
    } else {
      const pos = this.ray.ray.intersectPlane(d.plane, V());
      if (!pos) return;
      dest.add(pos.sub(d.hit));
      for (const k of ['x', 'y', 'z'] as const)
        if (Math.abs(dest[k] - from[k]) > 0.00001) dest[k] = this.round(dest[k]);
      const hit = n.light ? this.surface(n.id) : undefined;
      if (hit?.node) {
        dest.copy(hit.point);
        const host = hit.node;
        if (this.snap && !pointEdit && n.light && !['panel', 'curtain'].includes(n.light.profile)) {
          let best = Math.max(0.32, this.pixelSize(hit.point) * 16);
          for (const edge of Object.keys(hostEdges(host))) {
            const list = pathPoints(host, edge);
            if (list.length < 2) continue;
            const point = pointAt(list, nearestAnchor(list, hit.point));
            const distance = hit.point.distanceTo(vector(point));
            if (distance < best) {
              best = distance;
              dest.copy(point);
              d.snap = { host: host.id, edge };
            }
          }
        }
      }
    }
    if (handle?.index !== undefined) {
      const points = n.points.slice();
      points[handle.index] = plain(dest);
      updateNode(scene, n.id, { points });
    } else updateNode(scene, n.id, plain(dest));
  }

  private move = (e: PointerEvent) => {
    if (!this.model) return;
    const d = this.drag,
      p = this.aim(e);
    if (!d) {
      if (e.buttons) return;
      this.canvas.style.cursor =
        this.action === 'draw'
          ? 'crosshair'
          : this.action === 'orbit'
            ? 'grab'
            : this.handle(p)
              ? 'move'
              : this.pick()
                ? 'pointer'
                : 'grab';
      return;
    }
    if (d.pointer !== e.pointerId) return;
    e.stopImmediatePropagation();
    const delta = p.sub(d.initial);
    if (!d.started && delta.length() < 3) return;
    try {
      if (!d.started) {
        this.events.start();
        d.started = true;
        if (d.source.light && d.source.parentId) detachNode(this.model, d.source.id);
      }
      this.edit(d, delta);
      this.sync();
      this.events.change();
    } catch (error) {
      this.events.message(error instanceof Error ? error.message : 'Cannot place the selection there.');
    }
  };

  private up = (e: PointerEvent) => {
    const d = this.drag;
    if (!d) {
      if (
        this.empty &&
        e.type === 'pointerup' &&
        this.action === 'select' &&
        this.empty.distanceTo(this.aim(e)) < 3
      ) {
        this.selected = null;
        this.redraw = true;
        this.events.select(null);
      }
      this.empty = undefined;
      return;
    }
    if (d.pointer !== e.pointerId) return;
    e.stopImmediatePropagation();
    this.drag = undefined;
    this.controls.enabled = true;
    this.canvas.style.cursor = 'grab';
    if (this.canvas.hasPointerCapture(d.pointer)) this.canvas.releasePointerCapture(d.pointer);
    if (!d.started) return;
    if (d.source.kind === 'stage') this.sync();
    try {
      if (d.snap && this.model) {
        const host = this.model.nodes.find((q) => q.id === d.snap!.host);
        if (host) {
          snapLight(this.model, d.source.id, host.id, d.snap.edge);
          this.sync();
          this.events.message('Attached to ' + host.name + ' · ' + hostEdges(host)[d.snap.edge]);
        }
      }
    } catch (error) {
      this.events.message(error instanceof Error ? error.message : 'Could not attach to that edge.');
    } finally {
      this.events.commit();
    }
  };

  dispose() {
    this.abort.abort();
    this.resize.disconnect();
    this.controls.dispose();
    discard(this.graph);
    this.renderer?.dispose();
    this.overlay.remove();
    this.canvas.remove();
  }
}
