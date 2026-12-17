import { cueDuration } from './transition';
import { dialog as studioDialog, icon, esc, clock, pad, download } from './ui';
import { clamp, cueAt, validateShow, type Show } from './model';
import { isLauncher } from './audio';
import { TourMonitor, canMonitor } from './tourMonitor';
import { fileProbe } from './fileProbe';
import type { Moment } from './songScan';
import { serializeTourShow } from './tourShow';
import { measureDemo } from './arcDemo';
import { recordEdits, type Author } from './programFields';
import { NIGHTFALL_LENGTH, SYNTH_STUDY } from './nightfall';
import { arcFallback, scanArc } from './arcMusic';
import { arcPalettes, arcShapes, clearArcExplanation, type ArcLook, type ArcPalette, type ArcShape } from './arcLook';
import { dimensions, arcStyles, type Dimension, type ArcStyle } from './arcDesign';
import { layerRows, matchingLayers } from './arcLayers';
import { arcView } from './arcView';
import {
  arcOf,
  equalTreatment,
  locateAccents,
  maxArcBytes,
  layerTreatment,
  arcTargets,
  arcEnd,
  setLocks,
  changeArc,
  alterArc,
  gradient,
  sectionOf,
  composeArc,
  aiArc,
  writeArc,
  loadArc,
  sheetArc,
  type ArcScope,
} from './arcPlan';
import { directArc } from './arcWords';
import { ArcGraph, gradientOf, plotShape, swatches } from './arcGraph';
import { viewport, centered } from './syncGraph';
import './motionPanel.css';
import './arcPanel.css';
type Track = {
  buffer?: AudioBuffer;
  peaks: Float32Array;
  title: string;
  bpm: number;
  offset: number;
  sensitivity: number;
  demo: boolean;
  moments?: Moment[];
  example: boolean;
  director: boolean;
  brief: string;
  destination?: string;
  missing?: boolean;
};
type Page = 'adjust' | 'direct' | 'music' | 'layers';
type State = {
  s: Show;
  focus: number;
  at: number;
  scope: ArcScope;
  first: number;
  last: number;
  title: string;
  story: string;
};
type Drag = {
  id: number;
  state: State;
  x: number;
  y: number;
  i: number;
  key: Dimension;
  sketch: boolean;
  last: number;
  lastValue: number;
  changed: boolean;
  seek: boolean;
};
const lanes = Object.keys(dimensions) as Dimension[];
const tags = {
  intro: 'Opening',
  groove: 'Groove',
  build: 'Build',
  suspense: 'Suspension',
  drop: 'Drop',
  breakdown: 'Breakdown',
  finale: 'Finale',
  outro: 'Afterglow',
  other: 'Cue',
};
export function openArc(
  source: Show,
  index: number,
  apply: (s: Show, at: number) => void,
  track: Track,
  root: HTMLDialogElement = studioDialog,
) {
  const local = isLauncher(),
    length = source.duration,
    monitor = new TourMonitor(track.bpm, length, track.buffer);
  const liveScore = !track.buffer && source.cues.some((c) => c.live);
  const demo = track.demo && !liveScore;
  const canListen = !!(track.buffer || demo) && canMonitor(length, track.buffer);
  const probe = track.buffer
    ? fileProbe(track.buffer, track.bpm, track.offset, track.sensitivity)
    : undefined;
  const name = track.buffer
    ? track.title
    : demo
      ? SYNTH_STUDY
      : liveScore
        ? 'Live performance'
        : 'Cue timeline';
  const lifetime = new AbortController(),
    signal = lifetime.signal;
  const demoScan = demo && !track.buffer && Math.abs(length - NIGHTFALL_LENGTH) < 0.001;
  let meters = arcFallback(source, track.moments, !track.buffer),
    analyzing = !!track.buffer || demoScan,
    origin = track.moments ? 'Director estimates' : demo ? SYNTH_STUDY + ' estimates' : 'Cue estimates';
  let job: AbortController | undefined,
    readTicket = 0;
  let chart: Dimension = 'level',
    pen = false,
    page: Page = 'adjust',
    view = viewport(length, length, 0);
  let focus = index,
    scope: ArcScope = 'one',
    first = index,
    last = index,
    title = '',
    story = '',
    draft = source;
  let at = previewPoint(index),
    running = false,
    audible = false,
    original = false,
    epoch = 0,
    lastDraw = 0;
  let pending: State | undefined, drag: Drag | undefined;
  const back: State[] = [],
    next: State[] = [];
  const get = <T extends HTMLElement = HTMLElement>(q: string) => root.querySelector<T>('#' + q)!;
  const el = (k: string) => get<HTMLInputElement>('arc-' + k),
    cm = (k: string) => get<HTMLInputElement>('cm-' + k);
  const val = (k: string) => el(k).value.trim();
  const set = (k: string, v: string | number) => {
    el(k).value = String(v);
  };
  const text = (node: Element, v: string) => {
    if (node.textContent !== v) node.textContent = v;
  };
  const press = (node: Element, v: boolean) => node.setAttribute('aria-pressed', String(v));
  const current = () => arcOf(draft.cues[focus]);
  const selected = () => arcTargets(draft, meters, focus, scope, first, last);
  const ready = () => !signal.aborted && root.open && root.classList.contains('arc-dialog');
  const take = (): State => ({ s: draft, focus, at, scope, first, last, title, story });
  const span = (i = focus) => arcEnd(draft, i) - draft.cues[i].time;
  function previewPoint(i: number) {
    const c = source.cues[i],
      duration = arcEnd(source, i) - c.time;
    const hit = ['drop', 'finale'].includes(sectionOf(c));
    return c.time + Math.min(duration * 0.55, hit ? 0.58 : Math.max(0.85, cueDuration(c) + 0.2, duration * 0.48));
  }
  function say(message: string, warn = false) {
    text(cm('status'), message);
    cm('status').classList.toggle('cm-warn', warn);
    el('warning').hidden = !warn;
    if (warn) {
      text(el('warning'), message);
      if (!drag) root.querySelector('.cm-scroll')!.scrollTop = 0;
    }
  }
  function fail(e: unknown) {
    if (ready()) say(e instanceof Error ? e.message : String(e), true);
  }
  function attempt(fn: () => void) {
    try {
      fn();
    } catch (e) {
      fail(e);
    }
  }
  function bind(k: string, fn: () => void) {
    const b = k.startsWith('cm-') ? get(k) : el(k);
    if (b) b.onclick = () => attempt(fn);
  }
  function change(k: string, fn: () => void) {
    el(k).onchange = () => attempt(fn);
  }
  function read(k: string) {
    const a = el(k);
    if (!a.value || !a.checkValidity() || !Number.isFinite(a.valueAsNumber))
      throw Error('Use a whole number in the allowed range.');
    return a.valueAsNumber;
  }
  root.className = 'cm-dialog arc-dialog';
  root.setAttribute('aria-label', 'Song arc');
  document.body.classList.add('cm-open', 'arc-open');
  root.innerHTML = arcView(source, index, local, canListen, name, !!track.buffer);
  if (track.destination) {
    const button = cm('save');
    button.innerHTML = icon('Check', 15) + esc(track.destination);
    button.title = track.destination;
    button.setAttribute('aria-label', track.destination);
    root.querySelector('.cm-show')!.textContent = track.title;
  }
  const basename = track.buffer ? name.replace(/\.[^.]+$/, '') + ' · ' + source.name : source.name;
  const graph = new ArcGraph(
    get<HTMLCanvasElement>('arc-graph'),
    get<HTMLCanvasElement>('arc-mini'),
    liveScore ? new Float32Array(0) : track.peaks,
  );
  const askLabel = el('ask').innerHTML;
  function draw() {
    graph.draw(draft, source, meters, chart, focus, selected(), view);
    for (const lane of lanes) press(el('tab-' + lane), lane === chart);
    press(el('draw'), pen);
    graph.canvas.classList.toggle('arc-pen', pen);
    el('minus').disabled = view.size >= length;
    el('plus').disabled = view.size <= 0.35;
    text(
      el('reading'),
      pen
        ? 'Draw over unlocked cues'
        : (meters[focus].source ?? origin) + ' · ' + +view.size.toFixed(1) + ' s',
    );
    lastDraw = 0;
  }
  function cancel() {
    readTicket++;
    if (!job) return;
    job.abort();
    job = undefined;
    el('ask').innerHTML = askLabel;
  }
  function compare(before: boolean) {
    original = before;
    press(cm('before'), before);
    press(cm('after'), !before);
    lastDraw = 0;
  }
  function windowAt() {
    const cue = draft.cues[focus],
      end = arcEnd(draft, focus);
    if (val('loop') === 'cue') return { a: cue.time, b: end };
    if (val('loop') === 'phrase')
      return { a: Math.max(0, cue.time - 2), b: Math.min(length, Math.max(cue.time + 3, end)) };
    return { a: 0, b: length };
  }
  function transport() {
    const { a, b } = windowAt();
    if (running && (at < a || at >= b - 0.000001)) at = a;
    epoch = performance.now() - (at - a) * 1000;
    lastDraw = 0;
    cm('play').innerHTML = icon(running ? 'Pause' : 'Play');
    press(cm('play'), running);
    if (canListen) {
      cm('listen').innerHTML = icon(audible ? 'Volume2' : 'VolumeX');
      press(cm('listen'), audible);
    }
    const off = () => {
      if (!ready()) return;
      audible = false;
      monitor.cancel();
      transport();
      say('Unable to monitor this track. Visual playback remains available.', true);
    };
    if (!running || !audible) monitor.cancel();
    else
      try {
        if (monitor.active) monitor.loop(a, b - a, at - a);
        else if (!monitor.loading)
          monitor.prepare(() => {
            if (!running || !ready() || !audible) return;
            const w = windowAt();
            try {
              monitor.loop(w.a, w.b - w.a, Math.max(0, at - w.a));
            } catch {
              off();
            }
          }, off);
      } catch {
        off();
      }
  }
  function pause() {
    if (running) {
      running = false;
      transport();
    }
  }
  function scroll(t: number) {
    if (t < view.left || t > view.left + view.size) {
      view = viewport(length, view.size, t - 0.32 * view.size);
      draw();
    }
  }
  function seek(t: number, follow = true) {
    pause();
    at = clamp(t, 0, length);
    if (follow) scroll(at);
    lastDraw = 0;
  }
  function viewPage(k: Page) {
    page = k;
    for (const t of ['adjust', 'direct', 'layers', 'music']) {
      press(el(t), t === page);
      el(t + '-panel').hidden = t !== page;
    }
    root.querySelector('.cm-scroll')!.scrollTop = 0;
    if (k === 'adjust') shape();
    if (k === 'layers') renderLayers();
  }
  function shape() {
    plotShape(get('arc-shape-chart'), current(), (span() * draft.bpm) / 60);
  }
  function rail() {
    const list = cm('rail');
    const marked = new Set(selected());
    list.innerHTML = draft.cues
      .map((q, j) => {
        const a = arcOf(q),
          active = j === focus;
        const title = clock(q.time, true) + ' · ' + arcPalettes[a.palette] + ' · ' + a.level + '%';
        return `<button type="button" data-arc-index="${j}" title="${esc(title)}" aria-pressed="${active}" class="${marked.size < draft.cues.length && marked.has(j) ? 'arc-selected' : ''}">
 <small>${pad(j + 1)}</small><i style="background:${gradientOf(q)}"></i><span><b>${esc(q.name)}</b>
 <small>${clock(q.time)} · ${arcPalettes[a.palette]}</small></span>
 ${a.locked ? icon('LockKeyhole', 14) : !equalTreatment(q, source.cues[j]) ? '<em aria-label="Changed"></em>' : '<small>' + a.level + '%</small>'}</button>`;
      })
      .join('');
  }
  function evidence() {
    const m = meters[focus],
      c = draft.cues[focus],
      a = current(),
      beats = (span() * draft.bpm) / 60;
    text(el('evidence'), (m.source ?? origin) + ' · ' + tags[sectionOf(c)]);
    text(el('reason'), m.reason);
    const prev = arcOf(source.cues[focus]);
    const measures = {
      Energy: m.energy,
      Bass: m.bass,
      Air: m.air,
      Attacks: m.attacks,
      Tone: m.tone,
      Trend: m.rise,
    };
    el('meters').innerHTML = Object.entries(measures)
      .map(
        ([k, v]) =>
          `<div><span>${k}</span><i><b style="width:${Math.abs(v)}%"></b></i><small>${k === 'Trend' && v > 0 ? '+' : ''}${v}</small></div>`,
      )
      .join('');
    el('peak').disabled = m.peak === undefined;
    el('return').disabled = m.repeat === undefined;
    text(el('peak'), m.peak === undefined ? 'No attack' : 'Hit ' + clock(m.peak, true));
    text(el('return'), m.repeat === undefined ? 'No match' : 'Cue ' + pad(m.repeat + 1));
    const meta = (x: ArcLook) =>
      arcPalettes[x.palette] + ' / ' + arcShapes[x.shape] + ' · ' + [x.level, x.motion, x.width].join(' / ');
    el('change').innerHTML =
      `<small>Palette, envelope, light, motion and width</small><div>Original · ${meta(prev)}</div><div>Draft · ${meta(a)}</div>`;
    text(
      el('scene'),
      tags[sectionOf(c)] +
        (a.locked ? ' · Locked' : '') +
        (m.repeat === undefined ? '' : ' · Returns from cue ' + pad(m.repeat + 1)),
    );
    text(el('why'), a.reason ?? m.reason);
    text(el('length'), clock(c.time, true) + ' – ' + clock(arcEnd(draft, focus), true));
    text(el('beats'), +beats.toFixed(1) + ' beats');
  }
  function controls() {
    const a = current();
    for (const k of lanes) {
      set(k, a[k]);
      set(k + '-num', a[k]);
    }
    set('palette', a.palette);
    set('shape', a.shape);
    el('swatches').innerHTML = swatches(draft.cues[focus])
      .map((color) => `<i style="background:${color}" title="${color}"></i>`)
      .join('');
    shape();
  }
  function targets() {
    return matchingLayers(draft, selected(), val('layer-target'));
  }
  function renderLayers() {
    const rows = targets(),
      kept = rows.filter((l) => l.kept).length;
    el('layer-list').innerHTML = layerRows(draft, focus);
    text(
      el('layer-count'),
      kept + ' kept · ' + (rows.length - kept) + ' following · ' + rows.length + ' editable',
    );
    el('keep').disabled = kept === rows.length;
    el('follow').disabled = !kept;
  }
  function render(follow = false) {
    if (!ready()) return;
    const ids = selected(),
      open = ids.filter((i) => !draft.cues[i].arc?.locked).length;
    const changes = draft.cues.filter((c, i) => !equalTreatment(c, source.cues[i])).length;
    text(cm('tally'), changes ? changes + (changes === 1 ? ' cue edited' : ' cues edited') : '');
    cm('save').disabled = !changes && !track.director;
    cm('undo').disabled = !back.length;
    cm('redo').disabled = !next.length;
    set('scope', scope);
    set('event', focus);
    set('first', first + 1);
    set('last', last + 1);
    el('range').hidden = scope !== 'range';
    text(el('count'), open + ' / ' + ids.length + ' editable');
    const protectedCue = !!current().locked;
    press(el('lock'), protectedCue);
    el('lock').innerHTML = icon(protectedCue ? 'LockKeyhole' : 'LockKeyholeOpen', 16);
    el('lock').title = (protectedCue ? 'Unlock' : 'Lock') + ' this cue';
    el('lock').setAttribute('aria-label', el('lock').title);
    el('protect').innerHTML =
      icon(open ? 'LockKeyhole' : 'LockKeyholeOpen', 14) + (open ? 'Lock selection' : 'Unlock selection');
    el('protect').disabled = !ids.length;
    for (const k of [...lanes, ...lanes.map((x) => x + '-num'), 'shape', 'palette', 'reset', 'open'])
      el(k).disabled = !open;
    el('ramp-go').disabled = ids.length < 2 || !open;
    el('compose').disabled = analyzing || !open;
    el('ask').disabled = analyzing || !open;
    el('csv').disabled = analyzing;
    el('replay').disabled = !draft.take?.length;
    el('summary').hidden = !title;
    text(el('title'), title);
    text(el('story'), story);
    rail();
    controls();
    if (page === 'layers') renderLayers();
    draw();
    evidence();
    if (follow && cm('rail').clientWidth)
      cm('rail')
        .querySelector('[data-arc-index="' + focus + '"]')
        ?.scrollIntoView({ block: 'nearest' });
  }
  function remember(state: State, author: Author = 'operator') {
    if (draft === state.s || draft.cues.every((q, i) => equalTreatment(q, state.s.cues[i]))) return;
    recordEdits(state.s, draft, author);
    back.push(state);
    if (back.length > 60) back.shift();
    next.length = 0;
  }
  function finishFader() {
    if (!pending) return;
    remember(pending);
    pending = undefined;
    render();
  }
  function restore(x: State) {
    draft = x.s;
    focus = x.focus;
    scope = x.scope;
    first = x.first;
    last = x.last;
    title = x.title;
    story = x.story;
    compare(false);
    seek(x.at);
    render(true);
  }
  function undo(redo: boolean) {
    finishFader();
    const from = redo ? next : back,
      to = redo ? back : next,
      step = from.pop();
    if (!step) return;
    cancel();
    to.push(take());
    restore(step);
    say(redo ? 'Edit restored.' : 'Edit undone.');
  }
  function changeShow(s: Show, summary?: { title: string; story: string }, author: Author = summary ? 'director' : 'operator') {
    finishFader();
    cancel();
    const state = take();
    const n = s.cues.filter((q, i) => !equalTreatment(q, draft.cues[i])).length;
    draft = s;
    title = summary?.title ?? '';
    story = summary?.story ?? '';
    remember(state, author);
    compare(false);
    render();
    say(
      n
        ? 'Updated ' + n + (n === 1 ? ' cue.' : ' cues.') + ' Compare Original and Draft.'
        : 'No changes to this selection.',
    );
  }
  function choose(i: number, range = false, position = previewPoint(i)) {
    if (!draft.cues[i]) throw Error('Choose a cue in this song.');
    finishFader();
    cancel();
    first = range ? Math.min(focus, i) : i;
    last = range ? Math.max(focus, i) : i;
    scope = range ? 'range' : 'one';
    focus = i;
    seek(position);
    render(true);
    say(
      current().locked
        ? 'Unlock this cue to change its arc.'
        : 'Edit the selected cue or choose a wider scope.',
    );
  }
  function setScope(k: ArcScope) {
    cancel();
    const a = k === 'range' && scope === 'range' ? read('first') - 1 : focus,
      b = k === 'range' && scope === 'range' ? read('last') - 1 : focus;
    try {
      if (k === 'strongest' && analyzing)
        throw Error('Choose Strongest hit once the recording finishes analysis.');
      const ids = arcTargets(draft, meters, focus, k, a, b);
      if (!ids.length || (k === 'returns' && ids.length < 2))
        throw Error('No matching cues. Choose a different scope.');
      if (!ids.includes(focus)) {
        focus = ids[0];
        seek(previewPoint(focus));
      }
      scope = k;
      first = a;
      last = b;
      if (k === 'strongest')
        say(
          'Cue ' + pad(focus + 1) + ' · Ranked across drops and finales by energy, bass, attacks and rise.',
        );
    } finally {
      render(true);
    }
  }

  async function ask() {
    if (job) {
      cancel();
      say('Draft canceled.');
      return;
    }
    const brief = val('brief'),
      ids = selected();
    if (!local) {
      changeShow(directArc(draft, ids, locateAccents(draft, meters, brief)));
      return;
    }
    const task = (job = new AbortController());
    try {
      const plan = await aiArc(
        draft,
        meters,
        ids,
        val('style') as ArcStyle,
        brief,
        task.signal,
        (n, total) => {
          el('ask').textContent = 'Cancel · ' + n + ' / ' + total;
          say('Scoring with AI · Pass ' + n + ' of ' + total + '.');
        },
      );
      if (!task.signal.aborted && ready()) changeShow(plan.show, plan, 'assistant');
    } catch (e) {
      if (!task.signal.aborted) fail(e);
    } finally {
      if (task === job) cancel();
    }
  }
  function close() {
    if ((back.length || job || pending) && !confirm('Discard the song arc draft and stop pending work?'))
      return;
    root.close();
  }
  bind('cm-save', () => {
    serializeTourShow(validateShow(draft));
    apply(draft, at);
    root.close();
  });
  bind('cm-download', () => download(basename + '.show.json', serializeTourShow(validateShow(draft))));
  bind('cm-undo', () => undo(false));
  bind('cm-redo', () => undo(true));
  bind('cm-close', close);
  bind('cm-before', () => compare(true));
  bind('cm-after', () => compare(false));
  bind('cm-prev', () => choose(Math.max(0, focus - 1)));
  bind('cm-next', () => choose(Math.min(draft.cues.length - 1, focus + 1)));
  bind('cm-play', () => {
    running = !running;
    transport();
  });
  bind('cm-listen', () => {
    audible = !audible;
    if (audible) running = true;
    transport();
  });
  cm('scrub').oninput = () => seek(+cm('scrub').value);
  change('loop', () => {
    pause();
    if (val('loop') !== 'song') seek(windowAt().a);
  });
  for (const k of ['direct', 'music', 'adjust', 'layers'] as const) bind(k, () => viewPage(k));
  bind('lock', () => changeShow(setLocks(draft, [focus], !current().locked)));
  bind('protect', () => {
    const ids = selected();
    changeShow(
      setLocks(
        draft,
        ids,
        ids.some((i) => !draft.cues[i].arc?.locked),
      ),
    );
  });
  change('layer-target', renderLayers);
  for (const key of ['keep', 'follow']) {
    bind(key, () =>
      changeShow(
        layerTreatment(
          draft,
          targets().map((l) => ({ ...l, keep: key === 'keep' })),
        ),
      ),
    );
  }
  el('layer-list').onclick = (e) =>
    attempt(() => {
      const row = (e.target as Element).closest<HTMLElement>('[data-arc-layer]');
      if (!row) return;
      const j = Number(row.dataset.arcLayer);
      changeShow(layerTreatment(draft, [{ i: focus, j, keep: !draft.cues[focus].layers[j].keepColor }]));
      el('layer-list')
        .querySelector<HTMLElement>('[data-arc-layer="' + j + '"]')
        ?.focus({ preventScroll: true });
    });
  bind('reset', () => changeShow(changeArc(draft, selected(), () => undefined)));
  bind('ramp-go', () =>
    changeShow(gradient(draft, selected(), val('ramp-key') as Dimension, read('from'), read('to'))),
  );
  change('event', () => choose(+val('event')));
  for (const key of ['first', 'last', 'scope']) change(key, () => setScope(val('scope') as ArcScope));
  for (const k of lanes) {
    bind('tab-' + k, () => {
      chart = k;
      draw();
    });
    change(k + '-num', () => {
      try {
        const v = read(k + '-num');
        chart = k;
        changeShow(alterArc(draft, selected(), { [k]: v }));
      } finally {
        controls();
      }
    });
    el(k).oninput = () =>
      attempt(() => {
        pending ??= take();
        cancel();
        compare(false);
        chart = k;
        const value = read(k);
        draft = alterArc(pending.s, selected(), { [k]: value });
        title = story = '';
        set(k + '-num', value);
        shape();
        draw();
        say(dimensions[k] + ' · ' + value + '%');
      });
    change(k, finishFader);
    el(k).onblur = finishFader;
  }
  change('palette', () => changeShow(alterArc(draft, selected(), { palette: val('palette') as ArcPalette })));
  change('shape', () => changeShow(alterArc(draft, selected(), { shape: val('shape') as ArcShape })));
  change('style', cancel);
  el('brief').oninput = cancel;
  bind('compose', () => {
    const style = val('style') as ArcStyle;
    changeShow(composeArc(draft, meters, selected(), style), {
      title: arcStyles[style] + ' · Browser score',
      story: 'Select a cue to review the palette and movement. Locks preserve your previous decisions.',
    });
  });
  bind('ask', () => {
    void ask().catch(fail);
  });
  for (const [key, brief] of Object.entries({
    peaks: local
      ? 'Make the first drop glacier blue and save gold for the last drop. Keep the rest unchanged.'
      : 'First drop glacier strike level 95\nLast drop gold strike level 100',
    build: local
      ? 'Give the builds an increasing rise, narrow width to 45% and make motion 85%.'
      : 'Builds rise width 45 motion 85',
    rainbow: local
      ? 'Make the first drop ultraviolet. Open the last drop into a full rainbow at 100% width and keep the earlier sections.'
      : 'First drop ultraviolet\nLast drop rainbow width 100',
  })) {
    bind(key, () => {
      cancel();
      setScope(key === 'build' ? 'builds' : 'peaks');
      set('brief', brief);
      el('brief').focus();
    });
  }
  bind('peak', () => {
    const t = meters[focus].peak;
    if (t !== undefined) {
      seek(t);
      say('Strongest measured attack at ' + clock(t, true) + '.');
    }
  });
  bind('return', () => {
    const peer = meters[focus].repeat;
    if (peer !== undefined) choose(peer);
  });
  bind('csv', () =>
    download(basename + ' arc.csv', sheetArc(draft, meters, origin), 'text/csv;charset=utf-8'),
  );
  bind('save', () => download(basename + '.arc.json', writeArc(draft)));
  bind('open', () => el('json').click());
  change('json', () => {
    const file = el('json').files?.[0];
    el('json').value = '';
    if (!file) return;
    if (file.size > maxArcBytes) throw Error('Choose an arc up to 24 MiB.');
    cancel();
    const token = ++readTicket;
    void file
      .text()
      .then((raw) => {
        if (ready() && token === readTicket) changeShow(loadArc(draft, raw, selected()));
      })
      .catch(fail);
  });
  function zoom(power: number, anchor = at) {
    view = centered(
      length,
      view,
      anchor < view.left || anchor > view.left + view.size ? view.left + view.size * 0.5 : anchor,
      power,
    );
    draw();
  }
  bind('plus', () => zoom(2));
  bind('minus', () => zoom(0.5));
  bind('fit', () => {
    view = viewport(length, length, 0);
    draw();
  });
  bind('draw', () => {
    pen = !pen;
    draw();
    say(
      pen
        ? 'Draw across the graph. Each stroke is one undo step.'
        : 'Drag a cue vertically to change its percentage.',
    );
  });
  function pan(e: PointerEvent) {
    const rect = graph.mini.getBoundingClientRect();
    view = viewport(length, view.size, (length * (e.clientX - rect.x)) / rect.width - view.size / 2);
    draw();
  }
  graph.mini.onpointerdown = (e) => {
    if (e.isPrimary) {
      graph.mini.setPointerCapture(e.pointerId);
      pan(e);
    }
  };
  graph.mini.onpointermove = (e) => {
    if (graph.mini.hasPointerCapture(e.pointerId)) pan(e);
  };
  graph.canvas.onwheel = (e) => {
    e.preventDefault();
    if (drag) return;
    const { u } = graph.relative(e);
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      view = viewport(
        length,
        view.size,
        view.left + (view.size * (e.deltaX || e.deltaY)) / graph.canvas.clientWidth,
      );
      draw();
    } else zoom(e.deltaY < 0 ? 1.28 : 1 / 1.28, view.left + u * view.size);
  };
  function point(e: PointerEvent) {
    const { u, v } = graph.relative(e),
      time = view.left + view.size * u;
    return { v, time, i: cueAt(draft.cues, time), value: graph.getValue(v) };
  }
  function stroke(e: PointerEvent) {
    if (!drag || drag.id !== e.pointerId) return;
    const p = point(e);
    if (drag.seek) {
      seek(p.time, false);
      return;
    }
    if (!drag.sketch && !drag.changed && Math.abs(e.clientY - drag.y) < 3) return;
    let i = drag.sketch ? p.i : drag.i;
    if (drag.sketch) {
      const start = drag.last,
        prior = drag.lastValue;
      const step = start <= i ? 1 : -1;
      const ids = Array.from({ length: Math.abs(i - start) + 1 }, (_, j) => start + j * step);
      if (ids.some((k) => !draft.cues[k].arc?.locked)) {
        draft = changeArc(draft, ids, (a, k) => {
          const amount =
            start === i ? p.value : Math.round(prior + ((p.value - prior) * (k - start)) / (i - start));
          if (a[drag!.key] !== amount) clearArcExplanation(a);
          a[drag!.key] = amount;
          return a;
        });
      }
      drag.last = i;
      drag.lastValue = p.value;
    } else if (!draft.cues[i].arc?.locked) draft = alterArc(drag.state.s, [i], { [drag.key]: p.value });
    focus = first = last = i;
    scope = 'one';
    drag.changed = true;
    compare(false);
    seek(previewPoint(i), false);
    draw();
    controls();
    say(
      'Cue ' +
        pad(i + 1) +
        ' · ' +
        dimensions[drag.key] +
        ' ' +
        current()[drag.key] +
        '%' +
        (current().locked ? ' · Locked' : ''),
    );
  }
  function finish(cancelDrag = false) {
    if (!drag) return;
    const d = drag;
    drag = undefined;
    if (graph.canvas.hasPointerCapture(d.id)) graph.canvas.releasePointerCapture(d.id);
    if (cancelDrag) {
      restore(d.state);
      return;
    }
    if (d.changed) {
      remember(d.state);
      title = story = '';
    }
    render(true);
  }
  graph.canvas.onpointerdown = (e) =>
    attempt(() => {
      if (drag || !e.isPrimary || e.button) return;
      if (document.activeElement instanceof HTMLElement && root.contains(document.activeElement))
        document.activeElement.blur();
      pause();
      const { v, time, i, value } = point(e);
      e.preventDefault();
      if (e.shiftKey) {
        choose(i, true);
        return;
      }
      const state = take(),
        scrub = v < 0.302;
      const sketch = pen && v >= 0.302 && v < 0.84;
      if (!scrub) {
        if (!sketch) choose(i);
        else cancel();
      }
      if (!scrub && !sketch && (v >= 0.84 || current().locked)) return;
      drag = {
        id: e.pointerId,
        state,
        x: e.clientX,
        y: e.clientY,
        i,
        key: chart,
        sketch,
        last: i,
        lastValue: value,
        changed: false,
        seek: scrub,
      };
      graph.canvas.setPointerCapture(e.pointerId);
      if (scrub) seek(time, false);
      if (sketch) stroke(e);
    });
  graph.canvas.onpointermove = (e) =>
    attempt(() => {
      if (drag) {
        stroke(e);
        return;
      }
      const { v, i, time } = point(e);
      graph.canvas.style.cursor =
        v < 0.302
          ? 'ew-resize'
          : v >= 0.84
            ? 'pointer'
            : pen
              ? 'crosshair'
              : draft.cues[i].arc?.locked
                ? 'not-allowed'
                : 'ns-resize';
      graph.canvas.title =
        clock(time, true) +
        ' · ' +
        draft.cues[i].name +
        ' · ' +
        dimensions[chart] +
        ' ' +
        arcOf(draft.cues[i])[chart] +
        '%';
    });
  graph.canvas.onpointerup = (e) => {
    if (e.pointerId === drag?.id) {
      stroke(e);
      finish();
    }
  };
  graph.canvas.onlostpointercapture = graph.canvas.onpointercancel = () => finish(true);
  root.addEventListener(
    'click',
    (e) => {
      e.stopPropagation();
      const b = (e.target as Element).closest<HTMLElement>('[data-arc-index]');
      if (b) attempt(() => choose(Number(b.dataset.arcIndex), e.shiftKey));
    },
    { signal },
  );
  root.addEventListener(
    'keydown',
    (e) => {
      e.stopPropagation();
      if (drag) {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(true);
        }
        return;
      }
      if ((e.target as Element).matches('input,select,textarea')) return;
      if ((e.metaKey || e.ctrlKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        undo(e.shiftKey || e.key.toLowerCase() === 'y');
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ') {
        e.preventDefault();
        if (!e.repeat) cm('play').click();
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        choose(clamp(focus + (e.key === 'ArrowLeft' ? -1 : 1), 0, draft.cues.length - 1), e.shiftKey);
      }
      if (e.key === '+' || e.key === '=') zoom(2);
      if (e.key === '-') zoom(0.5);
    },
    { signal },
  );
  root.addEventListener(
    'cancel',
    (e) => {
      e.preventDefault();
      if (drag) finish(true);
      else close();
    },
    { signal },
  );
  const resize = new ResizeObserver(() => {
    if (ready()) {
      draw();
      shape();
    }
  });
  root.addEventListener(
    'close',
    () => {
      lifetime.abort();
      resize.disconnect();
      monitor.close();
      cancel();
      document.body.classList.remove('cm-open', 'arc-open');
      root.removeAttribute('aria-label');
      root.className = '';
      root.replaceChildren();
    },
    { once: true },
  );
  root.showModal();
  set('from', 30);
  set('to', 95);
  set('brief', local ? track.brief : '');
  compare(false);
  viewPage('adjust');
  render(true);
  transport();
  resize.observe(graph.canvas);
  say('Drag a cue vertically · Shift-click to select a range · Draw to shape a phrase');
  if (track.missing) say('Cue estimates only. Relink this song in Set list to analyze its recording.');
  if (analyzing) {
    const progress = (f: number) => {
      if (ready() && !back.length && !drag && !pending)
        say('Reading ' + (demoScan ? SYNTH_STUDY : 'the recording') + ' · ' + Math.round(f * 100) + '%');
    };
    const analysis = track.buffer
      ? scanArc(track.buffer, { ...source, beatOffset: track.offset }, signal, progress)
      : measureDemo({ ...source, beatOffset: 0 }, track.bpm, signal, progress);
    void analysis
      .then((rows) => {
        if (!ready()) return;
        meters = rows;
        origin = demoScan ? SYNTH_STUDY + ' mix' : 'Recording';
        analyzing = false;
        render();
        if (!back.length && !drag && !pending)
          say(
            demoScan
              ? 'Drag a cue vertically · Shift-click to select a range · Draw to shape a phrase'
              : 'Recording analyzed. Open Music to inspect each cue or score in ' +
                  (local ? 'AI' : 'Direct') +
                  '.',
          );
      })
      .catch((e) => {
        if (!ready()) return;
        analyzing = false;
        render();
        fail(e);
      });
  }
  return (now: number) => {
    if (running) {
      const { a, b } = windowAt(),
        duration = Math.max(0.000001, b - a);
      at = a + ((monitor.seconds() ?? Math.max(0, (now - epoch) / 1000)) % duration);
      scroll(at);
    }
    const show = original ? source : draft,
      idx = cueAt(show.cues, at);
    if (!lastDraw || now - lastDraw >= 16) {
      lastDraw = now;
      const inside = at >= view.left && at <= view.left + view.size;
      el('head').hidden = !inside;
      if (inside) el('head').style.left = (100 * (at - view.left)) / view.size + '%';
      text(cm('time'), clock(at, true));
      text(cm('playing'), pad(idx + 1) + ' / ' + pad(show.cues.length));
      text(cm('name'), show.cues[idx].name);
      const a = arcOf(show.cues[idx]);
      text(el('now'), arcPalettes[a.palette] + ' · ' + arcShapes[a.shape]);
      cm('scrub').value = String(at);
    }
    return {
      show,
      index: idx,
      at,
      fixture: -1,
      camera: cm('camera').value,
      running,
      balancedPreview: true,
      followMusic: true,
      replayTake: el('replay').checked,
      demo,
      music: probe?.((at * track.buffer!.duration) / length),
    };
  };
}
