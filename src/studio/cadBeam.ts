import { bodyFrame, stageBodies } from './bodyLibrary';
import type { Frame } from './engine';
import type { EquipmentBody } from './equipment';
import { articulate, place, stageOptics } from './equipmentPose';
import { pathMover } from './focusPath';
import { headScale, lampRGB } from './gpu/emitters';
import { hazeRange } from './gpu/haze';
import { axes, isLamp, lens, pointAim, type Aim } from './heads';
import type { Fixture, Show, Venue } from './model';
import { beamEnvelope, fixtureGate } from './optics';
import { beamTangent, stagePhotometry } from './photometry';
import { activeFit, prismOptics, splitSlopes } from './prismPreview';

/** All distances in metres from deck front left. The major axis angle is
 * in radians from +X towards increasing depth. The geometric axis hit need
 * not be the centre of the ellipse or a bright part of a gobo. */
type Mark = { x: number; depth: number };
export type BeamSpot = {
  state: string;
  lit: boolean;
  hit?: Mark;
  diameter?: number;
  throwM?: number;
  ellipse?: Mark & { width: number; length: number; angle: number };
  clipped?: boolean;
  calibrated?: boolean;
  note?: string;
};

type Head = {
  f: Fixture;
  splitter?: ReturnType<typeof prismOptics>;
  mount?: { body: EquipmentBody; base: number[] };
};

/** Build once per geometry revision, including when imported bodies are rebound.
 * Respect the GPU's body budgets even when comparing just two fixtures. */
export function beamRig(show: Show) {
  const heads = new Map<string, Head>();
  for (const f of show.fixtures) {
    if (isLamp(f)) heads.set(f.id, { f, splitter: prismOptics(f) });
  }
  for (const [body, batch] of stageBodies(show.fixtures).batches) {
    for (const { fixture, stock } of batch) {
      const head = heads.get(fixture.id);
      if (head) head.mount = { body, base: bodyFrame(fixture, body, show.venue, stock) };
    }
  }
  return { show, heads, slopes: new Float64Array(40), rgb: new Float32Array(3) };
}

type Rig = ReturnType<typeof beamRig>;

function genericPivot(f: Fixture, v: Venue) {
  const size = headScale(f, v.width, v.height);
  const y = Math.min(f.y * v.height, v.height - size * (f.group === 'floor' ? 0.387 : 0.275));
  return { size, y };
}

// Match BodyStage and the fallback barrel in gpu/renderer.ts. The pupil is
// displaced from the mount and moves with the yoke, including on MVR bodies.
function pupil({ f, mount }: Head, v: Venue, aim: Aim) {
  if (mount) {
    const { body, base } = mount;
    const optics = stageOptics(body, articulate(body, aim.pan, -aim.tilt, base));
    if (optics) return optics;
  }
  const { size, y } = genericPivot(f, v);
  const { ray } = axes(f, aim);
  const offset = size * 0.235;
  return {
    origin: [f.x * v.width + ray.x * offset, y + ray.y * offset, f.depth * v.depth + ray.depth * offset],
    ray,
    radius: 0.116 * size,
    angle: undefined,
  };
}

// Suppress only floating point error for points on an exact deck edge.
function edge(n: number, max: number) {
  return Math.abs(n) < 1e-9 ? 0 : Math.abs(n - max) < 1e-9 ? max : n;
}

function inside(v: Venue, p: Mark) {
  return p.x >= 0 && p.x <= v.width && p.depth >= 0 && p.depth <= v.depth;
}

function crossing(v: Venue, { origin: [x, y, z], ray }: ReturnType<typeof pupil>) {
  if (!(ray.y > 1e-6)) return;
  const t = (v.height - y) / ray.y;
  if (!(t > 0.04)) return; // near plane of the projected image
  const hit = { x: edge(x + t * ray.x, v.width), depth: edge(z + t * ray.depth, v.depth) };
  return { t, hit };
}

/** A virtual flat receiver, before scenery occlusion, texture, exposure or
 * gobo cutouts. Only a lit single axis that reaches this deck gets a mark. */
export function beamSpot(rig: Rig, id: string, frame: Frame): BeamSpot {
  const head = rig.heads.get(id);
  if (!head) return { state: 'No beam', lit: false };
  const { f, splitter } = head;
  const { venue: v, master } = rig.show;
  if (!f.enabled) return { state: 'Muted', lit: false };
  const programmed = frame.aim.get(id);
  const aim = programmed ?? f;
  const gate = fixtureGate(f, aim);
  if ((gate && !gate.area) || aim.iris === 0 || f.accessory?.transmission === 0)
    return { state: 'Closed', lit: false };
  const rgb = frame.rgb.get(id);
  if (!master || !rgb || !lampRGB(rgb, rig.rgb, 0)) return { state: 'Dark', lit: false };
  if (splitter && splitSlopes(rig.slopes, splitter, programmed ?? {}, frame.fxTime ?? 0, activeFit(f)) > 1)
    return { state: 'Split prism', lit: true, note: 'Multiple images. Review the individual beams.' };
  // The renderer falls back to a single proxy beam for unmodelled inserts
  // (including Lucius macros). That proxy cannot verify a focus transfer.
  const open = f.personality?.catalog + ':0';
  if ([programmed?.prism1, programmed?.prism2].some((token) => token && token !== open))
    return { state: 'Unknown prism', lit: true, note: 'Review the insert or macro manually.' };
  if (gate?.planes.some((p) => p.limit <= 0))
    return { state: 'Masked axis', lit: true, note: 'A framing blade covers the centre.' };

  const aperture = pupil(head, v, aim);
  const { ray, origin } = aperture;
  const cross = crossing(v, aperture);
  if (!cross) return { state: 'Away from deck', lit: true };
  const { t, hit } = cross;
  if (!inside(v, hit)) return { state: 'Outside deck', lit: true };
  const zoom = f.accessory?.angle ?? aim.zoom ?? aperture.angle ?? lens(f);
  const envelope = beamEnvelope(aim, zoom);
  const peak = f.photometry ? Math.max(rgb[0], rgb[1], rgb[2]) / 255 : 0;
  const fit =
    peak && !programmed?.extraGobos?.length ? stagePhotometry(f, aim, zoom, peak, !!gate) : undefined;
  const s = fit ? beamTangent(fit) : envelope.tangent;
  const range = hazeRange(v, origin[2], ray.depth, s);
  if (t > range)
    return { state: 'Beyond preview', lit: true, note: 'The beam ends before its axis reaches the deck.' };

  // The measured shader uses angle from the pupil, feathered to 120% of
  // the field angle. The ordinary shader includes the finite pupil radius.
  const r = t * s + (fit ? 0 : Math.max(0.001, aperture.radius) * envelope.iris);
  const c = ray.y;
  const u = Math.hypot(ray.x, ray.depth);
  const q = c * c - s * s * u * u;
  if (!(q > 1e-8)) return { state: 'Grazing', lit: true, note: 'No bounded cone section on the deck.' };

  // In the deck's along/across frame, the exact cone section satisfies
  // c²a² + b² = (r + s·u·a)². Completing the square shifts its centre.
  const angle = u ? Math.atan2(ray.depth, ray.x) : 0;
  const length = (2 * r * c) / q,
    width = (2 * r * c) / Math.sqrt(q);
  const x = hit.x + (r * s * ray.x) / q,
    depth = hit.depth + (r * s * ray.depth) / q;
  const dx = Math.hypot(length * Math.cos(angle), width * Math.sin(angle)) / 2;
  const dz = Math.hypot(length * Math.sin(angle), width * Math.cos(angle)) / 2;
  const edgeCut = x - dx < 0 || depth - dz < 0 || x + dx > v.width || depth + dz > v.depth;
  const far = t + (r * s * u * u) / q + (u * length) / 2;
  const rangeCut = far > range || far - u * length <= 0.04;
  const note = [
    edgeCut && 'Envelope clipped by the deck edge.',
    rangeCut && 'Envelope clipped by preview range.',
    gate && 'Framing crops the envelope.',
    fit && 'Calibrated field including display feather.',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    state: 'On deck',
    lit: true,
    hit,
    throwM: t,
    diameter: 2 * r,
    ellipse: { x, depth, length, width, angle },
    calibrated: !!fit,
    clipped: edgeCut || rangeCut || !!gate,
    note: note || undefined,
  };
}

/** Solve a stored position in degrees. An offline spare may be muted. Neither
 * the fixture's enable state nor the live programmer is changed by this solve. */
export function deckAim(rig: Rig, id: string, point: Mark): { pan: number; tilt: number } {
  const v = rig.show.venue;
  if (!inside(v, point)) throw Error('Choose a point inside the deck.');
  const head = rig.heads.get(id);
  if (!head) throw Error('Choose a patched moving light.');
  const { f, mount } = head;
  const virtual = { ...f, enabled: true };
  if (!pathMover(virtual)) throw Error('Choose a fixture with independent pan and tilt.');
  if (
    f.group === 'floor' ||
    f.y >= 1 ||
    f.rotation ||
    f.mvr?.basis?.some((n, i) => Math.abs(n - (i % 4 === 0 ? 1 : 0)) > 1e-6)
  )
    throw Error('Choose a level overhead mount. Aim floor and rotated fixtures manually.');
  if (mount?.body.tilt) {
    const [x, y, z] = place(mount.base, mount.body.tilt.origin);
    virtual.x = x / v.width;
    virtual.y = y / v.height;
    virtual.depth = z / v.depth;
  } else virtual.y = genericPivot(f, v).y / v.height;
  const aim = pointAim(virtual, v, { x: point.x / v.width, y: 1, depth: point.depth / v.depth });
  if (!aim) throw Error('Target outside motor travel. Choose a closer mark or another fixture.');
  const aperture = pupil(head, v, aim);
  const check = crossing(v, aperture);
  if (
    !check ||
    !inside(v, check.hit) ||
    Math.hypot(check.hit.x - point.x, check.hit.depth - point.depth) > 0.001
  )
    throw Error('Cannot verify this mark from the fixture lens. Check the body and aim manually.');
  return { pan: aim.pan, tilt: aim.tilt };
}
