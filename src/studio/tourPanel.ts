import { SYNTH_STUDY } from './nightfall';
import { openBalance } from './balancePanel';
import { recordEdits } from './programFields';
import { cueFor, withBalances } from './balancePlan';
import { TourChoices } from './tourChoicePanel';
import { TourPixelPanel, coverage } from './tourPixelPanel';
import { TourMonitor, canMonitor } from './tourMonitor';
import { fileProbe } from './fileProbe';
import { fillTour } from './tourFill';
import { isLauncher } from './audio';
import { applyTour, serializeTourShow, TourSizeError, type TourResult } from './tourShow';
import { applyTourCommands, suggestTour } from './tourCommands';
import { auditTransfer, auditCsv, type RigCheck, type CheckRow } from './tourAudit';
import { drawTourPlot } from './tourPlot';
import {
  freshTransfer,
  fixtureLabel,
  reasons,
  serializeTransfer,
  tourCsv,
  readTourFile,
  rigTemplates,
  type Transfer,
} from './tourData';
import { createShow } from './presets';
import { cueDuration } from './transition';
import { groups, roles, fixtureNumbers, resolveMask, type Show, type Fixture } from './model';
import { byId, esc, icon, opts, pad, clock, dialog, download, cueColor, type Icon } from './ui';
import { autoPatch, buildPatch } from './patch';
import { preflight } from './preflight';
import { isLamp } from './heads';
import { cameraAngles } from './gpu/camera';
import './tour.css';

const modes = {
  capability: 'Match by capability',
  spread: 'Spread across rig',
  spatial: 'One to one',
  identity: 'ID and name only',
};
const bind = { fixtures: 'Follow fixture matches', roles: 'Follow destination groups' };
const focus = { same: 'Unchanged mounts only', clear: 'Clear stored angles', copy: 'Copy compatible angles' };
const lens = {
  ...Object.fromEntries(cameraAngles.map((a, i) => [i, a.name])),
  plot: 'Elevation',
  plan: 'Top view',
  pixels: 'Pixels',
};
type Page = 'match' | 'rules' | 'pixels' | 'compare' | 'checks';
const button = (id: string, glyph: Icon | null, text: string, title = text, css = '') =>
  `<button type="button" id="tr-${id}" title="${esc(title)}" aria-label="${esc(title)}" class="${css}">${glyph ? icon(glyph) : ''}${esc(text)}</button>`;
const label = (id: string, caption: string, input: string) =>
  `<label for="tr-${id}">${esc(caption)}</label>${input}`;
const select = (id: string, values: Record<string, string>, i: string | number, caption: string) =>
  `<select id="tr-${id}" aria-label="${esc(caption)}">${opts(values, i)}</select>`;
const roleCount = (s: Show, r: string) => s.fixtures.reduce((n, f) => n + (f.group === r ? 1 : 0), 0);
const address = (f: Fixture) => f.dmxUniverse + '.' + String(f.dmxChannel).padStart(3, '0');
const item = (i: number, f: Fixture) => '#' + (i + 1) + '  ' + f.name;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const strip = (s: Show) => s.fixtures.length === 1 && s.fixtures[0].kind === 'strip';
function template(key: string) {
  const show = createShow(key);
  if (key === 'arena') show.name = rigTemplates.arena;
  return show;
}

export function openTour(
  source: Show,
  initial: number,
  save: (next: Show) => void,
  track: { buffer?: AudioBuffer; bpm: number; offset: number; sensitivity: number; title: string },
) {
  const monitor = new TourMonitor(source.bpm, source.duration, track.buffer);
  const probe = track.buffer
    ? fileProbe(track.buffer, track.bpm, track.offset, track.sensitivity)
    : undefined;
  const music = probe
    ? (time: number) => probe((time * track.buffer!.duration) / source.duration)
    : undefined;
  const soundtrack = music ? track.title : SYNTH_STUDY;
  if (!source.fixtures.length) throw Error('Add fixtures to the source show before transferring it.');
  const compact = matchMedia('(max-width:855px),(max-height:565px)');
  const ai = isLauncher(),
    abort = new AbortController(),
    { signal } = abort;
  const choices = new TourChoices(ai, music);
  const pixels = new TourPixelPanel();
  const q = <T extends HTMLElement = HTMLElement>(id: string) => byId<T>('tr-' + id);
  const field = (id: string) => q<HTMLInputElement>(id);
  const btn = (id: string) => q<HTMLButtonElement>(id);
  const set = (id: string, value: string) => {
    const el = q(id);
    if (el.textContent !== value) el.textContent = value;
  };
  const first = source.fixtures.length !== 400 ? 'amphitheatre'
    : source.cues.some(c => c.pixels) ? 'arena' : 'sandstone';
  let version = 0,
    loadId = 0,
    tab: Page = 'match',
    selected = 0,
    index = initial,
    selectedStep: Pick<CheckRow, 'cue' | 'slot' | 'step' | 'name'> | undefined;
  let balancePreview: ReturnType<typeof openBalance> | undefined;
  let program = source;
  let graph = false;
  let from = false,
    top = false,
    playing = true,
    start = performance.now(),
    age = 0;
  const sizeNote =
    'Fixture selections would exceed 16 MiB. This draft follows destination groups. Check which lights receive group layers before applying.';
  function propose(t: Transfer, allowGroups = false, score = program) {
    try {
      return { transfer: t, result: applyTour(score, t.destination, t.rules, t.aim, t.selection) };
    } catch (e) {
      if (!allowGroups || t.saved || t.selection !== 'fixtures' || !(e instanceof TourSizeError)) throw e;
      const transfer: Transfer = { ...t, selection: 'roles', notes: [...t.notes, sizeNote] };
      return { transfer, result: applyTour(score, t.destination, t.rules, t.aim, transfer.selection) };
    }
  }
  // Some protected moves cannot transfer to the first example rig. Keep the
  // picker available with an identity preview until a compatible rig is chosen.
  let preset: string = first;
  function initialDraft() {
    try {
      return propose(freshTransfer(source, template(first)), true);
    } catch (e) {
      const t = freshTransfer(source, structuredClone(source), ['Choose a compatible destination. ' + message(e)]);
      t.rules = { mode: 'identity', roles: {}, pins: Object.fromEntries(source.fixtures.map((f) => [f.id, [f.id]])) };
      preset = 'file';
      return propose(t, true);
    }
  }
  let { transfer, result } = initialDraft();
  if (result.pixels) tab = 'pixels';
  let patch = buildPatch(result.show.fixtures);
  let notes: string[] = [],
    clips: RigCheck | undefined,
    scan: AbortController | undefined;
  let search = '',
    filter = 'all',
    page = 0,
    firstTarget = -1;
  const limit = 60;
  const stack: { transfer: Transfer; preset: string; program: Show }[] = [];
  const links = () => result.links;
  const src = source.fixtures;
  const dest = () => transfer.destination;
  const dst = () => dest().fixtures;
  const targets = () => links()[selected].targets;
  const current = () => src[selected];
  const before = () => (from ? source : result.show);
  function opening() {
    dialog.className = 'tr-dialog';
    dialog.setAttribute('aria-label', 'Rig transfer');
    document.body.classList.add('tr-open');
    dialog.innerHTML = `<div class="tr-top">
   <h2>${icon('Cable', 20)}Rig transfer</h2>
   <div class="tr-path"><span title="${esc(source.name)}">${esc(source.name)}</span>${icon('ArrowRight')}${select('destination', rigTemplates, first, 'Destination rig')}</div>
   <div class="tr-line">${button('import', 'FolderOpen', 'Open rig', 'Open a Studio show, rig, saved map, production ZIP, CSV or MVR', 'box')}
   <input type="file" id="tr-file" hidden accept=".json,.zip,.csv,.mvr">
   ${button('undo', 'Undo2', '', 'Undo the last change to this map')}${button('close', 'X', '', 'Discard transfer')}</div></div>
   <div class="tr-source">
    <div class="tr-list-head"><div class="tr-line"><h3>Source fixtures</h3><span id="tr-count"></span></div>
    <div class="tr-line"><input id="tr-search" type="search" aria-label="Find source by name, number or group" placeholder="Find fixture…">
    ${select('filter', { all: 'All', none: 'Missing', pins: 'Pinned', multiple: 'Clones', different: 'Changed type' }, 'all', 'Filter source list')}</div></div>
    <div id="tr-list"></div><div class="tr-line" id="tr-pages">${button('prev', 'SkipBack', '', 'Previous page')}<small id="tr-page"></small>${button('next', 'SkipForward', '', 'Next page')}</div>
    <div class="tr-compose">
     <div class="tr-line"><h3>${icon(ai ? 'Sparkles' : 'Rows3')}${ai ? 'AI mapping' : 'Mapping commands'}</h3>${button('example', null, 'Example')}</div>
     <textarea id="tr-text" rows="3" maxlength="5800" aria-label="Mapping commands" spellcheck="false" placeholder="${ai ? 'Describe the assignment or enter commands…' : 'match spread&#10;clone 1 to 1-3'}"></textarea>
     <div class="tr-line">${ai ? button('ask', 'Sparkles', 'Draft with AI', 'Draft mapping commands with AI', 'box') : ''}${button('try', 'Play', 'Try edits', 'Apply commands to the draft only', 'box')}</div>
     <small id="tr-response">One command per line. Pins override automatic matching.</small>
    </div>
   </div>
   <div class="tr-stage">
     <div class="tr-line tr-preview">
        <div class="tr-line tr-switch">${button('before', null, 'Original', 'View the original rig at this cue')}${button('after', null, 'New rig', 'View the destination rig at this cue')}</div>
        ${select('camera', lens, 0, 'Preview camera')}
     </div>
     <div class="tr-ghost"><span id="tr-preview-label"></span><span>Preview only</span></div>
     <div class="tr-transport">
       ${button('play', 'Pause', '', 'Pause rehearsal loop', 'box')}
       ${canMonitor(source.duration, track.buffer) ? button('listen', 'VolumeX', '', 'Listen to ' + soundtrack, 'box') : ''}
       <i id="tr-color"></i>
       ${select('cue', Object.fromEntries(source.cues.map((c, i) => [i, pad(i + 1) + ' · ' + c.name])), initial, 'Audition cue')}
       <input type="range" min="0" max="1" step=".001" id="tr-scrub" aria-label="Cue preview position"><output id="tr-time"></output>
     </div>
   </div>
   <div class="tr-diagram">
     <div class="tr-line"><span id="tr-origin">Source · ${src.length}</span><div class="tr-line tr-diagram-mode">${button('plot', 'PencilRuler', 'Front', 'Switch between front and top plots')}${button('graph', 'Activity', 'Levels', 'Compare sampled RGB per cue')}</div><span id="tr-target"></span></div>
     <div id="tr-chart" hidden></div>
    <canvas id="tr-map" aria-label="Select the source fixture on the left and pin destinations on the right. Fixture numbers are also available in Match."></canvas>
   </div>
   <div class="tr-options">
    <div class="tr-tabs"><button data-tr="match">Match</button><button data-tr="rules">Groups</button><button data-tr="pixels" id="tr-pixels" hidden>Pixels</button><button data-tr="compare">Compare</button><button data-tr="checks" id="tr-checks">Review</button></div>
    <div id="tr-settings"></div>
   </div>
   <div class="tr-foot"><div class="tr-status"><div id="tr-state" role="status"></div>${button('jump', null, 'Match ↓', 'Jump between the preview and the current panel')}</div>
     <div class="tr-line">${button('csv', 'FileText', 'CSV', 'Export the full fixture map', 'box')}${button('mapfile', 'Save', 'Save map', 'Export reusable rules and destination rig', 'box')}
     ${button('export', 'Download', 'Show', 'Download a new show without changing the original', 'box')}
     ${button('apply', 'Check', 'Apply rig', 'Replace the rig in this show · one Undo step', 'primary')}</div>
   </div>`;
  }
  function feedback(msg: string, bad = false) {
    q('state').classList.toggle('tr-bad', bad);
    set('state', msg);
  }
  function attempt(fn: () => unknown) {
    try {
      fn();
    } catch (e) {
      feedback(message(e), true);
    }
  }
  function control(id: string, fn: () => unknown) {
    btn(id).onclick = () => attempt(fn);
  }
  function choose(id: string, fn: (value: string) => void) {
    field(id).onchange = () => attempt(() => fn(field(id).value));
  }
  function audition(row: CheckRow) {
    selectedStep = row.slot ? row : undefined;
    index = row.cue;
    from = false;
    resetPreview();
    if (compact.matches) dialog.scrollTop = 0;
  }
  function highlight() {
    if (!clips) return;
    const row = selectedStep
      ? clips.rows.find((r) => r.slot === selectedStep!.slot && r.step === selectedStep!.step)
      : clips.rows[index];
    if (!row) return;
    const i = clips.rows.indexOf(row);
    function reveal(el: HTMLElement) {
      const panel = el.parentElement!;
      const a = el.getBoundingClientRect(),
        b = panel.getBoundingClientRect();
      if (a.top < b.top || a.bottom > b.bottom) panel.scrollTop += a.top - b.top - (b.height - a.height) / 2;
    }
    const check = dialog.querySelector<HTMLElement>('[data-check="' + i + '"]');
    if (check) {
      dialog.querySelector('[data-check][aria-current]')?.removeAttribute('aria-current');
      check.setAttribute('aria-current', 'true');
      reveal(check);
    }
    if (!graph) return;
    const el = q('chart');
    el.querySelector('.tr-selected')?.classList.remove('tr-selected');
    const active = el.querySelector<HTMLElement>('[data-bar="' + clips.rows.indexOf(row) + '"]');
    active?.classList.add('tr-selected');
    if (active) {
      const a = active.getBoundingClientRect(),
        b = active.parentElement!.getBoundingClientRect();
      if (a.left < b.left || a.right > b.right)
        active.parentElement!.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
    }
    set(
      'reading',
      row.name +
        '  ·  ' +
        (100 * row.before.light).toFixed(1) +
        '% → ' +
        (100 * row.after.light).toFixed(1) +
        '%' +
        (row.change ? '  ·  ' + row.change : ''),
    );
  }
  function diagram() {
    if (!clips) graph = false;
    q('chart').hidden = !graph;
    q('map').hidden = graph;
    btn('graph').hidden = !clips;
    btn('plot').hidden = graph;
    set('origin', graph ? 'Original' : 'Source · ' + src.length);
    set('target', graph ? 'New rig' : 'Destination · ' + dst().length);
    btn('graph').innerHTML = graph ? icon('Grid2x2', 14) + 'Plot' : icon('Activity', 14) + 'Levels';
    btn('graph').title = graph ? 'Back to fixture assignments' : 'Compare sampled pixel levels';
    btn('graph').setAttribute('aria-label', btn('graph').title);
    if (!graph || !clips) {
      draw();
      return;
    }
    const rows = clips.rows;
    const scale = Math.max(
      0.05,
      Math.ceil(Math.max(...rows.flatMap((x) => [x.before.light, x.after.light])) * 20) / 20,
    );
    q('chart').innerHTML =
      `<div class="tr-line tr-caption"><small>Mean pixel level · ${Math.round(scale * 100)}% scale</small><span id="tr-reading"></span></div><div class="tr-bars">${rows
        .map((row, i) => {
          const name = row.slot ? 'P' + row.slot + '.' + (row.step! + 1) : pad(row.cue + 1);
          const title =
            name +
            ' · ' +
            row.name +
            ' · ' +
            (100 * row.before.light).toFixed(1) +
            '% → ' +
            (100 * row.after.light).toFixed(1) +
            '%';
          return `<button data-bar="${i}" class="${row.change ? 'tr-notice' : ''}" aria-label="${esc(title)}" title="${esc(title)}"><i><b style="height:${(100 * row.before.light) / scale}%"></b><b style="height:${(100 * row.after.light) / scale}%"></b></i><span>${name}</span></button>`;
        })
        .join('')}</div>`;
    highlight();
  }
  function draw() {
    if (!signal.aborted && dialog.open)
      drawTourPlot(
        q<HTMLCanvasElement>('map'),
        source,
        dest(),
        links(),
        selected,
        top,
        (i) =>
          attempt(() => {
            search = '';
            filter = 'all';
            field('search').value = '';
            field('filter').value = 'all';
            page = Math.floor(i / limit);
            pick(i, true);
          }),
        (i) => attempt(() => toggleTarget(i)),
      );
  }
  function matches() {
    const term = search.trim().toLowerCase();
    const kinds = new Map(dst().map((f) => [f.id, f.kind]));
    return links().flatMap((l, i) => {
      const f = src[i];
      if (
        (filter === 'none' && l.targets.length) ||
        (filter === 'pins' && !Object.hasOwn(transfer.rules.pins, l.source)) ||
        (filter === 'multiple' && l.targets.length <= 1) ||
        (filter === 'different' && !l.targets.some((id) => kinds.get(id) !== f.kind))
      )
        return [];
      if (
        term &&
        !(
          (i + 1).toString() === term ||
          [f.name, fixtureLabel(f), f.group, groups[f.group], address(f)]
            .join(' ')
            .toLowerCase()
            .includes(term)
        )
      )
        return [];
      return [i];
    });
  }
  function list(reveal = false) {
    const all = matches();
    const n = Math.max(1, Math.ceil(all.length / limit));
    page = Math.min(page, n - 1);
    const numbers = new Map(dst().map((f, i) => [f.id, i + 1]));
    const rows = all.slice(page * limit, (page + 1) * limit);
    const el = q('list'),
      scroll = el.scrollTop;
    el.innerHTML =
      rows
        .map((i) => {
          const f = src[i],
            l = links()[i],
            count = l.targets.length;
          const title = count === 1 ? '#' + numbers.get(l.targets[0]) : count ? count + ' units' : '—';
          return `<button class="tr-fixture ${i === selected ? 'chosen' : ''} ${count ? '' : 'tr-empty'}" data-src="${i}" aria-pressed="${selected === i}" title="${esc(item(i, f) + ' · ' + fixtureLabel(f) + ' · ' + address(f))}"><b>${pad(i + 1)}</b><span>${esc(f.name)}<small>${esc(groups[f.group])} · ${address(f)}</small></span><em>${title}<small>${reasons[l.reason]}</small></em></button>`;
        })
        .join('') || '<p>No matches in this filter.</p>';
    el.scrollTop = scroll;
    if (reveal) {
      const hit = el.querySelector<HTMLElement>('.chosen');
      if (hit) {
        const a = hit.getBoundingClientRect(),
          b = el.getBoundingClientRect();
        if (a.top < b.top || a.bottom > b.bottom) el.scrollTop += a.top - b.top - (b.height - a.height) / 2;
      }
    }
    set('count', all.length + ' / ' + src.length);
    q('pages').hidden = n === 1;
    set('page', page + 1 + ' / ' + n);
    btn('prev').disabled = !page;
    btn('next').disabled = page + 1 >= n;
  }
  function pick(i: number, reveal = false) {
    if (!src[i]) return;
    selected = i;
    tab = 'match';
    list(reveal);
    settings();
    draw();
    showPreview();
  }
  function applyDraft(input: Transfer, key = preset, remember = true, newRig = false, score = program) {
    const { transfer: next, result: candidate } = propose(input, newRig, score);
    const check = buildPatch(candidate.show.fixtures);
    if (remember) {
      stack.push({ transfer, preset, program });
      if (stack.length > 24) stack.shift();
    }
    choices.reset();
    version++;
    loadId++;
    scan?.abort();
    scan = undefined;
    clips = undefined;
    const changed = dest() !== next.destination;
    if (changed || newRig) pixels.reset();
    if (newRig) tab = candidate.pixels ? 'pixels' : 'match';
    program = score;
    transfer = next;
    result = candidate;
    patch = check;
    preset = key;
    if (changed) {
      selected = page = 0;
      filter = 'all';
      search = '';
      field('filter').value = 'all';
      field('search').value = '';
      from = false;
      field('camera').value = strip(result.show) ? 'pixels' : '0';
    }
    refresh();
  }
  function refresh() {
    const opts = preset === 'file' ? { file: dest().name, ...rigTemplates } : rigTemplates;
    field('destination').innerHTML = Object.entries(opts)
      .map(
        ([key, text]) => `<option value="${key}" ${key === preset ? 'selected' : ''}>${esc(text)}</option>`,
      )
      .join('');
    const other = preflight(result.show, patch)
      .filter((x) => x.severity !== 'info')
      .map((x) => x.title + ' · ' + x.detail);
    notes = [...new Set([...patch.errors, ...transfer.notes, ...result.warnings, ...other])];
    set('target', 'Destination · ' + dst().length);
    btn('undo').disabled = !stack.length;
    const missing = links().filter((l) => !l.targets.length).length;
    feedback(
      src.length -
        missing +
        ' of ' +
        src.length +
        ' sources matched · ' +
        (dst().length - result.unassigned.length) +
        ' of ' +
        dst().length +
        ' destinations assigned',
    );
    list();
    settings();
    diagram();
    showPreview();
  }
  function pin(ids: string[] | undefined) {
    const rules = structuredClone(transfer.rules);
    const map = new Map(Object.entries(rules.pins));
    if (ids === undefined) map.delete(current().id);
    else map.set(current().id, ids);
    rules.pins = Object.fromEntries(map);
    applyDraft({ ...transfer, rules });
  }
  function toggleTarget(i: number) {
    const f = dst()[i];
    if (!f) return;
    const ts = new Set(targets());
    if (ts.has(f.id)) ts.delete(f.id);
    else ts.add(f.id);
    pin([...ts]);
    tab = 'match';
    settings();
  }
  function change(commands: string) {
    const next = applyTourCommands(source, dest(), transfer.rules, commands);
    applyDraft({ ...transfer, rules: next });
  }
  function settings() {
    btn('pixels').hidden = !result.pixels;
    if (!result.pixels && tab === 'pixels') tab = 'match';
    if (tab !== 'pixels') pixels.cancel();
    for (const x of dialog.querySelectorAll<HTMLElement>('[data-tr]')) {
      x.classList.toggle('active', x.dataset.tr === tab);
      x.setAttribute('aria-pressed', String(x.dataset.tr === tab));
    }
    const total = notes.length + (clips?.rows.filter((r) => r.change).length ?? 0);
    set('checks', 'Review' + (total && !result.pixels ? ' · ' + total : ''));
    btn('checks').title = total + ' items to review';
    const panel = q('settings');
    if (tab !== 'compare') choices.cancel();
    const old = panel.dataset.tab === tab ? panel.scrollTop : 0;
    panel.dataset.tab = tab;
    if (tab === 'match') assign(panel);
    if (tab === 'rules') routes(panel);
    if (tab === 'pixels' && result.pixels)
      pixels.open(panel, result.pixels, transfer.rules, previewCue(), ai, change);
    if (tab === 'compare')
      choices.open(panel, program, transfer, (option) =>
        attempt(() => {
          change(option.commands);
          field('text').value = option.commands;
          set('response', 'Inspect this map or use Undo to go back.');
          tab = 'match';
          settings();
          if (compact.matches) dialog.scrollTop = 0;
        }),
      );
    if (tab === 'checks') {
      review(panel);
      highlight();
    }
    panel.scrollTop = old;
    jumpLabel();
    btn('apply').disabled = tab === 'checks' && (!patch.valid || !!scan);
    btn('export').disabled = tab === 'checks' && (!patch.valid || !!scan);
    btn('apply').title =
      tab === 'checks' ? 'Apply the reviewed rig as one undo step' : 'Review the transferred show';
    btn('apply').setAttribute('aria-label', tab === 'checks' ? 'Apply rig' : 'Review rig');
    btn('apply').innerHTML =
      icon(tab === 'checks' ? 'Check' : 'ChevronRight') + (tab === 'checks' ? 'Apply rig' : 'Review rig');
  }

  function metrics() {
    return `<div class="tr-metrics"><div><b>${dst().length.toLocaleString()}</b> fixtures</div><div><b>${patch.pixels.toLocaleString()}</b> pixels</div><div><b>${patch.universes.length}</b> universes</div></div>`;
  }
  function fillOptions() {
    if (!result.unassigned.length) return '';
    const remaining = new Set(result.unassigned);
    const to = roles.filter((r) => dst().some((f) => f.group === r && remaining.has(f.id)));
    const donors = roles.filter((r) =>
      src.some((f, i) => f.group === r && f.enabled && links()[i].reason !== 'skip'),
    );
    if (!donors.length) return '';
    const chosen = donors.includes('rim') ? 'rim' : donors.includes('truss') ? 'truss' : donors[0];
    return `<div class="tr-fill">
    <div class="tr-line"><h3>${result.unassigned.length} without a match</h3>${button('fill', 'Plus', 'Fill', 'Pin these extra destinations to the selected source group', 'box')}</div>
    <div class="tr-line">${select('extra', Object.fromEntries([...(to.length > 1 ? [['all', 'All spare']] : []), ...to.map((r) => [r, groups[r]])]), to.length > 1 ? 'all' : to[0], 'Unassigned destination group')}
    <span>from</span>${select('donor', Object.fromEntries(donors.map((r) => [r, groups[r]])), chosen, 'Source group to copy')}</div>
    ${transfer.selection === 'roles' ? '<small>Use fixture matches to include these pins in group layers.</small>' : ''}
   </div>`;
  }
  function assign(panel: HTMLElement) {
    const f = current(),
      l = links()[selected];
    const ids = new Set(targets()),
      ts = dst().flatMap((t, j) => (ids.has(t.id) ? [j] : []));
    const byType = ts.filter((i) => dst()[i].kind !== f.kind).length;
    panel.innerHTML = `${metrics()}${transfer.notes.includes(sizeNote) ? '<p class="tr-warn">' + sizeNote + '</p>' : ''}${fillOptions()}
   ${label('mode', 'Match fixtures', select('mode', modes, transfer.rules.mode, 'Automatic match method'))}
   <p>${transfer.rules.mode === 'capability' ? 'Keep beam and pixel families separate across groups. Fill spare pixels explicitly if they should carry color.' : transfer.rules.mode === 'identity' ? 'Use shared IDs or a unique name and fixture type.' : transfer.rules.mode === 'spatial' ? 'Match one light at a time by identity, group, capability and position.' : 'Match by identity and position, then distribute extra fixtures within each group.'}</p>
   ${label('selection', 'Cue and playback layers', select('selection', bind, transfer.selection, 'Which lights receive each layer'))}
   <p>${transfer.selection === 'fixtures' ? 'Store the mapped selection in every layer. Skipped lights stay out.' : 'Group layers follow the new rig. Pins and skips affect explicit selections and focus only.'}</p>
   <div class="tr-focus"><div class="tr-line"><h3>${esc(item(selected, f))}</h3><em>${reasons[l.reason]}</em></div>
   <small>${esc(fixtureLabel(f))} · ${esc(groups[f.group])} · ${address(f)}</small>
   <div class="tr-destinations">${
     ts
       .slice(0, 6)
       .map(
         (i) =>
           `<button data-remove="${i}" title="${esc('Remove ' + item(i, dst()[i]) + ' from this selection')}"><span>${esc(item(i, dst()[i]))}</span><small>${address(dst()[i])}</small>${icon('X', 12)}</button>`,
       )
       .join('') || '<p>No assigned destination. Pin a fixture below or change the group route.</p>'
   }
   ${ts.length > 6 ? '<small>+ ' + (ts.length - 6) + ' more</small>' : ''}</div>
   ${byType ? '<p class="tr-warn">' + byType + ' destination' + (byType === 1 ? ' has a different type.' : 's differ in type.') + ' Check the effect.</p>' : ''}
   ${label('pins', 'Destination numbers', `<div class="tr-line"><input id="tr-pins" type="text" spellcheck="false" placeholder="1, 3-6" value="${fixtureNumbers(targets(), dst())}">${button('pin', null, 'Pin', 'Pin this list of destinations', 'box')}</div>`)}
   <small>Or click a fixture on the right plot to toggle it.</small>
   <div class="tr-line tr-pair">${button('skip', 'EyeOff', 'Skip', 'Remove this assignment', 'box')}${button('release', 'RotateCcw', 'Auto', 'Release this override', 'box')}</div>
   </div>
   ${label('aim', 'Stored pan and tilt', select('aim', focus, transfer.aim, 'Stored pan and tilt'))}
   <p>${transfer.aim === 'copy' ? 'Angles refer to the old mounts. Recheck every position.' : 'Point palettes follow the venue dimensions. Raw angles depend on how each fixture is mounted.'}</p>`;
    if (q('fill'))
      control('fill', () => {
        const rules = fillTour(
          source,
          dest(),
          transfer.rules,
          field('extra').value as (typeof roles)[number] | 'all',
          field('donor').value as (typeof roles)[number],
        );
        applyDraft({ ...transfer, rules });
      });
    choose('mode', (value) => {
      try {
        applyDraft({ ...transfer, rules: { ...transfer.rules, mode: value as keyof typeof modes } });
      } finally {
        field('mode').value = transfer.rules.mode;
      }
    });
    choose('selection', (v) => {
      try {
        applyDraft({
          ...transfer,
          selection: v as Transfer['selection'],
          notes: transfer.notes.filter((n) => n !== sizeNote),
        });
      } finally {
        field('selection').value = transfer.selection;
      }
    });
    choose('aim', (v) => {
      try {
        applyDraft({ ...transfer, aim: v as Transfer['aim'] });
      } finally {
        field('aim').value = transfer.aim;
      }
    });
    control('pin', () => {
      if (!field('pins').value.trim()) throw Error('Enter destination numbers or choose Skip.');
      pin(resolveMask(field('pins').value, dst()));
    });
    field('pins').onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        btn('pin').click();
      }
    };
    control('skip', () => pin([]));
    control('release', () => pin(undefined));
    btn('release').disabled = !Object.hasOwn(transfer.rules.pins, f.id);
    panel
      .querySelectorAll<HTMLButtonElement>('[data-remove]')
      .forEach((el) => (el.onclick = () => attempt(() => toggleTarget(+el.dataset.remove!))));
  }
  function routes(panel: HTMLElement) {
    const available = roles.filter((r) => roleCount(dest(), r) > 0);
    panel.innerHTML = `<h3>Group routes</h3><p>Redirect a whole section to the group doing its job at this venue. Pinned fixtures keep priority.</p>
   <div class="tr-routes">${roles
     .filter((r) => roleCount(source, r) > 0)
     .map((r) => {
       const route = transfer.rules.roles[r];
       const same = available.includes(r);
       return `<div><label for="tr-route-${r}">${esc(groups[r])} · ${roleCount(source, r)}</label>
     ${select('route-' + r, { auto: same ? 'Auto · ' + groups[r] : 'Auto · no group', ...Object.fromEntries(available.map((t) => [t, groups[t] + ' · ' + roleCount(dest(), t)])), skip: 'Skip group' }, route === null ? 'skip' : (route ?? 'auto'), groups[r] + ' destination')}</div>`;
     })
     .join('')}</div>
   <p>${transfer.selection === 'fixtures' ? 'Fixtures mode keeps the resulting matches fixed.' : 'Group mode keeps ordinary layer selections dynamic.'} A destination can only be assigned to one individual source.</p>
   <div class="tr-note"><h3>${Object.keys(transfer.rules.pins).length} pinned or skipped</h3><p>Restore automatic assignments for all fixtures and groups.</p>${button('clear', 'RotateCcw', 'Clear overrides', 'Keep the match method and remove pins and routes', 'box')}</div>`;
    for (const r of roles) {
      if (!q('route-' + r)) continue;
      choose('route-' + r, (v) => {
        const rules = structuredClone(transfer.rules);
        if (v === 'auto') delete rules.roles[r];
        else rules.roles[r] = v === 'skip' ? null : (v as typeof r);
        try {
          applyDraft({ ...transfer, rules });
        } catch (e) {
          settings();
          throw e;
        }
      });
    }
    control('clear', () => change('clear overrides'));
  }
  function review(panel: HTMLElement) {
    const changed = clips?.rows.filter((r) => !!r.change) ?? [];
    const noHeads = dst().some(isLamp) ? 0 : changed.filter(row => row.change === 'No lit heads').length;
    const unused = clips?.unused ?? [];
    const unassigned = new Set(result.unassigned);
    const kinds = new Map(dst().map((f) => [f.id, f.kind]));
    const different = links().filter((l, i) => l.targets.some((id) => kinds.get(id) !== src[i].kind));
    const risk = !!(
      !clips ||
      different.length ||
      result.warnings.length ||
      transfer.notes.includes(sizeNote) ||
      result.unassigned.length ||
      result.lostFocus ||
      result.emptyLayers ||
      transfer.aim === 'copy' ||
      changed.some((r) => r.change === 'Lost light' || r.change === 'New light') ||
      links().some((l) => !l.targets.length)
    );
    panel.innerHTML = `${metrics()}
    <div class="tr-line tr-section"><h3 class="${patch.valid ? 'tr-ok' : 'tr-warn'}">${icon(patch.valid ? 'Check' : 'CircleHelp')} ${patch.valid ? 'Addresses valid' : 'Patch conflict'}</h3>
     ${button('repatch', 'Cable', 'Repatch', 'Assign sequential addresses starting at 1.001', 'box')}</div>
    <p>${result.lostFocus} stored positions removed · ${result.emptyLayers} empty layers</p>
    ${different.length ? `<div class="tr-diff">${button('types', 'CircleHelp', different.length + ' sources changed fixture type', 'Filter sources by changed type', 'box')}<small>Check movement, optics and pixel counts. A different type can lose parts of a look even if it lights up.</small></div>` : ''}
    <div class="tr-line tr-section"><h3>Render check</h3>${button('scan', scan ? 'CircleStop' : 'Play', scan ? 'Stop' : clips ? 'Run again' : 'Run check', 'Compare light output in each cue and playback step', 'box')}</div>
    ${result.pixels ? '<p id="tr-px-coverage">' + coverage(result.pixels) + ' · Pixel routing</p>' : ''}
    <p id="tr-progress">${scan ? 'Rendering…' : clips ? clips.rows.length + ' looks checked · ' + changed.length + ' changes to review · ' + unused.length + ' fixtures never lit' : 'Sample each look three times. Check for lost light before saving.'}</p>
    ${noHeads ? `<p id="tr-head-note">This rig has no heads or spots. ${noHeads} ${noHeads === 1 ? 'look still lights' : 'looks still light'} other fixtures without the original beams.</p>` : ''}
    <p class="tr-signal">${icon('Music2', 13)} ${esc(soundtrack)}${music ? ' · sampled from file' : ''}</p>
    ${scan ? '' : button('balance', 'Gauge', 'Balance look', 'Adjust this look on the destination rig', 'box')}
    ${program === source ? '' : '<p>Cue balance edits are in the show. Map files only save fixture assignments.</p>'}
    ${
      clips
        ? `<div class="tr-checklist">${clips.rows.map((r, i) => `<button data-check="${i}" class="${r.change ? 'tr-change' : ''}" title="${esc(r.name + ' · ' + r.before.lit + ' to ' + r.after.lit + ' lit fixtures')}"><span>${r.slot ? 'P' + r.slot + '.' + (r.step! + 1) : pad(r.cue + 1)} ${esc(r.name)}</span><b>${r.before.lit} → ${r.after.lit}</b>${r.change ? `<small>${r.change}</small>` : ''}</button>`).join('')}</div>
    <small>Lit fixtures, original → destination. Select a row to inspect the look. Levels use simulated RGB values. Playback steps are isolated at the stored fader level. Multiply previews show the filter color over black using Replace.</small>
    ${unused.length ? '<p>Never lit · ' + unused.slice(0, 15).join(', ') + (unused.length > 15 ? '…' : '') + '</p>' : ''}
    ${button('audit', 'Download', 'Check CSV', 'Download the cue and playback check', 'box')}`
        : ''
    }
    <h3 class="tr-section">Review notes · ${notes.length}</h3>
    ${notes.map((x) => `<p class="tr-finding">${esc(x)}</p>`).join('') || '<p>No automated findings. Verify the patch and focus in the venue.</p>'}
    ${unassigned.size ? `<p>Unassigned · ${esc(fixtureNumbers([...unassigned], dst()).slice(0, 360))}</p>` : ''}
    <p>The new rig brings its patch, venue and scenery. Music, cues, effects and playbacks stay with the source show.</p>
    ${risk ? `<label class="tr-confirm"><input type="checkbox" id="tr-consent">I reviewed the selections, focus and check results.${!clips ? ' The render check is incomplete.' : ''}</label>` : ''}`;
    if (different.length)
      control('types', () => {
        field('filter').value = filter = 'different';
        field('search').value = search = '';
        page = 0;
        pick(links().indexOf(different[0]), true);
        if (compact.matches) dialog.querySelector('.tr-source')!.scrollIntoView({ block: 'start' });
      });
    control('repatch', () =>
      applyDraft({
        ...transfer,
        destination: { ...dest(), fixtures: autoPatch(dst()) },
        notes: [...transfer.notes, 'Sequential addresses have replaced the destination patch.'],
      }),
    );
    control('scan', () => {
      if (scan) {
        scan.abort();
        scan = undefined;
        settings();
        return;
      }
      void check();
    });
    if (!scan)
      control('balance', () => {
        const opening = version;
        let kept = false;
        balancePreview = openBalance(
          result.show,
          selectedStep ?? { cue: index },
          (edited) => {
            if (opening !== version) throw Error('The rig changed. Reopen Cue balance.');
            applyDraft(transfer, preset, true, false, withBalances(program, edited));
            kept = true;
          },
          track,
          {
            reference: source,
            onClose: (look) => {
              balancePreview = undefined;
              if (signal.aborted) return;
              if (opening === version || kept) {
                selectedStep = look.slot ? { ...look, name: cueFor(result.show, look).name } : undefined;
                index = look.cue;
                from = false;
                resetPreview();
                if (kept) void check();
              }
            },
          },
        );
        monitor.cancel();
      });
    if (clips) control('audit', () => download('Rig-check.csv', auditCsv(clips!), 'text/csv;charset=utf-8'));
    panel.querySelectorAll<HTMLButtonElement>('[data-check]').forEach(
      (el) =>
        (el.onclick = () => {
          const row = clips!.rows[+el.dataset.check!];
          audition(row);
        }),
    );
  }
  async function check() {
    const controller = (scan = new AbortController());
    settings();
    try {
      const checks = await auditTransfer(
        source,
        result.show,
        controller.signal,
        (n, total) => {
          if (q('progress')) set('progress', 'Rendering ' + n + ' of ' + total + ' looks…');
        },
        music,
      );
      if (controller.signal.aborted) return;
      clips = checks;
      graph = true;
      diagram();
      feedback(
        'Checked ' +
          checks.rows.length +
          ' looks · ' +
          checks.rows.filter((x) => x.change).length +
          ' changes to review',
      );
    } catch (e) {
      if (!controller.signal.aborted) feedback(message(e), true);
    } finally {
      if (scan === controller) {
        scan = undefined;
        if (!signal.aborted) settings();
      }
    }
  }
  function previewCue() {
    const s = before();
    return selectedStep
      ? (s.executors?.find((x) => x.slot === selectedStep!.slot)?.steps[selectedStep.step!] ?? s.cues[index])
      : s.cues[index];
  }
  function showPreview() {
    firstTarget = indexOfTarget(result, selected);
    const s = before(),
      f = from ? src[selected] : dst()[firstTarget];
    const cue = previewCue();
    if (tab === 'pixels' && result.pixels) pixels.cue(q('settings'), result.pixels, cue);
    q('color').style.background = cueColor(cue);
    field('cue').querySelector('option[value="step"]')?.remove();
    if (selectedStep)
      q<HTMLSelectElement>('cue').add(
        new Option('P' + selectedStep.slot + ' · ' + selectedStep.name, 'step'),
      );
    field('cue').value = selectedStep ? 'step' : String(index);
    highlight();
    set(
      'preview-label',
      selectedStep
        ? 'P' + selectedStep.slot + ' · ' + cue.name
        : f
          ? f.name + ' · ' + address(f)
          : result.pixels ? coverage(result.pixels) : 'No paired fixture',
    );
    btn('before').classList.toggle('active', from);
    btn('after').classList.toggle('active', !from);
    for (const id of ['before', 'after'])
      btn(id).setAttribute('aria-pressed', String(btn(id).classList.contains('active')));
    const camera = field('camera');
    if (strip(s)) camera.value = 'pixels';
    else if (camera.value === 'pixels' && strip(from ? result.show : source)) camera.value = '0';
  }
  function duration() {
    return selectedStep
      ? Math.min(4, source.duration)
      : (source.cues[index + 1]?.time ?? source.duration) - source.cues[index].time;
  }
  let listen = false;
  function soundIcon() {
    if (!btn('listen')) return;
    const b = btn('listen');
    b.innerHTML = icon(monitor.loading ? 'CircleStop' : listen ? 'Volume2' : 'VolumeX');
    b.setAttribute('aria-pressed', String(listen));
    b.classList.toggle('active', listen);
    b.title = (monitor.loading ? 'Cancel mix of ' : listen ? 'Mute ' : 'Listen to ') + soundtrack;
    b.setAttribute('aria-label', b.title);
  }
  function silent() {
    listen = false;
    monitor.cancel();
    soundIcon();
    feedback('Cannot play the cue audio. The visual loop remains available.', true);
  }
  function syncSound() {
    if (!listen || !playing) monitor.cancel();
    else if (!monitor.loading) {
      try {
        if (monitor.active) monitor.loop(source.cues[index].time, duration(), age);
        else
          monitor.prepare(() => {
            if (playing && listen && !signal.aborted) {
              monitor.loop(source.cues[index].time, duration(), age);
              soundIcon();
            }
          }, silent);
      } catch {
        silent();
      }
    }
    soundIcon();
  }
  function resetPreview() {
    const cue = source.cues[index];
    age = playing ? 0 : Math.min(duration() * 0.65, (cue ? cueDuration(cue) : 0) + 0.25);
    start = performance.now() - age * 1000;
    syncSound();
    showPreview();
  }
  function output() {
    const name = source.name + ' · ' + dest().name;
    const { cues, executors } = result.show;
    const next = { ...result.show, ...structuredClone({ cues, executors }) };
    next.name = name.slice(0, 256);
    recordEdits(program, next, 'operator');
    return next;
  }
  function confirm() {
    if (!patch.valid) throw Error('Resolve patch conflicts or repatch first.');
    const checkbox = field('consent');
    if (checkbox && !checkbox.checked) {
      checkbox.focus();
      checkbox.scrollIntoView({ block: 'nearest' });
      throw Error('Review the changed selections and focus, then confirm below the notes.');
    }
  }

  function inPanel() {
    return dialog.scrollTop > dialog.clientHeight * 0.43;
  }
  function jumpLabel() {
    if (compact.matches)
      set(
        'jump',
        inPanel()
          ? 'Stage ↑'
          : tab === 'match'
            ? result.unassigned.length
              ? 'Match ↓'
              : 'Edit ↓'
            : tab === 'rules'
              ? 'Groups ↓'
              : tab === 'pixels' ? 'Pixels ↓' : tab === 'compare'
                ? 'Compare ↓'
                : 'Review ↓',
      );
  }
  opening();
  compact.addEventListener('change', jumpLabel, { signal });
  control('jump', () => {
    if (inPanel()) dialog.scrollTop = 0;
    else dialog.querySelector('.tr-options')!.scrollIntoView({ block: 'start' });
  });
  control('close', () => dialog.close());
  control('before', () => {
    from = true;
    showPreview();
  });
  control('after', () => {
    from = false;
    showPreview();
  });
  if (btn('listen')) {
    soundIcon();
    control('listen', () => {
      listen = !listen;
      if (listen && !playing) btn('play').click();
      else {
        start = performance.now() - age * 1000;
        syncSound();
      }
    });
  }
  control('play', () => {
    playing = !playing;
    if (playing) start = performance.now() - age * 1000;
    syncSound();
    btn('play').innerHTML = icon(playing ? 'Pause' : 'Play');
    btn('play').title = (playing ? 'Pause' : 'Play') + ' rehearsal loop';
    btn('play').setAttribute('aria-label', btn('play').title);
  });
  field('scrub').oninput = () => {
    if (playing) btn('play').click();
    age = +field('scrub').value * duration();
  };
  choose('cue', (v) => {
    selectedStep = undefined;
    index = +v;
    resetPreview();
  });
  choose('destination', (v) => {
    try {
      if (v !== 'file') applyDraft(freshTransfer(source, template(v)), v, true, true);
    } finally {
      field('destination').value = preset;
    }
  });
  control('import', () => field('file').click());
  field('file').onchange = async () => {
    const file = field('file').files?.[0];
    if (!file) return;
    const ticket = ++loadId;
    field('file').value = '';
    feedback('Reading ' + file.name + '…');
    try {
      const data = await readTourFile(source, file, signal);
      if (signal.aborted || ticket !== loadId) return;
      applyDraft(data, 'file', true, true);
    } catch (e) {
      if (!signal.aborted && ticket === loadId) feedback(message(e), true);
    }
  };
  control('undo', () => {
    const prev = stack.at(-1);
    if (!prev) return;
    applyDraft(prev.transfer, prev.preset, false, false, prev.program);
    stack.pop();
    btn('undo').disabled = !stack.length;
  });
  field('search').oninput = () => {
    search = field('search').value.trim();
    page = 0;
    list();
    q('list').scrollTop = 0;
  };
  choose('filter', (v) => {
    filter = v;
    page = 0;
    list();
    q('list').scrollTop = 0;
  });
  control('prev', () => {
    page--;
    list();
    q('list').scrollTop = 0;
  });
  control('next', () => {
    page++;
    list();
    q('list').scrollTop = 0;
  });
  q('list').onclick = (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-src]');
    if (el) pick(+el.dataset.src!);
  };
  control('graph', () => {
    graph = !graph;
    diagram();
  });
  q('chart').onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-bar]');
    if (b && clips) audition(clips.rows[+b.dataset.bar!]);
  };
  control('plot', () => {
    top = !top;
    btn('plot').innerHTML = icon('PencilRuler') + (top ? 'Top' : 'Front');
    draw();
  });
  function openReview() {
    tab = 'checks';
    settings();
    if (!clips && !scan && patch.valid) void check();
    if (compact.matches) dialog.querySelector('.tr-options')!.scrollIntoView({ block: 'start' });
  }
  dialog.querySelectorAll<HTMLButtonElement>('[data-tr]').forEach(
    (el) =>
      (el.onclick = () => {
        if (el.dataset.tr === 'checks') openReview();
        else {
          tab = el.dataset.tr as Page;
          settings();
        }
      }),
  );
  control('example', () => {
    field('text').value =
      'match spread\nclone ' + (selected + 1) + ' to ' + (dst().length >= 3 ? '1-3' : '1');
    set('response', 'Try the example on a draft. Undo restores the previous assignments.');
  });
  control('try', () => {
    change(field('text').value);
    tab = result.pixels && /^feed /im.test(field('text').value) ? 'pixels' : 'match';
    settings();
    set('response', 'Mapping updated. Inspect the draft or use Undo to restore the previous matches.');
  });
  if (ai)
    btn('ask').onclick = async () => {
      const input = field('text'),
        brief = input.value,
        token = version;
      btn('ask').disabled = true;
      set('response', 'Drafting with AI…');
      try {
        const lines = await suggestTour(brief, source, dest(), transfer.rules, signal);
        if (signal.aborted) return;
        if (input.value !== brief || version !== token) {
          set('response', 'Draft changed. Ask again using the updated map.');
          return;
        }
        input.value = lines;
        set('response', 'Check the commands, then choose Try edits.');
      } catch (e) {
        if (!signal.aborted) {
          set('response', 'No changes made.');
          feedback(message(e), true);
        }
      } finally {
        if (!signal.aborted) btn('ask').disabled = false;
      }
    };
  control('csv', () =>
    download(
      'Fixture-transfer.csv',
      tourCsv(source, dest(), links(), transfer.selection, result.pixels ? result.show.fixtures : undefined),
      'text/csv;charset=utf-8',
    ),
  );
  control('mapfile', () => download('Tour-map.json', serializeTransfer(source, transfer)));
  control('export', () => {
    if (tab !== 'checks') {
      openReview();
      feedback('Review the new rig, then choose Show to download it.');
      return;
    }
    confirm();
    download('Transferred.show.json', serializeTourShow(output()));
  });
  control('apply', () => {
    if (tab !== 'checks') {
      openReview();
      return;
    }
    confirm();
    const next = output();
    serializeTourShow(next);
    save(next);
    dialog.close();
  });
  const resize = new ResizeObserver(draw);
  dialog.addEventListener(
    'scroll',
    () => {
      document.body.style.setProperty('--tr-scroll', -dialog.scrollTop + 'px');
      jumpLabel();
    },
    { signal },
  );
  dialog.addEventListener(
    'close',
    () => {
      choices.cancel();
      pixels.cancel();
      monitor.close();
      document.body.style.removeProperty('--tr-scroll');
      resize.disconnect();
      abort.abort();
      scan?.abort();
      document.body.classList.remove('tr-open');
      dialog.removeAttribute('aria-label');
      dialog.classList.remove('tr-dialog');
      dialog.replaceChildren();
    },
    { once: true },
  );
  dialog.showModal();
  refresh();
  resize.observe(q('map'));
  return (stamp: number) => {
    if (balancePreview) return balancePreview(stamp);
    const length = duration();
    if (playing) age = (monitor.seconds() ?? Math.max(0, (stamp - start) / 1000)) % Math.max(0.0001, length);
    const ratio = Math.min(1, age / length);
    const cue = source.cues[index];
    const at = cue.time + Math.min(age, Math.max(0, length - 0.000001));
    field('scrub').value = String(ratio);
    field('scrub').style.setProperty('--pct', ratio * 100 + '%');
    set('time', clock(at, true));
    const fixture = from ? selected : firstTarget;
    return {
      show: before(),
      fixture,
      at,
      index,
      camera: field('camera').value,
      running: playing,
      executor: selectedStep?.slot,
      executorStep: selectedStep ? selectedStep.step! + 1 : undefined,
      isolatedStep: !!selectedStep,
      music: music?.(at),
      demo: !music,
    };
  };
}
function indexOfTarget(result: TourResult, i: number) {
  const id = result.links[i].targets[0];
  return id === undefined ? -1 : result.show.fixtures.findIndex((f) => f.id === id);
}
