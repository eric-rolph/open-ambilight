import { serializeTourShow } from './tourShow';
import { connectionLabel } from './modelConnection';
import './assistant.css';
import { isLauncher } from './audio';
import { cameraAngles } from './gpu/camera';
import { clamp, cueAt, type Show } from './model';
import { cueDuration } from './transition';
import { gradientOf } from './arcGraph';
import type { SongMap } from './songScan';
import { assistantExamples } from './assistantExamples';
import { buildPlan, needsConfirmation, suggestPlan, type PlanPosition, type ShowPlan } from './showPlan';
import { clock, dialog, download, esc, icon, opts, type Icon } from './ui';

type Preview = {
  show: Show;
  at: number;
  index: number;
  camera: string;
  fixture: number;
  running: boolean;
  executor?: number;
  executorStep?: number;
  isolatedStep?: boolean;
  balancedPreview?: boolean;
  followMusic?: boolean;
  replayTake?: boolean;
  music?: import('../types').AudioAnalysisFrame;
  demo?: boolean;
};
type Config = {
  show: Show;
  pos: PlanPosition;
  map?: SongMap;
  isDirector: boolean;
  frozen?: boolean;
  input: string;
  apply: (plan: ShowPlan, pos: PlanPosition) => void;
  close: () => void;
};
const button = (id: string, label: string, glyph?: Icon, extra = '') =>
  `<button type="button" id="sa-${id}" ${extra}>${glyph ? icon(glyph) : ''}${esc(label)}</button>`;
const stepCount = (n: number, name: string) => n + ' ' + name + (n === 1 ? '' : 's');

function colorStrip(colors: string) {
  if (!/^#[\da-f]{6} #[\da-f]{6} #[\da-f]{6}$/i.test(colors)) return esc(colors);
  return `<span class="sa-swatches" title="${esc(colors)}" aria-label="${esc(colors)}">${colors
    .split(' ')
    .map((c) => `<i style="background:${c}"></i>`)
    .join('')}</span>`;
}
function diffPage(changes: ShowPlan['changes'], page: number) {
  const entries = changes.slice(page * 10, page * 10 + 10);
  return entries
    .map(
      (entry, i) => `<details class="sa-difference" ${i === 0 ? 'open' : ''}>
     <summary>${esc(entry.name)} <small>${entry.fields.length}</small></summary>
     ${entry.executor ? `<button type="button" class="sa-jump" data-slot="${entry.executor}" data-step="${entry.executorStep ?? ''}">${icon('Play', 12)} Preview executor ${entry.executor}</button>` : ''}
     ${entry.type === 'set' ? `<button type="button" class="sa-jump" data-stage>${icon('Box', 12)} Preview set</button>` : ''}
     ${entry.cue !== undefined ? `<button type="button" class="sa-jump" data-peek="${entry.cue}" data-moment="${entry.previewTime ?? ''}">${icon('Play', 12)} Preview ${entry.type === 'fx' ? 'clip' : 'cue'}</button>` : ''}
     ${entry.fields.map((f) => `<div><span>${esc(f.label)}</span><s>${colorStrip(f.before)}</s><b>${colorStrip(f.after)}</b></div>`).join('')}
     </details>`,
    )
    .join('');
}

export function openAssistant({ show, pos, map, isDirector, frozen, input, apply, close }: Config) {
  const launcher = isLauncher(),
    recipes = assistantExamples(show, pos);
  const cue = show.cues[pos.cue],
    layer = cue.layers[pos.layer],
    selected = show.fixtures[pos.fixture];
  const cameraLabels = Object.fromEntries(cameraAngles.map((p, i) => [i, p.name]));
  const context = 'Cue ' + (pos.cue + 1) + ' · ' + cue.name + ' / ' + (pos.layer + 1) + ' · ' + layer.name;
  const panels = Object.entries(recipes);
  const ctrl = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
  dialog.className = 'show-assistant';
  dialog.setAttribute('aria-label', 'Show assistant');
  dialog.innerHTML = `
  <div class="sa-view">
    <div class="sa-headsup">
     <div><span id="sa-state"></span><strong id="sa-show"></strong></div>
     <select id="sa-camera" aria-label="Preview camera">${opts({ current: 'Studio view', ...cameraLabels, plot: 'Front plot', plan: 'Top plot', pixels: 'Pixels' }, 'current')}</select>
    </div>
    <div id="sa-preview-tools">
     <div id="sa-mix">
       <div class="sa-toggle">${button('before', 'Original')}${button('after', 'Proposed')}</div>
       <span id="sa-size"></span>
     </div>
     <div id="sa-ribbon"></div>
     <div id="sa-nav">
       ${button('play', '', 'Pause', 'aria-label="Pause preview"')}
       <select id="sa-cue" aria-label="Preview cue"></select>
       <input type="range" id="sa-scrub" min="0" max="1" step=".001" value="0" aria-label="Position within cue">
       <output id="sa-time"></output>
       ${button('sync', 'Follow', 'AudioLines', 'title="Follow the playing track"')}
     </div>
    </div>
  </div>
  <div class="sa-desk">
   <div class="sa-heading"><h2>${icon('Sparkles', 19)}Show assistant</h2>
   <input id="sa-file" type="file" accept=".txt,text/plain" hidden>
   ${button('open', 'Open', 'FolderOpen', 'title="Open saved steps" aria-label="Open saved steps"')}
   ${button('download', 'Save', 'Download', 'title="Save these steps as text" aria-label="Save steps" disabled')}
   ${button('exit', '', 'X', 'aria-label="Close without applying"')}</div>
   <div class="sa-scroll">
    <div class="sa-reference"><span>${isDirector ? 'Director snapshot' : 'Editing'} · ${clock(cue.time, true)}</span><strong>${esc(context)}</strong>
     ${selected ? `<small>Fixture ${pos.fixture + 1} · ${esc(selected.name)}</small>` : ''}</div>
    ${
      launcher
        ? `<div id="sa-model">
     <div class="sa-field"><label for="sa-brief">Ask AI</label><small>${esc(connectionLabel())}</small></div>
     <textarea id="sa-brief" maxlength="1600" rows="3" placeholder="Add a cyan chase to the side towers for the last cue. Let it fade in over two beats."></textarea>
     <div class="sa-actions"><label><input type="checkbox" id="sa-followup" disabled>Revise these steps</label>${button('ask', 'Draft with AI', 'Sparkles', 'class="box"')}</div>
    </div>`
        : ''
    }
    <div id="sa-compose">
     <div class="sa-field"><label for="sa-lines">${launcher ? 'Editable steps' : 'Program the show'}</label>
       <div class="row">${button('restore', 'Previous', 'Undo2', 'title="Restore previous draft" hidden')}${button('clear', 'Clear')}</div></div>
     <textarea id="sa-lines" rows="4" spellcheck="false" aria-label="Show steps" placeholder="cue current layer current ice, violet, opening fan&#10;cue current fade 0.3"></textarea>
     <div class="sa-hint">One step per line. Numbers count from 1 after each step.</div>
     <div class="sa-actions">
      ${button('recipes', 'Examples', 'ListMusic', 'aria-expanded="true"')}
      ${button('review', 'Preview steps', 'Eye', 'class="box" title="Preview changes (' + ctrl + ' + Enter)"')}
     </div>
     <div id="sa-examples"><div class="sa-tabs" style="flex-wrap:wrap">${panels.map(([name], i) => `<button type="button" data-kind="${i}">${name}</button>`).join('')}</div><div id="sa-presets"></div>
      <details class="sa-help"><summary>Command guide</summary>
       <p>Choose an example to add a line, then edit the numbers and names. Step numbers refer to the updated show. <b>current</b> follows your original selection.</p>
       <p><b>cue 2 layer 1 teal, gold, half speed</b><br>Use a cue number, 2-4, current, all or a section such as drop. Choose layers by number, group, current, all or lead.</p>
       <p><b>cue 2 move 0:14.5</b><br>Also try shift, duplicate, fade, hold, note, rename or remove. Insert at a specific time with <b>insert cue at 0:30 Hit</b>.</p>
       <p><b>cue drop layer lead iris 100%, frost 0%</b><br>Open the iris and clear diffusion on each drop. Use <b>gobo iris</b> separately to preview concentric rings.</p>
       <p><b>cue 2 layer lead frame portrait, blade top 18%, frame rotate -8</b><br>Use frame open, box, portrait, letterbox, diamond, slit or trapezoid. Rotation runs from −90° to 90°.</p>
       <p><b>frame cuts 10 20 10 20, frame angles 0 -8 0 8</b><br>List top, right, bottom, left. Cuts are 0–100% and angles are −30° to 30°. Use <b>blade left angle -5</b> to change one edge.</p>
       <p><b>cue 2 add layer wings Highlights</b><br>New layers go on top. Layer actions include target, fixtures, rename, up, down, mute, unmute, duplicate and remove.</p>
       <p><b>cue 2-4 timing wave center 35</b><br>Spread the transition from the center. Try cue current timing lane color 40 90 smooth to delay color. Press I in Studio to edit the bars.</p>
       <p><b>cue 2 timing fixture 1-4 iris 20 70 smooth</b><br>Use patch numbers. This overrides the wave for iris only. Set endpoints in percent, seconds (0s 1.5s) or beats (0b 2b). Try cue 2 timing fixture 1 iris clear to restore shared timing.</p>
       <p><b>cue 2 timing fixture 1-6 pan fan left 45</b><br>Spread the pan timing left to right across six heads. Try cue all timing fixture 1-6 pan score for an editable musical variation per cue.</p>
       <p><b>cue 2 timing part 1 all color 1b 2b smooth name Dawn</b><br>Wait one beat after GO, then change color over two beats. Use <b>cue 2 timing part 1 time 0s 4s</b> to adjust only that part. Try <b>cue 2 timing part score</b> to replace the parts with a musical draft.</p>
       <p><b>cue 2 timing part 1 stretch 75</b><br>Keep the delay and shorten this part to 75% of its duration. Try <b>cue 2 timing part 1 stretch 150</b> for a slower change.</p>
       <p><b>cue 4 mark truss early 0 2 0.25 pan,tilt</b><br>Prepare overhead heads in darkness for cue 4. Times specify delay, move and settle in seconds. Try <b>cue all mark all auto</b> to fill open windows or <b>cue 4 mark truss stretch 125</b> for a slower move. Short and blocked marks are skipped.</p>
       <p><b>cue 2-4 trigger beats 8</b><br>For the Live cue stack, try trigger go, time 3.5, follow 1 or hit kick 55%. The first cue always waits for GO.</p>
       <p><b>fixtures 1-8 spread 10 90</b><br>Use a list, range, group or all. Positions are percentages. Also try tilt, zoom, iris 45%, frost 25%, group, rotation, name, watts, circuit, swap, patch or remove.</p>
       <p>Groups are truss, wings, center, floor, rim and ambient. Start a new plot with <b>start blank</b>. Rebuild every look with <b>rescore prism</b>.</p>
       <p>FX are simulated. Try <b>fx score festival</b>, <b>fx add laser drop 4</b> or <b>fx last volume 75%</b>. Clip numbers match the FX timeline. Use seconds for timing.</p>
       <p><b>desk festival page 2</b> programs slots 9–16. <b>executor 3 stack 1-4</b> copies four cues. Try <b>executor 3 step 2 layer lead teal</b>. Programming never launches a playback.</p>
       <p>Use <b>palette color store Arctic</b> to save the selected colors. Add <b>palette last link cue 1 layer lead</b> to share them. A direct layer edit unlinks only the controls you change.</p>
       <p><b>set add house</b> adds a piece. Use <b>set last size 7 5 4</b> and <b>set last position 9 2.5 6</b>. Metres from the front left, Y up and Z towards the back.</p>
      </details>
     </div>
    </div>
    <div id="sa-error" role="alert" hidden></div>
    <div id="sa-review-area" hidden></div>
    <div id="sa-info">${esc(input)} ${launcher ? 'The selected model receives cue and layer names, part names, mark settings and timings, selected fixture details, shared palette names and types, summaries of effects, playbacks and set pieces, and steps you ask it to revise. Review targets, timing and values before applying.' : 'Quick commands work in this browser. The Windows launcher adds AI and follow-up requests.'}</div>
   </div>
   <div id="sa-protect" hidden><label id="sa-confirm"><input type="checkbox" id="sa-ack"><span id="sa-ack-text"></span></label>
    ${button('backup', 'Save original', 'Download', 'title="Download a copy of the original show as JSON" aria-label="Save original show"')}</div>
   <div class="sa-bottom"><small id="sa-ready" role="status">Preview before applying.</small>
    <div>${button('cancel', 'Cancel')}${button('apply', isDirector ? 'Apply & keep' : 'Apply changes', 'Check', 'class="primary" disabled')}</div></div>
  </div>`;

  const $ = <T extends HTMLElement = HTMLElement>(key: string) => dialog.querySelector<T>('#sa-' + key)!;
  const action = (k: string) => $<HTMLButtonElement>(k);
  const lines = $<HTMLTextAreaElement>('lines'),
    brief = $<HTMLTextAreaElement>('brief');
  const followup = $<HTMLInputElement>('followup');
  const drafts: string[] = [];
  function setDraft(text: string) {
    if (lines.value.trim() && text !== lines.value) {
      drafts.push(lines.value);
      if (drafts.length > 24) drafts.shift();
    }
    action('restore').hidden = !drafts.length;
    lines.value = text;
  }
  const applyBtn = action('apply'),
    review = action('review'),
    area = $('review-area');
  const pick = $<HTMLSelectElement>('cue'),
    camera = $<HTMLSelectElement>('camera');
  let controller: AbortController | undefined, plan: ShowPlan | undefined;
  let proposed = false,
    playing = true,
    sync = false,
    at = cue.time,
    stamp = 0;
  let current = -1,
    visible = show,
    lastTime = 0;
  let executor: number | undefined, executorStep: number | undefined;
  let requestedSlot: number | undefined, requestedStep: number | undefined;
  const stageView = () => {
    if (['plan', 'plot', 'pixels', 'current'].includes(camera.value)) camera.value = '1';
  };
  function audition(slot?: number, step?: number) {
    requestedSlot = slot;
    requestedStep = step;
    const x = visible.executors?.find((e) => e.slot === slot);
    executor = x?.slot;
    executorStep = x && step && x.steps[step - 1] ? step : undefined;
    const slots = $<HTMLSelectElement>('slot'),
      steps = $<HTMLSelectElement>('step');
    if (slots && steps) {
      slots.value = String(slot ?? '');
      steps.hidden = !x || x.steps.length <= 1;
      steps.innerHTML = opts(
        Object.fromEntries((x?.steps ?? []).map((s, i) => [i + 1, `${i + 1} · ${s.name}`])),
        executorStep ?? '',
      );
      steps.insertAdjacentHTML('afterbegin', '<option value="">Sequence</option>');
      steps.value = String(executorStep ?? '');
    }
    $('state').textContent =
      (proposed ? 'Proposed' : 'Original') +
      (slot === -1
        ? ' · Full take'
        : executor
          ? ' · Executor ' + executor + (executorStep ? ' / ' + executorStep : '')
          : '');
  }
  const scroll = dialog.querySelector<HTMLElement>('.sa-scroll')!;
  const scrub = $<HTMLInputElement>('scrub');
  scrub.oninput = () => {
    const c = visible.cues[current],
      end = visible.cues[current + 1]?.time ?? visible.duration;
    at = c.time + (end - c.time) * Math.min(0.999999, +scrub.value);
    sync = false;
    playing = false;
    stamp = 0;
    transport();
  };
  const warning = (text: string) => {
    $('error').textContent = text;
    $('error').hidden = !text;
    if (text) $('error').scrollIntoView({ block: 'nearest' });
  };
  function toggle(id: string, state: boolean) {
    action(id).setAttribute('aria-pressed', String(state));
  }
  function transport() {
    action('play').innerHTML = icon(playing ? 'Pause' : 'Play');
    action('play').setAttribute('aria-label', playing ? 'Pause preview' : 'Play preview');
    toggle('sync', sync);
  }
  function jump(index: number) {
    const c = visible.cues[index];
    const duration = (visible.cues[index + 1]?.time ?? visible.duration) - c.time;
    at = c.time + Math.min(cueDuration(c), duration * 0.8);
    sync = false;
    stamp = 0;
    transport();
  }
  function refreshIndex(i: number) {
    if (i === current) return;
    current = i;
    pick.value = String(i);
    $('ribbon')
      .querySelectorAll('button')
      .forEach((el, j) => el.setAttribute('aria-pressed', String(i === j)));
  }
  function display(after: boolean, index?: number) {
    proposed = !!plan && after;
    visible = proposed ? plan!.show : show;
    audition(requestedSlot, requestedStep);
    $('state').classList.toggle('proposed', proposed);
    $('show').textContent = visible.name;
    $('size').textContent =
      stepCount(visible.fixtures.length, 'fixture') + ' · ' + stepCount(visible.cues.length, 'cue');
    toggle('before', !proposed);
    toggle('after', proposed);
    action('after').disabled = !plan;
    if (index !== undefined) jump(index);
    at = clamp(at, 0, Math.max(0, visible.duration - 0.0001));
    current = -1;
    const active = cueAt(visible.cues, at);
    pick.innerHTML = opts(
      Object.fromEntries(visible.cues.map((c, i) => [i, i + 1 + ' · ' + c.name])),
      active,
    );
    $('ribbon').innerHTML =
      visible.cues
        .map((c, i) => {
          const end = visible.cues[i + 1]?.time ?? visible.duration;
          return `<button type="button" data-jump="${i}" title="${esc(c.name)} · ${clock(c.time, true)}" aria-label="${esc(c.name)}" style="flex-grow:${end - c.time};background:${gradientOf(c)}"><span>${i + 1}</span></button>`;
        })
        .join('') + '<i></i>';
    $('ribbon')
      .querySelectorAll('button')
      .forEach(
        (el, i) =>
          (el.onclick = () => {
            jump(i);
            refreshIndex(i);
          }),
      );
    refreshIndex(active);
  }
  function setExamples(on: boolean) {
    $('examples').hidden = !on;
    action('recipes').setAttribute('aria-expanded', String(on));
  }
  function clearPlan() {
    plan = undefined;
    requestedSlot = requestedStep = executor = executorStep = undefined;
    applyBtn.disabled = true;
    $('protect').hidden = true;
    $<HTMLInputElement>('ack').checked = false;
    area.replaceChildren();
    area.hidden = true;
    $('ready').textContent = 'Preview before applying.';
    action('download').disabled = review.disabled = action('clear').disabled = !lines.value.trim();
    if (followup) {
      followup.disabled = action('clear').disabled;
      if (followup.disabled) followup.checked = false;
    }
    if (proposed || !action('after').disabled) display(false);
    warning('');
  }
  function update() {
    controller?.abort();
    controller = undefined;
    if (launcher) action('ask').innerHTML = icon('Sparkles') + 'Draft with AI';
    clearPlan();
  }
  function append(text: string) {
    if (lines.value.trim() && text.startsWith('start ')) {
      warning('Clear the steps first to start a new show.');
      return;
    }
    lines.value = [lines.value.trim(), text].filter(Boolean).join('\n');
    update();
    lines.focus({ preventScroll: true });
    lines.scrollTop = lines.scrollHeight;
    lines.scrollIntoView({ block: 'nearest' });
  }
  function tab(k: number) {
    dialog
      .querySelectorAll<HTMLButtonElement>('[data-kind]')
      .forEach((b, i) => b.setAttribute('aria-pressed', String(k === i)));
    const items = panels[k][1];
    $('presets').innerHTML = items
      .map(
        ([name, command]) =>
          `<button type="button" title="${esc(command)}">${icon('Plus', 13)}${esc(name)}</button>`,
      )
      .join('');
    $('presets')
      .querySelectorAll('button')
      .forEach((b, i) => (b.onclick = () => append(items[i][1])));
  }

  function previewPlan() {
    update();
    try {
      const result = buildPlan(show, pos, lines.value, map);
      plan = result;
      const critical = needsConfirmation(show, result);
      const changed = (type: string) => result.changes.filter((e) => e.type === type).length;
      const checks = result.checks.filter((c) => c.severity !== 'info');
      const muted = result.show.fixtures.filter((f) => !f.enabled).length;
      const parts = [
        changed('cue') ? stepCount(changed('cue'), 'cue') : '',
        changed('fixture') ? stepCount(changed('fixture'), 'fixture') : '',
        changed('fx') ? stepCount(changed('fx'), 'visual effect') : '',
        changed('executor') ? stepCount(changed('executor'), 'executor') : '',
        changed('palette') ? stepCount(changed('palette'), 'palette') : '',
        changed('set') ? stepCount(changed('set'), 'piece') : '',
        changed('show') ? 'Show settings' : '',
      ].filter(Boolean);
      area.innerHTML = `<div class="sa-field"><h3>Review changes</h3>${button('revise', 'Edit steps', 'SquarePen')}</div>
       ${
         changed('executor') || result.steps.some((s) => s.executor) || result.changes.some((c) => c.executor)
           ? `<p class="sa-notice">Preview a stored playback over the cue. Applying edits never launches it.</p>
       <div class="sa-actions"><select style="flex:1" id="sa-slot" aria-label="Preview executor"><option value="">Cue only</option>${result.show.take?.length ? '<option value="-1">Full take</option>' : ''}${opts(Object.fromEntries((result.show.executors ?? []).map((x) => [x.slot, `${x.slot} · ${x.name}`])), '')}</select>
       <select style="flex:1" id="sa-step" aria-label="Playback step" hidden></select></div>`
           : ''
       }
       ${changed('palette') ? '<p class="sa-notice">Palette edits propagate to linked cue and playback layers. Unlinking keeps the current values.</p>' : ''}
       ${changed('set') ? '<p class="sa-notice">Set pieces use metres. Position is the center or, for attached pieces, the offset from a fixture.</p>' : ''}
       <ol>${result.steps.map((step, i) => `<li><span>${i + 1}</span><div><b>${esc(step.title)}</b><p>${esc(step.detail)}</p></div><button type="button" data-edit-step="${i}" aria-label="Edit step ${i + 1}">${icon('PencilRuler', 14)}</button></li>`).join('')}</ol>
       <p class="sa-counts">${result.universes} universes · ${result.pixels.toLocaleString()} pixels${muted ? ' · ' + muted + ' muted' : ''}</p>
       ${result.steps.some((s) => /\b(canopy|lattice|rake|zipper|search(lights)?|wavefront|flyout|opening fan|scissors|side sweep|tilt wave|fly out|rescore)\b/i.test(s.line)) ? '<p class="sa-notice">House movements steer the preview only. DMX holds the programmed focus.</p>' : ''}
       ${changed('fx') ? '<p class="sa-notice">Visual FX stay on the stage preview and cue sheets. No hardware commands.</p>' : ''}
       ${checks.length ? `<details class="sa-checks"><summary>Show check · ${checks.length} to review</summary>${checks.map((c) => `<p><b>${esc(c.title)}</b> ${esc(c.detail)}</p>`).join('')}</details>` : ''}
       ${result.changes.length > 10 ? `<div class="sa-filters"><input id="sa-find" type="search" placeholder="Find a name or field" aria-label="Filter changes"><select id="sa-type" aria-label="Type of change">${opts({ all: 'All changes', cue: 'Cues', fixture: 'Fixtures', fx: 'Visual effects', executor: 'Executors', palette: 'Palettes', set: 'Set pieces', show: 'Show settings' }, 'all')}</select></div>` : ''}
       <div class="sa-key"><span>Control</span><span>Original</span><span>Proposed</span></div><div id="sa-diff"></div>
       ${result.changes.length > 10 ? `<div id="sa-pages">${button('prev', 'Previous')}<span id="sa-page"></span>${button('next', 'Next')}</div>` : ''}
       `;
      let pg = 0;
      const previewExecutor = (slot?: number, step?: number) => {
        if (!proposed) display(true);
        if (slot) stageView();
        audition(slot, step);
      };
      const choose = $<HTMLSelectElement>('slot'),
        stepPick = $<HTMLSelectElement>('step');
      if (choose) {
        choose.onchange = () => previewExecutor(+choose.value || undefined);
        stepPick.onchange = () => previewExecutor(+choose.value || undefined, +stepPick.value || undefined);
      }
      let subset = result.changes;
      const page = () => {
        $('diff').innerHTML = subset.length
          ? diffPage(subset, pg)
          : '<p>No matches. Clear the filter to see all changes.</p>';
        $('diff')
          .querySelectorAll<HTMLButtonElement>('[data-peek]')
          .forEach(
            (b) =>
              (b.onclick = () => {
                audition();
                display(true, Number(b.dataset.peek));
                if (b.dataset.moment) {
                  at = Number(b.dataset.moment);
                  if (['plan', 'plot', 'pixels', 'current'].includes(camera.value)) camera.value = '0';
                }
              }),
          );
        $('diff')
          .querySelectorAll<HTMLButtonElement>('[data-slot]')
          .forEach(
            (b) =>
              (b.onclick = () =>
                previewExecutor(Number(b.dataset.slot), Number(b.dataset.step) || undefined)),
          );
        $('diff')
          .querySelectorAll<HTMLButtonElement>('[data-stage]')
          .forEach(
            (b) =>
              (b.onclick = () => {
                previewExecutor();
                stageView();
              }),
          );
        if (result.changes.length <= 10) return;
        $('pages').hidden = subset.length <= 10;
        $('page').textContent = pg + 1 + ' / ' + Math.ceil(subset.length / 10);
        action('prev').disabled = pg === 0;
        action('next').disabled = (pg + 1) * 10 >= subset.length;
      };
      page();
      if ($('prev')) {
        const filter = () => {
          const what = $<HTMLSelectElement>('type').value;
          const find = $<HTMLInputElement>('find').value.trim().toLowerCase();
          const has = (text: string) => text.toLowerCase().includes(find);
          subset = result.changes.filter(
            (e) =>
              (what === 'all' || what === e.type) &&
              (!find || has(e.name) || e.fields.some((f) => has(f.label) || has(f.before) || has(f.after))),
          );
          pg = 0;
          page();
        };
        $('find').oninput = filter;
        $('type').onchange = filter;
        action('prev').onclick = () => {
          pg--;
          page();
        };
        action('next').onclick = () => {
          pg++;
          page();
        };
      }
      const edit = (i?: number) => {
        scroll.scrollTop = 0;
        lines.focus();
        if (i !== undefined) {
          const rows = lines.value.split('\n');
          let n = 0,
            step = 0;
          for (const line of rows) {
            if (line.trim() && step++ === i) {
              lines.setSelectionRange(n, n + line.length);
              break;
            }
            n += line.length + 1;
          }
        }
      };
      action('revise').onclick = () => edit();
      area
        .querySelectorAll<HTMLButtonElement>('[data-edit-step]')
        .forEach((b, i) => (b.onclick = () => edit(i)));
      $('protect').hidden = !critical;
      const deletedEvents = (show.take?.length ?? 0) - (result.show.take?.length ?? 0);
      $('ack-text').textContent = result.replaces
        ? 'Replace the current show'
        : result.steps.some((s) => s.destructive)
          ? deletedEvents > 0
            ? 'Apply edits and discard ' + stepCount(deletedEvents, 'recorded event')
            : 'Confirm replacements and removals'
          : result.steps.some((s) => /^fx\s+(score|clear)\b/i.test(s.line))
            ? 'Replace visual effects and apply edits'
            : result.steps.some((s) => /^rescore /i.test(s.line))
              ? 'Replace all cue layers'
              : 'Confirm removals';
      const consent = $<HTMLInputElement>('ack');
      applyBtn.disabled = critical;
      if (consent)
        consent.onchange = () => {
          applyBtn.disabled = !consent.checked;
        };
      $('ready').textContent = result.replaces
        ? 'Replace with ' +
          stepCount(result.show.cues.length, 'cue') +
          ' · ' +
          stepCount(result.show.fixtures.length, 'fixture')
        : parts.join(' · ') + ' changed';
      setExamples(false);
      area.hidden = false;
      display(true, result.position.cue);
      if (changed('set')) stageView();
      const suggestion = result.steps.at(-1);
      if (suggestion?.line.match(/^desk\s+song\b/i)) previewExecutor(-1);
      else if (suggestion?.executor) previewExecutor(suggestion.executor, suggestion.executorStep);
      const fxTime = result.steps.at(-1)?.previewTime;
      if (fxTime !== undefined) {
        at = clamp(fxTime, 0, result.show.duration);
        if (['plan', 'plot', 'pixels', 'current'].includes(camera.value)) camera.value = '0';
      }
      area.scrollIntoView({ block: 'start' });
    } catch (e) {
      clearPlan();
      warning(e instanceof Error ? e.message : 'Check the step order.');
    }
  }
  const closePanel = () => dialog.close();
  const cleanup = () => {
    controller?.abort();
    dialog.classList.remove('show-assistant');
    document.body.classList.remove('sa-open');
    close();
  };
  dialog.addEventListener('close', cleanup, { once: true });
  action('exit').onclick = action('cancel').onclick = closePanel;
  action('restore').onclick = () => {
    if (!drafts.length) return;
    lines.value = drafts.pop()!;
    action('restore').hidden = !drafts.length;
    previewPlan();
  };
  const file = $<HTMLInputElement>('file');
  action('open').onclick = () => {
    file.value = '';
    file.click();
  };
  file.onchange = async () => {
    const loaded = file.files?.[0];
    if (!loaded) return;
    update();
    try {
      if (loaded.size > 24576) throw Error('Use a small text file with up to 24 steps.');
      const text = await loaded.text();
      if (!dialog.open || !file.isConnected || file.files?.[0] !== loaded) return;
      if (!text.trim() || text.includes('\0')) throw Error('Choose a saved steps file.');
      setDraft(text.trim());
      if (followup) followup.checked = true;
      previewPlan();
    } catch (e) {
      if (file.isConnected) warning(e instanceof Error ? e.message : 'The steps file could not be read.');
    }
  };
  action('clear').onclick = () => {
    setDraft('');
    update();
    setExamples(true);
    lines.focus();
    if (followup) followup.checked = false;
  };
  action('backup').onclick = () => {
    try {
      download(show.name + '.show.json', serializeTourShow(show));
    } catch (e) {
      warning(e instanceof Error ? e.message : String(e));
    }
  };
  action('download').onclick = () =>
    download(show.name + '.steps.txt', lines.value, 'text/plain;charset=utf-8');
  action('recipes').onclick = () => setExamples(Boolean($('examples').hidden));
  action('before').onclick = () => display(false);
  action('after').onclick = () => display(true);
  action('play').onclick = () => {
    playing = !playing;
    sync = false;
    stamp = 0;
    transport();
  };
  if (frozen) action('sync').hidden = true;
  action('sync').onclick = () => {
    sync = !sync;
    playing = true;
    stamp = 0;
    transport();
  };
  pick.onchange = () => {
    const index = Number(pick.value);
    jump(index);
    refreshIndex(index);
  };
  dialog.querySelectorAll<HTMLButtonElement>('[data-kind]').forEach((b, i) => (b.onclick = () => tab(i)));
  lines.oninput = update;
  lines.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      previewPlan();
    }
  };
  review.onclick = previewPlan;
  applyBtn.onclick = () => {
    if (!plan || applyBtn.disabled || !dialog.open) return;
    try {
      const index = proposed ? current : cueAt(plan.show.cues, at);
      const indexLayer = index === plan.position.cue ? plan.position.layer : 0;
      apply(plan, { ...plan.position, cue: index, layer: indexLayer });
      closePanel();
    } catch (e) {
      warning(e instanceof Error ? e.message : 'Could not apply changes.');
    }
  };
  if (launcher) {
    const ask = action('ask');
    brief.onkeydown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        ask.click();
      }
    };
    brief.oninput = () => {
      if (controller) update();
    };
    ask.onclick = async () => {
      if (controller) {
        update();
        return;
      }
      if (!brief.value.trim()) {
        brief.focus();
        return warning('Describe the changes first.');
      }
      clearPlan();
      const task = (controller = new AbortController());
      ask.textContent = 'Stop drafting';
      review.disabled = true;
      $('ready').textContent = 'Drafting with AI…';
      try {
        const text = await suggestPlan(
          brief.value,
          show,
          pos,
          followup.checked ? lines.value : '',
          task.signal,
        );
        if (task.signal.aborted || !dialog.open) return;
        controller = undefined;
        setDraft(text);
        followup.checked = true;
        previewPlan();
      } catch (e) {
        if (task.signal.aborted) return;
        update();
        warning(
          (e instanceof Error ? e.message : 'AI is unavailable.') + ' You can still edit the steps directly.',
        );
      }
    };
    followup.onchange = () => {
      if (controller) update();
    };
  }
  document.body.classList.add('sa-open');
  display(false, pos.cue);
  tab(0);
  transport();
  clearPlan();
  if (!dialog.open) dialog.showModal();
  (launcher ? brief : lines).focus({ preventScroll: true });
  return (now: number, track: number): Preview => {
    if (sync) at = clamp(track * visible.duration, 0, visible.duration - 0.00001);
    else if (playing && stamp) {
      const index = cueAt(visible.cues, at);
      const end = visible.cues[index + 1]?.time ?? visible.duration;
      at += Math.max(0, Math.min(0.1, (now - stamp) / 1000));
      if (at >= end) at = visible.cues[index].time;
    }
    stamp = now;
    const index = cueAt(visible.cues, at);
    refreshIndex(index);
    if (now - lastTime > 50) {
      lastTime = now;
      const cue = visible.cues[index];
      scrub.value = String(
        (at - cue.time) / ((visible.cues[index + 1]?.time ?? visible.duration) - cue.time),
      );
      scrub.style.setProperty('--pct', Number(scrub.value) * 100 + '%');
      scrub.setAttribute('aria-valuetext', clock(at, true));
      $('time').textContent = clock(at, true);
      const needle = $('ribbon').querySelector('i')!;
      needle.style.left = (at / visible.duration) * 100 + '%';
    }
    return {
      show: visible,
      at,
      index,
      camera: camera.value,
      fixture: proposed ? plan!.position.fixture : pos.fixture,
      running: playing,
      executor,
      executorStep,
      replayTake: requestedSlot === -1,
    };
  };
}
