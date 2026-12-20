import type { AudioAnalysisFrame } from '../types';
import { clamp, patterns, type Cue, type Fixture, type Layer, type Venue } from './model';
import { aerialPose, isHousePath } from './aerial';
import type { Motion } from './motion';
import { blendFraming, type Framing } from './framing';
import { nativeLanes, type NativeFrame } from './nativeFrame';
import { goboWheels, type GoboMask } from './goboSlots';
import { beamDefaults } from './beamControl';
import { zoomRange } from './touring';
import { battenSign } from './fixtureAxis';
import type { PoseTiming } from './transition';
import type { TrackingKey } from './trackingKeys';
import { canAimAt, focusPathFrame, panLimit, pathMover, tiltLimit } from './focusPath';
import type { StrobeSpec } from './strobe';

// Projection readouts may describe physical inserts beyond the generic
// pattern picker. Keep the extra names out of the show and command schemas.
export function projectedName(gobo: GoboMask['gobo'] = 'open') {
  if (gobo === 'triangles') return 'Nested triangle';
  if (gobo === 'squares') return 'Circle of squares';
  return patterns[gobo];
}

export interface Point {
  x: number;
  y: number;
  depth: number;
}
export interface Aim {
  native?: NativeFrame;
  pan: number;
  tilt: number;
  zoom?: number;
  focusDistance?: number;
  /** Clear aperture and diffusion are normalized independently of the zoom lens. */
  iris?: number;
  frost?: number;
  framing?: Framing;
  gobo?: GoboMask['gobo'];
  /** Additional masks on the matched image only. No output attributes. */
  extraGobos?: readonly GoboMask[];
  /** Catalog-qualified positions, independent of simulated artwork. */
  fixedGobo?: string;
  indexedGobo?: string;
  secondGobo?: string;
  prism1?: string;
  prism2?: string;
  rotation?: number;
  strobe?: StrobeSpec;
  strobeTube?: number;
  panSpin?: number;
  tiltSpin?: number;
}
export type HeadLayer = Motion & {
  layer: Layer;
  amount: number;
  mask?: Set<string>;
  pathAim?: ReturnType<typeof focusPathFrame>;
};
const rad = Math.PI / 180;
const tau = Math.PI * 2;
const panSpeed = 155;
const pathSpeed = 0.93;
const beatAccent = 0.2;
const mount = (f: Fixture) => (f.group === 'floor' ? -1 : 1);
export const isLamp = (f: Fixture) => f.kind === 'moving_head' || f.kind === 'spot';
export const lens = (f: Fixture) => f.zoom ?? (f.kind === 'spot' ? 22 : 7.5);

// World coordinates have +Y down and +depth upstage. Pan rotates the yoke around
// vertical. Signed tilt tips the barrel off its mount axis towards or away from the audience.
export function axes(f: Fixture, aim: Aim) {
  const p = aim.pan * rad,
    t = aim.tilt * rad;
  const sp = Math.sin(p),
    cp = Math.cos(p),
    st = Math.sin(t),
    ct = Math.cos(t);
  return {
    ray: { x: sp * st, y: mount(f) * ct, depth: -cp * st },
    right: { x: cp, y: 0, depth: sp },
    up: { x: sp * ct, y: -mount(f) * st, depth: -cp * ct },
  };
}

export function aimAtPoint(f: Fixture, v: Venue, point: Point): { pan: number; tilt: number } {
  const dx = (point.x - f.x) * v.width;
  const dy = (point.y - f.y) * v.height * mount(f);
  const dz = (point.depth - f.depth) * v.depth;
  const radius = Math.hypot(dx, dz);
  if (radius < 1e-8) return { pan: f.pan, tilt: dy >= 0 ? 0 : 90 };
  let pan = Math.atan2(dx, -dz) / rad;
  let tilt = Math.atan2(radius, Math.max(0, dy)) / rad;
  // Same line of sight using the other side of the yoke. Avoid winding a full turn.
  if (Math.abs(pan) > 90) {
    pan -= Math.sign(pan) * 180;
    tilt = -tilt;
  }
  return { pan, tilt };
}

function zoomLimit(f: Fixture, value: number) {
  if (!f.personality || (!f.personality.catalog && !f.personality.channels.some((c) => c.role === 'zoom' && c.range))) return value;
  const range = zoomRange(f.personality);
  return clamp(value, Math.min(range[0], range[1]), Math.max(range[0], range[1]));
}

/** A stored focus must actually intersect the target. Do not project an
 * impossible target onto the nearest motor stop or the mount horizon. */
export function pointAim(f: Fixture, v: Venue, p: Point): Aim | undefined {
  if (!canAimAt(f, v, p)) return;
  const aim = aimAtPoint(f, v, p);
  if (Math.abs(aim.pan) <= panLimit(f) && Math.abs(aim.tilt) <= tiltLimit(f)) return aim;
}

// Stay on the same side of the yoke for the whole figure. Re-solving the
// shortest pan independently at each sample can flip the barrel 180° as the
// target crosses the depth of its fixture. A directly vertical key stays put.
function orbitPoint(f: Fixture, v: Venue, p: Point, anchor: Aim, x: number, z: number, travel: number): Aim {
  const dx = (p.x - f.x) * v.width,
    dz = (p.depth - f.depth) * v.depth;
  const radius = travel * Math.min(0.45 * Math.hypot(dx, dz), 0.21 * Math.min(v.width, v.depth));
  if (radius < 1e-6) return anchor;
  const ux = dx + clamp(radius * clamp(x, -1, 1), -p.x * v.width, (1 - p.x) * v.width);
  const uz = dz + clamp(radius * clamp(z, -1, 1), -p.depth * v.depth, (1 - p.depth) * v.depth);
  const turn = Math.atan2(dx * uz - dz * ux, dx * ux + dz * uz) / rad;
  const tilt =
    (Math.sign(anchor.tilt) * Math.atan2(Math.hypot(ux, uz), Math.abs(p.y - f.y) * v.height)) / rad;
  const panMax = panLimit(f),
    tiltMax = tiltLimit(f);
  return { pan: clamp(anchor.pan + turn, -panMax, panMax), tilt: clamp(tilt, -tiltMax, tiltMax) };
}

export function along(p: Point, v: Venue, direction: Point, meters: number): Point {
  return {
    x: p.x + (direction.x * meters) / v.width,
    y: p.y + (direction.y * meters) / v.height,
    depth: p.depth + (direction.depth * meters) / v.depth,
  };
}

interface Rank {
  side: number;
  index: number;
  fraction: number;
}
// Pairs are ordered from center out on each flying bar or wing. Repatching a row
// never changes the sequence; mirrored fixtures share the same point in the phrase.
export function rankHeads(fixtures: Fixture[]) {
  const groups = new Map<string, Fixture[]>();
  const ranks = new Map<string, Rank>();
  for (const f of fixtures) {
    if (!isLamp(f) && !f.optic) continue;
    const key = f.group + (f.x < 0.5 ? 'L' : 'R');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(f);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => Math.abs(a.x - 0.5) - Math.abs(b.x - 0.5) || a.y - b.y || a.depth - b.depth);
    group.forEach((f, index) =>
      ranks.set(f.id, {
        side: f.x < 0.5 ? -1 : 1,
        index,
        fraction: index / Math.max(1, group.length - 1),
      }),
    );
  }
  return ranks;
}

export function pathFor(layer: Layer, f: Fixture) {
  if (layer.movement && layer.movement !== 'auto') return layer.movement;
  switch (layer.effect) {
    case 'solid':
      return 'hold';
    case 'fan':
      return 'fan';
    case 'vortex':
    case 'tunnel':
      return 'figure8';
    case 'mirror':
    case 'impact':
      return 'cross';
    case 'sweep':
    case 'pixels':
      return 'wave';
    case 'rainbow':
    case 'concert':
    case 'cascade':
      return 'ballyhoo';
    case 'aurora':
    case 'constellation':
      return 'circle';
    case 'flyout':
      return 'flyout';
    case 'tiltChase':
      return 'wavefront';
    case 'strobe':
    case 'thunder':
    case 'tungsten':
    case 'matrixScan':
      return 'hold';
    default:
      return f.group === 'floor' ? 'circle' : f.group === 'wings' ? 'cross' : 'wave';
  }
}

const pathPriority = 16;
// Keep tracking intent out of saved aims. A cue fade, mark or live pickup
// that replaces the target loses the association and uses normal damping.
const panTracking = new WeakMap<Aim, object>();
const tiltTracking = new WeakMap<Aim, object>();
/** Only the motors on a continuous path receive velocity feedforward. */
export function followAxes(aim: Aim, pan?: object, tilt?: object) {
  if (pan) panTracking.set(aim, pan);
  if (tilt) tiltTracking.set(aim, tilt);
}
export function movementPriority(l: Layer, canFollow = true) {
  if (canFollow && l.focusPath?.active && !isHousePath(l.movement)) return pathPriority;
  const explicit = l.point || (l.movement && l.movement !== 'auto');
  if (!explicit && l.inheritMotion) return -1;
  return (explicit ? 8 : 0) + (l.mask ? 4 : l.target !== 'all' ? 2 : 1);
}

export function targetPose(
  f: Fixture,
  v: Venue,
  rank: Rank,
  cue: Cue,
  layers: HeadLayer[],
  time: number,
  audio: AudioAnalysisFrame,
  preview = true,
): Aim {
  const saved = Object.hasOwn(cue.focus, f.id);
  const base = saved ? cue.focus[f.id] : f;
  const out: Aim = { pan: base.pan, tilt: base.tilt };
  let chosen: HeadLayer | undefined,
    priority = 0,
    keyedZoom = false;
  // An active focus path on a compatible head has first priority. Otherwise
  // explicit motion wins, followed by masked and grouped automatic looks.
  for (let i = 0; i < layers.length; i++) {
    const row = layers[i];
    const l = row.layer;
    if (!l.level || !(row.mask ? row.mask.has(f.id) : l.target === 'all' || l.target === f.group)) continue;
    const score = movementPriority(l, !l.focusPath?.active || pathMover(f));
    if (score >= priority) {
      chosen = row;
      priority = score;
    }
    if (l.zoom !== undefined) {
      out.zoom = l.zoom;
      keyedZoom = row.turns !== undefined;
    }
    if (l.gobo !== undefined) out.gobo = l.gobo;
    if (l.iris !== undefined) out.iris = l.iris;
    if (l.focusDistance !== undefined) out.focusDistance = l.focusDistance;
    if (l.frost !== undefined) out.frost = l.frost;
    if (l.framing !== undefined) out.framing = l.framing;
    if (l.strobe !== undefined) out.strobe = l.strobe;
    if (l.panSpin !== undefined) out.panSpin = l.panSpin;
    if (l.tiltSpin !== undefined) out.tiltSpin = l.tiltSpin;
  }
  if (out.strobe === undefined && f.strobe !== undefined) out.strobe = f.strobe;
  if (out.strobe?.tube !== undefined && out.strobeTube === undefined) out.strobeTube = out.strobe.tube;
  if (out.iris === undefined && f.iris !== undefined) out.iris = f.iris;
  if (out.frost === undefined && f.frost !== undefined) out.frost = f.frost;
  if (!out.framing && f.framing) out.framing = f.framing;
  if (f.personality?.catalog) beamDefaults(f.personality, out);
  if (out.zoom === undefined && f.zoom !== undefined) out.zoom = f.zoom;
  const keyed = chosen?.turns !== undefined;
  if ((keyedZoom || keyed) && out.zoom !== undefined) out.zoom = zoomLimit(f, out.zoom);
  // Even a zero travel key or a held focus must stay inside the replacement
  // head's travel. A batten's motor uses its own mounting axis below.
  if (keyed && f.personality && !f.optic) {
    const pan = panLimit(f),
      tilt = tiltLimit(f);
    out.pan = clamp(out.pan, -pan, pan);
    out.tilt = clamp(out.tilt, -tilt, tilt);
  }
  if (out.gobo === undefined && f.gobo !== undefined) out.gobo = f.gobo;
  if (out.focusDistance === undefined && f.focusDistance !== undefined) out.focusDistance = f.focusDistance;
  if (!chosen || f.optic === 'hybrid' || f.optic === 'tungsten') {
    if (f.optic === 'hybrid' || f.optic === 'tungsten') {
      return {
        pan: f.pan,
        tilt: f.tilt,
        zoom: f.zoom ?? (f.optic === 'tungsten' ? 55 : 42),
        ...(out.strobe ? { strobe: out.strobe } : {}),
        ...(out.strobeTube !== undefined ? { strobeTube: out.strobeTube } : {}),
      };
    }
    return out;
  }
  // Preview continuous infinite 360° pan/tilt spin (Ayrton Cobra, Rivale, MegaPointe).
  if (preview && (out.panSpin || out.tiltSpin)) {
    if (out.panSpin) {
      const p = (out.pan + out.panSpin * 180 * time) % 360;
      out.pan = p > 180 ? p - 360 : p < -180 ? p + 360 : p;
    }
    if (out.tiltSpin) {
      const t = (out.tilt + out.tiltSpin * 180 * time) % 360;
      out.tilt = t > 180 ? t - 360 : t < -180 ? t + 360 : t;
    }
  }
  const l = chosen.layer;
  const path = pathFor(l, f);
  if (priority === pathPriority) {
    if (!saved) {
      const solve = chosen.pathAim ?? focusPathFrame(l.focusPath!, time - cue.time);
      const aim = solve(f, v);
      if (aim) {
        Object.assign(out, aim);
        followAxes(out, l.focusPath, l.focusPath);
      }
    }
    return out;
  }
  // House choreography is always a separate preview, never a physical
  // position command. An individual cue focus overrides the shared point.
  const point = l.point && !isHousePath(path) ? l.point : undefined;
  const anchor = point && !saved ? pointAim(f, v, point) : undefined;
  if (point && !anchor) return out;
  if (anchor) {
    Object.assign(out, anchor);
    if (!l.movement || l.movement === 'auto') return out;
  }
  const { side, fraction, index } = rank;
  const phase = l.phase ?? 0.55;
  const travel = l.travel ?? 0.65;
  const rate = l.speed / (1 + Math.max(0, l.speed - 1) * 0.19);
  const reactivity = l.signal === 'off' ? 0 : l.amount;
  const response = audio.active ? reactivity : 0;
  // Differentiate the phase offset to get its speed contribution. Dividing
  // by beat frequency keeps an accent within 20% of the path speed even at
  // fast tempos. A fixed radian offset made the yoke reverse on every beat.
  const beatSpeed = tau * Math.max(1, (audio.bpmEstimate || 120) / 60);
  const accent = (pathSpeed * beatAccent * Math.sin((audio.beatPhase ?? 0) * tau)) / beatSpeed;
  const phrase = (accent + 0.52 * audio.buildTension) * response;
  // A musical path uses a complete figure, even when its natural oscillator
  // periods are incommensurable. It has no dependence on global elapsed time.
  const clock = keyed ? tau * chosen.turns! : time * pathSpeed * rate + phrase * Math.min(1, rate);
  const theta = clock + tau * fraction * phase;
  if (out.gobo && out.gobo !== 'open')
    out.rotation = side * ((keyed ? clock : 0.27 * rate * time) + phase * fraction * tau);
  if (path === 'hold' || travel === 0) return out;
  // Older static sweeps store their row offset on top of the recorded focus.
  if (!keyed && l.effect === 'sweep' && !l.movement && !l.speed) {
    out.pan = clamp(out.pan + l.spread * chosen.amount * 22 * Math.sin(f.x * 7), -180, 180);
    return out;
  }
  if (saved && (!l.movement || l.movement === 'auto')) return out;
  if (isHousePath(path)) {
    // Never steer the stage key or sandstone specials out to the crowd.
    // The physical yoke holds the programmed focus, including during fades.
    if (!preview || saved || f.focus === 'Key light' || base.tilt < -40 || f.kind === 'spot') {
      if (!keyed) out.zoom = l.zoom ?? f.zoom;
      return out;
    }
    const fly = aerialPose(
      path,
      rank,
      f.depth,
      mount(f) < 0,
      f.optic === 'batten',
      keyed && path === 'flyout'
        ? clock / 1.4
        : keyed && path === 'search'
          ? Math.PI * (1 - Math.cos(clock))
          : clock,
      travel,
      l.spread,
      phase,
      f.rotation,
    );
    const aerial = {
      ...out,
      ...fly,
      zoom: keyed ? (l.zoom !== undefined ? out.zoom : zoomLimit(f, fly.zoom)) : (l.zoom ?? fly.zoom),
    };
    if (keyed && travel < 0.35) {
      // Enter and leave the house preview from the programmed look, without
      // snapping to the base elevation of an already airborne fan.
      const weight = travel / 0.35;
      return blendPose(f, out, aerial, weight * weight * (3 - 2 * weight));
    }
    return aerial;
  }
  if (f.optic === 'batten') {
    const stroke =
      path === 'pendulum'
        ? Math.sin(clock)
        : path === 'cross'
          ? (index % 2 ? -1 : 1) * Math.sin(clock)
          : path === 'fan'
            ? side * fraction * (0.5 + 0.5 * Math.cos(clock))
            : path === 'sweep'
              ? Math.sin(clock + tau * f.x * phase)
              : path === 'figure8'
                ? Math.sin(theta * 2)
                : path === 'diamond'
                  ? (2 / Math.PI) * Math.asin(0.98 * Math.sin(theta))
                  : Math.sin(theta);
    const deflection = stroke * travel * (12 + 30 * l.spread);
    const range = tiltLimit(f);
    if (battenSign(f)) {
      out.pan = clamp(base.pan + deflection, keyed ? -range : -180, keyed ? range : 180);
      out.tilt = base.tilt;
    } else {
      out.pan = 0;
      out.tilt = clamp(base.tilt + deflection, keyed ? -range : -90, keyed ? range : 90);
    }
    return out;
  }
  if (chosen.fan && !l.movement && l.phase === undefined && l.travel === undefined && layers.length === 1) {
    out.pan = clamp(out.pan + (f.x * 2 - 1) * chosen.fan.pan, -180, 180);
    out.tilt = clamp(out.tilt + chosen.fan.tilt, -90, 90);
    return out;
  }

  // Trace paths on a physical plane in the venue. Yoke rotation and tilt must
  // change together to preserve spacing as the heads sweep across the deck.
  const floor = mount(f) < 0;
  const towardBack = base.tilt < 0 || (floor && base.tilt === 0);
  const room = towardBack ? 1 - f.depth : f.depth;
  const opening = 0.48 + 0.52 * l.spread;
  const mix = travel * (0.64 + 0.36 * l.level);
  const pulse = 0.5 + 0.5 * Math.sin(theta);
  let center = 0.5,
    back = 0.5;
  let x = f.x,
    depth = 0.52,
    height = floor ? 0.06 : 1;
  switch (path) {
    case 'pendulum':
      center = 0.5 + side * (0.14 + 0.28 * fraction);
      back = 0.495;
      x = center + 0.22 * opening * Math.sin(clock);
      depth = 0.22 + 0.55 * (0.5 + 0.5 * Math.cos(2 * clock));
      break;
    case 'diamond': {
      // A rounded four-corner path, with short dwell at each focus.
      const ramp = (angle: number) => (2 / Math.PI) * Math.asin(0.98 * Math.sin(angle));
      x = 0.5 + side * opening * 0.43 * ramp(theta);
      depth = 0.5 + 0.46 * ramp(theta + Math.PI / 2);
      break;
    }
    case 'corkscrew': {
      const radius = 0.06 + 0.39 * (0.5 + 0.5 * Math.cos(theta * (keyed ? 1 : 0.4)));
      x = 0.5 + side * opening * radius * Math.sin(theta * (keyed ? 2 : 1.75));
      depth = 0.5 + radius * Math.cos(theta * (keyed ? 2 : 1.75));
      break;
    }
    case 'circle':
    case 'figure8': {
      const loop = path === 'figure8';
      center = 0.5 + (f.x - 0.5) * 0.52;
      back = 0.53;
      x = center + side * opening * (loop ? 0.32 : 0.21) * Math.sin(theta);
      depth = back + 0.39 * Math.cos(theta * (loop ? 2 : 1));
      break;
    }
    case 'ballyhoo': {
      const orbit = theta * (keyed ? 1 : 1.21) + phase * index * 2.4;
      x = 0.5 + side * opening * (0.35 * Math.sin(orbit) + 0.13 * Math.sin((keyed ? 3 : 2.17) * orbit));
      back = 0.54;
      depth = back + 0.4 * Math.cos((keyed ? 2 : 1.37) * orbit);
      height = floor ? 0.12 + 0.46 * pulse : f.y + (1 - f.y) * (0.63 + 0.37 * Math.cos(orbit) ** 2);
      break;
    }
    case 'cross': {
      center = 0.5 - side * opening * 0.11;
      back = 0.56;
      x = 0.5 + side * opening * (0.46 * Math.cos(theta) - 0.11);
      depth = back + 0.31 * Math.sin(theta);
      height = floor ? 0.11 : Math.min(1, f.y + 0.23 + 0.78 * pulse);
      break;
    }
    case 'fan': {
      center = 0.5 + (f.x - 0.5) * 0.32 * opening;
      back = 0.515;
      const fan = 0.5 + 0.5 * Math.sin(clock + phase * fraction * 1.2);
      x = 0.5 + (f.x - 0.5) * (2.72 * fan - 1.04) * opening;
      depth = 0.14 + 0.75 * fan;
      break;
    }
    case 'wave':
    case 'sweep': {
      const wave = clock + tau * phase * (f.x + f.y * 0.28);
      const angle = path === 'sweep' ? clock + phase * fraction * 0.38 : wave;
      center = 0.5 + (f.x - 0.5) * 0.54;
      back = 0.52;
      const width = opening * 0.38;
      x = center + width * Math.sin(angle);
      const turn = Math.cos(angle);
      depth = back + 0.36 * turn;
      if (!keyed && (!l.movement || l.movement === 'auto')) {
        // Near vertical, pan speed is lateral speed divided by horizontal
        // throw. Keep the automatic wave on an ellipse wide enough for the
        // simulated yoke to track the centre crossing. Leave the far edge,
        // explicit paths, stored focuses and programmed keys untouched.
        // Size from the programmed mix so a silent frame cannot shift the path.
        const speed = pathSpeed * (rate + beatAccent * reactivity * Math.min(1, rate));
        const throwM = (width * v.width * speed * mix) / (panSpeed * rad);
        const near = clamp(throwM / (Math.max(0.1, room) * v.depth), 0.16, 0.88);
        depth += (near - 0.16) * (0.5 - 0.5 * turn);
      }
      break;
    }
  }
  if (point && anchor) {
    // Remove the stage-wide bank offsets, leaving a local path in metres
    // at the stored height. Scale travel about the point.
    const offset = orbitPoint(f, v, point, anchor, (x - center) * 2.3, (depth - back) * 2.3, travel);
    return Object.assign(out, offset);
  }
  // Preserve a non-zero depth offset through the pivot. This avoids the
  // pan singularity of a beam passing directly through vertical.
  const rockWash = v.backdrop === 'rock' && base.tilt < -40 && (!l.movement || l.movement === 'auto');
  // The steeply back-aimed wash bank skims the two rock faces. Keep the
  // deck and aerial banks independent, and allow explicit paths to override.
  const goal = aimAtPoint(
    f,
    v,
    rockWash
      ? {
          x: 0.5 + side * (0.42 - 0.072 * fraction + 0.079 * Math.sin(theta * (keyed ? 1 : 1.35))),
          y: floor
            ? 0.09 + 0.31 * fraction + 0.13 * Math.cos(theta)
            : f.y + (1 - f.y) * (0.062 + 0.23 * pulse),
          depth: 1,
        }
      : {
          x,
          y: height,
          depth: f.depth + (towardBack ? 1 : -1) * Math.max(0.1, room) * depth,
        },
  );
  const maxPan = keyed ? panLimit(f) : 180,
    maxTilt = keyed ? tiltLimit(f) : 90;
  out.pan = clamp(base.pan + (goal.pan - base.pan) * mix, -maxPan, maxPan);
  out.tilt = clamp(base.tilt + (goal.tilt - base.tilt) * mix, -maxTilt, maxTilt);
  if (out.zoom === undefined) {
    const wide = l.effect === 'aurora' || l.effect === 'wash';
    const width = f.kind === 'spot' ? 22 : wide ? 12 : 6.5;
    out.zoom = clamp(
      width * (0.72 + 0.61 * pulse) * (keyed ? 1 : 1 - audio.buildTension * response * 0.24),
      2,
      60,
    );
    if (keyed) out.zoom = zoomLimit(f, out.zoom);
  }
  return out;
}

export function blendPose(
  f: Fixture,
  from: Aim,
  to: Aim,
  mix: number,
  beam = mix,
  detail?: PoseTiming,
  // A head entering or leaving a playback mask moves against the underlying
  // look. Its clock follows the step, then the fader scales its contribution.
  level = 1,
  release = false,
): Aim {
  const fraction = (t: number) => level * (release ? 1 - t : t);
  const at = (a: number, b: number, t: number) => a * (1 - t) + b * t;
  const result: Aim = {
    pan: at(from.pan, to.pan, fraction(detail?.[battenSign(f) ? 'tilt' : 'pan'] ?? mix)),
    tilt: at(from.tilt, to.tilt, fraction(detail?.tilt ?? mix)),
  };
  if (from.zoom !== undefined || to.zoom !== undefined)
    result.zoom = at(from.zoom ?? lens(f), to.zoom ?? lens(f), fraction(detail?.zoom ?? beam));
  if (from.native || to.native) {
    const native: NativeFrame = {};
    for (const key of nativeLanes)
      if (from.native?.[key] !== undefined || to.native?.[key] !== undefined)
        native[key] = at(
          from.native?.[key] ?? 0,
          to.native?.[key] ?? 0,
          fraction(detail?.[key] ?? detail?.framing ?? beam),
        );
    result.native = native;
  }
  if (from.framing || to.framing)
    result.framing = blendFraming(
      from.framing ?? f.framing,
      to.framing ?? f.framing,
      fraction(detail?.framing ?? beam),
    );
  if (from.iris !== undefined || to.iris !== undefined)
    result.iris = at(from.iris ?? f.iris ?? 1, to.iris ?? f.iris ?? 1, fraction(detail?.iris ?? beam));
  if (from.frost !== undefined || to.frost !== undefined)
    result.frost = at(from.frost ?? f.frost ?? 0, to.frost ?? f.frost ?? 0, fraction(detail?.frost ?? beam));
  if (from.focusDistance !== undefined || to.focusDistance !== undefined) {
    const home = f.focusDistance ?? (f.personality && !f.personality.catalog ? 0 : 0.5);
    result.focusDistance = at(
      from.focusDistance ?? home,
      to.focusDistance ?? home,
      fraction(detail?.focusDistance ?? beam),
    );
  } else if (f.focusDistance !== undefined) result.focusDistance = f.focusDistance;
  const pattern = fraction(detail?.pattern ?? detail?.gobo ?? beam) < 0.5 ? from : to;
  if (pattern.gobo) result.gobo = pattern.gobo;
  for (const key of goboWheels) {
    const source = fraction(detail?.[key] ?? detail?.gobo ?? beam) < 0.5 ? from : to;
    if (source[key] !== undefined) result[key] = source[key];
  }
  if (pattern.rotation !== undefined) result.rotation = pattern.rotation;
  const active = mix < 0.5 ? from : to;
  if (active.strobe) result.strobe = active.strobe;
  if (from.strobeTube !== undefined || to.strobeTube !== undefined)
    result.strobeTube = at(from.strobeTube ?? 0, to.strobeTube ?? 0, fraction(beam));
  if (from.panSpin !== undefined || to.panSpin !== undefined)
    result.panSpin = at(from.panSpin ?? 0, to.panSpin ?? 0, fraction(mix));
  if (from.tiltSpin !== undefined || to.tiltSpin !== undefined)
    result.tiltSpin = at(from.tiltSpin ?? 0, to.tiltSpin ?? 0, fraction(mix));
  return result;
}

// A live lens sample, shared by the preview and output drives. The array
// identity changes on a new cue or edit. Never attach it to a saved pose.
export type ZoomSample = { keys: readonly TrackingKey[]; age: number; target: number; span: number };
type LensTravel = { range: readonly [number, number]; step?: number };

// The encoder parks an unassigned lens at its narrow end, even when
// increasing channel values close the lens. Releasing a claim must be
// rate limited on its way there, just like any other target.
function lensAngle(zoom: number | undefined, travel?: LensTravel) {
  if (!travel) return zoom;
  const [min, max] = travel.range;
  return clamp(zoom ?? min, min, max);
}

function limitLens(old: number | undefined, goal: number | undefined, step?: number) {
  if (step === undefined || goal === undefined || old === undefined) return goal;
  return clamp(goal, old - step, old + step);
}

// A bounded critically damped response approximates the yoke's inertia without
// allowing a large frame delta to teleport a head. Paused inspection remains exact.
export class HeadDrive {
  private panRate = 0;
  private tiltRate = 0;
  private clock?: number;
  private priorPanPath?: object;
  private priorTiltPath?: object;
  private priorZoom?: ZoomSample;
  private priorPan = 0;
  private priorTilt = 0;
  constructor(private position: Aim) {}

  update(goal: Aim, now: number | undefined, zoom?: ZoomSample, travel?: LensTravel, ownGoal = false) {
    const prior = this.clock;
    const previousZoom = this.priorZoom;
    this.priorZoom = zoom;
    this.clock = now;
    // Follow the velocity of a continuous recorded move. Damping against
    // zero velocity trails a walking performer even at constant speed.
    // A seek, hard cut, new path or paused frame starts without a lead.
    const panPath = panTracking.get(goal);
    const tiltPath = tiltTracking.get(goal);
    const elapsed = (now ?? 0) - (prior ?? 0);
    const continuous = elapsed > 1e-5 && elapsed <= 0.1;
    const { pan: targetPan, tilt: targetTilt } = goal;
    const vp = continuous && panPath && panPath === this.priorPanPath ? (targetPan - this.priorPan) / elapsed : 0;
    const vt = continuous && tiltPath && tiltPath === this.priorTiltPath ? (targetTilt - this.priorTilt) / elapsed : 0;
    const follow = Math.abs(vp) <= panSpeed && Math.abs(vt) <= 115;
    this.priorPan = targetPan;
    this.priorTilt = targetTilt;
    this.priorPanPath = panPath;
    this.priorTiltPath = tiltPath;
    const targetZoom = lensAngle(goal.zoom, travel);
    const oldZoom = lensAngle(this.position.zoom, travel);
    if (prior === undefined || now === undefined) {
      this.panRate = this.tiltRate = 0;
      // A connected manual desk can keep its lens clock while the rest
      // of the pose is inspected at a stopped transport position.
      const angle = limitLens(oldZoom, targetZoom, travel?.step);
      return (this.position = angle === goal.zoom ? goal : { ...goal, zoom: angle });
    }
    const old = this.position;
    let dt = clamp(now - prior, 0, 0.1);
    // Keep the integrator independent of each fixture's optional optical fields.
    // Preserve the exact substep sequence, including the fractional last step.
    let { pan, tilt } = old;
    let { panRate, tiltRate } = this;
    // A detached renderer can transfer a fresh goal after its last read.
    // Retained frames, recall poses and the preview drive never share it.
    const next = ownGoal && old !== goal ? goal : { ...goal };
    if (oldZoom !== undefined && targetZoom !== undefined) {
      const response = 1 - Math.exp(-dt * 11);
      const error = targetZoom - oldZoom;
      next.zoom = oldZoom + error * response;
      if (
        continuous &&
        zoom &&
        zoom.keys === previousZoom?.keys &&
        zoom.age > previousZoom.age &&
        zoom.age - previousZoom.age <= 0.1
      ) {
        // A recorded lens move already describes the trajectory. Damp the
        // residual error, not the trajectory itself. Cuts and excessive
        // steps keep the ordinary response. Never pass the target or move
        // farther than the existing full-range step response permits.
        const delta = zoom.target - previousZoom.target;
        const limit = zoom.span * response;
        if (delta * error > 0 && Math.abs(delta) <= limit) {
          const step = error * response + delta * (1 - response);
          const bound = Math.min(Math.abs(error), limit);
          next.zoom = oldZoom + clamp(step, -bound, bound);
        }
      }
      if (travel) next.zoom = limitLens(oldZoom, next.zoom, travel.step);
    }
    while (dt > 0) {
      const h = Math.min(dt, 1 / 120);
      const ap =
        (targetPan - pan - (follow ? vp * dt : 0)) * 196 + ((follow ? vp : 0) - panRate) * 28;
      const at =
        (targetTilt - tilt - (follow ? vt * dt : 0)) * 225 + ((follow ? vt : 0) - tiltRate) * 30;
      panRate = clamp(panRate + clamp(ap, -830, 830) * h, -panSpeed, panSpeed);
      tiltRate = clamp(tiltRate + clamp(at, -630, 630) * h, -115, 115);
      pan = clamp(pan + panRate * h, -180, 180);
      tilt = clamp(tilt + tiltRate * h, -90, 90);
      dt -= h;
    }
    this.panRate = panRate;
    this.tiltRate = tiltRate;
    next.pan = pan;
    next.tilt = tilt;
    return (this.position = next);
  }
}
