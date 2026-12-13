import { isStudy, studies } from '../studio/rockPlots';
import { aerialPose, housePaths, isHousePath } from '../studio/aerial';
import type { World } from './world';
import {
  ledPoints,
  localToWorld,
  addLightPath,
  addNode,
  autoLight,
  autoPatch,
  createScene,
  detachNode,
  duplicateNode,
  exportScene,
  fromFixtures,
  hostEdges,
  importScene,
  kinds,
  packages,
  pathLength,
  profiles,
  removeNode,
  snapLight,
  templates,
  toFixtures,
  updateNode,
  validateScene,
  type Node3D,
  type Profile,
  type Scene,
  type Kind,
  type Vec,
} from './model';
import type { ProjectedFixture as StageFixture, RGB } from '../types';
import type { RenderedStageFixture } from '../engine/stageDesigner';
import { hexToRgb } from '../engine/math';
import { decorate } from './shell';
import './designer.css';

const query = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
const demoId = query.get('show');
export const study = isStudy(demoId) ? demoId : null;
const rehearsal = !!study && query.get('rehearsal') === '1';
const workspace = 'open-ambilight.classic.design.1';
const storage = workspace + (study ? '.' + study : '') + (rehearsal ? '.rehearsal' : '');
const storageArea = () => (rehearsal ? sessionStorage : localStorage);
export const escapeText = (v: unknown) =>
  String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
const options = (data: Record<string, string>, selected?: string) =>
  Object.entries(data)
    .map(
      ([id, name]) =>
        `<option value="${escapeText(id)}" ${id === selected ? 'selected' : ''}>${escapeText(name)}</option>`,
    )
    .join('');
const profileList = Object.fromEntries(
  Object.entries(profiles).map(([id, p]) => [id, id === 'permanent' ? 'Govee-style eaves' : p.name]),
);
const action = (cmd: string, icon: string, label: string, compact = false) =>
  `<button data-do="${cmd}" title="${label}" aria-label="${label}"><i data-icon="${icon}"></i>${compact ? '' : label}</button>`;
function studyMenu() {
  const links = Object.entries(studies)
    .map(([id, name]) => {
      const label = escapeText(name.split(' · ').at(-1));
      const url = '?show=' + encodeURIComponent(id);
      let saved = false;
      try {
        saved = !!localStorage.getItem(workspace + '.' + id);
      } catch {
        /* A fresh rehearsal still works without storage. */
      }
      return `<div><a target="_blank" rel="noopener" href="${url}&amp;rehearsal=1#designer"
      aria-label="Play ${label} with seven cues in a new tab"><span>${label}</span><span>7 cues ↗</span></a>
      ${
        saved
          ? `<a target="_blank" rel="noopener" class="d-resume" href="${url}#designer"
       aria-label="Open saved ${label} layout with the original seven cues in a new tab">Reopen saved layout ↗</a>`
          : ''
      }</div>`;
    })
    .join('');
  return `<details class="d-studies" id="d-studies">
    <summary><i data-icon="music"></i>Play studies</summary>
    <nav aria-label="Red Rocks studies"><strong>Red Rocks studies</strong>
      <p>Start a silent rehearsal in a new tab. Your work stays here.</p>
      ${links}
      <p>Export layout and cue edits before closing a rehearsal tab.</p>
    </nav>
  </details>`;
}
const field = (id: string, name: string, value: number, min = -5000, max = 5000, step = 'any') =>
  `<label>${name}<input type="number" step="${step}" min="${min}" max="${max}" data-edit="${id}" value="${+value.toFixed(3)}"></label>`;
const choose = (id: string, name: string, list: Record<string, string>, value: string) =>
  `<label>${name}<select data-edit="${id}">${options(list, value)}</select></label>`;
type Tool = 'select' | 'draw' | 'orbit';
type Source = 'scene' | 'holiday' | 'music' | 'color';
type Hooks = {
  source: (source: Source) => void;
  look: (id: string) => void;
  choices: () => Record<string, string>;
  lookId: () => string;
  original: () => StageFixture[];
};
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const val = (id: string) => $<HTMLSelectElement>(id).value;
const outputs = {
  primary: 'Primary strip',
  wled: 'WLED',
  ddp: 'DDP',
  artnet: 'Art-Net',
  sacn: 'sACN',
  govee: 'Govee',
  lifx: 'LIFX',
  ha: 'Home Assistant',
};
const groups = {
  center: 'Center',
  wings: 'Wings',
  truss: 'Truss',
  floor: 'Floor',
  ambient: 'Ambient',
  rim: 'Rim',
};
type Snapshot = { scene: Scene; selected: string | null };
type Aim = { pan: number; tilt: number; zoom?: number };
export class Designer {
  private host = $('designer');
  private model: Scene;
  private world?: World;
  private pending = false;
  private selected: string | null = null;
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private before?: Snapshot;
  private tool: Tool = 'select';
  private points: Vec[] = [];
  private byId = new Map<string, Node3D>();
  fixtures: StageFixture[] = [];
  private air = 'auto';
  private source: Source = 'holiday';
  private hint = '';

  private active = false;
  private noticeTimer = 0;
  get name() {
    return this.model.name;
  }
  get sourceMode() {
    return this.source;
  }
  constructor(private hooks: Hooks) {
    let message = '';
    try {
      const data = storageArea().getItem(storage);
      this.model = data ? importScene(data) : createScene(study ?? 'house');
      if (study && data)
        message =
          'Reopened the saved layout with the original seven cues. Use Import in Music Director for saved cue edits.';
      else if (rehearsal)
        message = 'Seven-cue rehearsal · Export your layout and save your show before closing this tab.';
    } catch {
      this.model = createScene(study ?? 'house');
      message = 'Could not load the saved scene. Save a new copy as JSON before closing.';
    }
    this.host.innerHTML = `
      <div class="d-head">
        <div class="d-tools">
          <input id="project-name" aria-label="Project name" maxlength="100">
          <select id="template" aria-label="New layout"><option value="">New layout…</option>${options(templates)}</select>
          ${studyMenu()}
          ${action('open', 'open', 'Import')}${action('save', 'download', 'Export')}
          <input id="design-file" type="file" accept=".json,.geojson,application/json" hidden>
        </div>
        <div class="d-tools">
          <select id="source" aria-label="Lighting source">${options({ holiday: 'Holiday looks', scene: 'Scene library', music: 'Music director', color: 'Fixture colors' })}</select>
          <select id="look" aria-label="Active look"></select>
          ${action('edit-look', 'sliders', 'Edit look')}
        </div>
      </div>
      <div class="d-grid">
        <aside class="d-left">
          <h3>Build</h3>
          <div class="d-inline"><select id="shape" aria-label="Structure">${options(Object.fromEntries(Object.entries(kinds).filter(([k]) => k !== 'light')))}</select>${action('shape', 'plus', 'Add structure', true)}</div>
          <div class="d-inline"><select id="lamp" aria-label="Light model">${options(profileList, 'permanent')}</select>${action('lamp', 'plus', 'Add light', true)}</div>
          <div id="flight"><h3>Moving lights</h3>
          <select aria-label="Stage movement" id="aerial">${options({ auto: 'Follow show', hold: 'Hold focus', ...housePaths })}</select></div>
          <h3>Light package</h3>
          <select id="package" aria-label="Light package">${options(packages, 'festive')}</select>
          <select id="scope" aria-label="Apply package to"><option value="all">Whole site</option><option value="item">Selected structure</option></select>
          <button class="d-apply" data-do="apply" title="Replace generated fixtures in this area and preserve manual lights"><i data-icon="light"></i>Apply package</button>
          <h3>Objects <span id="objects-total"></span></h3>
          <input type="search" id="object-search" placeholder="Find an object" aria-label="Filter objects">
          <div id="objects"></div>
        </aside>
        <div class="d-main">
          <div class="d-bar">
            <div class="d-tools">${action('select', 'select', 'Select')}${action('orbit', 'orbit', 'Orbit')}${action('draw', 'draw', 'Draw lights')}
              <label><input type="checkbox" id="magnet" checked> Snap</label></div>
            <div class="d-tools">${action('undo', 'undo', 'Undo', true)}${action('redo', 'redo', 'Redo', true)}
              <select id="render-quality" aria-label="3D quality" title="3D resolution"><option value="auto">Auto quality</option><option value="detail">Detail</option><option value="fast">Fast</option></select><select id="view" aria-label="Camera"><option value="">Camera</option>${options({ home: 'Perspective', audience: 'Audience', front: 'Front', top: 'Top', side: 'Side', fit: 'Fit all' })}</select>
              ${action('expand', 'expand', 'Expand canvas', true)}</div>
          </div>
          <div id="site"><div id="site-msg" role="status" hidden></div>
            <div id="draw-controls" hidden><span id="point-count"></span>${action('back', 'undo', 'Back')}${action('finish', 'check', 'Finish run')}<button data-do="cancel">Cancel</button></div>
          </div>
          <div id="d-position" hidden><button id="d-pause">Play</button><span id="d-clock"></span><input type="range" aria-label="Seek 3D show" id="d-seek" min="0" max="1" step="any" value="0"><span id="d-cue"></span></div>
          <div id="hint"></div>
        </div>
        <aside class="d-right">
          <div class="d-bar"><h3>Properties</h3><div class="d-tools" id="item-actions">${action('copy', 'copy', 'Duplicate', true)}${action('remove', 'remove', 'Delete with attachments', true)}</div></div>
          <div id="properties"></div>
        </aside>
      </div>
      <div class="d-info"><span id="totals"></span><span id="stored">Local project</span>
        <details><summary>Controls &amp; imports</summary>
        <p>Drag a structure or a light to move it. Use the colored handles for dimensions, Shift-drag for elevation and the wheel to zoom. Drag empty space to orbit. Right-drag to pan. Choose a structure, then add a light to fit it to an edge. Draw lights places a custom run one point at a time. Press Enter to finish or Escape to cancel.</p>
        <p>Choose a new layout to replace the canvas. Undo restores the previous layout. Packages replace generated lights in the chosen area and preserve manual runs. Import a local scene JSON, a GeoJSON building footprint, or fixtures from a Classic backup or Studio show. Export saves geometry, lights and patch data. Audio and cue sheets are separate.</p>
        <p>Fixture models and power values are planning estimates. The primary strip receives the combined show when connected. Other output targets are patch notes for export. Choose Outputs to configure hardware.</p></details>
      </div>`;
    decorate(this.host);
    const menu = $<HTMLDetailsElement>('d-studies');
    menu.addEventListener('focusout', (event) => {
      if (event.relatedTarget instanceof Node && !menu.contains(event.relatedTarget)) menu.open = false;
    });
    menu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && menu.open) {
        event.preventDefault();
        event.stopPropagation();
        menu.open = false;
        menu.querySelector('summary')?.focus();
      }
    });
    menu.addEventListener('click', (e) => {
      if ((e.target as Element).closest('a')) menu.open = false;
    });
    this.host.addEventListener('pointerdown', (e) => {
      if (!menu.contains(e.target as Node)) menu.open = false;
    });
    this.host.addEventListener('click', (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button');
      if (button?.dataset.do) this.command(button.dataset.do, button);
      if (button?.dataset.pick) this.select(button.dataset.pick);
    });
    this.host.addEventListener('change', (e) => this.change(e.target as HTMLInputElement));
    $('object-search').oninput = () => this.list();
    $('convert-plan').onclick = () => {
      this.replace(fromFixtures(hooks.original(), 'Classic plan'));
      $<HTMLDetailsElement>('plan-tools').open = false;
      this.host.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('keydown', (e) => {
      if (
        !this.active ||
        document.querySelector('dialog[open]') ||
        /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement)?.tagName)
      )
        return;
      const mod = e.ctrlKey || e.metaKey;
      const cmd =
        mod && e.code === 'KeyZ'
          ? e.shiftKey
            ? 'redo'
            : 'undo'
          : mod && e.code === 'KeyY'
            ? 'redo'
            : mod && e.code === 'KeyD'
              ? 'copy'
              : e.key === 'Delete'
                ? 'remove'
                : e.key === 'Escape'
                  ? this.tool === 'draw'
                    ? 'cancel'
                    : this.host.classList.contains('wide')
                      ? 'expand'
                      : 'deselect'
                  : e.key === 'Enter' && this.tool === 'draw'
                    ? 'finish'
                    : '';
      if (cmd) {
        e.preventDefault();
        this.command(cmd);
      }
    });
    this.defaultTools(this.model);
    this.refresh();
    if (rehearsal) $('stored').textContent = 'Rehearsal tab · export to keep';
    if (message) this.notice(message);
  }
  async show(on: boolean) {
    this.active = on;
    if (!on) {
      if (this.host.classList.contains('wide')) this.command('expand');
      return;
    }
    if (this.world || this.pending) return;
    this.pending = true;
    try {
      const { World } = await import('./world');
      this.world = new World($('site'), {
        select: (id) => this.select(id),
        start: () => {
          this.before = this.snapshot();
        },
        change: () => {
          const n = this.item();
          if (n)
            $('hint').textContent =
              `${n.name}  ·  ${[n.width, n.height, n.depth].map((v) => v.toFixed(2)).join(' × ')} m  ·  X ${n.x.toFixed(2)}  Y ${n.y.toFixed(2)}  Z ${n.z.toFixed(2)}`;
        },
        commit: () => {
          if (this.before) {
            this.transaction(() => {}, this.before);
            this.before = undefined;
          }
        },
        point: (p) => {
          this.points.push(p);
          this.drawing();
        },
        message: (m) => this.notice(m),
      });
      this.world.set(this.model, this.selected);
      if (study && this.model.mode === 'stage') this.world.camera('audience');
      this.world.setQuality(val('render-quality'));
      this.world.tool(this.tool);
      this.world.snap = $<HTMLInputElement>('magnet').checked;
    } catch (err) {
      this.notice('3D preview unavailable. ' + String(err));
    } finally {
      this.pending = false;
    }
  }
  dispose() {
    this.world?.dispose();
  }
  private notice(text: string) {
    const box = $('site-msg');
    box.textContent = text;
    box.hidden = false;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => (box.hidden = true), 6200);
  }
  private snapshot(): Snapshot {
    return { scene: structuredClone(this.model), selected: this.selected };
  }
  private restore(s: Snapshot) {
    this.model = s.scene;
    this.selected = s.selected;
    this.refresh();
  }
  private transaction(fn: () => void, prior = this.snapshot()) {
    try {
      fn();
      validateScene(this.model);
      this.refresh();
      this.past.push(prior);
      if (this.past.length > 40) this.past.shift();
      this.future = [];
      this.save();
    } catch (e) {
      this.restore(prior);
      this.notice(e instanceof Error ? e.message : String(e));
    }
  }
  private save() {
    try {
      storageArea().setItem(storage, exportScene(this.model));
      $('stored').textContent = rehearsal ? 'Saved in this tab · export to keep' : 'Saved locally';
    } catch {
      $('stored').textContent = 'Storage full · export JSON';
    }
    for (const cmd of ['undo', 'redo'])
      this.host.querySelector<HTMLButtonElement>('[data-do="' + cmd + '"]')!.disabled = !(
        cmd === 'undo' ? this.past : this.future
      ).length;
  }
  private item() {
    return this.model.nodes.find((n) => n.id === this.selected);
  }
  private select(id: string | null) {
    this.selected = id;
    this.world?.set(this.model, id);
    this.list();
    this.inspect();
  }
  private defaultTools(scene: Scene) {
    const stage = scene.mode === 'stage';
    $<HTMLSelectElement>('package').value = stage ? 'stage' : 'festive';
    $<HTMLSelectElement>('shape').value = stage ? 'truss' : 'house';
    $<HTMLSelectElement>('lamp').value = stage ? 'head' : 'permanent';
  }
  private replace(scene: Scene) {
    this.switchTool('select');
    this.transaction(() => {
      this.model = scene;
      this.selected = null;
    });
    this.air = 'auto';
    $<HTMLSelectElement>('aerial').value = this.air;
    this.world?.camera('home');
    this.defaultTools(scene);
    if (this.source !== 'music') this.hooks.source(scene.mode === 'stage' ? 'scene' : 'holiday');
  }
  setSource(value: Source) {
    this.source = value;
    $<HTMLSelectElement>('source').value = value;
    const look = $<HTMLSelectElement>('look');
    look.hidden = value === 'color' || value === 'music';
    look.innerHTML = look.hidden ? '' : options(this.hooks.choices(), this.hooks.lookId());
    const edit = this.host.querySelector<HTMLButtonElement>('[data-do="edit-look"]')!;
    edit.hidden = value === 'color';
    edit.textContent = value === 'music' ? 'Edit cues' : value === 'scene' ? 'Browse scenes' : 'Edit look';
  }
  private refresh() {
    this.byId = new Map(this.model.nodes.map((n) => [n.id, n]));
    this.fixtures = toFixtures(this.model);
    $('flight').hidden = this.model.mode !== 'stage';
    // Use the actual ordered lamp path for spatial sweeps, including custom
    // roofs, curves, wraps and serpentine matrices. Keep it out of project JSON.
    for (const fixture of this.fixtures) {
      const n = this.byId.get(fixture.id)!;
      fixture.projection = ledPoints(n).map((p) => ({
        x: Math.min(1, Math.max(0, 0.5 + p.x / this.model.width)),
        y: Math.min(1, Math.max(0, 1 - p.y / this.model.height)),
      }));
      fixture.mount = {
        ...(n.light!.profile === 'batten' || n.light!.profile === 'hybrid'
          ? { optic: n.light!.profile }
          : {}),
        pan: n.light!.pan,
        tilt: n.light!.tilt,
        zoom: n.light!.zoom,
        depth: Math.min(1, Math.max(0, 0.5 - n.z / this.model.depth)),
      };
    }
    $<HTMLInputElement>('project-name').value = this.model.name;
    const total = this.fixtures.reduce((sum, f) => sum + f.ledCount, 0);
    const load = this.model.nodes.reduce(
      (sum, n) =>
        sum +
        (n.light && n.enabled ? profiles[n.light.profile].watts * n.light.ledCount * n.light.intensity : 0),
      0,
    );
    $('totals').textContent =
      `${this.fixtures.length} fixtures   ·   ${total.toLocaleString()} pixels   ·   ~${Math.round(load).toLocaleString()} W estimate`;
    $('objects-total').textContent = String(this.model.nodes.length);
    this.select(this.selected);
    this.updateHints();
    if (!this.past.length) this.host.querySelector<HTMLButtonElement>('[data-do="undo"]')!.disabled = true;
    if (!this.future.length) this.host.querySelector<HTMLButtonElement>('[data-do="redo"]')!.disabled = true;
  }
  private list() {
    const q = val('object-search').toLowerCase(),
      list = $('objects');
    const scroll = list.scrollTop;
    list.innerHTML = this.model.nodes
      .filter((n) => [n.name, kinds[n.kind], n.light?.profile].join(' ').toLowerCase().includes(q))
      .map(
        (n) =>
          `<div><button data-pick="${escapeText(n.id)}" aria-pressed="${n.id === this.selected}" title="${escapeText(n.name)}"><i data-icon="${n.light ? 'light' : 'box'}"></i><span>${escapeText(n.name)}</span></button><button data-do="eye" data-id="${escapeText(n.id)}" title="${n.enabled ? 'Hide' : 'Show'}"><i data-icon="${n.enabled ? 'visible' : 'hidden'}"></i></button></div>`,
      )
      .join('');
    decorate(list);
    list.scrollTop = scroll;
    const current = list.querySelector<HTMLElement>('[aria-pressed=true]');
    if (current && (current.offsetTop < scroll || current.offsetTop + 32 > scroll + list.clientHeight))
      list.scrollTop = current.offsetTop - list.clientHeight * 0.5;
  }
  private inspect() {
    const n = this.item(),
      el = $('properties');
    $('item-actions').hidden = !n;
    if (!n) {
      el.innerHTML = `<h4>Site</h4><p>Choose a building, truss or light in the view or object list. Drag to move it. Use the handles to resize.</p>
        ${choose('site.mode', 'Environment', { home: 'Residential', stage: 'Stage' }, this.model.mode)}
        <div class="d-fields">${(['width', 'height', 'depth'] as const).map((k, i) => field('site.' + k, ['Width', 'Height', 'Depth'][i], this.model[k], 0.1)).join('')}</div>
        <p>All dimensions in metres. Start with a layout or import a local JSON or GeoJSON file.</p>
        <h4>Patch</h4>${action('patch', 'layers', 'Assign addresses')}
        <p>Plan RGB addresses from universe 0, slot 1. Review assignments before use. Classic streams only the primary strip.</p>`;
      decorate(el);
      return;
    }
    const l = n.light,
      p = l && profiles[l.profile];
    const mountable = this.model.nodes.filter(
      (node) => Object.keys(hostEdges(node)).length && node.id !== n.id,
    );
    const host = mountable.find((node) => node.id === n.parentId) ?? mountable[0];
    const edits = el.querySelector<HTMLDetailsElement>('details')?.open;
    el.innerHTML = `<div class="d-inline"><input aria-label="Object name" maxlength="128" data-edit="name" value="${escapeText(n.name)}" ${n.locked ? 'disabled' : ''}>
      ${action('lock', n.locked ? 'lock' : 'unlock', n.locked ? 'Unlock' : 'Lock', true)}</div>
      <fieldset ${n.locked ? 'disabled' : ''}>
        ${l ? choose('light.profile', 'Light model', profileList, l.profile) : ''}
        <div class="d-fields"><label>${l ? 'Base color' : 'Material'}<input type="color" data-edit="color" value="${n.color}"></label>
        ${l ? field('intensity', 'Level %', l.intensity * 100, 0, 100) : ''}${field('yaw', 'Yaw °', n.yaw, -360, 360)}</div>
        ${l ? '<p>Use Fixture colors or an individual playback override to see the base color.</p>' : ''}
        <h4>Position · m</h4><div class="d-fields">${(['x', 'y', 'z'] as const).map((k) => field(k, k === 'y' ? 'Y ↑' : k.toUpperCase(), n[k])).join('')}</div>
        <h4>Size · m</h4><div class="d-fields">${(['width', 'height', 'depth'] as const).map((k, i) => field(k, ['Width', 'Height', 'Depth'][i], n[k], 0.00001)).join('')}
        ${n.kind === 'house' ? field('roof', 'Peak', n.roof, 0) : ''}</div>
        ${
          l && p
            ? `<h4>Fixture</h4>
        <div class="d-fields two">${field('light.ledCount', 'Pixels', l.ledCount, 1, 250000, '1')}${choose('light.group', 'Group', groups, l.group)}</div>
        ${choose('light.playback', 'Playback', { follow: 'Follow the show', steady: 'Base color · steady', breathe: 'Base color · breathe', chase: 'Base color · chase' }, l.playback ?? 'follow')}
        ${p.beam && p.kind !== 'strip' ? `<label class="rev"><input type="checkbox" data-edit="light.breakup" ${l.breakup ? 'checked' : ''}>Breakup pattern</label>` : ''}
        ${p.beam && p.kind === 'strip' ? field('light.roll', 'Roll °', l.roll, -360, 360) : ''}
        ${p.beam && p.kind !== 'strip' ? '' : `<label class="rev"><input type="checkbox" data-edit="light.reverse" ${l.reverse ? 'checked' : ''}>Reverse wiring</label>`}
        ${
          p.beam
            ? `<div class="d-fields">${field('light.pan', 'Pan °', l.pan, -360, 360)}${field('light.tilt', 'Tilt °', l.tilt, -180, 180)}${field('light.zoom', 'Beam °', l.zoom, 1, 120)}</div>`
            : `<div class="d-fields two">${field('light.roll', 'Roll °', l.roll, -360, 360)}
          ${n.points.length ? `<span>Run<br>${pathLength(n.points).toFixed(2)} m</span>` : ''}</div>`
        }
        ${
          host
            ? `<h4>Mount</h4>
          <select id="mount" aria-label="Mount on">${options(Object.fromEntries(mountable.map((node) => [node.id, node.name])), host.id)}</select>
          <div class="d-inline"><select id="edge" aria-label="Edge">${options(hostEdges(host), n.edge)}</select><button data-do="attach">Fit</button></div>`
            : ''
        }
        ${n.parentId ? '<button data-do="detach">Detach</button>' : ''}
        <details ${edits ? 'open' : ''}><summary>Output patch</summary>
          ${choose('light.outputTarget', 'Target', outputs, l.outputTarget)}
          <div class="d-fields two">${field('light.dmxUniverse', 'Universe', l.dmxUniverse, 0, 32767, '1')}${field('light.dmxChannel', 'Channel', l.dmxChannel, 1, 512, '1')}</div>
          <p>Only Primary strip is streamed here. Other targets are saved in the project.</p>
        </details>`
            : Object.keys(hostEdges(n)).length
              ? '<button data-do="lamp">Fit selected light</button>'
              : ''
        }
        ${
          n.points.length && n.kind !== 'block'
            ? `<h4>Path · ${n.points.length} points</h4>
          <p>Drag a point on the canvas to reshape the route.</p>
          <div class="d-inline"><select id="point-index" aria-label="Path point">${n.points.map((_, i) => `<option value="${i}">Point ${i + 1}</option>`).join('')}</select>
          ${action('insert', 'plus', 'Insert point', true)}${action('cut', 'remove', 'Remove point', true)}</div>`
            : ''
        }
      </fieldset>`;
    decorate(el);
  }
  private change(input: HTMLInputElement) {
    const value = input.value;
    const key = input.dataset.edit;
    if (input.id === 'aerial') this.air = value;
    if (input.id === 'render-quality') this.world?.setQuality(value);
    if (input.id === 'view' && value) {
      this.world?.camera(value as 'home');
      input.value = '';
    }
    if (input.id === 'template' && value) {
      this.replace(createScene(value));
      input.value = '';
    }
    if (input.id === 'magnet' && this.world) this.world.snap = input.checked;
    if (input.id === 'design-file' && input.files?.length) {
      const file = input.files[0];
      input.value = '';
      if (file.size > 32 * 1024 * 1024) return this.notice('Choose a JSON file under 32 MB.');
      void file
        .text()
        .then((text) => this.replace(importScene(text)))
        .catch((e) => this.notice(e.message));
    }
    if (input.id === 'project-name')
      this.transaction(() => {
        this.model.name = value.trim() || 'My design';
      });
    if (input.id === 'source') this.hooks.source(value as Source);
    if (input.id === 'look') this.hooks.look(value);
    if (input.id === 'mount') $('edge').innerHTML = options(hostEdges(this.byId.get(value)!));
    if (!key) return;
    if (input.type === 'number' && (!input.validity.valid || value === '')) {
      this.notice('Enter a valid number for this property.');
      this.inspect();
      return;
    }
    const v = input.type === 'number' ? +value : input.type === 'checkbox' ? input.checked : value;
    this.transaction(() => {
      if (key.startsWith('site.')) {
        Object.assign(this.model, { [key.slice(5)]: v });
        return;
      }
      const n = this.item();
      if (!n) return;
      if (key === 'intensity') return updateNode(this.model, n.id, { light: { intensity: +v / 100 } });
      if (key === 'light.profile') {
        const profile = value as Profile,
          p = profiles[profile];
        const old = profiles[n.light!.profile];
        updateNode(this.model, n.id, {
          name: n.name === old.name ? p.name : n.name,
          light: {
            profile,
            zoom: p.zoom || 12,
            ledCount:
              profile === 'batten'
                ? 20
                : profile === 'hybrid'
                  ? 12
                  : p.beam
                    ? 1
                    : old.beam
                      ? 48
                      : n.light!.ledCount,
          },
        });
      } else
        updateNode(
          this.model,
          n.id,
          key.startsWith('light.') ? { light: { [key.slice(6)]: v } } : { [key]: v },
        );
    });
  }
  private command(cmd: string, b?: HTMLButtonElement) {
    const n = this.item();
    const profile = val('lamp') as Profile;
    switch (cmd) {
      case 'undo':
      case 'redo': {
        const back = cmd === 'undo';
        const target = (back ? this.past : this.future).pop();
        if (!target) return;
        (back ? this.future : this.past).push(this.snapshot());
        this.switchTool('select');
        this.restore(target);
        this.save();
        return;
      }
      case 'open':
        $('design-file').click();
        return;
      case 'save': {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([exportScene(this.model)], { type: 'application/json' }));
        link.download = this.name.replace(/[^a-zA-Z0-9_-]+/g, '-') + '.scene.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        return;
      }
      case 'deselect':
        this.select(null);
        return;
      case 'edit-look': {
        if (this.source === 'holiday') {
          $<HTMLDetailsElement>('holiday-tools').open = true;
          $('holiday-tools').scrollIntoView({ block: 'start' });
        } else
          document
            .querySelector<HTMLButtonElement>(
              this.source === 'scene' ? '[data-mode="scene"].mode-tab' : '[data-mode="audio"].mode-tab',
            )
            ?.click();
        return;
      }
      case 'expand': {
        const wide = this.host.classList.toggle('wide');
        const toggle = this.host.querySelector<HTMLButtonElement>('[data-do=expand]')!;
        toggle.innerHTML = wide ? '<i data-icon="shrink"></i>Exit' : '<i data-icon="expand"></i>';
        toggle.title = wide ? 'Exit expanded view' : 'Expand canvas';
        decorate(toggle);
        return;
      }
      case 'select':
      case 'orbit':
      case 'draw':
        this.switchTool(cmd);
        return;
      case 'cancel':
        this.switchTool('select');
        return;
      case 'back':
        this.points.pop();
        this.drawing();
        return;
      case 'finish':
        if (this.points.length < 2) return this.notice('Place two or more points on the building or ground.');
        this.transaction(() => {
          const p = profiles[profile];
          const chosen = p.beam || p.kind === 'matrix' ? 'strip' : profile;
          this.selected = addLightPath(this.model, this.points, chosen).id;
          this.switchTool('select');
        });
        return;
    }
    this.transaction(() => {
      if (cmd === 'apply') {
        const single = val('scope') === 'item';
        if (single && (!n || n.light)) throw Error('Select a structure first.');
        autoLight(this.model, val('package'), single ? n?.id : undefined);
        if (n?.light) this.selected = null;
      }
      if (cmd === 'shape') {
        const kind = val('shape') as Kind;
        const shape = addNode(this.model, kind);
        const building = (q?: Node3D) => q?.kind === 'house' || q?.kind === 'block';
        const host = building(n)
          ? n
          : building(this.byId.get(n?.parentId || ''))
            ? this.byId.get(n!.parentId!)
            : this.model.nodes.find((q) => building(q) && q !== shape);
        if (host && (kind === 'window' || kind === 'door')) {
          const offset = kind === 'door' ? 0 : -host.width * 0.24;
          const y =
            -host.height / 2 + (kind === 'door' ? shape.height * 0.5 : Math.min(1.65, host.height * 0.6));
          const at = localToWorld(host, { x: offset, y, z: (host.depth + shape.depth) / 2 + 0.01 });
          Object.assign(shape, at, { yaw: host.yaw, parentId: host.id });
        } else if (host && kind === 'tree') {
          shape.z = host.z + host.depth / 2 + 2;
          shape.x = host.x - host.width * 0.55;
        } else if (host && kind === 'path') {
          updateNode(this.model, shape.id, { z: host.z + host.depth / 2 + 2 });
        } else if (host && building(shape)) {
          shape.x = host.x + (host.width + shape.width) / 2;
          shape.z = host.z + (host.depth - shape.depth) / 2;
        }
        this.selected = shape.id;
      }
      if (cmd === 'lamp') {
        const node = addNode(this.model, 'light', undefined, profile);
        const reference = this.model.nodes.find((q) => q.kind === 'house' || q.kind === 'block');
        if (reference) node.z = reference.z + reference.depth / 2 + 0.55;
        if (n && Object.keys(hostEdges(n)).length && profiles[profile].kind === 'matrix') {
          Object.assign(
            node,
            localToWorld(n, { x: 0, y: n.kind === 'truss' ? -node.height / 2 : 0, z: n.depth / 2 + 0.1 }),
            { yaw: n.yaw, parentId: n.id },
          );
        } else if (n && Object.keys(hostEdges(n)).length) {
          snapLight(this.model, node.id, n.id);
          if (node.points.length)
            updateNode(this.model, node.id, {
              light: {
                ledCount: Math.max(2, Math.round(pathLength(node.points) / profiles[profile].spacing)),
              },
            });
        }
        this.selected = node.id;
      }
      if (cmd === 'patch') autoPatch(this.model);
      if (cmd === 'eye' && b?.dataset.id) {
        const item = this.byId.get(b.dataset.id)!;
        if (item.locked) throw Error('Unlock this item to change visibility.');
        updateNode(this.model, item.id, { enabled: !item.enabled });
      }
      if (!n) return;
      if (cmd === 'lock') updateNode(this.model, n.id, { locked: !n.locked });
      if (cmd === 'remove') {
        removeNode(this.model, n.id);
        this.selected = null;
      }
      if (cmd === 'copy') this.selected = duplicateNode(this.model, n.id).id;
      if (cmd === 'attach') snapLight(this.model, n.id, val('mount'), val('edge'));
      if (cmd === 'detach') detachNode(this.model, n.id);
      if (cmd === 'insert' || cmd === 'cut') {
        const points = n.points.slice(),
          i = +val('point-index');
        if (cmd === 'cut') {
          if (points.length <= 2) throw Error('A path needs at least two points.');
          points.splice(i, 1);
        } else {
          const j = Math.min(i, points.length - 2),
            a = points[j],
            d = points[j + 1];
          points.splice(j + 1, 0, { x: (a.x + d.x) / 2, y: (a.y + d.y) / 2, z: (a.z + d.z) / 2 });
        }
        updateNode(this.model, n.id, { points });
      }
    });
  }
  private switchTool(tool: Tool) {
    this.tool = tool;
    this.points = [];
    this.world?.tool(tool);
    this.drawing();
    this.updateHints();
  }
  private drawing() {
    this.world?.path(this.points);
    $('draw-controls').hidden = this.tool !== 'draw';
    $('point-count').textContent = this.points.length + ' points';
  }
  private updateHints() {
    for (const tool of ['select', 'draw', 'orbit'])
      this.host
        .querySelector('[data-do="' + tool + '"]')
        ?.setAttribute('aria-pressed', String(tool === this.tool));
    this.hint = {
      draw: 'Click along a surface to trace a light run. Enter finishes. Escape cancels.',
      orbit: 'Drag to orbit · Right-drag to pan · Scroll to zoom',
      select: 'Drag to move · Handles resize · Shift-drag lifts · Scroll to zoom',
    }[this.tool];
    $('hint').textContent = this.hint;
  }
  paint(
    rows: RenderedStageFixture[],
    time: number,
    brightness: number,
    count: number,
    aim?: ReadonlyMap<string, Aim>,
  ) {
    const colors = new Map<string, RGB[]>(),
      poses = new Map<string, Aim>();
    const sources: { pixels: RGB[]; end: number }[] = [];
    let total = 0;
    for (const row of rows) {
      const f = row.fixture,
        node = this.byId.get(f.id),
        l = node?.light;
      if (!node || !l) continue;
      const level = f.enabled ? l.intensity : 0;
      const override = l.playback && l.playback !== 'follow';
      const base = this.source === 'color' || override ? hexToRgb(node.color) : null;
      let pixels: RGB[];
      if (base) {
        const sweep = l.playback === 'chase';
        const size = sweep ? Math.max(1, row.pixels.length) : 1;
        pixels = Array.from({ length: size }, (_, i): RGB => {
          const phase = (time / 3 - i / size) % 1;
          const amount = sweep
            ? 0.06 + 0.94 * Math.exp(-5 * ((phase + 1) % 1))
            : l.playback === 'breathe'
              ? 0.54 + 0.46 * Math.cos(time * 1.45)
              : 1;
          return [base[0] * level * amount, base[1] * level * amount, base[2] * level * amount];
        });
      } else
        pixels =
          level === 1 ? row.pixels : row.pixels.map(([r, g, b]): RGB => [r * level, g * level, b * level]);
      if (l.reverse) pixels = pixels.slice().reverse();
      colors.set(f.id, pixels);
      if (profiles[l.profile].moving && !base) {
        let pose = aim?.get(f.id);
        if (this.model.mode === 'stage') {
          const manual = this.air !== 'auto';
          const path = manual
            ? this.air
            : pose
              ? 'auto'
              : l.profile === 'batten'
                ? 'wavefront'
                : l.group === 'truss'
                  ? 'canopy'
                  : l.group === 'wings'
                    ? 'lattice'
                    : 'auto';
          if (
            path === 'hold' ||
            (!manual && (l.group === 'ambient' || (l.group === 'floor' && l.tilt < -90)))
          ) {
            pose = { pan: l.pan, tilt: l.group === 'floor' ? 180 - l.tilt : l.tilt, zoom: l.zoom };
          } else if (isHousePath(path)) {
            const fraction = Math.min(1, Math.abs(f.x - 0.5) * 3.1);
            pose = aerialPose(
              path,
              { side: f.x < 0.5 ? -1 : 1, fraction, index: Math.floor(fraction * 10) },
              0.5 - node.z / this.model.depth,
              l.group === 'floor',
              l.profile === 'batten',
              time * 0.92,
              0.9,
              0.86,
              0.5,
              l.roll,
            );
          }
        }
        const sweep = row.beamAngleRad - ((l.roll + 90) * Math.PI) / 180;
        poses.set(f.id, {
          pan: pose?.pan ?? l.pan + sweep * 57.3,
          tilt: pose
            ? l.group === 'floor'
              ? 180 - pose.tilt
              : pose.tilt
            : l.tilt + 9 * Math.sin(time * 0.55 + node.x * 0.27),
          zoom: pose?.zoom ?? l.zoom,
        });
      }
      if (l.outputTarget === 'primary' && pixels.length) {
        total += l.ledCount;
        sources.push({ pixels, end: total });
      }
    }
    this.world?.update(colors, time, brightness, poses);
    let j = 0;
    return Array.from({ length: count }, (_, i): RGB => {
      if (!total) return [0, 0, 0];
      const at = ((i + 0.5) * total) / count;
      while (j < sources.length - 1 && at >= sources[j].end) j++;
      const { pixels, end } = sources[j],
        start = j ? sources[j - 1].end : 0;
      return pixels[Math.min(pixels.length - 1, Math.floor(((at - start) * pixels.length) / (end - start)))];
    });
  }
}
