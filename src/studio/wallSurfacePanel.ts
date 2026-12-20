/**
 * Interactive Kinetic Hoist Automation & Multi-Surface Transparent LED Wall
 * controls embedded inside Set Designer (`scenicEditor.ts` / `positionView.ts`).
 *
 * Allows lighting & stage designers to:
 *  - Configure automated hoist choreography (`wave | breathe | chevron | tiltSweep | splitOpen | orbit`)
 *  - Audit CyberHoist transition speeds live (`auditKineticSpeeds`) and export PSN tracker snapshots
 *  - Author multi-surface, curved, shaped & transparent blow-through LED walls
 *    (`ROE Vanish V8T 50%`, `Eric Prydz HOLO 80%`, curved concave wall, Cube V3,
 *     hexagon, diamond pods, arched portal, flanking IMAG, DJ fascia) and bind
 *    surfaces to motorized kinetic truss pods (`parentPieceId`).
 */
import {
  auditKineticSpeeds,
  evaluateKineticSet,
  kineticMotions,
  kineticToPsnTrackers,
  validateKineticConfig,
  type KineticConfig,
  type KineticMotion,
} from './kineticRig';
import { uid, type Show } from './model';
import type { SetPiece } from './scenic';
import { dialog, download, esc, icon, opts } from './ui';
import {
  maxWallSurfaces,
  validateWallSurfaces,
  wallRoles,
  wallShapes,
  wallSurfacePatterns,
  type WallSurface,
} from './wallSurfaces';

export function kineticHoistMarkup(piece: SetPiece | undefined, show: Show): string {
  if (!piece || piece.fixtureId !== undefined) return '';
  const k = piece.kinetic;
  const motionValue = k ? k.motion : 'off';
  const motionOpts = opts({ off: 'Static (no hoist)', ...kineticMotions }, motionValue);
  const warnings = auditKineticSpeeds(show, piece.id);
  const peak = warnings.reduce<typeof warnings[number] | undefined>(
    (max, w) => !max || max.requiredSpeedMs < w.requiredSpeedMs ? w : max, undefined,
  );
  const auditNote = peak
    ? `<small class="sc-error">⚠ ${warnings.length} cue move${warnings.length === 1 ? ' exceeds' : 's exceed'} ${peak.limitMs} m/s · Cue ${peak.cueIndex + 1} peaks near ${peak.requiredSpeedMs} m/s</small>`
    : '<small>No sampled cue translation exceeded the rehearsal limit.</small>';
  return `<details class="sc-kinetic" data-sc="kinetic-box" ${k ? 'open' : ''}>
    <summary>${icon('Activity', 15)} Kinetic hoist automation <small>${k ? esc(kineticMotions[k.motion]) : 'Off'}</small></summary>
    <label class="sc-flex">Motion<select data-kn="motion" class="sc-fill">${motionOpts}</select></label>
    ${
      k
        ? `<div class="sc-values">
            <label>Lift · m<input type="number" data-kn="liftRange" min="0" max="15" step="0.1" value="${k.liftRange ?? 1.2}"></label>
            <label>Slide · m<input type="number" data-kn="slideRange" min="0" max="15" step="0.1" value="${k.slideRange ?? 0}"></label>
            <label>Tilt · °<input type="number" data-kn="tiltRange" min="0" max="90" step="1" value="${k.tiltRange ?? 15}"></label>
            <label>Speed<input type="number" data-kn="speed" min="0" max="4" step="0.05" value="${k.speed ?? 0.5}"></label>
            <label>Phase<input type="number" data-kn="phase" min="0" max="1" step="0.05" value="${k.phase ?? 0}"></label>
            <label>Max m/s<input type="number" data-kn="maxHoistSpeed" min="0.05" max="5" step="0.05" value="${k.maxHoistSpeed ?? 1.5}"></label>
          </div>
          <div class="sc-flex">${auditNote}<button type="button" data-kn-act="psn">${icon('Download', 14)}PSN JSON</button></div>`
        : '<small>Animate this truss or pod and move all hung fixtures &amp; attached LED faces in 3D lockstep.</small>'
    }
    ${k ? '<small>Simulation only · Estimated cue translation at the center. Excludes procedural motion, rotation and chain travel.</small>' : ''}
  </details>`;
}

export function applyKineticField(
  piece: SetPiece,
  field: string,
  rawValue: string,
): SetPiece {
  if (field === 'motion') {
    if (rawValue === 'off') {
      const next = { ...piece };
      delete next.kinetic;
      return next;
    }
    const nextConfig: KineticConfig = {
      motion: rawValue as KineticMotion,
      liftRange: piece.kinetic?.liftRange ?? 1.2,
      slideRange: piece.kinetic?.slideRange ?? 0,
      tiltRange: piece.kinetic?.tiltRange ?? 15,
      speed: piece.kinetic?.speed ?? 0.5,
      phase: piece.kinetic?.phase ?? 0,
      maxHoistSpeed: piece.kinetic?.maxHoistSpeed ?? 1.5,
      simulatedOnly: true,
    };
    validateKineticConfig(nextConfig);
    return { ...piece, kinetic: nextConfig };
  }
  const num = Number(rawValue);
  const nextConfig: KineticConfig = {
    ...(piece.kinetic ?? { motion: 'wave', simulatedOnly: true }),
    [field]: num,
    simulatedOnly: true,
  };
  validateKineticConfig(nextConfig);
  return { ...piece, kinetic: nextConfig };
}

export function exportKineticPsn(show: Show): void {
  const evaluated = evaluateKineticSet(show, 0, show.cues[0], undefined, 1);
  const trackers = kineticToPsnTrackers(evaluated, show.venue);
  const payload = {
    protocol: 'PosiStageNet-snapshot',
    simulatedOnly: true,
    show: show.name,
    venue: show.venue,
    trackers,
    speedWarnings: auditKineticSpeeds(show),
  };
  download(show.name + ' - psn-trackers.json', JSON.stringify(payload, null, 2), 'application/json');
}

export function wallSurfacesMarkup(show: Show): string {
  const count = show.wallSurfaces?.length ?? 0;
  return `<details data-sc="ledwalls" ${count ? 'open' : ''}>
    <summary>${icon('Monitor', 16)} 3D LED walls &amp; transparent mesh <small data-ws="badge">${count ? count + (count === 1 ? ' surface' : ' surfaces') : 'None'}</small></summary>
    <div data-ws="body"></div>
  </details>`;
}

function defaultWallSurface(show: Show, preset: 'flat' | 'v8t' | 'holo' | 'curved' | 'cube' | 'imag' = 'v8t'): WallSurface {
  const { width: w, height: h, depth: d } = show.venue;
  const base: WallSurface = {
    id: uid(),
    name: 'LED Wall Surface',
    shape: 'flat',
    role: 'program',
    x: +(w / 2).toFixed(2),
    y: +(h * 0.44).toFixed(2),
    z: +(d * 0.72).toFixed(2),
    width: +(Math.min(18, w * 0.56)).toFixed(2),
    height: +(Math.min(7.5, h * 0.54)).toFixed(2),
    depth: 0.14,
    transparency: 0,
    brightness: 1.25,
    pattern: 'grid',
  };
  if (preset === 'v8t') return { ...base, name: 'ROE Vanish V8T (50%)', transparency: 0.5, pattern: 'grid', brightness: 1.35 };
  if (preset === 'holo') return { ...base, name: 'HOLO Gauze (80%)', z: +(d * 0.36).toFixed(2), transparency: 0.8, pattern: 'monolith', brightness: 1.6 };
  if (preset === 'curved') return { ...base, name: 'Curved Concave Wall', shape: 'curved', curveDegrees: 72, transparency: 0, pattern: 'radial' };
  if (preset === 'cube') return { ...base, name: '3D LED Cube V3', shape: 'cube', width: 4.8, height: 4.8, depth: 4.8, y: 3.4, z: +(d * 0.52).toFixed(2), pattern: 'fractal' };
  if (preset === 'imag') return { ...base, name: 'IMAG Tower', role: 'imag', width: 4.2, height: 6.6, x: +(w * 0.14).toFixed(2), z: +(d * 0.62).toFixed(2), yaw: 16, pattern: 'imag', transparency: 0 };
  return base;
}

export function wireWallSurfaces(
  getShow: () => Show,
  onUpdate: (surfaces: WallSurface[]) => void,
  message: (msg: unknown, error?: boolean) => void,
  signal: AbortSignal,
): () => void {
  let selected = 0;

  function render() {
    const show = getShow();
    const list = show.wallSurfaces ?? [];
    const badge = dialog.querySelector<HTMLElement>('[data-ws="badge"]');
    const body = dialog.querySelector<HTMLElement>('[data-ws="body"]');
    if (!body) return;
    if (badge) badge.textContent = list.length ? `${list.length} ${list.length === 1 ? 'surface' : 'surfaces'}` : 'None';
    selected = Math.max(0, Math.min(selected, Math.max(0, list.length - 1)));
    const cur = list[selected];

    const quickAdd = `<div class="sc-flex" style="flex-wrap:wrap;gap:4px">
      <button type="button" data-ws-add="v8t">+ V8T 50%</button>
      <button type="button" data-ws-add="holo">+ HOLO 80%</button>
      <button type="button" data-ws-add="curved">+ Curved</button>
      <button type="button" data-ws-add="cube">+ Cube V3</button>
      <button type="button" data-ws-add="imag">+ IMAG</button>
    </div>`;

    if (!cur) {
      body.innerHTML = `${quickAdd}<p>Add opaque, curved, shaped, or transparent blow-through LED walls (ROE Vanish V8T / HOLO). Load local video or Wall Studio in Pixel mapping to stream live visuals onto program walls.</p>`;
      return;
    }

    const parentOptions = [
      `<option value="">Static (venue coordinates)</option>`,
      ...(show.set ?? []).map(
        (p) => `<option value="${esc(p.id)}" ${cur.parentPieceId === p.id ? 'selected' : ''}>${esc(p.name)}</option>`,
      ),
    ].join('');

    body.innerHTML = `${quickAdd}
      <div class="sc-flex">
        <select class="sc-fill" data-ws-sel aria-label="Selected LED surface">
          ${list.map((w, i) => `<option value="${i}" ${i === selected ? 'selected' : ''}>${i + 1} · ${esc(w.name)} (${Math.round(w.transparency * 100)}% open)</option>`).join('')}
        </select>
        <button type="button" data-ws-act="copy" title="Duplicate surface">${icon('Copy', 14)}</button>
        <button type="button" data-ws-act="remove" title="Remove surface">${icon('Trash2', 14)}</button>
      </div>
      <label>Name<input type="text" data-ws-f="name" maxlength="128" value="${esc(cur.name)}"></label>
      <div class="sc-values">
        <label>Shape<select data-ws-f="shape">${opts(wallShapes, cur.shape)}</select></label>
        <label>Feed role<select data-ws-f="role">${opts(wallRoles, cur.role)}</select></label>
        <label>Pattern<select data-ws-f="pattern">${opts(wallSurfacePatterns, cur.pattern ?? 'inherit')}</select></label>
      </div>
      <div class="sc-values">
        <label>X · m<input type="number" data-ws-f="x" step="0.1" value="${cur.x}"></label>
        <label>Y · m<input type="number" data-ws-f="y" step="0.1" value="${cur.y}"></label>
        <label>Z · m<input type="number" data-ws-f="z" step="0.1" value="${cur.z}"></label>
        <label>Width · m<input type="number" data-ws-f="width" min="0.1" max="200" step="0.1" value="${cur.width}"></label>
        <label>Height · m<input type="number" data-ws-f="height" min="0.1" max="100" step="0.1" value="${cur.height}"></label>
        <label>Depth · m<input type="number" data-ws-f="depth" min="0.01" max="100" step="0.05" value="${cur.depth}"></label>
        <label>Yaw °<input type="number" data-ws-f="yaw" min="-360" max="360" step="1" value="${cur.yaw ?? 0}"></label>
        <label>Pitch °<input type="number" data-ws-f="pitch" min="-360" max="360" step="1" value="${cur.pitch ?? 0}"></label>
        <label>Roll °<input type="number" data-ws-f="roll" min="-360" max="360" step="1" value="${cur.roll ?? 0}"></label>
      </div>
      <div class="sc-values">
        <label>Transparency %<input type="number" data-ws-f="transparencyPct" min="0" max="95" step="5" value="${Math.round(cur.transparency * 100)}"></label>
        <label>Brightness<input type="number" data-ws-f="brightness" min="0" max="3" step="0.05" value="${cur.brightness ?? 1}"></label>
        ${cur.shape === 'curved' ? `<label>Curve °<input type="number" data-ws-f="curveDegrees" min="-180" max="180" step="2" value="${cur.curveDegrees ?? 72}"></label>` : ''}
      </div>
      <div class="sc-flex" style="gap:4px">
        <button type="button" data-ws-tr="0">Opaque 0%</button>
        <button type="button" data-ws-tr="0.5">V8T 50%</button>
        <button type="button" data-ws-tr="0.8">HOLO 80%</button>
      </div>
      <label class="sc-flex">Kinetic parent<select class="sc-fill" data-ws-f="parentPieceId">${parentOptions}</select></label>`;
  }

  function commit(nextList: WallSurface[], nextSelected = selected) {
    const show = getShow();
    validateWallSurfaces(nextList, show.venue);
    selected = Math.max(0, Math.min(nextSelected, Math.max(0, nextList.length - 1)));
    onUpdate(nextList);
    render();
  }

  dialog.addEventListener(
    'click',
    (event) => {
      const target = event.target as HTMLElement;
      const addBtn = target.closest<HTMLButtonElement>('[data-ws-add]');
      const actBtn = target.closest<HTMLButtonElement>('[data-ws-act]');
      const trBtn = target.closest<HTMLButtonElement>('[data-ws-tr]');
      if (!addBtn && !actBtn && !trBtn) return;
      try {
        const show = getShow();
        const list = (show.wallSurfaces ?? []).slice();
        if (addBtn) {
          if (list.length >= maxWallSurfaces) throw Error(`Use up to ${maxWallSurfaces} LED wall surfaces.`);
          const preset = addBtn.dataset.wsAdd as 'flat' | 'v8t' | 'holo' | 'curved' | 'cube' | 'imag';
          list.push(defaultWallSurface(show, preset));
          commit(list, list.length - 1);
          message(`Added ${list[list.length - 1].name}.`);
        } else if (actBtn) {
          const cur = list[selected];
          if (!cur) return;
          if (actBtn.dataset.wsAct === 'copy') {
            if (list.length >= maxWallSurfaces) throw Error(`Use up to ${maxWallSurfaces} LED wall surfaces.`);
            list.push({ ...cur, id: uid(), name: cur.name.slice(0, 120) + ' copy', x: +(cur.x + 1.5).toFixed(2) });
            commit(list, list.length - 1);
          } else if (actBtn.dataset.wsAct === 'remove') {
            list.splice(selected, 1);
            commit(list, Math.min(selected, list.length - 1));
          }
        } else if (trBtn) {
          const cur = list[selected];
          if (!cur) return;
          list[selected] = { ...cur, transparency: Number(trBtn.dataset.wsTr) };
          commit(list);
        }
      } catch (e) {
        message(e, true);
      }
    },
    { signal },
  );

  dialog.addEventListener(
    'change',
    (event) => {
      const el = event.target as HTMLInputElement | HTMLSelectElement;
      if (el.hasAttribute('data-ws-sel')) {
        selected = Number(el.value);
        render();
        return;
      }
      const field = el.dataset.wsF;
      if (!field) return;
      try {
        const show = getShow();
        const list = (show.wallSurfaces ?? []).slice();
        const cur = list[selected];
        if (!cur) return;
        const next: WallSurface = { ...cur };
        if (field === 'name') next.name = el.value.trim() || cur.name;
        else if (field === 'shape') {
          next.shape = el.value as WallSurface['shape'];
          if (next.shape === 'curved' && next.curveDegrees === undefined) next.curveDegrees = 72;
        } else if (field === 'role') next.role = el.value as WallSurface['role'];
        else if (field === 'pattern') next.pattern = el.value as WallSurface['pattern'];
        else if (field === 'parentPieceId') {
          if (el.value) next.parentPieceId = el.value;
          else delete next.parentPieceId;
        } else if (field === 'transparencyPct') {
          next.transparency = Math.max(0, Math.min(0.95, Number(el.value) / 100));
        } else {
          (next as unknown as Record<string, number>)[field] = Number(el.value);
        }
        list[selected] = next;
        commit(list);
      } catch (e) {
        message(e, true);
      }
    },
    { signal },
  );

  render();
  return render;
}
