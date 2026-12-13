import { autoMarks, markable, markLanes, validateMarks, type Mark, type MarkLane } from './marks';
import { timingBudget } from './timingBudget';
import { resolveMask, roles, type Show } from './model';
export { draftMark, markLine } from './markEnglish';

const patch = /^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/;
const syntax =
  'Choose a mark action such as auto, early 0 2 0.25 pan,tilt, from 2 0 1 0.3 all, time 0 2 0.25 or clear.';

function seconds(word: string) {
  const value = /^(?:\d+(?:\.\d+)?|\.\d+)s?$/.test(word) ? parseFloat(word) : NaN;
  if (!(value >= 0 && value <= 120)) throw Error('Use mark times from 0 to 120 seconds.');
  return value;
}

function attributes(word: string): MarkLane[] {
  if (word === 'all') return [...markLanes];
  const list = word.split(',');
  const lanes = markLanes.filter((k) => list.includes(k));
  if (!lanes.length || lanes.length !== list.length)
    throw Error('Choose all or individual mark attributes once each from ' + markLanes.join(', ') + '.');
  return lanes;
}

export function markFixtures(show: Show, scope: string, clearing = false) {
  const ids = patch.test(scope) ? new Set(resolveMask(scope, show.fixtures)) : undefined;
  if (!ids && scope !== 'all' && !roles.some((r) => r === scope))
    throw Error('Choose all, a fixture group or patch numbers such as 1-6,8.');
  const indices = show.fixtures.flatMap((f, i) => {
    const selected = ids ? ids.has(f.id) : scope === 'all' || f.group === scope;
    return selected && (clearing || markable(f)) ? [i] : [];
  });
  if (!indices.length) throw Error('Choose a group or patch containing heads that support marks.');
  return indices;
}

function modifier(show: Show, action: string) {
  // A request to start earlier removes the wait even when the mode is
  // already Early. An explicit “mode early” only changes the source.
  if (action === 'earlier')
    return (m: Mark): Mark => {
      const next: Mark = { ...m, mode: 'early', delay: 0 };
      delete next.from;
      return next;
    };
  const timing = /^time (\S+) (\S+) (\S+)$/.exec(action);
  if (timing) {
    const [delay, duration, settle] = timing.slice(1).map(seconds);
    return (m: Mark) => ({ ...m, delay, duration, settle });
  }
  const field = /^(delay|duration|settle|lanes) (\S+)$/.exec(action);
  if (field) {
    const value = field[1] === 'lanes' ? attributes(field[2]) : seconds(field[2]);
    return (m: Mark) => ({ ...m, [field[1]]: Array.isArray(value) ? [...value] : value });
  }
  const stretch = /^stretch (\d+)%?$/.exec(action);
  if (stretch) {
    const scale = +stretch[1] / 100;
    if (!(scale > 0 && scale <= 10)) throw Error('Use a mark duration from 1 to 1,000 percent.');
    return (m: Mark) => ({ ...m, duration: seconds(String(+(m.duration * scale).toFixed(6))) });
  }
  const change = /^mode (early|late|from (\d+))$/.exec(action);
  if (change) {
    const source = change[2] ? show.cues[Number(change[2]) - 1]?.id : undefined;
    if (change[2] && !source) throw Error('Choose an existing source cue.');
    return (m: Mark): Mark => {
      const next: Mark = { ...m, mode: source ? 'defined' : change[1] === 'early' ? 'early' : 'late' };
      if (source) next.from = source;
      else delete next.from;
      return next;
    };
  }
}

function definition(show: Show, action: string): Mark {
  const match = /^(early|late|from (\d+))(?: (\S+) (\S+) (\S+)(?: (\S+))?)?$/.exec(action);
  if (!match) throw Error(syntax);
  const mark: Mark = {
    mode: match[2] ? 'defined' : match[1] === 'early' ? 'early' : 'late',
    delay: seconds(match[3] ?? '0'),
    duration: seconds(match[4] ?? '1.5'),
    settle: seconds(match[5] ?? '0.25'),
    lanes: attributes(match[6] ?? 'all'),
  };
  if (match[2]) {
    const from = show.cues[Number(match[2]) - 1];
    if (!from) throw Error('Choose an existing source cue.');
    mark.from = from.id;
  }
  return mark;
}

// A mark belongs to its destination. Never reassign it to a neighboring cue
// to force a fit. The planner explains blocked or short windows in review.
export function editMarks(show: Show, targets: number[], text: string): Show {
  if (!targets.length || targets.some((i) => !Number.isInteger(i) || !show.cues[i]))
    throw Error('Choose a destination cue for the marks.');
  if (/[\r\n;]/.test(text)) throw Error('Use one mark command at a time.');
  const [scope, ...words] = text.trim().toLowerCase().split(/\s+/);
  const action = words.join(' ');
  const fixtures = markFixtures(show, scope, action === 'clear');
  if (action === 'auto') return autoMarks(show, targets, fixtures);
  const change = modifier(show, action);
  const replace = change || action === 'clear' ? undefined : definition(show, action);
  let matched = false;
  const cues = [...show.cues];
  const fixtureIds = new Set(show.fixtures.map((f) => f.id));
  const account = timingBudget(show, targets);
  for (const i of new Set(targets)) {
    const cue = show.cues[i];
    const marks = { ...cue.marks };
    let touched = false;
    for (const f of fixtures) {
      const id = show.fixtures[f].id;
      const old = Object.hasOwn(marks, id) ? marks[id] : undefined;
      if (!old && !replace) continue;
      matched = true;
      const next = replace ? { ...replace, lanes: [...replace.lanes] } : change?.(old!);
      if (
        next &&
        old &&
        next.mode === old.mode &&
        next.from === old.from &&
        next.delay === old.delay &&
        next.duration === old.duration &&
        next.settle === old.settle &&
        next.lanes.join() === old.lanes.join()
      )
        continue;
      if (next)
        Object.defineProperty(marks, id, {
          value: next,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      else delete marks[id];
      touched = true;
    }
    if (touched) {
      cues[i] = { ...cue, marks };
      if (!Object.keys(marks).length) delete cues[i].marks;
      else validateMarks(marks, fixtureIds);
    }
    account(cues[i]);
  }
  if (change && !matched) throw Error('Create a mark on this selection before adjusting it.');
  return targets.some((i) => cues[i] !== show.cues[i]) ? { ...show, cues } : show;
}
