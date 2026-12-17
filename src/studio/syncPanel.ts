import { SYNTH_STUDY } from './nightfall';
import { dialog as root, clock, pad, icon, download, esc } from './ui';
import { clamp, cueAt, validateShow, type Show } from './model';
import { isLauncher } from './audio';
import { localRequest } from './director';
import { fileProbe } from './fileProbe';
import { TourMonitor, canMonitor } from './tourMonitor';
import { serializeTourShow } from './tourShow';
import { recordEdits } from './programFields';
import { guardProgram } from './programming';
import { snapBeat, type BeatGrid } from './songTiming';
import { fps, formatCode, parseCode, framesPerDay, type Rate } from './timecode';
import { maxFrames, type LtcReport } from './ltc';
import { mtcTrack, playerClock, supported as wireRates } from './clockWire';
import {
  events,
  deltaCounts,
  stamp,
  markerBase,
  markSections,
  withClock,
  withMarker,
  moveEvent,
  nearestTransient,
  eventAt,
  markColors,
  syncCsv,
  type Edit,
  type Kind,
} from './syncDesk';
import { getClock, atCode, codeAtSeconds, convertRate, readClock, saveClock, rateName } from './syncClock';
import {
  nearestMark,
  syncTakeIndices,
  editSync,
  draftSync,
  syncTargets,
  syncBrief,
  snapTime,
  type SyncOptions,
} from './syncEdit';
import { syncView, tracks, eventList } from './syncView';
import { SyncGraph, viewport, centered } from './syncGraph';
import './motionPanel.css';
import './syncPanel.css';
type Track = {
  buffer?: AudioBuffer;
  peaks: Float32Array;
  title: string;
  bpm: number;
  offset: number;
  sensitivity: number;
  demo: boolean;
  example: boolean;
  grid: BeatGrid;
};
type State = { s: Show; pick: Edit; at: number; scope: string };
type Tab = 'edit' | 'ai' | 'file';
export function openSync(source: Show, index: number, apply: (s: Show, at: number) => void, track: Track) {
  const local = isLauncher(),
    monitor = new TourMonitor(track.bpm, source.duration, track.buffer);
  const probe = track.buffer
    ? fileProbe(track.buffer, track.bpm, track.offset, track.sensitivity)
    : undefined;
  const length = source.duration;
  const canListen = !!(track.buffer || track.demo) && canMonitor(length, track.buffer);
  const title = track.buffer ? track.title : track.demo ? SYNTH_STUDY : 'Show clock';
  const controller = new AbortController(),
    { signal } = controller;
  let draft = source,
    pick: Edit = { kind: 'cue', index, ids: [index] },
    tab: Tab = 'edit';
  let at = source.cues[index].time,
    running = false,
    audible = false,
    original = false;
  if (track.example && track.demo)
    at += Math.min(17 / fps(getClock(source).rate), ((source.cues[index + 1]?.time ?? length) - at) * 0.5);
  let view = viewport(length, Math.max(14, track.grid.step * 48), at - 8);
  let epoch = 0,
    stampMs = 0,
    job: AbortController | undefined,
    suggestion: string | undefined,
    worker: Worker | undefined,
    request = 0;
  let inspectOrigin: number | undefined,
    drag: { pid: number; pos: number; from: State; changed: boolean; bad?: boolean } | undefined;
  let scrubbing = false;
  const back: State[] = [],
    next: State[] = [];
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#' + id)!;
  const el = (key: string) => get('tc-' + key);
  const input = (k: string) => get<HTMLInputElement>('tc-' + k);
  const cm = (k: string) => get<HTMLInputElement>('cm-' + k);
  const button = (k: string) => get<HTMLButtonElement>('tc-' + k);
  const val = (k: string) => input(k).value.trim();
  const put = (k: string, v: string | number) => {
    input(k).value = String(v);
  };
  const text = (node: HTMLElement, v: string) => {
    if (node.textContent !== v) node.textContent = v;
  };
  const pressed = (node: HTMLElement, v: boolean) => node.setAttribute('aria-pressed', String(v));
  const check = (k: string) => input(k).checked;
  const read = (k: string) => {
    const e = input(k);
    if (!e.checkValidity() || !Number.isFinite(e.valueAsNumber))
      throw Error('Enter a valid number for ' + (e.parentElement?.textContent || 'this field') + '.');
    return e.valueAsNumber;
  };
  const active = () => !signal.aborted && root.open && root.classList.contains('tc-dialog');
  function say(s: string, warn = false) {
    text(cm('status'), s);
    cm('status').classList.toggle('cm-warn', warn);
    el('note').hidden = !warn;
    if (warn) text(el('note'), s);
  }
  const fail = (e: unknown) => {
    if (active()) say(e instanceof Error ? e.message : String(e), true);
  };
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
    input(k).onchange = () => {
      try {
        fn();
      } catch (e) {
        fail(e);
        refresh();
      }
    };
  }
  const settings = () => getClock(draft);
  const options = (): SyncOptions => ({
    rate: settings().rate,
    origin: settings().origin,
    grid: track.grid,
    findAttack: track.buffer ? (t) => nearestTransient(track.buffer!, length, t) : undefined,
    ripple: check('ripple'),
    linkFx: check('fx'),
    linkTake: check('take'),
  });
  const cue = () => cueAt(draft.cues, at);
  const when = () => eventAt(draft, pick);
  const capture = (): State => ({ s: draft, pick, at, scope: val('scope') });
  root.className = 'cm-dialog tc-dialog';
  root.setAttribute('aria-label', 'Timecode Studio');
  document.body.classList.add('cm-open', 'tc-open');
  root.innerHTML = syncView(source, title, local, canListen, !!probe);
  const askLabel = button('ask').innerHTML;
  button('run').disabled = true;
  const graph = new SyncGraph(
    get<HTMLCanvasElement>('tc-graph'),
    get<HTMLCanvasElement>('tc-mini'),
    track.peaks,
    track.grid,
    track.buffer,
  );
  function draw() {
    graph.draw(draft, view, pick, source);
    text(el('span'), +view.size.toFixed(2) + ' s in view');
    button('minus').disabled = view.size >= length;
    button('zoom').disabled = view.size <= 0.35;
    stampMs = 0;
  }
  function repeat() {
    if (val('loop') === 'window') return { a: view.left, b: view.left + view.size };
    if (val('loop') === 'hit') {
      const start = Math.min(when(), length);
      return {
        a: Math.max(0, start - Math.max(1.4, track.grid.step * 4)),
        b: Math.min(length, start + Math.max(2.4, track.grid.step * 6)),
      };
    }
    return { a: 0, b: length };
  }
  function transport() {
    const { a, b } = repeat();
    if (running && (at < a || at >= b - 0.000001)) at = a;
    epoch = performance.now() - (at - a) * 1000;
    stampMs = 0;
    cm('play').innerHTML = icon(running ? 'Pause' : 'Play');
    pressed(cm('play'), running);
    if (!running) text(el('preview-fps'), '');
    if (canListen) {
      cm('listen').innerHTML = icon(audible ? 'Volume2' : 'VolumeX');
      pressed(cm('listen'), audible);
    }
    const off = () => {
      if (!active()) return;
      audible = false;
      monitor.cancel();
      transport();
      say('Audio monitor unavailable. Visual preview remains active.', true);
    };
    if (!running || !audible) monitor.cancel();
    else
      try {
        if (monitor.active) monitor.loop(a, b - a, at - a);
        else if (!monitor.loading)
          monitor.prepare(() => {
            if (!running || !active() || !audible) return;
            const span = repeat();
            try {
              monitor.loop(span.a, span.b - span.a, Math.max(0, at - span.a));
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
  function scrollTo(t: number) {
    if (t < view.left || t > view.left + view.size) {
      view = viewport(length, view.size, t - view.size * 0.35);
      draw();
    }
  }
  function seek(t: number, center = true) {
    pause();
    at = clamp(t, 0, length);
    if (center) scrollTo(at);
    stampMs = 0;
  }
  function zoomTo(size: number, left: number) {
    if (val('loop') === 'window') pause();
    view = viewport(length, size, left);
    draw();
    fileInfo();
  }
  function zoom(power: number, anchor = at) {
    if (anchor < view.left || anchor > view.left + view.size) anchor = view.left + 0.5 * view.size;
    const z = centered(length, view, anchor, power);
    zoomTo(z.size, z.left);
  }
  function compare(before: boolean) {
    original = before;
    pressed(cm('before'), before);
    pressed(cm('after'), !before);
  }
  function tabs(k: Tab) {
    if (k === 'ai' && pick.kind !== 'cue') select('cue', cueAt(draft.cues, when()), false, true);
    tab = k;
    for (const name of ['edit', 'ai', 'file']) {
      pressed(el(name), name === k);
      el(name + '-panel').hidden = name !== k;
    }
    el('links').hidden = k === 'file' || (pick.kind !== 'cue' && k === 'edit');
    root.querySelector('.cm-scroll')!.scrollTop = 0;
  }
  function list() {
    const items = events(draft, pick.kind);
    text(el('total'), String(items.length));
    get('cm-rail').innerHTML = eventList(draft, pick, source);
    const selected = get<HTMLSelectElement>('tc-event');
    selected.innerHTML = items
      .map(
        (e) =>
          `<option value="${e.index}">${pad(e.index + 1)}  ${esc(e.label)}${e.kind === 'take' ? ' · ' + esc(e.hint.split(' ')[0]) : ''}</option>`,
      )
      .join('');
    selected.value = String(pick.index);
    for (const kind of tracks) {
      const missing =
        kind === 'fx'
          ? !draft.effects?.length
          : kind === 'take'
            ? !draft.take?.length
            : kind === 'mark'
              ? !settings().markers.length
              : false;
      for (const key of ['kind', 'rail'])
        get<HTMLOptionElement>('tc-' + key + ' option[value="' + kind + '"]').disabled = missing;
      button('row-' + kind).disabled = missing;
      pressed(button('row-' + kind), pick.kind === kind);
    }
    for (const k of ['kind', 'rail']) put(k, pick.kind);
    text(cm('description'), items[pick.index].hint + ' · ' + atCode(settings(), when()));
  }
  function point() {
    const t = when(),
      c = settings(),
      rate = fps(c.rate);
    put('position', atCode(c, t));
    put('second', stamp(t));
    const base =
      pick.kind === 'mark'
        ? markerBase(source, c.markers[pick.index])?.at
        : pick.kind === 'take'
          ? source.take?.[syncTakeIndices(source, draft)[pick.index]]?.at
          : eventAt(source, pick);
    const delta = base !== undefined ? t - base : 0;
    text(
      el('delta'),
      base === undefined
        ? 'New reference'
        : Math.abs(delta) > 0.000001
          ? (delta > 0 ? '+' : '') +
            (delta * rate).toFixed(2) +
            ' frames · ' +
            (delta * 1000).toFixed(1) +
            ' ms'
          : 'At original position',
    );
    el('delta').classList.toggle('tc-shifted', Math.abs(delta) > 0.000001);
  }
  function refresh(scroll = false) {
    if (!active()) return;
    const c = settings();
    list();
    point();
    draw();
    fileInfo();
    if (scroll && cm('rail').clientWidth)
      cm('rail')
        .querySelector('[data-tc-item="' + pick.index + '"]')
        ?.scrollIntoView({ block: 'nearest' });
    const { cues, effects, actions, clock: changed } = deltaCounts(source, draft);
    const n = cues + effects + actions;
    cm('save').disabled = !n && !changed;
    text(
      cm('tally'),
      [n ? n + (n === 1 ? ' change' : ' changes') : '', changed ? 'Clock edited' : '']
        .filter(Boolean)
        .join(' · '),
    );
    cm('undo').disabled = !back.length;
    cm('redo').disabled = !next.length;
    el('cue-tools').hidden = pick.kind !== 'cue';
    el('marker').hidden = pick.kind !== 'mark';
    el('links').hidden = tab === 'file' || (pick.kind !== 'cue' && tab === 'edit');
    if (pick.kind === 'mark') {
      const m = c.markers[pick.index];
      put('title', m.name);
      put('color', m.color);
    }
    el('range').hidden = val('scope') !== 'range';
    text(el('count'), pick.ids.length + (pick.ids.length === 1 ? ' cue' : ' cues'));
    text(
      button('align'),
      val('grid') === 'frame'
        ? 'Snap to frame'
        : val('grid') === 'quarter'
          ? 'Snap to ¼ beat'
          : 'Snap to beat',
    );
    const fixed = pick.kind === 'cue' && pick.index === 0;
    button('near').hidden = pick.kind === 'mark' || !c.markers.length;
    button('near').disabled = fixed;
    if (!button('near').hidden)
      button('near').title = 'Move to ' + nearest().name + ' · ' + atCode(c, nearest().at);

    for (const k of ['position', 'second', 'back', 'forward', 'cursor', 'align', 'hit'])
      if (el(k)) input(k).disabled = fixed;
    for (const k of ['fx', 'take', 'replay'])
      input(k).disabled = k === 'fx' ? !draft.effects?.length : !draft.take?.length;
    put('origin', atCode(c, 0));
    put('rate', c.rate);
    put('locate', atCode(c, at));
    text(el('rate-tag'), 'TC ' + rateName(c.rate) + ' fps');
  }
  function invalidate() {
    if (job) {
      job.abort();
      job = undefined;
      button('ask').innerHTML = askLabel;
      button('run').disabled = !val('lines');
    }
  }
  function remember(before: State, assistant = false) {
    if (before.s === draft) return;
    // A drag commits once at pointer-up, keeping linked event anchors and
    // previous undo snapshots intact. Clock-only edits leave cue fields alone.
    if (before.s.cues !== draft.cues) recordEdits(before.s, draft, assistant ? 'assistant' : 'operator');
    back.push(before);
    if (back.length > 70) back.shift();
    next.length = 0;
  }
  function describe(a: Show, b: Show) {
    const { cues, effects, actions, clock } = deltaCounts(a, b);
    const result = [
      cues ? cues + (cues === 1 ? ' cue' : ' cues') : '',
      effects ? effects + ' FX' : '',
      actions ? actions + (actions === 1 ? ' action' : ' actions') : '',
      clock ? 'clock map' : '',
    ].filter(Boolean);
    return result.length
      ? 'Updated ' + result.join(' · ') + '. Compare Original and Draft.'
      : 'No changes to this selection.';
  }
  function revise(s: Show, p = pick, follow = true, message?: string, assistant = false) {
    const before = capture();
    if (assistant) guardProgram(draft, s);
    invalidate();
    pause();
    draft = s;
    if (p !== pick) put('scope', 'one');
    pick = p;
    remember(before, assistant);
    compare(false);
    if (follow) seek(when());
    refresh(true);
    say(message ?? describe(before.s, draft));
  }
  function restore(redo: boolean) {
    const from = redo ? next : back,
      to = redo ? back : next,
      step = from.pop();
    if (!step) return;
    pause();
    invalidate();
    to.push(capture());
    if (settings().rate !== getClock(step.s).rate) resetReport();
    draft = step.s;
    pick = step.pick;
    put('scope', step.scope);
    put('first', pick.ids[0] + 1);
    put('last', pick.ids.at(-1)! + 1);
    compare(false);
    seek(step.at);
    refresh(true);
    say(redo ? 'Edit restored.' : 'Edit undone.');
  }
  function select(kind: Kind, index: number, range = false, stay = false) {
    const item = events(draft, kind)[index];
    if (!item) throw Error('Choose an event on this track.');
    pause();
    invalidate();
    let ids = kind === 'cue' ? [index] : [cueAt(draft.cues, item.at)];
    if (range && kind === 'cue' && pick.kind === 'cue' && index > 0 && pick.index > 0) {
      const first = Math.min(pick.index, index) + 1,
        last = Math.max(pick.index, index) + 1;
      put('scope', 'range');
      put('first', first);
      put('last', last);
      ids = syncTargets(draft, [], first + '-' + last);
    } else put('scope', 'one');
    pick = { kind, index, ids };
    if (!stay) seek(item.at);
    if (kind !== 'cue' && tab === 'ai') tabs('edit');
    refresh(true);
  }
  function switchTrack(k: Kind) {
    const items = events(draft, k);
    if (!items.length) throw Error('No events on this track.');
    const i =
      k === 'cue'
        ? cue()
        : items.reduce((a, b) => (Math.abs(a.at - at) <= Math.abs(b.at - at) ? a : b)).index;
    select(k, i);
  }
  function scope() {
    try {
      if (val('scope') === 'range' && el('range').hidden) {
        put('first', Math.max(2, pick.index + 1));
        put('last', Math.max(2, pick.index + 1));
      }
      const target = val('scope') === 'range' ? val('first') + '-' + val('last') : val('scope');
      const ids = target === 'one' ? [pick.index] : syncTargets(draft, [], target);
      const index = ids.includes(pick.index) ? pick.index : ids[0];
      invalidate();
      pick = { kind: 'cue', index, ids };
      seek(when());
      refresh(true);
    } catch (e) {
      put('scope', 'one');
      pick = { ...pick, ids: [pick.index] };
      throw e;
    }
  }
  function move(t: number) {
    revise(moveEvent(draft, pick, t, options()));
  }
  function nudge(sign: number) {
    const step = val('step');
    const seconds = step.endsWith('f')
      ? parseFloat(step) / fps(settings().rate)
      : step.endsWith('b')
        ? parseFloat(step) * track.grid.step
        : +step;
    move(when() + sign * seconds);
  }
  function snapped(t: number) {
    const mode = val('grid');
    return mode === 'frame' || mode === 'beat'
      ? snapTime(t, mode, options(), draft)
      : mode === 'quarter'
        ? snapBeat(t, track.grid, 0.25)
        : t;
  }

  function resetReport() {
    request++;
    worker?.terminate();
    worker = undefined;
    inspectOrigin = undefined;
    button('use').hidden = true;
    el('report').hidden = true;
    button('inspect').disabled = false;
    button('render').disabled = false;
  }
  function filePlan() {
    const c = settings(),
      hz = fps(c.rate),
      window = val('portion') === 'window';
    const lead = Math.round(read('preroll') * hz);
    const start = window ? Math.floor(view.left * hz) : 0;
    const end = window ? view.left + view.size : val('portion') === 'test' ? Math.min(10, length) : length;
    const count = Math.ceil(end * hz - 1e-7) - start + lead;
    const first = c.origin + start - lead;
    return { rate: c.rate, count, start: (first + framesPerDay(c.rate)) % framesPerDay(c.rate) };
  }
  function fileInfo() {
    const unsupported = !wireRates.some(r => r === settings().rate);
    el('wire-panel').hidden = unsupported;
    text(el('wire-note'), unsupported
      ? 'MTC and ArtTimeCode need 24, 25, 29.97 DF or 30 fps. No automatic conversion.'
      : 'MTC and ArtTimeCode · Clock playback can trigger connected devices.');
    try {
      const { rate, count, start } = filePlan();
      const hz = +val('hz');
      const over = count > maxFrames(rate, hz);
      text(
        el('export-info'),
        over
          ? 'Over the WAV size limit. Choose In view.'
          : formatCode(start, rate) +
              ' · ' +
              count.toLocaleString() +
              ' frames · ' +
              ((count / fps(rate)) * hz * 2 / 1e6).toFixed(1) +
              ' MB',
      );
      button('render').disabled = over || !!worker;
    } catch (e) {
      button('render').disabled = true;
      text(el('export-info'), 'Choose a valid pre-roll.');
    }
  }
  function wave(file?: File) {
    if (worker) throw Error('Wait for the previous WAV job.');
    const plan = file ? { file, channel: +val('channel'), rate: settings().rate } :
      { ...filePlan(), sampleRate: +val('hz'), groups: val('groups') };
    if (file) resetReport();
    const task = (worker = new Worker(new URL('./syncWave.worker.ts', import.meta.url), { type: 'module' }));
    const cleanup = () => {
      task.terminate();
      worker = undefined;
      button('inspect').disabled = false;
      fileInfo();
    };
    task.onerror = () => {
      cleanup();
      say('Could not process this WAV.', true);
    };
    task.onmessage = ({ data }) => {
      if (task !== worker || !active()) return;
      cleanup();
      if (data.error) {
        say(data.error, true);
        return;
      }
      if (file) {
        const r = data.result as LtcReport;
        const rate = plan.rate,
          day = framesPerDay(rate);
        const offset = Math.round((r.first.start * fps(rate)) / r.sampleRate);
        const start = (((r.first.frame - offset) % day) + day) % day;
        const valid = !r.breaks && r.count >= 3 && !r.first.reverse && !r.last.reverse;
        inspectOrigin = valid ? start : undefined;
        button('use').hidden = !valid;
        el('report').hidden = false;
        text(
          el('report'),
          file.name +
            ' · ' +
            r.sampleRate +
            ' Hz\n' +
            r.first.code +
            ' → ' +
            r.last.code +
            '\n' +
            r.count.toLocaleString() +
            ' frames · ' +
            r.breaks +
            ' breaks\nUser bits · ' + (r.first.groups ?? '00000000') +
            ' · ' + r.groupChanges + ' changes\n' +
            (valid
              ? 'Estimated at file start · ' + formatCode(start, rate)
              : 'Check direction, frame count and continuity.'),
        );
        say(
          valid
            ? 'File checked. Review the start before applying.'
            : 'Review this timecode source before use.',
          !valid,
        );
      } else {
        download(draft.name + ' LTC ' + rateName(plan.rate) + '.wav', data.result, 'audio/wav');
        say('Saved a separate audio timecode signal. Keep it out of the music mix.');
      }
    };
    task.postMessage(plan);
    button('inspect').disabled = button('render').disabled = true;
    say(file ? 'Reading timecode from the WAV…' : 'Rendering a ' + (+val('hz') / 1000) + ' kHz timecode WAV…');
  }
  async function ask() {
    if (job) {
      invalidate();
      say('Draft canceled.');
      return;
    }
    const brief = val('brief');
    if (!brief) throw Error('Describe a cue move first.');
    const task = (job = new AbortController());
    // A rejected or cancelled request must never re-enable a previous plan.
    suggestion = undefined;
    put('lines', '');
    button('ask').textContent = 'Cancel';
    button('run').disabled = true;
    try {
      let lines: string;
      if (local) {
        say('Drafting with AI…');
        const response = await localRequest(
          'direct',
          { task: 'plan', brief, context: syncBrief(draft, pick.ids, options()) },
          task.signal,
        );
        if (task.signal.aborted || !active()) return;
        if (
          !Array.isArray(response.commands) ||
          response.commands.some((line: unknown) => typeof line !== 'string' || /[\r\n]/.test(line))
        )
          throw Error('Invalid sync response.');
        lines = response.commands.join('\n');
      } else lines = draftSync(brief);
      const result = editSync(draft, pick.ids, lines, options());
      if (local) guardProgram(draft, result);
      put('lines', lines);
      suggestion = local ? val('lines') : undefined;
      button('run').disabled = false;
      say(
        result === draft
          ? 'Already aligned. Review the commands.'
          : 'Review the commands and links, then choose Preview edits.',
      );
    } catch (e) {
      if (!task.signal.aborted) fail(e);
    } finally {
      if (job === task) invalidate();
    }
  }
  function run() {
    const text = val('lines');
    const s = editSync(draft, pick.ids, text, options());
    if (s === draft) {
      say('Already aligned. No change to this selection.');
      return;
    }
    const ids = s.cues.flatMap((q, i) => (q.time === draft.cues[i].time ? [] : [i]));
    const index = ids.includes(pick.index) ? pick.index : (ids[0] ?? pick.ids[0]);
    // Recheck against the actual selection and ripple links at preview time.
    revise(s, { index, ids: [index], kind: 'cue' }, true, undefined, text === suggestion);
  }
  function close() {
    if (
      (!cm('save').disabled || worker || job) &&
      !confirm('Discard the timecode draft and stop pending work?')
    )
      return;
    root.close();
  }
  bind('cm-close', close);
  bind('cm-save', () => {
    serializeTourShow(validateShow(draft));
    apply(draft, at);
    root.close();
  });
  bind('cm-download', () => download(draft.name + '.show.json', serializeTourShow(validateShow(draft))));
  bind('cm-undo', () => restore(false));
  bind('cm-redo', () => restore(true));
  bind('cm-before', () => compare(true));
  bind('cm-after', () => compare(false));
  bind('cm-prev', () => select('cue', Math.max(0, cue() - 1)));
  bind('cm-next', () => select('cue', Math.min(draft.cues.length - 1, cue() + 1)));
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
  for (const k of ['edit', 'ai', 'file'] as const) bind(k, () => tabs(k));
  change('mobile-loop', () => {
    put('loop', val('mobile-loop'));
    input('loop').dispatchEvent(new Event('change'));
  });
  change('loop', () => {
    put('mobile-loop', val('loop'));
    pause();
    seek(val('loop') === 'window' ? view.left : val('loop') === 'hit' ? repeat().a : at);
  });
  bind('head-code', () => {
    tabs('edit');
    put('locate', atCode(settings(), at));
    input('locate').select();
  });
  bind('go', () => {
    const dest = codeAtSeconds(settings(), val('locate'), at);
    if (dest > length + 1e-6) throw Error('This timecode is outside the show.');
    put('loop', 'song');
    put('mobile-loop', 'song');
    seek(dest);
    say('Located ' + atCode(settings(), at) + '.');
  });
  bind('back', () => nudge(-1));
  bind('forward', () => nudge(1));
  bind('cursor', () => move(at));
  change('grid', () => refresh());
  bind('align', () => {
    const mode = val('grid');
    if (pick.kind === 'cue' && mode !== 'quarter')
      revise(editSync(draft, pick.ids, 'snap selected ' + (mode === 'frame' ? 'frame' : 'beat'), options()));
    else
      move(
        snapBeat(
          when(),
          mode === 'frame' ? { offset: 0, step: 1 / fps(settings().rate) } : track.grid,
          mode === 'quarter' ? 0.25 : 1,
        ),
      );
  });
  function nearest() {
    return nearestMark(draft, when());
  }
  function alignMusic(to: 'marker' | 'attack') {
    if (pick.kind === 'cue') revise(editSync(draft, pick.ids, 'snap selected ' + to, options()));
    else move(to === 'marker' ? nearest().at : nearestTransient(track.buffer!, length, when()));
  }
  bind('near', () => alignMusic('marker'));
  bind('sections', () => {
    const s = markSections(draft),
      n = getClock(s).markers.length - settings().markers.length;
    if (!n) {
      say('No unmarked section changes found. Use section names in cue notes or add a marker with M.', true);
      return;
    }
    revise(
      s,
      pick,
      false,
      'Added ' +
        n +
        ' section marker' +
        (n === 1 ? '' : 's') +
        '. Reference times stay fixed when cues move.',
    );
  });
  bind('hit', () => alignMusic('attack'));
  bind('zoom', () => zoom(2));
  bind('minus', () => zoom(0.5));
  bind('fit', () => zoomTo(length, 0));
  bind('focus', () => zoomTo(Math.min(8, length), when() - 3));
  change('second', () => move(read('second')));
  change('position', () => move(codeAtSeconds(settings(), val('position'), when())));
  for (const k of ['rail', 'kind']) change(k, () => switchTrack(val(k) as Kind));
  change('event', () => select(pick.kind, +val('event')));
  for (const k of tracks) bind('row-' + k, () => switchTrack(k));
  for (const k of ['scope', 'first', 'last']) change(k, scope);
  for (const k of ['fx', 'take', 'ripple']) change(k, invalidate);
  change('replay', () => {
    say(
      check('replay')
        ? 'Preview includes the recorded playback actions.'
        : 'Rehearsing the main cue timeline.',
    );
  });
  bind('add', () => {
    const i = settings().markers.length;
    const marker = withMarker(draft, i, 'Mark ' + (i + 1), at, markColors[i % markColors.length]);
    tabs('edit');
    revise(marker, { kind: 'mark', index: i, ids: [cue()] });
    input('title').select();
  });
  for (const k of ['title', 'color'])
    change(k, () => {
      if (pick.kind === 'mark') revise(withMarker(draft, pick.index, val('title'), when(), val('color')));
    });
  bind('remove', () => {
    if (pick.kind !== 'mark') return;
    const markers = settings().markers.filter((_, i) => i !== pick.index);
    revise(withClock(draft, { ...settings(), markers }), { kind: 'cue', index: cue(), ids: [cue()] }, false);
  });
  for (const [k, cmd] of Object.entries({
    early: 'shift drop -2 frames',
    delay: 'shift build 0.5 beats',
    lock: 'snap peaks beat',
  }))
    bind(k, () => {
      invalidate();
      suggestion = undefined;
      put('lines', cmd);
      put('brief', '');
      button('run').disabled = false;
    });
  bind('ask', () => {
    void ask().catch(fail);
  });
  bind('run', run);
  input('brief').oninput = () => {
    invalidate();
    button('run').disabled = !!val('brief') || !val('lines');
  };
  input('lines').oninput = () => {
    invalidate();
    button('run').disabled = !val('lines');
  };
  const setOrigin = (origin: number) => revise(withClock(draft, { ...settings(), origin }), pick, false);
  change('origin', () => setOrigin(parseCode(val('origin'), settings().rate)));
  bind('zero', () => setOrigin(0));
  bind('hour', () =>
    setOrigin(parseCode(settings().rate === '29.97df' ? '01:00:00;00' : '01:00:00:00', settings().rate)),
  );
  change('rate', () => {
    resetReport();
    revise(
      withClock(draft, convertRate(settings(), val('rate') as Rate)),
      pick,
      false,
      'Timecode labels updated. All event times stay at their original seconds.',
    );
  });
  bind('export', () => download(draft.name + '.timecode.json', saveClock(settings())));
  bind('csv', () => download(draft.name + ' events.csv', syncCsv(draft), 'text/csv;charset=utf-8'));
  bind('import', () => input('json').click());
  bind('inspect', () => input('wav').click());
  change('json', () => {
    const f = input('json').files?.[0];
    if (!f) return;
    input('json').value = '';
    if (f.size > 512 * 1024) throw Error('Choose a Studio timecode map under 512 KiB.');
    const ticket = ++request;
    void f
      .text()
      .then((raw) => {
        if (!active() || request !== ticket) return;
        const c = readClock(raw, length);
        resetReport();
        revise(
          withClock(draft, c),
          { kind: 'cue', index: cue(), ids: [cue()] },
          false,
          'Loaded the clock and markers into the draft.',
        );
      })
      .catch(fail);
  });
  change('channel', () => {
    resetReport();
    fileInfo();
  });
  change('portion', fileInfo);
  change('hz', fileInfo);
  bind('mtc', () => {
    const {rate,start,count} = filePlan();
    if (check('mtc-groups') && !val('groups')) throw Error('Use eight hexadecimal digits for user bits.');
    const data = mtcTrack(rate, start, count, read('mtc-id'), check('mtc-groups') ? val('groups') : '');
    download(draft.name + ' MTC ' + rateName(rate) + '.mid', data, 'audio/midi');
    say('MTC · ' + formatCode(start,rate) + ' · ' + (count + count % 2) + ' frames in complete cycles.');
  });
  bind('art', () => {
    const {rate,origin} = settings();
    const config = playerClock(rate,origin,val('receiver'),val('source'),read('stream'));
    download(draft.name + '.artclock.json', JSON.stringify(config,null,2));
    say('ArtTimeCode · ' + config.start + ' · saved player settings. No packets sent.');
  });
  input('preroll').oninput = fileInfo;
  change('wav', () => {
    const file = input('wav').files?.[0];
    input('wav').value = '';
    if (file) wave(file);
  });
  bind('render', () => wave());
  bind('use', () => {
    if (inspectOrigin !== undefined) setOrigin(inspectOrigin);
  });

  function timeAt(e: PointerEvent) {
    const rect = graph.canvas.getBoundingClientRect();
    return clamp(view.left + ((e.clientX - rect.x) / rect.width) * view.size, 0, length);
  }
  function finish(cancel = false) {
    if (!drag) return;
    const state = drag;
    drag = undefined;
    if (graph.canvas.hasPointerCapture(state.pid)) graph.canvas.releasePointerCapture(state.pid);
    if (cancel || state.bad) {
      draft = state.from.s;
      at = state.from.at;
    } else if (state.changed) {
      remember(state.from);
      say(describe(state.from.s, draft));
    }
    graph.canvas.classList.remove('tc-dragging');
    refresh();
  }
  graph.canvas.onpointerdown = (e) =>
    attempt(() => {
      if (!e.isPrimary || e.button || drag) return;
      // A pending change must commit against the previous selection. Blur may
      // refresh the graph, so hit testing must come after it.
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && root.contains(focused)) focused.blur();
      pause();
      const hit = graph.hit(e);
      e.preventDefault();
      if (!hit) {
        scrubbing = true;
        graph.canvas.setPointerCapture(e.pointerId);
        seek(timeAt(e), false);
        return;
      }
      if (hit.kind !== pick.kind || hit.index !== pick.index || e.shiftKey)
        select(hit.kind, hit.index, e.shiftKey, true);
      if (hit.kind === 'cue' && !hit.index) {
        seek(timeAt(e), false);
        return;
      }
      compare(false);
      drag = { pid: e.pointerId, pos: e.clientX, from: capture(), changed: false };
      graph.canvas.setPointerCapture(e.pointerId);
      graph.canvas.classList.add('tc-dragging');
      seek(hit.at, false);
    });
  graph.canvas.onpointermove = (e) => {
    if (scrubbing) {
      seek(timeAt(e), false);
      return;
    }
    if (!drag) {
      const hit = graph.hit(e);
      graph.canvas.title = hit
        ? hit.label + ' · ' + atCode(settings(), hit.at) + ' · ' + hit.hint
        : atCode(settings(), timeAt(e));
      graph.canvas.style.cursor = hit ? 'grab' : 'crosshair';
      return;
    }
    if (e.pointerId !== drag.pid) return;
    const dx = e.clientX - drag.pos;
    if (!drag.changed && Math.abs(dx) < 3) return;
    const target = eventAt(drag.from.s, pick) + (dx / graph.canvas.clientWidth) * view.size;
    const t = e.altKey ? target : snapped(target);
    try {
      draft = moveEvent(drag.from.s, pick, t, options());
      drag.changed = true;
      drag.bad = false;
      seek(t, false);
      point();
      draw();
      say(atCode(settings(), t) + ' · ' + stamp(t) + ' s · ' + describe(drag.from.s, draft));
    } catch (err) {
      drag.bad = true;
      fail(err);
    }
  };
  graph.canvas.onpointerup = () => {
    scrubbing = false;
    finish();
  };
  graph.canvas.onlostpointercapture = graph.canvas.onpointercancel = () => {
    scrubbing = false;
    finish(true);
  };
  graph.canvas.onwheel = (e) => {
    e.preventDefault();
    if (drag) return;
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      zoomTo(view.size, view.left + ((e.deltaX || e.deltaY) / graph.canvas.clientWidth) * view.size);
      return;
    }
    const rect = graph.canvas.getBoundingClientRect();
    zoom(e.deltaY < 0 ? 1.32 : 1 / 1.32, view.left + ((e.clientX - rect.x) / rect.width) * view.size);
  };
  function pan(e: PointerEvent) {
    const rect = graph.mini.getBoundingClientRect();
    zoomTo(view.size, (length * (e.clientX - rect.x)) / rect.width - view.size / 2);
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
  root.addEventListener(
    'click',
    (e) => {
      e.stopPropagation();
      const a = (e.target as Element).closest<HTMLElement>('[data-tc-item]');
      if (a) attempt(() => select(pick.kind, Number(a.dataset.tcItem), e.shiftKey));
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
      if (e.target === input('locate') && e.key === 'Enter') {
        e.preventDefault();
        button('go').click();
        return;
      }
      if ((e.target as Element).matches('input,select,textarea')) return;
      if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        restore(e.shiftKey || e.key.toLowerCase() === 'y');
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ') {
        e.preventDefault();
        if (!e.repeat) cm('play').click();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const sign = e.key === 'ArrowLeft' ? -1 : 1;
        if (e.shiftKey) attempt(() => nudge(sign));
        else seek(at + sign / fps(settings().rate));
      } else if (e.key === 'm' && !e.repeat) button('add').click();
      else if (e.key === '+' || e.key === '=') zoom(2);
      else if (e.key === '-') zoom(0.5);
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
    if (active()) draw();
  });
  root.addEventListener(
    'close',
    () => {
      controller.abort();
      resize.disconnect();
      monitor.close();
      invalidate();
      resetReport();
      document.body.classList.remove('cm-open', 'tc-open');
      root.removeAttribute('aria-label');
      root.className = '';
      root.replaceChildren();
    },
    { once: true },
  );
  root.showModal();
  put('first', Math.max(2, index + 1));
  put('last', Math.max(2, index + 1));
  input('first').max = input('last').max = String(source.cues.length);
  put('loop', 'hit');
  button('use').hidden = true;
  tabs('edit');
  compare(false);
  refresh(true);
  transport();
  resize.observe(graph.canvas);
  say('Drag an event to move it · Wheel to zoom · M marks a hit · Shift + arrows nudge');
  return (now: number) => {
    if (running) {
      const { a, b } = repeat(),
        span = Math.max(0.000001, b - a);
      at = a + ((monitor.seconds() ?? Math.max(0, (now - epoch) / 1000)) % span);
      if (at < view.left - 0.0001 || at > view.left + view.size + 0.0001) scrollTo(at);
    }
    const show = original ? source : draft,
      idx = cueAt(show.cues, at);
    if (!stampMs || now - stampMs >= 15) {
      stampMs = now;
      const inView = at >= view.left && at <= view.left + view.size;
      el('playhead').hidden = !inView;
      if (inView) el('playhead').style.left = (100 * (at - view.left)) / view.size + '%';
      text(el('head-code'), atCode(settings(), at));
      text(cm('time'), clock(at, true));
      text(cm('playing'), pad(idx + 1) + ' / ' + pad(show.cues.length));
      text(cm('name'), show.cues[idx].name);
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
      replayTake: check('replay'),
      demo: track.demo,
      music: probe?.((at * track.buffer!.duration) / length),
    };
  };
}
