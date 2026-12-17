import { demoTrack } from '../walls/demo';
import { projectWall } from './projectWall';
import type { AudioAnalysisFrame } from '../types';
import { recordingHash, recordingLength } from './nightfallRecording';
import type { Frame } from './engine';
import type { Show } from './model';
import type { ChannelOwners } from './cadChannelPanel';
import { endSeat, houseLabel, housePoint, seatAt, type HouseView } from './redBowl';
import { changeSeat, comparisonPose, houseAngles, locateMount, pairedAngles } from './cadCamera';
import { CadStageRenderer } from './cadStageRenderer';
import { mountChanges, mountDescription } from './cadMountReview';
import { stageCard } from './cadStageCard';
import { download, icon, opts } from './ui';
import './cadStage.css';

export const cadStageControls = `
  <div id="mi-view-tools">
    <div class="mi-view-switch" role="group" aria-label="Rehearsal view">
      <button type="button" id="mi-view-plot" aria-pressed="true">${icon('Grid2x2', 14)} Plot</button>
      <button type="button" id="mi-view-stage" aria-pressed="false">${icon('Box', 14)} 3D stage</button>
    </div>
    <label id="mi-aim-field">Aim <select id="mi-aim" aria-describedby="mi-aim-note">
      <option value="design">Design aim</option><option value="motor">DMX aim</option>
    </select></label>
    <div id="mi-view-settings" hidden>
      <label>Camera <select id="mi-camera"></select></label>
      <label>Compare <select id="mi-compare-mode"><option value="pair">Side by side</option><option value="wipe">Split view</option></select></label>
      <label><input id="mi-haze" type="checkbox" checked>Haze</label>
      <label id="mi-wall-field" hidden title="Preview saved wall cuts or the built-in screen. Programmed pixels and differences in matrix output take priority."><input id="mi-wall" type="checkbox">Video wall</label>
      <label id="mi-art-field" hidden title="Compare saved graphics even when fixture bytes differ. Explicit pixel cues and blackouts still take precedence."><input id="mi-art" type="checkbox">Prioritize artwork</label>
      <button type="button" class="box" id="mi-save-pair" title="Pause to save both views with the cue, camera and selected DMX address" disabled>${icon('Download', 14)} Save pair</button>
    </div>
    <div id="mi-house" hidden>
      <label id="mi-row-field">Row <input type="number" id="mi-row" min="1" max="70" step="1"></label>
      <label id="mi-seat-field">Seat <input type="number" id="mi-seat" min="1" step="1"></label>
      <label id="mi-standing-field"><input type="checkbox" id="mi-standing">Standing eye</label>
      <label id="mi-fit-field"><input type="checkbox" id="mi-fit">Frame stage</label>
      <label>Crowd <select id="mi-crowd"><option value="empty">Empty</option><option value="seated">Seated</option><option value="standing">Standing</option></select></label>
      <span id="mi-sightline"></span>
    </div>
  </div>
  <p id="mi-aim-note"></p>
  <p id="mi-view-status" role="status"></p>
  <div id="mi-stage-pair" hidden>
    <div class="mi-stage-labels"><b>Studio</b><b id="mi-stage-proposed">Proposed</b></div>
    <div class="mi-stage-images">
      <div class="mi-stage-surface"><canvas id="mi-stage-before" aria-label="Studio, 3D stage"></canvas><i hidden></i></div>
      <div class="mi-stage-surface"><canvas id="mi-stage-after" aria-label="Proposed, 3D stage"></canvas><i hidden></i></div>
      <div id="mi-divider" hidden></div>
    </div>
    <label id="mi-wipe-field" hidden>Studio
      <input type="range" id="mi-wipe" min="0" max="100" value="50" aria-label="Split position, percentage of Studio view">
      <span id="mi-wipe-label">Proposed</span>
    </label>
    <p id="mi-locator"></p>
    <details id="mi-mounts" hidden>
      <summary>Inspect mounts · <span id="mi-mount-summary"></span></summary>
      <label>Fixture <select id="mi-mount-select"></select></label>
      <div id="mi-mount-hint"></div>
      <div id="mi-mount-coordinates" aria-live="polite">
        <div id="mi-mount-before"></div>
        <div id="mi-mount-after"></div>
      </div>
      <small>Offsets in millimetres from each support’s centre. X, Y and Z rotate with the support. Drawing coordinates only. Verify loads and clearances separately.</small>
    </details>
    <small>Shared camera · <span id="mi-wall-source"></span> · External video and live inputs excluded. Sightlines and shadows are approximate.</small>
  </div>`;

type Snapshot = {
  after: Show; a: Frame; b: Frame; at: number; isolated: boolean;
  owners?: ChannelOwners;
  wallMusic?: AudioAnalysisFrame;
  motorAim: boolean;
};

export function cadStagePanel(host: HTMLElement, before: Show, redrawPlot: () => void) {
  const get = <T extends HTMLElement = HTMLElement>(key: string) => host.querySelector<T>('#mi-' + key)!;
  const input = (key: string) => get<HTMLInputElement>(key);
  const plot = get('view-plot'), stage = get('view-stage'), plots = get('plots');
  const settings = get('view-settings'), room = get('house'), pair = get('stage-pair');
  const status = get('view-status'), proposed = get('stage-proposed');
  const camera = get<HTMLSelectElement>('camera');
  const mode = get<HTMLSelectElement>('compare-mode');
  const row = input('row'), seat = input('seat'), wipe = input('wipe');
  const crowd = get<HTMLSelectElement>('crowd');
  const haze = input('haze'), fit = input('fit'), standing = input('standing');
  const wall = input('wall'), art = input('art');
  const save = get<HTMLButtonElement>('save-pair');
  const mounts = get<HTMLDetailsElement>('mounts');
  const selector = get<HTMLSelectElement>('mount-select');
  let compared: Show | undefined;
  let changes: ReturnType<typeof mountChanges>;
  let located: ChannelOwners | undefined;
  function inspectMounts(after: Show, owners?: ChannelOwners) {
    if (compared !== after) {
      const previous = selector.value;
      changes = mountChanges(before, after);
      compared = after;
      mounts.hidden = !changes.rows.size;
      get('mount-summary').textContent = changes.summary;
      selector.replaceChildren(...Array.from(changes.rows.values(), row => new Option(row.name, row.id)));
      if (changes.rows.has(previous)) selector.value = previous;
    }
    if (!mounts.open || mounts.hidden) return owners;
    const reference = owners?.before === owners?.after ? owners?.before : undefined;
    selector.disabled = !!owners;
    if (owners) {
      if (reference && changes.rows.has(reference)) {
        if (selector.value !== reference) selector.value = reference;
      } else selector.selectedIndex = -1;
    } else if (selector.selectedIndex < 0) selector.selectedIndex = 0;
    const row = changes.rows.get(selector.value);
    const hint = owners?.channel ? 'Clear the channel selection to inspect other mounts.' :
      owners ? 'Following the highlighted fixture.' : '';
    const update = (key: string, value: string) => {
      const node = get('mount-' + key);
      if (node.textContent !== value) node.textContent = value;
    };
    update('hint', owners && !row ? 'No matching mount change for this selection. ' + hint : hint);
    update('before', row ? 'Studio · ' + mountDescription(row.before) : '');
    update('after', row ? (get('proposed-label').textContent || 'Proposed') + ' · ' + mountDescription(row.after) : '');
    return owners ?? (row && { before: row.id, after: row.id });
  }
  mounts.ontoggle = selector.onchange = () => render();
  let running = false;
  const updateSave = () => { save.disabled = !active || running || !snapshot || !painted; };
  const hasWall = !!projectWall(before) || (before.fixtures.length === 400 && !!demoTrack(before));
  const showHouse = before.venue.backdrop === 'rock';
  const canvases = () => ['stage-before', 'stage-after'].map(k => get<HTMLCanvasElement>(k));
  camera.innerHTML = opts(showHouse ? { ...pairedAngles, ...houseAngles } : pairedAngles, 'front');
  let house: HouseView = seatAt(32);
  let renderer: CadStageRenderer | undefined;
  let active = false;
  let snapshot: Snapshot | undefined;
  let painted: Frame | undefined;
  let generation = 0;

  function layout() {
    const split = mode.value === 'wipe';
    get('wipe-field').hidden = get('divider').hidden = !split;
    pair.classList.toggle('mi-split', split);
    pair.style.setProperty('--split', wipe.value + '%');
    wipe.setAttribute('aria-valuetext', wipe.value + '% Studio, ' + (100 - wipe.valueAsNumber) + '% ' + (proposed.textContent ?? 'Proposed'));
  }
  function changeCamera() {
    const id = camera.value;
    house = { ...house, fit: fit.checked, standing: standing.checked, crowd: crowd.value as HouseView['crowd'] };
    room.hidden = !active || !Object.hasOwn(houseAngles, id);
    get('row-field').hidden = get('seat-field').hidden = id !== 'seat';
    get('standing-field').hidden = get('fit-field').hidden = id === 'bowl';
    row.value = String(house.row);
    seat.value = String(house.seat);
    seat.max = String(endSeat(house.row));
    const place = comparisonPose(id, house).house;
    get('sightline').textContent = !place ? '' : houseLabel(place) + ' · Approx. eye ' +
      housePoint(place).rise.toFixed(1) + ' m relative to stage';
    painted = undefined;
    render();
  }
  function clear() {
    snapshot = painted = undefined;
    updateSave();
    pair.classList.add('mi-wait');
    get('locator').textContent = '';
    mounts.hidden = true;
    compared = undefined;
    for (const canvas of canvases()) delete canvas.dataset.seconds;
  }
  function release() {
    generation++;
    if (renderer) {
      renderer.destroy();
      renderer = undefined;
    }
    // Retired WebGL contexts cannot be acquired a second time.
    for (const c of canvases()) c.replaceWith(c.cloneNode(false));
    painted = undefined;
  }
  function switchTo(useStage: boolean) {
    active = useStage;
    updateSave();
    plot.setAttribute('aria-pressed', String(!active));
    stage.setAttribute('aria-pressed', String(active));
    plots.hidden = active;
    get('plot-note').hidden = active;
    settings.hidden = pair.hidden = !active;
    room.hidden = true;
    status.textContent = '';
    if (active) {
      layout();
      changeCamera();
    } else {
      redrawPlot();
    }
  }
  function fallback(reason: string) {
    release();
    switchTo(false);
    status.textContent = reason + ' · Showing both plots. Choose 3D stage to retry.';
  }
  function render() {
    if (!active || !snapshot) return;
    const { after, a, b, at, isolated } = snapshot;
    const owners = located = inspectMounts(after, snapshot.owners);
    const pose = comparisonPose(camera.value, house);
    const [left, right] = canvases();
    try {
      if (!renderer) {
        const version = ++generation;
        renderer = new CadStageRenderer(left, right, reason => {
          if (version === generation) fallback(reason);
        });
      }
      if (painted !== a) {
        const showWall = hasWall || !!projectWall(after);
        get('wall-field').hidden = !showWall || isolated;
        const useWall = showWall && !isolated && wall.checked;
        const allowArt = useWall && !!(projectWall(before) || projectWall(after));
        get('art-field').hidden = !allowArt;
        const source = renderer.draw(before, after, a, b, pose, at, haze.checked, !isolated,
          allowArt && art.checked ? 'art' : useWall, snapshot.wallMusic);
        const description = source === 'demo wall' ? 'Demo wall · preview only' :
          source === 'demo + fixtures' ? 'Demo wall and fixture pixels · preview only' :
          source === 'demo + matrix' ? 'Demo wall and programmed matrix · preview only' :
          source === 'project wall' ? 'Saved wall · preview only' :
          source === 'project + demo' ? 'Saved and demo walls · preview only' :
          source === 'project + fixtures' ? 'Saved wall and fixture pixels · preview only' :
          source === 'project + matrix' ? 'Saved wall and programmed matrix · preview only' :
          source === 'matrix program' ? 'Programmed matrix' :
          useWall ? 'Fixture pixels · no shared wall at this time' : 'Fixture pixels';
        const badge = get('wall-source');
        const music = !source.startsWith('project') ? '' :
          before.beatSha256 === recordingHash && before.duration === recordingLength ? ' · Nightfall stems' :
          snapshot.wallMusic?.active ? ' · Recorded spectrum' : ' · Wall spectrum unavailable';
        if (badge.textContent !== description + music) badge.textContent = description + music;
        painted = a;
        updateSave();
        left.dataset.seconds = right.dataset.seconds = String(at);
        pair.classList.remove('mi-wait');
      }
      const label = get('proposed-label').textContent || 'Proposed';
      if (proposed.textContent !== label) {
        proposed.textContent = label;
        get('wipe-label').textContent = label;
        layout();
      }
      const locate = (canvas: HTMLCanvasElement, show: Show, id?: string) => {
        const marker = canvas.nextElementSibling as HTMLElement;
        const f = id && show.fixtures.find(x => x.id === id);
        const point = f && locateMount(show.venue, pose, f);
        marker.hidden = !point;
        if (point) {
          marker.style.left = 100 * point.x + '%';
          marker.style.top = 100 * point.y + '%';
        }
        return f ? f.name + (point ? '' : ' (outside view)') : 'Unassigned';
      };
      const name = locate(left, before, owners?.before);
      const target = locate(right, after, owners?.after);
      const description = owners ? 'Mount position · ' + name + ' → ' + target : '';
      const locator = get('locator');
      if (locator.textContent !== description) locator.textContent = description;
    } catch (e) {
      fallback(e instanceof Error ? e.message : '3D preview unavailable');
    }
  }
  for (const el of [camera, crowd, haze, fit, standing, wall, art]) el.onchange = changeCamera;
  for (const key of ['row', 'seat'] as const) input(key).onchange = () => {
    const field = input(key);
    house = changeSeat(house, key, field.valueAsNumber);
    changeCamera();
  };
  save.onclick = () => {
    if (!active || running || !snapshot) return;
    // WebGL buffers expire after presentation. Redraw the same borrowed pair
    // synchronously, without requesting a new sample or resetting the fade.
    painted = undefined;
    render();
    if (!active || !painted) return;
    const [left, right] = canvases();
    const at = snapshot.at;
    const cue = get<HTMLSelectElement>('cue').selectedOptions[0].textContent ?? '';
    try {
      const sheet = stageCard(left, right, {
        ...snapshot, before, pose: comparisonPose(camera.value, house),
        angle: camera.selectedOptions[0].textContent ?? '', haze: haze.checked,
        cue, source: get('wall-source').textContent ?? '', proposal: proposed.textContent ?? 'Proposed',
        delta: get('delta').textContent ?? '',
        owners: located, mountSummary: changes.summary,
        mount: located?.before && located.before === located.after ? changes.rows.get(located.before) : undefined,
      });
      const name = 'Stage comparison · ' + cue.slice(0, 60) + ' · ' + Math.round(at * 1000) + 'ms.png';
      sheet.toBlob(blob => {
        if (blob) download(name, blob, 'image/png');
        else status.textContent = 'Unable to save the stage image.';
      }, 'image/png');
    } catch {
      status.textContent = 'Unable to save the stage image.';
    }
  };
  const images = pair.querySelector<HTMLElement>('.mi-stage-images')!;
  const splitAt = (event: PointerEvent) => {
    if (mode.value !== 'wipe' || !event.isPrimary) return;
    const bounds = images.getBoundingClientRect();
    wipe.value = String(Math.round((event.clientX - bounds.left) * 100 / bounds.width));
    layout();
  };
  images.onpointerdown = event => {
    if (mode.value !== 'wipe' || event.button !== 0 || !event.isPrimary) return;
    images.setPointerCapture(event.pointerId);
    splitAt(event);
  };
  images.onpointermove = event => {
    if (images.hasPointerCapture(event.pointerId)) splitAt(event);
  };
  mode.onchange = wipe.oninput = layout;
  plot.onclick = () => switchTo(false);
  stage.onclick = () => { if (!active) switchTo(true); };
  clear();
  return {
    compareArt() {
      wall.checked = art.checked = true;
      switchTo(true);
    },
    draw(frame: Snapshot) {
      snapshot = frame;
      render();
      return active;
    },
    clear,
    busy(value: boolean) {
      running = value;
      updateSave();
    },
    close() {
      clear();
      if (renderer) release();
    },
  };
}
