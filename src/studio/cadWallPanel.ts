import { Display } from '../walls/display';
import { projectWallFrame } from '../walls/demo';
import { looks, sceneAt, type Score } from '../walls/score';
import { reviseWall } from './cadWallSource';
import type { CadWallPlan, CadWallReport, CadWallPanel } from './cadWall';
import type { Show } from './model';
import { wallSource, wallMoment, nightfallWall } from './wallCommands';
import { projectWall, type WallUV } from './projectWall';
import { clock, icon } from './ui';
import './cadWall.css';

export const wallControls = `<details id="mi-crops" hidden>
  <summary>Video wall <span id="mc-total" role="status"></span></summary>
  <div class="mc-top"><label>Wall framing<select id="mc-mode">
    <option value="existing">Current settings</option>
    <option value="keep">Keep original crops</option>
    <option value="fit">Fit to new wall</option>
  </select></label>
  <label>Shot<select id="mc-shot"></select></label>
  <button type="button" class="box" id="mc-stage">${icon('Box', 14)} Compare in 3D</button>
  <button type="button" id="mc-reset">Reset</button></div>
  <p id="mc-info"></p>
  <div class="mc-pair">
    <div><b>Original</b> <strong id="mc-old-area"></strong><span id="mc-base"></span>
    <canvas width="960" height="480" id="mc-left" aria-label="Original crops on the artwork"></canvas></div>
    <div><b>Revised</b> <strong id="mc-new-area"></strong><span id="mc-result"></span>
    <canvas width="960" height="480" id="mc-right" aria-label="Revised crops on the artwork"></canvas></div>
  </div>
  <div class="mc-key"><span>Selected</span><span>Reframed</span><span>Locked</span><span id="mc-source"></span></div>
  <div class="mc-bottom"><label>Cabinet<select id="mc-id"></select></label>
    <label>Use picture from<select id="mc-origin"></select></label>
    <output id="mc-detail" for="mc-id mc-origin"></output></div>
  <p id="mc-hint"></p>
</details>`;

function outline([u, v, xx, xy, yx, yy]: WallUV) {
  const p = new Path2D();
  for (const [i, [a, b]] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].entries()) {
    // Keep the fill winding consistent for mirrored and overlapping panels.
    const sign = xx * yy - xy * yx < 0 ? -1 : 1;
    const x = 960 * (u + (a * xx + sign * b * yx) / 2),
      y = 480 * (v + (a * xy + sign * b * yy) / 2);
    if (!i) p.moveTo(x, y);
    else p.lineTo(x, y);
  }
  p.closePath();
  return p;
}

export function mountCadWall(
  host: HTMLElement,
  original: Show,
  signal: AbortSignal,
  canLeaveLens: () => boolean,
  refresh: () => void,
  jump: (index: number, time: number) => void,
) {
  const root = host.querySelector<HTMLDetailsElement>('#mi-crops')!;
  const get = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>('#mc-' + name)!;
  const select = (name: string) => get<HTMLSelectElement>(name);
  const mode = select('mode'),
    shot = select('shot'),
    unit = select('id'),
    origin = select('origin');
  const stage = get<HTMLButtonElement>('stage');
  const score = wallSource(original);
  let proposed: Show = original;
  let timeline: Score | undefined;
  let timelineKey = '';
  const labels = (s: Show) => new Map(s.fixtures.map((f, i) => [f.id, '#' + (i + 1) + ' · ' + f.name]));
  const initialNames = labels(original);
  // Measure the union of panel crops on a transparent 2:1 canvas. This
  // includes overlaps once, even when multiple panels repeat one crop.
  const areas = new WeakMap<CadWallReport, Map<string, string>>();
  const mask = document.createElement('canvas');
  mask.width = 960;
  mask.height = 480;
  function coverage(rows: CadWallReport, side: string, path: Path2D) {
    const values = areas.get(rows) ?? new Map<string, string>();
    if (!values.has(side)) {
      const ctx = mask.getContext('2d', { willReadFrequently: true })!;
      ctx.clearRect(0, 0, 960, 480);
      ctx.fill(path);
      const bytes = ctx.getImageData(0, 0, 960, 480).data;
      let sum = 0;
      for (let i = 3; i < bytes.length; i += 4) sum += bytes[i];
      const pct = (100 * sum) / (960 * 480 * 255);
      values.set(side, (pct === 100 ? '100' : pct > 99.95 ? '>99.9' : pct.toFixed(1)) + '% covered');
      areas.set(rows, values);
    }
    return values.get(side)!;
  }
  const feed = document.createElement('canvas');
  feed.width = 960;
  feed.height = 480;
  let display: Display | undefined,
    drawn: { score: Score; at: number } | undefined,
    plan: CadWallPlan | undefined,
    report: CadWallReport | undefined;
  let shown = false,
    blocked = false;
  signal.addEventListener('abort', () => display?.destroy(), { once: true });
  feed.addEventListener(
    'webglcontextlost',
    (e) => {
      e.preventDefault();
      display = undefined;
      drawn = undefined;
      draw();
    },
    { signal },
  );
  feed.addEventListener('webglcontextrestored', draw, { signal });
  // Use revised cut boundaries for both stills and the 3D jump. A split
  // creates a new choice even when the return shares its original name.
  function shots(show: Show, firstEdit?: number) {
    proposed = show;
    const next = firstEdit === undefined ? score : projectWall(show);
    const key = next ? JSON.stringify(next) : '';
    if (key === timelineKey) return;
    timelineKey = key;
    timeline = next;
    if (!timeline) {
      shot.replaceChildren();
      return;
    }
    const changed = timeline !== score;
    shot.replaceChildren(
      ...timeline.scenes.map(
        (s, i) => new Option(clock(s.time, changed) + ' · ' + s.name +
          (changed ? ' · ' + looks[s.look] : '') + (s.pinned ? ' · Pinned' : ''), String(i)),
      ),
    );
    shot.selectedIndex = firstEdit ?? Math.max(0, timeline.scenes.findIndex((s) => s.pinned));
  }
  const moment = () => wallMoment(original, timeline!, shot.selectedIndex);
  function frame(show: Show, track: Score, at: number) {
    try {
      const gl = feed.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true });
      if (!gl || gl.isContextLost()) return false;
      if (drawn?.score === track && drawn.at === at) return true;
      drawn = undefined;
      display ??= new Display(gl);
      display.draw({
        ...projectWallFrame(show, track, at),
        mask: track.mask,
        mesh: track.mesh,
        mix: 0,
        photo: undefined,
      });
      drawn = { score: track, at };
      return true;
    } catch {
      return false;
    }
  }
  function draw() {
    if (!report || root.hidden || !root.open || blocked) return;
    const at = timeline ? moment().previewTime : 0;
    const left = score?.scenes[sceneAt(score.scenes, at)];
    const chosen = timeline?.scenes[shot.selectedIndex];
    let images = 0;
    const current = report.panels.find((p) => p.id === unit.value);
    for (const side of ['left', 'right']) {
      const right = side === 'right';
      const track = right ? timeline : score;
      const hasImage = track && frame(right ? proposed : original, track, at);
      if (hasImage) images++;
      const canvas = get<HTMLCanvasElement>(side);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#0b0d16';
      ctx.fillRect(0, 0, 960, 480);
      if (hasImage) ctx.drawImage(feed, 0, 0);
      const paths = new Map<CadWallPanel, Path2D>();
      const union = new Path2D();
      for (const p of report.panels) {
        const uv = right ? p.after : p.prior;
        if (!uv) continue;
        const path = outline(uv);
        paths.set(p, path);
        union.addPath(path);
      }
      get(right ? 'new-area' : 'old-area').textContent = report.scenic ? '' : coverage(report, side, union);
      if (hasImage && !report.scenic) {
        ctx.fillStyle = 'rgba(4,6,17,.83)';
        ctx.fillRect(0, 0, 960, 480);
        ctx.save();
        ctx.clip(union);
        ctx.drawImage(feed, 0, 0);
        ctx.restore();
      }
      const source = right ? current?.id : (current?.source ?? current?.id);
      function paint(p: CadWallPanel, path: Path2D) {
        const selected = p.id === source;
        ctx.lineWidth = selected ? 5 : right && (p.changed || p.locked) ? 2 : 1.5;
        ctx.strokeStyle = selected
          ? '#fff'
          : right && p.changed
            ? '#ffb872'
            : right && p.locked
              ? '#58e5d4'
              : '#b4c3ed99';
        if (selected) {
          ctx.fillStyle = '#ffffff40';
          ctx.fill(path);
        }
        ctx.stroke(path);
      }
      for (const [p, path] of paths) if (p.id !== source) paint(p, path);
      for (const [p, path] of paths) if (p.id === source) paint(p, path);
      canvas.onclick = (e) => {
        const box = canvas.getBoundingClientRect();
        const x = ((e.clientX - box.left) * 960) / box.width,
          y = ((e.clientY - box.top) * 480) / box.height;
        for (const [p, path] of paths)
          if (ctx.isPointInPath(path, x, y)) {
            unit.value = p.id;
            inspect();
            break;
          }
      };
    }
    get('source').textContent = images === 2 && left && chosen
      ? (nightfallWall(original) ? 'Generator still · ' : 'Generator still without music response · ') +
        clock(at, true) +
        (score !== timeline ? ' · ' + looks[left.look] + ' → ' + looks[chosen.look] : '') +
        (left.slot || chosen.slot ? ' · Media offline' : '')
      : images ? 'One generator unavailable' : 'Crop outlines only';
  }
  function inspect() {
    const p = report?.panels.find((p) => p.id === unit.value);
    const override = plan?.overrides?.find((o) => o.id === unit.value);
    origin.disabled = !p?.after && p?.reason !== 'muted';
    origin.options[1].textContent = p?.reason === 'muted' ? 'Clear stored crop' : 'Fit to new wall';
    origin.value =
      override?.mode === 'fit' ? 'fit' : override ? 'from/' + (override.source ?? override.id) : 'inherit';
    get('detail').textContent = !p
      ? 'No active cabinets'
      : !p.after
        ? {
            muted: p.locked ? 'Muted · Crop saved for later' : 'Muted · Choose a crop for later',
            wiring: 'Uses mapped pixels',
            replaced: 'Different fixture type',
            removed: 'Removed from the rig',
          }[p.reason ?? 'removed']
        : (!p.prior
            ? 'New cabinet'
            : p.changed
              ? 'Corner shift up to ' + (100 * p.shift).toFixed(1) + '% of the frame'
              : 'Original crop') + (p.locked ? ' · Locked' : ' · Auto fit');
    draw();
  }
  mode.onchange = () => {
    if (!canLeaveLens()) {
      mode.value = plan?.mode ?? 'existing';
      return;
    }
    const value = mode.value as CadWallPlan['mode'];
    plan = value === 'existing' && !plan?.overrides ? undefined : { ...plan, mode: value };
    refresh();
  };
  get('reset').onclick = () => {
    if (!canLeaveLens()) return;
    plan = undefined;
    refresh();
  };
  origin.onchange = () => {
    if (!canLeaveLens()) return inspect();
    const id = unit.value;
    const overrides = (plan?.overrides ?? []).filter((o) => o.id !== id);
    if (origin.value === 'fit') overrides.push({ id, mode: 'fit' });
    if (origin.value.startsWith('from/')) {
      const from = origin.value.slice(5);
      overrides.push({ id, mode: 'keep', ...(from !== id && { source: from }) });
    }
    const mode = plan?.mode ?? 'existing';
    plan = overrides.length ? { mode, overrides } : mode === 'existing' ? undefined : { mode };
    refresh();
  };
  unit.onchange = inspect;
  shot.onchange = draw;
  root.ontoggle = draw;
  stage.onclick = () => {
    if (!stage.disabled && canLeaveLens()) {
      const { cueIndex, previewTime } = moment();
      jump(cueIndex, previewTime);
    }
  };
  return {
    positionWarning(revised: Show) {
      if (!original.wallScore && !score) return '';
      const { report } = reviseWall(original, revised);
      if (!report?.moved) return '';
      return (
        report.moved +
        ' wall cabinets move. ' +
        (original.wallScore ? report.changed + ' crops change.' : 'The built-in wall may disappear.') +
        ' Use CAD revision to review the artwork.'
      );
    },
    get plan() {
      return plan;
    },
    get active() {
      return !root.hidden && !blocked;
    },
    get blocked() {
      return blocked;
    },
    restore(value?: CadWallPlan) {
      plan = value;
      root.open = !!value;
    },
    hide() {
      root.hidden = true;
      blocked = false;
    },
    update(revised: Show, pending: boolean) {
      root.hidden = true;
      blocked = false;
      if (!original.wallScore && !score) return revised;
      let result: ReturnType<typeof reviseWall>;
      try {
        result = reviseWall(original, revised, plan);
      } catch (error) {
        if (!plan) throw error;
        // Pairing changes must never drop a handoff silently.
        result = reviseWall(original, revised);
        blocked = true;
        get('info').textContent =
          (error instanceof Error ? error.message : 'Invalid cabinet assignment.') +
          ' Reset wall choices before applying.';
      }
      report = result.report;
      if (!report || (!report.active && !plan)) return revised;
      const r = report;
      shots(result.show, r.firstEdit);
      root.hidden = false;
      if (!shown || blocked) {
        root.open = true;
        shown = true;
      }
      root.classList.toggle('mc-blocked', blocked);
      const implicit = !original.wallScore && !revised.wallScore && !plan;
      mode.value = plan?.mode ?? 'existing';
      mode.options[0].textContent = r.scenic
        ? 'Full screen'
        : original.wallScore || revised.wallScore
          ? 'Current settings'
          : plan?.overrides?.length
            ? 'Save demo with overrides'
            : 'Leave demo unlinked';
      mode.disabled = blocked || !!r.scenic;
      shot.disabled = !timeline;
      stage.disabled = blocked || pending || !timeline || implicit || (!r.after && !r.scenic);
      get<HTMLButtonElement>('reset').disabled = !plan;
      get('total').textContent = blocked
        ? 'Review required'
        : r.scenic
          ? 'Scenic screen · ' + r.cuts + ' shots'
          : r.moved + ' moved · ' + r.changed + ' reframed · ' + r.locked + ' locked' +
            (r.firstEdit === undefined ? '' : ' · Artwork revised') +
            (plan?.overrides
              ? ' · ' + plan.overrides.length + (plan.overrides.length === 1 ? ' override' : ' overrides')
              : '');
      const beforeShots = score ?? original.wallScore?.score;
      get('base').textContent =
        (r.scenic ? '' : r.before + ' cabinets · ') + (beforeShots?.scenes.length ?? r.cuts) + ' shots · ' +
        (beforeShots?.scenes.filter((s) => s.pinned).length ?? r.pinned) + ' pinned';
      get('result').textContent = r.scenic
        ? r.cuts + ' shots · ' + r.pinned + ' pinned'
        : r.after + ' cabinets' +
          (r.firstEdit === undefined ? '' : ' · ' + r.cuts + ' shots · ' + r.pinned + ' pinned') +
          (r.added || r.removed || r.firstEdit === undefined
            ? ' · ' + r.added + ' new · ' + r.removed + ' unavailable' : '') +
          (r.newMuted ? ' · ' + r.newMuted + ' new muted' : '');
      root.querySelector<HTMLElement>('.mc-bottom')!.style.display = r.scenic ? 'none' : '';
      root.querySelectorAll<HTMLElement>('.mc-key span:not(:last-child)').forEach(el => el.hidden = !!r.scenic);
      if (r.scenic) {
        if (!blocked) get('info').textContent = 'Compare the same moment on the scenic screen. No cabinets to assign.';
        get('hint').textContent = 'Preview only · Blackouts take priority on stage.';
        draw();
        return result.show;
      }
      if (!blocked)
        get('info').textContent = implicit
          ? 'This change can disconnect the demo screen. Choose a framing option to save its shots on the revised rig.'
          : !r.attached
            ? 'The track is offline. Relink its recording in Studio to preview the artwork.'
            : r.wouldChange
              ? 'Fitting the image to the revised wall changes ' +
                r.wouldChange +
                (r.wouldChange === 1 ? ' original crop.' : ' original crops.') +
                (r.locked
                  ? ' Locked crops follow their cabinets.'
                  : ' Keep original crops to move the image with each cabinet.')
              : 'Choose how the artwork follows the cabinets. Individual choices take priority.';
      get('hint').textContent =
        'Coverage estimates the area of the image sampled by active cabinets. ' +
        (r.muted ? 'Assign muted cabinets individually. ' : '') +
        (r.dormant ? r.dormant + ' stored crops are offline. ' : '') +
        'Preview only · All shots share these crops. Pixel cues and blackouts take priority.';
      const selected = unit.value,
        revisedNames = labels(revised);
      const option = (p: CadWallPanel) =>
        new Option(
          (revisedNames.get(p.id) ?? initialNames.get(p.id) ?? p.name) +
            (p.reason === 'muted'
              ? ' · Muted'
              : !p.after
                ? ' · Offline'
                : p.changed
                  ? ' · Reframed'
                  : p.locked
                    ? ' · Locked'
                    : ''),
          p.id,
        );
      unit.replaceChildren(...r.panels.map(option));
      const focus =
        r.panels.find((p) => p.id === selected) ??
        r.panels.find((p) => p.moved) ??
        r.panels.find((p) => p.changed);
      if (focus) unit.value = focus.id;
      origin.replaceChildren(
        new Option('Follow wall framing', 'inherit'),
        new Option('Fit to new wall', 'fit'),
        ...r.panels
          .filter((p) => p.prior)
          .map((p) => new Option(initialNames.get(p.id) + ' · Original', 'from/' + p.id)),
      );
      inspect();
      return result.show;
    },
  };
}
