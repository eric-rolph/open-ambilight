import { SYNTH_STUDY } from './nightfall';
import { isLauncher } from './audio';
import { localRequest } from './director';
import { clamp, cueAt, validateShow, type Show } from './model';
import { fileProbe } from './fileProbe';
import { canMonitor, TourMonitor } from './tourMonitor';
import { dialog as root, clock, download, icon, pad } from './ui';
import { serializeTourShow } from './tourShow';
import { sampleChoreography, validateChoreography, type Choreography } from './choreography';
import {
  axes,
  parameters,
  makeFigure,
  leadOf,
  rescaleFigure,
  cueBeats,
  boundedLength,
  type Figure,
  type Parameter,
} from './figures';
import {
  changeKey,
  directPhrase,
  atBeat,
  flat,
  insertKey,
  motionRevision,
  protectMotion,
  nextAt,
  parseMotion,
  phraseContext,
  selectedLayers,
  scaleValue,
  unit,
  updateFigures,
  type Selection,
  type Index,
  type Change,
} from './motionEdit';
import {
  motionView,
  displayBeats,
  phraseTag,
  layerOptions,
  cueRail,
  digits,
  parameterText,
} from './motionView';
import { drawCurve, sparkline, overview, waveform } from './motionGraph';
import './motionPanel.css';
import { looksPanel } from './showLooksPanel';
import { sameLook } from './showLooks';
import { fieldKept, fieldSource } from './programFields';

type Track = {
  buffer?: AudioBuffer;
  peaks?: Float32Array;
  bpm: number;
  offset: number;
  sensitivity: number;
  title: string;
};
const modes = ['shape', 'looks', 'key', 'trim', 'ai'] as const;
type Mode = (typeof modes)[number];
export function openChoreography(
  source: Show,
  index: number,
  layerIndex: number | undefined,
  apply: (s: Show, i: number, j: number) => void,
  track: Track,
  initialOptic?: 'iris' | 'frost',
) {
  if (!source.fixtures.length) throw Error('Add fixtures before scoring movement.');
  const events = new AbortController(),
    { signal } = events;
  const monitor = new TourMonitor(source.bpm, source.duration, track.buffer);
  const probe = track.buffer
    ? fileProbe(track.buffer, track.bpm, track.offset, track.sensitivity)
    : undefined;
  const music = probe ? (t: number) => probe((t * track.buffer!.duration) / source.duration) : undefined;
  const local = isLauncher();
  const q = <T extends Element = HTMLElement>(id: string) => root.querySelector<T>('#cm-' + id)!;
  const input = (id: string) => q<HTMLInputElement>(id);
  const btn = (id: string) => q<HTMLButtonElement>(id);
  const set = (id: string, text: string) => {
    const el = q(id);
    if (el.textContent !== text) el.textContent = text;
  };
  const val = (id: string) => input(id).value.trim();
  const put = (id: string, text: number | string) => {
    input(id).value = String(text);
  };
  const press = (id: string, v: boolean) => btn(id)?.setAttribute('aria-pressed', String(v));
  const alive = () => !signal.aborted && root.open && root.classList.contains('cm-dialog');
  const chart = () => q<SVGSVGElement>('chart');
  function say(text: string, warn = false) {
    set('status', text);
    q('status').classList.toggle('cm-warn', warn);
  }
  function fail(e: unknown) {
    if (alive()) say(e instanceof Error ? e.message : String(e), true);
  }
  function attempt(f: () => void) {
    try {
      f();
    } catch (e) {
      fail(e);
    }
  }
  function bind(id: string, fn: () => void) {
    if (btn(id)) btn(id).onclick = () => attempt(fn);
  }
  function number(k: string) {
    const el = input(k);
    if (!el.checkValidity() || !Number.isFinite(el.valueAsNumber))
      throw Error('Enter a valid ' + el.getAttribute('aria-label') + '.');
    return el.valueAsNumber;
  }
  let draft = source,
    i = index,
    j =
      layerIndex !== undefined && source.cues[index].layers[layerIndex]
        ? layerIndex
        : leadOf(source.cues[index]),
    key = 0;
  let axis: Parameter = initialOptic ?? 'level',
    copied: Choreography | undefined,
    job: AbortController | undefined;
  let original = false,
    running = true,
    audible = false,
    at = source.cues[i].time,
    start = performance.now();
  const c = () => draft.cues[i],
    layer = () => c().layers[j],
    where = () => ({ cue: i, layer: j });
  const length = () => cueBeats(draft, i);
  const curve = () => layer().choreography ?? flat(layer(), length());
  const back: Show[] = [],
    forward: Show[] = [];
  const seconds = 60 / source.bpm;
  let selectedRange: Index[] = [];
  let drag:
    | { base: Show; point: number; x: number; y: number; id: number; ref: Choreography; changed: boolean }
    | undefined;
  const axesOf = (s: Show) =>
    s.cues.reduce(
      (n, c, k) =>
        c !== source.cues[k]
          ? n + c.layers.filter((l, j) => {
              const before = source.cues[k].layers[j];
              return !sameLook(l, before) || JSON.stringify(l.program) !== JSON.stringify(before.program);
            }).length
          : n,
      0,
    );
  function cancel() {
    if (job) {
      job.abort();
      job = undefined;
      btn('ask').textContent = 'Draft with AI';
    }
  }
  function selection() {
    const group = val('group') as Selection['group'];
    return selectedLayers(draft, where(), {
      group,
      bank: val('bank') as Selection['bank'],
      first: +val('first'),
      last: +val('last'),
    });
  }
  function scope() {
    cancel();
    const missing = c().phraseFamily === undefined;
    q('group').querySelector<HTMLOptionElement>('option[value="phrase"]')!.disabled = missing;
    if (missing && val('group') === 'phrase') put('group', 'current');
    q('range').hidden = val('group') !== 'range';
    try {
      selectedRange = selection();
      const n = new Set(selectedRange.map((row) => row.cue)).size;
      const protectedCount = selectedRange.filter(({cue,layer}) =>
        fieldKept(draft.cues[cue].layers[layer], 'choreography')).length;
      set(
        'affected',
        selectedRange.length +
          (selectedRange.length === 1 ? ' layer' : ' layers') +
          ' in ' +
          n +
          (n === 1 ? ' cue' : ' cues') +
          (protectedCount ? ' · ' + protectedCount + ' protected from AI' : ''),
      );
    } catch (e) {
      selectedRange = [];
      set('affected', 'Check the cue range');
      fail(e);
    }
  }
  function limits() {
    const scene = val('scope'),
      t = c().time,
      last = nextAt(draft, i);
    const a = scene === 'context' ? Math.max(0, t - seconds * 4) : scene === 'song' ? 0 : t;
    const b =
      scene === 'context'
        ? Math.min(source.duration, last + seconds * 3)
        : scene === 'song'
          ? source.duration
          : last;
    return { a, b, span: b - a };
  }
  function buttons() {
    btn('play').innerHTML = icon(running ? 'Pause' : 'Play');
    press('play', running);
    if (btn('listen')) {
      btn('listen').innerHTML = icon(monitor.loading ? 'CircleStop' : audible ? 'Volume2' : 'VolumeX');
      press('listen', audible);
    }
  }
  function sync() {
    const { a, b, span } = limits();
    at = clamp(at, a, Math.max(a, b - 1e-6));
    start = performance.now() - (at - a) * 1000;
    const mute = () => {
      monitor.cancel();
      audible = false;
      buttons();
      say('Audio monitor unavailable. Visual preview is still active.', true);
    };
    if (!audible || !running) monitor.cancel();
    else
      try {
        if (monitor.active) monitor.loop(a, span, at - a);
        else if (!monitor.loading)
          monitor.prepare(() => {
            if (alive() && running && audible) {
              const now = limits();
              monitor.loop(now.a, now.span, clamp(at - now.a, 0, now.span));
              buttons();
            }
          }, mute);
      } catch {
        mute();
      }
    buttons();
  }
  function seek(beat: number) {
    running = false;
    put('scope', 'cue');
    at = c().time + clamp(beat, 0, Math.max(0, length() - 1e-6)) * seconds;
    sync();
  }
  function view(before: boolean) {
    original = before;
    press('before', before);
    press('after', !before);
    q('curve-name').classList.toggle('cm-original', before);
  }
  function graph() {
    drawCurve(chart(), layer(), curve(), axis, key);
    root
      .querySelectorAll<HTMLElement>('[data-lane]')
      .forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.lane === axis)));
    q('graph').style.setProperty('--lane', parameters[axis][3]);
  }
  function inspector() {
    const fig = curve(),
      keys = fig.keys;
    key = Math.min(key, keys.length - 1);
    const pt = keys[key];
    put('beats', digits(fig.beats));
    put('repeat', fig.loop ? 'loop' : 'once');
    set('position', 'Key ' + (key + 1) + ' / ' + keys.length);
    put('at', digits(pt.at));
    put('ease', pt.ease);
    input('at').disabled = btn('remove').disabled = key === 0 || key === keys.length - 1;
    input('ease').disabled = btn('nextkey').disabled = key === keys.length - 1;
    btn('prevkey').disabled = key === 0;
    const values = atBeat(layer(), fig, pt.at);
    for (const p of axes) {
      put(p, +(values[p] * unit(p)).toFixed(3));
      input(p)
        .closest('div')!
        .classList.toggle('cm-keyed', pt[p] !== undefined);
    }
    btn('copy').disabled = btn('export').disabled = btn('reverse').disabled = !layer().choreography;
    btn('paste').disabled = !copied;
    btn('add').disabled = btn('insert').disabled = keys.length >= 32;
    set(
      'curve-name',
      parameters[axis][0] + ' · ' + displayBeats(fig.beats) + ' beats' + (fig.loop ? ' ↻' : ''),
    );
    const first = atBeat(layer(), fig, 0),
      last = atBeat(layer(), fig, fig.beats);
    const seam = fig.loop && axes.some((p) => Math.abs(first[p] - last[p]) > 1e-5);
    btn('join').hidden = !seam;
    set(
      'loop-note',
      seam
        ? 'The endpoints differ. The loop jumps to its first key.'
        : fig.beats > length() + 0.002
          ? 'The next cue begins before this phrase ends.'
          : !layer().choreography
            ? 'No keys yet. Edit a value to start a phrase.'
            : 'Motion is relative to cue GO. Speed sets whole turns per phrase.',
    );
    graph();
  }
  function choose(k: Mode) {
    for (const name of modes) {
      press(name, k === name);
      q(name + '-panel').hidden = k !== name;
    }
    q('selection').hidden = k === 'key';
    refreshLooks();
    root.querySelector('.cm-scroll')!.scrollTop = 0;
    inspector();
  }
  function rail() {
    q('rail').innerHTML = cueRail(draft, i);
    input('layers').innerHTML = layerOptions(c().layers, j);
    q('track')
      .querySelectorAll<HTMLElement>('[data-cm-cue]')
      .forEach((el) => el.setAttribute('aria-pressed', String(Number(el.dataset.cmCue) === i)));
    btn('prev').disabled = i === 0;
    btn('next').disabled = i === source.cues.length - 1;
  }
  function changed() {
    const count = axesOf(draft);
    set('tally', count ? count + (count === 1 ? ' layer changed' : ' layers changed') : '');
    btn('save').disabled = count === 0;
    btn('undo').disabled = !back.length;
    btn('redo').disabled = !forward.length;
  }
  function refresh(scroll = false) {
    rail();
    refreshLooks();
    set('trim-info', '');
    changed();
    scope();
    inspector();
    const l = layer();
    const owner = fieldSource(l, 'choreography');
    const protectedMotion = fieldKept(l, 'choreography');
    const names = { operator: 'Operator', assistant: 'AI assistant', director: 'Show Director', template: 'Template' };
    set('credit', owner ? 'Motion · ' + names[owner] : l.choreography ? 'Motion · Unattributed' : 'No motion keys');
    press('protect', protectedMotion);
    const button = btn('protect');
    button.innerHTML = icon(protectedMotion ? 'LockKeyhole' : 'LockKeyholeOpen', 14) +
      (protectedMotion ? 'Protected' : 'Protect motion');
    button.title = protectedMotion ? 'Allow AI to change motion on this layer' : 'Protect this layer’s motion from AI changes';
    button.setAttribute('aria-label', 'Protect this layer’s motion from AI changes');
    set(
      'description',
      (phraseTag(c()) ? phraseTag(c()) + ' · ' : '') +
        digits(+length().toFixed(2)) +
        ' beats in cue · ' +
        (l.choreography ? l.choreography.keys.length + ' keys' : 'Unkeyed') +
        (l.enabled ? '' : ' · Off'),
    );
    if (scroll) q('rail').querySelector('button[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }
  function remember(was: Show) {
    if (was === draft) return;
    back.push(was);
    if (back.length > 60) back.shift();
    forward.length = 0;
  }
  function revise(next: Show, msg: string, suggested = false) {
    const old = draft;
    draft = motionRevision(old, next, suggested);
    remember(old);
    view(false);
    refresh();
    say(next === old ? 'No changes to this selection.' : msg);
  }
  function transform(fn: Change, msg: string) {
    revise(updateFigures(draft, selection(), fn), msg);
  }
  function edit(data: Choreography, msg = 'Keyframes updated') {
    revise(
      updateFigures(draft, [where()], () => data),
      msg,
    );
  }
  function step(redo: boolean) {
    const from = redo ? forward : back,
      to = redo ? back : forward,
      next = from.pop();
    if (!next) return;
    to.push(draft);
    draft = next;
    view(false);
    refresh();
    say(redo ? 'Restored draft edit.' : 'Edit undone.');
  }
  function go(idx: number, follow = false) {
    if (!draft.cues[idx]) return;
    i = idx;
    j = leadOf(c());
    key = 0;
    if (!follow) {
      at = val('scope') === 'context' ? limits().a : c().time;
      sync();
    }
    if (val('group') === 'range' && !follow && (i < +val('first') - 1 || i >= +val('last'))) {
      put('first', i + 1);
      put('last', i + 1);
    }
    refresh(true);
  }
  const snap = (beat: number) => {
    const n = +val('snap');
    return n ? Math.round(beat / n) * n : beat;
  };
  function selectKey(k: number) {
    key = k;
    choose('key');
    seek(curve().keys[k].at);
  }
  function add(beat: number, axisValue?: number) {
    const fig = curve();
    const actual = clamp(snap(beat), 0, fig.beats);
    const { data, index } = insertKey(layer(), fig, actual);
    key = index;
    edit(axisValue === undefined ? data : changeKey(data, index, { [axis]: axisValue }), 'Key inserted');
    selectKey(index);
  }
  function insertAt() {
    const fig = curve(),
      age = Math.max(0, (at - c().time) / seconds);
    let beat = fig.loop ? age % fig.beats : Math.min(fig.beats, age);
    if (fig.keys.some((k) => Math.abs(snap(beat) - k.at) < 1e-6)) {
      const current = fig.keys[Math.min(key, fig.keys.length - 2)];
      const end = fig.keys[Math.min(key + 1, fig.keys.length - 1)];
      beat = (current.at + end.at) / 2;
      if (snap(beat) <= current.at || snap(beat) >= end.at) put('snap', '0');
    }
    add(beat);
  }
  function handleKey(id: string) {
    const fig = curve();
    if (id === 'beats') edit(rescaleFigure(fig, number('beats')), 'Phrase retimed');
    else if (id === 'repeat') edit({ ...fig, loop: val('repeat') === 'loop' }, 'Playback mode updated');
    else if (id === 'ease') edit(changeKey(fig, key, { ease: val(id) as 'smooth' | 'linear' | 'hold' }));
    else if (id === 'at') {
      edit(changeKey(fig, key, { at: number(id) }));
      seek(curve().keys[key].at);
    } else {
      const p = id as Parameter;
      const next = changeKey(fig, key, { [p]: scaleValue(p, number(id)) });
      axis = p;
      edit(next);
      seek(next.keys[key].at);
    }
  }
  function redraw() {
    waveform(q<HTMLCanvasElement>('envelope'), source, track.peaks);
    graph();
  }
  let suggestion: string | undefined;
  function preview(text: string, suggested = false) {
    const report = { clipped: 0, skipped: 0 };
    const commands = parseMotion(text, draft, report);
    const rows = selection(),
      next = updateFigures(draft, rows, commands);
    if (report.skipped === rows.length)
      throw Error('This selection has no keys. Choose a shape in Compose first.');
    const trim = /^\s*(?:scale|offset)\s/.test(text);
    const note = trim
      ? 'Trimmed ' +
        (rows.length - report.skipped) +
        '   /   Limited ' +
        report.clipped +
        '   /   Skipped ' +
        report.skipped
      : 'Previewing the proposal. Adjust individual keys or undo to compare.';
    const same = next === draft;
    revise(next, suggested ? 'AI draft · ' + note : note, suggested);
    set('trim-info', trim ? (same ? 'No changes.' : note) : '');
  }
  async function ask() {
    if (job) {
      cancel();
      say('Request canceled.');
      return;
    }
    const brief = val('brief');
    if (!brief) throw Error('Enter a direction for the selection.');
    if (running && val('scope') === 'song') {
      running = false;
      sync();
    }
    const context = phraseContext(draft, where(), selection());
    const controller = (job = new AbortController());
    btn('ask').textContent = 'Cancel';
    say('Drafting a phrase…');
    try {
      const response = await localRequest('direct', { task: 'plan', brief, context }, controller.signal);
      if (controller.signal.aborted || !alive()) return;
      if (
        !Array.isArray(response.commands) ||
        response.commands.some((line: unknown) => typeof line !== 'string' || /[\r\n]/.test(line))
      )
        throw Error('Invalid motion response.');
      const text = response.commands.join('\n');
      parseMotion(text, draft);
      suggestion = text.trim();
      put('lines', text);
      say('Review the editable commands, then preview on your selection.');
    } catch (e) {
      if (!controller.signal.aborted) fail(e);
    } finally {
      if (job === controller) cancel();
    }
  }

  function loadShape(file: File) {
    if (file.size > 65536) throw Error('Choose a motion shape under 64 KiB.');
    void file
      .text()
      .then((raw) => {
        if (!alive()) return;
        const { format, shape } = JSON.parse(raw);
        if (format !== 'open-ambilight/motion/1') throw Error('Open a saved motion shape.');
        validateChoreography(shape);
        copied = shape;
        btn('paste').disabled = false;
        say('Shape loaded · Paste onto the chosen layers.');
      })
      .catch(fail);
  }
  root.className = 'cm-dialog';
  root.setAttribute('aria-label', 'Choreography');
  document.body.classList.add('cm-open');
  root.innerHTML = motionView(
    source,
    local,
    canMonitor(source.duration, track.buffer),
    music ? track.title : SYNTH_STUDY,
  );
  q('track').innerHTML = overview(source, track.peaks);
  const refreshLooks = looksPanel({
    root,
    show: () => draft,
    index: where,
    selection,
    apply: (show, message) => {
      axis = 'level';
      key = 0;
      revise(show, message);
      at = c().time;
      sync();
    },
    leads: () => {
      j = leadOf(c());
      key = 0;
      put('group', 'song');
      put('bank', 'lead');
      refresh();
      say('Lead layers selected across the song. Choose Try in draft to preview.');
    },
    attempt,
  });
  put('first', i + 1);
  put('last', i + 1);
  for (const el of root.querySelectorAll<HTMLButtonElement>('[data-shape]')) {
    const shape = el.dataset.shape as Figure;
    el.querySelector('span')!.innerHTML = sparkline(makeFigure(layer(), shape, 8), layer());
    el.onclick = () =>
      attempt(() => {
        const beats = val('length');
        transform(
          (l, _c, n) =>
            makeFigure(
              l,
              shape,
              beats === 'fit'
                ? cueBeats(draft, n)
                : beats === 'auto'
                  ? Math.min(cueBeats(draft, n), ['climb', 'fall', 'release'].includes(shape) ? 1024 : 8)
                  : +beats,
              +val('depth') / 100,
            ),
          'Previewing the new shape. Select Keys to refine it.',
        );
      });
  }
  function close() {
    if ((!btn('save').disabled || job) && !confirm('Discard the choreography draft?')) return;
    root.close();
  }
  bind('close', close);
  bind('save', () => {
    serializeTourShow(validateShow(draft));
    apply(draft, i, j);
    root.close();
  });
  bind('download', () => download(draft.name + '.show.json', serializeTourShow(validateShow(draft))));
  bind('protect', () => {
    const protect = !fieldKept(layer(), 'choreography');
    revise(protectMotion(draft, where(), protect), protect
      ? 'AI will preserve this layer’s motion. Manual edits are still available.'
      : 'AI can propose new motion for this layer. The next manual edit protects it again.');
  });
  bind('undo', () => step(false));
  bind('redo', () => step(true));
  bind('prev', () => go(i - 1));
  bind('next', () => go(i + 1));
  bind('play', () => {
    running = !running;
    sync();
  });
  bind('listen', () => {
    audible = !audible;
    if (audible) running = true;
    sync();
  });
  bind('before', () => view(true));
  bind('after', () => view(false));
  bind('compose', () => {
    const auto = directPhrase(draft, +val('depth') / 100),
      beats = val('length');
    transform((l, c, n, k) => {
      const data = auto(l, c, n, k)!;
      return beats === 'auto'
        ? data
        : rescaleFigure(data, beats === 'fit' ? boundedLength(cueBeats(draft, n)) : +beats);
    }, 'Scored the selection from the cue sections. Inspect each curve or switch to Original.');
  });
  bind('copy', () => {
    copied = structuredClone(layer().choreography!);
    btn('paste').disabled = false;
    say('Shape copied · select destination layers and paste.');
  });
  bind('paste', () => {
    if (copied) transform(() => copied, 'Pasted the shape on this selection.');
  });
  bind('export', () =>
    download(
      'Motion · ' + layer().name + '.motion.json',
      JSON.stringify({ format: 'open-ambilight/motion/1', shape: layer().choreography }, null, 2),
    ),
  );
  bind('import', () => input('file').click());
  bind('clear', () =>
    transform(() => undefined, 'Cleared the selection’s motion keys. Layer settings remain.'),
  );
  bind('join', () => {
    const fig = curve();
    edit(
      { ...fig, keys: [...fig.keys.slice(0, -1), { ...fig.keys[0], at: fig.beats }] },
      'Matched all ending values to the first key.',
    );
  });
  bind('reverse', () => {
    const fig = curve();
    edit(
      {
        ...fig,
        keys: fig.keys
          .map((k, n, a) => ({ ...k, at: fig.beats - k.at, ease: a[n - 1]?.ease ?? k.ease }))
          .reverse(),
      },
      'Reversed the current layer’s phrase.',
    );
  });
  bind('nextkey', () => selectKey(key + 1));
  bind('prevkey', () => selectKey(key - 1));
  bind('add', insertAt);
  bind('insert', insertAt);
  bind('remove', () => {
    const fig = curve();
    if (key <= 0 || key >= fig.keys.length - 1) return;
    edit({ ...fig, keys: fig.keys.filter((_, n) => n !== key) }, 'Removed one key.');
    selectKey(key);
  });
  bind('reset', () => {
    const fig = curve();
    if (!layer().choreography) return;
    edit(
      {
        ...fig,
        keys: fig.keys.map((k) => {
          const v = { ...k };
          delete v[axis];
          return v;
        }),
      },
      'Restored the layer’s default ' + parameters[axis][0].toLowerCase() + '.',
    );
  });
  for (const k of modes) bind(k, () => choose(k));
  bind('ask', () => {
    void ask().catch(fail);
  });
  bind('run', () => preview(val('lines'), val('lines') === suggestion));
  function resetTrims() {
    for (const p of axes) {
      const v = unit(p) === 100 ? 100 : 0;
      put('trim-' + p, v);
      put('slider-' + p, v);
    }
  }
  for (const p of axes) {
    input('slider-' + p).oninput = () => put('trim-' + p, val('slider-' + p));
    input('trim-' + p).oninput = () => put('slider-' + p, val('trim-' + p));
  }
  bind('trim-reset', () => {
    resetTrims();
    set('trim-info', 'Use Undo to restore the previous draft.');
  });
  bind('trim-preview', () => {
    const text = axes
      .flatMap((p) => {
        const scale = unit(p) === 100,
          v = number('trim-' + p);
        return v === (scale ? 100 : 0) ? [] : [(scale ? 'scale ' : 'offset ') + p + ' ' + v];
      })
      .join('\n');
    if (!text) throw Error('Adjust at least one trim control.');
    preview(text);
    resetTrims();
  });
  const examples = [
    'shape climb 16 once 95\ncurve level 25 45 70 90 100\ncurve zoom 26 18 11 6 3',
    'shape release 8 once 95\ncurve phase 0 85 65 70 90',
    'shape spectrum 8 loop 90\ncurve level 100 70 95 60 100\ncurve spread 30 85 55 90 30',
    'curve iris 12 16 28 57 100\ncurve frost 74 50 25 5 0',
    'curve frost 0 18 75 18 0',
  ];
  examples.forEach((text, n) =>
    bind('sample' + (n + 1), () => {
      cancel();
      suggestion = undefined;
      put('lines', text);
    }),
  );
  input('file').onchange = () =>
    attempt(() => {
      const f = input('file').files?.[0];
      input('file').value = '';
      if (f) loadShape(f);
    });
  input('layers').onchange = () => {
    j = +val('layers');
    key = 0;
    refresh();
  };
  input('scope').onchange = () => {
    at = val('scope') === 'context' ? limits().a : c().time;
    sync();
  };
  input('scrub').oninput = () => {
    const { a, span } = limits();
    running = false;
    at = a + span * +val('scrub');
    if (val('scope') === 'song') go(cueAt(draft.cues, at), true);
    sync();
  };
  input('depth').oninput = () => set('depthval', val('depth') + '%');
  for (const id of ['first', 'last', 'group', 'bank']) input(id).onchange = scope;
  for (const id of ['beats', 'repeat', 'ease', 'at', ...axes])
    input(id).onchange = () => {
      try {
        handleKey(id);
      } catch (e) {
        fail(e);
        inspector();
      }
    };

  root.addEventListener(
    'input',
    (e) => {
      if (job && (e.target === input('brief') || e.target === input('lines'))) {
        cancel();
        say('AI request canceled after a change.');
      }
    },
    { signal },
  );
  root.addEventListener(
    'click',
    (e) => {
      e.stopPropagation();
      const target = e.target as Element;
      const cue = target.closest<HTMLElement>('[data-cm-cue]')?.dataset.cmCue;
      if (cue !== undefined) return go(+cue);
      const lane = target.closest<HTMLElement>('[data-lane]')?.dataset.lane;
      if (lane) {
        axis = lane as Parameter;
        inspector();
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
      if ((e.target as Element).matches('input,textarea,select')) return;
      if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        step(e.shiftKey || e.key.toLowerCase() === 'y');
      } else if (e.key === ' ' && !e.repeat) {
        e.preventDefault();
        btn('play').click();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        if (e.shiftKey) go(i + delta);
        else selectKey(clamp(key + delta, 0, curve().keys.length - 1));
      }
    },
    { signal },
  );

  function eventPosition(e: MouseEvent, fig: Choreography) {
    const r = chart().getBoundingClientRect(),
      [, min, max] = parameters[axis];
    const x = clamp((e.clientX - r.left - 10) / (r.width - 20)),
      y = clamp((r.bottom - e.clientY - 12) / (r.height - 40));
    return {
      beat: x * fig.beats,
      value: Math.round((min + (max - min) * y) * unit(axis) * 10) / unit(axis) / 10,
    };
  }
  const svg = chart();
  svg.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 || drag) return;
      const node = (e.target as Element).closest<SVGGElement>('[data-knot]');
      const fig = curve();
      if (!node) {
        seek(eventPosition(e, fig).beat);
        return;
      }
      e.preventDefault();
      const point = Number(node.dataset.knot);
      drag = { base: draft, point, ref: fig, id: e.pointerId, x: e.clientX, y: e.clientY, changed: false };
      svg.setPointerCapture(e.pointerId);
      selectKey(point);
      cancel();
      view(false);
    },
    { signal },
  );
  svg.addEventListener(
    'pointermove',
    (e) => {
      if (
        !drag ||
        drag.id !== e.pointerId ||
        (!drag.changed && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 2)
      )
        return;
      const { ref, point, base } = drag,
        keys = ref.keys;
      const { beat, value } = eventPosition(e, ref);
      const x =
        point === 0 || point === keys.length - 1
          ? keys[point].at
          : clamp(snap(beat), keys[point - 1].at + 1e-6, keys[point + 1].at - 1e-6);
      const data = changeKey(ref, point, { at: x, [axis]: value });
      draft = updateFigures(base, [where()], () => data);
      drag.changed = true;
      seek(x);
      inspector();
    },
    { signal },
  );
  function finish(cancelled = false) {
    if (!drag) return;
    const { base, id, changed: modified } = drag;
    drag = undefined;
    if (svg.hasPointerCapture(id)) svg.releasePointerCapture(id);
    if (cancelled) draft = base;
    else if (modified) {
      draft = motionRevision(base, draft);
      remember(base);
    }
    refresh();
  }
  svg.addEventListener('pointerup', () => finish(), { signal });
  svg.addEventListener('pointercancel', () => finish(true), { signal });
  svg.addEventListener('lostpointercapture', () => finish(), { signal });
  svg.addEventListener(
    'dblclick',
    (e) => {
      if ((e.target as Element).closest('[data-knot]')) return;
      const { beat, value } = eventPosition(e, curve());
      attempt(() => add(beat, value));
    },
    { signal },
  );
  const resize = new ResizeObserver(() => {
    redraw();
    if (q('rail').clientWidth)
      q('rail').querySelector('button[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  });
  root.addEventListener(
    'close',
    () => {
      events.abort();
      resize.disconnect();
      cancel();
      monitor.close();
      document.body.classList.remove('cm-open');
      root.removeAttribute('aria-label');
      root.className = '';
      root.replaceChildren();
    },
    { once: true },
  );
  root.showModal();
  resize.observe(q('graph'));
  view(false);
  refresh(true);
  choose(initialOptic ? 'key' : 'shape');
  redraw();
  sync();
  say('Drag a point to edit · Double-click to add · Space to play · Shift + arrows change cues');
  let stamp = 0;
  return (now: number) => {
    const { a, span } = limits();
    if (running) {
      at = a + ((monitor.seconds() ?? Math.max(0, (now - start) / 1000)) % Math.max(0.000001, span));
      if (val('scope') === 'song') {
        const idx = cueAt(draft.cues, at);
        if (idx !== i) go(idx, true);
      }
    }
    const n = val('scope') === 'cue' ? i : cueAt(draft.cues, at);
    if (!running || now - stamp >= 32) {
      stamp = now;
      const fig = curve(),
        t = Math.max(0, (at - c().time) / seconds);
      const beat = fig.loop ? t % fig.beats : Math.min(t, fig.beats);
      const values = sampleChoreography(layer(), t);
      set('time', clock(at, true));
      set('beat', 'Beat ' + beat.toFixed(2));
      set('playing', pad(n + 1) + '  /  ' + pad(source.cues.length));
      set('name', source.cues[n].name);
      put('scrub', clamp((at - a) / span));
      q('songhead').style.left = (at / source.duration) * 100 + '%';
      q('playhead').style.left =
        'calc(' + (beat / fig.beats) * 100 + '% + ' + (10 - (20 * beat) / fig.beats) + 'px)';
      for (const k of axes) set('value-' + k, parameterText(k, values[k]));
    }
    return {
      show: original ? source : draft,
      index: n,
      at,
      fixture: -1,
      camera: val('camera'),
      running,
      demo: !music,
      music: music?.(at),
      balancedPreview: true,
      followMusic: val('scope') !== 'cue',
    };
  };
}
