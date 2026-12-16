import { isLauncher } from './audio';
import { focusPathsCsv } from './bundleMarkers';
import { fileProbe } from './fileProbe';
import { canMonitor, TourMonitor } from './tourMonitor';
import { clamp, validateShow, fixtureNumbers, type Show } from './model';
import { dialog as root, pad, icon, download, opts } from './ui';
import { type FocusPath, type FocusKey, sampleFocusPath, focusPathFrame } from './focusPath';
import { deckPeak, fitPace } from './pathPace';
import { askPath, directPath, makePath, type PathPreset } from './pathDirector';
import {
  type PathCapture,
  type PathAddress,
  choosePathLayer,
  editProgramPath,
  checkGeneratedPath,
  capturedPathLayer,
  insertPathKey,
  editPathKey,
  removePathKey,
  dragKeyTime,
  fitPath,
  pathTargets,
  endOf,
  rounded,
  readFocusFile,
  cueWindow,
} from './pathEdit';
import { type PathView, stageMap, drawPlan, drawStrip, updatePathPlot } from './pathGraphics';
import { pathView } from './pathView';
import type { Frame } from './engine';
import { isHousePath } from './aerial';
import { stageOverlay, stageDrag } from './pathStage';
import './pathPanel.css';

let showAim: ((frame: Frame, black: boolean, gpu: boolean) => void) | undefined;
export const readPathProbe = (frame: Frame, black: boolean, gpu: boolean) => showAim?.(frame, black, gpu);

type Track = { buffer?: AudioBuffer; bpm: number; offset: number; sensitivity: number; demo: boolean };
type Revision = { draft: Show; where: PathAddress; key: number };
export function openPaths(
  source: Show,
  cue: number,
  layer: number | undefined,
  apply: (s: Show, i: number, j: number) => void,
  track: Track,
  capture?: PathCapture,
  startWithArc = false,
) {
  const v = source.venue,
    bpm = source.bpm,
    ai = isLauncher(),
    beat = 60 / bpm;
  const audio = new TourMonitor(bpm, source.duration, track.buffer);
  const monitor = (track.demo || !!track.buffer) && canMonitor(source.duration, track.buffer);
  const probe = track.buffer
    ? fileProbe(track.buffer, track.bpm, track.offset, track.sensitivity)
    : undefined;
  const events = new AbortController(),
    { signal } = events;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#fp-' + id)!;
  const input = (id: string) => el<HTMLInputElement>(id);
  const button = (id: string) => el<HTMLButtonElement>(id);
  const svg = (id: string) => root.querySelector<SVGSVGElement>('#fp-' + id)!;
  const set = (id: string, value: string) => {
    if (el(id).textContent !== value) el(id).textContent = value;
  };
  const put = (id: string, v: string | number) => {
    input(id).value = String(v);
  };
  const say = (text: string, warning = false) => {
    set('status', text);
    el('status').classList.toggle('fp-warn', warning);
  };
  const press = (id: string, v: boolean) => button(id).setAttribute('aria-pressed', String(v));
  const fail = (e: unknown) => {
    if (!signal.aborted) say(e instanceof Error ? e.message : String(e), true);
  };
  const safe = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      fail(e);
    }
  };
  const bind = (id: string, fn: () => void) => {
    button(id).onclick = () => safe(fn);
  };
  let draft = source,
    where: PathAddress = { cue, layer: choosePathLayer(source, cue, layer) },
    key = 0;
  let isolation = false,
    included = new Set<string>();
  let running = true,
    original = false,
    view: PathView = 'plan',
    at = 0,
    started = 0,
    audible = false;
  let copied: FocusPath | undefined, job: AbortController | undefined;
  const past: Revision[] = [],
    future: Revision[] = [];
  const snapShot = (): Revision => ({ draft, where, key });
  const span = () => cueWindow(draft, where.cue);
  const cueNow = () => draft.cues[where.cue];
  const l = () => cueNow().layers[where.layer];
  const ctx = () => ({ venue: v, bpm, duration: Math.max(0.05, span()), selected: key });
  const current = () => l().focusPath;
  const trace = () => current() ?? makePath('arc', ctx());
  let targets = pathTargets(draft, where),
    drawn = trace();
  const scale = () => Math.max(span(), endOf(drawn));
  let drag:
    | {
        id: number;
        kind: string;
        base: Revision;
        path: FocusPath;
        span: number;
        changed: boolean;
        node: SVGSVGElement;
        startX: number;
        startY: number;
      }
    | undefined;
  if (capture) {
    past.push(snapShot());
    draft = capturedPathLayer(source, cue, capture);
    where = { cue, layer: draft.cues[cue].layers.length - 1 };
  } else if (startWithArc && !current()) {
    past.push(snapShot());
    draft = editProgramPath(draft, where, trace(), 'template');
  }
  function cancel() {
    if (job) {
      job.abort();
      job = undefined;
      set('send', ai ? 'Direct with AI' : 'Direct');
    }
  }
  function transport() {
    button('play').innerHTML = icon(running ? 'Pause' : 'Play');
    press('play', running);
    if (monitor) {
      button('listen').innerHTML = icon(audio.loading ? 'CircleStop' : audible ? 'Volume2' : 'VolumeX');
      press('listen', audible);
    }
  }
  function sync() {
    started = performance.now() - at * 1000;
    const mute = () => {
      if (signal.aborted) return;
      audible = false;
      audio.cancel();
      transport();
      say('Audio monitor unavailable. You can still rehearse the path.', true);
    };
    function loop() {
      if (signal.aborted || !running || !audible) return;
      try {
        audio.loop(cueNow().time, span(), at);
        transport();
      } catch {
        mute();
      }
    }
    if (!running || !audible) audio.cancel();
    else if (audio.active) loop();
    else if (!audio.loading)
      try {
        audio.prepare(loop, mute);
      } catch {
        mute();
      }
    transport();
  }
  function pause(t = at) {
    running = false;
    at = clamp(t, 0, scale());
    sync();
  }
  function play() {
    running = !running;
    if (running && at >= span()) at = 0;
    sync();
  }
  let guides = true,
    hasGpu = false,
    pin: ReturnType<typeof stageOverlay>;
  function drawStage() {
    const enabled = guides && hasGpu && !original && !!current()?.active;
    overlay.style.visibility = enabled ? 'visible' : 'hidden';
    press('guides', guides);
    button('guides').disabled = !hasGpu;
    pin = enabled ? stageOverlay(overlay, v, Number(input('camera').value), drawn, key) : undefined;
  }
  function draw() {
    drawStage();
    drawPlan(svg('map'), v, view, drawn, key, targets.available);
    const peak = drawStrip(svg('strip'), v, drawn, key, drag?.span ?? scale(), span(), bpm);
    const pace = deckPeak(drawn, v);
    set('deck-peak', Number.isFinite(pace) ? 'Deck peak ' + pace.toFixed(2) + ' m/s' : 'Instant cut');
    set('speed', peak === undefined ? '' : 'Peak ' + peak.toFixed(1) + ' m/s');
    marker();
  }
  function marker() {
    const strip = svg('strip');
    strip
      .querySelector('#fp-playhead')
      ?.setAttribute(
        'transform',
        'translate(' + (14 + ((strip.clientWidth - 28) * at) / (drag?.span ?? scale())) + ' 0)',
      );
    const p = sampleFocusPath(drawn, at);
    pin?.(p);
    set(
      'pos',
      (p.x * v.width).toFixed(1) +
        ' × ' +
        (p.depth * v.depth).toFixed(1) +
        ' m  ·  ↑ ' +
        ((1 - p.y) * v.height).toFixed(1) +
        ' m',
    );
    set('time', at.toFixed(2) + ' s');
    set('beat', 'Beat ' + (at / beat).toFixed(2));
    updatePathPlot(svg('map'), v, view, p, targets.available, undefined);
  }
  function keyFields() {
    const k = drawn.keys[key];
    put('at', rounded(k.time));
    put('x', rounded(k.x * v.width));
    put('h', rounded((1 - k.y) * v.height));
    put('z', rounded(k.depth * v.depth));
    put('curve', k.curve);
    input('at').disabled = !key;
    input('curve').disabled = button('next').disabled = key === drawn.keys.length - 1;
    button('prev').disabled = !key;
    button('remove').disabled = drawn.keys.length <= 2;
    put('pick', key);
  }
  function describe() {
    const { available, heads, covered, pinned } = targets;
    const route = current();
    const size = available.length;
    included = new Set(available.map((f) => f.id));
    if (!size) isolation = false;
    press('isolate', isolation);
    button('isolate').disabled = !size;
    const problems = [];
    if (isHousePath(l().movement)) problems.push('House movement is preview only. Choose a stage layer.');
    else if (!l().enabled || !l().level) problems.push('This layer is off.');
    else if (!heads.length) problems.push('This layer has no available pan and tilt. Choose a moving layer.');
    if (pinned.length) problems.push(pinned.length + ' held by individual focus.');
    if (covered) problems.push(covered + ' taken by a higher path.');
    if (route && endOf(route) > span() + 0.00001)
      problems.push('Next cue interrupts this path. Fit cue to finish in time.');
    if (route?.active && size) {
      const atMarks = route.keys.flatMap((k, i) => {
        const next = route.keys[i + 1];
        return next && k.curve !== 'hold'
          ? [focusPathFrame(route, k.time), focusPathFrame(route, (k.time + next.time) / 2)]
          : [focusPathFrame(route, k.time)];
      });
      const missed = available.filter((f) => atMarks.some((aim) => !aim(f, v)));
      if (missed.length)
        problems.push(missed.length + ' cannot reach all sampled positions. Run Show check.');
    }
    set('check', problems.join(' '));
    set('measure', v.width + ' × ' + (view === 'plan' ? v.depth : v.height) + ' m');
    set('rig', (isolation ? 'Solo · ' : '') + size + ' moving head' + (size === 1 ? '' : 's'));
    set('target', !route ? 'Guide only' : original ? 'Original rig' : !route.active ? 'Inactive' : 'Target');
    const numbers = fixtureNumbers(
      available.map((f) => f.id),
      draft.fixtures,
    );
    set(
      'routing',
      numbers
        ? 'Fixtures ' + (numbers.length < 82 ? numbers : numbers.slice(0, 75) + '…')
        : 'No assigned heads',
    );
    el('routing').title = numbers;
    set(
      'details',
      route
        ? endOf(drawn).toFixed(2) + ' s path  /  ' + span().toFixed(2) + ' s cue · ' + bpm + ' BPM'
        : 'Select a preset or edit the guide to add a path.',
    );
    input('enabled').checked = !!route?.active;
    button('clear').disabled = !route;
    button('paste').disabled = !copied;
    button('undo').disabled = !past.length;
    button('redo').disabled = !future.length;
    const count = draft.cues.filter(
      (c, i) => c !== source.cues[i] && JSON.stringify(c) !== JSON.stringify(source.cues[i]),
    ).length;
    set('changes', count ? count + ' cue' + (count === 1 ? '' : 's') + ' edited' : 'No edits');
    button('apply').disabled = !count;
  }
  function compare(before: boolean) {
    original = before;
    drawStage();
    press('draft', !before);
    press('original', before);
    set(
      'target',
      !current() ? 'Guide only' : before ? 'Original rig' : current()!.active ? 'Target' : 'Inactive',
    );
  }
  function refresh() {
    drawn = trace();
    key = clamp(key, 0, drawn.keys.length - 1);
    targets = pathTargets(draft, where);
    put('cue', where.cue);
    input('layer').innerHTML = opts(
      Object.fromEntries(cueNow().layers.map((row, i) => [i, (row.focusPath ? '◆ ' : '') + row.name])),
      where.layer,
    );
    input('pick').innerHTML = opts(
      Object.fromEntries(drawn.keys.map((_, i) => [i, pad(i + 1) + ' / ' + drawn.keys.length])),
      key,
    );
    keyFields();
    describe();
    compare(original);
    press('plan', view === 'plan');
    press('front', view === 'front');
    draw();
  }
  function remember(before: Revision) {
    if (before.draft === draft) return;
    past.push(before);
    if (past.length > 65) past.shift();
    future.length = 0;
    compare(false);
  }
  function change(p: FocusPath | undefined, message: string, sel = key, jump = false,
    author: 'operator' | 'assistant' = 'operator') {
    const prev = snapShot();
    draft = editProgramPath(draft, where, p, author);
    cancel();
    key = clamp(sel, 0, (p?.keys.length ?? 1) - 1);
    remember(prev);
    if (p) drawn = p;
    if (jump && p) pause(p.keys[key].time);
    else if (!running) at = clamp(at, 0, scale());
    refresh();
    say(message);
  }
  function recall(from: Revision[], to: Revision[]) {
    if (!from.length) return;
    cancel();
    to.push(snapShot());
    ({ draft, where, key } = from.pop()!);
    compare(false);
    at = clamp(at, 0, span());
    refresh();
    sync();
    say('Path history restored.');
  }
  function choose(i: number, j?: number) {
    cancel();
    where = { cue: i, layer: choosePathLayer(draft, i, j) };
    if (j !== undefined) where.layer = j;
    key = 0;
    at = 0;
    compare(false);
    refresh();
    sync();
    say('Choose a preset, edit a key or direct a change.');
  }
  function pick(i: number) {
    key = clamp(i, 0, drawn.keys.length - 1);
    pause(drawn.keys[key].time);
    keyFields();
    draw();
  }
  function snap(time: number) {
    const step = Number(input('snap').value) * beat;
    return step ? rounded(Math.round(time / step) * step) : time;
  }
  function insert(point?: { x: number; depth: number } | { x: number; y: number }) {
    let time = snap(at);
    const hit = drawn.keys.findIndex((k) => Math.abs(k.time - time) < 0.01);
    if (hit >= 0) {
      const j = Math.min(hit, drawn.keys.length - 2);
      time = snap((drawn.keys[j].time + drawn.keys[j + 1].time) / 2);
    }
    const added = insertPathKey(drawn, time);
    const next = point ? editPathKey(added.path, added.index, point) : added.path;
    change(next, 'Key added. Drag it to set the next position.', added.index, true);
  }
  async function direct(text: string) {
    if (job) {
      cancel();
      say('Direction cancelled.');
      return;
    }
    const p = trace();
    if (!text.trim()) return say('Describe a path change first.', true);
    const initial = input('brief').value, selectedKey = key;
    const controller = (job = new AbortController());
    try {
      if (ai) {
        set('send', 'Stop');
        say('Preparing a path edit…');
      }
      const reply = ai
        ? await askPath(p, text, ctx(), controller.signal, () => checkGeneratedPath(draft, where))
        : { path: directPath(p, text, ctx()), commands: text, author: 'operator' as const };
      if (job !== controller || signal.aborted) return;
      if (reply.author === 'assistant' && (key !== selectedKey || input('brief').value !== initial))
        throw Error('Path selection or request changed. Review the selection and try again.');
      change(reply.path, (reply.author === 'assistant' ? 'AI draft · ' : 'Draft · ') +
        reply.commands.split('\n').join(' · '), key, false, reply.author);
      put('brief', '');
    } catch (e) {
      if (job === controller) fail(e);
    } finally {
      if (job === controller) cancel();
    }
  }
  root.className = 'fp-dialog';
  root.setAttribute('aria-label', 'Focus paths');
  root.innerHTML = pathView(source, ai, monitor);
  document.body.classList.add('fp-open');
  const resize = new ResizeObserver(draw);
  const overlay = svg('overlay');
  const map = svg('map'),
    strip = svg('strip');
  let latest = 0;
  showAim = (frame, black, gpu) => {
    if (gpu !== hasGpu) {
      hasGpu = gpu;
      drawStage();
    }
    const now = performance.now();
    if (signal.aborted || now - latest < 30) return;
    latest = now;
    const miss = updatePathPlot(map, v, view, sampleFocusPath(drawn, at), targets.available, frame);
    set(
      'miss',
      black
        ? 'Blackout'
        : original
          ? 'Original'
          : miss === undefined || !current()?.active
            ? ''
            : miss < 0.005
              ? '< 1 cm mean offset'
              : miss.toFixed(2) + ' m mean offset',
    );
  };
  root.addEventListener(
    'close',
    () => {
      events.abort();
      showAim = undefined;
      cancel();
      resize.disconnect();
      audio.close();
      document.body.classList.remove('fp-open');
      document.body.style.removeProperty('--fp-scroll');
      root.removeAttribute('aria-label');
      root.className = '';
      root.replaceChildren();
    },
    { once: true },
  );
  root.addEventListener(
    'scroll',
    () => document.body.style.setProperty('--fp-scroll', -root.scrollTop + 'px'),
    { signal },
  );
  bind('cancel', () => root.close());
  bind('apply', () => {
    if (job) throw Error('Finish or stop the current direction first.');
    if (drag) throw Error('Finish the drag before applying.');
    apply(validateShow(draft), where.cue, where.layer);
    root.close();
  });
  bind('undo', () => recall(past, future));
  bind('redo', () => recall(future, past));
  bind('original', () => compare(true));
  bind('draft', () => compare(false));
  input('camera').onchange = drawStage;
  bind('guides', () => {
    guides = !guides;
    drawStage();
    say(guides ? 'Drag a point in 3D. Shift-drag to move at constant height.' : '3D guides hidden.');
  });
  bind('isolate', () => {
    isolation = !isolation;
    describe();
    say(isolation ? 'Only assigned heads are visible. Output is unchanged.' : 'Full rig restored.');
  });
  bind('play', play);
  bind('start', () => pause(0));
  if (monitor)
    bind('listen', () => {
      audible = !audible;
      if (audible) running = true;
      sync();
    });
  for (const side of ['front', 'plan'] as const)
    bind(side, () => {
      view = side;
      refresh();
    });
  input('cue').onchange = () => choose(+input('cue').value);
  input('layer').onchange = () => choose(where.cue, +input('layer').value);
  input('pick').onchange = () => pick(+input('pick').value);
  bind('prev', () => pick(key - 1));
  bind('next', () => pick(key + 1));
  for (const method of ['route', 'time'] as const) {
    bind('pace-' + method, () => {
      const pace = input('pace').valueAsNumber;
      const next = fitPace(drawn, v, pace, method);
      if (next === drawn) return say('This route is already within the chosen pace.');
      change(
        next,
        method === 'route'
          ? 'Route shortened around its center. Cue timing and heights kept.'
          : endOf(next) > span() + 0.00001
            ? 'Timing stretched beyond the next cue. Undo and shorten the route to keep the cue length.'
            : 'Timing stretched. All positions kept.',
      );
    });
  }
  bind('fit', () => change(fitPath(drawn, span()), 'Path scaled to this cue.'));
  bind('insert', () => insert());
  bind('remove', () => change(removePathKey(drawn, key), 'Key removed.', key, true));
  bind('clear', () => change(undefined, 'Path removed. This layer now uses its original movement.', 0));
  bind('sheet', () => {
    const csv = focusPathsCsv(draft, 16 * 1024 * 1024);
    if (csv === undefined) throw Error('The worksheet is too large. Export a smaller selection of cues.');
    if (!csv) throw Error('Add a path first.');
    download('Focus paths - ' + draft.name + '.csv', csv, 'text/csv');
  });
  bind('copy', () => {
    copied = drawn;
    button('paste').disabled = false;
    say('Copied. Choose another cue or layer, then Paste.');
  });
  bind('paste', () => {
    if (copied) change(structuredClone(copied), 'Pasted. Fit cue to scale the timing.', 0);
  });
  bind('export', () =>
    download(
      'Focus path - ' + cueNow().name + '.json',
      JSON.stringify({ format: 'open-ambilight/focus-path/1', path: drawn }, null, 2),
    ),
  );
  bind('import', () => input('file').click());
  input('file').onchange = async () => {
    const file = input('file').files?.[0],
      base = draft,
      target = where;
    put('file', '');
    if (!file) return;
    try {
      if (file.size > 128 * 1024) throw Error('Choose a path file under 128 KB.');
      const next = readFocusFile(await file.text());
      if (signal.aborted || draft !== base || where !== target) return;
      change(next, 'Imported. Check routing and cue duration.', 0);
    } catch (e) {
      fail(e);
    }
  };
  input('enabled').onchange = () => {
    const active = input('enabled').checked;
    safe(() =>
      change(
        { ...drawn, active },
        active ? 'Path active in the draft.' : 'Original movement restored. Path retained.',
      ),
    );
    input('enabled').checked = !!current()?.active;
  };
  input('preset').onchange = () => {
    const p = input('preset').value as PathPreset;
    put('preset', 'choose');
    if (String(p) !== 'choose')
      safe(() => change(makePath(p, ctx()), 'Preset in draft. Drag a key or ask for a revision.', 0));
  };
  for (const field of ['at', 'x', 'z', 'h', 'curve']) {
    input(field).onchange = () => {
      safe(() => {
        const n = input(field).valueAsNumber;
        const patch: Partial<FocusKey> =
          field === 'curve'
            ? { curve: input('curve').value as FocusKey['curve'] }
            : field === 'at'
              ? { time: n }
              : field === 'x'
                ? { x: n / v.width }
                : field === 'z'
                  ? { depth: n / v.depth }
                  : { y: 1 - n / v.height };
        change(editPathKey(drawn, key, patch), 'Key ' + (key + 1) + ' adjusted.', key, true);
      });
      keyFields();
    };
  }
  el('form').onsubmit = (e) => {
    e.preventDefault();
    void direct(input('brief').value);
  };
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-fp-edit]'))
    b.onclick = () => void direct(b.dataset.fpEdit!);

  function finish(cancelled = false) {
    if (!drag) return;
    const d = drag;
    drag = undefined;
    if (d.node.hasPointerCapture(d.id)) d.node.releasePointerCapture(d.id);
    if (cancelled) {
      draft = d.base.draft;
      key = d.base.key;
      at = d.path.keys[key].time;
      say('Drag cancelled.');
    } else if (d.changed) {
      remember(d.base);
      say('Path updated. Play to check the movement.');
    }
    refresh();
  }
  for (const node of [map, strip, overlay]) {
    const position = (e: PointerEvent) => {
      const rect = node.getBoundingClientRect();
      const x = e.clientX - rect.left,
        y = e.clientY - rect.top;
      return {
        time: clamp((x - 14) / (node.clientWidth - 28)) * (drag?.span ?? scale()),
        point: stageMap(node.clientWidth, node.clientHeight, v, view).read(x, y),
      };
    };
    node.onpointerdown = (e) => {
      if (drag || e.button !== 0) return;
      const hit = (e.target as Element).closest<SVGElement>('[data-fpk]');
      if (!hit && node !== strip) return;
      cancel();
      e.preventDefault();
      const base = snapShot();
      if (hit) pick(Number(hit.dataset.fpk));
      else pause(position(e).time);
      drag = {
        id: e.pointerId,
        node,
        kind: !hit ? 'seek' : node === map ? 'place' : node === overlay ? 'stage' : 'time',
        base,
        path: drawn,
        span: scale(),
        changed: false,
        startX: e.clientX,
        startY: e.clientY,
      };
      node.setPointerCapture(e.pointerId);
    };
    node.onpointermove = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.changed && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 2) return;
      const d = drag,
        { point, time } = position(e);
      if (d.kind === 'seek') {
        at = time;
        marker();
        return;
      }
      if (d.kind === 'time' && !key) return;
      safe(() => {
        const delta =
          d.kind === 'stage'
            ? stageDrag(
                v,
                +input('camera').value,
                overlay.clientWidth,
                overlay.clientHeight,
                d.path.keys[key],
                e.clientX - d.startX,
                e.clientY - d.startY,
                e.shiftKey,
              )
            : d.kind === 'place'
              ? point
              : { time: dragKeyTime(d.path, key, snap(time)) };
        if (!delta) {
          if (e.shiftKey) say('Choose Balcony or use Plan to change depth at this height.', true);
          return;
        }
        const next = editPathKey(d.path, key, delta);
        draft = editProgramPath(d.base.draft, where, next, 'operator');
        drawn = next;
        d.changed = true;
        at = next.keys[key].time;
        compare(false);
        keyFields();
        draw();
      });
    };
    node.onpointerup = (e) => {
      if (drag?.id === e.pointerId) finish();
    };
    node.onpointercancel = () => finish(true);
    node.onlostpointercapture = () => finish();
    node.ondblclick = (e) => {
      if ((e.target as Element).closest('[data-fpk]')) return;
      const rect = node.getBoundingClientRect();
      if (node === strip) {
        pause(((e.clientX - rect.left - 14) / (rect.width - 28)) * scale());
        safe(() => insert());
      } else
        safe(() =>
          insert(
            stageMap(map.clientWidth, map.clientHeight, v, view).read(
              e.clientX - rect.left,
              e.clientY - rect.top,
            ),
          ),
        );
    };
  }
  root.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && drag) {
        e.preventDefault();
        finish(true);
        return;
      }
      if ((e.target as HTMLElement)?.matches('input,select,textarea') || drag) return;
      if (e.code === 'Space') play();
      else if (e.key === 'ArrowLeft') pick(key - 1);
      else if (e.key === 'ArrowRight') pick(key + 1);
      else if (e.key === 'Delete') button('remove').click();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z')
        button(e.shiftKey ? 'redo' : 'undo').click();
      else return;
      e.stopPropagation();
      e.preventDefault();
    },
    { signal },
  );
  root.showModal();
  resize.observe(map);
  resize.observe(strip);
  resize.observe(overlay);
  refresh();
  sync();
  say(
    capture
      ? 'Followspot recording in draft. Verify the path and cue length before applying.'
      : current()
        ? 'Drag a point in 3D or on the plan. Shift-drag in 3D to keep height. Space plays the cue.'
        : 'Choose a preset or edit the guide. Your original movement stays intact until Apply.',
  );
  let last = -Infinity;
  return (now: number) => {
    if (running) at = (audio.seconds() ?? Math.max(0, (now - started) / 1000)) % Math.max(1e-6, span());
    if (now - last > 25) {
      last = now;
      marker();
    }
    const t = cueNow().time + at;
    return {
      show: original ? source : draft,
      index: where.cue,
      at: t,
      fixture: -1,
      camera: input('camera').value,
      running,
      demo: track.demo,
      music: probe?.((t * track.buffer!.duration) / source.duration),
      previewHeads: isolation ? included : undefined,
      balancedPreview: true,
      followMusic: true,
    };
  };
}
