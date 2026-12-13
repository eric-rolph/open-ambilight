import { fixtureNumbers, groups, resolveMask, type Show } from './model';
import { cueDuration, individualWindow, progress, type CuePart, type DetailLane } from './transition';
import { leafLanes } from './partClocks';
import { esc, pad } from './ui';
import { available, inkOf, nameOf, round } from './timingDesk';
import { drawSpan, fmt, tiny } from './timingView';
import { addPart, editPart, movePart, releasePartWindows, toggleLane, type PartEdge } from './partsDesk';
import { editTiming } from './timingPlan';
import './partsPanel.css';

interface Hooks {
  draft(): Show;
  index(): number;
  indices(): number[];
  picked(): number[];
  open(indices: number[], key: DetailLane): void;
  stop(): void;
  seek(seconds: number): void;
  preview(s: Show): void;
  revise(s: Show, message: string): void;
  focus(): void;
  fail(e: unknown): void;
}

export function mountParts(root: HTMLElement, s: Show, h: Hooks) {
  const by = (k: string) => root.querySelector<HTMLElement>('#' + k)!;
  const el = (k: string) => by('pt-' + k);
  const input = (k: string) => el(k) as HTMLInputElement;
  const value = (k: string) => (by('tm-' + k) as HTMLInputElement).value;
  const assign = (k: string, v: string | number) => {
    input(k).value = String(v);
  };
  const nodes = new Map<number, HTMLElement>();
  const box = el('rows');
  const patch = new Map(s.fixtures.map((f, j) => [f.id, j]));
  const keys = [...root.querySelectorAll<HTMLButtonElement>('[data-pt-key]')];
  const beat = 60 / s.bpm;
  const cue = () => h.draft().cues[h.index()];
  const rows = () => cue().transition?.parts ?? [];
  const units = () => (value('unit') === 'beats' ? beat : 1);
  const suffix = () => (value('unit') === 'beats' ? ' b' : ' s');
  let number = 0,
    span = 1,
    fixture = -1;
  let drag:
    | {
        id: number;
        edge: PartEdge;
        startX: number;
        width: number;
        saved: Show;
        indices: number[];
        moved: boolean;
      }
    | undefined;
  const selected = () => rows().find((p) => p.number === number);
  function indices() {
    const list = h.indices();
    if (!list.includes(h.index())) throw Error('Select a cue in the edit range first.');
    return list;
  }
  const order = (p: CuePart) => p.fixtures.map((id) => patch.get(id)!).sort((a, b) => a - b);
  function attempt(fn: () => void) {
    try {
      h.stop();
      fn();
    } catch (e) {
      refresh();
      h.fail(e);
    }
  }
  function bind(k: string, fn: () => void) {
    el(k).onclick = () => attempt(fn);
  }
  function change(k: string, fn: () => void) {
    input(k).onchange = () => attempt(fn);
  }
  function numeric(k: string) {
    const field = input(k);
    if (!field.checkValidity() || !Number.isFinite(field.valueAsNumber))
      throw Error('Check ' + field.getAttribute('aria-label') + ' (' + field.min + ' to ' + field.max + ').');
    return field.valueAsNumber;
  }
  function update(fn: (p: CuePart) => CuePart | undefined, message = 'Part updated.', next = number) {
    const show = editPart(h.draft(), indices(), number, fn);
    number = next;
    h.revise(show, message);
  }
  function create(split?: number) {
    const result = addPart(h.draft(), indices(), split);
    number = result.number;
    h.revise(
      result.show,
      split
        ? 'Second half moved to part ' + number + '.'
        : 'Part ' + number + ' added. Choose its fixtures and attributes.',
    );
    reveal();
    input('name').select();
  }
  bind('add', () => create());
  bind('split', () => create(number));
  bind('delete', () =>
    update(() => undefined, 'Removed part ' + number + '. Its attributes return to base timing.', 0),
  );
  bind('score', () => {
    const result = editTiming(h.draft(), indices(), 'part score');
    number = 1;
    h.revise(result, 'Scored parts from musical context. Compare Original and Draft, then adjust each part.');
    reveal();
  });
  bind('release', () =>
    h.revise(
      releasePartWindows(h.draft(), indices(), number),
      'Part ' + number + ' now uses its own timing across all assigned fixtures.',
    ),
  );
  bind('open', () => h.open(order(selected()!), selected()!.lanes[0]));
  bind('seek', () => h.seek(selected()?.delay ?? 0));
  bind('finish', () => {
    const p = selected();
    h.seek(p ? p.delay + p.duration : cue().fade);
  });
  change('no', () => {
    const n = numeric('no');
    update((p) => ({ ...p, number: n }), 'Part renumbered.', n);
    reveal();
  });
  change('name', () => update((p) => ({ ...p, name: input('name').value.trim() })));
  change('ease', () => update((p) => ({ ...p, ease: input('ease').value as CuePart['ease'] })));
  for (const k of ['delay', 'duration'] as const)
    change(k, () => {
      const time = Math.min(120, round(numeric(k) * units()));
      update((p) => ({ ...p, [k]: time }));
    });
  for (const button of keys)
    button.onclick = () => attempt(() => update((p) => toggleLane(p, button.dataset.ptKey as DetailLane)));
  change('range', () => {
    const fixtures = resolveMask(input('range').value, s.fixtures);
    update((p) => ({ ...p, fixtures }));
  });
  change('group', () => {
    const k = input('group').value;
    if (k === 'manual') return;
    const fixtures =
      k === 'picked'
        ? h.picked().map((i) => s.fixtures[i].id)
        : s.fixtures.filter((f) => k === 'all' || f.group === k).map((f) => f.id);
    if (!fixtures.length) throw Error('Choose a populated group or enter fixture numbers.');
    update((p) => ({ ...p, fixtures }));
  });

  function ruler() {
    const amount = span / units();
    const max = el('axis').clientWidth > 560 ? 10 : 5;
    let steps = max;
    for (const n of [10, 8, 6, 5, 4, 3, 2]) {
      if (n <= max && Math.abs((amount / n) * 2 - Math.round((amount / n) * 2)) < 1e-6) {
        steps = n;
        break;
      }
    }
    el('scale').innerHTML = Array.from(
      { length: steps + 1 },
      (_, j) => `<span>${j ? tiny((j * amount) / steps) + (j === steps ? suffix() : '') : 'GO'}</span>`,
    ).join('');
    el('chart').style.setProperty('--divisions', String(steps));
    const next = available(h.draft(), h.index());
    const marker = el('limit');
    marker.hidden = next >= span - 1e-6;
    marker.style.left = (100 * next) / span + '%';
    marker.title = 'Next cue at ' + tiny(next) + ' s';
  }
  function bar(n: number, name: string, tone: string, title: string) {
    return `<div class="tm-row" data-pt="${n}" style="--tone:${tone}">
    <button class="tm-name" type="button" data-part="${n}" title="${esc(title)}"><b>${n ? pad(n) : '·'}</b><span>${esc(name)}</span></button>
    <div class="tm-track" title="${esc(title)}"><div class="tm-bar" data-side="move"><svg viewBox="0 0 100 16" preserveAspectRatio="none" aria-hidden="true"><path fill="none" vector-effect="non-scaling-stroke" stroke-width="1.4" stroke="currentColor"/></svg></div>
    <i data-side="start"></i><i data-side="end"></i></div><small class="tm-value"></small></div>`;
  }
  const label = (p: CuePart) => p.lanes.map(nameOf).join(' + ');
  function read(p?: CuePart) {
    const start = p?.delay ?? 0;
    const end = start + (p?.duration ?? cue().fade);
    const u = units();
    const tag = el('tag');
    tag.textContent = p ? 'Part ' + p.number : 'Base fade';
    tag.style.color = p ? inkOf(p.lanes[0]) : '#c6cbe2';
    const time = tiny(start / u) + ' – ' + tiny(end / u) + suffix();
    el('summary').textContent = p
      ? label(p) + ' · ' + time
      : tiny(end / u) + suffix() + ' · All unassigned attributes';
    if (p) {
      el('dt').textContent = 'Delay' + (value('unit') === 'beats' ? ' (beats)' : ' (s)');
      el('ft').textContent = 'Fade' + (value('unit') === 'beats' ? ' (beats)' : ' (s)');
      for (const k of ['delay', 'duration'] as const) {
        input(k).max = fmt(120 / u);
        assign(k, fmt(p[k] / u));
      }
      el('end').textContent =
        (p.ease === 'hold' || !p.duration ? 'Snap at ' : 'End at ') + fmt(end / u) + suffix();
    }
    const node = nodes.get(p?.number ?? 0)!;
    const track = node.querySelector<HTMLElement>('.tm-track')!;
    drawSpan(track, {
      start: Math.min(1, start / span),
      end: Math.min(1, end / span),
      ease: p?.ease ?? 'linear',
    });
    node
      .querySelector('.tm-value')!
      .setAttribute('title', 'Part clock progress. Individual attributes may complete sooner.');
  }
  function select(p?: CuePart) {
    const id = p?.number ?? 0;
    number = !p && rows().length ? -1 : id;
    for (const [n, node] of nodes) {
      node.classList.toggle('tm-picked', n === id);
      node.querySelector('button')!.setAttribute('aria-pressed', String(n === id));
    }
    el('empty').hidden = !!p;
    el('edit').hidden = !p;
    el('empty').textContent = rows().length
      ? 'The base fade controls all attributes without a part. Select a part on the ruler to edit its timing.'
      : 'All parts share one GO. Add a delayed change or score parts from the music.';
    fixture = -1;
    read(p);
    const probe = by('it-live');
    probe.hidden = !p;
    if (!p) return;
    assign('no', p.number);
    assign('name', p.name);
    assign('ease', p.ease);
    assign('range', fixtureNumbers(p.fixtures, s.fixtures));
    assign('group', 'manual');
    const list = order(p);
    fixture = list.find((k) => s.fixtures[k].enabled) ?? list[0];
    probe.dataset.lane = p.lanes[0];
    probe.dataset.pixel = '0';
    const lanes = p.lanes.flatMap(leafLanes);
    const timed = p.fixtures.filter((id) =>
      lanes.some((key) => individualWindow(cue().transition, id, key)),
    ).length;
    for (const button of keys)
      button.setAttribute('aria-pressed', String(p.lanes.includes(button.dataset.ptKey as DetailLane)));
    el('amount').textContent = lanes.length + ' selected';
    const motors = list.filter((i) => ['moving_head', 'spot'].includes(s.fixtures[i].kind)).length;
    el('count').textContent = list.length + (list.length === 1 ? ' fixture' : ' fixtures');
    input('split').disabled = list.length < 2;
    el('release').hidden = !timed && value('batch') === 'cue';
    const optics = lanes.some((k) => !['color', 'up', 'down'].includes(k));
    el('help').textContent =
      (optics && motors < list.length
        ? 'Check support on ' + (list.length - motors) + ' non-head fixtures. '
        : '') +
      (timed
        ? timed +
          (timed === 1 ? ' fixture uses' : ' fixtures use') +
          ' individual curves. Clear fine timing to apply the part curve.'
        : 'Each attribute belongs to one part per fixture. Fine timing edits individual windows.');
  }
  function reveal() {
    const node = nodes.get(number);
    if (node) node.scrollIntoView({ block: 'nearest' });
  }
  function refresh() {
    if (drag) return;
    const q = cue(),
      length = cueDuration(q);
    // Round out to a clear ruler division and leave room for extending the last part.
    const size = length / units();
    const tick = size < 5 ? 1 : size < 12 ? 2 : size < 25 ? 5 : size < 60 ? 10 : 20;
    span = Math.min(240, units() * Math.max(size < 1 ? 1 : 2, (Math.floor(size / tick + 1e-7) + 1) * tick));
    const sorted = [...rows()].sort((a, b) => a.number - b.number);
    const saved = box.scrollTop;
    box.innerHTML =
      bar(0, 'Base fade', '#969fbd', 'Unassigned attributes · ' + fmt(q.fade) + ' s') +
      sorted
        .map((p) =>
          bar(
            p.number,
            p.name,
            inkOf(p.lanes[0]),
            p.name +
              ' · ' +
              label(p) +
              ' · ' +
              p.fixtures.length +
              ' fixtures · ' +
              fmt(p.delay) +
              ' + ' +
              fmt(p.duration) +
              ' s',
          ),
        )
        .join('');
    box.scrollTop = saved;
    nodes.clear();
    for (const node of box.querySelectorAll<HTMLElement>('[data-pt]')) nodes.set(+node.dataset.pt!, node);
    ruler();
    read();
    for (const p of sorted) read(p);
    select(selected() ?? (number === -1 ? undefined : sorted[0]));
  }
  function choose(n: number) {
    h.focus();
    select(rows().find((p) => p.number === n));
  }
  box.onclick = (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-part]');
    if (b) attempt(() => choose(+b.dataset.part!));
  };
  el('scale').onclick = (e) => {
    const r = el('scale').getBoundingClientRect();
    h.seek((span * (e.clientX - r.x)) / r.width);
  };
  box.onpointerdown = (e) =>
    attempt(() => {
      const target = e.target as HTMLElement;
      const track = target.closest<HTMLElement>('.tm-track');
      if (!track || !e.isPrimary || e.button || drag) return;
      e.preventDefault();
      const n = Number(track.parentElement!.dataset.pt);
      choose(n);
      const r = track.getBoundingClientRect();
      h.seek(((e.clientX - r.left) / r.width) * span);
      const edge = target.closest<HTMLElement>('[data-side]')?.dataset.side as PartEdge | undefined;
      if (!n || !edge) return;
      drag = {
        id: e.pointerId,
        edge,
        startX: e.clientX,
        width: r.width,
        saved: h.draft(),
        indices: indices(),
        moved: false,
      };
      box.setPointerCapture(e.pointerId);
    });
  box.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const d = drag;
    if (!d.moved && Math.abs(e.clientX - d.startX) < 2) return;
    try {
      const snap = value('snap');
      const step = snap === 'beat' ? beat : snap === 'quarter' ? beat / 4 : Number(snap) * span;
      const delta = ((e.clientX - d.startX) * span) / d.width;
      const result = editPart(d.saved, d.indices, number, (p) => movePart(p, d.edge, delta, step));
      d.moved = true;
      h.preview(result);
      const p = selected()!;
      read(p);
      h.seek(p.delay + (d.edge === 'start' ? 0 : d.edge === 'end' ? p.duration : p.duration / 2));
    } catch (err) {
      finish(true);
      h.fail(err);
    }
  };
  function finish(cancel: boolean) {
    if (!drag) return;
    const { id, saved, moved } = drag;
    drag = undefined;
    if (box.hasPointerCapture(id)) box.releasePointerCapture(id);
    if (!moved) return;
    const next = h.draft();
    h.preview(saved);
    if (cancel) refresh();
    else h.revise(next, 'Part ' + number + ' timing updated.');
  }
  box.onpointerup = (e) => {
    if (e.pointerId === drag?.id) finish(false);
  };
  box.onlostpointercapture = box.onpointerup;
  box.onpointercancel = () => finish(true);
  function tick(seconds: number) {
    el('hand').style.left = Math.min(100, Math.max(0, (seconds / span) * 100)) + '%';
    const paint = (n: number, start: number, duration: number, ease: CuePart['ease']) => {
      const node = nodes.get(n)?.querySelector<HTMLElement>('.tm-value');
      if (!node) return;
      const next =
        seconds < start
          ? 'Wait'
          : seconds >= start + duration
            ? '100%'
            : Math.round(100 * progress({ start: 0, end: 1, ease }, (seconds - start) / duration)) + '%';
      if (node.textContent !== next) node.textContent = next;
    };
    paint(0, 0, cue().fade, 'linear');
    for (const p of rows()) paint(p.number, p.delay, p.duration, p.ease);
  }
  return {
    refresh,
    tick,
    ruler,
    selected,
    get fixture() {
      return fixture;
    },
    get dragging() {
      return !!drag;
    },
    cancel: () => finish(true),
  };
}
