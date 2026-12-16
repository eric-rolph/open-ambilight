import {
  balanceZones,
  inZone,
  neutralGrade,
  validateBalance,
  type BalanceGrade,
  type BalanceZone,
  type CueBalance,
} from './balance';
import type { BalanceLook } from './balanceMeter';
import { matchingCues } from './cueCommands';
import type { Show, Cue } from './model';
import { recordEdits } from './programFields';
import { sceneNames } from './score';
import type { Step } from './showPlan';

export function balanceTarget(look: BalanceLook): string {
  if (look.slot !== undefined) {
    const step = look.step ?? 0;
    if (
      !Number.isInteger(look.slot) ||
      look.slot < 1 ||
      look.slot > 64 ||
      !Number.isInteger(step) ||
      step < 0 ||
      step >= 32
    )
      throw Error('Choose a playback slot and step.');
    return 'playback ' + look.slot + ' step ' + (step + 1);
  }
  if (look.step !== undefined || !Number.isInteger(look.cue) || look.cue < 0)
    throw Error('Choose a cue or playback step.');
  return 'cue ' + (look.cue + 1);
}

export function cueFor(show: Show, look: BalanceLook): Cue {
  const label = balanceTarget(look);
  const cue =
    look.slot === undefined
      ? show.cues[look.cue]
      : show.executors?.find((x) => x.slot === look.slot)?.steps[look.step ?? 0];
  if (!cue) throw Error('No ' + label + ' in this show.');
  return cue;
}

const sections = new Set([
  ...Object.keys(sceneNames),
  ...Object.values(sceneNames).map((name) => name.toLowerCase()),
]);

function selection(cues: Cue[], scope: string, current: number, playback: boolean) {
  if (scope === 'all') return cues.map((_, i) => i);
  if (!playback && scope === 'current') {
    if (!Number.isInteger(current) || !cues[current]) throw Error('Select an existing cue.');
    return [current];
  }
  if (!playback && sections.has(scope)) {
    const matches = matchingCues(cues, { value: scope, quoted: false });
    if (!matches.length) throw Error('No cues match the ' + scope + ' section.');
    return matches;
  }
  const range = /^([1-9]\d*)(?:-([1-9]\d*))?$/.exec(scope);
  if (!range)
    throw Error(
      playback ? 'Choose a step, range or all.' : 'Choose a cue, range, current, all or musical section.',
    );
  const first = +range[1],
    last = +(range[2] ?? range[1]);
  if (first > last || last > cues.length)
    throw Error(
      'Select ' + (playback ? 'steps' : 'cues') + ' from 1 to ' + cues.length + ' in ascending order.',
    );
  return Array.from({ length: last - first + 1 }, (_, i) => first - 1 + i);
}

function values(tokens: string[]): Partial<BalanceGrade> | undefined {
  if (tokens.length === 1 && tokens[0] === 'reset') return;
  if (!tokens.length || tokens.length % 2) throw Error('Pair each adjustment with an integer, or use reset.');
  const update: Partial<BalanceGrade> = {};
  for (let i = 0; i < tokens.length; i += 2) {
    const field = tokens[i],
      value = tokens[i + 1];
    if (Object.hasOwn(update, field)) throw Error('Use each balance adjustment once.');
    if (field === 'hue') {
      if (!/^[+-]?\d+$/.test(value) || Math.abs(+value) > 180)
        throw Error('Enter whole degrees from −180 to 180 for hue.');
      update.hue = +value;
    } else if (field === 'gain' || field === 'saturation') {
      if (!/^\d+%?$/.test(value) || parseInt(value, 10) > 200)
        throw Error('Enter a whole percentage from 0 to 200 for ' + field + '.');
      update[field] = parseInt(value, 10) / 100;
    } else throw Error('Choose gain, saturation, hue or reset.');
  }
  return update;
}

function neutral(grade: BalanceGrade) {
  return grade.gain === 1 && grade.saturation === 1 && grade.hue === 0;
}

function setBalance(cue: Cue, balance: CueBalance) {
  if (Object.keys(balance).length) cue.balance = balance;
  else delete cue.balance;
}

/** Mutate only the selected cue records of a working draft. Each grade is replaced, never edited in place. */
export function applyBalanceCommand(show: Show, line: string, current: number): Step | undefined {
  if (!/^balance\b/i.test(line)) return;
  if (line.length > 240 || /[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(line))
    throw Error('Use one balance command per line, up to 240 characters.');
  const match = /^balance +(?:cue|playback +([1-9]\d*) +step) +(\S+) +(\S+) +(.+)$/.exec(
    line.trim().toLowerCase(),
  );
  if (!match) throw Error('Try balance cue 2 all gain 85 or balance playback 1 step 1 all hue -12.');
  const [, slot, scope, key, args] = match;
  const cues = slot ? show.executors?.find((x) => x.slot === +slot)?.steps : show.cues;
  if (!cues?.length) throw Error('Choose an existing cue or programmed playback slot.');
  const indices = selection(cues, scope, current, !!slot);
  if (!Object.hasOwn(balanceZones, key)) throw Error('Choose a fixture group or balance zone.');
  const zone = key as BalanceZone;
  if (!show.fixtures.some((f) => inZone(f, zone))) throw Error('No fixtures in ' + balanceZones[zone] + '.');
  const update = values(args.split(/ +/));
  for (const i of indices) {
    const cue = cues[i];
    const balance = { ...cue.balance };
    const grade = update && { ...(balance[zone] ?? neutralGrade), ...update };
    if (grade && !neutral(grade)) balance[zone] = grade;
    else delete balance[zone];
    setBalance(cue, balance);
  }
  const kind = slot ? 'step' : 'cue';
  return {
    title: (update ? 'Balance ' : 'Reset balance · ') + balanceZones[zone],
    detail:
      (slot ? 'Playback ' + slot + ' · ' : '') +
      indices.length +
      ' ' +
      kind +
      (indices.length === 1 ? '' : 's') +
      ' · ' +
      args,
    ...(slot ? { executor: +slot, executorStep: indices[0] + 1 } : { cueIndex: indices[0] }),
  };
}

/** A detached balance draft shares its unedited layer data and potentially large rig and set geometry. */
export function balancePlan(source: Show, lines: string[], current: number): Show {
  if (!Array.isArray(lines) || !lines.length || lines.length > 24) throw Error('Use 1–24 balance commands.');
  const copy = (cue: Cue) => ({ ...cue });
  const draft: Show = { ...source, cues: source.cues.map(copy) };
  if (source.executors) draft.executors = source.executors.map((x) => ({ ...x, steps: x.steps.map(copy) }));
  for (const [i, line] of lines.entries()) {
    try {
      if (typeof line !== 'string' || !applyBalanceCommand(draft, line, current))
        throw Error('Only balance commands are allowed in this editor.');
    } catch (e) {
      throw Error('Step ' + (i + 1) + ' · ' + (e instanceof Error ? e.message : 'Invalid adjustment.'));
    }
  }
  return draft;
}

/** Copy only zone grades back from a guest plot. Fixture IDs, masks, focus and playback programming stay local. */
export function withBalances(source: Show, edited: Show): Show {
  const mismatch = () => Error('The cue or playback order changed. Reopen the balance editor.');
  function stack(original: Cue[], next: Cue[]) {
    if (original.length !== next.length) throw mismatch();
    return original.map((cue, i) => {
      const incoming = next[i].balance;
      if (incoming !== undefined) validateBalance(incoming);
      const copy = { ...cue };
      setBalance(copy, structuredClone(incoming ?? {}));
      // Import only the grade's author. Other programming belongs to the original rig.
      const author = next[i].program?.fields?.balance;
      if (author) recordEdits({ cues: [cue] }, { cues: [copy] }, author);
      return copy;
    });
  }
  const result = { ...source, cues: stack(source.cues, edited.cues) };
  if ((source.executors?.length ?? 0) !== (edited.executors?.length ?? 0)) throw mismatch();
  if (source.executors)
    result.executors = source.executors.map((x, i) => {
      const other = edited.executors?.[i];
      if (x.slot !== other?.slot) throw mismatch();
      return { ...x, steps: stack(x.steps, other.steps) };
    });
  return result;
}
