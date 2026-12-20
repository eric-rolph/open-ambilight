import { isNightfallRig } from './nightfallRig';
import { callLabel } from './callNumbers';
import { markable } from './marks';
import { feedName, physicalBank } from './pixelLook';
import { sourceFeeds } from './tourPixels';
import { hasRates, rateAxes, motorTargets, zoomTravel, canLimitZoom, fullSweep, type MotorRates } from './fixtureRates';
import { beamInspector } from './beamInspector';
import { strobeModes, type StrobeMode } from './strobe';
import { colorInspector, colorStyle } from './arcLayers';
import './inspectorTools.css';
import {
  roles,
  groups,
  profiles,
  moves,
  patterns,
  effects,
  signals,
  blends,
  kinds,
  summarize,
  type Show,
  type Fixture,
  type Layer,
  type Cue,
  triggerLabel,
} from './model';
import { launchModes, type Launch } from './desk';
import { palettes } from './presets';
import { type LiveLooks, buskColors, buskEffects } from './playbacks';
import { CONCERT_PHASERS } from '../engine/concertRig';
import type { StageGroupRole } from '../types';
import type { Patch } from './patch';
import {
  esc,
  btn,
  field,
  icon,
  input,
  select,
  range,
  groupIcons,
  kindIcons,
  clock,
  pad,
  cueColor,
} from './ui';

export function layers(c: Cue, index: number) {
  return `<div class="bar layer-tools"><h2>${icon('Layers')}Layers</h2><div class="row">${btn('motion', 'Activity', 'Motion', 'Choreography · J', 'box')}${btn('media', 'Clapperboard', '', 'Pixel mapping · video or image')}${btn('addLayer', 'Plus', '', 'Add layer')}</div></div>
    <div class="stack">${c.layers
      .map(
        (
          l,
          i,
        ) => `<div class="layer row ${i === index ? 'chosen' : ''} ${l.enabled ? '' : 'dim'}" draggable="true" data-drag="${i}">
      <button data-act="layer:${i}" title="Edit ${esc(l.name)}" class="item">
        <span class="chip ${l.effect}" style="${colorStyle(c, l)}"></span>
        <span><strong>${esc(l.name)}</strong><small>${l.mask ? l.mask.length + ' selected' : l.target === 'all' ? 'All fixtures' : groups[l.target]}</small></span>
      </button>${btn('toggleLayer:' + i, l.enabled ? 'Eye' : 'EyeOff', '', (l.enabled ? 'Hide ' : 'Show ') + l.name)}</div>`,
      )
      .join('')}</div>`;
}
export function rigPanel(show: Show, selected: string, expanded: Set<string>, filter = '') {
  return `<div class="bar"><h2>${icon('Box')}Fixtures <small>${show.fixtures.length}</small></h2><div class="row">${btn('find', 'Search', '', 'Find a fixture')}${btn('addFixture', 'Plus', '', 'Add fixtures')}</div></div>
    <div class="tree">${
      roles
        .map((r) => {
          const list = show.fixtures
            .map((f, i) => ({ f, i }))
            .filter((e) => e.f.group === r && e.f.name.toLowerCase().includes(filter.toLowerCase()));
          if (!list.length) return '';
          const on = list.some((e) => e.f.enabled),
            open = expanded.has(r) || filter !== '';
          return `<div class="group row ${on ? '' : 'dim'}">
        <button class="item" data-act="expand:${r}" aria-expanded="${open}">${icon(open ? 'ChevronDown' : 'ChevronRight', 13)}${icon(groupIcons[r])}
        <span>${groups[r]}</span><small>${list.length}</small></button>${btn('mute:' + r, on ? 'Eye' : 'EyeOff', '', (on ? 'Mute ' : 'Enable ') + groups[r])}</div>
        ${
          open
            ? list
                .filter(({ f }, i) => i < 150 || f.id === selected)
                .map(
                  ({ f, i }) =>
                    `<div class="fixture row ${selected === f.id ? 'chosen' : ''} ${f.enabled ? '' : 'dim'}"><button class="item" data-act="fixture:${i}">${icon(kindIcons[f.kind], 14)}<span>${esc(f.name)}</span></button>${btn('toggleFixture:' + i, f.enabled ? 'Eye' : 'EyeOff', '', 'Toggle ' + f.name)}</div>`,
                )
                .join('') + (list.length > 150 ? '<p>Showing the first 150 and any selected fixture. Narrow the search or open Patch.</p>' : '')
            : ''
        }`;
        })
        .join('') || '<p>Add a fixture or try another search.</p>'
    }</div>`;
}

type SpinAxis = 'panSpin' | 'tiltSpin';

// An omitted control lets an earlier layer (or the fixture) supply its value.
// Explicit zeroes must reach both the preview and the output encoder.
export function setSpin(layer: Layer, axis: SpinAxis, value: number | 'inherit') {
  if (value === 'inherit') delete layer[axis];
  else layer[axis] = value;
}

export function setShutter(layer: Layer, mode: StrobeMode | 'inherit') {
  const previous = layer.strobe;
  if (mode === 'inherit') delete layer.strobe;
  else if (mode === 'open') layer.strobe = { mode, rate: 0, tube: 0 };
  else layer.strobe = { mode, rate: previous?.rate || 12, duty: previous?.duty ?? 0.28, tube: previous?.tube ?? 0 };
}

function spinControl(layer: Layer, axis: SpinAxis, label: string) {
  const value = layer[axis];
  const slider = range('layer.' + axis, value ?? 0, label, 1, '%', -1, 0.05);
  return `<div data-spin="${axis}">
    ${value === undefined ? slider.replace('<output>0%</output>', '<output>Inherit</output>') : slider}
    <div class="row">
      ${btn('inheritSpin:' + axis, null, 'Inherit', 'Inherit ' + label, 'text')}
      ${btn('stopSpin:' + axis, null, 'Stop', 'Stop ' + label, 'text')}
    </div>
  </div>`;
}

const phasers = Object.fromEntries(CONCERT_PHASERS.map((p) => [p.id, p.name.replace(/^[^a-zA-Z0-9]+/, '')]));
export function layerPanel(
  l: Layer,
  idx: number,
  c: Cue,
  library: Show['library'] = [],
  fixtures: Fixture[] = [],
) {
  const mask = l.mask && new Set(l.mask);
  const canMark = fixtures.some(
    (f) => markable(f) && (mask ? mask.has(f.id) : l.target === 'all' || l.target === f.group),
  );
  const linked = library
    .map((entry, i) => ({ entry, i }))
    .filter(({ entry }) => l.links?.[entry.kind] === entry.id);
  const palette = palettes.findIndex((p) => p.colors.join() === l.colors.join());
  return `<div class="bar inspector-tools"><h2>${icon('SlidersHorizontal')}Inspector</h2><div class="row">${btn('stackEdit', 'ListVideo', 'Cue stack', 'Cue stack · Edit incoming triggers and rehearse', 'box')}${btn('refine', 'Sparkles', 'Refine', 'Refine lighting', 'revise')}${btn('balance', 'Gauge', '', 'Cue balance · M')}${btn('layerOptions', 'Ellipsis', '', 'Layer options')}</div></div>
    <div class="props">
      <div class="heading">${icon('Waves', 18)}${input('layer.name', l.name, 'Layer name')}</div>
      <div class="pair">${field('Effect', select('layer.effect', effects, l.effect, 'Effect'))}${field('Target', select('layer.target', { all: 'All fixtures', ...groups, mask: 'Pick fixtures…' }, l.mask ? 'mask' : l.target, 'Target'))}</div>
      ${l.mask ? btn('mask', 'MousePointer2', 'Edit selection · ' + l.mask.length, 'Choose specific fixtures', 'box') : ''}
      ${l.effect === 'concert' ? field('Motion', select('layer.phaser', phasers, l.phaser, 'Concert motion')) : ''}
      <div class="lp-links">
       ${btn('programSources', 'History', 'Sources', 'Inspect authors and choose what AI must keep', 'lp-open-link')}
       ${btn('palettes', 'Layers', linked.length ? 'Palettes · ' + linked.length : 'Shared palettes', 'Open shared palettes (P)', 'lp-open-link')}
       ${linked.map(({ entry, i }) => btn('palettes:' + i, null, entry.name, 'Edit linked ' + entry.kind + ' · ' + entry.name, 'lp-name-tag')).join('')}
       ${l.point ? btn('clearMark', 'X', 'Clear focus', 'Clear layer focus mark', 'lp-name-tag') : ''}
      </div>
      ${colorInspector(c, l)}
      <div class="labelrow">Color palette <button class="text" data-act="palette">${palette < 0 ? 'Custom' : esc(palettes[palette].name)} ${icon('ChevronDown', 13)}</button></div>
      <div class="swatches">${l.colors.map((v, i) => `<input type="color" aria-label="Color ${i + 1}" data-key="color.${i}" value="${v}">`).join('')}${btn('palette', 'Grid2x2', '', 'Choose palette', 'box')}</div>
      ${range('layer.level', l.level, 'Intensity')}
      ${btn('fixtureTime', 'Rows3', 'Time these fixtures', 'Edit incoming cue timing for every fixture in this layer', 'box')}
      ${canMark || l.focusPath ? btn('paths', 'ChartSpline', l.focusPath ? 'Focus path · ' + l.focusPath.keys.length + ' keys' + (l.focusPath.active ? '' : ' · Off') : 'Draw focus path', 'Draw or direct movement between stage marks', 'box') : ''}
      ${canMark ? btn('fixtureMark', 'Spotlight', 'Move in black', 'Prepare these fixtures while dark', 'box') : ''}
      ${l.effect !== 'solid' ? range('layer.speed', l.speed, 'Speed', 4, '×', 0, 0.05) + range('layer.spread', l.spread, 'Spread') : ''}
      <div class="labelrow">Blend mode ${select('layer.blend', blends, l.blend, 'Blend mode')}</div>
    </div>
    <details class="optics" ${(l.movement && l.movement !== 'auto') || l.gobo || l.zoom || l.strobe || l.panSpin !== undefined || l.tiltSpin !== undefined || l.focusDistance !== undefined || l.iris !== undefined || l.frost !== undefined || l.framing ? 'open' : ''}>
      <summary>${icon('Spotlight')} Movement & optics</summary>
      <div class="props">
        <small>${l.focusPath?.active ? 'Focus path is active. Disable it in Focus paths to use regular movement.' : 'House paths preview audience beams. DMX holds the rig focus.'}</small>
        ${field('Path', select('layer.movement', moves, l.movement ?? 'auto', 'Movement path'))}
        ${range('layer.travel', l.travel ?? 0.65, 'Travel')}
        ${range('layer.phase', l.phase ?? 0.55, 'Phase spread')}
        <div class="pair">${field('Pattern', select('layer.gobo', { inherit: 'Use rig', ...patterns }, l.gobo ?? 'inherit', 'Preview gobo'))}${field('Beam angle', select('layer.zoom', { inherit: 'Use rig', ...(l.zoom ? { [l.zoom]: l.zoom + '°' } : {}), 0.5: '0.5° · Laser', 0.6: '0.6° · Cobra', 1.5: '1.5° · Pencil', 3: '3° · Beam', 6: '6°', 10: '10°', 15: '15°', 20: '20°', 30: '30°', 45: '45°', 60: '60° · Wash' }, l.zoom ?? 'inherit', 'Zoom angle'))}</div>
        ${field('Strobe / Shutter', select('strobe.mode', { inherit: 'Inherit', ...strobeModes }, l.strobe?.mode ?? 'inherit', 'Strobe mode'))}
        ${l.strobe && l.strobe.mode !== 'open' ? `${range('strobe.rate', l.strobe.rate, 'Strobe rate', 25, ' Hz', 0.5, 0.5)}${range('strobe.duty', l.strobe.duty ?? 0.28, 'Pulse width', 0.95, '%', 0.04, 0.02)}` : ''}
        ${l.strobe ? range('strobe.tube', l.strobe.tube ?? 0, 'Hybrid strobe tube') : ''}
        ${spinControl(l, 'panSpin', '360° pan spin')}
        ${spinControl(l, 'tiltSpin', '360° tilt spin')}
        <small>Inherit uses lower layers or fixture settings. Stop overrides spin on this axis.</small>
        ${beamInspector(fixtures, l)}
        <small>Patterns are visual guides. Physical wheels use the reviewed channel map.</small>
      </div>
    </details>
    <div class="props modulation">
      <div class="labelrow"><h3>${icon('AudioLines')}Music mapping</h3><div id="vu" aria-label="Audio spectrum">${'<i></i>'.repeat(15)}</div></div>
      <div class="labelrow">Source ${select('layer.signal', signals, l.signal, 'Audio mapping source')}</div>
      ${l.signal !== 'off' ? range('layer.amount', l.amount, 'Response') : ''}
    </div>
    <div class="props foot">${btn('moveUp', 'ArrowUp', '', 'Move layer up', '', idx === 0 ? 'disabled' : '')}
      ${btn('moveDown', 'ArrowDown', '', 'Move layer down', '', idx === c.layers.length - 1 ? 'disabled' : '')}
      ${btn('duplicateLayer', 'Copy', 'Duplicate')}${btn('removeLayer', 'Trash2', '', 'Delete layer', '', c.layers.length === 1 ? 'disabled' : '')}</div>`;
}

// Keep the displayed value within the HTML bounds even when rounding the
// shortest possible sweep to a readable number of significant figures.
function displaySweep(travel: readonly [number, number], rate: number) {
  const time = +fullSweep(travel, rate).toPrecision(6);
  return String(Math.max(fullSweep(travel, 3600), Math.min(fullSweep(travel, 0.01), time)));
}

export function motorTiming(f: Fixture, fixtures: Fixture[]) {
  const axes = rateAxes(f);
  const measure = (key: keyof MotorRates, label: string) => {
    const settle = key === 'settleSeconds';
    return field(label, `<input type="number" id="motor-${key}" aria-label="${label}" min="${settle ? 0 : 0.01}" max="${settle ? 60 : 3600}" step="any" inputmode="decimal" value="${f[key] ?? ''}" placeholder="Unset">`);
  };
  const options: Record<string, string> = { one: f.name + ' only' };
  const group = motorTargets(fixtures, f, 'group').length;
  const rig = motorTargets(fixtures, f, 'rig').length;
  if (group > 1) options.group = 'Matching in ' + groups[f.group] + ' (' + group + ')';
  if (rig > group) options.rig = 'Matching across rig (' + rig + ')';
  const travel = zoomTravel(f);
  const movement = axes.pan || axes.tilt || f.panRate !== undefined || f.tiltRate !== undefined || f.settleSeconds !== undefined;
  const lens = travel ? `<h3>Lens travel · ${Math.min(...travel)}–${Math.max(...travel)}°</h3>
    <div class="pair">
      ${measure('zoomRate', 'Zoom limit (°/s)')}
      ${field('Full sweep (s)', `<input id="motor-sweep" aria-label="Full sweep (s)" type="number" min="${fullSweep(travel, 3600)}" max="${fullSweep(travel, 0.01)}" step="any" inputmode="decimal" value="${f.zoomRate ? displaySweep(travel, f.zoomRate) : ''}" placeholder="Unset">`)}
    </div>
    <small>Enter speed or full sweep time. The resulting average speed limits zoom in preview and output. Verify travel on the fixture.</small>` : '';
  return `${movement ? `<p>Use measured pan and tilt speeds for rehearsal estimates.</p>
    <div class="${axes.pan && axes.tilt ? 'trio' : 'pair'}">
    ${axes.pan || f.panRate !== undefined ? measure('panRate', 'Pan °/s') : ''}
    ${axes.tilt || f.tiltRate !== undefined ? measure('tiltRate', 'Tilt °/s') : ''}
    ${measure('settleSeconds', 'Settle (s)')}</div>` : ''}
    ${lens}
    ${field('Apply to', select('motorScope', options, 'one', 'Motor timing selection'))}
    <small>Blank fields keep existing values.${rig > 1 ? ' Matching modes include muted fixtures.' : ''}${!f.personality && rig > 1 ? ' Check that generic fixtures are the same model before applying as a group.' : ''}</small>
    ${f.zoomRate !== undefined ? btn('motorZoomClear','RotateCcw','Clear zoom limit only','Clear zoom limit only','box') : ''}
    <div class="pair">${btn('motorClear', 'RotateCcw', 'Clear all timing', 'Clear all timing', 'box') + btn('motorApply', 'Check', 'Apply timing', 'Apply timing', 'primary')}</div>`;
}

/** Keep the exploratory sweep time local. Only the rate is saved. */
export function linkZoomSweep(dialog: HTMLDialogElement, f: Fixture) {
  const travel = zoomTravel(f);
  const rate = dialog.querySelector<HTMLInputElement>('#motor-zoomRate');
  const sweep = dialog.querySelector<HTMLInputElement>('#motor-sweep');
  if (!travel || !rate || !sweep) return;
  rate.oninput = () => {
    sweep.value = rate.value && rate.validity.valid ? displaySweep(travel, rate.valueAsNumber) : '';
  };
  sweep.oninput = () => {
    rate.value = sweep.value && sweep.validity.valid ? String(+fullSweep(travel, sweep.valueAsNumber).toPrecision(12)) : '';
  };
}

function pixelSelector(f: Fixture, show?: Show) {
  const bank = physicalBank(f);
  if (!bank || !show) return '';
  const inputs = sourceFeeds(show).filter(x => x.looks || f.pixelFeed === x.bank);
  if (!inputs.length && !f.pixelFeed) return '';
  const values = {
    auto: 'Follow group · ' + feedName(bank),
    layers: 'Layers only',
    ...Object.fromEntries(inputs.map(x => [x.bank,feedName(x.bank)])),
  };
  return field('Pixel feed',select('fixture.pixelFeed',values,f.pixelFeed ?? 'auto','Pixel feed for all cues'));
}

export function fixturePanel(f: Fixture, c: Cue, show?: Show) {
  const aim = Object.hasOwn(c.focus, f.id) ? c.focus[f.id] : f;
  const axes = rateAxes(f);
  const beam = f.kind === 'moving_head' || f.kind === 'spot';
  const fieldN = (key: keyof Fixture, label: string, min = 0, max = 1, step = 0.001) =>
    field(label, input('fixture.' + key, f[key] as number, label, min, max, step));
  return `<div class="bar inspector-tools"><h2>${icon(kindIcons[f.kind])}Fixture</h2>${btn('clearFixture', 'X', '', 'Back to layer')}</div>
    <div class="props">
      <div class="heading">${input('fixture.name', f.name, 'Fixture name')}</div>
      <div class="pair">${field('Type', select('fixture.kind', kinds, f.kind, 'Fixture type'))}${field('Group', select('fixture.group', groups, f.group, 'Fixture group'))}</div>
      ${pixelSelector(f,show)}
      <div class="trio">${fieldN('x', 'Left') + fieldN('y', 'Top') + fieldN('depth', 'Depth')}</div>
      ${beam ? '' : `<div class="trio">${fieldN('width', 'Width', 0.001) + fieldN('height', 'Height', 0.001) + fieldN('rotation', 'Rotate °', -180, 180, 1)}</div>`}
      ${f.kind === 'strip' && !f.personality ? field('Strip optics', select('fixture.optic', { none: 'Pixels only', batten: 'Tilting batten', hybrid: 'Hybrid panel' }, f.optic ?? 'none', 'Strip optics')) : ''}
      <small>Positions and sizes are fractions of the venue. Drag in Plot to move.</small>
      ${
        f.optic === 'hybrid'
          ? `<h3>${icon('Scan')}Panel angle</h3>
      ${range('fixture.tilt', f.tilt, 'Rig tilt', 90, '°', -90, 1)}
      <small>${f.personality?.channels.some((ch) => ch.role === 'tilt') ? 'Controls the motor. Applies across all cues.' : 'Visual tilt only. This patch has no tilt motor.'}</small>`
          : beam || f.optic
            ? `<h3>${icon('Scan')}Focus</h3>
      ${range('aim.pan', aim.pan, 'Pan', 180, '°', -180, 1)}
      ${range('aim.tilt', aim.tilt, 'Tilt', 90, '°', -90, 1)}
      ${btn('focusPoint', 'Scan', 'Aim at point', 'Focus this fixture or its group by stage coordinates', 'box')}
      ${range('fixture.zoom', f.zoom ?? (f.kind === 'spot' ? 20 : 9), 'Beam angle', 60, '°', 2, 1)}
      ${range('fixture.focusDistance', f.focusDistance ?? 0.5, 'Lens focus')}
      ${beamInspector([f])}
      ${field('Preview pattern', select('fixture.gobo', patterns, f.gobo ?? 'open', 'Fixture gobo'))}
      ${btn('focus', aim === f ? 'Save' : 'RotateCcw', aim === f ? 'Store in ' + c.name : 'Use rig focus', 'Toggle per-cue focus', 'box')}`
            : ''
      }
      ${field('Focus notes', input('fixture.focus', f.focus, 'Focus notes'))}
      ${axes.pan || axes.tilt || canLimitZoom(f) || hasRates(f) ? btn('motorTiming', 'Gauge', 'Motor timing', 'Motor timing', 'box') : ''}
      ${hasRates(f) ? `<small>${[f.panRate !== undefined && 'Pan ' + f.panRate + '°/s', f.tiltRate !== undefined && 'Tilt ' + f.tiltRate + '°/s', f.settleSeconds !== undefined && 'Settle ' + f.settleSeconds + ' s', f.zoomRate !== undefined && 'Zoom limit ' + f.zoomRate + '°/s'].filter(Boolean).join(' · ')}</small>` : ''}
      ${btn('fixtureTime', 'Rows3', 'Fixture timing', 'Edit this fixture’s incoming cue timing', 'box')}
      ${btn('fixtureTracking', 'ListVideo', 'Cue tracking', 'Trace intensity and color across the cue list', 'box')}
      ${btn('equipment', 'SlidersHorizontal', 'Equipment', 'Inspect mapped controls, optics and cells', 'box')}
      ${markable(f) ? btn('fixtureMark', 'Spotlight', 'Move in black', 'Prepare this fixture while dark', 'box') : ''}
      ${btn('isolate', 'Layers', 'Add layer for this fixture', 'Create a layer for this fixture', 'box')}
    </div>
    <div class="props"><h3>${icon('Cable')}Patch</h3>
      ${btn('profiles', 'Settings2', f.personality ? 'Edit fixture mode' : 'Swap fixture profile', 'Edit or import a fixture mode', 'box')}
      ${f.personality ? `<small>${esc(f.personality.manufacturer)} · ${esc(f.personality.name)} · ${esc(f.personality.mode)} · ${f.personality.channels.length} ch</small>${btn('basicProfile', 'RotateCcw', 'Revert to generic', 'Use a generic profile', 'box')}` : `<div class="pair">${field('Profile', select('fixture.profile', profiles, f.profile, 'DMX profile'))}${fieldN('ledCount', 'Pixels', 1, 250000, 1)}</div>`}
      <label class="check"><input type="checkbox" data-key="fixture.enabled" ${f.enabled ? 'checked' : ''}>Enabled</label>
      <div class="pair">${fieldN('dmxUniverse', 'Universe', 1, 32768, 1)}${fieldN('dmxChannel', 'Channel', 1, 512, 1)}</div>
      <div class="row">${btn('duplicateFixture', 'Copy', 'Duplicate', 'Duplicate fixture', 'box')}${btn('removeFixture', 'Trash2', 'Delete', 'Delete fixture', 'box')}</div>
    </div>`;
}
export function patchSheet(s: Show, p: Patch, query: string, page: number) {
  const { watts, cable, circuits } = summarize(s.fixtures);
  const rows = p.rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) =>
      [
        r.fixture.name,
        r.fixture.circuit,
        groups[r.fixture.group],
        r.fixture.profile,
        r.fixture.personality?.name,
        r.fixture.personality?.manufacturer,
        r.fixture.personality?.mode,
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
    );
  const pages = Math.max(1, Math.ceil(rows.length / 100));
  page = Math.min(page, pages - 1);
  const err = p.errors[0];
  return `<div class="sheetheader">
    <div class="row"><h1>Patch</h1>${btn('addFixture', 'Plus', 'Add fixtures', '', 'box')}${btn('patchStudio', 'Grid2x2', 'Patch studio', 'U · Review channels, modes and paperwork', 'box')}${btn('tour', 'ArrowRight', 'Transfer rig', 'Map the show to a different lighting rig', 'box')}${btn('profiles', 'Settings2', 'Profiles', 'GDTF, OFL and custom fixture profiles', 'box')}${btn('auto', 'Cable', 'Auto patch', 'Readdress in order', 'box')}
    ${btn('preflight', 'Check', 'Show check', 'Show check', 'box')}${btn('venue', 'PencilRuler', 'Venue', 'Venue settings', 'box')}${btn('files', 'FileText', 'Paperwork', 'Import, export and print', 'box')}</div>
    <div class="metrics"><span>${p.pixels.toLocaleString()} pixels</span><span>${p.channels.toLocaleString()} channels</span><span>${p.universes.length} universes</span>
    <button data-act="circuits">${icon('Zap')}${watts.toLocaleString()} W · ${circuits.size} circuits · ${+cable.toFixed(1)} m cable ${icon('ChevronRight', 13)}</button></div>
    <div class="row wrap">${input('search', query, 'Search fixtures, groups or circuits').replace('type="text"', 'placeholder="Filter fixtures or circuits" type="search"')}
    ${isNightfallRig(s)?btn('rigModes','Cable','Touring modes','Compare Nightfall fixture modes and universe allocations','box'):''}
    ${btn('equipment','SlidersHorizontal','Equipment','Inspect capabilities, optics and channels','box')}
    <span class="${err ? 'warn' : 'ok'}">${esc(err || 'No patch conflicts')}</span>
    ${pages > 1 ? btn('prevPage', 'ChevronRight', '', 'Previous fixtures', 'reverse', page ? '' : 'disabled') + `${page + 1} / ${pages}` + btn('nextPage', 'ChevronRight', '', 'Next fixtures', '', page >= pages - 1 ? 'disabled' : '') : ''}</div>
    </div>
    <div class="table" tabindex="0" role="region" aria-label="Scrollable fixture patch" data-page="${page}"><table aria-label="Fixture patch"><thead><tr>${['#', 'Fixture', 'Group', 'Profile', 'Pixels', 'Universe', 'Channel', 'End', 'Circuit', 'Watts', 'Cable (m)', 'Focus notes'].map((t) => `<th>${t}</th>`).join('')}</tr></thead>
    <tbody>${rows
      .slice(page * 100, page * 100 + 100)
      .map(({ r, i }) => {
        const f = r.fixture,
          k = 'patch.' + i + '.';
        const col = (key: keyof Fixture, min = 0, max = 100000, step = 1) =>
          `<td>${input(k + key, f[key] as number | string, f.name + ' ' + key, min, max, step)}</td>`;
        return `<tr class="${r.errors.length ? 'bad' : ''}" title="${esc(r.errors.join(' '))}">
      <td>${btn('fixture:' + i, 'PencilRuler', String(i + 1), 'Edit ' + f.name + ' in Design')}</td>${col('name')}<td>${select(k + 'group', groups, f.group, 'Group')}</td><td><div class="row">${f.personality ? '' : select(k + 'profile', profiles, f.profile, 'Profile')}${btn('profiles:' + i, 'Settings2', f.personality ? f.personality.name + ' · ' + f.personality.mode : '', 'Profile for ' + f.name, 'profile-link')}</div></td>${f.personality ? `<td>${f.ledCount} ${btn('toggleFixture:' + i, f.enabled ? 'Eye' : 'EyeOff', '', f.enabled ? 'Mute' : 'Enable')}</td>` : col('ledCount', 1, 250000)}${col('dmxUniverse', 1, 32768)}${col('dmxChannel', 1, 512)}<td>${r.endUniverse}.${r.endChannel}</td>${col('circuit')}${col('watts', 0, 100000, 0.01)}${col('cable', 0, 100000, 0.01)}${col('focus')}</tr>`;
      })
      .join('')}</tbody></table>${rows.length ? '' : '<p>No matching fixtures.</p>'}</div>`;
}
export function cueSheet(s: Show, index: number) {
  const heads = s.fixtures.some(markable);
  return `<div class="sheetheader"><div class="row"><h1>Cue list</h1>${btn('addCue', 'Plus', 'Record cue', 'Record a copy at the playhead', 'primary')}
    ${btn('balance', 'Gauge', 'Cue balance', 'Adjust colors and brightness by zone · M', 'box')}${btn('refine', 'Sparkles', 'Refine', 'Refine lighting', 'box')}${btn('conduct', 'Music2', 'Show Director', 'Generate from a song', 'box')}${btn('director', 'Sparkles', 'Auto arrange', 'Create cues using the offline director', 'box')}${btn('cueCsv', 'Download', 'Cue sheet', 'Export cue list CSV', 'box')}</div>
    <div class="row"><p>Select a cue to rehearse it. Times are in seconds.</p>
    ${btn('programSources:cue','History','Sources','Inspect cue and layer authorship and protect edits','box')}
    ${btn('programmer','Grid2x2','Programmer','Select a grid and design linked steps and cue recipes','box',s.fixtures.length?'':'disabled')}
    ${btn('tracking','Rows3','Tracking','Track level, color, position, beam and individual cells across cues','box',s.fixtures.length?'':'disabled')}
    ${btn('equipment:score','ChartSpline','Production score','Direct lighting, pixels and simulated FX together','box')}
    ${btn('trackingDemo','ListMusic','Practice show','Open a separate Nightfall tracking example','box')}</div></div>
    <div class="table" tabindex="0" role="region" aria-label="Scrollable cue list"><table class="cues" aria-label="Cue list"><thead><tr>${['Cue', 'Name', 'Look', 'Start (s)', 'Fade (s)', 'Live trigger', 'Focus', 'Operator / followspot notes', ''].map((s) => `<th>${s}</th>`).join('')}</tr></thead>
    <tbody>${s.cues
      .map(
        (
          c,
          i,
        ) => `<tr data-cue="${i}" class="${index === i ? 'selected' : ''}"><td>${btn('cue:' + i, 'Play', callLabel(c,i), 'Recall ' + c.name)}</td>
      <td>${input('cue.' + i + '.name', c.name, 'Cue name')}</td>
      <td><button data-act="editCue:${i}" aria-label="Edit look for cue ${esc(callLabel(c, i))} · ${esc(c.name)}" title="Hold this cue and edit its layers in Design"><i style="background:${cueColor(c)}"></i>Edit look · ${c.layers.length} layer${c.layers.length === 1 ? '' : 's'} ${icon('SquarePen', 13)}</button></td>
      <td title="${c.time} s">${i ? input('cue.' + i + '.time', Number(c.time.toFixed(3)), 'Start time', 0, s.duration, 0.001) : '0.00'}</td>
      <td title="${c.fade} s"><div class="tm-cue-field">${input('cue.' + i + '.fade', Number(c.fade.toFixed(3)), 'Fade', 0, 120, 0.001)}${btn('timing:' + i, 'Rows3', '', c.transition ? 'Edit split timing · I' : 'Cue timing · I', c.transition ? 'tm-split' : '')}</div></td>
      <td>${btn('stackEdit:' + i, null, i ? triggerLabel(c.trigger) : 'GO', 'Edit Live trigger', 'box')}</td>
      <td>${Object.keys(c.focus).length} stored${heads ? btn('marks:' + i, 'Spotlight', c.marks ? Object.keys(c.marks).length + ' marks' : '', 'Move in black · ' + c.name, 'box') : ''}
      ${c.tracking ? btn('tracking:'+i,'Rows3',Object.keys(c.tracking).length+' tracked','Review tracking · '+c.name,'box'):''}</td>
      <td><textarea rows="2" data-key="cue.${i}.notes" aria-label="Operator notes" maxlength="4000">${esc(c.notes)}</textarea></td>
      <td>${btn('deleteCue:' + i, 'Trash2', '', 'Delete ' + c.name, '', s.cues.length === 1 ? 'disabled' : '')}</td></tr>`,
      )
      .join('')}</tbody></table></div>`;
}

export function busk(s: Show, looks: LiveLooks) {
  const l = looks.current;
  const options = Object.fromEntries(
    roles.filter((r) => s.fixtures.some((f) => f.group === r)).map((g) => [g, groups[g]]),
  );
  return `<div class="labelrow"><h3>${icon('SlidersHorizontal')}Live looks</h3>
  ${btn('releaseAll', 'RotateCcw', 'Release' + (looks.count ? ' · ' + looks.count : ''), 'Release all live looks', 'text', !looks.count ? 'disabled' : '')}</div>
  ${select('busk.target', { all: 'Full rig', ...options }, looks.target, 'Live target')}
  <div class="busk-swatches">${buskColors
    .map((i) => {
      const p = palettes[i];
      const active = looks.on && p.colors.join() === l.colors.join();
      return `<button aria-label="${esc(p.name)}" title="${esc(p.name)}" aria-pressed="${active}" data-act="buskColor:${i}" style="background:linear-gradient(120deg,${p.colors.join(',')})"></button>`;
    })
    .join('')}</div>
  <small>House paths are preview only. DMX holds rig focus.</small>
  <div class="pair">${field('Pattern', select('busk.effect', buskEffects, l.effect, 'Live pattern'))}${field('Path', select('busk.movement', moves, l.movement ?? 'auto', 'Live path'))}</div>
  ${range('busk.speed', l.speed, 'Speed', 4, '×', 0, 0.05)}
  ${range('busk.level', l.level, 'Intensity')}
  <div class="row">${btn('releaseLook', 'X', 'Clear', 'Release selected live look', 'box', looks.on ? '' : 'disabled')}${btn('recordLook', 'Save', 'Store', 'Store live looks in current cue', 'box', looks.count ? '' : 'disabled')}</div>`;
}
export function live(
  s: Show,
  index: number,
  solo: StageGroupRole | undefined,
  launch: Launch,
  looks: LiveLooks,
) {
  const pads = s.cues
    .map(
      (c, i) =>
        `<button class="pad ${index === i ? 'selected' : ''}" data-cue="${i}" data-act="go:${i}" style="--ink:${cueColor(c)}"><small>${callLabel(c,i)} · ${clock(c.time)}</small>${esc(c.name)}</button>`,
    )
    .join('');
  const faders = roles
    .filter((r) => s.fixtures.some((f) => f.group === r))
    .map(
      (r) =>
        `<div class="fader">${range('levels.' + r, s.levels[r], groups[r])}${btn('solo:' + r, 'Headphones', '', 'Solo ' + groups[r], solo === r ? 'active' : '')}</div>`,
    )
    .join('');
  return {
    left: `<div class="bar"><h2>${icon('ListVideo')}Playback</h2>${btn('preflight', 'Check', 'Show check', 'Show check', 'revise')}</div><div class="props"><div class="row">
    ${btn('back', 'SkipBack', '', 'Previous cue', 'box')}${btn('next', 'Play', 'Go', 'Go to next cue', 'primary go')}</div>
    ${btn('stackStart', 'ListVideo', 'Cue stack', 'Wait for GO or use automatic triggers', 'box')}${field('Launch cues', select('launch', launchModes, launch, 'Launch cues'))}<small>GO holds a cue. Use Follow to resume timed playback.</small><button class="box" id="pb-view" data-act="playbackToggle">Show timeline</button><div class="pads">${pads}</div></div><div class="props" id="busk">${busk(s, looks)}</div>`,
    right: `<div class="bar"><h2>${icon('SlidersHorizontal')}Group levels</h2>${btn('resetLevels', 'RotateCcw', '', 'Reset group levels')}</div><div class="props">${btn('signals', 'AudioWaveform', 'Signals', 'Preview touch, MIDI, OSC and music routes', 'box')}${faders}</div>
      <div class="props">${btn('palettes', 'Layers', 'Shared palettes', 'Shared palettes (P)', 'box')}<h3>${icon('Music2')}Now playing</h3><strong id="liveCue"></strong><p id="liveNotes"></p>
      ${btn('media', 'Clapperboard', 'Pixel mapping', 'Video or image overlay', 'box')}
      ${btn('monitor', 'Monitor', 'Cue monitor', 'Open a second window for operators', 'box')}
      ${btn('midi', 'Keyboard', 'MIDI input', 'Map MIDI keyboard and faders', 'box')}
      ${btn('ltc', 'AudioWaveform', 'LTC input', 'Follow line-level audio timecode', 'box')}</div>`,
  };
}
