import { scoreIndividual } from './individualScore';
import { type Show, type Cue, groups } from './model';
import {
  numberList,
  timingSource,
  timeSelection,
  explicitTime,
  fanTime,
  editIndividuals,
} from './individualTime';
import { type DetailLane, type Wave, type Window } from './transition';
import { nameOf, laneBounds, laneClock, wallWindow, inkOf } from './timingDesk';
import { tiny } from './timingView';
import './individualPanel.css';

interface Hooks {
  draft: () => Show;
  cue: () => Cue;
  indices: () => number[];
  lane: () => DetailLane;
  revise: (next: Show, note: string) => void;
  stop: () => void;
  inspect: () => void;
  fail: (e: unknown) => void;
}

export function mountIndividual(root: HTMLElement, source: Show, h: Hooks) {
  const el = (k: string) => root.querySelector<HTMLElement>('#it-' + k)!;
  const input = (k: string) => el(k) as HTMLInputElement;
  const button = (k: string) => el(k) as HTMLButtonElement;
  const set = (k: string, v: string) => {
    const n = el(k);
    if (n.textContent !== v) n.textContent = v;
  };
  const scope = (fn: () => void) => {
    try {
      h.stop();
      fn();
    } catch (e) {
      h.fail(e);
    }
  };
  const bind = (id: string, fn: () => void) => (button(id).onclick = () => scope(fn));
  const panel = el('controls');
  const fixtures = source.fixtures;
  const focus = el('focus') as HTMLSelectElement;
  const ruler = el('map').querySelector('svg')!;
  const playhead = el('clock');
  let selection = [0],
    ordinal = 0;
  let numbers = '1';
  const firstTime = h.cue().transition?.individual;
  const initial = fixtures.flatMap((f, i) => (firstTime && Object.hasOwn(firstTime, f.id) ? [i] : []));
  function select(list: number[], repaint = true) {
    if (!list.length) throw Error('There are no fixtures in that group for this cue.');
    selection = list;
    numbers = numberList(source, list);
    input('range').value = numbers;
    ordinal = list.includes(ordinal) ? ordinal : list[0];
    const options = document.createDocumentFragment();
    for (const n of selection) options.append(new Option(n + 1 + ' · ' + fixtures[n].name, String(n)));
    focus.replaceChildren(options);
    focus.value = String(ordinal);
    set('count', selection.length + ' selected');
    input('group').value = 'manual';
    if (repaint) h.inspect();
  }
  select(initial.length ? initial : [0], false);
  function changeSelection() {
    try {
      select(timeSelection(source, input('range').value));
    } catch (e) {
      input('range').value = numbers;
      throw e;
    }
  }
  input('range').oninput = () => set('count', 'Active · ' + selection.length);
  input('range').onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      scope(changeSelection);
    }
  };
  bind('set', changeSelection);
  input('group').onchange = () => {
    const group = input('group').value;
    if (group === 'manual') return;
    input('group').value = 'manual';
    scope(() => {
      const current = h.cue().transition?.individual;
      select(
        fixtures.flatMap((f, i) =>
          group === 'all' ||
          group === f.group ||
          (group === 'timed' && current && Object.hasOwn(current, f.id))
            ? [i]
            : [],
        ),
      );
      input('group').value = group === 'timed' ? 'manual' : group;
    });
  };
  function move(n: number) {
    if (!selection.includes(n)) return;
    ordinal = n;
    focus.value = String(n);
    h.inspect();
  }
  bind('back', () => move(selection[selection.indexOf(ordinal) - 1]));
  bind('next', () => move(selection[selection.indexOf(ordinal) + 1]));
  focus.onchange = () => scope(() => move(+focus.value));
  bind('score', () => {
    const lane = h.lane();
    h.revise(
      scoreIndividual(h.draft(), h.indices(), selection, lane),
      'Scored ' + nameOf(lane) + ' from the arrangement. Compare Original and Draft.',
    );
  });
  const spread = () => +input('spread').value / 100;
  const clock = () => laneClock(h.cue(), fixtures[ordinal].id, h.lane());
  function fanLabel() {
    const n = spread();
    set('offset', Math.round(n * 100) + '% spread');
    input('spread').style.setProperty('--pct', input('spread').value + '%');
    set(
      'fan-note',
      'Last start at ' +
        tiny(clock().delay + n * clock().duration) +
        ' s. ' +
        (n === 1 ? 'Each change snaps.' : 'Each change lasts ' + tiny((1 - n) * clock().duration) + ' s.') +
        (clock().part ? ' Shown for part ' + clock().part!.number + '.' : ' Uses the base fade.'),
    );
  }
  input('spread').oninput = fanLabel;
  bind('fan', () => {
    const lane = h.lane();
    const next = fanTime(h.draft(), h.indices(), selection, lane, input('order').value as Wave, spread());
    h.revise(next, 'Spread ' + nameOf(lane) + ' across ' + selection.length + ' fixtures.');
  });
  bind('match', () => {
    const lane = h.lane(),
      s = h.draft();
    const result = editIndividuals(s, h.indices(), selection, lane, (_w, cue) =>
      laneBounds(s, cue, lane, ordinal),
    );
    h.revise(result, 'Matched ' + nameOf(lane) + ' to fixture ' + (ordinal + 1) + ' in each cue.');
  });
  bind('release', () =>
    h.revise(
      editIndividuals(h.draft(), h.indices(), selection, h.lane()),
      'Row returned to inherited timing.',
    ),
  );
  bind('clear', () =>
    h.revise(
      editIndividuals(h.draft(), h.indices(), selection, 'all'),
      'Removed individual timing from this selection.',
    ),
  );
  const label = (w: Window) =>
    w.start === w.end || w.ease === 'hold'
      ? 'Snap ' + tiny(clock().delay + w.end * clock().duration) + ' s'
      : tiny(clock().delay + w.start * clock().duration) +
        '–' +
        tiny(clock().delay + w.end * clock().duration) +
        ' s';
  function refresh() {
    const q = h.cue(),
      f = fixtures[ordinal],
      lane = h.lane();
    const own = timingSource(q.transition, f.id, lane);
    const w = laneBounds(source, q, lane, ordinal);
    const selected = selection.indexOf(ordinal);
    const paint = inkOf(lane);
    let distinct = false,
      overrides = 0,
      hasRows = false;
    const windows = selection.map((n) => {
      const next = laneBounds(source, q, lane, n);
      const id = fixtures[n].id;
      if (explicitTime(q.transition, id, lane)) overrides++;
      if (q.transition?.individual && Object.hasOwn(q.transition.individual, id)) hasRows = true;
      if (Math.abs(w.start - next.start) > 1e-7 || Math.abs(w.end - next.end) > 1e-7 || w.ease !== next.ease)
        distinct = true;
      return wallWindow(q, id, lane, next);
    });
    set('id', '#' + (ordinal + 1) + (selection.length > 1 ? ' / ' + selection.length : ''));
    set('lane', nameOf(lane) + ' · ' + label(w));
    const active = clock();
    set('source', active.part ? 'P' + active.part.number + ' · ' + own : own);
    set('low', '#' + (selection[0] + 1));
    set('high', '#' + (selection.at(-1)! + 1));
    const noMotor = f.kind !== 'moving_head' && f.kind !== 'spot' && !['up', 'down', 'color'].includes(lane);
    set(
      'note',
      (active.split
        ? 'Parts use different clocks. Edit each attribute for exact times. '
        : active.part
          ? 'Times below the ruler start from part ' +
            active.part.number +
            ' at ' +
            tiny(active.delay) +
            ' s. '
          : '') +
        (f.enabled ? '' : 'Muted · ') +
        groups[f.group] +
        ' · ' +
        overrides +
        ' of ' +
        selection.length +
        ' timed here. ' +
        (noMotor
          ? 'Check the selected mode for this attribute.'
          : distinct
            ? 'Bars show #' + (ordinal + 1) + '. Drag to shift each window.'
            : 'Edits apply to this row across the selection.'),
    );
    set('fan-title', 'Fan ' + nameOf(lane).toLowerCase());
    const batch = inputScope(root) !== 'cue';
    button('release').disabled = !batch && !overrides;
    button('clear').disabled = !batch && !hasRows;
    button('match').disabled = selection.length < 2;
    button('next').disabled = selected >= selection.length - 1;
    button('back').disabled = selected <= 0;
    el('fan').closest<HTMLElement>('.it-fan')!.hidden = selection.length < 2;
    panel.style.setProperty('--it-tone', paint);
    // One line per displayed fixture, binned vertically on dense plots.
    const visible = Math.min(windows.length, 42);
    const pitch = 88 / visible;
    const path =
      windows.length === 1
        ? [0]
        : Array.from({ length: visible }, (_, i) =>
            Math.round((i * (windows.length - 1)) / Math.max(1, visible - 1)),
          );
    const hot = Math.round((selected * (visible - 1)) / Math.max(1, windows.length - 1));
    path[hot] = selected;
    ruler.innerHTML = path
      .map((n, r) => {
        const v = windows[n];
        const a = (v.ease === 'hold' ? v.end : v.start) * 294 + 3;
        const duration = Math.max(2, v.end * 294 + 3 - a);
        const thick = Math.min(10, pitch * 0.68);
        return `<rect data-item="${n}" x="${a}" y="${2 + pitch * (r + 0.5) - thick * 0.5}" width="${duration}" height="${thick}" rx="${Math.min(2, thick * 0.4)}" fill="${n === selected ? '#ffffff' : paint}" opacity="${n === selected ? 1 : 0.75}"/>`;
      })
      .join('');
    fanLabel();
  }
  ruler.onpointerdown = (e) => {
    if (e.button !== 0) return;
    const box = ruler.getBoundingClientRect();
    scope(() =>
      move(
        selection[
          Math.min(
            selection.length - 1,
            Math.max(0, Math.floor(((e.clientY - box.y) / box.height) * selection.length)),
          )
        ],
      ),
    );
  };
  return {
    select,
    refresh,
    tick: (ratio: number) => {
      playhead.style.left = 100 * Math.max(0, Math.min(1, ratio)) + '%';
    },
    get ordinal() {
      return ordinal;
    },
    get selection() {
      return selection;
    },
    get numbers() {
      return numbers;
    },
  };
}
function inputScope(root: HTMLElement) {
  return root.querySelector<HTMLSelectElement>('#tm-batch')!.value;
}
