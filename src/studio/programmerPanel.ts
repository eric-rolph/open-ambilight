import { dialog, esc, icon, download } from './ui';
import { type Show, validateShow } from './model';
import { type Lane, type Preset, lanes, pool, stepValue, scopeFor, emptyDesk, cook } from './recipeDesk';
import {
  beginProgrammer,
  type Session,
  applyLine,
  programBatch,
  currentCue,
  sequenceCues,
  initialPreset,
  nextIndex,
  recallLine,
  limits,
  audition,
} from './programmer';
import { callNumber } from './callNumbers';
import { cueDuration } from './transition';
import { deskObjects } from './deskObjects';
import { drawGrid } from './gridEditor';
import { drawSteps, wheelOptions } from './stepEditor';
import { isWheel } from './goboSlots';
import { defaultSpread, independent } from './selectionGrid';
import { attributeLabel, validAttribute } from './tracking';
import './programmer.css';

const opt = (n: number | string, name: string, v: number | string) =>
  `<option value="${esc(n)}" ${n === v ? 'selected' : ''}>${esc(name)}</option>`;
const label = (a: Lane) =>
  validAttribute(a) ? attributeLabel(a) : a === 'focusDistance' ? 'Focus' : a === 'iris' ? 'Iris' : 'Frost';
const poolMenu = (list: { n: number; name: string }[], n: number, empty: string) =>
  opt(0, empty, n) + list.map((x) => opt(x.n, x.n + ' · ' + x.name, n)).join('');
const btn = (k: string, text: string, cls = 'box') =>
  `<button type="button" class="${cls}" data-rd="${k}">${esc(text)}</button>`;
export function openProgrammer(
  original: Show,
  first: number,
  selected: string,
  save: (show: Show, index: number) => void,
  close: () => void,
) {
  let s = beginProgrammer(original, first, selected);
  const baseline = s.show;
  let tab = 0,
    view = original,
    before = false,
    playing = true,
    age = 0,
    last = 0,
    span = 8;
  let groupName = '',
    selection =
      selected && original.fixtures.some((f) => f.id === selected)
        ? String(original.fixtures.findIndex((f) => f.id === selected) + 1)
        : 'all';
  let error = '',
    log: string[] = [],
    search = '',
    command = '',
    filterText = 'level,color',
    worldName = '';
  const history: Session[] = [];
  const cues = () => sequenceCues(s);
  const cueNo = () => callNumber(currentCue(s), s.index);
  const $ = <T extends HTMLElement = HTMLElement>(key: string) => dialog.querySelector<T>('#rd-' + key)!;
  const field = (k: string) => $<HTMLInputElement>(k);
  const report = (message: string, bad = false) => {
    $('status').textContent = message;
    $('status').classList.toggle('rd-error', bad);
  };
  function attempt(run: () => void) {
    try {
      run();
    } catch (e) {
      report(e instanceof Error ? e.message : 'Check the programmer values.', true);
    }
  }
  function timeReset() {
    age = 0;
    last = 0;
  }
  const initial = JSON.stringify(baseline.desk);
  const changed = () =>
    s.show.cues !== baseline.cues ||
    s.show.executors !== baseline.executors ||
    JSON.stringify(s.show.desk) !== initial;
  const title = () => (s.sequence === 1 ? 'Main stack' : 'Playback ' + (s.sequence - 1));
  const active = () => s.held.filter((h) => h.active).length;
  dialog.className = 'rd-desk';
  dialog.setAttribute('aria-label', 'Programmer');
  dialog.innerHTML = `<div class="rd-view"><div class="rd-top"><span>${icon('Grid2x2')} Programmer</span><span id="rd-mode"></span></div>
 <div class="rd-player"><div><strong id="rd-now"></strong><span id="rd-time"></span></div>
 <div>${btn('play', 'Pause')}${btn('restart', 'Restart')}<input type="range" id="rd-age" aria-label="Loop position" min="0" step=".01" value="0">${btn('compare', 'Original')}</div></div></div>
 <div class="rd-body">
 <header><div class="rd-row"><b>${icon('SlidersHorizontal')} Cue programmer</b>${btn('undo', 'Undo')}${btn('close', 'Close')}</div>
 <div class="rd-row"><select id="rd-seq" aria-label="Sequence"></select><select id="rd-cue" aria-label="Destination cue"></select></div>
 <nav>${['Grid', 'Steps', 'Cue lines', 'Objects'].map((t, i) => btn('tab' + i, t, '')).join('')}</nav></header>
 <div class="rd-scroll">
 <div id="rd-tab0">
 <label>Fixtures or cells</label><div class="rd-row"><input id="rd-select" aria-label="Fixtures or cells" placeholder="1–8, 12.1 thru 12.6">${btn('select', 'Select')}${btn('all', 'All')}${btn('down', 'Cells')}</div>
 <small>Use fixture numbers, a role like truss, or 1.* for every cell.</small>
 <div class="rd-row"><select id="rd-group" aria-label="Recall group"></select><input id="rd-gname" aria-label="Group name" placeholder="Group name" maxlength="96">${btn('savegroup', 'Store group')}</div>
 <div id="rd-grid"></div>
 <label class="rd-check"><input type="checkbox" id="rd-timed"> Use grid fade and delay instead of cue timing</label>
 <div class="rd-row">${btn('pattern', 'Try a mirrored wave')}${btn('steps', 'Edit steps →', 'primary')}</div>
 </div>
 <div id="rd-tab1">
 <div class="rd-row"><select id="rd-preset" aria-label="Recall preset"></select>${btn('new', 'New preset')}${btn('copy', 'Copy')}</div>
 <div class="rd-row"><input id="rd-pname" aria-label="Preset name" maxlength="96"><select id="rd-scope" aria-label="Scope">${opt('universal', 'Universal', '') + opt('global', 'Global · model', '') + opt('selective', 'Selective · members', '')}</select></div>
 <div class="rd-row"><select id="rd-attr" aria-label="Preset attribute"></select>${btn('savepreset', 'Store preset')}</div>
 <div id="rd-steps"></div>
 <div class="rd-row"><label>Master BPM<input id="rd-bpm" type="number" min="1" max="1200" aria-label="Master BPM"></label><input type="range" id="rd-speed" min="1" max="400" aria-label="Speed master fader">${btn('tap', 'Tap')}</div>
 <small id="rd-tempo"></small>
 </div>
 <div id="rd-tab2">
 <div class="rd-row"><b>Linked recipes</b>${btn('fresh', 'New line')}</div>
 <div id="rd-lines"></div>
 <div class="rd-row"><label>Cue part<input id="rd-part" type="number" min="0" max="99" aria-label="Cue part"></label>
 <select id="rd-world" aria-label="World"></select><select id="rd-filter" aria-label="Filter"></select></div><small id="rd-partinfo"></small>
 <details><summary>Store a world or attribute filter</summary>
 <div class="rd-row"><input id="rd-wname" aria-label="World name" placeholder="Name this fixture set" maxlength="96">${btn('saveworld', 'Store world')}</div>
 <div class="rd-row"><input id="rd-filtertext" aria-label="Attribute names" placeholder="level,color">${btn('savefilter', 'Store filter')}</div>
 <small>Worlds use whole fixtures. A filter accepts comma-separated attributes.</small></details>
 <div class="rd-row"><b>Manual values</b><span id="rd-held"></span></div>
 <div class="rd-row"><input id="rd-level" type="number" aria-label="Level percent" min="0" max="100" value="50">${btn('at', 'At %')}<input type="color" aria-label="RGB color" id="rd-color" value="#674bff">${btn('color', 'Set color')}</div>
 <div class="rd-row">${btn('only', 'Store cue only')}${btn('track', 'Store and track')}${btn('clear', 'Clear')}</div>
 <small>Clear once to deselect, twice to make values inactive, three times to release them. Manual values stay in this rehearsal until stored.</small>
 </div>
 <div id="rd-tab3"><input id="rd-search" type="search" aria-label="Search show objects" placeholder="Search or paste /Fixtures/1/Cells/2"><div id="rd-objects"></div></div>
 </div>
 <footer>
 <div class="rd-row"><span id="rd-count"></span>${btn('hear', 'Audition')}${btn('link', 'Store line', 'primary')}</div>
 <div id="rd-status" role="status" aria-live="polite"></div>
 <details id="rd-console"><summary>Command line and history</summary>
 <textarea id="rd-command" aria-label="Programmer command" rows="3" spellcheck="false" placeholder="Fixture 1 Thru 8 At 50&#10;Store Sequence 1 Cue 2 /only"></textarea>
 <div class="rd-row">${btn('run', 'Run commands')}${btn('example', 'Example')}${btn('log', 'Save log')}</div>
 <pre id="rd-log"></pre></details>
 <div class="rd-row"><small id="rd-unsaved"></small>${btn('apply', 'Apply to show', 'primary')}</div></footer></div>`;
  const button = (key: string) => dialog.querySelector<HTMLButtonElement>('[data-rd="' + key + '"]')!;
  function preview(message = '') {
    error = '';
    try {
      view = s.audition || s.held.length ? audition(s) : s.show;
    } catch (e) {
      view = s.show;
      error = (e as Error).message;
    }
    const cue = currentCue(s);
    let count = s.points.length + ' selected',
      detail = '';
    try {
      const line = limits(s);
      count = line.members.length + ' / ' + s.points.length + ' · ' + label(s.preset.attr);
      if (line.excluded) detail = line.excluded + ' outside scope or incompatible. ';
    } catch (e) {
      if (s.audition) error ||= (e as Error).message;
    }
    const previewCue =
      s.sequence === 1
        ? view.cues[s.index]
        : view.executors?.find((x) => x.slot === s.sequence - 1)?.steps[s.index];
    span = Math.max(8, cueDuration(previewCue ?? cue) + 3);
    field('age').max = String(span);
    $('count').textContent = count;
    $('now').textContent = title() + ' · ' + cueNo() + '   ' + cue.name;
    button('link').textContent = s.selectedLine < 0 ? 'Store line' : 'Update line ' + (s.selectedLine + 1);
    button('hear').textContent = s.audition ? 'Stop preview' : 'Audition';
    button('hear').setAttribute('aria-pressed', String(s.audition));
    button('link').disabled = !s.points.length || !!s.held.length || !!error || (!s.audition && !s.show.desk!.presets.some(p=>p.n===s.preset.n));
    button('compare').textContent=before?'Show draft':'Original';
    const dirty = changed();
    button('apply').disabled = !dirty || !!error || s.audition || !!s.held.length;
    $('unsaved').textContent = s.held.length
      ? 'Store or clear manual values'
      : s.audition
        ? 'Store or stop the preview'
        : dirty
          ? 'Ready · one undo step'
          : 'No stored edits';
    button('undo').disabled = !history.length;
    $('mode').textContent = before
      ? 'Original'
      : s.audition || s.held.length
        ? 'Audition · output off'
        : 'Rehearsal · output off';
    const fallback = s.audition
      ? 'Previewing ' + s.preset.name + ' · ' + s.preset.steps.length + ' steps'
      : s.held.length
        ? 'Manual override · ' + active() + ' active'
        : 'Select fixtures, edit steps and store a line.';
    report(error || detail + (message || fallback), !!error);
  }
  function setTab(i: number) {
    if(i===2) {
      const part=currentCue(s).transition?.parts?.find(p=>p.number===s.part);
      $('partinfo').textContent=s.timed?'This line uses its own fade and delay from Grid.':part?part.name+' · '+part.delay+' s delay · '+part.duration+' s fade':'Uses the cue fade. Choose a timed part to inherit its clock.';
    }
    tab = i;
    for (let j = 0; j < 4; j++) {
      $('tab' + j).hidden = j !== tab;
      button('tab' + j).setAttribute('aria-pressed', String(j === tab));
    }
    dialog.querySelector('.rd-scroll')!.scrollTop = 0;
    if (i === 0) grid();
    if (i === 1) steps();
    if (i === 3) objects();
  }
  const patch = new Map(original.fixtures.map((f, i) => [f.id, i + 1]));
  const ids = () => s.points.map((m) => patch.get(m.id) + (m.cell ? '.' + m.cell : '')).join(', ');
  function grid() {
    drawGrid($('grid'), s.points, s.spread, original.fixtures, (spread, points) => {
      s = {
        ...s,
        spread,
        points,
        timed: s.timed || spread.delay.some(Boolean) || spread.fade.some(Boolean),
        clearStage: 0,
      };
      field('timed').checked = s.timed;
      grid();
      preview('Grid adjusted · audition to see the result.');
    });
  }
  function steps() {
    drawSteps($('steps'), s.preset, s.show.desk!, original.fixtures, (p) => {
      s = { ...s, preset: p, audition: true, clearStage: 0 };
      steps();
      preview();
    });
    const master = s.preset.master;
    const bpm = master ? s.show.desk!.masters[master - 1] : 0;
    for (const key of ['bpm', 'speed']) {
      field(key).disabled = !master;
      field(key).value = String(bpm || 120);
    }
    button('tap').disabled = !master;
    $('tempo').textContent = master
      ? 'Master ' + master + ' changes all linked loops in this show.'
      : 'Choose a speed master above to link several loops.';
  }
  function objects() {
    const objects = deskObjects(s.show, search);
    $('objects').innerHTML =
      objects
        .map(
          (o, i) =>
            `<button type="button" data-find="${i}" ${o.command ? '' : 'disabled'}><b>${esc(o.name)}</b><code>${esc(o.path)}</code><small>${esc(o.detail)}</small></button>`,
        )
        .join('') || '<small>No objects found. Try /Sequences or /Fixtures.</small>';
    $('objects')
      .querySelectorAll<HTMLButtonElement>('[data-find]')
      .forEach(
        (b, i) =>
          (b.onclick = () =>
            attempt(() => {
              const cmd = objects[i].command!;
              execute(cmd);
              setTab(/^Preset/.test(cmd) ? 1 : /^(World|Filter|Sequence)/.test(cmd) ? 2 : 0);
            })),
      );
  }
  function redraw(message = '') {
    const d = s.show.desk!,
      p = s.preset;
    field('seq').innerHTML =
      opt(1, '1 · Main stack', s.sequence) +
      (original.executors ?? [])
        .filter((x) => x.trackingPriority === undefined && x.sequenceSource === undefined)
        .map((x) => opt(x.slot + 1, x.slot + 1 + ' · ' + x.name, s.sequence))
        .join('');
    field('cue').innerHTML = cues()
      .map((c, i) => opt(i, callNumber(c, i) + ' · ' + c.name, s.index))
      .join('');
    field('group').innerHTML = poolMenu(d.groups, s.group, 'Selection');
    field('gname').value = groupName;
    field('select').value = selection;
    field('timed').checked = s.timed;
    const stored = d.presets.find((x) => x.n === p.n);
    field('preset').innerHTML = poolMenu(d.presets, stored ? p.n : 0, 'New preset');
    field('pname').value = p.name;
    field('scope').value = p.scope;
    field('attr').innerHTML = lanes.map((a) => opt(a, label(a), p.attr)).join('');
    button('savegroup').textContent = s.group ? 'Update group' : 'Store group';
    button('savepreset').textContent = stored ? 'Update preset' : 'Store preset';
    const lines = currentCue(s).recipes ?? [];
    $('lines').innerHTML =
      lines
        .map((r, i) => {
          const g = pool(d.groups, r.group, 'group'),
            preset = pool(d.presets, r.preset, 'preset');
          const calc = cook(d, r, new Map(original.fixtures.map((f) => [f.id, f])));
          return `<div class="rd-row"><button data-edit="${i}" aria-pressed="${s.selectedLine === i}"><b>${esc(preset.name)} · ${label(preset.attr)}</b><small>Part ${r.part} · ${esc(g.name)} · ${calc.members.length}/${g.points.length} · ${preset.steps.length} steps</small></button>${btn('remove' + i, 'Remove')}</div>`;
        })
        .join('') || '<small>No recipes on this cue. Start on Grid or use the command line.</small>';
    $('lines')
      .querySelectorAll<HTMLButtonElement>('[data-edit]')
      .forEach(
        (b, i) =>
          (b.onclick = () =>
            attempt(() => {
              s = recallLine(s, i);
              syncNames();
              redraw();
              setTab(1);
            })),
      );
    field('world').innerHTML = poolMenu(d.worlds, s.world, 'All fixtures');
    field('filter').innerHTML = poolMenu(d.filters, s.filter, 'All attributes');
    field('part').value = String(s.part);
    const part = currentCue(s).transition?.parts?.find((p) => p.number === s.part);
    $('partinfo').textContent = s.timed
      ? 'This line uses its own fade and delay from Grid.'
      : part
        ? part.name + ' · ' + part.delay + ' s delay · ' + part.duration + ' s fade'
        : 'Uses the cue fade. Choose a timed part to inherit its clock.';
    field('wname').value = worldName;
    field('filtertext').value = filterText;
    $('held').textContent = active() + ' active · ' + s.held.length + ' held';
    button('clear').textContent = ['Clear', 'Deactivate', 'Release all'][s.clearStage];
    button('track').disabled = button('only').disabled = !active();
    $('log').textContent = log.slice(-24).join('\n');
    button('log').disabled = !log.length;
    if (tab === 0) grid();
    if (tab === 1) steps();
    if (tab === 3) objects();
    preview(message);
  }
  function syncNames() {
    groupName = s.show.desk!.groups.find((g) => g.n === s.group)?.name ?? '';
    selection =
      s.points.length === original.fixtures.length &&
      s.points.every((p, i) => !p.cell && p.id === original.fixtures[i]?.id)
        ? 'all'
        : ids();
  }
  function accept(next: Session, text: string, msg = '') {
    history.push(s);
    if (history.length > 32) history.shift();
    if (next.sequence !== s.sequence || next.index !== s.index) timeReset();
    s = next;
    before = false;
    if (text) {
      log.push(text);
      if (log.length > 256) log.shift();
    }
    syncNames();
    redraw(msg);
  }
  function execute(text: string, base = s, msg = '') {
    try{accept(programBatch(base, text), text, msg);}
    catch(e){redraw();throw e;}
  }
  function newPreset(attr: Lane) {
    const p = initialPreset(nextIndex(s.show.desk!.presets), attr);
    const val = isWheel(attr)
      ? wheelOptions(p, original.fixtures).keys().next().value
      : attr === 'color'
        ? '#48dfed'
        : attr === 'gobo'
          ? 'open'
          : attr === 'zoom'
            ? 18
            : ['pan', 'tilt', 'moduleturn'].includes(attr)
              ? 0
              : 0.75;
    if (val === undefined) throw Error('No factory slots for this attribute on the current patch.');
    p.steps = [stepValue(val)];
    p.name = label(attr) + ' ' + p.n;
    return p;
  }
  function adjust(p: Preset) {
    s = { ...s, preset: p, audition: true, clearStage: 0 };
    redraw();
  }
  const storeCmd = () => 'Store Sequence ' + s.sequence + ' Cue ' + cueNo();
  function updateMaster(n: number) {
    if (!s.preset.master) throw Error('Select a master in Steps.');
    execute('Master ' + s.preset.master + ' At ' + n, s, 'Master ' + s.preset.master + ' · ' + n + ' BPM');
  }
  let tap = 0;
  function action(k: string) {
    if (k.startsWith('tab')) return setTab(+k.slice(3));
    if (k.startsWith('remove')) return execute('Delete recipe ' + (+k.slice(6) + 1));
    const d = s.show.desk!,
      p = s.preset;
    switch (k) {
      case 'close':
        return dialog.close();
      case 'play':
        playing = !playing;
        button('play').textContent = playing ? 'Pause' : 'Play';
        return;
      case 'restart':
        timeReset();
        return;
      case 'compare':
        before = !before;
        button('compare').textContent = before ? 'Show draft' : 'Original';
        preview();
        return;
      case 'undo': {
        const old = history.pop();
        if (old) {
          s = old;
          syncNames();
          timeReset();
          redraw('Previous draft restored.');
        }
        return;
      }
      case 'select':
        return execute('Fixture ' + field('select').value);
      case 'all':
        return execute('Fixture all');
      case 'down': {
        const ids = [...new Set(s.points.map((m) => m.id))];
        if (!ids.length || ids.some((id) => !independent(original.fixtures[patch.get(id)! - 1], 1)))
          throw Error('Select a fixture with independent cells first.');
        return execute('Fixture ' + ids.map((id) => patch.get(id) + '.*').join(', '));
      }
      case 'savegroup':
        return execute(
          'Store Group ' +
            (s.group || nextIndex(d.groups)) +
            ' ' +
            (groupName.trim() || 'Grid ' + (s.group || nextIndex(d.groups))) +
            (s.group ? ' /overwrite' : ''),
          s,
          'Group stored. Linked cues now use this grid.',
        );
      case 'steps':
        return setTab(1);
      case 'new':
        s = { ...s, selectedLine: -1, preset: newPreset('level'), audition: false };
        return redraw();
      case 'copy': {
        const n = nextIndex(d.presets);
        adjust({ ...p, n, name: p.name.slice(0, 83) + ' copy ' + n });
        return;
      }
      case 'pattern': {
        const next = newPreset('level');
        next.steps = [0.08, 0.94, 0.54, 0.16].map((value) => ({
          ...stepValue(value),
          transition: 90,
          accel: 70,
          decel: 70,
        }));
        next.name = 'Mirror wave ' + next.n;
        next.bpm = 60;
        s = {
          ...s,
          preset: next,
          selectedLine: -1,
          clearStage: 0,
          audition: true,
          spread: { ...defaultSpread, axis: 'x', phase: [0, 270], wings: 2 },
          timed: false,
        };
        redraw();
        timeReset();
        return;
      }
      case 'savepreset':
        return execute(
          'Store Preset ' + p.n + ' ' + p.name + (d.presets.some((v) => v.n === p.n) ? ' /overwrite' : ''),
          { ...s, audition: false },
          'Preset stored. Linked cues now use this version.',
        );
      case 'saveworld':
        return execute(
          'Store World ' + nextIndex(d.worlds) + ' ' + (worldName.trim() || 'World ' + nextIndex(d.worlds)),
        );
      case 'savefilter': {
        if (filterText.split(',').some((v) => !lanes.includes(v.trim() as Lane)))
          throw Error('Enter attribute keys such as level,color,pan,tilt.');
        return execute('Store Filter ' + nextIndex(d.filters) + ' ' + filterText);
      }
      case 'hear':
        s = { ...s, audition: !s.audition, clearStage: 0 };
        timeReset();
        preview();
        return;
      case 'fresh':
        s = { ...s, selectedLine: -1, audition: false, preset: newPreset('level'), part: 0 };
        redraw();
        return setTab(0);
      case 'link': {
        if (!s.points.length) throw Error('Select fixtures before adding a recipe.');
        const grid = s.group && pool(d.groups, s.group, 'group');
        const src = d.presets.find((v) => v.n === p.n);
        if (
          (grid && JSON.stringify(grid.points) !== JSON.stringify(s.points)) ||
          (src && JSON.stringify(src) !== JSON.stringify(p))
        )
          throw Error('Update the shared group or preset first, or copy the preset to edit just this line.');
        const ready = { ...s, audition: true, clearStage: 0 };
        const next = applyLine(ready, storeCmd() + ' Part ' + s.part);
        accept(next, '', 'Recipe stored · review the lines, then apply to the show.');
        setTab(2);
        timeReset();
        return;
      }
      case 'clear':
        return execute('Clear');
      case 'at':
        return execute('At ' + field('level').value);
      case 'color':
        return execute('At color ' + field('color').value);
      case 'only':
      case 'track':
        return execute(storeCmd() + ' /' + k, { ...s, audition: false }, 'Manual values stored.');
      case 'tap': {
        const now = performance.now();
        const bpm = Math.round(60000 / (now - tap));
        const valid = tap && bpm >= 20 && bpm <= 400;
        tap = now;
        if (valid) updateMaster(bpm);
        else report('Tap again to set the tempo.');
        return;
      }
      case 'example':
        field('command').value =
          'Fixture 1 Thru ' +
          Math.min(original.fixtures.length, 8) +
          ' At 50\nStore Sequence 1 Cue ' +
          callNumber(original.cues[first], first) +
          ' /only';
        return;
      case 'run':
        execute(field('command').value, s, 'Commands accepted. Review the draft before applying.');
        field('command').value = '';
        return;
      case 'log':
        return download('programmer-commands.txt', log.join('\n'), 'text/plain');
      case 'apply': {
        if (button('apply').disabled) return;
        save(validateShow(s.show), s.sequence === 1 ? s.index : first);
        dialog.close();
        return;
      }
    }
  }
  const control = new AbortController();
  dialog.addEventListener(
    'click',
    (e) => {
      const el = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-rd]');
      if (el && !el.disabled) attempt(() => action(el.dataset.rd!));
    },
    { signal: control.signal },
  );
  dialog.addEventListener(
    'change',
    (e) =>
      attempt(() => {
        const el = e.target as HTMLInputElement;
        if (!el.id.startsWith('rd-')) return;
        const v = el.value,
          d = s.show.desk!;
        switch (el.id.slice(3)) {
          case 'seq': {
            const list = sequenceCues({ ...s, sequence: +v });
            execute('Sequence ' + v + ' Cue ' + callNumber(list[0], 0));
            break;
          }
          case 'cue':
            execute('Sequence ' + s.sequence + ' Cue ' + callNumber(cues()[+v], +v));
            break;
          case 'timed':
            s = { ...s, timed: el.checked };
            redraw();
            break;
          case 'group':
            if (+v) execute('Group ' + v);
            else {
              s = { ...s, group: 0 };
              groupName = '';
              redraw();
            }
            break;
          case 'attr': {
            try {
              adjust(newPreset(v as Lane));
            } catch (e) {
              el.value = s.preset.attr;
              throw e;
            }
            break;
          }
          case 'scope': {
            const scope = v as Preset['scope'];
            const { models, members, ...p } = s.preset;
            adjust({ ...p, scope, ...scopeFor(scope, s.points, original.fixtures) });
            break;
          }
          case 'preset':
            if (+v) execute('Preset ' + v);
            else action('new');
            break;
          case 'part':
            if (!Number.isInteger(+v) || +v < 0 || +v > 99) throw Error('Use a part from 0 to 99.');
            s = { ...s, part: +v };
            redraw();
            break;
          case 'world':
            execute('World ' + v);
            break;
          case 'filter':
            execute('Filter ' + v);
            break;
          case 'speed':
          case 'bpm':
            updateMaster(+v);
            break;
        }
      }),
    { signal: control.signal },
  );
  field('pname').oninput = () => {
    s = { ...s, preset: { ...s.preset, name: field('pname').value } };
  };
  field('gname').oninput = () => (groupName = field('gname').value);
  field('filtertext').oninput = () => (filterText = field('filtertext').value);
  field('wname').oninput = () => (worldName = field('wname').value);
  field('search').oninput = () => {
    search = field('search').value;
    objects();
  };
  field('select').onkeydown = (e) => {
    if (e.key === 'Enter') attempt(() => action('select'));
  };
  field('command').onkeydown = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      attempt(() => action('run'));
    }
  };
  field('age').oninput = () => {
    age = +field('age').value;
    playing = false;
    button('play').textContent = 'Play';
  };
  dialog.addEventListener(
    'close',
    () => {
      control.abort();
      document.body.classList.remove('sa-open', 'rd-open');
      dialog.classList.remove('rd-desk');
      dialog.replaceChildren();
      close();
    },
    { once: true },
  );
  document.body.classList.add('sa-open', 'rd-open');
  dialog.showModal();
  setTab(0);
  redraw();
  return (now: number) => {
    if (playing && last) age = (age + Math.max(0, Math.min(0.1, (now - last) / 1000))) % span;
    last = now;
    field('age').value = String(age);
    $('time').textContent = age.toFixed(2) + ' s';
    const show = before ? original : view;
    const isolatedStep = s.sequence !== 1;
    const index = isolatedStep ? first : s.index;
    return {
      show,
      at: isolatedStep ? age : show.cues[index].time + age,
      index,
      fixture: -1,
      camera: 'current',
      running: playing,
      balancedPreview: true,
      followMusic: true,
      isolatedStep,
      executor: isolatedStep ? s.sequence - 1 : undefined,
      executorStep: s.index + 1,
    };
  };
}
