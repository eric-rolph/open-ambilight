import { groups, patterns, type Cue, type Show } from './model';
import { attributeSource } from './attributeSource';
import { editTrackingRange, sameInstruction } from './trackingRange';
import { equipment } from './equipment';
import { isNative, nativeLanes, nativeLabel, nativeMap, type NativeLane } from './nativeFrame';
import { activeBlades } from './bladeCalibration';
import { isWheel, isPrism, goboSlots, driveWidth, wheelMotion, splitWheel } from './goboSlots';
import { isVl, vlNames, vlSelector } from './vlOptics';
import {
  attributeLabel,
  cellAttribute,
  describeMove,
  editTracking,
  instruction,
  protectInstruction,
  rowAttributes,
  traceFixture,
  trackedSource,
  trackingBounds,
  trackingIssue,
  trackLabel,
  type Attribute,
  type Instruction,
  type Operation,
  type Trace,
} from './tracking';
import { clock, dialog, esc, icon, open, pad } from './ui';
import './trackingPanel.css';

const help = {
  track: 'Carry the new value forward until the next stored instruction.',
  only: 'Change this cue. Restore its previous value in the next cue unless that cue has its own move.',
  block: 'Store the current value here. Earlier edits will stop at this cue.',
  release: 'Return this attribute to the animated layers until the next move.',
  clear: 'Remove this instruction and inherit the preceding cue again.',
};
const modeNames = { track: 'Track', only: 'Cue only', block: 'Block', release: 'Release', clear: 'Clear' };
const banks = {
  light: ['Light', 'Sun'],
  position: ['Position', 'Move'],
  beam: ['Beam', 'Aperture'],
  aperture: ['Iris & frost', 'Aperture'],
  wheels: ['Wheels', 'Disc3'],
  prisms: ['Prisms', 'Aperture'],
  blades: ['Blades', 'Maximize'],
  emitters: ['Emitters', 'Grid3x3'],
} as const;
type Bank = keyof typeof banks;
function pair(bank: Bank, n: number, blade: NativeLane, second = false): [Attribute, Attribute] {
  switch (bank) {
    case 'light': return ['level', 'color'];
    case 'position': return ['pan', 'tilt'];
    case 'beam': return ['zoom', 'gobo'];
    case 'aperture': return ['iris', 'frost'];
    case 'wheels': return ['fixedGobo', second ? 'secondGobo' : 'indexedGobo'];
    case 'prisms': return ['prism1', 'prism2'];
    case 'blades': return [blade, 'moduleturn'];
    case 'emitters': return [cellAttribute(n, 'level'), cellAttribute(n, 'color')];
  }
}
const isColor = (attr: Attribute) => attr === 'color' || attr.endsWith(':color');
const isLevel = (attr: Attribute) => attr === 'level' || attr.endsWith(':level');
const isAperture = (attr: Attribute) => attr === 'iris' || attr === 'frost';
const isPercent = (attr: Attribute) => isLevel(attr) || isNative(attr) || isAperture(attr);
const isAngle = (attr: Attribute) => attr === 'pan' || attr === 'tilt' || attr === 'zoom';
const lane = (attr: Attribute) => '[data-t-lane="' + attr + '"]';
type Pattern = keyof typeof patterns;
const plates: Record<Pattern, string> = {
  open: '<circle cx="12" cy="12" r="9"/>',
  iris: '<circle cx="12" cy="12" r="4"/>',
  prism: '<circle cx="12" cy="6" r="4"/><circle cx="7" cy="15" r="4"/><circle cx="17" cy="15" r="4"/>',
  bars: '<path d="M4 8h16v2H4zm-1 4h18v2H3zm2 4h14v2H5z" transform="rotate(-40 12 12)"/>',
  petals: [0,60,120,180,240,300].map(a => `<ellipse cx="12" cy="6" rx="2" ry="3.8" transform="rotate(${a} 12 12)"/>`).join(''),
  dots: [0,45,90,135,180,225,270,315].map(a => `<circle cx="12" cy="5" r="1.6" transform="rotate(${a} 12 12)"/>`).join('') + '<circle cx="12" cy="12" r="2"/>',
};
const field = <T extends HTMLElement = HTMLElement>(key: string) => dialog.querySelector<T>('#tk-' + key)!;
const input = (key: string) => field<HTMLInputElement>(key);
const btn = (key: string) => field<HTMLButtonElement>(key);
function storedDescription(move: Instruction, attr: Attribute) {
  const description = describeMove(move, attr);
  if (move.value !== null) return description;
  const placeholder = trackLabel(move, attr);
  return move.kind === 'move' ? description.replace(placeholder + ' · ', '')
    : description.replace(placeholder, 'Released');
}
function cell(t: Trace | undefined, index: number, attr: Attribute, num: (i: number) => string, issue?: string, fallback?: string) {
  if (issue) return `<button type="button" class="tk-cell" data-t-lane="${attr}" title="${esc(issue)}" disabled>—</button>`;
  const local = t?.index === index;
  const label = !t
    ? ''
    : !local
      ? num(t.index)
      : t.kind === 'restore'
        ? 'Restore'
        : t.kind === 'block'
          ? 'Block'
          : t.value === null
            ? 'Release'
            : 'Move';
  const color = isColor(attr) && typeof t?.value === 'string' ? `<i style="background:${esc(t.value)}"></i>` : '';
  const bar = (isLevel(attr) || isAperture(attr)) && typeof t?.value === 'number' ? `<b style="width:${t.value * 100}%"></b>` : '';
  const name = trackLabel(t, attr);
  const resolved = t?.value == null && fallback ? fallback : name;
  const tip = t ? num(t.index) + ' · ' + describeMove(t, attr).replace(name, resolved) +
    (t.transfers?.length ? ' · Transfer history available' : '') : 'No stored value';
  const value = esc(resolved);
  return `<button type="button" class="tk-cell ${local ? 'tk-stored' : t ? 'tk-carry' : ''}" data-t-lane="${attr}" title="${esc(tip)}"
    aria-label="${num(index)} ${attributeLabel(attr)} ${value} · ${esc(tip)}">${bar}${color}${value}
    <small>${!local && t ? '↳ ' : ''}${label}</small>${t?.protected ? icon('LockKeyhole', 11) : ''}</button>`;
}

export function openTracking(
  show: Show,
  initial: number,
  fixtureId: string | undefined,
  save: (cues: Cue[], index: number) => void,
  scope?: string,
) {
  if (!show.fixtures.length) throw Error('Add a fixture before opening Tracking.');
  if (!show.cues[initial]) throw Error(scope ? 'Select a playback step first.' : 'Select a cue first.');
  const num = (i: number) => (scope ? 'S' : 'Q') + pad(i + 1);
  const wording = (s: string) => scope ? s.replaceAll('cue', 'step').replaceAll('Cue', 'Step') : s;
  let bank: Bank = 'light', emitter = 1, pattern: Pattern = 'open';
  let second = false;
  let blade: NativeLane = 'blade1a';
  const explain = (k: Operation) => k === 'release' && bank === 'emitters'
    ? 'Return this cell to the fixture value until its next move.'
    : k === 'release' && scope
    ? 'Let go of this attribute until the next move on this playback.'
    : k === 'release' && (bank === 'wheels' || bank === 'prisms')
    ? 'Return to the patched wheel setting until the next move.'
    : k === 'release' && bank === 'blades'
    ? 'Return this motor to its open or centered position.'
    : wording(help[k]);
  const choices = (Object.keys(help) as Operation[])
    .map((k) => `<button type="button" data-t-op="${k}" title="${explain(k)}">${wording(modeNames[k])}</button>`)
    .join('');
  let selectedSlot: string | undefined;
  const draft: Cue[][] = [show.cues];
  const current = () => draft[draft.length - 1];
  let index = initial,
    fixture = Math.max(
      0,
      show.fixtures.findIndex((f) => f.id === fixtureId),
    );
  let attr: Attribute = 'level',
    op: Operation = 'track',
    dirty = false,
    proposed: Cue[] | undefined;
  let first = true;
  const unit = () => show.fixtures[fixture];
  const id = () => unit().id;
  const lanes = () => pair(bank, emitter, blade, second);
  const source = () => trackedSource(current(), index, id(), attr);
  const fixtureNames = show.fixtures.map(
    (f, i) => `${i + 1} · ${f.name} · ${groups[f.group]}${f.enabled ? '' : ' · Disabled'}`,
  );
  open(
    scope ? 'Playback tracking' : 'Cue tracking',
    `<div id="tk">
    ${scope ? `<div class="tk-scope">${icon('Layers',14)} ${esc(scope)}</div>` : ''}
    <div class="tk-pick">
      <label>Fixture<select id="tk-fixture" aria-label="Fixture"></select></label>
      <label>Find<input id="tk-find" type="search" placeholder="Number or name" autocomplete="off"></label>
      <label class="tk-check"><input id="tk-used" type="checkbox">With moves</label>
    </div>
    <div class="tk-browse">
      <div id="tk-banks" role="group" aria-label="Attribute family">
        ${Object.entries(banks).map(([id, [label, glyph]]) => `<button type="button" data-t-bank="${id}">${icon(glyph,14)}${label}</button>`).join('')}
      </div>
      <div id="tk-hardware"></div>
    </div>
    <div id="tk-rotor" hidden><label>Rotating wheel<select id="tk-rotating" aria-label="Rotating gobo wheel"><option value="1">Gobo 1</option><option value="2">Gobo 2</option></select></label></div>
    <div id="tk-blades" hidden>
      <label>Motor<select id="tk-blade" aria-label="Native blade end"></select></label>
      <small id="tk-blade-fit"></small>
    </div>
    <div id="tk-cells" hidden>
      <label for="tk-cell">Cell</label>
      <button type="button" id="tk-prev" aria-label="Previous cell">${icon('ArrowLeft',15)}</button>
      <input id="tk-cell" type="number" min="1" step="1">
      <button type="button" id="tk-next" aria-label="Next cell">${icon('ArrowRight',15)}</button>
      <span id="tk-size"></span>
      <select id="tk-written" aria-label="Jump to programmed cell"></select>
    </div>
    <div class="tk-grid">
      <div class="tk-left">
        <div id="tk-head" class="tk-head tk-line"></div>
        <div id="tk-table" aria-label="${scope ? 'Playback steps' : 'Main cue list'}"></div>
        <div class="tk-key"><span>● Stored</span><span>↳ Inherited</span><span>${icon('LockKeyhole', 12)} Protected</span></div>
      </div>
      <div class="tk-right" id="tk-editor">
        <h3 id="tk-title"></h3>
        <div class="tk-tabs"><button type="button"></button><button type="button"></button></div>
        <div id="tk-origin"></div>
        <details id="tk-transfers" hidden>
          <summary id="tk-transfer-label"></summary>
          <div id="tk-transfer-list" role="region" aria-labelledby="tk-transfer-label"></div>
        </details>
        <details id="tk-trace">
          <summary><span id="tk-trace-label"></span></summary>
          <div id="tk-history"></div>
        </details>
        <div id="tk-ops">${choices}</div>
        <p id="tk-explain"></p>
        <div id="tk-level" class="tk-value">
          <input aria-label="Fixture intensity" id="tk-fader" type="range" min="0" max="100" step="0.1">
          <input aria-label="Level percent" id="tk-percent" type="number" min="0" max="100" step="0.0001"><span>%</span>
        </div>
        <div id="tk-color" class="tk-value">
          <input aria-label="Color picker" type="color" id="tk-picker">
          <input aria-label="RGB hex" id="tk-hex" type="text" maxlength="7" spellcheck="false">
        </div>
        <div id="tk-angle" class="tk-value">
          <input id="tk-angle-slider" type="range" step="0.1">
          <input id="tk-degrees" type="number" step="any"><span>°</span>
        </div>
        <div id="tk-gobo" role="group" aria-label="Gobo preview">
          ${(Object.keys(patterns) as Pattern[]).map(k => `<button type="button" data-t-gobo="${k}"><svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true" fill="currentColor">${plates[k]}</svg>${patterns[k]}</button>`).join('')}
        </div>
        <div id="tk-wheel-note" hidden>${icon('Disc3', 16)}<span>Physical wheel · These slots move the wheel when output is enabled. Preview artwork is separate under Beam.</span></div>
        <div id="tk-wheel" role="group" aria-label="Factory wheel slots" hidden></div>
        <div id="tk-spin" class="tk-value" hidden>
          <select id="tk-direction" aria-label="Gobo motion">
            <option value="index">Index</option><option value="forward">Forward</option><option value="reverse">Reverse</option>
          </select>
          <input aria-label="Gobo index travel or speed percent" id="tk-rate" type="number" min="0" max="100" step="1" value="0"><span>%</span>
        </div>
        <p id="tk-hint"></p>
        <div id="tk-range">
          <label class="tk-check"><input type="checkbox" id="tk-multi">Apply to a range</label>
          <div id="tk-selection" hidden>
            <label>Fixtures<input type="text" id="tk-units" maxlength="42000" placeholder="1-8, 12" autocomplete="off"></label>
            <label id="tk-cell-range">Cells<input type="text" id="tk-numbers" maxlength="42000" placeholder="1-8, 12" autocomplete="off"></label>
            <label id="tk-fan"><span></span><input type="number" id="tk-end" step="any" placeholder="Same"></label>
            <small id="tk-order"></small>
          </div>
        </div>
        <label class="tk-check" id="tk-guard"><input id="tk-protect" type="checkbox">Protect from AI edits</label>
        <div id="tk-impact" role="status"></div>
      </div>
    </div>
    <div class="tk-foot">
      <button type="button" id="tk-stage" class="box">${icon('Plus', 14)} Add to draft</button>
      <button type="button" id="tk-back">${icon('Undo2', 14)} Undo draft</button>
      <span id="tk-count"></span>
      <button type="button" data-act="close">Cancel</button>
      <button type="button" class="primary" id="tk-save">Apply change</button>
    </div>
  </div>`,
  );
  dialog.classList.add('tracking-panel');
  const host = field('table'),
    filter = input('find'),
    picker = field<HTMLSelectElement>('fixture');
  const lock = input('protect');
  const multi = input('multi');
  const ops = dialog.querySelectorAll<HTMLButtonElement>('[data-t-op]');
  const tabs = dialog.querySelectorAll<HTMLButtonElement>('.tk-tabs button');
  const bankButtons = dialog.querySelectorAll<HTMLButtonElement>('[data-t-bank]');
  const gobos = dialog.querySelectorAll<HTMLButtonElement>('[data-t-gobo]');
  const written = field<HTMLSelectElement>('written');
  function keepPending() {
    if (proposed) draft.push(proposed);
    proposed = undefined;
  }
  function chooseOptions() {
    keepPending();
    const q = filter.value.trim().toLowerCase();
    const used = input('used').checked
      ? new Set(current().flatMap((c) => Object.keys(c.tracking ?? {})))
      : undefined;
    const matches = fixtureNames.flatMap((label, i) => {
      const found = !q || (/^\d+$/.test(q) ? String(i + 1) === q : label.toLowerCase().includes(q));
      return found && (!used || used.has(show.fixtures[i].id)) ? [new Option(label, String(i))] : [];
    });
    picker.replaceChildren(...matches);
    picker.disabled = !matches.length;
    if (!matches.length) picker.add(new Option('No fixtures found', ''));
    else {
      if (matches.some((option) => +option.value === fixture)) picker.value = String(fixture);
      fixture = +picker.value;
    }
    first = true;
    reset();
  }
  function browse() {
    const f = unit();
    const { cells, color } = equipment(f);
    const programmed = new Set(current().flatMap((cue) => rowAttributes(cue.tracking?.[id()])));
    const numbers = [...new Set([...programmed].filter(k => k.startsWith('cell:')).map(k => +k.split(':')[1]))].sort((a,b) => a - b);
    const available = (a: Attribute) => programmed.has(a) || !trackingIssue(f, a);
    const slot = Math.max(0, lanes().indexOf(attr));
    if (!available('secondGobo')) second = false;
    if (emitter > cells && !numbers.includes(emitter)) emitter = 1;
    for (const b of bankButtons) {
      const k = b.dataset.tBank as Bank;
      const keys = pair(k, emitter, blade);
      const used = k === 'wheels' && programmed.has('secondGobo') ? true : k === 'emitters' ? numbers.length > 0 : k === 'blades'
        ? nativeLanes.some(a => programmed.has(a)) : keys.some(a => programmed.has(a));
      b.classList.toggle('tk-has-moves', used);
      b.disabled = picker.disabled || (!used && (k === 'emitters' ? cells < 2 : !keys.some(available)));
      b.title = b.disabled
        ? k === 'emitters' ? 'Choose a multi-cell fixture.' : keys.map(a => trackingIssue(f, a)).join(' ')
        : banks[k][0] + (used ? ' · Contains moves' : '');
      if (b.disabled && k === bank) bank = 'light';
    }
    for (const b of bankButtons) b.setAttribute('aria-pressed', String(b.dataset.tBank === bank));
    field('hardware').textContent = picker.disabled ? '' : [
      f.personality ? f.personality.manufacturer + ' ' + f.personality.name : f.kind.replace('_', ' '),
      color,
      cells > 1 ? cells + ' cells' : '',
    ].filter(Boolean).join(' · ');
    field('cells').hidden = bank !== 'emitters';
    field('rotor').hidden = bank !== 'wheels' || !available('secondGobo');
    const vl = isVl(f.personality?.catalog);
    const rotor = field<HTMLSelectElement>('rotating');
    rotor.options[0].text = vl ? 'Gobo 2' : 'Gobo 1';
    rotor.options[1].text = vl ? 'VLFX animation' : 'Gobo 2';
    rotor.value = second ? '2' : '1';
    field('blades').hidden = bank !== 'blades';
    if (bank === 'blades') {
      const fit = activeBlades(f);
      field('blade-fit').textContent = fit
        ? 'Blade preview · ' + fit.source + ' · Verify orientation on the installed head.'
        : 'For projected cuts, add measurements in Equipment → Blade calibration.';
      const selector = field<HTMLSelectElement>('blade');
      selector.replaceChildren(...nativeLanes.slice(0,8).map(key => {
        const source = traceFixture(current(),id(),key)[index];
        return new Option(nativeLabel(key) + ' · ' + trackLabel(source,key), key);
      }));
      selector.value = blade;
    }
    if (bank === 'emitters') {
      input('cell').value = String(emitter);
      input('cell').max = String(cells);
      btn('prev').disabled = emitter <= 1;
      btn('next').disabled = emitter >= cells;
      field('size').textContent = 'of ' + cells;
      written.disabled = !numbers.length;
      written.replaceChildren(new Option(numbers.length ? 'Cells with moves' : 'No cells programmed', ''));
      for (const n of numbers) {
        const fields = ['level', 'color'] as const;
        const names = fields.filter(key => programmed.has(cellAttribute(n,key)));
        written.add(new Option('Cell ' + n + ' · ' + names.join(' + '), String(n)));
      }
    }
    const keys = lanes();
    attr = available(keys[slot]) ? keys[slot] : keys.find(available) ?? keys[0];
    const title = (key: Attribute) => key === 'fixedGobo' ? 'Fixed' : vl && isWheel(key) ? vlNames[key]
      : key === 'indexedGobo' ? 'Indexed'
      : isColor(key) ? 'Color' : isLevel(key) ? 'Level' : attributeLabel(key);
    tabs.forEach((b, i) => {
      const key = keys[i];
      b.dataset.tAttr = key;
      b.textContent = title(key);
      b.title = trackingIssue(f, key) ?? (vl && isWheel(key) ? vlNames[key] : attributeLabel(key));
      b.disabled = !available(key);
      b.setAttribute('aria-pressed', String(key === attr));
    });
    field('head').innerHTML = [scope ? 'Step' : 'Cue', ...keys.map(title)].map(label => `<span>${label}</span>`).join('');
  }
  function paintTable() {
    const cues = current(),
      columns = lanes().map((key, j) => ({
        key, trace: traceFixture(cues, id(), key), issue: tabs[j].disabled ? tabs[j].title : undefined,
      }));
    const parent = bank === 'emitters' ? (['level','color'] as const).map(k => traceFixture(cues, id(), k)) : undefined;
    const top = host.scrollTop;
    host.innerHTML = cues
      .map(
        (cue, i) => `<div data-t-index="${i}" class="tk-line${i === index ? ' tk-current' : ''}">
      <button type="button" class="tk-name" title="${esc(cue.name)}"><b>${pad(i + 1)}</b><span>${esc(cue.name)}<small>${clock(cue.time, true)}</small></span></button>
      ${columns.map((c, j) => {
        const row = c.trace[i], fallback = parent?.[j][i];
        const inherited = !c.issue && row?.value == null && fallback?.value != null;
        const text = inherited ? 'Fixture ' + trackLabel(fallback, j ? 'color' : 'level') : undefined;
        return cell(row, i, c.key, num, c.issue, text ?? (scope ? 'Unclaimed' : undefined));
      }).join('')}</div>`,
      )
      .join('');
    host.scrollTop = top;
    const selected = host.children[index] as HTMLElement;
    selected.querySelector(lane(attr))!.classList.add('tk-selected');
    if (
      first ||
      selected.offsetTop < host.scrollTop ||
      selected.offsetTop + selected.offsetHeight > host.scrollTop + host.clientHeight
    ) {
      host.scrollTop = selected.offsetTop - (host.clientHeight - selected.offsetHeight) / 2;
    }
    first = false;
  }
  function showTransfers(trace: ReturnType<typeof attributeSource>) {
    const panel = field('transfers'), list = field('transfer-list');
    const count = trace.transfers.reduce((n, group) => n + group.steps.length, 0);
    panel.hidden = count === 0;
    list.replaceChildren();
    if (!count) return;
    field('transfer-label').textContent = 'Transfer history (' + count + ')';
    list.tabIndex = count > 2 ? 0 : -1;
    list.scrollTop = 0;
    for (const group of trace.transfers) {
      const move = group.attribute === attr ? trace.source! : trace.parent!;
      const title = document.createElement('div');
      title.textContent = [
        attributeLabel(group.attribute),
        (group.index === index ? 'Stored at ' : 'Inherited from ') + num(group.index),
        move.kind === 'restore' ? 'Restore' : move.value === null && 'Release',
        move.protected && 'Protected',
      ].filter(Boolean).join(' · ');
      const steps = document.createElement('ol');
      for (const step of group.steps) {
        const item = document.createElement('li');
        const detail = document.createElement('small');
        detail.textContent = step.detail;
        item.append(step.route, detail);
        steps.append(item);
      }
      list.append(title, steps);
    }
  }
  function showTrace(trace: ReturnType<typeof attributeSource>) {
    const cues = current();
    const { source, parent, claim, start, fallback, effective, next, nextLane, title, contributions, notes } = trace;
    const last = (next ?? cues.length) - 1;
    const span = num(start) + (last > start ? '–' + num(last) : '');
    const detail = effective || scope ? span : source || parent ? 'Released ' + span : 'Inspect sources';
    field('trace-label').textContent = title + ' · ' + detail;
    const rows = [...contributions];
    if (parent && fallback) {
      const label = storedDescription(parent, fallback);
      rows.unshift('Fixture ' + fallback + ' · ' + num(parent.index) + ' · ' + label);
    }
    if (trace.protected && !source?.protected) rows.push('Protected by the fixture instruction.');
    if (claim) {
      const move = instruction(cues[claim.index], id(), fallback ?? attr)!;
      rows.push('Playback claim · ' + num(claim.index) + ' · ' + storedDescription(move, fallback ?? attr));
      if (claim.reclaimed !== undefined) rows.push('Stored Assert · ' + num(claim.reclaimed));
    }
    const trail = field('history');
    trail.innerHTML = '<div class="tk-source-list">' +
      rows.map(label => '<div>' + esc(label) + '</div>').join('') + '</div>' +
      notes.map(text => '<small>' + esc(text) + '</small>').join('');
    const jump = (to: number, key: Attribute, label: string) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label + ' · ' + num(to) + ' ↗';
      button.title = attributeLabel(key) + ' · ' + cues[to].name;
      button.onclick = () => {
        keepPending();
        index = to;
        if (key !== attr) bank = 'light';
        attr = key;
        reset();
        field('trace').querySelector('summary')!.focus({ preventScroll: true });
      };
      trail.append(button);
    };
    if (parent && fallback) jump(parent.index, fallback, 'Fixture ' + fallback);
    if (claim && claim.index !== effective?.index) jump(claim.index, fallback ?? attr, 'Claim');
    if (next !== undefined && nextLane) {
      const change = instruction(cues[next], id(), nextLane)!;
      const description = storedDescription(change, nextLane);
      const boundary = document.createElement('small');
      boundary.textContent = num(next) + ' · ' + attributeLabel(nextLane) + ' · ' + description;
      trail.append(boundary);
      jump(next, attr, 'Next boundary');
    } else {
      const tail = document.createElement('small');
      tail.textContent = scope ? 'No later instruction in this playback.' : 'No later tracking instruction.';
      trail.append(tail);
    }
  }
  function reset() {
    dirty = false;
    multi.checked = false;
    input('units').value = String(fixture + 1);
    input('numbers').value = String(emitter);
    input('end').value = '';
    op = 'track';
    selectedSlot = undefined;
    browse();
    const f = unit();
    const trace = attributeSource({ cues: current(), library: show.library }, index, f, attr, !!scope);
    const { source: active, parent } = trace;
    const parentKey = isColor(attr) ? 'color' : 'level';
    const startValue = active?.value ?? parent?.value;
    field('title').textContent = num(index) + ' · ' + current()[index].name + (bank === 'emitters' ? ' · Cell ' + emitter : '');
    field('origin').innerHTML = active
      ? `<button id="tk-jump" type="button" ${active.index === index ? 'disabled' : ''}>${active.index === index ? 'Stored here' : 'From ' + num(active.index) + ' ↗'}</button>
      <span>${esc(storedDescription(active, attr))}</span>`
      : bank === 'emitters' ? 'Follows the fixture'
      : scope ? 'No move on this playback' : isWheel(attr) ? 'Follows the patched wheel setting'
      : isNative(attr) ? 'At home · ' + trackLabel(undefined, attr)
      : 'No stored move';
    if (parent?.value != null)
      field('origin').append(' · Fixture ' + trackLabel(parent, parentKey) + ' from ' + num(parent.index));
    showTransfers(trace);
    showTrace(trace);
    if (active)
      btn('jump').onclick = () => {
        keepPending();
        index = active.index;
        reset();
        if (!field('transfers').hidden) field('transfer-label').focus({ preventScroll: true });
      };
    lock.checked = active?.index === index ? !!active.protected : true;
    let hint: string;
    if (isAngle(attr)) {
      const [min, max] = trackingBounds(f,attr);
      const start = Math.max(min, Math.min(max, f[attr] ?? min));
      for (const key of ['angle-slider', 'degrees']) {
        const control = input(key);
        control.min = String(min);
        control.max = String(max);
        control.value = String(active?.value ?? start);
        control.setAttribute('aria-label', attributeLabel(attr) + ' degrees' + (key === 'degrees' ? '' : ' slider'));
      }
      hint = `${min}° to ${max}° · ${attr === 'zoom' ? 'Beam angle' : 'Absolute ' + attr} on this fixture.`;
    } else if (isWheel(attr)) {
      // An inherited position is informational. Require an explicit slot
      // selection even when re-storing that same position as a new move.
      const slots = goboSlots(f, attr);
      const motion = typeof active?.value === 'string' && wheelMotion(active.value);
      const vl = isVl(f.personality?.catalog);
      const direction = field<HTMLSelectElement>('direction');
      direction.options.length = 3;
      if (vl) direction.add(new Option('Home · midpoint', 'home'));
      if (vl) direction.add(new Option('Step forward', 'stepforward'));
      if (vl) direction.add(new Option('Step reverse', 'stepreverse'));
      direction.value = motion ? (motion.stepped ? 'step' : '') + motion.kind : vl ? 'home' : 'index';
      input('rate').value = String(motion ? motion.percent : vl ? 50 : 0);
      field('wheel').innerHTML = slots.map(({value, label, byte}) =>
        `<button type="button" data-t-slot="${esc(value)}" data-t-byte="${byte}" title="${esc(label)} · DMX ${byte}"
          ${typeof active?.value === 'string' && splitWheel(active.value) === value ? 'aria-current="true"' : ''}>
          <span>${esc(label)}</span><small>DMX ${byte}</small></button>`).join('');
      hint = 'Choose a factory slot to store a move. Release returns control to ' +
        (scope ? 'the underlying look.' : 'the patch.');
    } else if (attr === 'gobo') {
      pattern = (active?.value as Pattern | undefined) ?? f.gobo ?? 'open';
      hint = 'Preview only. These patterns leave the physical wheel unchanged.' +
        (show.equipmentPreview ? ' Turn off equipment matching to see them.' : '');
    } else if (isPercent(attr)) {
      for (const key of ['fader','percent']) {
        const el = input(key);
        el.min = attr === 'moduleturn' ? '-100' : '0';
        el.setAttribute('aria-label', (isLevel(attr) ? 'Level' : attributeLabel(attr)) + ' percent' + (key === 'fader' ? ' slider' : ''));
      }
      input('fader').value = input('percent').value = String(
        typeof startValue === 'number' ? +(startValue * 100).toFixed(4) : attr === 'iris' ? 100 : isNative(attr) || attr === 'frost' ? 0 : 50,
      );
      hint = attr === 'moduleturn' ? '−100% to +100% travel · 0% centered · nominal ±' + nativeMap(f.personality)?.arc + '°'
        : attr === 'iris' ? '0% minimum aperture · 100% full diameter.'
        : attr === 'frost' ? '0% clear · 100% maximum diffusion. Indexed filters use the nearest available stop.'
        : isNative(attr) ? '0% open · 100% full travel. The opposite end has its own track.'
        : attr === 'level'
        ? 'Sets fixture brightness before masters. Individual cell moves take precedence.'
        : 'Overrides fixture level on cell ' + emitter + ' before masters.';
    } else {
      input('hex').value = input('picker').value = typeof startValue === 'string' ? startValue : '#ffb577';
      hint = attr === 'color' ? 'Keeps each cell’s brightness.' : 'Changes only cell ' + emitter + ' while preserving brightness.';
    }
    field('hint').textContent = (f.enabled ? '' : 'Fixture disabled. ') + (trackingIssue(f, attr) ?? hint);
    field('editor').hidden = picker.disabled;
    if (picker.disabled)
      host.innerHTML =
        '<p class="tk-empty" role="status">No matching fixtures. Change the search or remove the filter.</p>';
    else paintTable();
    update();
  }
  function update() {
    const active = source(),
      stored = active?.index === index;
    const unsupported = trackingIssue(unit(), attr);
    for (const b of ops) {
      const k = b.dataset.tOp as Operation;
      b.title = explain(k);
      b.setAttribute('aria-pressed', String(k === op));
      b.disabled = k === 'clear' ? !stored : !!unsupported || (k === 'block' && !active);
    }
    const usesValue = !unsupported && (op === 'only' || op === 'track');
    const fan = usesValue && (isPercent(attr) || isAngle(attr));
    field('range').hidden = !!unsupported && op !== 'clear';
    field('selection').hidden = !multi.checked;
    field('cell-range').hidden = bank !== 'emitters';
    field('fan').hidden = !fan;
    field('fan').querySelector('span')!.textContent = isAngle(attr) ? 'Fan end °' : 'Fan end %';
    field('order').textContent = 'Include the selection. Enter ranges like 1-8, 12 or 8-1.' +
      (fan ? ' Values follow the entered order' + (bank === 'emitters' ? ', cells first.' : '.') : '');
    field('level').hidden = !(usesValue && (isPercent(attr)));
    field('color').hidden = !(usesValue && isColor(attr));
    field('angle').hidden = !(usesValue && isAngle(attr));
    field('gobo').hidden = !(usesValue && attr === 'gobo');
    field('wheel-note').hidden = !isWheel(attr);
    field('wheel').hidden = !(usesValue && isWheel(attr));
    const vl = isVl(unit().personality?.catalog);
    if (isWheel(attr)) field('wheel-note').querySelector('span')!.textContent = vl && attr !== 'fixedGobo'
      ? vlNames[attr] + ' · Physical optic. Home uses the midpoint. Step selects Mega Stepping. Preview motion is approximate.'
      : isPrism(attr)
      ? 'Physical prism · Split angles are approximate. Macros run the fixture’s own sequence and aren’t simulated.'
      : 'Physical wheel · These slots move the wheel when output is enabled. Preview artwork is separate under Beam.';
    const driveName = isPrism(attr) ? 'Prism' : 'Gobo';
    field('direction').setAttribute('aria-label',driveName+' motion');
    input('rate').setAttribute('aria-label',driveName+' index travel or speed percent');
    const spinning = usesValue && isWheel(attr) && !selectedSlot?.includes(':macro') && unit().personality && driveWidth(unit().personality!, attr)
      && !!selectedSlot && !selectedSlot.endsWith(':0');
    field('spin').hidden = !spinning;
    const direction = field<HTMLSelectElement>('direction').value;
    input('rate').disabled = direction === 'home';
    input('rate').min = direction === 'index' || direction === 'home' ? '0' : '1';
    if (isWheel(attr)) for (const b of field('wheel').querySelectorAll<HTMLButtonElement>('[data-t-slot]')) {
      b.setAttribute('aria-pressed', String(b.dataset.tSlot === selectedSlot));
      if (vl && attr !== 'fixedGobo') {
        const detent = Number(b.dataset.tByte);
        const value = spinning && direction !== 'home' && direction !== 'index'
          ? vlSelector(attr, detent, { kind: 'forward', percent: 1, stepped: direction.startsWith('step') ? true : undefined })
          : detent;
        const note = 'DMX ' + value;
        b.querySelector('small')!.textContent = note;
        b.title = b.querySelector('span')!.textContent + ' · ' + note;
      }
    }
    for (const b of gobos) b.setAttribute('aria-pressed',String(b.dataset.tGobo === pattern));
    field('hint').hidden = !usesValue;
    field('guard').hidden = op === 'clear' || !!unsupported;
    field('explain').textContent = unsupported && op !== 'clear' ? unsupported : explain(op);
    proposed = undefined;
    const impact = field('impact');
    impact.className = '';
    impact.textContent = wording('Select a value or an operation to see which cues change.');
    let next: Cue[] | undefined;
    let group: ReturnType<typeof editTrackingRange> | undefined;
    let rangeEnd = -1;
    try {
      if (!dirty && multi.checked)
        impact.textContent = 'Choose a value or operation for the range.';
      else if (!dirty && stored && !!active.protected !== lock.checked)
        next = protectInstruction(current(), index, id(), attr, lock.checked);
      else if (dirty) {
        if (usesValue && isWheel(attr) && !selectedSlot) throw Error('Choose a factory slot for this move.');
        if (spinning && direction !== 'home' && (!input('rate').value || !input('rate').validity.valid))
          throw Error('Choose a whole percent within the index (0–100) or rotation (1–100) range.');
        const rate = input('rate').valueAsNumber;
        const value = !usesValue ? undefined
          : isPercent(attr) ? input('percent').valueAsNumber / 100
          : isColor(attr) ? input('hex').value.trim()
          : attr === 'gobo' ? pattern
          : isWheel(attr) ? (spinning && direction !== 'home' && (rate || vl) ? selectedSlot + '@' + direction + rate : selectedSlot)
          : input('degrees').valueAsNumber;
        const edit = {
          index,
          attr,
          operation: op,
          value,
          protect: lock.checked,
        };
        if (multi.checked) {
          const end = input('end');
          if (fan && end.validity.badInput) throw Error('Enter a valid fan end.');
          group = editTrackingRange(current(), show.fixtures, {
            ...edit, fixture, fixtures: input('units').value, cells: bank === 'emitters' ? input('numbers').value : undefined,
            end: fan && end.value ? end.valueAsNumber / (isAngle(attr) ? 1 : 100) : undefined,
          });
          next = group.cues;
        } else {
          const issue = trackingIssue(unit(), attr, op === 'block' ? active?.value : value);
          if (op !== 'clear' && issue) throw Error(issue);
          next = editTracking(current(), { ...edit, id: id(), owner: 'operator' });
        }
      }
      if (next) {
        const prior = current();
        const after = traceFixture(next, id(), attr);
        if (
          group ? !group.changed : next.every(
            (cue, i) =>
              cue === prior[i] ||
              sameInstruction(instruction(cue, id(), attr), instruction(prior[i], id(), attr)),
          )
        )
          impact.textContent = 'This instruction is already stored.';
        else {
          proposed = next;
          const end = next.findIndex((cue, i) => i > index && instruction(cue, id(), attr));
          const last = end < 0 ? next.length - 1 : end - 1;
          rangeEnd = last;
          const range = num(index) + (last > index ? '–' + num(last) : '');
          const effective = (trace: Trace | undefined, cues: Cue[], i: number) => {
            if (trace?.value == null) {
              if (bank === 'emitters') {
                const key = isColor(attr) ? 'color' : 'level';
                const parent = trackedSource(cues, i, id(), key);
                if (parent?.value != null) return 'Fixture ' + trackLabel(parent, key);
              }
              if (scope) return 'Unclaimed';
            }
            return trackLabel(trace, attr);
          };
          const returnAt = end >= 0 ? ' · ' + num(end) + ' ' + effective(after[end], next, end) : ' · through end';
          const change = !dirty
            ? lock.checked
              ? 'Protect'
              : 'Allow AI edits'
            : effective(active, prior, index) + ' → ' + effective(after[index], next, index);
          impact.textContent = group ? num(index) + ' · ' + group.changed + ' of ' + group.count + ' changed' +
            (group.restores ? ' · ' + group.restores + ' restored at ' + num(index + 1) : '') +
            ' · ' + group.samples.join(' → ') : range + ' · ' + change + returnAt;
          impact.className = 'tk-pending';
        }
      }
    } catch (error) {
      impact.textContent = error instanceof Error ? error.message : 'Check your edit.';
      impact.className = 'tk-error';
    }
    for (const el of host.querySelectorAll('.tk-proposed')) el.classList.remove('tk-proposed');
    for (let i = index; i <= rangeEnd; i++) {
      host.children[i].querySelector(lane(attr))?.classList.add('tk-proposed');
    }
    const total = draft.length - 1 + Number(!!proposed);
    btn('stage').disabled = !proposed;
    btn('save').disabled = !total || impact.className === 'tk-error';
    btn('back').disabled = draft.length === 1 && !dirty && !proposed;
    btn('save').textContent = total > 1 ? 'Apply ' + total + ' edits' : 'Apply change';
    field('count').textContent = draft.length > 1 ? draft.length - 1 + ' in draft' : 'One undo step';
  }
  function stage() {
    if (!proposed) return;
    keepPending();
    reset();
  }
  host.onclick = (e) => {
    const button = (e.target as Element).closest('button');
    const line = button?.closest<HTMLElement>('[data-t-index]');
    if (!line || !button) return;
    const key = button.dataset.tLane as Attribute | undefined;
    if (index === Number(line.dataset.tIndex) && (!key || key === attr)) return;
    keepPending();
    index = Number(line.dataset.tIndex);
    if (key) attr = key;
    reset();
    (
      host.children[index].querySelector(key ? lane(key) : '.tk-name') as HTMLElement
    ).focus({ preventScroll: true });
  };
  for (const b of bankButtons)
    b.onclick = () => {
      if (bank === b.dataset.tBank) return;
      keepPending();
      bank = b.dataset.tBank as Bank;
      attr = lanes()[0];
      reset();
    };
  field<HTMLSelectElement>('rotating').onchange = () => {
    keepPending();
    second = field<HTMLSelectElement>('rotating').value === '2';
    attr = second ? 'secondGobo' : 'indexedGobo';
    reset();
  };
  field<HTMLSelectElement>('blade').onchange = () => {
    keepPending();
    blade = field<HTMLSelectElement>('blade').value as NativeLane;
    attr = blade;
    reset();
  };
  function pickCell(n: number) {
    if (n === emitter) return;
    keepPending();
    emitter = n;
    attr = cellAttribute(n, isColor(attr) ? 'color' : 'level');
    reset();
  }
  btn('prev').onclick = () => pickCell(Math.min(emitter - 1, unit().ledCount));
  btn('next').onclick = () => pickCell(emitter + 1);
  written.onchange = () => {
    if (written.value) pickCell(+written.value);
  };
  input('cell').onchange = () => {
    const control = input('cell');
    if (control.value && control.checkValidity()) pickCell(control.valueAsNumber);
    else {
      control.reportValidity();
      control.value = String(emitter);
    }
  };
  input('cell').onkeydown = (event) => {
    if (event.key === 'Enter') input('cell').blur();
  };
  for (const b of gobos)
    b.onclick = () => {
      pattern = b.dataset.tGobo as Pattern;
      dirty = true;
      update();
    };
  field('direction').onchange = () => {
    const mode = field<HTMLSelectElement>('direction').value;
    if (mode === 'home') input('rate').value = '50';
    else if (mode !== 'index' && !input('rate').valueAsNumber) input('rate').value = '1';
    update();
  };
  input('rate').oninput = update;
  field('wheel').onclick = (e) => {
    const slot = (e.target as Element).closest<HTMLButtonElement>('[data-t-slot]')?.dataset.tSlot;
    if (!slot || !isWheel(attr)) return;
    selectedSlot = slot;
    dirty = true;
    update();
  };
  for (const b of tabs)
    b.onclick = () => {
      if (attr === b.dataset.tAttr) return;
      keepPending();
      attr = b.dataset.tAttr as Attribute;
      reset();
    };
  for (const b of ops)
    b.onclick = () => {
      op = b.dataset.tOp as Operation;
      dirty = true;
      update();
    };
  for (const [a,b] of [['fader','percent'], ['angle-slider','degrees']]) {
    const sync = (from: string, to: string) => () => {
      input(to).value = input(from).value;
      dirty = true;
      update();
    };
    input(a).oninput = sync(a,b);
    input(b).oninput = sync(b,a);
  }
  input('picker').oninput = () => {
    input('hex').value = input('picker').value;
    dirty = true;
    update();
  };
  input('hex').oninput = () => {
    if (/^#[a-f0-9]{6}$/i.test(input('hex').value)) input('picker').value = input('hex').value;
    dirty = true;
    update();
  };
  lock.onchange = update;
  multi.onchange = update;
  // Selecting addresses by itself must never stage a default value.
  input('units').oninput = input('numbers').oninput = update;
  input('end').oninput = () => {
    dirty = true;
    update();
  };
  filter.oninput = chooseOptions;
  input('used').onchange = chooseOptions;
  picker.onchange = () => {
    keepPending();
    fixture = +picker.value;
    first = true;
    reset();
  };
  btn('stage').onclick = stage;
  btn('back').onclick = () => {
    if (!dirty && !proposed && draft.length > 1) draft.pop();
    reset();
  };
  btn('save').onclick = () => {
    try {
      save(proposed ?? current(), index);
      dialog.close();
    } catch (e) {
      field('impact').textContent = e instanceof Error ? e.message : 'Cannot apply edits.';
      field('impact').className = 'tk-error';
    }
  };
  dialog.addEventListener('close', () => host.closest('#tk')?.replaceChildren(), { once: true });
  chooseOptions();
}
