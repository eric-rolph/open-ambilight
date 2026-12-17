import { exportOflMode } from './oflExport';
import { patchProfile } from './patchProfile';
import { driveLabels } from './goboSlots';
import { beamControls } from './beamControl';
import { declarationBudget } from './fixtureFidelity';
import { isFrameRole } from './gdtfFrame';
import { type Fixture, groups, resolveMask, type Show } from './model';
import { btn, dialog, download, esc, field, input, open, select } from './ui';
import {
  type ChannelRole,
  type Personality,
  applyPersonality,
  personalityProfile,
  cellRoles,
  channelRoles,
  importGdtf,
  importOfl,
  validatePersonality,
} from './personalities';
import { autoPatch, buildPatch } from './patch';
import { fixture } from './presets';
import { touringChart, touringModes } from './touring';
import { maxOflZip, readOflArchive } from './oflArchive';
import { chooseOflModes } from './oflPicker';

const names: Record<ChannelRole, string> = {
  off: 'Off · 0',
  dimmer: 'Dimmer',
  dimmerFine: 'Dimmer fine',
  red: 'Red',
  redFine: 'Red fine',
  green: 'Green',
  greenFine: 'Green fine',
  blue: 'Blue',
  blueFine: 'Blue fine',
  white: 'White',
  whiteFine: 'White fine',
  cyan: 'Cyan',
  cyanFine: 'Cyan fine',
  magenta: 'Magenta',
  magentaFine: 'Magenta fine',
  yellow: 'Yellow',
  yellowFine: 'Yellow fine',
  pan: 'Pan',
  panFine: 'Pan fine',
  tilt: 'Tilt',
  tiltFine: 'Tilt fine',
  zoom: 'Zoom',
  zoomFine: 'Zoom fine',
  focus: 'Focus',
  focusFine: 'Focus fine',
  iris: 'Iris diameter',
  frost: 'Frost',
  blade1: 'Top cut',
  blade2: 'Right cut',
  blade3: 'Bottom cut',
  blade4: 'Left cut',
  blade1Rot: 'Top angle',
  blade2Rot: 'Right angle',
  blade3Rot: 'Bottom angle',
  blade4Rot: 'Left angle',
  shaperRot: 'Frame rotation',
  shutterOpen: 'Steady shutter',
  strobe: 'Strobe / shutter',
  strobeDuration: 'Strobe duration',
  beamDimmer: 'Strobe beam dimmer',
  panSpin: 'Pan spin 360°',
  tiltSpin: 'Tilt spin 360°',
  optic: 'Held optic',
  wheel: 'Color wheel',
  gobo: 'Gobo wheel',
  goboMotion: 'Index / spin',
  goboMotionFine: 'Index / spin fine',
  nativeMotor: 'Blade travel',
  nativeTrim: 'Blade travel fine',
  fixed: 'Fixed byte',
};
// Keep imported range proofs tied to their original slot. The editor can unmap
// a channel but cannot transfer a different fixture's shutter decision to it.
const verified = (role: ChannelRole) =>
  isFrameRole(role) || role === 'iris' || role === 'frost' || role === 'shutterOpen';
const options = Object.fromEntries(
  channelRoles.filter((r) => r !== 'optic' && !r.startsWith('native') && !r.startsWith('goboMotion') && !verified(r)).map((r) => [r, names[r]]),
);
function opticalLabel(ch: Personality['channels'][number]) {
  if (ch.role === 'shutterOpen') return 'Open ' + ch.value;
  if (!ch.range) return '—';
  const [start, end, from, to] = ch.range;
  if (ch.role.endsWith('Rot') || ['pan', 'tilt', 'zoom'].includes(ch.role))
    return start + '–' + end + '<br>' + from + '→' + to + '°';
  return start + '–' + end + '<br>' + Math.round(from * 100) + '→' + Math.round(to * 100) + '%';
}
const literal = (r: ChannelRole) => ['fixed', 'gobo', 'wheel', 'optic'].includes(r);
const mode = (name: string, slots: ChannelRole[], cells = 1): Personality => ({
  manufacturer: 'Generic',
  name,
  mode: slots.length + ' ch',
  cells,
  panRange: 540,
  tiltRange: 270,
  channels: slots.map((role, i) => ({
    name: names[role],
    role,
    ...(cells > 1 && cellRoles.has(role) && role !== 'dimmer' ? { cell: 1 + Math.floor((i - 1) / 3) } : {}),
  })),
});
const rgb: ChannelRole[] = ['red', 'green', 'blue'];
const axes: ChannelRole[] = ['pan', 'panFine', 'tilt', 'tiltFine'];
const generic = [
  mode('RGB spot', ['dimmer', ...rgb]),
  mode('RGBW wash', ['dimmer', ...rgb, 'white']),
  mode('Moving profile', [...axes, 'dimmer', ...rgb, 'zoom', 'focus']),
  mode('CMY profile', [...axes, 'dimmer', 'cyan', 'magenta', 'yellow', 'zoom', 'focus', 'wheel', 'gobo']),
  mode('Pixel batten', ['dimmer', ...Array(16).fill(rgb).flat()], 16),
  mode('Single dimmer', ['dimmer']),
];
const label = (p: Personality) => [p.manufacturer, p.name, p.mode].join(' · ');
const modesIn = (fixtures: Fixture[]) =>
  Array.from(
    new Map(
      fixtures.flatMap((f) =>
        f.personality ? [[JSON.stringify(f.personality), f.personality] as const] : [],
      ),
    ).values(),
  );
function controls(p: Personality) {
  return p.channels
    .map((c, i) => {
      const spec = literal(c.role) ? 'byte' : cellRoles.has(c.role) ? 'cell' : '';
      return `<div class="slot"><span>${i + 1}</span>${input('slotName.' + i, c.name, 'Channel ' + (i + 1) + ' name')}${select('slotRole.' + i, verified(c.role) ? { ...options, [c.role]: names[c.role] } : options, c.role, 'Channel ' + (i + 1) + ' mapping')}
    <div>${spec ? input('slotData.' + i, spec === 'byte' ? (c.value ?? 0) : (c.cell ?? 0), 'Channel ' + (i + 1) + ' ' + spec, 0, spec === 'byte' ? 255 : 512, 1) : opticalLabel(c)}</div></div>`;
    })
    .join('');
}
function chartLinks(p: Personality) {
  const chart = touringChart(p);
  if (!chart) return '';
  return `<p>${esc(chart.note)} <a class="profile-link" href="${esc(chart.url)}" target="_blank" rel="noopener noreferrer">DMX chart ↗</a> · <a class="profile-link" href="${esc(chart.manual)}" target="_blank" rel="noopener noreferrer">Specifications ↗</a></p>`;
}
function factoryControls(p: Personality) {
  const drives = driveLabels(p);
  const iris = beamControls(p).find(m => m.key === 'iris' && m.fine !== undefined);
  const chart = touringChart(p)!;
  const choices = p.channels
    .map((c, i) => {
      const values = chart.options?.[c.name];
      if (!values) return '';
      const labels = Object.fromEntries(Object.entries(values).map(([n, label]) => [n, label + ' · ' + n]));
      return field(c.name + ' · ch ' + (i + 1), select('optic.' + i, labels, c.value!, c.name));
    })
    .join('');
  const rows = p.channels
    .map((c, i) => {
      if (iris && (iris.slot === i || iris.fine === i)) {
        const label = iris.slot === i ? 'Coarse' : 'Fine';
        return `<div class="slot"><span>${i+1}</span><small>${esc(c.name)}</small><small>16-bit · ${label}</small><small>Beam</small></div>`;
      }
      const motion = drives.has(i) || c.role.startsWith('goboMotion') || c.role.startsWith('native');
      const value = motion ? 'Tracking' : chart.options?.[c.name] ? 'Above' : c.cell ? 'Cell ' + c.cell : (c.value ?? '—');
      return `<div class="slot"><span>${i + 1}</span><small>${esc(c.name)}</small><small>${esc(drives.get(i) ?? names[c.role])}</small><small>${esc(value)}</small></div>`;
    })
    .join('');
  return `${chartLinks(p)}${choices ? '<div class="trio">' + choices + '</div>' : ''}
    ${iris ? '<p>Use Iris diameter in Beam for continuous 16-bit travel. The saved preset is the starting aperture. Pulse ranges stay disabled.</p>' : ''}
    ${p.channels.some(c => c.role === 'nativeMotor') ? '<p>Tracking → Blades controls eight native motor ends and module rotation. Projected cuts remain separate.</p>' : ''}
    <details><summary>Locked channel map · ${p.channels.length} channels · ${p.cells} cell${p.cells === 1 ? '' : 's'}</summary>
    <div class="slots">${rows}</div></details>`;
}
function get(key: string) {
  const field = dialog.querySelector<HTMLInputElement>('[data-key="' + key + '"]');
  if (!field) throw Error('Open the fixture profile editor again.');
  return field.value;
}
function integer(key: string, max: number) {
  const raw = get(key);
  const x = Number(raw);
  if (!raw || x < 1 || x > max || !Number.isInteger(x))
    throw Error('Enter a whole number from 1 to ' + max + '.');
  return x;
}
export function applyModeToSelection(
  fixtures: Fixture[],
  ids: string[],
  p: Personality,
  repatch: boolean,
  enabled: boolean,
) {
  const targets = new Set(ids);
  const countDetails = declarationBudget();
  for (const f of fixtures) countDetails((targets.has(f.id) ? p : f.personality)?.fidelity);
  const modified = fixtures.map((f) => (targets.has(f.id) ? applyPersonality(f, p, enabled) : f));
  return repatch ? autoPatch(modified) : modified;
}
/** Both import entry points can already be inside a modal. Keep that
 * editor intact and let the operator inspect every rejected mode. */
function reviewImports(modes: Personality[], skipped: string[], format: 'GDTF' | 'OFL') {
  const review = document.createElement('dialog');
  review.className = 'wide';
  review.setAttribute('aria-label', 'Review ' + format + ' import');
  const rows = modes.map((p) => {
    const off = p.channels.filter((c) => c.role === 'off').length;
    return (
      '<li>' +
      esc(p.mode) +
      ' · ' +
      p.channels.length +
      ' channels' +
      (off ? ' · ' + off + ' off' : '') +
      '</li>'
    );
  });
  review.innerHTML = `<div class="bar"><h2>Review ${format} import</h2></div>
  <section style="overflow-wrap:anywhere">
   <h3>Unavailable modes · ${skipped.length}</h3>
   <ul>${skipped.map((error) => '<li>' + esc(error) + '</li>').join('')}</ul>
   <h3>Supported drafts · ${modes.length}</h3>
   ${modes.some(m=>/ · Break \d+ of \d+$/.test(m.mode)) ? '<p>Each numbered DMX break is a separate draft. Review and patch all breaks of a mode at their assigned addresses. Keep all parts muted until they are verified together.</p>' : ''}
   <ul>${rows.join('')}</ul>
   <p>Only the supported drafts can open in the profile editor. Review the channel assignments before applying a mode. Off slots transmit zero.</p>
   <div class="row wrap"><button type="button" class="box" autofocus>Cancel</button>
   <button type="button" class="primary">Open supported drafts</button></div>
  </section>`;
  return new Promise<boolean>((resolve) => {
    review.querySelector<HTMLButtonElement>('.box')!.onclick = () => review.close();
    review.querySelector<HTMLButtonElement>('.primary')!.onclick = () => review.close('accept');
    review.addEventListener('keydown', (event) => event.stopPropagation());
    review.addEventListener(
      'close',
      () => {
        review.remove();
        resolve(review.returnValue === 'accept');
      },
      { once: true },
    );
    document.body.append(review);
    review.showModal();
  });
}
export class ProfileDesk {
  private modes: Personality[] = [];
  private sources = new WeakMap<Personality[], File>();
  private draft!: Personality;
  start(s: Show, number = 0, imported: Personality[] = []) {
    const current = number ? s.fixtures[number - 1]?.personality : undefined;
    this.modes = structuredClone([
      ...imported,
      ...(current ? [current] : []),
      ...modesIn(s.fixtures),
      ...generic,
      ...touringModes(),
    ]);
    this.draft = this.modes[0];
    open(
      'Fixture profiles',
      `<div class="row wrap">${btn('readProfile', 'Upload', 'Import GDTF or JSON', 'Import GDTF, Open Fixture Library JSON or a saved mode', 'box')}
      <button type="button" class="box" id="ofl-browse">Browse OFL ZIP</button>
      ${btn('saveProfile', 'Download', 'Save mode', 'Download a channel profile', 'box')}</div>
      <div class="row wrap">
      <button type="button" class="box" id="export-gdtf">Planning GDTF</button>
      <button type="button" class="box" id="export-ofl">OFL JSON</button>
      <button type="button" class="box" id="export-source" hidden>Original file</button>
      <small>Single-mode exports. Save mode keeps Studio settings and declarations.</small>
      </div>
      <input type="file" accept=".zip" id="ofl-file" hidden>
      <p><a class="profile-link" href="https://open-fixture-library.org/download.ofl" target="_blank" rel="noopener noreferrer">Download Open Fixture Library ↗</a> · Open the ZIP locally to search manufacturers, fixtures and modes.</p>
      <p id="ofl-message" role="status" hidden></p>
     ${field('Fixture and DMX mode', select('profileMode', Object.fromEntries(this.modes.map((p, i) => [i, (p.catalog ? 'Factory · ' : '') + label(p)])), 0, 'Fixture and DMX mode'))}
     <div id="modeBody"></div>
     <div class="pair">${field('Action', select('profileAction', { ...(s.fixtures.length ? { replace: 'Swap listed fixtures' } : {}), add: 'Add new fixtures' }, number ? 'replace' : 'add', 'Action'))}
     <div id="modeTarget"></div></div>
     <label class="check"><input id="profileEnable" type="checkbox">Enable these fixtures now. DMX output requires a separate review and connection.</label>
     <p>Check every slot against the fixture manual. Imported mappings are drafts. Off sends zero. Steady shutters use the open byte only while lit. Wheels use the patched setting unless a tracked move overrides it.</p>
     ${btn('applyProfile', 'Check', 'Apply profile', 'Apply profile', 'primary')}`,
      true,
    );
    dialog.classList.add('profileDialog');
    const source = this.sources.get(imported);
    const original = dialog.querySelector<HTMLButtonElement>('#export-source')!;
    const message = dialog.querySelector<HTMLElement>('#ofl-message')!;
    const resetExports = () => {
      message.hidden = true;
      original.hidden = !source || +get('profileMode') >= imported.length;
    };
    if (source) {
      original.title = 'Unedited import · ' + source.name;
      original.onclick = () => download(source.name, source, source.type || 'application/octet-stream');
    }
    resetExports();
    for (const format of ['ofl', 'gdtf']) {
      dialog.querySelector<HTMLButtonElement>('#export-' + format)!.onclick = () => {
        message.hidden = false;
        try {
          const p = this.read();
          if (format === 'ofl') {
            const text = exportOflMode(p);
            download(label(p) + '.ofl.json', text);
            message.textContent = 'OFL assignments checked · ' + p.channels.length +
              ' slots. Pixel order is linear. Off slots are empty. Manufacturer is in the comment.';
          } else {
            const plan = patchProfile({ personality: p, profile: personalityProfile(p), ledCount: p.cells });
            const review = plan.slots + ' slots · ' + plan.reserved + ' reserved · ' + plan.partial +
              ' approximate. Planning geometry and channels only. Vendor resources and functions are not bundled.';
            message.textContent = review;
            if ((plan.reserved || plan.partial) && !window.confirm(review + '\nDownload planning GDTF?')) return;
            download(plan.file, plan.bytes, 'application/octet-stream');
          }
        } catch (error) {
          message.textContent = error instanceof Error ? error.message : 'Check this mode before export.';
        }
      };
    }
    const file = dialog.querySelector<HTMLInputElement>('#ofl-file')!;
    dialog.querySelector<HTMLButtonElement>('#ofl-browse')!.onclick = () => file.click();
    file.onchange = async () => {
      const archive = file.files?.[0];
      if (!archive) return;
      file.value = '';
      try {
        const choices = await this.parse(archive);
        if (dialog.open && file.isConnected) this.start(s, number, choices);
      } catch (error) {
        const message = dialog.querySelector<HTMLElement>('#ofl-message');
        if (message && file.isConnected) {
          message.textContent = error instanceof Error ? error.message : 'Could not read OFL archive.';
          message.hidden = false;
        }
      }
    };
    const target = () => {
      const adding = get('profileAction') === 'add';
      dialog.querySelector('#modeTarget')!.innerHTML = adding
        ? `<div class="pair">${field('Count', input('profileQuantity', 1, 'Fixture count', 1, 8192, 1))}${field('Group', select('profileGroup', groups, 'truss', 'Group for new fixtures'))}</div>`
        : field(
            'Fixture numbers',
            input('profileSelection', String(number || 1), 'Fixture numbers, e.g. 1, 4-8'),
          ) +
          '<label class="check"><input id="modeRepatch" type="checkbox">Repatch entire rig from 1.1</label>';
    };
    target();
    this.draw();
    dialog.querySelector('[data-key="profileAction"]')!.addEventListener('change', target);
    dialog.querySelector('[data-key="profileMode"]')!.addEventListener('change', () => {
      resetExports();
      this.draft = this.modes[+get('profileMode')];
      dialog.querySelector<HTMLInputElement>('#profileEnable')!.checked = false;
      this.draw();
    });
  }
  private draw() {
    const p = this.draft;
    const body = dialog.querySelector('#modeBody')!;
    if (p.catalog) {
      validatePersonality(p);
      body.innerHTML = factoryControls(p);
      return;
    }
    body.innerHTML = `<div class="trio">${field('Maker', input('maker', p.manufacturer, 'Manufacturer'))}${field('Fixture', input('pName', p.name, 'Fixture model'))}${field('Mode', input('pMode', p.mode, 'Mode name'))}</div>
       <div class="trio">${field('Cells', input('pCells', p.cells, 'Individually controlled cells', 1, 512, 1))}${field('Full pan °', input('pPan', p.panRange, 'Full pan travel', 1, 2160))}${field('Full tilt °', input('pTilt', p.tiltRange, 'Full tilt travel', 1, 2160))}</div>
       <div class="row">${input('slotCount', p.channels.length, 'Channel count', 1, 512, 1)}${btn('resizeSlots', 'Rows3', 'Set slots', 'Set DMX footprint', 'box')}<small>Cell 0 controls all cells</small></div>
       <div class="slot"><small>#</small><small>Channel</small><small>Mapping</small><small>Cell / byte</small></div>
       ${p.channels.some((ch) => ch.role === 'shaperRot') ? '<p>Check top, right, bottom and left on the installed head. Confirm STANDARD framing mode. Blade collisions are not simulated.</p>' : p.channels.some((ch) => ch.role === 'off' && /^(Blade[1-4](?:A|B|Rot)|ShaperRot)\b/.test(ch.name)) ? '<p>Unverified framing layout. Unmapped channels send zero. Confirm how the head responds before enabling it.</p>' : ''}
       <div class="slots">${controls(p)}</div>`;
    body.querySelectorAll<HTMLSelectElement>('[data-key^="slotRole."]').forEach(
      (el, i) =>
        (el.onchange = () => {
          const role = el.value as ChannelRole;
          if (verified(role) || (p.channels[i].range && role === p.channels[i].role)) {
            el.nextElementSibling!.innerHTML = opticalLabel(p.channels[i]);
            return;
          }
          el.nextElementSibling!.innerHTML =
            literal(role) || cellRoles.has(role)
              ? input(
                  'slotData.' + i,
                  0,
                  'Channel ' + (i + 1) + (literal(role) ? ' byte' : ' cell'),
                  0,
                  literal(role) ? 255 : 512,
                  1,
                )
              : '—';
        }),
    );
  }
  private read(validate = true) {
    if (this.draft.catalog) {
      const p = structuredClone(this.draft);
      const choices = touringChart(p)!.options;
      p.channels.forEach((c, i) => {
        if (choices?.[c.name]) c.value = +get('optic.' + i);
      });
      validatePersonality(p);
      return p;
    }
    const p: Personality = {
      manufacturer: get('maker').trim(),
      name: get('pName').trim(),
      mode: get('pMode').trim(),
      panRange: +get('pPan'),
      tiltRange: +get('pTilt'),
      cells: integer('pCells', 512),
      channels: this.draft.channels.map((_, i) => {
        const role = get('slotRole.' + i) as ChannelRole;
        if (verified(role) || (this.draft.channels[i].range && this.draft.channels[i].role === role)) {
          const imported = this.draft.channels[i];
          if (imported.role !== role) throw Error('Reimport the verified channel map.');
          return { ...structuredClone(imported), name: get('slotName.' + i).trim() };
        }
        const extra = cellRoles.has(role) || literal(role) ? +get('slotData.' + i) : 0;
        return {
          name: get('slotName.' + i).trim(),
          role,
          ...(literal(role) ? { value: extra } : extra ? { cell: extra } : {}),
        };
      }),
    };
    // A reviewed role can legitimately differ from the GDTF declaration.
    // A renamed fixture or a changed footprint is a new mode.
    if (this.draft.fidelity && p.manufacturer === this.draft.manufacturer &&
        p.name === this.draft.name && p.mode === this.draft.mode)
      p.fidelity = structuredClone(this.draft.fidelity);
    if (validate) {
      if (p.channels.length !== integer('slotCount', 512))
        throw Error('Use Set slots to resize the channel list first.');
      validatePersonality(p);
    }
    return p;
  }
  resize() {
    const p = this.read(false),
      count = integer('slotCount', 512);
    if (p.channels.length !== count) delete p.fidelity;
    p.channels = p.channels.slice(0, count);
    while (p.channels.length < count)
      p.channels.push({ name: 'Slot ' + (p.channels.length + 1), role: 'off' });
    this.draft = p;
    this.draw();
  }
  save() {
    const p = this.read();
    download(label(p) + '.profile.json', JSON.stringify(p, null, 2));
  }
  async parse(file: File) {
    if (/\.zip$/i.test(file.name)) {
      if (file.size > maxOflZip) throw Error('Choose an Open Fixture Library ZIP up to 64 MiB.');
      return chooseOflModes(readOflArchive(new Uint8Array(await file.arrayBuffer())));
    }
    const binary = file.name.toLowerCase().endsWith('.gdtf');
    if (file.size > (binary ? 128 : 8) * 1024 * 1024)
      throw Error('Choose a GDTF up to 128 MB or a profile JSON up to 8 MB.');
    if (binary) {
      const skipped: string[] = [];
      const modes = importGdtf(new Uint8Array(await file.arrayBuffer()), skipped);
      if ((skipped.length || modes.some(m=>/ · Break \d+ of \d+$/.test(m.mode))) && !(await reviewImports(modes, skipped, 'GDTF')))
        throw Error('Import cancelled. Your channel maps are unchanged.');
      this.sources.set(modes, file);
      return modes;
    }
    const text = (await file.text()).replace(/^\uFEFF/, '');
    const value = JSON.parse(text);
    if (value && Array.isArray(value.channels)) {
      validatePersonality(value);
      const modes = [value as Personality];
      this.sources.set(modes, file);
      return modes;
    }
    const skipped: string[] = [];
    const modes = importOfl(text, undefined, skipped);
    if (skipped.length && !(await reviewImports(modes, skipped, 'OFL')))
      throw Error('Import cancelled. Your channel maps are unchanged.');
    this.sources.set(modes, file);
    return modes;
  }
  apply(s: Show) {
    const p = this.read(),
      enable = dialog.querySelector<HTMLInputElement>('#profileEnable')!.checked;
    if (get('profileAction') === 'add') {
      const group = get('profileGroup') as Fixture['group'];
      const n = integer('profileQuantity', 8192);
      const patch = buildPatch(s.fixtures);
      if (n + s.fixtures.length > 8192 || n * p.cells + patch.pixels > 250000)
        throw Error('Reduce the count for this rig.');
      const countDetails = declarationBudget();
      for (const f of s.fixtures) countDetails(f.personality?.fidelity);
      countDetails(p.fidelity, n);
      const last = patch.rows.reduce((m, r) => Math.max(m, (r.endUniverse - 1) * 512 + r.endChannel), 0);
      const add = Array.from({ length: n }, (_, i) =>
        applyPersonality(
          fixture('spot', group, (i + 0.5) / n, group === 'floor' ? 0.94 : 0.13, 0.5, {
            name: p.name + ' ' + (s.fixtures.length + i + 1),
            width: Math.max(0.001, Math.min(0.28, 0.83 / n)),
            height: 0.035,
            tilt: 18,
            watts: 0,
            cable: 0,
          }),
          p,
          enable,
        ),
      );
      return [...s.fixtures, ...autoPatch(add, Math.floor(last / 512) + 1, 1 + (last % 512))];
    }
    return applyModeToSelection(
      s.fixtures,
      resolveMask(get('profileSelection'), s.fixtures),
      p,
      dialog.querySelector<HTMLInputElement>('#modeRepatch')!.checked,
      enable,
    );
  }
}
export function reviewOutput(s: Show, direct = false) {
  const { content, blocked } = patchReview(s,direct);
  const controls = direct
    ? `<p>Use an ENTTEC DMX USB Pro 70304 on an exclusive DMX line. Your system may need a virtual COM driver. An adapter can retain its last look if communication fails.</p>
    <label>Widget serial number (optional) <input id="usb-widget" inputmode="numeric" maxlength="8" placeholder="From the adapter"></label>
    <label class="check"><input type="checkbox" id="verifiedUsb">This is a buffered USB Pro 70304. Open DMX USB is unsupported.</label>
    ${btn('verifiedUsb','Power','Choose port & send','Connect the reviewed USB Pro', 'primary',blocked?'disabled':'')}`
    : btn('verifiedConnect', 'Power', 'Connect & send', 'Start the reviewed output', 'primary', blocked ? 'disabled' : '');
  open(direct?'Review direct USB output':'Verify the patched modes',content+controls,true);
}
export function patchReview(s: Show, direct = false) {
  const patch = buildPatch(s.fixtures);
  if (!patch.valid) throw Error(patch.errors[0]);
  const modes = modesIn(s.fixtures);
  const number = new Map(modes.map((p, i) => [JSON.stringify(p), i + 1]));
  const muted: string[] = [];
  const addresses = patch.rows
    .map(({ fixture: f, custom, endUniverse, endChannel }, i) => {
      if (!f.enabled && (custom?.hold || f.profile === 'head')) muted.push('#' + (i + 1));
      const mode = custom
        ? 'Mode ' + number.get(JSON.stringify(custom.mode))
        : 'Generic ' + f.profile.toUpperCase();
      const first = 'U' + f.dmxUniverse + '.' + f.dmxChannel;
      const end = (endUniverse === f.dmxUniverse ? '' : 'U' + endUniverse + '.') + endChannel;
      const roll = f.optic === 'batten' ? ' · ' + f.rotation + '° roll' : '';
      return `<div class="slot"><span>${i + 1}</span><small>${esc(f.name)}${esc(roll)}${f.enabled ? '' : ' · Muted'}</small><small>${esc(first)}–${esc(end)}</small><small>${esc(mode)}</small></div>`;
    })
    .join('');
  const blocked = muted.length > 0;
  const drives = modes.map(driveLabels);
  const content = `<p>Each occupied universe sends all 512 slots, including zero for unused slots. ${direct ? 'The USB adapter receives U'+patch.universes[0]+'.' : 'Check the bridge’s universe offsets and confirm exclusive control.'} Verify slot order, fixed values, travel and movement clearance. Blackout clears off and fixed slots.</p>
    <p class="warn">Use dedicated lighting destinations. Studio cannot identify connected devices. Keep lasers and hazardous effects off these routes. Blackout is a lighting command, never an emergency stop.</p>
    ${blocked ? '<p class="warn">No initial position for muted fixtures ' + muted.slice(0, 12).join(', ') + (muted.length > 12 ? ' and ' + (muted.length - 12) + ' more' : '') + '. Review and enable these fixtures or remove them from the patch before connecting.</p>' : ''}
    <details open><summary>Studio addresses · ${patch.rows.length} fixtures · ${patch.universes.length} universes</summary><div class="slots">${addresses}</div></details>
  ${modes
    .map(
      (
        p,
        i,
      ) => `<details><summary>Mode ${i + 1} · ${esc(label(p))} · ${p.channels.length} ch</summary>${chartLinks(p)}<p>${p.channels.some((c) => c.role === 'pan') ? 'Pan ' + p.panRange + '° · ' : ''}${p.channels.some((c) => c.role === 'tilt') ? 'Tilt ' + p.tiltRange + '° · ' : ''}${p.cells} cells</p>
  ${p.channels.map((c, slot) => `<p>${slot + 1} · ${esc(c.name)} → ${esc(drives[i].get(slot) ?? names[c.role])}${c.cell ? ' / cell ' + c.cell : ''}${literal(c.role) ? ' = ' + (c.value ?? 0) : verified(c.role) ? ' · ' + opticalLabel(c) : ''}</p>`).join('')}</details>`,
    )
    .join('')}
  <label class="check"><input type="checkbox" id="verifiedModes" ${blocked ? 'disabled' : ''}>I checked every mode, address and movement area</label>
  `;
  return {content,blocked};
}
