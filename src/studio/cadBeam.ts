import { bodyFrame, stageBodies } from './bodyLibrary';
import type { Frame } from './engine';
import type { EquipmentBody } from './equipment';
import { articulate, place, stageOptics } from './equipmentPose';
import { pathMover } from './focusPath';
import { validFraming } from './framing';
import { headScale, lampRGB } from './gpu/emitters';
import { hazeRange } from './gpu/haze';
import { axes, isLamp, lens, pointAim, type Aim } from './heads';
import type { Fixture, Show, Venue } from './model';
import { isNative, validNative } from './nativeFrame';
import { beamEnvelope, fixtureGate } from './optics';
import { buildPatch } from './patch';
import { activePhotometry, beamTangent, photometryIssue, stagePhotometry } from './photometry';
import { activeFit, prismOptics, splitSlopes } from './prismPreview';
import { scenicIndex, type ScenicHit } from './scenicRay';
import type { Point3 } from './scenic';
import { touringChart } from './touring';
import { trackingIssue } from './tracking';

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
  /** A blocked hit is the intended deck mark, not a visible pool. */
  strike?: ScenicHit;
  shadow?: { hits: (Mark & { name: string })[]; tested: number };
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
  return { show, heads, scenery: scenicIndex(show), slopes: new Float64Array(40), rgb: new Float32Array(3) };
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

function obstruction(
  rig: Rig,
  { f, splitter }: Head,
  programmed: Aim | undefined,
  gate: ReturnType<typeof fixtureGate>,
  time: number,
  dark: boolean,
): BeamSpot | undefined {
  const aim = programmed ?? f;
  if ((gate && !gate.area) || aim.iris === 0 || f.accessory?.transmission === 0)
    return { state: 'Closed', lit: false };
  if (dark) return { state: 'Dark', lit: false };
  if (splitter && splitSlopes(rig.slopes, splitter, programmed ?? {}, time, activeFit(f)) > 1)
    return { state: 'Split prism', lit: true, note: 'Multiple images. Review the individual beams.' };
  // The renderer falls back to a single proxy beam for unmodelled inserts
  // (including Lucius macros). That proxy cannot verify a focus transfer.
  const open = f.personality?.catalog + ':0';
  if ([programmed?.prism1, programmed?.prism2].some((token) => token && token !== open))
    return { state: 'Unknown prism', lit: true, note: 'Review the insert or macro manually.' };
  if (gate?.planes.some((p) => p.limit <= 0))
    return { state: 'Masked axis', lit: true, note: 'A framing blade covers the centre.' };
}

// Both the forward preview and the inverse zoom solve use this exact section.
function section(
  f: Fixture,
  v: Venue,
  aperture: ReturnType<typeof pupil>,
  t: number,
  aim: Aim,
  zoom: number,
  peak: number,
  masked: boolean,
) {
  const { ray, origin } = aperture;
  const envelope = beamEnvelope(aim, zoom);
  const fit = peak && !aim.extraGobos?.length ? stagePhotometry(f, aim, zoom, peak, masked) : undefined;
  const s = fit ? beamTangent(fit) : envelope.tangent;
  const range = hazeRange(v, origin[2], ray.depth, s);

  // The measured shader uses angle from the pupil, feathered to 120% of
  // the field angle. The ordinary shader includes the finite pupil radius.
  const r = t * s + (fit ? 0 : Math.max(0.001, aperture.radius) * envelope.iris);
  const c = ray.y;
  const u = Math.hypot(ray.x, ray.depth);
  const q = c * c - s * s * u * u;
  const issue = t > range ? 'Beyond preview' : q > 1e-8 ? undefined : 'Grazing';
  return { s, range, r, c, u, q, calibrated: !!fit, issue };
}

function emission(v: Venue, { origin }: ReturnType<typeof pupil>): Point3 {
  return [origin[0], v.height - origin[1], origin[2]];
}

export class BeamObstruction extends Error {
  constructor(readonly strike: ScenicHit) {
    super(
      'Blocked by ' +
        strike.name +
        ' at ' +
        strike.point[1].toFixed(2) +
        ' m above the deck. Choose another mark.',
    );
  }
}

// Equal-area sunflower samples over the unmasked ellipse. Do not infer
// transmitted flux or clearance between discrete rays from this sample.
const disc = Array.from({ length: 64 }, (_, i) => {
  const theta = i * Math.PI * (3 - Math.sqrt(5));
  const r = 0.5 * Math.sqrt((i + 0.5) / 64);
  return [Math.cos(theta) * r, Math.sin(theta) * r];
});
function shadowSamples(rig: Rig, start: Point3, e: NonNullable<BeamSpot['ellipse']>) {
  if (!rig.scenery.triangles) return;
  const shadow: NonNullable<BeamSpot['shadow']> = { hits: [], tested: 0 };
  const c = Math.cos(e.angle),
    s = Math.sin(e.angle);
  for (const [u, v] of disc) {
    const x = e.x + u * e.length * c - v * e.width * s;
    const depth = e.depth + u * e.length * s + v * e.width * c;
    if (!inside(rig.show.venue, { x, depth })) continue;
    shadow.tested++;
    const strike = rig.scenery.cast(start, [x, 0, depth]);
    if (strike) shadow.hits.push({ x, depth, name: strike.name });
  }
  return shadow;
}

/** A virtual flat receiver. Keep the intended position available to
 * compare and retarget even if the centre ray meets scenery first. */
export function beamSpot(rig: Rig, id: string, frame: Frame): BeamSpot {
  const head = rig.heads.get(id);
  if (!head) return { state: 'No beam', lit: false };
  const { f } = head;
  const { venue: v, master } = rig.show;
  if (!f.enabled) return { state: 'Muted', lit: false };
  const programmed = frame.aim.get(id);
  const aim = programmed ?? f;
  const gate = fixtureGate(f, aim);
  const rgb = frame.rgb.get(id);
  const blocked = obstruction(
    rig,
    head,
    programmed,
    gate,
    frame.fxTime ?? 0,
    !master || !lampRGB(rgb, rig.rgb, 0),
  );
  if (blocked) return blocked;
  const aperture = pupil(head, v, aim);
  const { ray } = aperture;
  const cross = crossing(v, aperture);
  if (!cross) return { state: 'Away from deck', lit: true };
  const { t, hit } = cross;
  if (!inside(v, hit)) return { state: 'Outside deck', lit: true };
  const zoom = f.accessory?.angle ?? aim.zoom ?? aperture.angle ?? lens(f);
  const peak = f.photometry && rgb ? Math.max(rgb[0], rgb[1], rgb[2]) / 255 : 0;
  const { s, range, r, c, u, q, calibrated, issue } = section(f, v, aperture, t, aim, zoom, peak, !!gate);
  if (issue)
    return {
      state: issue,
      lit: true,
      note:
        issue === 'Beyond preview'
          ? 'The beam ends before its axis reaches the deck.'
          : 'No bounded cone section on the deck.',
    };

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
  const start = emission(v, aperture);
  const strike = rig.scenery.cast(start, [hit.x, 0, hit.depth]);
  const ellipse = { x, depth, length, width, angle };
  const shadow = shadowSamples(rig, start, ellipse);
  const note = [
    strike && 'Axis intercepted by ' + strike.name + '. Deck mark extrapolated.',
    edgeCut && 'Envelope clipped by the deck edge.',
    rangeCut && 'Envelope clipped by preview range.',
    gate && 'Framing crops the envelope.',
    calibrated && 'Calibrated field including display feather.',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    state: strike ? 'Blocked' : 'On deck',
    strike,
    shadow,
    lit: true,
    hit,
    throwM: t,
    diameter: 2 * r,
    ellipse,
    calibrated,
    clipped: edgeCut || rangeCut || !!gate,
    note: note || undefined,
  };
}

/** Solve a stored position in degrees. An offline spare may be muted. Neither
 * the fixture's enable state nor the live programmer is changed by this solve. */
export function deckAim(rig: Rig, id: string, point: Mark): { pan: number; tilt: number } {
  const { aim } = aimSolution(rig, id, point);
  return { pan: aim.pan, tilt: aim.tilt };
}

/** Project only the centre ray of a programmed position, including when a
 * spare is muted. This is not an estimate of visibility or beam clearance. */
export function deckAxis(rig: Rig, id: string, aim: Aim) {
  const head = rig.heads.get(id);
  if (!head) return;
  const v = rig.show.venue;
  const aperture = pupil(head, v, aim);
  const cross = crossing(v, aperture);
  if (!cross || !inside(v, cross.hit)) return;
  const { hit } = cross;
  return { hit, strike: rig.scenery.cast(emission(v, aperture), [hit.x, 0, hit.depth]) };
}

/** Diameter normal to the lens axis for the moving-width solver. This
 * shares the visible and calibrated cone model without sampling scenery
 * or requiring the offline receiver to be enabled. */
export function deckDiameter(rig: Rig, id: string, aim: Aim & { zoom: number }): number {
  const head = rig.heads.get(id);
  if (!head) throw Error('Choose a patched moving light.');
  const { f } = head;
  const v = rig.show.venue;
  const aperture = pupil(head, v, aim);
  const cross = crossing(v, aperture);
  if (!cross || !inside(v, cross.hit)) throw Error('The beam axis leaves the deck.');
  const zoom = f.accessory?.angle ?? aim.zoom;
  const { r, issue } = section(f, v, aperture, cross.t, aim, zoom, f.photometry ? 1 : 0, !!fixtureGate(f, aim));
  if (issue || !(r>0) || !Number.isFinite(r)) throw Error(issue ?? 'Check the projected beam diameter.');
  return 2*r;
}

/** Search several directions at each distance, staying on the deck and
 * re-solving the complete mark including the lens for each candidate. */
export function nearbyMark(rig: Rig, id: string, point: Mark, accept: (mark: Mark) => void) {
  const { venue: v } = rig.show;
  if (!inside(v, point)) return;
  // Start along the cardinal axes. Keep the position exactly as shown
  // in the editor, even if rounding would put it back behind an edge.
  for (let ring = 1; ring <= 20; ring++) {
    for (let i = 0; i < 24; i++) {
      const theta = ((i % 4) * Math.PI) / 2 + (Math.floor(i / 4) * Math.PI) / 12;
      const p = {
        x: +(point.x + (ring / 10) * Math.cos(theta)).toFixed(5),
        depth: +(point.depth + (ring / 10) * Math.sin(theta)).toFixed(5),
      };
      if (!inside(v, p)) continue;
      try {
        deckAim(rig, id, p);
        accept(p);
        return p;
      } catch {
        /* unreachable position or diameter at this offset */
      }
    }
  }
}

function aimSolution(rig: Rig, id: string, point: Mark) {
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
  const strike = rig.scenery.cast(emission(v, aperture), [check.hit.x, 0, check.hit.depth]);
  if (strike) throw new BeamObstruction(strike);
  return { head, aim, aperture, t: check.t };
}

/** Compile the receiving row using the real encoder's channel validation,
 * coarse/fine pairing and wire order. The generic preview zoom limits are
 * never evidence that a physical lens supports those angles. */
export function zoomMotor(f: Fixture) {
  const patch = buildPatch([f]);
  if (!patch.valid) throw Error('Review the receiver patch. ' + patch.errors[0]);
  const mode = patch.rows[0].custom;
  const index = mode?.mode.channels.findIndex((ch) => ch.role === 'zoom') ?? -1;
  if (!mode || index < 0) throw Error('Choose a moving light with a mapped zoom channel.');
  if (mode.mode.catalog ? !touringChart(mode.mode)?.beam : !mode.mode.channels[index].range)
    throw Error('Verify both zoom endpoints in the fixture profile before matching width.');
  if ((mode.mode.fidelity?.beams.length ?? 0) > 1)
    throw Error('Multiple emitters need individual beam review.');
  const bits: 8 | 16 = mode.fineOffsets[index] ? 16 : 8;
  const [start, end] = mode.beam;
  return { start, end, bits, last: (1 << bits) - 1 };
}

type ZoomMatch = {
  zoom: number;
  diameter: number;
  minimum: number;
  maximum: number;
  bits: 8 | 16;
  code: number;
  calibrated: boolean;
};

/** Fit a normal diameter, not the oblique deck ellipse. Optics is the
 * receiver's resolved motor snapshot. Ignore its original aim and zoom.
 * Never change the simulated receiver's enable state or write to hardware. */
export function deckZoom(rig: Rig, id: string, point: Mark, diameter: number, optics: Aim): ZoomMatch {
  if (!Number.isFinite(diameter) || diameter <= 0) throw Error('Enter a positive beam diameter in metres.');
  const { head, aim, aperture, t } = aimSolution(rig, id, point);
  const { f } = head;
  const { start, end, bits, last } = zoomMotor(f);
  if (f.accessory?.angle !== undefined)
    throw Error('Remove the fixed-angle accessory to match a diameter with zoom.');
  if (
    !optics ||
    [optics.iris, optics.frost, f.accessory?.transmission].some(
      (n) => n !== undefined && (!Number.isFinite(n) || n < 0 || n > 1),
    )
  )
    throw Error('Check the iris, frost and accessory transmission at the cue.');
  if (
    (optics.framing !== undefined && !validFraming(optics.framing)) ||
    (optics.native && Object.entries(optics.native).some(([k, v]) => !isNative(k) || !validNative(k, v)))
  )
    throw Error('Check the framing blades before matching width.');
  const pose = { ...optics, ...aim };
  const gate = fixtureGate(f, pose);
  const blocked = obstruction(rig, head, pose, gate, 0, false);
  if (blocked) throw Error(blocked.state + '. ' + (blocked.note ?? 'Open the iris, blades and light path.'));
  const profile = activePhotometry(f);
  if (f.photometry && (!profile || photometryIssue(profile)))
    throw Error('Check the photometry readings and fixture mode before matching width.');

  const lo = Math.min(start, end),
    hi = Math.max(start, end);
  const measure = (z: number, calibrated = true) =>
    section(f, rig.show.venue, aperture, t, pose, z, calibrated && profile ? 1 : 0, !!gate);
  let minimum = Infinity,
    maximum = -Infinity,
    reachable = false,
    unencodable = false;
  let best: Pick<ZoomMatch, 'code' | 'zoom' | 'calibrated' | 'diameter'> | undefined;
  function consider(z: number, from: number, to: number, calibrated: boolean) {
    // Nearest angle need not give the nearest diameter. Compare both
    // adjacent decoded DMX values in the actual optical model.
    // At a discontinuous calibration boundary the first neighbouring
    // code on either side can belong to a different optical model.
    const centre = Math.max(0, Math.round(((z - start) / (end - start)) * last));
    let present = false;
    for (const code of [centre, centre - 1, centre + 1]) {
      if (code < 0 || code > last) continue;
      const zoom = code === last ? end : start + (end - start) * (code / last);
      const sample = measure(zoom);
      if (sample.issue) continue;
      if (zoom >= from && zoom <= to && sample.calibrated === calibrated) present = true;
      const d = sample.r * 2;
      if (!best || Math.abs(d - diameter) < Math.abs(best.diameter - diameter))
        best = { zoom, code, diameter: d, calibrated: sample.calibrated };
    }
    return present;
  }

  // Measured fields need not be monotone. Between two consecutive
  // readings they are linear in angle, and each ordinary cone segment is
  // monotone too. Grazing and range limits remove only the widest end.
  function segment(from: number, to: number, calibrated: boolean) {
    let a = from,
      b = to;
    let first = measure(a, calibrated),
      final = measure(b, calibrated);
    if (first.r > final.r) {
      [a, b] = [b, a];
      [first, final] = [final, first];
    }
    if (first.issue) return;
    if (final.issue) {
      let valid = a,
        invalid = b;
      for (let i = 0; i < 52; i++) {
        const mid = (valid + invalid) / 2;
        if (measure(mid, calibrated).issue) invalid = mid;
        else valid = mid;
      }
      b = valid;
      final = measure(b, calibrated);
    }
    const low = first.r * 2,
      high = final.r * 2;
    minimum = Math.min(minimum, low);
    maximum = Math.max(maximum, high);
    const hasCode = consider(a, from, to, calibrated);
    const endCode = consider(b, from, to, calibrated);
    if (diameter < low || diameter > high) return;
    // At a partial calibration boundary the measured cone owns the
    // boundary itself. A jump in diameter must not be interpolated across.
    if (
      (diameter === low && measure(a).calibrated !== calibrated) ||
      (diameter === high && measure(b).calibrated !== calibrated)
    )
      return;
    // A single measured anchor may sit strictly between motor steps. Never
    // approve its field by silently falling back to an unrelated cone.
    if (!hasCode && !endCode) {
      unencodable = true;
      return;
    }
    reachable = true;
    for (let i = 0; i < 32; i++) {
      const mid = (a + b) / 2;
      if (measure(mid, calibrated).r * 2 < diameter) a = mid;
      else b = mid;
    }
    consider((a + b) / 2, from, to, calibrated);
  }

  const samples = profile?.samples;
  if (samples && measure(samples[0].zoom).calibrated) {
    const left = samples[0].zoom,
      right = samples[samples.length - 1].zoom;
    if (lo < left) segment(lo, Math.min(hi, left), false);
    if (hi > right) segment(Math.max(lo, right), hi, false);
    if (samples.length === 1 && lo <= left && hi >= left) segment(left, left, true);
    for (let i = 1; i < samples.length; i++) {
      const a = Math.max(lo, samples[i - 1].zoom),
        b = Math.min(hi, samples[i].zoom);
      if (a <= b) segment(a, b, true);
    }
  } else segment(lo, hi, false);
  if (!best) throw Error('No bounded beam reaches this mark. Check the throw and grazing angle.');
  if (!reachable) {
    if (unencodable)
      throw Error('No ' + bits + '-bit zoom step covers that field. Review the measured zoom samples.');
    const range = minimum.toFixed(3) + '–' + maximum.toFixed(3) + ' m';
    throw Error(
      'Diameter unavailable at this mark. ' +
        (diameter < minimum || diameter > maximum
          ? 'Choose a diameter in the range ' + range + '.'
          : 'The optical calibration leaves a gap within ' + range + '.'),
    );
  }
  const issue = trackingIssue(f, 'zoom', best.zoom);
  if (issue) throw Error(issue);
  return { ...best, bits, minimum, maximum };
}
