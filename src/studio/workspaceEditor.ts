import { btn, byId, dialog, esc, icon, open } from './ui';
import {
  fitLayout,
  maxLayouts,
  presets,
  resizePanel,
  type Edge,
  type Layout,
  type SavedLayout,
  type Workspace,
} from './workspaceLayout';

const names = { design: 'Design', conduct: 'Show Director', patch: 'Patch', cues: 'Cues' };
const options = { balanced: 'Balanced', stage: 'Stage focus', detail: 'Programming', timing: 'Timing' };

export function layoutEditor(
  mode: Workspace,
  current: Layout,
  initial: SavedLayout[],
  sessionOnly: boolean,
  openMonitor: () => void,
  apply: (layout: Layout, saved: SavedLayout[]) => void,
) {
  let draft = { ...current };
  let saved = [...initial];
  const director = mode === 'conduct';
  const fit = () => fitLayout(draft, mode, innerWidth, innerHeight);
  const docks = fit().docks;
  const rows: Edge[] = docks ? ['left', 'right', 'time'] : ['time'];
  const labels = {
    left: director ? 'Show story' : 'Layers & rig',
    right: director ? 'Direction' : 'Inspector',
    time: 'Timeline',
  };
  const choices: (keyof typeof presets)[] = docks
    ? ['balanced', 'stage', 'detail', 'timing']
    : ['balanced', 'timing'];
  const card = (id: keyof typeof presets) => {
    const p = fitLayout(presets[id], mode, 1440, 900);
    const widths = [p.left, 1440 - p.left - p.right, p.right];
    return `<button class="ws-preset" data-preset="${id}" type="button">
      <span aria-hidden="true" style="--ratio:${p.time / 900}">
      ${widths.map((w, i) => (w ? `<i class="ws-tile-${i}" style="flex:${w}"></i>` : '')).join('')}
      </span>${options[id]}</button>`;
  };
  open(
    'Workspace layout',
    `
    <div class="ws-caption"><strong>${names[mode]}</strong>${sessionOnly ? 'This session only' : 'Saved in this browser'} · Show files stay unchanged</div>
    <div class="ws-presets">${choices.map(card).join('')}</div>
    <div class="ws-sizes">${rows
      .map(
        (edge) => `<div>
      <label>${
        edge === 'time' || (director && edge === 'left')
          ? ''
          : `<input type="checkbox" id="ws-show-${edge}" aria-label="Show ${labels[edge]}">`
      }${labels[edge]}</label>
      <input type="range" aria-label="${labels[edge]} size" id="ws-${edge}">
      <output for="ws-${edge}" id="ws-value-${edge}"></output></div>`,
      )
      .join('')}
      ${docks ? '<label><input type="checkbox" id="ws-swap">Swap sides</label>' : ''}
      <span>${director ? 'Show story stays visible for draft review.' : docks ? 'Drag panel edges to resize. Double-click to reset.' : 'Adjust the timeline below the sheet.'}</span>
    </div>
    <div class="ws-library">
      <h3>My layouts</h3>
      <div id="ws-list"><select id="ws-saved" aria-label="Saved layouts"></select>
        <button type="button" id="ws-load" class="box">Load</button>
        <button type="button" id="ws-delete" class="box" aria-label="Delete selected layout">${icon('Trash2')}</button>
      </div>
      <div><input type="text" id="ws-name" placeholder="Name this arrangement" aria-label="Layout name" maxlength="40">
        <button type="button" id="ws-save" class="box">${icon('Plus')}Save as</button></div>
      <span id="ws-feedback" role="status"></span>
    </div>
    <div class="ws-footer"><button type="button" id="ws-monitor" title="Open the cue monitor in a separate window">${icon('Monitor')}Cue monitor</button>
    ${btn('close', null, 'Cancel', 'Cancel', 'box')}<button type="button" class="primary" id="ws-apply">Apply layout</button></div>`,
    true,
  );
  dialog.classList.add('workspace-editor');
  const input = (id: string) => byId<HTMLInputElement>('ws-' + id);
  const name = input('name');
  const select = byId<HTMLSelectElement>('ws-saved');
  const feedback = byId('ws-feedback');
  const save = byId('ws-save');
  const remove = byId('ws-delete');
  let confirming = '';
  function show(message = '') {
    feedback.textContent = message;
    confirming = '';
    remove.innerHTML = icon('Trash2');
    save.innerHTML = icon('Plus') + 'Save as';
  }
  function paint() {
    const fitted = fit();
    for (const edge of rows) {
      const check = input('show-' + edge);
      if (check) check.checked = !!fitted[edge];
      const range = input(edge);
      range.disabled = !fitted[edge] || fitted.max[edge] <= fitted.min[edge];
      range.min = String(fitted.min[edge]);
      range.max = String(fitted.max[edge]);
      range.value = String(fitted[edge]);
      byId('ws-value-' + edge).textContent = fitted[edge] ? fitted[edge] + ' px' : 'Hidden';
      range.style.setProperty(
        '--pct',
        ((+range.value - +range.min) * 100) / Math.max(1, +range.max - +range.min) + '%',
      );
    }
    if (docks) input('swap').checked = !!draft.swap;
    dialog.querySelectorAll<HTMLElement>('.ws-preset').forEach((button) => {
      const preset = fitLayout(
        presets[button.dataset.preset as keyof typeof presets],
        mode,
        innerWidth,
        innerHeight,
      );
      const selected = rows.every((edge) => preset[edge] === fitted[edge]) && !fitted.swap;
      button.setAttribute('aria-pressed', String(selected));
    });
  }
  function library(chosen?: string) {
    byId('ws-list').hidden = !saved.length;
    select.innerHTML = saved.map((s) => `<option value="${esc(s.name)}">${esc(s.name)}</option>`).join('');
    if (chosen) select.value = chosen;
  }
  for (const edge of rows) {
    const check = input('show-' + edge);
    if (check)
      check.onchange = () => {
        draft[edge === 'left' ? 'hideLeft' : 'hideRight'] = !check.checked;
        show();
        paint();
      };
    input(edge).oninput = () => {
      draft = resizePanel(draft, fit(), edge, +input(edge).value);
      show();
      paint();
    };
  }
  if (docks)
    input('swap').onchange = () => {
      draft.swap = input('swap').checked;
      show();
      paint();
    };
  dialog.querySelectorAll<HTMLElement>('.ws-preset').forEach(
    (button) =>
      (button.onclick = () => {
        draft = { ...presets[button.dataset.preset as keyof typeof presets] };
        show();
        paint();
      }),
  );
  select.onchange = name.oninput = () => show();
  byId('ws-load').onclick = () => {
    draft = { ...saved[select.selectedIndex].layout };
    name.value = select.value;
    show('Loaded. Choose Apply layout to use this arrangement.');
    paint();
  };
  remove.onclick = () => {
    if (confirming !== 'delete') {
      show('Remove “' + select.value + '” from your saved layouts?');
      confirming = 'delete';
      remove.textContent = 'Remove';
      return;
    }
    saved.splice(select.selectedIndex, 1);
    name.value = '';
    library();
    show('Choose Apply layout to confirm removal.');
  };
  save.onclick = () => {
    const title = name.value.trim();
    if (!title) {
      name.focus();
      return show('Enter a name to save this layout.');
    }
    const i = saved.findIndex((s) => s.name.toLowerCase() === title.toLowerCase());
    if (i < 0 && saved.length >= maxLayouts) return show('Remove a layout to make room for another.');
    if (i >= 0 && confirming !== 'replace') {
      show('Replace “' + saved[i].name + '” with these settings?');
      confirming = 'replace';
      save.textContent = 'Replace';
      return;
    }
    saved[i < 0 ? saved.length : i] = { name: title, layout: { ...draft } };
    library(title);
    name.value = '';
    show('Choose Apply layout to save “' + title + '”.');
  };
  name.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      save.click();
    }
  };
  byId('ws-apply').onclick = () => {
    dialog.close();
    apply(draft, saved);
  };
  byId('ws-monitor').onclick = openMonitor;
  // A browser window can move across displays while a layout is being edited.
  const resize = () => {
    if (!dialog.open || !name.isConnected) return window.removeEventListener('resize', resize);
    dialog.classList.toggle('ws-compact', !fit().desktop);
    if (fit().desktop) paint();
  };
  window.addEventListener('resize', resize);
  const cleanup = () => {
    if (dialog.open && name.isConnected) return;
    window.removeEventListener('resize', resize);
    dialog.removeEventListener('close', cleanup);
  };
  dialog.addEventListener('close', cleanup);
  library();
  paint();
}
