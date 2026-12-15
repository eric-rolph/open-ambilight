import { groups, type Cue, type Show } from './model';
import {
  attributes,
  describeMove,
  editTracking,
  instruction,
  protectInstruction,
  traceFixture,
  trackLabel,
  type Attribute,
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
const choices = (Object.keys(help) as Operation[])
  .map((k) => `<button type="button" data-t-op="${k}" title="${help[k]}">${modeNames[k]}</button>`)
  .join('');
const num = (i: number) => 'Q' + pad(i + 1);
const field = <T extends HTMLElement = HTMLElement>(key: string) => dialog.querySelector<T>('#tk-' + key)!;
const input = (key: string) => field<HTMLInputElement>(key);
const btn = (key: string) => field<HTMLButtonElement>(key);
function cell(t: Trace | undefined, index: number, attr: Attribute) {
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
  const color = typeof t?.value === 'string' ? `<i style="background:${esc(t.value)}"></i>` : '';
  const bar = typeof t?.value === 'number' ? `<b style="width:${t.value * 100}%"></b>` : '';
  const tip = t ? num(t.index) + ' · ' + describeMove(t) : 'Follows the cue layers';
  return `<button type="button" class="tk-cell ${local ? 'tk-stored' : t ? 'tk-carry' : ''}" data-t-lane="${attr}" title="${esc(tip)}"
    aria-label="${num(index)} ${attr} ${trackLabel(t)} · ${esc(tip)}">${bar}${color}${trackLabel(t)}
    <small>${!local && t ? '↳ ' : ''}${label}</small>${t?.protected ? icon('LockKeyhole', 11) : ''}</button>`;
}

export function openTracking(
  show: Show,
  initial: number,
  fixtureId: string | undefined,
  save: (cues: Cue[], index: number) => void,
) {
  if (!show.fixtures.length) throw Error('Add a fixture before opening Tracking.');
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
  const id = () => show.fixtures[fixture].id;
  const source = () => traceFixture(current(), id(), attr)[index];
  const fixtureNames = show.fixtures.map(
    (f, i) => `${i + 1} · ${f.name} · ${groups[f.group]}${f.enabled ? '' : ' · Disabled'}`,
  );
  open(
    'Cue tracking',
    `<div id="tk">
    <div class="tk-pick">
      <label>Fixture<select id="tk-fixture" aria-label="Fixture"></select></label>
      <label>Find<input id="tk-find" type="search" placeholder="Number or name" autocomplete="off"></label>
      <label class="tk-check"><input id="tk-used" type="checkbox">With moves</label>
    </div>
    <div class="tk-grid">
      <div class="tk-left">
        <div class="tk-head tk-line"><span>Cue</span><span>Level</span><span>Color</span></div>
        <div id="tk-table" aria-label="Main cue list"></div>
        <div class="tk-key"><span>● Stored</span><span>↳ Inherited</span><span>${icon('LockKeyhole', 12)} Protected</span></div>
      </div>
      <div class="tk-right" id="tk-editor">
        <h3 id="tk-title"></h3>
        <div class="tk-tabs">${attributes.map((k, i) => `<button data-t-attr="${k}" type="button">${i ? 'Color' : 'Level'}</button>`).join('')}</div>
        <div id="tk-origin"></div>
        <div id="tk-ops">${choices}</div>
        <p id="tk-explain"></p>
        <div id="tk-level" class="tk-value">
          <input aria-label="Fixture intensity" id="tk-fader" type="range" min="0" max="100" step="0.1">
          <input aria-label="Level percent" id="tk-percent" type="number" min="0" max="100" step="0.001"><span>%</span>
        </div>
        <div id="tk-color" class="tk-value">
          <input aria-label="Color picker" type="color" id="tk-picker">
          <input aria-label="RGB hex" id="tk-hex" type="text" maxlength="7" spellcheck="false">
        </div>
        <p id="tk-hint"></p>
        <label class="tk-check" id="tk-guard"><input id="tk-protect" type="checkbox">Protect from AI edits</label>
        <div id="tk-impact" role="status"></div>
        <button type="button" id="tk-stage" class="box">${icon('Plus', 14)} Add to draft</button>
      </div>
    </div>
    <div class="tk-foot">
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
  const ops = dialog.querySelectorAll<HTMLButtonElement>('[data-t-op]');
  const tabs = dialog.querySelectorAll<HTMLButtonElement>('[data-t-attr]');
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
  function paintTable() {
    const cues = current(),
      level = traceFixture(cues, id(), 'level'),
      color = traceFixture(cues, id(), 'color');
    const top = host.scrollTop;
    host.innerHTML = cues
      .map(
        (cue, i) => `<div data-t-index="${i}" class="tk-line${i === index ? ' tk-current' : ''}">
      <button type="button" class="tk-name" title="${esc(cue.name)}"><b>${pad(i + 1)}</b><span>${esc(cue.name)}<small>${clock(cue.time, true)}</small></span></button>
      ${cell(level[i], i, 'level')}${cell(color[i], i, 'color')}</div>`,
      )
      .join('');
    host.scrollTop = top;
    const selected = host.children[index] as HTMLElement;
    selected.querySelector('[data-t-lane=' + attr + ']')!.classList.add('tk-selected');
    if (
      first ||
      selected.offsetTop < host.scrollTop ||
      selected.offsetTop + selected.offsetHeight > host.scrollTop + host.clientHeight
    ) {
      host.scrollTop = selected.offsetTop - (host.clientHeight - selected.offsetHeight) / 2;
    }
    first = false;
  }
  function reset() {
    dirty = false;
    op = 'track';
    const active = source();
    const f = show.fixtures[fixture];
    field('title').textContent = num(index) + ' · ' + current()[index].name;
    field('origin').innerHTML = active
      ? `<button id="tk-jump" type="button" ${active.index === index ? 'disabled' : ''}>${active.index === index ? 'Stored here' : 'From ' + num(active.index) + ' ↗'}</button>
      <span>${esc(describeMove(active))}</span>`
      : 'Follows the animated layers';
    if (active)
      btn('jump').onclick = () => {
        keepPending();
        index = active.index;
        reset();
      };
    for (const b of tabs) b.setAttribute('aria-pressed', String(b.dataset.tAttr === attr));
    lock.checked = active?.index === index ? !!active.protected : true;
    input('fader').value = input('percent').value = String(
      typeof active?.value === 'number' ? +(active.value * 100).toFixed(3) : 50,
    );
    input('hex').value = input('picker').value = typeof active?.value === 'string' ? active.value : '#ffb577';
    field('hint').textContent = !f.enabled
      ? 'This fixture is disabled. A stored value does not enable it.'
      : attr === 'level'
        ? 'Sets every cell before masters. Dark cells use white if no color is stored.'
        : 'Keeps each cell’s brightness. A dimmer-only fixture stays grayscale.';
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
    for (const b of ops) {
      const k = b.dataset.tOp;
      b.setAttribute('aria-pressed', String(k === op));
      b.disabled = (k === 'block' && !active) || (k === 'clear' && !stored);
    }
    const usesValue = op === 'only' || op === 'track';
    field('level').hidden = !(usesValue && attr === 'level');
    field('color').hidden = !(usesValue && attr === 'color');
    field('hint').hidden = !usesValue;
    field('guard').hidden = op === 'clear';
    field('explain').textContent = help[op];
    proposed = undefined;
    const impact = field('impact');
    impact.className = '';
    impact.textContent = 'Select a value or an operation to see which cues change.';
    let next: Cue[] | undefined;
    let rangeEnd = -1;
    try {
      if (!dirty && stored && !!active.protected !== lock.checked)
        next = protectInstruction(current(), index, id(), attr, lock.checked);
      else if (dirty) {
        const value = attr === 'level' ? input('percent').valueAsNumber / 100 : input('hex').value.trim();
        next = editTracking(current(), {
          id: id(),
          index,
          attr,
          operation: op,
          value,
          owner: 'operator',
          protect: lock.checked,
        });
      }
      if (next) {
        const prior = current();
        const after = traceFixture(next, id(), attr);
        if (
          next.every(
            (cue, i) =>
              cue === prior[i] ||
              describeMove(instruction(cue, id(), attr)) === describeMove(instruction(prior[i], id(), attr)),
          )
        )
          impact.textContent = 'This instruction is already stored.';
        else {
          proposed = next;
          const end = next.findIndex((cue, i) => i > index && instruction(cue, id(), attr));
          const last = end < 0 ? next.length - 1 : end - 1;
          rangeEnd = last;
          const range = num(index) + (last > index ? '–' + num(last) : '');
          const returnAt = end >= 0 ? ' · ' + num(end) + ' ' + trackLabel(after[end]) : ' · through end';
          const change = !dirty
            ? lock.checked
              ? 'Protect'
              : 'Allow AI edits'
            : trackLabel(active) + ' → ' + trackLabel(after[index]);
          impact.textContent = range + ' · ' + change + returnAt;
          impact.className = 'tk-pending';
        }
      }
    } catch (error) {
      impact.textContent = error instanceof Error ? error.message : 'Check your edit.';
      impact.className = 'tk-error';
    }
    for (const el of host.querySelectorAll('.tk-proposed')) el.classList.remove('tk-proposed');
    for (let i = index; i <= rangeEnd; i++) {
      host.children[i].querySelector('[data-t-lane=' + attr + ']')?.classList.add('tk-proposed');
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
    const lane = button.dataset.tLane as Attribute | undefined;
    if (index === Number(line.dataset.tIndex) && (!lane || lane === attr)) return;
    keepPending();
    index = Number(line.dataset.tIndex);
    if (lane) attr = lane;
    reset();
    (
      host.children[index].querySelector(lane ? '[data-t-lane=' + lane + ']' : '.tk-name') as HTMLElement
    ).focus({ preventScroll: true });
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
  input('fader').oninput = () => {
    input('percent').value = input('fader').value;
    dirty = true;
    update();
  };
  input('percent').oninput = () => {
    input('fader').value = input('percent').value;
    dirty = true;
    update();
  };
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
