import { type Fixture, groups, resolveMask, type Show } from './model';
import { btn, dialog, download, esc, field, input, open, select } from './ui';
import {
  type ChannelRole,
  type Personality,
  applyPersonality,
  cellRoles,
  channelRoles,
  importGdtf,
  importOfl,
  validatePersonality,
} from './personalities';
import { autoPatch, buildPatch } from './patch';
import { fixture } from './presets';

const names: Record<ChannelRole, string> = {
  off: 'Off · 0',
  dimmer: 'Dimmer',
  red: 'Red',
  green: 'Green',
  blue: 'Blue',
  white: 'White',
  cyan: 'Cyan',
  magenta: 'Magenta',
  yellow: 'Yellow',
  pan: 'Pan',
  panFine: 'Pan fine',
  tilt: 'Tilt',
  tiltFine: 'Tilt fine',
  zoom: 'Zoom',
  focus: 'Focus',
  wheel: 'Color wheel',
  gobo: 'Gobo wheel',
  fixed: 'Fixed byte',
};
const options = Object.fromEntries(channelRoles.map((r) => [r, names[r]]));
const literal = (r: ChannelRole) => ['fixed', 'gobo', 'wheel'].includes(r);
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
      fixtures.flatMap((f) => (f.personality ? [[JSON.stringify(f.personality), f.personality] as const] : [])),
    ).values(),
  );
function controls(p: Personality) {
  return p.channels
    .map((c, i) => {
      const spec = literal(c.role) ? 'byte' : cellRoles.has(c.role) ? 'cell' : '';
      return `<div class="slot"><span>${i + 1}</span>${input('slotName.' + i, c.name, 'Channel ' + (i + 1) + ' name')}${select('slotRole.' + i, options, c.role, 'Channel ' + (i + 1) + ' mapping')}
    <div>${spec ? input('slotData.' + i, spec === 'byte' ? (c.value ?? 0) : (c.cell ?? 0), 'Channel ' + (i + 1) + ' ' + spec, 0, spec === 'byte' ? 255 : 512, 1) : '—'}</div></div>`;
    })
    .join('');
}
function get(key: string) {
  const field = dialog.querySelector<HTMLInputElement>('[data-key="' + key + '"]');
  if (!field) throw Error('Open the fixture profile editor again.');
  return field.value;
}
function integer(key: string, max: number) {
  const raw = get(key);
  const x = Number(raw);
  if (!raw || x < 1 || x > max || !Number.isInteger(x)) throw Error('Enter a whole number from 1 to ' + max + '.');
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
  const modified = fixtures.map((f) => (targets.has(f.id) ? applyPersonality(f, p, enabled) : f));
  return repatch ? autoPatch(modified) : modified;
}
export class ProfileDesk {
  private modes: Personality[] = [];
  private draft!: Personality;
  start(s: Show, number = 0, imported: Personality[] = []) {
    const current = number ? s.fixtures[number - 1]?.personality : undefined;
    this.modes = structuredClone([...imported, ...(current ? [current] : []), ...modesIn(s.fixtures), ...generic]);
    this.draft = this.modes[0];
    open(
      'Fixture profiles',
      `<div class="row wrap">${btn('readProfile', 'Upload', 'Import GDTF or JSON', 'Import GDTF, Open Fixture Library JSON or a saved mode', 'box')}${btn('saveProfile', 'Download', 'Save mode', 'Download a channel profile', 'box')}</div>
     ${field('Fixture and DMX mode', select('profileMode', Object.fromEntries(this.modes.map((p, i) => [i, label(p)])), 0, 'Fixture and DMX mode'))}
     <div id="modeBody"></div>
     <div class="pair">${field('Action', select('profileAction', { ...(s.fixtures.length ? { replace: 'Swap listed fixtures' } : {}), add: 'Add new fixtures' }, number ? 'replace' : 'add', 'Action'))}
     <div id="modeTarget"></div></div>
     <label class="check"><input id="profileEnable" type="checkbox">Enable the fixtures in Preview after applying</label>
     <p>Check every slot against the fixture manual. Imported mappings are drafts. Off sends zero. The gobo and color wheel take a fixed byte. Preview patterns are visual guides.</p>
     ${btn('applyProfile', 'Check', 'Apply profile', 'Apply profile', 'primary')}`,
      true,
    );
    dialog.classList.add('profileDialog');
    const target = () => {
      const adding = get('profileAction') === 'add';
      dialog.querySelector('#modeTarget')!.innerHTML = adding
        ? `<div class="pair">${field('Count', input('profileQuantity', 1, 'Fixture count', 1, 8192, 1))}${field('Group', select('profileGroup', groups, 'truss', 'Group for new fixtures'))}</div>`
        : field('Fixture numbers', input('profileSelection', String(number || 1), 'Fixture numbers, e.g. 1, 4-8')) +
          '<label class="check"><input id="modeRepatch" type="checkbox">Repatch entire rig from 1.1</label>';
    };
    target();
    this.draw();
    dialog.querySelector('[data-key="profileAction"]')!.addEventListener('change', target);
    dialog.querySelector('[data-key="profileMode"]')!.addEventListener('change', () => {
      this.draft = this.modes[+get('profileMode')];
      this.draw();
    });
  }
  private draw() {
    const p = this.draft;
    const body = dialog.querySelector('#modeBody')!;
    body.innerHTML = `<div class="trio">${field('Maker', input('maker', p.manufacturer, 'Manufacturer'))}${field('Fixture', input('pName', p.name, 'Fixture model'))}${field('Mode', input('pMode', p.mode, 'Mode name'))}</div>
       <div class="trio">${field('Cells', input('pCells', p.cells, 'Individually controlled cells', 1, 512, 1))}${field('Full pan °', input('pPan', p.panRange, 'Full pan travel', 1, 2160))}${field('Full tilt °', input('pTilt', p.tiltRange, 'Full tilt travel', 1, 2160))}</div>
       <div class="row">${input('slotCount', p.channels.length, 'Channel count', 1, 512, 1)}${btn('resizeSlots', 'Rows3', 'Set slots', 'Set DMX footprint', 'box')}<small>Cell 0 controls all cells</small></div>
       <div class="slot"><small>#</small><small>Channel</small><small>Mapping</small><small>Cell / byte</small></div>
       <div class="slots">${controls(p)}</div>`;
    body.querySelectorAll<HTMLSelectElement>('[data-key^="slotRole."]').forEach(
      (el, i) =>
        (el.onchange = () => {
          const role = el.value as ChannelRole;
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
    const p: Personality = {
      manufacturer: get('maker').trim(),
      name: get('pName').trim(),
      mode: get('pMode').trim(),
      panRange: +get('pPan'),
      tiltRange: +get('pTilt'),
      cells: integer('pCells', 512),
      channels: this.draft.channels.map((_, i) => {
        const role = get('slotRole.' + i) as ChannelRole;
        const extra = cellRoles.has(role) || literal(role) ? +get('slotData.' + i) : 0;
        return {
          name: get('slotName.' + i).trim(),
          role,
          ...(literal(role) ? { value: extra } : extra ? { cell: extra } : {}),
        };
      }),
    };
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
    p.channels = p.channels.slice(0, count);
    while (p.channels.length < count) p.channels.push({ name: 'Slot ' + (p.channels.length + 1), role: 'off' });
    this.draft = p;
    this.draw();
  }
  save() {
    const p = this.read();
    download(label(p) + '.profile.json', JSON.stringify(p, null, 2));
  }
  async parse(file: File) {
    const binary = file.name.toLowerCase().endsWith('.gdtf');
    if (file.size > (binary ? 128 : 8) * 1024 * 1024)
      throw Error('Choose a GDTF up to 128 MB or a profile JSON up to 8 MB.');
    if (binary) return importGdtf(new Uint8Array(await file.arrayBuffer()));
    const text = await file.text();
    const value = JSON.parse(text);
    if (value && Array.isArray(value.channels)) {
      validatePersonality(value);
      return [value as Personality];
    }
    return importOfl(text);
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
export function reviewOutput(s: Show) {
  open(
    'Verify the patched modes',
    `<p>Compare slot order, pan and tilt travel, and every fixed value with the physical fixtures. Check movement clearance and that zero is safe on all off and fixed slots during blackout. Only mapped channels are controlled.</p>
  ${modesIn(s.fixtures)
    .map(
      (
        p,
      ) => `<details><summary>${esc(label(p))} · ${p.channels.length} ch</summary><p>Pan ${p.panRange}° · Tilt ${p.tiltRange}° · ${p.cells} cells</p>
  ${p.channels.map((c, i) => `<p>${i + 1} · ${esc(c.name)} → ${esc(names[c.role])}${c.cell ? ' / cell ' + c.cell : ''}${literal(c.role) ? ' = ' + (c.value ?? 0) : ''}</p>`).join('')}</details>`,
    )
    .join('')}
  <label class="check"><input type="checkbox" id="verifiedModes">I checked every mode, address and movement area</label>
  ${btn('verifiedConnect', 'Power', 'Connect & send', 'Start the reviewed output', 'primary')}`,
    true,
  );
}
