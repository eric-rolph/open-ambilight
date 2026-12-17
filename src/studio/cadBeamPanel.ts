import { fitBeams, deckPoint, outsideDeck, type Area } from './cadBeamView';
import { paceMarkup } from './cadBeamPacePanel';
import { zoomDemand } from './cadBeamPace';
import { spareId } from './cadSpare';
import { beamLens, lensMarkup } from './cadBeamLensPanel';
import { solveWidthKeys, poseAlongPath, type WidthKey } from './cadBeamWidthFollow';
import { beamDirection, directionMarkup } from './beamDirection';
import { activeBeamTransfers, aimHoldIssue, holdOptics, widthHoldIssue } from './cadAimHold';
import { beamPath, motionMarkup } from './cadBeamPathPanel';
import type { BeamKey } from './cadBeamFollow';
import { cueScan, scanMarkup } from './cadBeamScanPanel';
import type { TraceMusicData } from './outputTrace';
import { BeamObstruction, nearbyMark, beamRig, beamSpot, deckAim, deckZoom, type BeamSpot } from './cadBeam';
import type { CadAdaptation } from './cadAdapt';
import type { CadCue } from './mvrCadChoreography';
import type { Frame } from './engine';
import type { Show } from './model';
import { attributeLabel, type Attribute } from './tracking';
import { callNumber } from './callNumbers';
import './cadBeam.css';

type Point = { x: number; depth: number; diameter?: number; path?: BeamKey[]; widths?: WidthKey[] };
export type BeamTransfer = {
  plans: ReadonlyMap<string, CadAdaptation>;
  routed: Show;
  edit: (source: string, index: number, to: string, point?: Point, spareRate?: number | null) => void;
};
type Comparison = { transfer?: BeamTransfer; row: CadCue; after: Show };
type Pair = ReturnType<typeof activeBeamTransfers>[number];
const violet = '#c4acff',
  mint = '#58ebce',
  gold = '#ffcc72';
const template = `<summary>Beam positions <span id="mi-beam-summary"></span></summary>
<div class="bm-head"><select id="mi-beam-pair" aria-label="Transferred fixture pair"></select>
<button type="button" id="mi-beam-fit" class="box" aria-pressed="false">Zoom to beams</button>
<button type="button" id="mi-beam-crop" class="box" hidden aria-pressed="false">Frame path</button><output id="mi-beam-distance"></output><span id="mi-beam-width-delta"></span></div>
<div class="bm-body">
<div>
<div class="bm-stage"><canvas width="1050" height="620" id="mi-beam-deck" aria-label="Top view of the deck. Use X and depth to place a mark."></canvas></div>
<div class="bm-legend"><span id="mi-beam-corner"></span><span>Audience ↓</span><span id="mi-beam-size"></span></div>
${lensMarkup}
</div>
<div class="bm-side">
<div id="mi-beam-from"></div><div id="mi-beam-to"></div>
<div id="mi-beam-status"></div>
<button class="box" id="mi-beam-setup" type="button">Rehearse with DMX aim</button>
<div id="mi-beam-editor">${motionMarkup}
<div class="bm-fields">
<label>X from left (m)<input id="mi-beam-x" type="number" step="any" min="0" inputmode="decimal"></label>
<label>Depth (m)<input id="mi-beam-depth" type="number" step="any" min="0" inputmode="decimal"></label>
<button id="mi-beam-match" type="button" class="box">Match original</button></div>
<div class="bm-actions"><small id="mi-beam-angles" role="status"></small><button type="button" id="mi-beam-nearby" hidden class="box">Find nearby mark</button></div>
<div id="mi-beam-size-fields"><div class="bm-fields">
<label>Beam Ø (m)<input id="mi-beam-diameter" type="number" step="any" min="0" inputmode="decimal" placeholder="Follow cue" aria-describedby="mi-beam-size-note"></label>
<button id="mi-beam-match-size" type="button" class="box">Match width</button>
<button id="mi-beam-clear-size" type="button" class="box">Follow cue</button></div>
<small id="mi-beam-size-note" role="status"></small></div>
${paceMarkup}
<div class="bm-actions">
<button type="button" id="mi-beam-hold">Hold for this cue</button>
<button type="button" id="mi-beam-reset" class="box" hidden>Reset draft</button>
<button type="button" id="mi-beam-remove" class="box">Release target</button></div>
${directionMarkup}
</div>
</div>
</div>
<small id="mi-beam-note">Estimated beam axes and envelopes before channel rounding. Check fades, obstructions and actual focus on site.</small>${scanMarkup}`;

function describe(spot: BeamSpot) {
  if (!spot.hit) return spot.state + (spot.note ? ' · ' + spot.note : '');
  const shadowNames = [...(new Set(spot.shadow?.hits.map((h) => h.name)) ?? [])];
  return (
    `${spot.hit.x.toFixed(2)}, ${spot.hit.depth.toFixed(2)} m` +
    (spot.diameter !== undefined ? ` · Ø ${spot.diameter.toFixed(2)} m` : '') +
    (spot.clipped ? ' · clipped' : '') +
    (spot.strike
      ? ' · Blocked by ' + spot.strike.name + ' at ' + spot.strike.point[1].toFixed(2) + ' m'
      : spot.shadow?.hits.length
        ? ' · Shadow from ' +
          shadowNames[0] +
          (shadowNames.length > 1 ? ' + ' + (shadowNames.length - 1) : '') +
          ' (' +
          spot.shadow.hits.length +
          '/' +
          spot.shadow.tested +
          ')'
        : '')
  );
}
function drawPlan(
  canvas: HTMLCanvasElement,
  area: Area,
  deck: Pick<Area, 'width' | 'depth'>,
  a: BeamSpot,
  b: BeamSpot,
  mark?: Point,
  draft?: BeamSpot,
  obstruction?: Point,
  path?: BeamKey[],
  selected = 0,
) {
  const { width, depth, left, front } = area;
  const g = canvas.getContext('2d')!;
  const w = canvas.width,
    h = canvas.height;
  const sx = w / width,
    sy = h / depth;
  g.clearRect(0, 0, w, h);
  const xy = (p: Point) => [(p.x - left) * sx, h - (p.depth - front) * sy] as const;
  function line(x: number, y: number, u: number, v: number) {
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(u, v);
    g.stroke();
  }
  const pitch = Math.max(0.1, Math.ceil(Math.max(width, depth) / 10) / 2);
  g.lineWidth = 2;
  g.strokeStyle = '#252c3c';
  for (let i = Math.ceil(left / pitch) * pitch; i < left + width; i += pitch) {
    const x = (i - left) * sx;
    line(x, 0, x, h);
  }
  for (let i = Math.ceil(front / pitch) * pitch; i < front + depth; i += pitch) {
    const y = h - (i - front) * sy;
    line(0, y, w, y);
  }
  // Show the extrapolated outline, but darken the space beyond the deck.
  const edge = outsideDeck(deck, area);
  if (edge) {
    g.fillStyle = '#3c273d';
    g.beginPath();
    g.rect(0, 0, w, h);
    g.rect(-left * sx, h - (deck.depth - front) * sy, deck.width * sx, deck.depth * sy);
    g.fill('evenodd');
  }
  function envelope({ ellipse: e, strike, shadow }: BeamSpot, color: string) {
    if (!e) return;
    const [x, y] = xy(e);
    g.strokeStyle = color;
    g.lineWidth = 3;
    g.save();
    g.fillStyle = color + (strike ? '0b' : '23');
    if (strike) g.setLineDash([9, 9]);
    g.beginPath();
    g.ellipse(x, y, (e.length * sx) / 2, (e.width * sy) / 2, -e.angle, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.restore();
    g.fillStyle = '#ffc979';
    for (const p of shadow?.hits ?? []) {
      const [u, v] = xy(p);
      g.fillRect(u - 3, v - 3, 6, 6);
    }
  }
  envelope(a, violet);
  envelope(b, mint);
  if (draft) {
    g.save();
    g.setLineDash([12, 9]);
    envelope(draft, gold);
    g.restore();
  }
  if (edge) {
    g.strokeStyle = '#ffb7ca';
    g.lineWidth = 2;
    g.strokeRect(-left * sx, h - (deck.depth - front) * sy, deck.width * sx, deck.depth * sy);
  }
  if (a.hit && b.hit) {
    g.setLineDash([8, 6]);
    g.strokeStyle = '#f0f0fb';
    g.lineWidth = 3;
    line(...xy(a.hit), ...xy(b.hit));
    g.setLineDash([]);
  }
  if (a.hit) {
    g.strokeStyle = violet;
    g.lineWidth = 6;
    g.beginPath();
    g.arc(...xy(a.hit), 17, 0, Math.PI * 2);
    g.stroke();
  }
  if (b.hit) {
    g.fillStyle = mint;
    g.save();
    g.translate(...xy(b.hit));
    g.rotate(Math.PI / 4);
    g.fillRect(-7, -7, 14, 14);
    g.restore();
  }
  for (const p of [a.strike && a.hit, b.strike && b.hit, obstruction]) {
    if (!p) continue;
    const [x, y] = xy(p);
    for (const [color, size] of [
      ['#16101c', 12],
      ['#ff827a', 6],
    ] as const) {
      g.lineWidth = size;
      g.strokeStyle = color;
      line(x - 16, y - 16, x + 16, y + 16);
      line(x - 16, y + 16, x + 16, y - 16);
    }
  }
  if (path?.every((k) => Number.isFinite(k.x) && Number.isFinite(k.depth))) {
    g.beginPath();
    path.forEach((k, i) => (i ? g.lineTo(...xy(k)) : g.moveTo(...xy(k))));
    g.strokeStyle = '#15121b';
    g.lineWidth = 7;
    g.stroke();
    g.strokeStyle = gold;
    g.lineWidth = 3;
    g.stroke();
    path.forEach((k, i) => {
      g.beginPath();
      g.arc(...xy(k), i === selected ? 10 : 6, 0, 2 * Math.PI);
      g.fillStyle = i === selected ? gold : '#10121b';
      g.fill();
      g.stroke();
    });
  }
  if (mark) {
    const [x, y] = xy(mark);
    g.strokeStyle = gold;
    g.lineWidth = 4;
    for (const i of [-1, 1]) {
      line(x + 25 * i, y, x + 39 * i, y);
      line(x, y + 25 * i, x, y + 39 * i);
    }
  }
}

export function beamPanel(host: HTMLElement, before: Show, redraw: () => void, jump: (tick: number) => void) {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>('#mi-' + id)!;
  const root = get<HTMLDetailsElement>('beam');
  root.innerHTML = template;
  const refresh = () => {
    director.reset();
    paint();
  };
  const path = beamPath(
    root,
    (p) => {
      showPoint(p);
      refresh();
    },
    refresh,
    jump,
  );
  const lens = beamLens(root, refresh, jump);
  const review = cueScan(root, jump, (r, withWidth) => {
    if (!eligible) return;
    if (withWidth) {
      if (!r.lens || !('keys' in r.lens) || issueSize) return;
      lens.load(r.lens.keys);
      // Width transfer must not replace manually placed focus marks.
      if (!path.keys) path.follow(r);
      crop = false;
      refresh();
      el('lens').scrollIntoView({ block: 'center' });
    } else {
      crop = true;
      path.follow(r);
    }
  });
  let music: TraceMusicData | undefined,
    age = 0;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => get<T>('beam-' + id);
  const button = (id: string) => el<HTMLButtonElement>(id);
  const pick = el<HTMLSelectElement>('pair'),
    canvas = el<HTMLCanvasElement>('deck');
  const x = el<HTMLInputElement>('x'),
    depth = el<HTMLInputElement>('depth');
  const size = el<HTMLInputElement>('diameter');
  let issueSize: string | undefined, optics: ReturnType<typeof holdOptics> | undefined;
  const virtual = get<HTMLInputElement>('virtual'),
    aim = get<HTMLSelectElement>('aim');
  let crop = false,
    zoom = false,
    area: Area;
  let view: Comparison | undefined,
    pairs: Pair[] = [],
    chosen: Pair | undefined,
    priorKey = '';
  let previous: ReturnType<typeof beamRig> | undefined, next: ReturnType<typeof beamRig> | undefined;
  let data: { a: BeamSpot; b: BeamSpot; motor: boolean; frame: Frame } | undefined;
  let locked = false,
    eligible = false,
    issue: string | undefined;
  const key = (p: Pair) => JSON.stringify([p.source, p.to]);
  function display(n: number) {
    return String(+n.toFixed(5));
  }
  function showPoint(p: Point) {
    x.value = display(p.x);
    depth.value = display(p.depth);
  }
  function point() {
    const key = path.keys?.[path.index];
    // Show legible metres without changing the precise stored coordinates.
    const read = (field: HTMLInputElement, n?: number) =>
      n !== undefined && display(n) === field.value ? n : field.valueAsNumber;
    return {
      x: read(x, key?.x),
      depth: read(depth, key?.depth),
      ...(!size.value && !size.validity.badInput ? {} : { diameter: size.valueAsNumber }),
    };
  }
  function setMark(p?: Point) {
    x.value = p ? String(+p.x.toFixed(5)) : '';
    depth.value = p ? String(+p.depth.toFixed(5)) : '';
    path.set(point());
  }
  function saved() {
    return chosen && view?.row.slot === undefined
      ? view?.transfer?.plans
          .get(chosen.source)
          ?.holds?.find((h) => h.to === chosen!.to && h.index === view!.row.index)
      : undefined;
  }
  function restore() {
    crop = false;
    path.load(saved()?.path);
    if (path.keys) showPoint(path.keys[0]);
    else setMark(saved());
    size.value = String(saved()?.diameter ?? '');
    const fixture = view?.after.fixtures.find((f) => f.id === chosen?.to);
    const isSpare =
      !!chosen && !!view?.transfer?.plans.get(chosen.source)?.spare && spareId(chosen.source) === chosen.to;
    lens.pace.reset(fixture?.zoomRate, isSpare);
    lens.load(saved()?.widths);
  }
  button('reset').onclick = () => {
    if (eligible) {
      restore();
      refresh();
    }
  };
  function choose() {
    root.removeAttribute('data-lens-draft');
    review.clear();
    director.reset();
    chosen = pairs[pick.selectedIndex];
    if (!chosen || !view?.transfer) return;
    priorKey = key(chosen);
    issue =
      view.row.slot === undefined
        ? aimHoldIssue(view.transfer.routed, chosen.source, view.row.index, chosen.to)
        : 'Playback steps are available for comparison only.';
    restore();
    optics = undefined;
    issueSize = issue ?? widthHoldIssue(view.transfer.routed, chosen.source, view.row.index, chosen.to);
    el('summary').textContent =
      chosen.attributes.map((attr) => attributeLabel(attr as Attribute)).join(' · ') +
      (saved() ? ' · Target held' : '');
  }
  function initialize(v: Comparison) {
    view = v;
    if (!v.transfer) return;
    const { row, after, transfer } = v;
    pairs = activeBeamTransfers(transfer.routed, transfer.plans, row.index, row.slot);
    pick.replaceChildren(
      ...pairs.map(
        (p) =>
          new Option(
            (before.fixtures.find((f) => f.id === p.source)?.name ?? p.source) +
              ' → ' +
              (after.fixtures.find((f) => f.id === p.to)?.name ?? p.to),
            key(p),
          ),
      ),
    );
    if (pairs.some((p) => key(p) === priorKey)) pick.value = priorKey;
    const { width, depth: d } = after.venue;
    x.max = String(width);
    depth.max = String(d);
    canvas.width = Math.max(1, Math.min(1050, Math.round((2100 * width) / d)));
    canvas.height = Math.max(1, Math.min(2100, Math.round((1050 * d) / width)));
    el('size').textContent = `${+width.toFixed(2)} × ${+d.toFixed(2)} m`;
    choose();
  }
  function entryOptics() {
    if (!view?.transfer || !chosen || !next || issueSize)
      throw Error(issueSize ?? 'Choose a receiving beam.');
    optics ??= holdOptics(view.transfer.routed, view.row.index, chosen.to);
    return optics;
  }
  function projected(p: Point & { diameter: number }) {
    return deckZoom(next!, chosen!.to, p, p.diameter, entryOptics());
  }
  function checkLens(p: Point, diameter?: number) {
    if (!path.keys || !lens.keys || !next || !chosen) return;
    const positions = path.keys.map((k, i) => (i === path.index ? { ...k, x: p.x, depth: p.depth } : k));
    const widths = lens.keys.map((k, i) =>
      i === lens.index && diameter !== undefined ? { ...k, diameter } : k,
    );
    const keys = solveWidthKeys(next, chosen.to, positions, widths, entryOptics());
    if (zoomDemand(keys, lens.pace.rate).over)
      throw Error('This change exceeds the zoom limit. Try a smaller change or adjust the timing.');
  }
  const scope = el<HTMLSelectElement>('scope');
  scope.onchange = () => {
    director.reset();
    paint();
  };
  const director = beamDirection(
    root,
    () => {
      if (!eligible || !view || !chosen || !data?.a.hit || !data.b.hit || !data.a.diameter || locked)
        throw Error('Pause on a lit frame of the transfer.');
      const { width, depth: d } = view.after.venue;
      const p = point();
      if (
        lens.keys &&
        (!Number.isFinite(lens.keys[lens.index].diameter) || lens.keys[lens.index].diameter <= 0)
      )
        throw Error('Check the selected diameter first.');
      if ([x, depth, size].some((input) => !input.validity.valid) || p.diameter === 0)
        throw Error('Check the current values or clear them first.');
      const round = (n: number) => +n.toFixed(5);
      return {
        width,
        depth: d,
        canSize: !issueSize,
        ...(next && lens.keys && path.keys && scope.value === 'width' && lens.pace.rate !== undefined
          ? {
              lens: lens.window(),
            }
          : {}),
        original: {
          x: round(data.a.hit.x),
          depth: round(data.a.hit.depth),
          diameter: round(data.a.diameter),
        },
        current: {
          x: x.value ? p.x : round(data.b.hit.x),
          depth: depth.value ? p.depth : round(data.b.hit.depth),
          diameter: lens.keys?.[lens.index].diameter ?? p.diameter ?? 0,
        },
      };
    },
    (proposal) => {
      if (!next || !chosen) throw Error('Choose a receiver first.');
      if (lens.keys) {
        if (!proposal.diameter && scope.value !== 'position')
          throw Error(
            'Give this width mark a positive diameter. To remove the curve, choose Use opening zoom only.',
          );
        const p = point();
        if (scope.value === 'width') proposal = { ...proposal, x: p.x, depth: p.depth };
        if (scope.value === 'position') proposal = { ...proposal, diameter: lens.keys[lens.index].diameter };
      }
      deckAim(next, chosen.to, proposal);
      path.check(next, chosen.to, proposal);
      if (lens.keys) checkLens(proposal, proposal.diameter);
      else if (proposal.diameter > 0)
        projected({ ...(path.keys && path.index ? path.keys[0] : proposal), diameter: proposal.diameter });
      path.set(proposal);
      if (path.keys) showPoint(proposal);
      else {
        x.value = String(proposal.x);
        depth.value = String(proposal.depth);
      }
      if (lens.keys) {
        if (scope.value !== 'position') lens.set(proposal.diameter);
      } else size.value = proposal.diameter ? String(proposal.diameter) : '';
      paint();
      if (!eligible) throw Error('The comparison changed. Ask again.');
    },
  );
  let fromStart = false;
  function paint() {
    if (!data || !view || !chosen || !next || root.hidden || !root.open) return;
    const { a, b, motor } = data;
    const { width, depth: d } = view.after.venue;
    const target = saved(),
      rehearse = motor && virtual.checked;
    const step = view.row.slot !== undefined;
    review.update(
      !step && rehearse && music
        ? {
            before,
            after: view.after,
            music,
            index: view.row.index,
            fromStart,
            source: chosen.source,
            to: chosen.to,
            sourceMount: previous?.heads.get(chosen.source)?.mount,
            toMount: next.heads.get(chosen.to)?.mount,
          }
        : undefined,
      locked,
      age,
      issue ?? (!a.hit || !b.hit ? 'Choose a lit frame with both centers on the deck.' : undefined),
      issueSize,
      !!path.keys,
      !!lens.keys,
    );
    const number = step ? '' : String(callNumber(before.cues[view.row.index], view.row.index));
    const both = a.hit && b.hit;
    el('from').textContent = '○ Original   ' + describe(a);
    el('to').textContent = '◆ Receiver   ' + describe(b);
    el('distance').textContent =
      a.hit && b.hit
        ? Math.hypot(a.hit.x - b.hit.x, a.hit.depth - b.hit.depth).toFixed(2) + ' m apart'
        : !virtual.checked
          ? 'Muted preview'
          : motor
            ? 'Check aim'
            : 'Design aim';
    const delta =
      b.diameter !== undefined && a.diameter !== undefined && both ? b.diameter - a.diameter : undefined;
    el('width-delta').textContent =
      delta === undefined
        ? ''
        : Math.abs(delta) < 0.001
          ? 'Ø within 1 mm'
          : `Ø ${Math.abs(delta).toFixed(Math.abs(delta) < 0.01 ? 3 : 2)} m ${delta < 0 ? 'narrower' : 'wider'}`;
    button('setup').hidden = rehearse;
    button('setup').disabled = locked;
    const message = !rehearse
      ? 'Switch to motor targets and enable virtual replacements to check the transfer.'
      : (issue ??
        (!both
          ? 'Choose a frame with a single visible beam from each fixture on the deck.'
          : locked
            ? 'Pause to set a position.'
            : target
              ? target.path
                ? 'Cue ' +
                  number +
                  ' · ' +
                  target.path.length +
                  ' marks held' +
                  (target.widths ? ' · ' + target.widths.length + ' width marks' : '') +
                  '. Scan the cue to check movement.'
                : `Cue ${number} · Target held at ${target.x.toFixed(3)}, ${target.depth.toFixed(3)} m. Check the fade.`
              : `Cue ${number} · Pick a point on the deck or match the original. Tracking resumes at the next cue.`));
    el('status').textContent = message;
    eligible = !locked && rehearse && !issue && !!both;
    director.available(eligible && !!a.diameter);
    el('editor').hidden = !rehearse || (!target && (!both || !!issue));
    x.disabled = depth.disabled = button('match').disabled = !eligible;
    size.disabled = !eligible || !!issueSize;
    button('match-size').disabled = size.disabled || !a.diameter;
    button('clear-size').disabled = !eligible || (!size.value && !size.validity.badInput);
    button('remove').hidden = !target;
    button('remove').disabled = locked;
    button('hold').textContent = lens.keys
      ? target?.widths
        ? 'Update motion + width'
        : 'Hold motion + width'
      : path.keys
        ? target?.path
          ? 'Update motion'
          : 'Hold motion for this cue'
        : target
          ? 'Update target'
          : 'Hold for this cue';
    el('scope-wrap').hidden = !lens.keys;
    scope.disabled = !eligible;
    el('director').querySelector('summary')!.textContent = lens.keys
      ? 'Direct ' +
        [
          scope.value !== 'width' ? 'mark ' + (path.index + 1) : '',
          scope.value !== 'position' ? 'width ' + (lens.index + 1) : '',
        ]
          .filter(Boolean)
          .join(' and ') +
        ' with AI'
      : path.keys
        ? 'Direct mark ' + (path.index + 1) + ' with AI'
        : 'Direct with AI';
    const length =
      (view.after.cues[view.row.index + 1]?.time ?? view.after.duration) -
      view.after.cues[view.row.index].time;
    const solved = path.update(next, chosen.to, length, eligible, !!lens.keys);
    const lensStep = lens.update(next, chosen.to, path.keys, entryOptics, length, age, eligible, issueSize);
    const first = path.keys?.[0];
    let draft: BeamSpot | undefined, obstruction: Point | undefined;
    let mark: Point | undefined,
      hint = '';
    const p = point();
    if (eligible && Number.isFinite(p.x) && Number.isFinite(p.depth)) {
      try {
        const angles = solved ?? deckAim(next, chosen.to, p);
        mark = p;
        hint = `Pan ${angles.pan.toFixed(2)}°  ·  Tilt ${angles.tilt.toFixed(2)}°`;
      } catch (e) {
        if (e instanceof BeamObstruction) obstruction = p;
        hint = e instanceof Error ? e.message : 'Check this position.';
      }
    }
    const same =
      target &&
      (target.path || path.keys
        ? JSON.stringify(path.keys) === JSON.stringify(target.path)
        : Math.hypot(target.x - p.x, target.depth - p.depth) < 0.00001) &&
      target.diameter === p.diameter &&
      JSON.stringify(target.widths) === JSON.stringify(lens.keys) &&
      !(lens.keys && lens.pace.changed);
    button('reset').hidden = !!same || !eligible || (!target && !x.value && !depth.value && !size.value);
    let sizeNote = issueSize ?? 'Leave blank to follow the cue’s zoom, iris and frost.';
    let validSize = p.diameter === undefined;
    if (lens.keys) {
      validSize = !!lensStep && !lens.pace.blocked;
      if (eligible && !same && lensStep && path.keys && optics) {
        const pose = poseAlongPath(next, chosen.to, path.keys, lensStep.time);
        const preview = { ...optics, ...pose, zoom: lensStep.value };
        draft = beamSpot(next, chosen.to, { ...data.frame, aim: new Map([[chosen.to, preview]]) });
      }
    } else if (!validSize && eligible && !issueSize && view.transfer) {
      sizeNote = 'Set a valid position first.';
      if (mark && p.diameter !== undefined) {
        try {
          if (!Number.isFinite(p.diameter) || p.diameter <= 0)
            throw Error('Enter a positive diameter in metres.');
          const result = projected({ ...(first ?? p), diameter: p.diameter });
          if (!same) {
            const preview = { ...optics, ...deckAim(next, chosen.to, p), zoom: result.zoom };
            draft = beamSpot(next, chosen.to, { ...data.frame, aim: new Map([[chosen.to, preview]]) });
          }
          sizeNote = `Zoom ${result.zoom.toFixed(2)}° · ${result.bits}-bit · Ø ${result.diameter.toFixed(3)} m. Holds iris and frost at cue start settings until the next cue.`;
          validSize = true;
        } catch (e) {
          sizeNote = e instanceof Error ? e.message : 'Check the beam diameter.';
        }
      }
    }
    for (const field of [x, depth]) field.setAttribute('aria-invalid', String(!!obstruction));
    size.setAttribute('aria-invalid', String(!validSize && eligible && !!mark));
    el('size-note').textContent = sizeNote;
    button('hold').disabled = !mark || !!same || !validSize || !path.valid;
    el('angles').textContent = hint;
    el('angles').classList.toggle('bm-blocked', !!obstruction);
    root.toggleAttribute('data-lens-draft', !!lens.keys && !same);
    review.draft(!!eligible && !same && (!!x.value || !!depth.value || !!size.value));
    button('nearby').hidden = button('nearby').disabled = !obstruction;
    canvas.classList.toggle('aimable', eligible);
    const deck = view.after.venue;
    const fit = fitBeams(deck, a, b, draft);
    const framePath = !!(crop && path.keys?.every((k) => Number.isFinite(k.x) && Number.isFinite(k.depth)));
    button('crop').hidden = !path.keys;
    button('crop').setAttribute('aria-pressed', String(framePath));
    button('crop').textContent = framePath ? 'Show beams' : 'Frame path';
    const detail = fit.width !== width || fit.left !== 0 || fit.front !== 0;
    const close = zoom && detail;
    area = close ? fit : { left: 0, front: 0, width, depth: d };
    if (framePath && path.keys) {
      const xs = path.keys.map((k) => k.x),
        ys = path.keys.map((k) => k.depth);
      const x0 = Math.min(...xs),
        x1 = Math.max(...xs),
        y0 = Math.min(...ys),
        y1 = Math.max(...ys);
      const scale = Math.max(0.8 / width, 0.55 / d, (1.36 * (x1 - x0)) / width, (1.36 * (y1 - y0)) / d);
      const w = Math.min(width, width * scale),
        h = Math.min(d, d * scale);
      area = {
        width: w,
        depth: h,
        left: Math.min(width - w, Math.max(0, (x0 + x1 - w) / 2)),
        front: Math.min(d - h, Math.max(0, (y0 + y1 - h) / 2)),
      };
    }
    if (dragArea) area = dragArea;
    button('fit').hidden = framePath;
    button('fit').disabled = !zoom && !detail;
    button('fit').setAttribute('aria-pressed', String(zoom));
    button('fit').textContent = zoom ? 'Full deck' : 'Zoom to beams';
    el('corner').textContent =
      close || framePath
        ? `Origin  ${area.left.toFixed(2)}, ${area.front.toFixed(2)} m`
        : 'Front left · 0, 0';
    el('size').textContent = `${+area.width.toFixed(2)} × ${+area.depth.toFixed(2)} m`;
    // A saved path can cover the very centers the operator needs to compare.
    // Keep the clean beam view until framing or editing that path again.
    const visiblePath = framePath || !same ? path.keys : undefined;
    el('note').textContent =
      (outsideDeck(deck, area) ? 'Pink line marks the deck edge. The shaded area is off stage. ' : '') +
      (visiblePath
        ? 'Gold line connects the marks. Select a dot to edit or drag it. '
        : path.keys
          ? 'Choose Frame path to see the marks. '
          : '') +
      (draft?.ellipse
        ? lensStep
          ? 'Gold dashes show the width target at +' + lensStep.time.toFixed(3) + ' s. '
          : 'Gold dashes show your draft. '
        : '') +
      (a.strike || b.strike || obstruction ? 'Red × marks a blocked center. ' : '') +
      (a.shadow?.hits.length || b.shadow?.hits.length || draft?.shadow?.hits.length
        ? 'Amber dots show blocked samples within the full cone. '
        : '') +
      'Estimated on a flat deck with authored scenery only. Check focus on site.' +
      ([...new Set([...(previous?.scenery.missing ?? []), ...next.scenery.missing])].length
        ? ' Some scenery has no usable geometry.'
        : '');
    drawPlan(
      canvas,
      area,
      deck,
      a,
      b,
      same && !visiblePath ? undefined : mark,
      draft,
      obstruction,
      visiblePath,
      path.index,
    );
  }
  function commit(remove: boolean) {
    if (
      !chosen ||
      !view?.transfer ||
      locked ||
      !data ||
      !root.open ||
      root.hidden ||
      button(remove ? 'remove' : 'hold').disabled
    )
      return;
    try {
      director.reset();
      const selected = point();
      const target = path.keys
        ? {
            ...selected,
            x: path.keys[0].x,
            depth: path.keys[0].depth,
            path: path.keys,
            ...(lens.keys ? { widths: lens.keys } : {}),
          }
        : selected;
      const rateChange = !remove && lens.keys && lens.pace.changed ? (lens.pace.rate ?? null) : undefined;
      view.transfer.edit(chosen.source, view.row.index, chosen.to, remove ? undefined : target, rateChange);
    } catch (e) {
      el('status').textContent = e instanceof Error ? e.message : 'Prepare the revision again.';
    }
  }
  let dragArea: Area | undefined;
  function drag(e: PointerEvent) {
    if (!eligible || !view || !canvas.hasPointerCapture(e.pointerId)) return;
    const r = canvas.getBoundingClientRect();
    director.reset();
    setMark(
      deckPoint(view.after.venue, area, (e.clientX - r.left) / r.width, (r.bottom - e.clientY) / r.height),
    );
    paint();
  }
  canvas.onpointerdown = (e) => {
    if (!eligible || e.button !== 0 || !e.isPrimary) return;
    canvas.setPointerCapture(e.pointerId);
    dragArea = area;
    if (path.keys && (crop || !button('hold').disabled)) {
      const r = canvas.getBoundingClientRect();
      let nearest = 12,
        selected = -1;
      path.keys.forEach((p, i) => {
        const dist = Math.hypot(
          e.clientX - r.left - (r.width * (p.x - area.left)) / area.width,
          e.clientY - r.bottom + (r.height * (p.depth - area.front)) / area.depth,
        );
        if (dist < nearest) {
          nearest = dist;
          selected = i;
        }
      });
      if (selected >= 0) {
        path.select(selected);
        return;
      }
    }
    drag(e);
  };
  canvas.onlostpointercapture = () => {
    dragArea = undefined;
    paint();
  };
  canvas.onpointermove = drag;
  pick.onchange = () => {
    choose();
    redraw();
  };
  button('crop').onclick = () => {
    crop = !crop;
    paint();
  };
  button('fit').onclick = () => {
    zoom = !zoom;
    paint();
  };
  button('match').onclick = () => {
    if (eligible) {
      director.reset();
      setMark(data?.a.hit);
      paint();
    }
  };
  button('nearby').onclick = () => {
    if (!eligible || !next || !chosen || button('nearby').disabled) return;
    director.reset();
    const p = point();
    const receiver = chosen.to,
      rig = next;
    const m = nearbyMark(rig, receiver, p, (at) => {
      path.check(rig, receiver, at);
      if (lens.keys) checkLens(at);
      else if (p.diameter !== undefined)
        projected({ ...(path.keys && path.index ? path.keys[0] : at), diameter: p.diameter });
    });
    if (!m) {
      el('angles').textContent = 'No suitable sampled center within 2 m. Try a different width or position.';
      return;
    }
    setMark(m);
    paint();
    el('angles').textContent +=
      ' · Moved ' + Math.hypot(m.x - p.x, m.depth - p.depth).toFixed(2) + ' m. Review before holding.';
  };
  button('match-size').onclick = () => {
    if (!eligible || issueSize || !data?.a.diameter) return;
    director.reset();
    if (!x.value && !depth.value) setMark(data.a.hit);
    const rounded = +data.a.diameter.toFixed(5);
    size.value = String(rounded);
    // Never round an exact endpoint outside the reachable zoom range.
    const target = point();
    try {
      projected({ ...(path.keys?.[0] ?? target), diameter: rounded });
    } catch (error) {
      if (!(error instanceof BeamObstruction)) size.value = String(data.a.diameter);
    }
    paint();
  };
  button('clear-size').onclick = () => {
    director.reset();
    size.value = '';
    paint();
  };
  button('hold').onclick = () => commit(false);
  button('remove').onclick = () => commit(true);
  button('setup').onclick = () => {
    aim.value = 'motor';
    aim.dispatchEvent(new Event('change'));
    if (!virtual.checked) {
      virtual.checked = true;
      virtual.dispatchEvent(new Event('change'));
    }
  };
  x.oninput =
    depth.oninput =
    size.oninput =
      () => {
        path.set(point());
        director.reset();
        paint();
      };
  root.ontoggle = (e) => {
    if (e.target === root) {
      if (!root.open) review.clear();
      director.reset();
      redraw();
    }
  };
  return {
    // A transport seek restarts the preview worker without changing the
    // production. Retain the draft and scan, but never edit a stale frame.
    resetScan() { review.clear(); },
    suspend() {
      director.reset();
      locked = true;
      paint();
      eligible = false;
      data = undefined;
    },
    clear() {
      root.removeAttribute('data-lens-draft');
      review.clear();
      director.reset();
      data = undefined;
      eligible = false;
      root.hidden = true;
      view = undefined;
      chosen = undefined;
      next = undefined;
      el('distance').textContent = '';
      button('hold').disabled = button('remove').disabled = true;
    },
    busy(b: boolean) {
      if (locked !== b) {
        locked = b;
        paint();
      }
    },
    draw(v: Comparison, a: Frame, b: Frame, motor: boolean, busy: boolean, sound?: TraceMusicData, time = 0, history = false) {
      fromStart = history;
      music = sound;
      age = time;
      if (!v.transfer) {
        root.removeAttribute('data-lens-draft');
        review.clear();
        director.reset();
        view = undefined;
        eligible = false;
        root.hidden = true;
        return;
      }
      // Resizing the plot recreates the drawing callback. Keep an unsaved
      // operator edit until its cue, rehearsal or routing really changes.
      if (
        !view ||
        view.after !== v.after ||
        view.row !== v.row ||
        view.transfer?.plans !== v.transfer.plans ||
        view.transfer?.routed !== v.transfer.routed
      )
        initialize(v);
      else view = v;
      root.hidden = !chosen;
      if (chosen && root.open && root.hasAttribute('data-jump')) {
        root.removeAttribute('data-jump');
        root.scrollIntoView({ block: 'center' });
      }
      locked = busy;
      if (!chosen || !root.open) return;
      previous ??= beamRig(before);
      if (!next || next.show !== v.after) next = beamRig(v.after);
      data = { a: beamSpot(previous, chosen.source, a), b: beamSpot(next, chosen.to, b), motor, frame: b };
      paint();
      return { before: chosen.source, after: chosen.to };
    },
  };
}
