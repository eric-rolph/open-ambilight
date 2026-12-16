import { cueDuration } from './transition';
import { callIndex, callLabel, callNumber, setCallNumber } from './callNumbers';
import { triggerLabel, validateShow, validateTrigger, type Cue, type CueTrigger, type Show } from './model';
import type { CueStack } from './cueStack';
import { stackRecipes, designStack } from './stackRecipes';
import { btn, byId, clock, cueColor, dialog, esc, icon, opts, pad } from './ui';
import { isLauncher } from './audio';
import { suggestPlan, timingSummary } from './showPlan';
import { applyStackDraft } from './stackDraft';
import { recordEdits } from './programFields';
import { markReview } from './markReview';
import './stack.css';

function rowTitle(c: Cue, editor: boolean, ordinals?: ReadonlyMap<string, number>) {
  const text =
    (editor ? 'Edit ' : 'Load for GO · ') +
    c.name +
    ' · ' +
    c.notes +
    (c.marks ? ' · Move in black × ' + Object.keys(c.marks).length : '');
  if (!editor || !c.transition) return text;
  return [text, ...Array.from(timingSummary(c.transition, ordinals), ([k, v]) => k + ' · ' + v)].join('\n');
}
function cueRow(c: Cue, i: number, editor = false, ordinals?: ReadonlyMap<string, number>) {
  return `<button type="button" class="cs-row" data-${editor ? 'edit' : 'load'}="${i}" ${editor ? '' : 'data-act="stackLoad:' + i + '"'} style="--ink:${cueColor(c)}" title="${esc(rowTitle(c, editor, ordinals))}">
    <b>${callLabel(c,i)}</b><span>${esc(c.name)}</span><small>${!i ? 'GO' : esc(triggerLabel(c.trigger))}</small></button>`;
}
export function stackPanel(s: Show, x: CueStack, editable: boolean) {
  return `<div id="cs-live">
  <div class="cs-bar"><h2>${icon('ListVideo')}Cue stack</h2><div>${editable ? btn('stackEdit', 'SquarePen', 'Edit', 'Edit timings in preview') : ''}${btn('stackExit', 'X', '', 'Exit cue stack · hold the current look')}</div></div>
  <div id="cs-head">
    <div class="cs-flags"><label id="cs-state"></label><span id="cs-age"></span></div>
    <strong id="cs-now"></strong>
    <small class="cs-video" id="cs-video-now"></small>
    <div class="cs-line"><i id="cs-fade"></i></div>
    <div class="cs-flags"><label>Standby</label><span id="cs-eta"></span></div>
    <strong id="cs-next"></strong>
    <small class="cs-video" id="cs-video-next"></small>
    <div class="cs-line"><i id="cs-progress"></i></div>
    <div id="cs-text"></div>
  </div>
  <div class="cs-controls">
    ${btn('back', 'SkipBack', '', 'Go back one cue and hold (←)', 'box', 'id="cs-back"')}
    ${btn('next', 'Play', 'GO', 'Take standby (G or →)', 'primary', 'id="cs-go"')}
    ${btn('stackPause', 'Pause', '', 'Pause stack clock (H)', 'box', 'id="cs-pause"')}
  </div>
  <div class="cs-controls cs-secondary">
    ${btn('stackHold', 'CircleStop', 'Hold next', 'Cancel automatic advance until the next GO', 'box', 'id="cs-hold"')}
    ${btn('stackFinish', 'SkipForward', 'Finish fade', 'Complete the current transition', 'box', 'id="cs-finish"')}
  </div>
  <div class="cs-rate"><label for="cs-rate">Rate</label><input id="cs-rate" aria-label="Stack rate in percent" type="range" min="25" max="400" step="5" value="${x.rate * 100}"><button title="Reset to 100%" data-act="stackRate" id="cs-speed"></button></div>
  <div class="cs-list" id="cs-list" aria-label="Select a cue to load it for GO">${s.cues.map((c, i) => cueRow(c, i)).join('')}</div>
  <div class="cs-bottom">${btn('stackLooks', 'Layers', 'Looks', 'Live color and movement overrides', 'box', 'id="cs-looks"')}<button class="box" id="pb-view" data-act="playbackToggle">Show timeline</button></div>
  <div class="props" id="busk" hidden></div>
  </div>`;
}
export function stackMini() {
  return `<div id="cs-mini"><span></span>${btn('next', 'Play', 'GO', 'Take standby (G)', 'primary')}${btn('stackPause', 'Pause', '', 'Pause stack (H)', 'box')}</div>`;
}
function write(id: string, value: string) {
  const el = byId(id);
  if (el.textContent !== value) el.textContent = value;
}
function mark(list: HTMLElement, attribute: string, index: number, style: string, reveal = false) {
  const old = list.querySelector('.' + style);
  const el = list.querySelector<HTMLElement>('[' + attribute + '="' + index + '"]');
  if (old === el) return;
  old?.classList.remove(style);
  el?.classList.add(style);
  if (reveal && el) {
    const pos = el.getBoundingClientRect(),
      area = list.getBoundingClientRect();
    if (pos.top < area.top || pos.bottom > area.bottom)
      list.scrollTop += pos.top - area.top - Math.max(0, (area.height - pos.height) / 2);
  }
}
export function syncStack(s: Show, x: CueStack, blocked: boolean, withSong: boolean) {
  const list = byId('cs-list');
  if (!list) return;
  const button = (id: string) => byId<HTMLButtonElement>(id);
  const cur = s.cues[x.current],
    up = s.cues[x.next],
    hit = x.automatic && up?.trigger?.kind === 'hit';
  const name = (i: number) => callLabel(s.cues[i],i) + '  ' + s.cues[i].name;
  const countdown = x.remaining === null ? '' : x.remaining.toFixed(1) + ' s';
  const state = x.paused ? 'Paused' : x.started ? 'On stage' : 'Ready';
  const go = withSong ? 'GO + play' : up ? 'GO  ' + callLabel(up,x.next) : 'End';
  write('cs-state', state);
  write('cs-now', name(x.current));
  const video = (c?: Cue) => c?.videoCall ? 'VJ · ' + c.videoCall.deck + ' / ' + c.videoCall.column + ' · ' + c.videoCall.label : c && s.cues.some(cue => cue.videoCall) ? 'VJ · Hold' : '';
  for (const [id,text] of [['cs-video-now',video(cur)],['cs-video-next',video(up)]]) {
    const line = byId(id);
    if (line && line.textContent !== text) {
      line.textContent = text;
      line.title = text;
    }
  }
  write('cs-age', x.mix < 1 ? 'Fade ' + Math.round(100 * x.mix) + '%' : clock(x.age, true));
  write('cs-eta', countdown || (hit && up ? triggerLabel(up.trigger) : up ? 'GO' : ''));
  write('cs-next', up ? name(x.next) : 'End of stack');
  write(
    'cs-text',
    x.paused
      ? 'Stack paused · H to resume'
      : hit
        ? x.status + ' · ' + Math.round(x.signalLevel * 100) + '%'
        : x.automatic
          ? x.status + ' · automatic'
          : !x.started && x.next === x.current
            ? withSong
              ? 'Start the music and call the first cue'
              : 'Press GO to start the stack'
            : x.status,
  );
  write('cs-speed', Math.round(x.rate * 100) + '%');
  byId('cs-head').classList.toggle('cs-stopped', x.paused);
  byId('cs-fade').style.transform = 'scaleX(' + x.mix + ')';
  byId('cs-progress').style.transform = 'scaleX(' + x.progress + ')';
  const speed = byId<HTMLInputElement>('cs-rate');
  if (+speed.value !== Math.round(x.rate * 100)) speed.value = String(Math.round(x.rate * 100));
  speed.style.setProperty('--pct', ((+speed.value - 25) / 375) * 100 + '%');
  const mini = byId('cs-mini');
  const info = state + ' · ' + name(x.current) + (up ? ' → ' + callLabel(up,x.next) + ' ' + countdown : '');
  if (mini.firstElementChild!.textContent !== info) mini.firstElementChild!.textContent = info;
  for (const b of [button('cs-go'), mini.querySelector<HTMLButtonElement>('[data-act="next"]')!]) {
    b.disabled = blocked || !up;
    if (b.textContent !== go) {
      b.innerHTML = icon('Play') + go;
      b.title = go + ' (G or →)';
      b.setAttribute('aria-label', b.title);
    }
  }
  for (const b of [button('cs-pause'), mini.querySelector<HTMLButtonElement>('[data-act="stackPause"]')!]) {
    b.disabled = blocked || (!x.started && !x.paused);
    if (b.dataset.paused !== String(x.paused)) {
      b.dataset.paused = String(x.paused);
      b.innerHTML = icon(x.paused ? 'Play' : 'Pause');
      b.title = (x.paused ? 'Resume' : 'Pause') + ' stack clock (H)';
      b.setAttribute('aria-label', b.title);
      b.classList.toggle('active', x.paused);
    }
  }
  button('cs-back').disabled = blocked || x.current === 0;
  button('cs-hold').disabled = !x.automatic;
  button('cs-finish').disabled = blocked || x.mix === 1;
  const key = x.current + '/' + x.next;
  if (list.dataset.keypair !== key) {
    mark(list, 'data-load', x.current, 'cs-program');
    mark(list, 'data-load', x.next, 'cs-standby', true);
    list.dataset.keypair = key;
  }
}

const kinds = {
  go: 'Manual GO',
  time: 'Time from previous GO',
  follow: 'Follow previous fade',
  beats: 'Count beats',
  hit: 'Audio hit',
};
const signals = { kick: 'Kick', snare: 'Snare', hat: 'Hi-hat', bass: 'Bass' };
type Kind = keyof typeof kinds;
export function openStackEditor(
  original: Show,
  initial: number,
  save: (draft: Show, start: number, rehearse: boolean) => void,
) {
  const ordinals = new Map(original.fixtures.map((f, i) => [f.id, i + 1]));
  let draft = structuredClone(original),
    idx = initial,
    start = performance.now(),
    running = true;
  let camera = draft.fixtures.length === 1 && draft.fixtures[0].kind === 'strip' ? 'pixels' : '5',
    revision = 0;
  const abort = new AbortController(),
    { signal } = abort;
  const ai = isLauncher();
  const q = <T extends HTMLElement = HTMLElement>(id: string) => byId<T>('ce-' + id);
  const field = (id: string) => q<HTMLInputElement>(id);
  const button = (id: string) => q<HTMLButtonElement>(id);
  document.body.classList.add('cs-edit');
  dialog.className = 'cs-editor';
  dialog.setAttribute('aria-label', 'Cue stack editor');
  dialog.innerHTML = `<div class="ce-head"><h2>${icon('ListVideo', 20)} Cue stack</h2><span>${esc(original.name)}</span><small id="ce-count"></small>
  <button id="ce-close" aria-label="Discard draft" title="Discard draft">${icon('X')}</button></div>
  <div class="ce-schedule"><div class="ce-legend">Incoming cue <span>Trigger</span></div><div id="ce-list"></div>
  <div class="ce-recipe"><label for="ce-recipe">Build timing from a recipe</label>
  <div><select id="ce-recipe">${opts(Object.fromEntries(stackRecipes.map((x) => [x.id, x.name])), 'band')}</select><button class="box" id="ce-design">Use</button></div>
  <small id="ce-help"></small></div></div>
  <div class="ce-stage">
  <div class="ce-view"><div><span id="ce-number"></span><b id="ce-display"></b></div>
  <button id="ce-restart" title="Replay transition" aria-label="Replay transition">${icon('RotateCcw')}</button>
  <button id="ce-play" aria-label="Pause preview" title="Pause preview">${icon('Pause')}</button>
  <select aria-label="Preview camera" id="ce-camera">${opts({ '5': 'Wide', '0': 'Front', current: 'As set', plot: 'Plot', pixels: 'Pixels' }, camera)}</select></div>
  <div class="ce-meter"><span id="ce-stat"></span><span>Preview only</span></div></div>
  <div class="ce-tools">
  <div class="ce-title"><h2>Timing</h2><span id="ce-stamp"></span></div>
  <label for="ce-call">Cue number · up to 3 decimals</label><input id="ce-call" type="number" min="0.001" max="99999.999" step="0.001" required>
  <button class="box" id="ce-lock-calls" title="Keep existing cue numbers when inserting or removing cues"></button>
  <label for="ce-name">Cue name</label><input id="ce-name" maxlength="256">
  <label for="ce-kind">Start this cue</label><select id="ce-kind">${opts(kinds, 'go')}</select>
  <div class="ce-pair">
    <div id="ce-source"><label for="ce-signal">Listen for</label><select id="ce-signal">${opts(signals, 'kick')}</select></div>
    <div id="ce-threshold"><label id="ce-unit" for="ce-val">Seconds</label><input id="ce-val" type="number" step="any"></div>
    <div><label for="ce-fade">Fade in (s)</label><input id="ce-fade" type="number" min="0" max="120" step="any"></div>
  </div><p id="ce-hint"></p>
  <details id="ce-transition" hidden><summary>Transition timing and marks</summary><div id="ce-window"></div></details>
  <label for="ce-notes">Operator notes</label><textarea id="ce-notes" rows="3" maxlength="4000"></textarea>
  <div class="ce-title ce-range"><h2>Copy timing</h2></div>
  <div class="ce-pair"><div><label for="ce-from">From cue</label><input type="number" id="ce-from" min="0.001" step="0.001"></div>
  <div><label for="ce-to">Through</label><input type="number" id="ce-to" min="0.001" step="0.001"></div>
  <button class="box" id="ce-copy" title="Copy this trigger and fade to the full range">Copy</button></div>
  <small>Copies the trigger and fade in stack order. The first cue always waits for GO.</small></div>
  <div class="ce-plan"><div class="ce-title"><h2>${icon(ai ? 'Sparkles' : 'Rows3')}${ai ? 'AI timing assistant' : 'Batch commands'}</h2>
  <button id="ce-example">Try example</button></div>
  <div><textarea id="ce-lines" rows="2" maxlength="6000" aria-label="Timing commands" spellcheck="false" placeholder="${ai ? 'Ask for a change, or type commands…' : 'cue 2-4 trigger beats 8&#10;cue 5 trigger hit kick 55%'}"></textarea>
  <div>${ai ? '<button id="ce-ask" class="box">Draft with AI</button>' : ''}<button class="box" id="ce-review">Preview edits</button></div></div>
  <small id="ce-result">Edit triggers, fades, timing, marks, names or notes. Try cue 4 mark truss auto to prepare overhead heads in darkness.</small></div>
  <div class="ce-foot"><button id="ce-reset">${icon('RotateCcw')}Reset draft</button><span role="status" id="ce-feedback"></span>
  <button class="box" id="ce-apply">Save</button><button class="primary" id="ce-run">${icon('Play')}Save & rehearse</button></div>`;
  const count = draft.cues.length;
  let suggestion: string | undefined;
  const now = () => draft.cues[idx];
  const row = (i: number) => q('list').children[i] as HTMLElement;
  const describe = (c: Cue) => JSON.stringify([c.callNumber, c.trigger, c.name, c.fade, c.notes, c.transition, c.marks]);
  let marks = markReview(draft);
  function timingDetails() {
    const timing = timingSummary(now().transition, ordinals);
    for (const { label, after } of marks.get(idx) ?? []) timing.set(label, after!);
    q('transition').hidden = timing.size === 0;
    q('window').innerHTML = Array.from(timing, ([k, v]) => `<small>${esc(k)} · ${esc(v)}</small>`).join('');
  }
  const baseline = original.cues.map(describe);
  function summary() {
    button('lock-calls').textContent = draft.cues.some(c => c.callNumber !== undefined)
      ? 'Reset numbers to row order' : 'Keep numbers on inserts';
    const manual = draft.cues.filter((c, i) => !i || !c.trigger).length;
    let changed = 0;
    draft.cues.forEach((c, i) => {
      const edited = describe(c) !== baseline[i];
      if (edited) changed++;
      row(i)?.classList.toggle('ce-changed', edited);
    });
    q('count').textContent = manual + ' GO · ' + (count - manual) + ' auto';
    q('feedback').textContent = changed ? changed + ' of ' + count + ' cues edited' : 'No changes';
    q('feedback').classList.remove('warn');
    button('reset').disabled = !changed;
    for (const id of ['apply', 'run', 'review', 'copy', 'design', 'lock-calls']) button(id).disabled = false;
  }
  function report(e: unknown, invalid = false) {
    q('feedback').textContent = e instanceof Error ? e.message : String(e);
    q('feedback').classList.add('warn');
    q('result').textContent = 'Check the highlighted message. The draft stays unchanged.';
    if (invalid) for (const id of ['apply', 'run', 'review', 'copy', 'design', 'lock-calls']) button(id).disabled = true;
    button('reset').disabled = false;
  }
  function hint() {
    const c = now(),
      t = c.trigger,
      prev = draft.cues[idx - 1];
    const offset =
      t?.kind === 'time'
        ? t.value
        : t?.kind === 'beats'
          ? (60 * t.value) / draft.bpm
          : t?.kind === 'follow' && prev
            ? cueDuration(prev) + t.value
            : 0;
    const unit = Number(offset.toFixed(2)) + ' s';
    q('hint').textContent = !idx
      ? 'The operator starts the stack with GO.'
      : !t
        ? 'Wait here until the operator calls GO.'
        : t.kind === 'hit'
          ? 'Wait for a fresh ' +
            signals[t.signal].toLowerCase() +
            ' hit at ' +
            t.value +
            '%. GO overrides the wait.'
          : (t.kind === 'beats' ? 'About ' : '') +
            unit +
            ' after cue ' +
            callLabel(prev, idx-1) +
            ' starts' +
            (t.kind === 'beats' ? ' at ' + draft.bpm + ' BPM' : '') +
            '.' +
            (offset < cueDuration(prev) ? ' This interrupts its fade.' : '');
    q('display').textContent = c.name;
    if (c.transition?.parts)
      q('hint').textContent +=
        ' This cue includes ' +
        c.transition.parts.length +
        (c.transition.parts.length === 1 ? ' part' : ' parts') +
        ' and completes at ' +
        Number(cueDuration(c).toFixed(3)) +
        ' s.';
  }
  function mode() {
    const k = field('kind').value as Kind;
    q('source').hidden = k !== 'hit';
    q('threshold').hidden = k === 'go';
    q('unit').textContent = {
      go: '',
      beats: 'Beats',
      hit: 'Level (%)',
      follow: 'Wait (s)',
      time: 'Delay (s)',
    }[k];
    field('val').min = String({ go: 0, beats: 0.125, hit: 1, follow: 0, time: 0.05 }[k]);
    field('val').max = String(k === 'hit' ? 100 : k === 'beats' ? 1024 : 7200);
  }
  function select(i: number) {
    idx = i;
    age = 0;
    const c = now();
    if (!running) age = cueDuration(c);
    mark(q('list'), 'data-edit', idx, 'cs-editing', true);
    field('call').value = String(callNumber(c,i));
    field('name').value = c.name;
    field('fade').value = String(c.fade);
    field('notes').value = c.notes;
    field('kind').value = i ? (c.trigger?.kind ?? 'go') : 'go';
    field('kind').disabled = !i;
    field('signal').value = c.trigger?.kind === 'hit' ? c.trigger.signal : 'kick';
    field('val').value = String(c.trigger?.value ?? 0);
    field('from').value = String(callNumber(c,i));
    field('to').value = String(callNumber(draft.cues[count-1],count-1));
    q('stamp').textContent = 'Track · ' + clock(c.time, true);
    timingDetails();
    q('number').textContent = callLabel(c,i);
    mode();
    hint();
    summary();
    start = performance.now();
  }
  function all(i = idx) {
    revision++;
    marks = markReview(draft);
    q('list').innerHTML = draft.cues.map((c, j) => cueRow(c, j, true, ordinals)).join('');
    select(i);
  }
  function update() {
    const k = field('kind').value as Kind;
    const value = field('val').valueAsNumber;
    const c = now(),
      name = field('name').value,
      fade = field('fade').valueAsNumber;
    const t: CueTrigger | undefined =
      !idx || k === 'go'
        ? undefined
        : k === 'hit'
          ? { kind: k, signal: field('signal').value as keyof typeof signals, value }
          : { kind: k, value };
    if (t) validateTrigger(t);
    if (!name.trim()) throw Error('Enter a cue name.');
    if (!Number.isFinite(fade) || fade < 0 || fade > 120) throw Error('Fade must be 0–120 s.');
    const replan = marks.size > 0 && (c.fade !== fade || JSON.stringify(c.trigger) !== JSON.stringify(t));
    const prior = { ...c };
    const old = callNumber(c,idx);
    setCallNumber(draft.cues,idx,field('call').valueAsNumber);
    if (old !== callNumber(c,idx)) {
      for (const key of ['from', 'to'])
        if (field(key).valueAsNumber === old) field(key).value = String(callNumber(c,idx));
      row(idx).querySelector('b')!.textContent = q('number').textContent = callLabel(c,idx);
    }
    Object.assign(c, { name, fade, notes: field('notes').value });
    if (t) c.trigger = t;
    else delete c.trigger;
    recordEdits({ cues: [prior] }, { cues: [c] }, 'operator');
    if (replan) {
      marks = markReview(draft);
      timingDetails();
    }
    const el = row(idx);
    el.title = rowTitle(c, true, ordinals);
    el.querySelector('span')!.textContent = c.name;
    el.querySelector('small')!.textContent = triggerLabel(t);
    summary();
    hint();
  }
  function check() {
    try {
      update();
      return true;
    } catch (e) {
      report(e, true);
      return false;
    }
  }
  dialog.querySelector('.ce-tools')!.addEventListener('input', (e) => {
    revision++;
    if (e.target === field('kind')) {
      const k = field('kind').value as Kind;
      field('val').value = String({ go: 0, time: 4, follow: 0, beats: 8, hit: 55 }[k]);
      mode();
    }
    check();
  });
  q('list').onclick = (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-edit]');
    if (target && check()) {
      revision++;
      select(+target.dataset.edit!);
    }
  };
  const help = () =>
    (q('help').textContent = stackRecipes.find((x) => x.id === field('recipe').value)!.detail);
  field('recipe').onchange = help;
  help();
  function attempt(fn: () => void) {
    try {
      fn();
    } catch (e) {
      report(e);
    }
  }
  button('lock-calls').onclick = () => {
    const reset = draft.cues.some(c => c.callNumber !== undefined);
    const before = draft.cues;
    draft.cues = before.map((c,i) => {
      const next = { ...c };
      if (reset) delete next.callNumber;
      else next.callNumber = i + 1;
      return next;
    });
    recordEdits({cues: before}, draft, 'operator');
    all();
  };
  button('design').onclick = () =>
    attempt(() => {
      const designed = designStack(draft, field('recipe').value);
      recordEdits(draft, designed, 'operator');
      draft = designed;
      all();
    });
  button('copy').onclick = () =>
    attempt(() => {
      const a = callIndex(draft.cues,field('from').valueAsNumber),
        b = callIndex(draft.cues,field('to').valueAsNumber);
      if (a > b) throw Error('Choose an ordered cue range in stack order.');
      const t = now().trigger;
      for (let j = a; j <= b; j++) {
        const c = draft.cues[j];
        const prior = { ...c };
        c.fade = now().fade;
        if (j && t) c.trigger = { ...t };
        else delete c.trigger;
        recordEdits({ cues: [prior] }, { cues: [c] }, 'operator');
      }
      all();
    });
  button('example').onclick = () => {
    suggestion = undefined;
    q('result').textContent = 'Choose Preview edits to try the example.';
    field('lines').value =
      count === 2
        ? 'cue 2 trigger beats 8'
        : count < 2
          ? 'cue 1 fade 2'
          : 'cue 2-' +
            Math.min(count, 4) +
            ' trigger beats 8' +
            (count >= 5 ? '\ncue 5 trigger hit kick 55%' : '');
  };
  button('review').onclick = () =>
    attempt(() => {
      const text = field('lines').value;
      const result = applyStackDraft(draft, idx, text, text.trim() === suggestion ? 'assistant' : 'operator');
      draft = result.show;
      all(result.index);
      const warning = [...marks.values()].some((rows) => rows.some((m) => m.warning));
      if (marks.has(idx)) q<HTMLDetailsElement>('transition').open = true;
      q('result').textContent = warning
        ? 'Preview updated. Some marks are skipped or interrupted by an early GO. Review transition timing before saving.'
        : 'Preview updated. Check the changed rows before saving.';
    });
  if (ai)
    button('ask').onclick = async () => {
      const el = button('ask'),
        brief = field('lines').value,
        rev = revision;
      el.disabled = true;
      el.textContent = 'Drafting…';
      try {
        const lines = await suggestPlan(brief, draft, { cue: idx, fixture: -1, layer: 0 }, '', signal);
        if (rev !== revision || brief !== field('lines').value || signal.aborted) return;
        applyStackDraft(draft, idx, lines, 'assistant');
        field('lines').value = lines;
        suggestion = field('lines').value.trim();
        q('result').textContent = 'Review these proposed commands, then preview edits.';
      } catch (e) {
        if (!signal.aborted) report(e);
      } finally {
        el.disabled = false;
        el.textContent = 'Draft with AI';
      }
    };
  button('reset').onclick = () => {
    draft = structuredClone(original);
    all();
    q('result').textContent = 'Draft reset. Preview edits to try your commands again.';
  };
  button('close').onclick = () => dialog.close();
  button('run').onclick = button('apply').onclick = (e) =>
    attempt(() => {
      if (!check()) return;
      validateShow(draft);
      save(draft, idx, e.currentTarget === button('run'));
      dialog.close();
    });
  function play(on: boolean) {
    running = on;
    button('play').innerHTML = icon(on ? 'Pause' : 'Play');
    button('play').title = on ? 'Pause preview' : 'Play preview';
    button('play').setAttribute('aria-label', button('play').title);
  }
  let age = 0;
  button('play').onclick = () => {
    if (!running) start = performance.now() - age * 1000;
    play(!running);
  };
  button('restart').onclick = () => {
    start = performance.now();
    age = 0;
    play(true);
  };
  field('camera').onchange = () => {
    camera = field('camera').value;
  };
  dialog.addEventListener(
    'close',
    () => {
      abort.abort();
      document.body.classList.remove('cs-edit');
      dialog.classList.remove('cs-editor');
      dialog.replaceChildren();
    },
    { once: true },
  );
  dialog.showModal();
  all();
  return (stamp: number) => {
    const c = now();
    age = running ? Math.max(0, (stamp - start) / 1000) % Math.max(6, cueDuration(c) + 3) : Math.max(age, 0);
    write(
      'ce-stat',
      (running ? '' : 'Paused · ') + (age < cueDuration(c) ? 'Fading · ' : 'Look · ') + age.toFixed(1) + ' s',
    );
    return { show: draft, index: idx, at: c.time + age, fixture: -1, camera, running };
  };
}
