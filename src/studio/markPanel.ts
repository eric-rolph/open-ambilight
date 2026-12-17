import { SYNTH_STUDY } from './nightfall';
import { dialog as root, clock, pad, icon, download, esc } from './ui';
import { clamp, cueAt, resolveMask, validateShow, type Show } from './model';
import { isLauncher } from './audio';
import { fileProbe } from './fileProbe';
import { TourMonitor, canMonitor } from './tourMonitor';
import { serializeTourShow } from './tourShow';
import { colorBand } from './motionView';
import { assessMarks, planMarks, markLanes, markable, type Mark, type MarkPlan } from './marks';
import { draftMark, editMarks } from './markCommands';
import { stackMargins } from './markReports';
import { suggestMark } from './showPlan';
import { guardProgram } from './programming';
import { recordEdits, type Author } from './programFields';
import { markView, modes } from './markView';
import { schedule, banks, seconds, numbers, type Bank } from './markChart';
import './motionPanel.css';
import './markPanel.css';
export { readMarkProbe } from './markView';

type Track = { buffer?: AudioBuffer; bpm: number; offset: number; sensitivity: number; title: string };
const standard: Mark = { mode: 'early', delay: 0, duration: 1.5, settle: 0.25, lanes: [...markLanes] };
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => el<HTMLInputElement>(id);
const val = (id: string) => input(id).value.trim();
const put = (id: string, v: number | string) => {
  input(id).value = String(v);
};
const button = (id: string) => el<HTMLButtonElement>(id);
const pressed = (id: string, on: boolean) => button(id).setAttribute('aria-pressed', String(on));
function write(id: string, s: string) {
  const dest = el(id);
  if (dest.textContent !== s) dest.textContent = s;
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function stripMarks(show: Show): Show {
  return {
    ...show,
    cues: show.cues.map((q) => {
      if (!q.marks) return q;
      const next = { ...q };
      delete next.marks;
      return next;
    }),
  };
}

export function openMarks(
  source: Show,
  index: number,
  apply: (s: Show, i: number) => void,
  track: Track,
  initial?: number[],
) {
  const heads = source.fixtures.flatMap((f, i) => (markable(f) ? [i] : []));
  const saved = new Set(source.cues.flatMap((c) => Object.keys(c.marks ?? {})));
  const retired = source.fixtures.flatMap((f, i) => (saved.has(f.id) && !markable(f) ? [i] : []));
  const marked = saved.size > 0;
  if (!heads.length && !marked)
    throw Error('Move in black needs a moving head or spot. Use Cue timing for strips and pixel effects.');
  if (initial && !initial.some((i) => heads.includes(i)))
    throw Error('Choose a moving head or spot in this layer.');
  const monitor = new TourMonitor(source.bpm, source.duration, track.buffer);
  const probe = track.buffer
    ? fileProbe(track.buffer, track.bpm, track.offset, track.sensitivity)
    : undefined;
  const music = probe ? (at: number) => probe((at * track.buffer!.duration) / source.duration) : undefined;
  const local = isLauncher();
  let draft = source,
    bypass = stripMarks(source),
    i = index;
  let suggestion: string | undefined;
  let compare: 'draft' | 'original' | 'bypass' = 'draft';
  const before: Show[] = [],
    after: Show[] = [];
  const q = () => draft.cues[i];
  let all: MarkPlan[] = [],
    plans: MarkPlan[] = [],
    rows: Bank[] = [],
    sel: number[] = [],
    available: number[] = [];
  let mode: Mark['mode'] = 'early',
    clip: Mark | undefined,
    job: AbortController | undefined;
  let watch = -1,
    current: MarkPlan | undefined;
  let chart: ReturnType<typeof schedule>;
  let running = true,
    audible = false,
    at = 0,
    epoch = 0,
    stamp = 0;
  let tab = 'edit';
  const controller = new AbortController();
  const { signal } = controller;
  root.className = 'cm-dialog mk-dialog';
  root.setAttribute('aria-label', 'Move in black');
  document.body.classList.add('cm-open', 'mk-open');
  root.innerHTML = markView(
    source,
    local,
    canMonitor(source.duration, track.buffer),
    music ? track.title : SYNTH_STUDY,
  );
  function status(text: string, warn = false) {
    write('cm-status', text);
    el('cm-status').title = text;
    el('cm-status').classList.toggle('cm-warn', warn);
  }
  function fail(e: unknown) {
    status(message(e), true);
    if (tab === 'direct') write('mk-feedback', message(e));
  }
  function tryRun(fn: () => void) {
    try {
      fn();
    } catch (e) {
      fail(e);
    }
  }
  const bind = (id: string, fn: () => void, event = 'click') =>
    el(id)?.addEventListener(event, () => tryRun(fn), { signal });
  function stop() {
    job?.abort();
    job = undefined;
    button('mk-write').innerHTML = icon('Sparkles', 15) + (local ? 'Ask AI' : 'Draft command');
  }
  function loop() {
    if (val('cm-scope') === 'song') return { a: 0, span: source.duration };
    if (val('cm-scope') === 'move' && current?.status === 'ready') {
      const a = Math.max(chart.start, current.start - 0.35);
      return { a, span: Math.max(0.01, Math.min(chart.finish, current.ready + 0.35) - a) };
    }
    return { a: chart.start, span: chart.span };
  }
  function sync() {
    const { a, span } = loop();
    if (running) at = clamp(at, a, a + span - 1e-6);
    epoch = performance.now() - (at - a) * 1000;
    stamp = 0;
    const buttons = () => {
      button('cm-play').innerHTML = icon(running ? 'Pause' : 'Play');
      pressed('cm-play', running);
      if (button('cm-listen')) {
        button('cm-listen').innerHTML = icon(audible ? 'Volume2' : 'VolumeX');
        pressed('cm-listen', audible);
      }
    };
    const off = () => {
      if (signal.aborted) return;
      audible = false;
      monitor.cancel();
      buttons();
      status('Audio monitor unavailable. Visual preview is still active.', true);
    };
    const start = () => {
      if (signal.aborted || !running || !audible) return;
      const range = loop();
      try {
        monitor.loop(range.a, range.span, clamp(at - range.a, 0, range.span));
      } catch {
        off();
      }
    };
    if (!running || !audible) monitor.cancel();
    else if (monitor.active) start();
    else if (!monitor.loading) monitor.prepare(start, off);
    buttons();
  }
  function seek(t: number) {
    running = false;
    at = clamp(t, 0, source.duration - 1e-7);
    const { a, span } = loop();
    if (at < a || at > a + span) put('cm-scope', 'context');
    sync();
  }
  function view(which: typeof compare) {
    compare = which;
    pressed('cm-before', which === 'original');
    pressed('cm-after', which === 'draft');
    pressed('mk-bypass', which === 'bypass');
    stamp = 0;
  }
  function switchTab(which: string) {
    tab = which;
    for (const [k, page] of [
      ['edit', 'editor'],
      ['auto', 'score'],
      ['direct', 'ask'],
    ]) {
      pressed('mk-' + k, which === k);
      el('mk-' + page).hidden = which !== k;
    }
    root.querySelector('.cm-scroll')!.scrollTop = 0;
  }
  function rail() {
    all = planMarks(draft);
    const tally = draft.cues.map(() => ({ count: 0, warn: 0 }));
    const margin = stackMargins(draft);
    for (const p of all) {
      const t = tally[p.target];
      t.count++;
      if (p.status !== 'ready' || (margin(p) ?? 0) < -1e-6) t.warn++;
    }
    el('cm-rail').innerHTML = draft.cues
      .map((c, j) => {
        const { count, warn } = tally[j];
        const hint = warn ? warn + ' to check' : count ? count + ' marked' : '';
        return `<button type="button" data-dest="${j}" aria-pressed="${i === j}" title="${esc(c.name + ' · ' + c.notes)}"><small>${pad(j + 1)}</small><i style="background:${colorBand(c.layers[0])}"></i><span><b>${esc(c.name)}</b><small class="${warn ? 'mk-warn' : ''}">${clock(c.time, true)}${hint ? ' · ' + hint : ''}</small></span>${warn ? icon('Triangle', 14) : count ? icon('Spotlight', 15) : ''}</button>`;
      })
      .join('');
    const checks = tally.flatMap((t, j) =>
      t.warn ? [`<button data-dest="${j}" type="button">Q${pad(j + 1)} · ${t.warn} to check</button>`] : [],
    );
    el('mk-review').innerHTML =
      `<b>${all.length} marks in ${tally.filter((t) => t.count).length} cues</b>${checks.join('')}`;
    write('cm-tally', all.length ? all.length + ' marks' : '');
    button('cm-save').disabled = draft === source;
    button('cm-undo').disabled = !before.length;
    button('cm-redo').disabled = !after.length;
  }
  const scope = () => numbers(sel);
  function definition(m: Mark) {
    const from = m.mode === 'defined' ? draft.cues.findIndex((c) => c.id === m.from) : -1;
    if (m.mode === 'defined' && from < 0) throw Error('Select an existing dark cue.');
    return [
      m.mode === 'defined' ? 'from ' + (from + 1) : m.mode,
      m.delay,
      m.duration,
      m.settle,
      m.lanes.join(','),
    ].join(' ');
  }
  function read(): Mark {
    const time = (key: string) => {
      const node = input('mk-' + key);
      if (!node.checkValidity()) throw Error('Enter a ' + key + ' from 0 to 120 seconds.');
      return node.valueAsNumber;
    };
    const lanes = markLanes.filter((k) => button('mk-' + k).getAttribute('aria-pressed') === 'true');
    if (!lanes.length) throw Error('Select at least one attribute.');
    const from = mode === 'defined' ? draft.cues[Number(val('mk-from'))]?.id : undefined;
    if (mode === 'defined' && !from) throw Error('Choose a source cue before this destination.');
    return {
      mode,
      ...(from ? { from } : {}),
      delay: time('delay'),
      duration: time('duration'),
      settle: time('settle'),
      lanes,
    };
  }
  function fit() {
    const box = el('mk-fit');
    let m: Mark;
    try {
      m = read();
    } catch (e) {
      button('mk-set').disabled = true;
      box.textContent = message(e);
      box.classList.add('mk-warn');
      return;
    }
    const test = assessMarks(draft, i, sel, m);
    const ok = test.filter((p) => p.status === 'ready');
    const bad = test.find((p) => p.status !== 'ready');
    const margin = stackMargins(draft);
    const short = ok.filter((p) => (margin(p) ?? 0) < -1e-6);
    const changed = test.some((p) => {
      const old = q().marks?.[p.id];
      return (
        !old ||
        old.from !== m.from ||
        old.mode !== m.mode ||
        old.delay !== m.delay ||
        old.duration !== m.duration ||
        old.settle !== m.settle ||
        old.lanes.length !== m.lanes.length ||
        old.lanes.some((k) => !m.lanes.includes(k))
      );
    });
    button('mk-set').disabled = !changed || !sel.every((j) => markable(draft.fixtures[j]));
    box.classList.toggle('mk-warn', !!bad || !!short.length);
    const min = Math.min(...ok.map((p) => p.margin));
    box.innerHTML = `<b>${ok.length} of ${sel.length} fit</b><span>${bad ? esc(bad.reason) + ' · Skipped in playback' : short.length ? short.length + ' may be called early in Live' : min > 0 ? seconds(min) + ' spare' : 'Ready at GO'}</span>`;
  }
  function startMode(m: Mark['mode']) {
    mode = m;
    for (const key of Object.keys(modes)) pressed('mk-' + key, key === m);
    el('mk-from-field').hidden = m !== 'defined';
    write(
      'mk-tip',
      m === 'early'
        ? 'Start as soon as the beam is dark, plus delay.'
        : m === 'late'
          ? 'Finish as close to GO as the settle time allows. Delay sets the minimum wait.'
          : 'Wait for the chosen cue and a dark beam.',
    );
  }
  function loadFields(m: Mark) {
    const menu = el<HTMLSelectElement>('mk-from');
    menu.replaceChildren(
      ...draft.cues.slice(0, i).map((c, j) => new Option(pad(j + 1) + ' ' + c.name, String(j))),
    );
    const j = m.from ? draft.cues.findIndex((c) => c.id === m.from) : (current?.dark ?? i - 1);
    if (m.from && (j < 0 || j >= i)) menu.add(new Option('Missing or later cue', '-1'));
    menu.value = String(j >= i ? -1 : j);
    for (const k of ['delay', 'duration', 'settle'] as const) put('mk-' + k, m[k]);
    for (const k of markLanes) pressed('mk-' + k, m.lanes.includes(k));
    startMode(m.mode);
    fit();
  }
  function inspect(n: number) {
    watch = n;
    put('mk-watch', watch);
    current = plans.find((p) => p.fixture === watch);
    loadFields(current?.mark ?? standard);
    button('mk-copy').disabled = !current;
    button('mk-paste').disabled = !clip;
    button('mk-clear').disabled = !sel.some((k) => Object.hasOwn(q().marks ?? {}, draft.fixtures[k].id));
    const ready = current?.status === 'ready';
    button('mk-start').disabled = button('mk-end').disabled = !ready;
    if (!ready && val('cm-scope') === 'move') put('cm-scope', 'context');
    el<HTMLSelectElement>('cm-scope').options[1].disabled = !ready;
    write('mk-tag', current ? '#' + (n + 1) + ' · ' + modes[current.mark.mode] : '#' + (n + 1));
    write(
      'mk-span',
      current
        ? ready
          ? clock(current.start, true) +
            ' – ' +
            clock(current.end, true) +
            ' · ' +
            seconds(current.mark.settle) +
            ' settle'
          : current.reason
        : 'No mark on this fixture',
    );
    chart = schedule(draft, i, rows, watch);
    sync();
  }
  function select(indices: number[], focus?: number, resetCommand = true) {
    if (!indices.length) throw Error('No matching fixtures. Select another group.');
    stop();
    sel = indices.slice().sort((a, b) => a - b);
    put('mk-range', scope());
    put('mk-group', 'choose');
    write('mk-count', sel.length + ' selected');
    el('mk-watch').replaceChildren(
      ...sel.map((n) => new Option('#' + (n + 1) + ' · ' + draft.fixtures[n].name, String(n))),
    );
    inspect(focus !== undefined && sel.includes(focus) ? focus : sel[0]);
    if (resetCommand) {
      suggestion = undefined;
      put('mk-command', '');
      write('mk-feedback', '');
    }
  }
  function refresh(n: number, keep?: number[], focus?: number) {
    i = n;
    put('mk-current', i);
    button('cm-prev').disabled = !i;
    button('cm-next').disabled = i === source.cues.length - 1;
    rail();
    plans = all.filter((p) => p.target === i);
    rows = banks(plans);
    available = assessMarks(draft, i, heads, { ...standard, duration: 0, settle: 0 })
      .filter((p) => p.status === 'ready')
      .map((p) => p.fixture);
    write(
      'cm-description',
      clock(q().time, true) + ' · ' + plans.length + ' marked · ' + available.length + ' with dark time',
    );
    const defaults = rows[0]?.indices ?? (available.length ? available : heads.length ? heads : retired);
    const list = keep?.length ? keep : defaults;
    if (!list.length) throw Error('Select a cue with existing marks to clear.');
    select(list, focus, !keep);
    el('cm-rail').querySelector('button[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
    write(
      'mk-total',
      rows.length
        ? rows.length + (rows.length === 1 ? ' bank' : ' banks') + ' · ' + plans.length + ' fixtures'
        : '',
    );
  }
  function choose(n: number) {
    if (!draft.cues[n]) return;
    refresh(n);
    at = loop().a;
    sync();
    status('Select a bank to edit it. Drag a travel bar to reschedule.');
  }
  function update(next: Show, summary: string, author: Author = 'operator') {
    if (next === draft) {
      status('No change to the selected marks.');
      return;
    }
    recordEdits(draft, next, author);
    if (author !== 'operator') guardProgram(draft, next);
    before.push(draft);
    if (before.length > 32) before.shift();
    after.length = 0;
    draft = next;
    bypass = stripMarks(next);
    view('draft');
    refresh(i, sel, watch);
    status(summary + ' · Review the draft before applying.');
  }
  function undo(redo = false) {
    const next = (redo ? after : before).pop();
    if (!next) return;
    (redo ? before : after).push(draft);
    draft = next;
    bypass = stripMarks(next);
    view('draft');
    refresh(i, sel, watch);
    put('mk-command', '');
    write('mk-feedback', '');
    status(redo ? 'Mark edit restored.' : 'Mark edit undone.');
  }
  function checkSelection() {
    if (val('mk-range').replace(/\s/g, '') !== scope()) throw Error('Correct your fixture selection first.');
  }
  function command(text: string, author: Author = 'operator') {
    checkSelection();
    if (text.split(/\s/)[0] !== scope()) throw Error('Keep the same fixture numbers as the selection.');
    update(editMarks(draft, [i], text), 'Cue ' + pad(i + 1) + ' updated', author);
  }
  async function ask() {
    if (job) {
      stop();
      status('Request cancelled.');
      return;
    }
    checkSelection();
    const brief = val('mk-brief');
    if (!brief) throw Error('Describe the move first.');
    const req = (job = new AbortController());
    let result = '',
      label = 'Built-in command';
    write('mk-feedback', 'Drafting for cue ' + pad(i + 1) + '…');
    write('mk-write', 'Cancel');
    try {
      if (local) {
        try {
          result = await suggestMark(brief, draft, i, scope(), val('mk-command'), req.signal);
          label = 'AI proposal';
        } catch (e) {
          if (req.signal.aborted) return;
          label = 'Built-in command · ' + message(e);
          try {
            result = draftMark(brief, scope());
          } catch {
            throw e;
          }
        }
      } else result = draftMark(brief, scope());
      if (req.signal.aborted) return;
      guardProgram(draft, editMarks(draft, [i], result));
      put('mk-command', result);
      suggestion = val('mk-command');
      write('mk-feedback', label + ' · Edit or preview this command.');
      status('Command ready. Preview it to update the draft.');
    } finally {
      if (job === req) stop();
    }
  }
  function close() {
    if ((draft !== source || job) && !confirm('Discard this move-in-black draft?')) return;
    root.close();
  }
  bind('cm-close', close);
  bind('cm-save', () => {
    serializeTourShow(validateShow(draft));
    apply(draft, i);
    root.close();
  });
  bind('cm-download', () => download(draft.name + '.show.json', serializeTourShow(validateShow(draft))));
  bind('cm-undo', () => undo());
  bind('cm-redo', () => undo(true));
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
  bind('cm-before', () => view('original'));
  bind('cm-after', () => view('draft'));
  bind('mk-bypass', () => view('bypass'));
  bind(
    'cm-scrub',
    () => {
      const { a, span } = loop();
      seek(a + Number(val('cm-scrub')) * span);
    },
    'input',
  );
  bind(
    'cm-scope',
    () => {
      at = loop().a;
      sync();
    },
    'change',
  );
  bind('mk-current', () => choose(+val('mk-current')), 'change');
  bind('mk-watch', () => inspect(+val('mk-watch')), 'change');
  bind(
    'mk-group',
    () => {
      const kind = val('mk-group');
      put('mk-group', 'choose');
      if (kind === 'choose') return;
      select(
        kind === 'all'
          ? heads
          : kind === 'eligible'
            ? available
            : kind === 'marked'
              ? plans.map((p) => p.fixture)
              : heads.filter((n) => source.fixtures[n].group === kind),
      );
    },
    'change',
  );
  bind(
    'mk-range',
    () => {
      const ids = new Set(resolveMask(val('mk-range'), source.fixtures));
      const matches = heads.filter((n) => ids.has(source.fixtures[n].id));
      if (matches.length !== ids.size) throw Error('Choose only moving heads or spots.');
      select(matches);
    },
    'change',
  );
  bind('mk-start', () => {
    if (current) seek(current.start);
  });
  bind('mk-end', () => {
    if (current) seek(current.ready);
  });
  bind('mk-go', () => seek(q().time));
  for (const page of ['edit', 'auto', 'direct']) bind('mk-' + page, () => switchTab(page));
  for (const m of Object.keys(modes) as Mark['mode'][])
    bind('mk-' + m, () => {
      startMode(m);
      fit();
    });
  for (const key of ['from', 'delay', 'duration', 'settle']) bind('mk-' + key, fit, 'input');
  for (const k of markLanes)
    bind('mk-' + k, () => {
      const id = 'mk-' + k;
      pressed(id, button(id).getAttribute('aria-pressed') !== 'true');
      fit();
    });
  for (const id of ['all', 'position', 'beam'])
    bind('mk-' + id, () => {
      markLanes.forEach((k, n) => pressed('mk-' + k, id === 'all' || (id === 'position') === n < 2));
      fit();
    });
  bind('mk-set', () => command(scope() + ' ' + definition(read())));
  bind('mk-clear', () => command(scope() + ' clear'));
  bind('mk-copy', () => {
    if (current) {
      clip = current.mark;
      button('mk-paste').disabled = false;
      status('Copied from #' + (watch + 1) + '. Choose another bank or destination.');
    }
  });
  bind('mk-paste', () => {
    if (clip) command(scope() + ' ' + definition(clip));
  });
  bind('mk-score-cue', () => command(scope() + ' auto'));
  bind('mk-score-show', () => {
    checkSelection();
    const next = editMarks(
      draft,
      draft.cues.map((_, j) => j),
      scope() + ' auto',
    );
    const count = planMarks(next).length - all.length;
    update(next, 'Added ' + count + ' marks');
  });
  bind('mk-example', () =>
    put('mk-brief', 'Move after 0.2 seconds over 2 seconds with 0.25 to settle using pan and tilt'),
  );
  bind('mk-slower', () => put('mk-brief', 'Make the mark slower'));
  bind('mk-write', () => {
    void ask().catch(fail);
  });
  bind('mk-run', () => {
    const text = val('mk-command');
    command(text, text === suggestion ? 'assistant' : 'operator');
    write('mk-feedback', 'Preview updated. Choose Bypass to compare without marks.');
  });
  for (const id of ['mk-command', 'mk-brief'])
    bind(
      id,
      () => {
        if (job) stop();
      },
      'input',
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
      if (e.target === input('mk-range') && e.key === 'Enter') {
        e.preventDefault();
        input('mk-range').blur();
        return;
      }
      if ((e.target as HTMLElement).closest('input,select,textarea')) return;
      if (e.code === 'Space' && !(e.target as HTMLElement).closest('button')) {
        e.preventDefault();
        running = !running;
        sync();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undo(e.shiftKey);
      }
    },
    { signal },
  );
  let ignoreClick = false;
  root.addEventListener(
    'click',
    (e) => {
      const node = (e.target as HTMLElement).closest<HTMLElement>(
        '[data-dest],[data-bank],[data-t],[data-move],.mk-lane',
      );
      if (!node) return;
      tryRun(() => {
        const d = node.dataset;
        if (d.dest !== undefined) choose(+d.dest);
        else if (d.t !== undefined) seek(+d.t);
        else if (d.bank !== undefined || d.move !== undefined) {
          if (ignoreClick && d.move !== undefined) return;
          const bank = rows[Number(d.bank ?? d.move)];
          select(bank.indices);
          switchTab('edit');
          if (bank.p.status === 'ready') seek(bank.p.start);
        } else {
          const rect = node.getBoundingClientRect();
          seek(chart.start + chart.span * clamp((e.clientX - rect.left) / rect.width));
        }
      });
    },
    { signal },
  );
  let drag: { x: number; w: number; bank: Bank; bar: HTMLElement; pid: number; next?: Mark } | undefined;
  const chartEl = el('mk-chart');
  chartEl.addEventListener(
    'pointerdown',
    (e) => {
      const bar = (e.target as HTMLElement).closest<HTMLElement>('[data-move]');
      if (drag || !bar || e.button !== 0) return;
      const bank = rows[Number(bar.dataset.move)];
      if (bank.p.status === 'blocked') return;
      drag = { x: e.clientX, w: bar.parentElement!.clientWidth, bank, bar, pid: e.pointerId };
      bar.setPointerCapture(e.pointerId);
    },
    { signal },
  );
  chartEl.addEventListener(
    'pointermove',
    (e) => {
      if (!drag || e.pointerId !== drag.pid) return;
      const delta = e.clientX - drag.x;
      if (!drag.next && Math.abs(delta) < 3) return;
      const p = drag.bank.p,
        m = p.mark;
      const step =
        val('mk-snap') === 'free' ? 0.001 : 60 / draft.bpm / (val('mk-snap') === 'quarter' ? 4 : 1);
      let shift = Math.round((delta * chart.span) / drag.w / step) * step;
      const next = { ...m };
      if (m.mode === 'late') {
        // Dragging a late move reserves more or less settling time before GO.
        next.settle = +clamp(q().time - p.end - shift, 0, 120).toFixed(6);
        shift = Math.max(p.blackAt + m.delay, q().time - next.settle - m.duration) - p.start;
      } else {
        next.delay = +clamp(m.delay + shift, 0, 120).toFixed(6);
        shift = next.delay - m.delay;
      }
      drag.next = next;
      drag.bar.style.left = chart.percent(p.start + shift) + '%';
      status(
        (m.mode === 'late' ? 'Settle ' + seconds(next.settle) : 'Delay ' + seconds(next.delay)) +
          ' · Release to update the bank.',
      );
    },
    { signal },
  );
  function finish(e: PointerEvent, cancel = false) {
    if (!drag || drag.pid !== e.pointerId) return;
    const { next, bank } = drag;
    drag = undefined;
    if (!next) return;
    ignoreClick = true;
    setTimeout(() => {
      ignoreClick = false;
    }, 0);
    chart = schedule(draft, i, rows, watch);
    if (cancel) return;
    tryRun(() => {
      const changed = editMarks(draft, [i], bank.scope + ' ' + definition(next));
      select(bank.indices);
      update(changed, 'Bank rescheduled');
      if (current?.status === 'ready') seek(current.start);
    });
  }
  chartEl.addEventListener('pointerup', (e) => finish(e), { signal });
  chartEl.addEventListener('pointercancel', (e) => finish(e, true), { signal });
  root.addEventListener(
    'close',
    () => {
      controller.abort();
      stop();
      monitor.close();
      document.body.classList.remove('cm-open', 'mk-open');
      root.removeAttribute('aria-label');
      root.className = '';
      root.replaceChildren();
    },
    { once: true },
  );
  root.showModal();
  try {
    switchTab('edit');
    view('draft');
    if (!heads.length && !source.cues[i].marks) i = source.cues.findIndex((c) => c.marks);
    refresh(
      i,
      initial?.filter((n) => heads.includes(n)),
    );
    at = current?.status === 'ready' ? current.start : loop().a;
    sync();
    status('Select a bank to edit it. Drag a travel bar to reschedule.');
  } catch (e) {
    root.close();
    throw e;
  }
  return (now: number) => {
    const { a, span } = loop();
    if (running) at = a + ((monitor.seconds() ?? Math.max(0, (now - epoch) / 1000)) % span);
    const n = cueAt(draft.cues, at);
    if (!stamp || now - stamp >= 32) {
      stamp = now;
      put('cm-scrub', clamp((at - a) / span));
      write('cm-time', clock(at, true));
      write('cm-playing', 'Q' + pad(n + 1));
      write('cm-name', draft.cues[n].name);
      const p = current;
      const phase =
        at < chart.start || at >= chart.finish
          ? 'Full song'
          : compare === 'bypass'
            ? 'Bypassed'
            : compare === 'original'
              ? 'Original'
              : !p
                ? 'Unmarked'
                : p.status !== 'ready'
                  ? 'Skipped'
                  : at >= q().time
                    ? 'Reveal'
                    : at < p.blackAt
                      ? 'Fade out'
                      : at < p.start
                        ? 'Waiting'
                        : at < p.end
                          ? 'Moving'
                          : at < p.ready
                            ? 'Settling'
                            : 'Ready';
      write('mk-phase', phase);
      chartEl.style.setProperty('--at', chart.percent(at) + '%');
    }
    return {
      show: compare === 'draft' ? draft : compare === 'original' ? source : bypass,
      index: n,
      at,
      fixture: watch,
      camera: val('cm-camera'),
      running,
      demo: !music,
      music: music?.(at),
      balancedPreview: true,
      followMusic: true,
    };
  };
}
