import { motorRequest } from './motorRequest';
import { mountMotors } from './motorPanel';
import { canLimitZoom, hasMotor } from './fixtureRates';
import { SYNTH_STUDY } from './nightfall';
import type { rehearsalMusic } from './rehearsalMusic';
import { traceSignal } from './outputTrace';
import { mountParts } from './partsPanel';
import { cueDuration, type DetailLane } from './transition';
import { banks, editIndividuals, timingSource, type Bank } from './individualTime';
import { mountIndividual } from './individualPanel';
import { dialog as root, clock, pad, icon, download } from './ui';
import { clamp, cueAt, roles, groups, type Show, validateShow } from './model';
import { isLauncher } from './audio';
import { localRequest } from './director';
import { fileProbe } from './fileProbe';
import { TourMonitor, canMonitor } from './tourMonitor';
import { serializeTourShow } from './tourShow';
import { phraseTag } from './motionView';
import { waveRank, progress, type Transition, type Wave, type Window } from './transition';
import { draftTiming } from './timingEnglish';
import { editTiming } from './timingPlan';
import { recordEdits } from './programFields';
import { guardProgram } from './programming';
import {
  laneBounds,
  laneClock,
  wallWindow,
  lanes,
  shiftSpan,
  readRow,
  writeRow,
  round,
  timingFileLimit,
  timingTargets,
  available,
  modifyTiming,
  readTiming,
  timingCsv,
  timingBrief,
  snapshot,
  isLane,
  inkOf,
  nameOf,
  type Row,
  type Scope,
  type TimingFile,
} from './timingDesk';
import {
  easeNames,
  timingView,
  rowView,
  drawSpan,
  listRows,
  timingChanged,
  identify,
  helpFor,
  tiny,
  fmt,
} from './timingView';
import './motionPanel.css';
import './timingPanel.css';

type Track = { signal: ReturnType<typeof rehearsalMusic>; measuredBuffer?: AudioBuffer; bpm: number; offset: number; sensitivity: number; title: string };
const panels = ['look', 'fx', 'parts', 'ai', 'file'] as const;
const views = ['attributes', 'groups', 'individual', 'parallel', 'trace', 'travel'] as const;
type View = (typeof views)[number];
type Part = 'start' | 'end' | 'move';
export function openTiming(
  source: Show,
  index: number,
  apply: (show: Show, i: number) => void,
  track: Track,
  startIndividual: boolean | number[] | 'parts' | 'travel' = false,
) {
  if (!source.fixtures.length) throw Error('Add fixtures first.');
  const inputTrack = track.signal;
  const file = inputTrack.audio === 'recording' ? inputTrack.file : undefined;
  const buffer = inputTrack.audio === 'measured' ? track.measuredBuffer : file;
  const monitor = new TourMonitor(source.bpm, source.duration, buffer);
  const music = file ? fileProbe(file, track.bpm, track.offset, track.sensitivity)
    : traceSignal(source, {audio: inputTrack.audio, sensitivity: track.sensitivity,
        bins: inputTrack.audio === 'recording' ? inputTrack.bins : undefined});
  const sourceLabel = inputTrack.audio === 'measured' ? 'Nightfall · recorded analysis'
    : inputTrack.audio === 'clock' ? 'Show clock' : inputTrack.audio === 'nightfall' ? SYNTH_STUDY
    : file ? track.title : 'Saved analysis';
  const beat = 60 / source.bpm;
  let i = index,
    draft = source,
    tab: View = 'attributes',
    row: Row = 'up',
    clipboard: TimingFile | undefined;
  const q = () => draft.cues[i];
  const duration = () => cueDuration(q());
  const back: Show[] = [],
    next: Show[] = [];
  let motorPreview = false,
    original = false,
    running = true,
    audible = false,
    at = q().time,
    epoch = performance.now(),
    stamp = 0;
  let job: AbortController | undefined,
    suggestion: string | undefined,
    token = 0;
  let drag:
    | {
        saved: Show;
        windows: Window[];
        indices: number[];
        part: Part;
        move: number;
        w: number;
        pid: number;
        x: number;
      }
    | undefined;
  const controller = new AbortController(),
    { signal } = controller;
  const active = () => !signal.aborted && root.open && root.classList.contains('tm-dialog');
  const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#' + id)!;
  const input = (id: string) => el<HTMLInputElement>(id);
  const button = (id: string) => el<HTMLButtonElement>(id);
  const val = (id: string) => input(id).value.trim();
  const put = (id: string, value: string | number) => {
    input(id).value = String(value);
  };
  const set = (id: string, value: string) => {
    const node = el(id);
    if (node.textContent !== value) node.textContent = value;
  };
  const pressed = (id: string, value: boolean) => button(id).setAttribute('aria-pressed', String(value));
  function read(id: string) {
    const f = input(id);
    if (!Number.isFinite(f.valueAsNumber) || !f.checkValidity())
      throw Error('Check ' + f.getAttribute('aria-label') + ' (' + f.min + ' to ' + f.max + ').');
    return f.valueAsNumber;
  }
  function say(text: string, warn = false) {
    set('cm-status', text);
    el('cm-status').classList.toggle('cm-warn', warn);
  }
  function fail(e: unknown) {
    if (active()) say(e instanceof Error ? e.message : String(e), true);
  }
  function attempt(fn: () => void) {
    try {
      fn();
    } catch (e) {
      fail(e);
    }
  }
  function bind(id: string, fn: () => void) {
    if (button(id)) button(id).onclick = () => attempt(fn);
  }
  function change(id: string, fn: () => void) {
    input(id).onchange = () => {
      try {
        fn();
      } catch (e) {
        fail(e);
        inspector();
      }
    };
  }
  function selected() {
    return timingTargets(draft, i, val('tm-batch') as Scope, +val('tm-first'), +val('tm-last'));
  }
  const limit = () => {
    const mode = val('cm-scope'),
      t = q().time;
    const a = mode === 'song' ? 0 : mode === 'fade' ? t : Math.max(0, t - 1.5 * beat);
    const b =
      mode === 'song'
        ? source.duration
        : Math.min(
            t + available(draft, i),
            t +
              Math.max(0.15, duration() || (mode === 'fade' ? 0.5 : 0)) +
              (mode === 'fade' ? (tab === 'travel' && !running ? 0.025 : 0) : 1.5 * beat),
          );
    return { a, b, span: b - a };
  };
  function buttons() {
    button('cm-play').innerHTML = icon(running ? 'Pause' : 'Play');
    pressed('cm-play', running);
    if (button('cm-listen')) {
      button('cm-listen').innerHTML = icon(audible ? 'Volume2' : 'VolumeX');
      pressed('cm-listen', audible);
    }
  }
  function sync() {
    const { a, b, span } = limit();
    // A paused inspection must reach a snap on the final frame of a part.
    // Stop short only at an actual cut to the next cue or while looping.
    const margin = running || b >= q().time + available(draft, i) ? 1e-7 : 0;
    at = clamp(at, a, Math.max(a, b - margin));
    epoch = performance.now() - (at - a) * 1000;
    const off = () => {
      audible = false;
      monitor.cancel();
      buttons();
      say('Audio monitor unavailable. Visual preview is still active.', true);
    };
    if (!running || !audible) monitor.cancel();
    else
      try {
        if (monitor.active) monitor.loop(a, span, at - a);
        else if (!monitor.loading)
          monitor.prepare(() => {
            if (!active() || !running || !audible) return;
            const now = limit();
            try {
              monitor.loop(now.a, now.span, clamp(at - now.a, 0, now.span));
            } catch {
              off();
            }
          }, off);
      } catch {
        off();
      }
    buttons();
  }
  function freeze() {
    if (running) {
      running = false;
      sync();
    }
  }
  function freezeSong() {
    if (val('cm-scope') === 'song') freeze();
  }
  function seek(ratio: number) {
    running = false;
    at = q().time + Math.min(Math.max(0, available(draft, i) - 1e-7), clamp(ratio) * duration());
    sync();
    stamp = 0;
  }
  function seekSeconds(seconds: number) {
    seek(seconds / Math.max(1e-8, duration()));
  }
  function feedback(text = '') {
    el('tm-feedback').hidden = !text;
    set('tm-feedback', text);
  }
  function stopJob() {
    if (!job) return;
    job.abort();
    job = undefined;
    button('tm-ask').textContent = 'Draft with AI';
  }
  function compare(before: boolean) {
    original = before;
    pressed('cm-before', before);
    pressed('cm-after', !before);
    el('tm-elapsed').classList.toggle('tm-original', before);
    if (motorPreview) motors.showSide(before);
  }
  function choose(n: number, following = false) {
    if (!draft.cues[n]) return;
    stopJob();
    i = n;
    if (!following) {
      if (val('tm-batch') === 'range' && (i < +val('tm-first') - 1 || i >= +val('tm-last'))) {
        put('tm-first', i + 1);
        put('tm-last', i + 1);
      }
      at = val('cm-scope') === 'fade' ? q().time : val('cm-scope') === 'song' ? q().time : limit().a;
      sync();
    }
    refresh(true);
  }
  function scope() {
    const noPhrase = q().phraseFamily === undefined;
    el('tm-batch').querySelector<HTMLOptionElement>('option[value=phrase]')!.disabled = noPhrase;
    if (noPhrase && val('tm-batch') === 'phrase') put('tm-batch', 'cue');
    el('tm-range').hidden = val('tm-batch') !== 'range';
    let ids: number[] = [];
    try {
      ids = selected();
    } catch (e) {
      fail(e);
    }
    set('tm-count', ids.length ? ids.length + (ids.length === 1 ? ' cue' : ' cues') : 'Check range');
    const picked = new Set(ids);
    el('cm-rail')
      .querySelectorAll<HTMLElement>('[data-tcue]')
      .forEach((r) => r.classList.toggle('tm-target', picked.size > 1 && picked.has(+r.dataset.tcue!)));
    const interrupted = ids.filter((k) => cueDuration(draft.cues[k]) > available(draft, k) + 1e-6).length;
    const cuts = ids.filter((k) => cueDuration(draft.cues[k]) === 0).length;
    const note = !ids.length
      ? 'Check the first and last cue.'
      : !picked.has(i)
        ? 'This cue is outside your range. Select a cue inside it to preview edits.'
        : interrupted
          ? 'Next cue interrupts ' + interrupted + (interrupted === 1 ? ' fade.' : ' fades.')
          : cuts
            ? ids.length === 1
              ? 'Cut at GO. Choose a fade time to see the transition.'
              : cuts + ' cuts stay instant until given a fade time.'
            : i === 0
              ? 'Cue 1 opens directly on the timeline. Its fade applies on recall.'
              : '';
    el('tm-notice').hidden = !note;
    set('tm-notice', note);
  }
  function stats() {
    const n = draft.cues.reduce(
      (total, c, k) => total + Number(timingChanged(c,source.cues[k])),
      0,
    );
    button('cm-save').disabled = !n || motorPreview;
    set('cm-tally', n ? n + (n === 1 ? ' cue changed' : ' cues changed') : '');
    button('cm-undo').disabled = !back.length;
    button('cm-redo').disabled = !next.length;
    button('cm-prev').disabled = i === 0;
    button('cm-next').disabled = i === source.cues.length - 1;
  }
  const display = () => val(tab === 'trace' ? 'tm-measure' : 'tm-display');
  const clockFor = (cue = q(), n = individual.ordinal) => laneClock(cue, source.fixtures[n].id, ownLane());
  const rowSeconds = (cue = q(), ordinal?: number) =>
    tab === 'individual' ? clockFor(cue, ordinal).duration : tab === 'trace' ? cueDuration(cue) : cue.fade;
  const unitAmount = (cue = q(), ordinal?: number) =>
    display() === 'percent' ? 100 : rowSeconds(cue, ordinal) / (display() === 'beats' ? beat : 1);
  const chartSeconds = () => (individualMode() ? duration() : q().fade);
  function seekLane(ratio: number) {
    const clock = tab === 'individual' ? clockFor() : undefined;
    seekSeconds((clock?.delay ?? 0) + ratio * (clock?.duration ?? chartSeconds()));
  }
  const unitLabel = () => (display() === 'percent' ? '%' : display() === 'beats' ? ' b' : ' s');
  const individualMode = () => tab === 'individual' || tab === 'trace';
  const lanesShown = (): readonly Row[] =>
    tab === 'groups' ? roles : individualMode() ? banks[val('it-bank') as Bank] : lanes;
  const ownLane = (): DetailLane => (isLane(row) ? row : 'up');
  function trace(k: Row): Window {
    if (!individualMode() || !isLane(k)) return readRow(q().transition, k);
    if (tab === 'individual') return laneBounds(source, q(), k, individual.ordinal);
    const ordinal = +val('tm-fixture');
    return wallWindow(
      q(),
      source.fixtures[ordinal].id,
      k,
      laneBounds(source, q(), k, ordinal, +val('tm-pixel') - 1),
    );
  }
  const nodes = new Map<Row, HTMLElement>();
  const spans = new Map<Row, Window>();
  function draw() {
    if (tab === 'travel') {
      motors.refresh();
      stamp = 0;
      return;
    }
    if (tab === 'parallel') {
      parts.refresh();
      if (!el('tm-ai-panel').hidden) refreshRequest();
      stamp = 0;
      return;
    }
    const probe = el('it-live');
    probe.hidden = !individualMode();
    if (individualMode()) {
      probe.dataset.lane = ownLane();
      probe.dataset.pixel = String(tab === 'trace' ? +val('tm-pixel') - 1 : 0);
    }
    for (const [key, node] of nodes) {
      const local = trace(key);
      const w =
        tab === 'individual' && isLane(key)
          ? wallWindow(q(), source.fixtures[individual.ordinal].id, key, local)
          : local;
      const amount = display() === 'percent' ? 100 : chartSeconds() / (display() === 'beats' ? beat : 1);
      spans.set(key, w);
      if (individualMode() && isLane(key)) {
        const id = source.fixtures[tab === 'trace' ? +val('tm-fixture') : individual.ordinal].id;
        const origin = timingSource(q().transition, id, key);
        node.dataset.origin = origin;
        node.querySelector('button')!.title = nameOf(key) + ' · ' + origin;
      }
      node.classList.toggle('tm-picked', key === row);
      node.querySelector('button')!.setAttribute('aria-pressed', String(key === row));
      const track = node.querySelector<HTMLElement>('.tm-track')!;
      drawSpan(track, w);
      track.title =
        nameOf(key) +
        ' · ' +
        fmt(w.start * amount) +
        ' – ' +
        fmt(w.end * amount) +
        unitLabel() +
        (isLane(key) ? ' · ' + easeNames[w.ease] : '');
    }
    if (!el('tm-ai-panel').hidden) refreshRequest();
    if (tab === 'individual') individual.refresh();
    else if (tab === 'trace') set('it-id', '#' + (+val('tm-fixture') + 1));
    if (tab === 'trace') {
      const w = spans.get(row)!;
      const value = (n: number) => tiny(n * unitAmount());
      const readout =
        w.ease === 'hold' || w.start === w.end || !duration()
          ? 'Snap ' + value(w.end)
          : value(w.start) + ' – ' + value(w.end);
      set('tm-reading', duration() ? readout + unitLabel() : 'Cut');
      el('tm-reading').style.color = inkOf(row);
      el('tm-reading').title = nameOf(row) + ' · ' + (duration() ? readout + unitLabel() : 'Cut');
    }
    stamp = 0;
  }
  function fields() {
    const w = trace(row),
      units = unitAmount();
    el('tm-label').style.color = inkOf(row);
    const part = tab === 'individual' ? clockFor().part : undefined;
    set('tm-label', (part ? 'P' + part.number + ' · ' : '') + nameOf(row));
    el('tm-label').title = part
      ? 'Times relative to ' + part.name + ' at ' + fmt(part.delay) + ' s'
      : 'Times relative to GO';
    for (const k of ['start', 'end'] as const) {
      const id = 'tm-' + k;
      input(id).max = fmt(units);
      input(id).disabled = !units;
      put(id, fmt(w[k] * units));
    }
    put('tm-ease', w.ease);
    input('tm-ease').hidden = !isLane(row);
    set(
      'tm-span',
      w.end === w.start || w.ease === 'hold'
        ? 'Snap'
        : tiny((w.end - w.start) * units) + unitLabel() + ' span',
    );
  }
  function ruler() {
    if (tab === 'parallel') {
      parts.ruler();
      return;
    }
    const amount = display() === 'percent' ? 100 : chartSeconds() / (display() === 'beats' ? beat : 1);
    const steps = el('tm-axis').clientWidth > 530 ? 8 : 4;
    const scale = el('tm-scale');
    scale.innerHTML = Array.from(
      { length: steps + 1 },
      (_, n) => `<span>${tiny((n * amount) / steps)}${n === steps ? unitLabel() : ''}</span>`,
    ).join('');
    el('tm-schedule')?.style.setProperty('--divisions', String(steps));
  }
  function inspector() {
    const t = q().transition;
    const n = q().fade;
    put('tm-current', i);
    const timeUnit = val('tm-unit') === 'seconds' ? 1 : beat;
    input('tm-length').max = fmt(120 / timeUnit);
    put('tm-length', fmt(n / timeUnit));
    set(
      'cm-description',
      (phraseTag(q()) ? phraseTag(q()) + ' · ' : '') +
        tiny(available(draft, i)) +
        ' s in cue · ' +
        (t?.parts ? tiny(duration()) + ' s total' : tiny(n / beat) + ' beat fade'),
    );
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-beats]'))
      b.setAttribute('aria-pressed', String(Math.abs(n / beat - Number(b.dataset.beats)) < 0.00001));
    const kind = identify(t);
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-preset]'))
      b.setAttribute('aria-pressed', String(kind === b.dataset.preset));
    set(
      'tm-hint',
      helpFor(kind) +
        (t?.parts ? ' Parts use independent clocks. Classic clears them.' : '') +
        (t?.individual
          ? ' Individual timing takes priority on ' +
            Object.keys(t.individual).length +
            ' fixtures. Classic clears these overrides.'
          : ''),
    );
    put('tm-order', t?.order ?? 'together');
    put('tm-amount', fmt((t?.stagger ?? 0) * 100));
    put('tm-stagger', (t?.stagger ?? 0) * 100);
    const joined = !t?.order || t.order === 'together';
    input('tm-amount').disabled = input('tm-stagger').disabled = joined;
    set(
      'tm-wave-label',
      joined
        ? 'Shared timing starts together inside each group.'
        : 'Wave start by ' +
            (['reverse', 'forward'].includes(t.order!) ? 'fixture order.' : 'stage position.') +
            ' Each fixture keeps ' +
            tiny((1 - (t.stagger ?? 0)) * 100) +
            '% of its group window.',
    );
    fields();
    ruler();
    draw();
  }
  function refresh(scroll = false) {
    stopJob();
    el('cm-rail').innerHTML = listRows(draft, i, source);
    if (scroll)
      el('cm-rail').querySelector('button[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
    stats();
    scope();
    inspector();
  }
  function view(mode: View) {
    stopJob();
    const returning = tab === 'travel' && mode !== 'travel';
    tab = mode;
    const travel = mode === 'travel';
    root.classList.toggle('mt-view', travel);
    root.querySelector<HTMLElement>('.tm-common')!.hidden = travel;
    if (travel) {
      stopJob();
      for (const k of panels) {
        pressed('tm-' + k, false);
        el('tm-' + k + '-panel').hidden = true;
      }
      root.querySelector('.cm-scroll')!.scrollTop = 0;
      el('it-live').hidden = true;
    }
    motors.open(travel);
    if (returning && mode !== 'parallel' && mode !== 'individual') switchTab('look');
    el('it-bank-wrap').hidden = !individualMode();
    root.classList.toggle('it-details', individualMode());
    root.classList.toggle('pt-view', mode === 'parallel');
    el('pt-chart').hidden = el('pt-foot').hidden = mode !== 'parallel';
    el('tm-schedule').hidden = travel || mode === 'parallel';
    if (mode === 'parallel') switchTab('parts');
    else if (mode === 'individual') switchTab('fx');
    else if (!el('tm-fx-panel').hidden || !el('tm-parts-panel').hidden) switchTab('look');
    if (!lanesShown().includes(row)) row = lanesShown()[0];
    el('it-id').hidden = !individualMode();
    for (const k of views) pressed('tm-' + k, mode === k);
    nodes.clear();
    spans.clear();
    const box = el('tm-rows');
    box.innerHTML = lanesShown()
      .map((k) => rowView(k, source.fixtures.filter((f) => f.group === k && f.enabled).length))
      .join('');
    box.querySelectorAll<HTMLElement>('[data-row]').forEach((n) => nodes.set(n.dataset.row as Row, n));
    box.classList.toggle('tm-trace', mode === 'trace');
    el('tm-fields').hidden = travel || mode === 'trace' || mode === 'parallel';
    el('tm-inspect').hidden = mode !== 'trace';
    input('tm-measure').closest('label')!.hidden = el('tm-reading').hidden = mode !== 'trace';
    input('tm-snap').closest('label')!.hidden = travel || mode === 'trace';
    updateFixture();
    fields();
    ruler();
    draw();
  }
  function updateFixture() {
    const f = source.fixtures[+val('tm-fixture')];
    const pixel = f.kind === 'strip' && source.fixtures.length === 1 && f.ledCount > 1;
    el('tm-cell').hidden = !pixel;
    input('tm-pixel').max = String(f.ledCount);
    const px = clamp(Math.round(+val('tm-pixel')), 1, f.ledCount);
    put('tm-pixel', px);
    set(
      'tm-path',
      (f.enabled ? '' : 'Muted · ') +
        groups[f.group] +
        ' · ' +
        (pixel ? 'LED ' + px + ' / ' + f.ledCount : 'Fixture ' + (+val('tm-fixture') + 1)),
    );
  }
  function remember(s: Show, assistant = false) {
    if (s === draft) return;
    // A pointer drag records only the accepted result. Undo and redo restore the
    // snapshots, including each cue's own field authorship and release policy.
    recordEdits(s, draft, assistant ? 'assistant' : 'operator');
    back.push(s);
    if (back.length > 70) back.shift();
    next.length = 0;
  }
  function revise(s: Show, message: string, assistant = false) {
    const old = draft;
    if (assistant) guardProgram(old, s);
    draft = s;
    remember(old, assistant);
    compare(false);
    refresh();
    if (cueDuration(old.cues[i]) !== duration()) sync();
    say(s === old ? 'No timing changes in this selection.' : message);
  }
  function history(redo: boolean) {
    const from = redo ? next : back,
      to = redo ? back : next,
      s = from.pop();
    if (!s) return;
    to.push(draft);
    draft = s;
    compare(false);
    refresh();
    sync();
    say(redo ? 'Timing edit restored.' : 'Timing edit undone.');
  }
  function changeRow(fn: (w: Window, cue: Show['cues'][number], ordinal?: number) => Window | undefined) {
    freezeSong();
    if (tab === 'individual') {
      revise(
        editIndividuals(draft, selected(), individual.selection, ownLane(), fn),
        'Updated ' + nameOf(row) + ' for ' + individual.selection.length + ' selected.',
      );
      return;
    }
    revise(
      modifyTiming(draft, selected(), (t, cue) => writeRow(t, row, fn(readRow(t, row), cue))),
      'Updated ' + nameOf(row) + '.',
    );
  }
  function changeTime(value: number) {
    freezeSong();
    revise(
      modifyTiming(draft, selected(), (t) => t, value),
      'Updated base fade. Independent parts retain their times.',
    );
  }
  function run(text: string, assistant = false) {
    freezeSong();
    revise(
      editTiming(draft, selected(), text),
      'Timing preview updated. Compare Original, then drag a bar to refine.',
      assistant,
    );
  }
  function switchTab(id: (typeof panels)[number]) {
    if (tab === 'travel') view('attributes');
    if (id === 'fx' && tab !== 'individual') {
      view('individual');
      return;
    }
    if (id === 'parts' && tab !== 'parallel') {
      view('parallel');
      return;
    }
    if (id === 'look' && (tab === 'individual' || tab === 'parallel')) view('attributes');
    if (id === 'ai') refreshRequest();
    for (const k of panels) {
      pressed('tm-' + k, k === id);
      el('tm-' + k + '-panel').hidden = k !== id;
    }
    root.querySelector('.cm-scroll')!.scrollTop = 0;
  }
  async function ask() {
    if (job) {
      stopJob();
      say('Request canceled.');
      return;
    }
    const brief = val('tm-brief');
    if (!brief) throw Error('Describe a timing change.');
    const plan = motorRequest(brief, draft.cues.length, i, selected);
    if (plan) {
      if (button('tm-travel').hidden) throw Error('Enable a motorized fixture first.');
      feedback();
      if (plan.axis && !draft.fixtures.some((f) => f.enabled && canLimitZoom(f)))
        throw Error('Enable a fixture with a mapped zoom range first.');
      motors.request(plan);
      view('travel');
      return;
    }
    freezeSong();
    // Literal commands and the built-in phrase parser follow operator intent.
    // Only an unchanged model proposal goes through the assistant guard.
    suggestion = undefined;
    put('tm-lines', '');
    button('tm-run').disabled = true;
    const showDraft = (text: string, assistant = false) => {
      const proposal = editTiming(draft, selected(), text);
      if (assistant) guardProgram(draft, proposal);
      put('tm-lines', text);
      suggestion = assistant ? val('tm-lines') : undefined;
      button('tm-run').disabled = false;
      say('Read the timing commands, then preview them on the selection.');
      feedback('Review the commands below, then choose Preview on selection.');
    };
    feedback();
    if (!isLauncher()) {
      showDraft(draftTiming(brief, selectionText()));
      return;
    }
    const context = timingBrief(draft, i, selected(), selectionText());
    const task = (job = new AbortController());
    button('tm-ask').textContent = 'Cancel';
    say('Designing the transition…');
    let generated: string | undefined;
    try {
      const response = await localRequest('direct', { task: 'plan', brief, context }, task.signal);
      if (task.signal.aborted || !active()) return;
      if (
        !Array.isArray(response.commands) ||
        response.commands.some((line: unknown) => typeof line !== 'string' || /[\r\n]/.test(line))
      )
        throw Error('Invalid timing response.');
      generated = response.commands.join('\n');
    } catch (e) {
      if (!task.signal.aborted) {
        try {
          showDraft(draftTiming(brief, selectionText()));
          feedback('The model request failed. Review this built-in draft before previewing.');
          say('Using the built-in timing parser. ' + (e instanceof Error ? e.message : String(e)), true);
          return;
        } catch {
          // Preserve the model error when the local parser also cannot interpret the request.
        }
        fail(e);
        feedback(el('cm-status').textContent ?? '');
      }
    } finally {
      if (job === task) stopJob();
    }
    // A protected model change must never be retried as an operator edit.
    if (generated !== undefined) showDraft(generated, true);
  }

  root.className = 'cm-dialog tm-dialog';
  root.setAttribute('aria-label', 'Cue timing');
  document.body.classList.add('cm-open', 'tm-open');
  root.innerHTML = timingView(
    source,
    isLauncher(),
    (!!buffer || inputTrack.audio === 'nightfall') && canMonitor(source.duration, buffer),
    sourceLabel,
  );
  put('tm-first', i + 1);
  put('tm-last', i + 1);
  const fixtures = el<HTMLSelectElement>('tm-fixture');
  const options = document.createDocumentFragment();
  source.fixtures.forEach((f, j) => options.appendChild(new Option(j + 1 + ' · ' + f.name, String(j))));
  fixtures.appendChild(options);
  put('tm-pixel', 1);
  const individual = mountIndividual(root, source, {
    draft: () => draft,
    cue: q,
    indices: selected,
    lane: ownLane,
    revise,
    stop: () => {
      stopJob();
      freezeSong();
    },
    fail,
    inspect: () => {
      fields();
      draw();
    },
  });
  const parts = mountParts(root, source, {
    draft: () => draft,
    index: () => i,
    indices: selected,
    picked: () => individual.selection,
    revise,
    fail,
    seek: seekSeconds,
    preview: (s) => {
      draft = s;
      compare(false);
    },
    stop: () => {
      stopJob();
      freezeSong();
    },
    focus: () => {
      if (el('tm-parts-panel').hidden) switchTab('parts');
    },
    open: (indices, key) => {
      individual.select(indices, false);
      put(
        'it-bank',
        banks.levels.some((k) => k === key)
          ? 'levels'
          : banks.position.some((k) => k === key)
            ? 'position'
            : 'optics',
      );
      row = key;
      view('individual');
    },
  });
  const motors = mountMotors(root, {
    signal,
    draft: () => draft,
    index: () => i,
    probe: music,
    source: sourceLabel,
    freeze,
    jump: (n, t) => {
      freeze();
      choose(n);
      // The first frame after the deadline can lie just outside the fade.
      at = q().time + clamp(t, 0, Math.max(0, available(draft, n) - 1e-7));
      sync();
      stamp = 0;
    },
    inspect: (n, zoom) => {
      put('tm-fixture', n);
      put('it-bank', zoom ? 'optics' : 'position');
      row = zoom ? 'zoom' : 'pan';
      view('trace');
    },
    revise,
    compare: (preview) => {
      motorPreview = preview;
      set('cm-before', preview ? 'Draft' : 'Original');
      set('cm-after', preview ? 'Proposal' : 'Draft');
      for (const id of ['cm-before', 'cm-after']) {
        button(id).setAttribute('aria-label', el(id).textContent!);
        button(id).title = el(id).textContent!;
      }
      compare(false);
      stats();
    },
    say,
  });
  button('tm-travel').hidden =
    !source.fixtures.some((f) => f.enabled && (hasMotor(f) || canLimitZoom(f))) && startIndividual !== 'travel';
  bind('tm-rehearse', () => view('travel'));
  function refreshRequest() {
    const selection = selectionText();
    set('it-request-label', selection ? 'Selection · ' + selection : 'Choose fixtures for a targeted edit.');
    button('it-example').disabled = !selection;
  }
  function selectionText() {
    const range =
      tab === 'parallel'
        ? parts.selected()
          ? input('pt-range').value.replaceAll(' ', '')
          : ''
        : tab === 'trace'
          ? String(+val('tm-fixture') + 1)
          : tab === 'individual'
            ? individual.numbers
            : '';
    return range && range.length <= 160 ? range : undefined;
  }
  change('it-bank', () => {
    const bank = val('it-bank') as Bank;
    row = bank === 'position' ? 'pan' : bank === 'optics' ? 'iris' : 'up';
    view(tab);
  });
  bind('it-edit', () => {
    individual.select([+val('tm-fixture')], false);
    view('individual');
  });
  bind('pt-example', () => {
    const p = tab === 'parallel' ? parts.selected() : q().transition?.parts?.[0];
    stopJob();
    suggestion = undefined;
    put('tm-brief', '');
    put(
      'tm-lines',
      p ? 'part ' + p.number + ' time 1b 4b smooth' : 'part 1 all color 1b 3b smooth name Color reply',
    );
    feedback('Delay and duration are in beats. Check the selected cues before previewing.');
    button('tm-run').disabled = false;
  });
  bind('it-example', () => {
    const range = selectionText();
    if (!range) throw Error('Choose a smaller selection in Fixtures first.');
    stopJob();
    suggestion = undefined;
    put('tm-brief', '');
    put('tm-lines', 'fixture ' + range + ' ' + ownLane() + ' 15 80 smooth');
    feedback('Check the fixture numbers and range, then preview.');
    button('tm-run').disabled = false;
  });
  const rows = el('tm-rows');
  const wave = Array.from(el('tm-wave').children) as HTMLElement[];
  const hand = el('tm-hand');
  function close() {
    if ((!button('cm-save').disabled || motorPreview || job) && !confirm('Discard the timing draft?')) return;
    root.close();
  }
  bind('cm-close', close);
  bind('cm-save', () => {
    serializeTourShow(validateShow(draft));
    apply(draft, i);
    root.close();
  });
  bind('cm-download', () => download(draft.name + '.show.json', serializeTourShow(validateShow(draft))));
  bind('cm-undo', () => history(false));
  bind('cm-redo', () => history(true));
  bind('cm-prev', () => choose(i - 1));
  bind('cm-next', () => choose(i + 1));
  bind('cm-play', () => {
    running = !running;
    sync();
  });
  bind('cm-listen', () => {
    audible = !audible;
    if (audible) running = true;
    sync();
  });
  bind('cm-before', () => compare(true));
  bind('cm-after', () => compare(false));
  for (const k of panels) bind('tm-' + k, () => switchTab(k));
  for (const k of views) bind('tm-' + k, () => view(k));
  bind('tm-run', () => {
    const text = val('tm-lines');
    run(text, text === suggestion);
    if (/^(?:part)\s/im.test(val('tm-lines')) && tab !== 'parallel') {
      view('parallel');
      switchTab('ai');
    }
    feedback('Preview updated. Use Original and Draft to compare.');
  });
  bind('tm-ask', () => {
    void ask().catch((e) => {
      fail(e);
      feedback(el('cm-status').textContent ?? '');
    });
  });
  bind('tm-copy', () => {
    token++;
    clipboard = snapshot(q());
    button('tm-paste').disabled = false;
    set(
      'tm-clipboard',
      'Copied ' + q().name + ' · ' + tiny(duration()) + ' s. Select the destination and paste.',
    );
  });
  button('tm-paste').disabled = true;
  bind('tm-paste', () => {
    if (clipboard) {
      freezeSong();
      revise(
        modifyTiming(draft, selected(), () => clipboard!.transition, clipboard.fade),
        'Pasted timing in seconds.',
      );
    }
  });
  bind('tm-export', () =>
    download('Timing · ' + q().name + '.timing.json', JSON.stringify(snapshot(q()), null, 2)),
  );
  bind('tm-csv', () => download(draft.name + ' timing.csv', timingCsv(draft), 'text/csv;charset=utf-8'));
  bind('tm-import', () => input('tm-upload').click());
  input('tm-upload').onchange = () => {
    const f = input('tm-upload').files?.[0];
    if (!f) return;
    input('tm-upload').value = '';
    const request = ++token;
    clipboard = undefined;
    button('tm-paste').disabled = true;
    set('tm-clipboard', '');
    if (f.size > timingFileLimit) {
      say('Choose a timing JSON up to 16 MiB.', true);
      return;
    }
    void f
      .text()
      .then((raw) => {
        if (!active() || request !== token) return;
        clipboard = readTiming(raw, new Set(source.fixtures.map((f) => f.id)));
        button('tm-paste').disabled = false;
        set('tm-clipboard', f.name + ' · ' + tiny(cueDuration(clipboard)) + ' s');
        say('Timing loaded. Paste onto your selection.');
      })
      .catch(fail);
  };
  const examples = {
    move: 'fade 2 seconds\nlane position 0 50 smooth\nlane up 50 100 smooth',
    rise: 'preset split\nfade 4 beats\nlane color 35 90 smooth',
    fan: 'preset bloom\nfade 4 beats\nwave center 50\ngroup wings 25 100',
  };
  for (const [key, text] of Object.entries(examples))
    bind('tm-' + key, () => {
      stopJob();
      suggestion = undefined;
      put('tm-brief', '');
      put('tm-lines', text);
      feedback();
      button('tm-run').disabled = false;
    });
  change('cm-scope', () => {
    at = val('cm-scope') === 'song' ? q().time : limit().a;
    sync();
  });
  input('cm-scrub').oninput = () => {
    running = false;
    const { a, span } = limit();
    at = a + span * +val('cm-scrub');
    if (val('cm-scope') === 'song') choose(cueAt(draft.cues, at), true);
    sync();
    stamp = 0;
  };
  change('tm-current', () => choose(+val('tm-current')));
  for (const id of ['tm-batch', 'tm-first', 'tm-last'])
    change(id, () => {
      stopJob();
      scope();
      if (tab === 'individual') individual.refresh();
      if (tab === 'parallel') parts.refresh();
    });
  change('tm-length', () =>
    changeTime(Math.min(120, read('tm-length') * (val('tm-unit') === 'seconds' ? 1 : beat))),
  );
  change('tm-unit', inspector);
  change('tm-order', () => {
    const order = val('tm-order') as Wave;
    freezeSong();
    revise(
      modifyTiming(draft, selected(), (t) => ({
        ...t,
        order,
        stagger: order === 'together' ? 0 : t.stagger || 0.4,
      })),
      'Updated wave order.',
    );
  });
  change('tm-amount', () => run('wave ' + val('tm-order') + ' ' + fmt(read('tm-amount'))));
  input('tm-stagger').oninput = () => put('tm-amount', val('tm-stagger'));
  change('tm-stagger', () => run('wave ' + val('tm-order') + ' ' + val('tm-stagger')));
  change('tm-measure', () => {
    draw();
    ruler();
  });
  change('tm-display', () => {
    fields();
    draw();
    ruler();
  });
  change('tm-fixture', () => {
    stopJob();
    updateFixture();
    draw();
  });
  change('tm-pixel', () => {
    read('tm-pixel');
    updateFixture();
    draw();
  });
  change('tm-ease', () => {
    const value = val('tm-ease') as Window['ease'];
    changeRow((w) => ({ ...w, ease: value }));
  });
  for (const k of ['start', 'end'] as const)
    change('tm-' + k, () => {
      const scale = unitAmount();
      if (!scale) throw Error('Set a fade length to work in time units.');
      const amount = read('tm-' + k);
      changeRow((w, cue, ordinal) => {
        if (tab === 'individual' && clockFor(cue, ordinal).split && display() !== 'percent')
          throw Error('This family spans multiple clocks. Choose a specific attribute or use %.');
        const total = unitAmount(cue, ordinal);
        if (!total || amount > total + 0.00005)
          throw Error(
            'This time must fit every selected fade or part. Choose % or edit a smaller selection.',
          );
        return { ...w, [k]: round(clamp(amount / total)) };
      });
      seekLane(amount / scale);
    });
  bind('tm-reset', () => changeRow(() => undefined));
  function pick(lane: Row) {
    row = lane;
    fields();
    draw();
  }
  root.addEventListener(
    'click',
    (e) => {
      e.stopPropagation();
      const b = (e.target as Element).closest<HTMLButtonElement>('button');
      if (!b) return;
      const a = b.dataset;
      attempt(() => {
        if (a.preset) run('preset ' + a.preset);
        else if (a.tcue !== undefined) choose(+a.tcue);
        else if (a.beats !== undefined) changeTime(+a.beats * beat);
        else if (a.choose) pick(a.choose as Row);
      });
    },
    { signal },
  );
  root.addEventListener(
    'focusin',
    (e) => {
      if (
        (e.target as Element).matches(
          '.cm-side input,.cm-side select,.cm-side textarea,.tm-exact input,.tm-exact select',
        )
      )
        freezeSong();
    },
    { signal },
  );
  root.addEventListener(
    'input',
    (e) => {
      const id = (e.target as HTMLElement).id;
      if (id === 'tm-brief' || id === 'tm-lines') {
        if (job) {
          stopJob();
          say('Draft request canceled after a change.');
        }
        const stale = id === 'tm-brief' && !!val('tm-brief') && !!val('tm-lines');
        button('tm-run').disabled = stale;
        feedback(stale ? 'Draft again or edit the commands below to preview.' : '');
      }
    },
    { signal },
  );
  root.addEventListener(
    'cancel',
    (e) => {
      e.preventDefault();
      close();
    },
    { signal },
  );
  root.addEventListener(
    'keydown',
    (e) => {
      e.stopPropagation();
      if (parts.dragging) {
        e.preventDefault();
        if (e.key === 'Escape') parts.cancel();
        return;
      }
      if (drag) {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(true);
        }
        return;
      }
      if ((e.target as Element).matches('input,textarea,select')) return;
      if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        history(e.shiftKey || e.key.toLowerCase() === 'y');
      } else if (e.key === ' ' && !e.repeat) {
        e.preventDefault();
        button('cm-play').click();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const sign = e.key === 'ArrowLeft' ? -1 : 1;
        if (e.shiftKey) choose(i + sign);
        else seek((at - q().time) / Math.max(duration(), 1e-6) + sign * 0.025);
      }
    },
    { signal },
  );
  function step() {
    const k = val('tm-snap');
    return k === 'quarter' || k === 'beat'
      ? Math.min(1, (beat * (k === 'quarter' ? 0.25 : 1)) / Math.max(0.000001, rowSeconds()))
      : +k;
  }
  rows.addEventListener(
    'pointerdown',
    (e) =>
      attempt(() => {
        const target = e.target as Element;
        const track = target.closest<HTMLElement>('.tm-track');
        if (!track || drag || !e.isPrimary || e.button !== 0) return;
        const key = track.closest<HTMLElement>('[data-row]')!.dataset.row as Row;
        pick(key);
        const box = track.getBoundingClientRect();
        const part = target.closest<HTMLElement>('[data-side]')?.dataset.side as Part | undefined;
        stopJob();
        e.preventDefault();
        freeze();
        const spot = (e.clientX - box.x) / box.width;
        if (!part || tab === 'trace') {
          seekSeconds(spot * chartSeconds());
          return;
        }
        const indices = selected();
        if (!indices.includes(i)) throw Error('Select a cue inside the range before dragging.');
        compare(false);
        const windows =
          tab === 'individual' ? [] : indices.map((n) => readRow(draft.cues[n].transition, key));
        drag = {
          saved: draft,
          windows,
          indices,
          part,
          move: 0,
          w: box.width,
          pid: e.pointerId,
          x: e.clientX,
        };
        rows.setPointerCapture(e.pointerId);
        rows.classList.add('tm-drag');
        seekSeconds(spot * chartSeconds());
      }),
    { signal },
  );
  rows.addEventListener(
    'pointermove',
    (e) => {
      if (!drag || e.pointerId !== drag.pid) return;
      const state = drag;
      if (!state.move && Math.abs(e.clientX - state.x) < 2) return;
      const scale = tab === 'individual' ? duration() / Math.max(1e-6, rowSeconds()) : 1;
      const delta = (state.move = (scale * (e.clientX - state.x)) / state.w);
      const grid = step();
      try {
        let n = 0;
        draft =
          tab === 'individual'
            ? editIndividuals(state.saved, state.indices, individual.selection, ownLane(), (w) =>
                shiftSpan(state.part, w, delta, grid),
              )
            : modifyTiming(state.saved, state.indices, (t) =>
                writeRow(t, row, shiftSpan(state.part, state.windows[n++], delta, grid)),
              );
        const w = trace(row);
        seekLane(state.part === 'move' ? (w.start + w.end) / 2 : w[state.part]);
        draw();
        fields();
        say(
          nameOf(row) +
            ' · ' +
            tiny(w.start * unitAmount()) +
            ' – ' +
            tiny(w.end * unitAmount()) +
            unitLabel(),
        );
      } catch (e) {
        finish(true);
        fail(e);
      }
    },
    { signal },
  );
  function finish(cancel = false) {
    if (!drag) return;
    const { pid, saved } = drag;
    drag = undefined;
    rows.classList.remove('tm-drag');
    if (rows.hasPointerCapture(pid)) rows.releasePointerCapture(pid);
    if (cancel) draft = saved;
    else remember(saved);
    refresh();
  }
  rows.addEventListener(
    'pointerup',
    (e) => {
      if (e.pointerId === drag?.pid) finish();
    },
    { signal },
  );
  rows.addEventListener(
    'lostpointercapture',
    (e) => {
      if (e.pointerId === drag?.pid) finish();
    },
    { signal },
  );
  rows.addEventListener('pointercancel', () => finish(true), { signal });
  el('tm-scale').onclick = (e) => {
    const box = el('tm-scale').getBoundingClientRect();
    seekSeconds(((e.clientX - box.x) / box.width) * chartSeconds());
  };
  const resize = new ResizeObserver(() => {
    if (!active()) return;
    ruler();
    if (el('cm-rail').clientWidth)
      el('cm-rail').querySelector('button[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  });
  root.addEventListener(
    'close',
    () => {
      controller.abort();
      resize.disconnect();
      stopJob();
      monitor.close();
      document.body.classList.remove('cm-open', 'tm-open');
      root.removeAttribute('aria-label');
      root.className = '';
      root.replaceChildren();
    },
    { once: true },
  );
  root.showModal();
  if (startIndividual === 'travel') {
    view('travel');
  } else if (startIndividual === 'parts') {
    put('tm-snap', 'quarter');
    view('parallel');
  } else if (startIndividual) {
    if (Array.isArray(startIndividual)) individual.select(startIndividual, false);
    const mainBank = source.fixtures.length === 1 || Array.isArray(startIndividual);
    put('it-bank', mainBank ? 'levels' : 'position');
    row = mainBank ? 'color' : 'pan';
    view('individual');
  } else {
    view('attributes');
    switchTab('look');
  }
  compare(false);
  refresh(true);
  sync();
  resize.observe(el('tm-axis'));
  resize.observe(el('pt-axis'));
  say(
    startIndividual === 'travel'
      ? 'Check the draft at every arrival. Select a fixture to inspect its timing.'
      : startIndividual === 'parts'
        ? 'Drag a part or its edges · Open Fine timing to edit individual fixtures.'
        : startIndividual
          ? 'Dashed bars inherit timing. Drag a bar to override the selected fixtures.'
          : 'Drag a bar to move it · Choose Fixtures for individual timing',
  );
  return (now: number) => {
    const { a, span } = limit();
    if (running) {
      at = a + ((monitor.seconds() ?? Math.max(0, (now - epoch) / 1000)) % Math.max(0.000001, span));
      if (val('cm-scope') === 'song') {
        const idx = cueAt(draft.cues, at);
        if (idx !== i) choose(idx, true);
      }
    }
    const n = cueAt(draft.cues, at);
    const t = q().transition;
    if (!stamp || now - stamp >= 32) {
      stamp = now;
      const local = at - q().time,
        ratio = duration() ? local / duration() : local >= 0 ? 1 : 0;
      const progressRatio = chartSeconds() ? local / chartSeconds() : local >= 0 ? 1 : 0;
      if (tab === 'parallel') parts.tick(local);
      set('cm-time', clock(at, true));
      put('cm-scrub', clamp((at - a) / span));
      set('cm-playing', pad(n + 1) + ' / ' + pad(source.cues.length));
      set('cm-name', draft.cues[n].name);
      set(
        'tm-stamp',
        local < 0 ? 'Before GO' : ratio >= 1 - 1e-10 ? 'Complete' : Math.floor(clamp(ratio) * 100) + '%',
      );
      set(
        'tm-elapsed',
        (original ? 'Draft · ' : '') +
          (local < 0 ? '−' : '') +
          Math.abs(local).toFixed(2) +
          ' / ' +
          tiny(duration()) +
          ' s',
      );
      if (tab === 'individual') individual.tick(ratio);
      hand.style.left = clamp(progressRatio) * 100 + '%';
      for (const [key, w] of spans) {
        const text = nodes.get(key)!.querySelector<HTMLElement>('.tm-value')!;
        const value = Math.round(progress(w, progressRatio) * 100) + '%';
        if (text.textContent !== value) text.textContent = value;
      }
      const order = t?.order ?? 'together',
        amount = order === 'together' ? 0 : (t?.stagger ?? 0);
      wave.forEach((dot, k) => {
        const x = k / (wave.length - 1),
          r = waveRank(order, x, x);
        dot.style.opacity = String(0.22 + 0.78 * clamp((ratio - r * amount) / (1 - amount)));
      });
    }
    const show = motorPreview ? (original ? draft : (motors.preview() ?? draft)) : original ? source : draft;
    return {
      show,
      inspectedFrame: running ? undefined : motors.frame(show,at),
      replayTake: tab === 'travel' && !!show.take?.length,
      index: n,
      at,
      fixture:
        tab === 'parallel'
          ? parts.fixture
          : tab === 'trace'
            ? +val('tm-fixture')
            : tab === 'individual'
              ? individual.ordinal
              : -1,
      camera: val('cm-camera'),
      running,
      demo: false,
      music: music(at),
      balancedPreview: true,
      followMusic: true,
    };
  };
}
