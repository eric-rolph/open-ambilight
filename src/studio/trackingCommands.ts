import type { Cue, Show } from './model';
import { editTrackingRange } from './trackingRange';
import type { Executor } from './executors';
import { asserted, priorityNames, type PriorityClass } from './playbackRules';
import { equipment } from './equipment';
import { isNative, nativeMap } from './nativeFrame';
import { isWheel, isPrism, goboSlots, goboWheels, driveWidth } from './goboSlots';
import { isVl, vlNames } from './vlOptics';
import {
  attributeLabel,
  cellAttribute,
  describeMove,
  editTracking,
  instruction,
  rowAttributes,
  trackedSources,
  validAttribute,
  trackingBounds,
  trackingIssue,
  type Attribute,
  type Trace,
  type Operation,
} from './tracking';

const command =
  /^cue\s+(current|[1-9]\d*)\s+fixtures?\s+(selected|[1-9]\d*(?:-[1-9]\d*)?)\s+(?:cells?\s+([1-9]\d{0,5}(?:-[1-9]\d{0,5})?)\s+)?(level|color|pan|tilt|zoom|gobo|fixedgobo|indexedgobo|secondgobo|prism1|prism2|blade[1-4][ab]|moduleturn)\s+(?:(\S+)(?:\s+to\s+(\S+))?\s+(track|only)|(block|release|clear))$/i;
function parseValue(field: string, value?: string) {
  if (!value) return;
  if (isNative(field)) {
    if (!/^-?\d{1,3}(?:\.\d{1,3})?%$/.test(value)) throw Error('Use a percentage of native motor travel.');
    return parseFloat(value) / 100;
  }
  if (field === 'level') {
    if (!/^\d{1,3}(?:\.\d{1,3})?%$/.test(value)) throw Error('Use a level percentage.');
    return parseFloat(value) / 100;
  }
  if (field === 'color' || field === 'gobo') return value.toLowerCase();
  if (!/^-?\d{1,3}(?:\.\d{1,3})?°?$/.test(value)) throw Error('Use an angle in degrees.');
  return parseFloat(value);
}
function policyCommand(show: Show, line: string) {
  const target = /^executor ([1-9]\d?)(?: step ([1-9]\d?))? (priority|assert) (.+)$/.exec(line.toLowerCase());
  if (!target) return;
  const [, slot, step, action, rule] = target;
  const x = show.executors?.find((e) => e.slot === +slot);
  if (!x || x.trackingPriority === undefined) throw Error('Choose a playback with tracking enabled.');
  const entry = { executor: x.slot, title: 'Playback rules', detail: 'Executor ' + slot + ' · ' };
  if (action === 'priority') {
    const [tier, mode] = rule.split(' ') as [PriorityClass | 'numeric', string?];
    if (
      step ||
      (tier !== 'numeric' && !Object.hasOwn(priorityNames, tier)) ||
      (tier === 'numeric' || tier === 'htp'
        ? rule !== tier
        : !['soft', 'hard'].includes(mode ?? '') || rule !== tier + ' ' + mode)
    )
      throw Error('Use a priority class with soft or hard LTP, HTP, or numeric.');
    if (tier === 'numeric') delete x.priorityClass;
    else x.priorityClass = tier;
    if (mode === 'hard') x.hardLtp = true;
    else delete x.hardLtp;
    return { ...entry, detail: entry.detail + 'Priority ' + rule };
  }
  if (!step) {
    if (rule === 'off') delete x.assertAll;
    else if (rule === 'all') x.assertAll = true;
    else throw Error('Use Assert all or off on the playback, or choose a step.');
    return { ...entry, detail: entry.detail + 'List Assert ' + rule };
  }
  const q = x.steps[+step - 1];
  if (!q) throw Error('Choose an existing step.');
  if (rule === 'off') delete q.assert;
  else if (rule === 'all') q.assert = 'all';
  else {
    if (q.assert === 'all') throw Error('Clear the whole step Assert before selecting values.');
    const a = q.assert ?? {};
    const part = /^part ([1-9]\d?)$/.exec(rule);
    if (part) {
      const n = +part[1];
      if (!q.transition?.parts?.some((p) => p.number === n)) throw Error('Choose an existing step part.');
      if (!a.parts?.includes(n)) (a.parts ??= []).push(n);
    } else {
      const m = /^fixture ([1-9]\d{0,3})(?: (?:cell ([1-9]\d{0,5}) )?([a-z0-9]+))?$/.exec(rule);
      const f = m && show.fixtures[+m[1] - 1];
      if (!m || !f) throw Error('Choose an existing fixture or part.');
      const row = trackedSources(x.steps, +step - 1).get(f.id);
      const values = rowAttributes(row).filter((k) => row![k]!.value !== null && !trackingIssue(f, k));
      if (!values.length) throw Error('No tracked values on this fixture at that step.');
      const old = a.fixtures && Object.hasOwn(a.fixtures, f.id) ? a.fixtures[f.id] : undefined;
      let pick: 'all' | Attribute[] = 'all';
      if (m[3]) {
        const attr = m[2]
          ? 'cell:' + m[2] + ':' + m[3]
          : (goboWheels.find((k) => k.toLowerCase() === m[3]) ?? m[3]);
        if (!validAttribute(attr) || !values.includes(attr))
          throw Error('Choose a carried parameter or cell at that step.');
        if (old === 'all') throw Error('Clear the fixture Assert before selecting values.');
        pick = [...new Set([...(old ?? []), attr])];
      }
      a.fixtures = { ...a.fixtures, [f.id]: pick };
    }
    q.assert = a;
  }
  return { ...entry, executorStep: +step, detail: entry.detail + 'Step ' + step + ' · Assert ' + rule };
}

export function trackingCommand(show: Show, line: string, current: number, selected?: number) {
  const policy = policyCommand(show, line);
  if (policy) return policy;
  const playback = /^executor\s+([1-9]\d*)\s+step\s+([1-9]\d*)\s+(.+)$/i.exec(line);
  const match = command.exec(playback ? 'cue ' + playback[2] + ' ' + playback[3] : line);
  if (!match) return;
  const x = playback ? show.executors?.find((e) => e.slot === +playback[1]) : undefined;
  if (playback && x?.trackingPriority === undefined)
    throw Error('Choose an existing playback with tracking enabled.');
  const stack = x?.steps ?? show.cues;
  const index = match[1].toLowerCase() === 'current' ? current : +match[1] - 1;
  const fixtureIndex = match[2].toLowerCase() === 'selected' ? (selected ?? 0) - 1 : parseInt(match[2], 10) - 1;
  const fixture = show.fixtures[fixtureIndex];
  if (!fixture || !stack[index])
    throw Error('Select an existing ' + (x ? 'step' : 'cue') + ' and fixture by number.');
  const id = fixture.id;
  const field = match[4].toLowerCase();
  let attr: Attribute = goboWheels.find((wheel) => wheel.toLowerCase() === field) ?? (field as Attribute);
  if (match[3]) {
    if (field !== 'level' && field !== 'color') throw Error('Choose level or color on a cell.');
    attr = cellAttribute(parseInt(match[3], 10), field);
  }
  const operation = (match[7] ?? match[8]).toLowerCase() as Operation;
  let value: string | number | undefined;
  if (isWheel(attr)) {
    if (match[5] !== undefined) {
      const slots = goboSlots(fixture, attr);
      const position = /^(0|[1-9]\d?|macro(?:[1-9]|1[0-6]))(@(index|(?:step)?(?:forward|reverse))\d{1,3})?$/.exec(match[5]);
      const slot = position && slots.find(s => s.value.endsWith(':' + position[1]));
      if (!position || !slot)
        throw Error('Choose a documented ' + attributeLabel(attr).toLowerCase() + ' slot on this fixture.');
      const atHome = +position[1] && driveWidth(fixture.personality!, attr) && !isVl(fixture.personality?.catalog)
        && position[2] === '@index0';
      value = slot.value + (atHome ? '' : (position[2] ?? ''));
    }
  } else value = parseValue(field, match[5]);
  if (match[2].includes('-') || match[3]?.includes('-') || match[6]) {
    if (match[6] && typeof value !== 'number') throw Error('Choose numeric endpoints for a fan.');
    const result = editTrackingRange(stack, show.fixtures, {
      fixture: fixtureIndex,
      fixtures: match[2].toLowerCase() === 'selected' ? String(fixtureIndex + 1) : match[2],
      cells: match[3],
      index, attr, operation, value, owner: 'assistant',
      end: match[6] ? Number(parseValue(field, match[6])) : undefined,
    });
    if (x) x.steps = result.cues;
    else show.cues = result.cues;
    return {
      title: match[6] ? 'Tracking fan' : 'Tracking range',
      detail: (x ? 'Playback ' + x.slot + ' · Step ' : 'Cue ') + (index + 1) + ' · ' +
        result.changed + ' of ' + result.count + ' changed · ' + result.samples.join(' / ') +
        (result.restores ? ' · ' + result.restores + ' restores' : '') +
        (attr === 'gobo' ? ' · Preview only' : isWheel(attr) ? ' · Physical wheel' : ''),
      ...(x ? { executor: x.slot, executorStep: index + 1 } : { cueIndex: index }),
      fixtureIndex,
    };
  }
  const issue = trackingIssue(fixture, attr, value);
  if (issue && operation !== 'clear') throw Error('Fixture ' + (fixtureIndex + 1) + ' · ' + issue);
  const cues = editTracking(stack, { id, index, attr, operation, owner: 'assistant', value });
  const last = cues.findIndex((cue, i) => i > index && instruction(cue, id, attr));
  const end = last === -1 ? cues.length : last;
  const noun = x ? 'Executor ' + x.slot + ' · Step' : 'Cue';
  const range = end === index + 1 ? noun + ' ' + (index + 1) : noun + 's ' + (index + 1) + '–' + end;
  const move = instruction(cues[index], id, attr);
  if (x) x.steps = cues;
  else show.cues = cues;
  return {
    title: x ? 'Playback tracking' : 'Fixture tracking',
    detail:
      range +
      ' · Fixture ' +
      (fixtureIndex + 1) +
      ' · ' +
      (isWheel(attr) && isVl(fixture.personality?.catalog) ? vlNames[attr] : attributeLabel(attr)) +
      ' · ' +
      describeMove(move, attr) +
      (attr === 'gobo'
        ? ' · Preview only'
        : isWheel(attr)
          ? ' · Physical wheel'
          : ''),
    ...(x ? { executor: x.slot, executorStep: index + 1 } : { cueIndex: index }),
    fixtureIndex,
  };
}

export function trackingContext(show: Show, index: number, fixture: number) {
  const f = show.fixtures[fixture];
  if (!f) return [];
  const rows: string[] = [];
  const allowed = (['pan', 'tilt', 'zoom'] as const)
    .filter((a) => !trackingIssue(f, a))
    .map((a) => a + ' ' + trackingBounds(f, a).join(' to ') + ' degrees');
  if (!trackingIssue(f, 'gobo')) allowed.push('gobo preview only');
  if (nativeMap(f.personality))
    allowed.push('Native blade1a, blade1b through blade4b 0% to 100%, moduleturn -100% to 100%. Fixture order only. Never infer projected orientation.');
  if (isVl(f.personality?.catalog) && goboSlots(f, 'secondGobo').length)
    allowed.push('VL3600 indexedgobo = Gobo 2, secondgobo = VLFX animation, prism1 = triangular, prism2 = flat. Nonzero rotating slots also accept @stepforward1–100 or @stepreverse1–100 for Mega Stepping. A bare slot uses midpoint index.');
  for (const wheel of goboWheels) {
    const slots = goboSlots(f, wheel);
    if (slots.length) allowed.push(wheel.toLowerCase() + ' physical slots 0 to ' + (isPrism(wheel) ? 1 : slots.length - 1));
    if (slots.some(s => s.value.endsWith(':macro1'))) allowed.push('prism1 macro1 through macro16 only on explicit request, no spin');
    if (slots.length && driveWidth(f.personality!, wheel))
      allowed.push('Nonzero ' + wheel.toLowerCase() + ' slot may append @index0–100, @forward1–100 or @reverse1–100 (percent), e.g. ' + wheel.toLowerCase() + ' 1@forward25');
  }
  const cells = equipment(f).cells;
  if (cells > 1) {
    const fields = (['level', 'color'] as const).filter((key) => !trackingIssue(f, cellAttribute(1, key)));
    allowed.push(cells + ' cells, cell 1 mapped ' + (fields.join(' ') || 'none'));
  }
  if (allowed.length) rows.push('Selected fixture tracking · ' + allowed.join(', '));
  const sources = new Map<Attribute, Trace>();
  for (let i = index; i >= 0; i--) {
    const data = show.cues[i]?.tracking;
    if (!data || !Object.hasOwn(data, f.id)) continue;
    const row = data[f.id];
    for (const attr of rowAttributes(row)) {
      if (!sources.has(attr)) sources.set(attr, { ...row[attr]!, index: i });
    }
  }
  let shown = 0;
  for (const [attr, source] of sources) {
    if (shown >= 12) {
      rows.push(sources.size - shown + ' additional tracked attributes in Cues → Tracking.');
      break;
    }
    rows.push(
      'Fixture ' +
        (fixture + 1) +
        ' ' +
        attributeLabel(attr).toLowerCase() +
        ' from cue ' +
        (source.index + 1) +
        ' · ' +
        describeMove(source, attr),
    );
    shown++;
  }
  return rows;
}

// Structural commands can truncate a protected region without touching the
// source cue. Compare the actual start and next move for each protected span.
function protectedSpans(stack: Cue[], duration: number, playback?: Executor) {
  const ends = new Map<string, number>();
  const result = new Map<string, string>();
  // Playback steps are governed by GO or beats. Their snapshot times do
  // not define the interval, and the last step ends at the stack boundary.
  for (let i = stack.length - 1; i >= 0; i--) {
    const cue = stack[i];
    const at = playback ? i : cue.time;
    if (!cue.tracking) continue;
    for (const [id, row] of Object.entries(cue.tracking)) {
      for (const attr of rowAttributes(row)) {
        const move = row[attr];
        if (!move) continue;
        const lane = JSON.stringify([id, attr]);
        if (move.protected) {
          result.set(
            JSON.stringify([cue.id, id, attr]),
            JSON.stringify([
              at,
              ends.get(lane) ?? duration,
              move.value,
              move.kind,
              move.owner,
              playback?.trackingPriority,
              playback?.priorityClass,
              playback?.hardLtp,
              playback?.assertAll,
              playback && stack.slice(i,ends.get(lane) ?? stack.length).map(q => asserted(q,id,attr)),
              playback?.mode,
              playback?.mode === 'manual' ? null : playback?.beat,
            ]),
          );
        }
        ends.set(lane, at);
      }
    }
  }
  return result;
}
export function guardProtectedTracking(before: Show, after: Show) {
  function guard(stack: Cue[], old?: Executor) {
    const spans = protectedSpans(stack, old ? stack.length : before.duration, old);
    if (!spans.size) return;
    const next = old && after.executors?.find((x) => x.id === old.id);
    const target = old
      ? protectedSpans(next?.steps ?? [], next?.steps.length ?? 0, next)
      : protectedSpans(after.cues, after.duration);
    for (const [key, signature] of spans) {
      if (target.get(key) === signature) continue;
      const [cue, id, attr] = JSON.parse(key);
      const i = stack.findIndex((c) => c.id === cue),
        f = before.fixtures.findIndex((unit) => unit.id === id);
      const where = old ? 'executor ' + old.slot + ' step ' : 'cue ';
      throw Error(
        'This would change the protected ' +
          attributeLabel(attr).toLowerCase() +
          ' or its duration on fixture ' +
          (f + 1) +
          ', ' +
          where +
          (i + 1) +
          '. Review it in Cues → Tracking.',
      );
    }
  }
  guard(before.cues);
  for (const x of before.executors ?? []) if (x.trackingPriority !== undefined) guard(x.steps, x);
}
