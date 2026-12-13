import { type Show, type Cue } from './model';
import type { ArcEvidence } from './arcMusic';
import { neutralArc, validateArc, type ArcLook } from './arcLook';
import { paintArc, type Part, type ArcStyle, type Dimension, percent } from './arcDesign';
import { scene } from './syncEdit';
import { localRequest } from './directorRequest';

export type ArcResult = { show: Show; title: string; story: string };
export const arcOf = (c: Cue) => c.arc ?? neutralArc();
export function sectionOf(c: Cue): Part {
  const tagged = scene(c);
  if (tagged) return tagged;
  const name = c.name.toLowerCase();
  if (/\b(chorus|hook|drop)\b/.test(name)) return 'drop';
  if (/\b(verse|groove)\b/.test(name)) return 'groove';
  if (/\b(lift|build|riser)\b/.test(name)) return 'build';
  if (/\b(bridge|break|interlude)\b/.test(name)) return 'breakdown';
  if (/\b(intro|opening|prelude)\b/.test(name)) return 'intro';
  if (/\b(outro|afterglow)\b/.test(name)) return 'outro';
  if (/\b(finale|climax)\b/.test(name)) return 'finale';
  return 'other';
}
export function arcEnd(s: Show, i: number) {
  return s.cues[i + 1]?.time ?? s.duration;
}
export const arcScopes = {
  one: 'This cue',
  all: 'Whole song',
  range: 'Cue range',
  same: 'Same section',
  peaks: 'Drops & finales',
  builds: 'Builds',
  quiet: 'Breaks & pauses',
  returns: 'Related phrases',
};
export type ArcScope = keyof typeof arcScopes;
export function arcTargets(
  s: Show,
  meters: ArcEvidence[],
  at: number,
  scope: ArcScope,
  first = at,
  last = at,
) {
  if (!s.cues[at]) throw Error('Select an existing cue.');
  if (scope === 'one') return [at];
  if (
    scope === 'range' &&
    (!Number.isInteger(first) ||
      !Number.isInteger(last) ||
      first > last ||
      first < 0 ||
      last >= s.cues.length)
  )
    throw Error('Choose a starting cue and an ending cue in order.');
  const key = sectionOf(s.cues[at]);
  const family = (i: number) => {
    while (Number.isInteger(meters[i]?.repeat) && meters[i].repeat! >= 0 && meters[i].repeat! < i)
      i = meters[i].repeat!;
    return i;
  };
  const start = family(at),
    phrase = s.cues[at].phraseFamily;
  return s.cues.flatMap((cue, i) => {
    const tag = sectionOf(cue);
    const match =
      scope === 'range'
        ? i >= first && i <= last
        : scope === 'same'
          ? tag !== 'other' && tag === key
          : scope === 'peaks'
            ? tag === 'drop' || tag === 'finale'
            : scope === 'builds'
              ? tag === 'build'
              : scope === 'quiet'
                ? tag === 'breakdown' || tag === 'suspense'
                : scope === 'returns'
                  ? family(i) === start || (phrase !== undefined && cue.phraseFamily === phrase)
                  : scope === 'all';
    return match ? [i] : [];
  });
}
export function equalArc(a?: ArcLook, b?: ArcLook) {
  const x = a ?? neutralArc(),
    y = b ?? neutralArc();
  return (
    x.level === y.level &&
    x.motion === y.motion &&
    x.width === y.width &&
    x.palette === y.palette &&
    x.shape === y.shape &&
    !!x.locked === !!y.locked &&
    x.reason === y.reason
  );
}
export function changeArc(
  s: Show,
  targets: number[],
  edit: (a: ArcLook, i: number) => ArcLook | undefined,
  locking = false,
) {
  if (!targets.length) throw Error('No matching cues in this selection.');
  const cues = s.cues.slice();
  let changed = false,
    editable = 0;
  for (const i of new Set(targets)) {
    const cue = cues[i];
    if (!cue) throw Error('Select an existing cue.');
    if (!locking && cue.arc?.locked) continue;
    editable++;
    const arc = edit({ ...arcOf(cue) }, i);
    if (arc) validateArc(arc);
    if (!locking && arc?.locked) throw Error('Use Lock to protect a cue.');
    if (equalArc(arc, cue.arc)) continue;
    const next = { ...cue };
    if (equalArc(arc, undefined)) delete next.arc;
    else next.arc = arc;
    cues[i] = next;
    changed = true;
  }
  if (!editable) throw Error('All matching cues are locked. Choose Unlock to edit them.');
  return changed ? { ...s, cues } : s;
}
export function setLocks(s: Show, ids: number[], lock: boolean) {
  return changeArc(
    s,
    ids,
    (a) => {
      if (lock) a.locked = true;
      else delete a.locked;
      return a;
    },
    true,
  );
}
export function alterArc(s: Show, ids: number[], patch: Partial<ArcLook>) {
  return changeArc(s, ids, (a) => {
    const next = { ...a, ...patch };
    if (!equalArc(a, next)) delete next.reason;
    return next;
  });
}
export function gradient(s: Show, ids: number[], key: Dimension, from: number, to: number) {
  const start = s.cues[ids[0]]?.time,
    span = s.cues[ids.at(-1)!]?.time - start;
  return changeArc(s, ids, (a, i) => {
    const v = percent(span ? from + ((to - from) * (s.cues[i].time - start)) / span : to);
    if (a[key] !== v) delete a.reason;
    a[key] = v;
    return a;
  });
}
export function composeArc(s: Show, meters: ArcEvidence[], ids: number[], style: ArcStyle) {
  const parts = s.cues.map(sectionOf),
    counts = new Map<Part, number>();
  const peak = parts.reduce((prev, p, i) => (p === 'drop' || p === 'finale' ? i : prev), -1),
    target = new Set(ids);
  const scores: ArcLook[] = [];
  for (const [i, cue] of s.cues.entries()) {
    const scene = parts[i],
      visit = counts.get(scene) ?? 0;
    counts.set(scene, visit + 1);
    const e = meters[i];
    if (!e) throw Error('Song analysis incomplete.');
    const beatLength = ((arcEnd(s, i) - cue.time) * s.bpm) / 60;
    const reprise = e.repeat === undefined ? undefined : scores[e.repeat]?.palette;
    scores.push(
      cue.arc?.locked || !target.has(i)
        ? arcOf(cue)
        : paintArc(style, e, {
            scene,
            index: i,
            total: parts.length,
            beatLength,
            visit,
            lastPeak: peak === i,
            reprise,
          }),
    );
  }
  return changeArc(s, ids, (_, i) => scores[i]);
}

export function arcRows(s: Show, meters: ArcEvidence[], ids: number[]) {
  return ids.map((i) => {
    const c = s.cues[i],
      x = arcOf(c);
    const { energy, bass, tone, attacks, rise, air, repeat } = meters[i];
    return {
      n: i + 1,
      start: c.time,
      end: arcEnd(s, i),
      section: sectionOf(c),
      energy,
      bass,
      tone,
      attacks,
      rise,
      air,
      ...(repeat !== undefined && repeat < i ? { repeat: repeat + 1 } : {}),
      level: x.level,
      motion: x.motion,
      width: x.width,
      palette: x.palette,
      shape: x.shape,
      locked: !!x.locked,
    };
  });
}
function context(s: Show, meters: ArcEvidence[], target: number[]) {
  const order = new Set<number>(target);
  const add = (i: number) => {
    if (order.size < 48 && i >= 0 && i < s.cues.length) order.add(i);
  };
  add(0);
  add(s.cues.length - 1);
  add(target[0] - 1);
  add(target.at(-1)! + 1);
  const parts = s.cues.map(sectionOf);
  for (const role of [
    'peaks',
    'build',
    'intro',
    'breakdown',
    'suspense',
    'outro',
    'groove',
    'finale',
  ] as const) {
    const matches = parts.map((p) => (role === 'peaks' ? p === 'drop' || p === 'finale' : p === role));
    const starts = matches.flatMap((yes, i) => (yes && !matches[i - 1] ? [i] : []));
    for (const i of [starts[0], starts[1], starts[2], starts.at(-1)]) if (i !== undefined) add(i);
  }
  for (const i of target) add(meters[i].repeat ?? -1);
  for (let n = 1; n < 10; n++) add(Math.floor((n * s.cues.length) / 10));
  for (const i of target) {
    add(i - 1);
    add(i + 1);
  }
  for (let i = 0; i < s.cues.length; i++)
    if (['drop', 'finale', 'build', 'suspense'].includes(sectionOf(s.cues[i]))) add(i);
  for (let i = 0; i < s.cues.length && order.size < 48; i++) add(i);
  return arcRows(
    s,
    meters,
    [...order].sort((a, b) => a - b),
  );
}
const plain = (v: unknown, n: number) =>
  typeof v === 'string' &&
  v.trim().length > 0 &&
  v.length <= n &&
  !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(v);
export function readProposals(input: unknown, targets: number[]) {
  const data = input as { title: string; story: string; looks: ({ n: number } & ArcLook)[] };
  if (
    !plain(data?.title, 96) ||
    !plain(data?.story, 360) ||
    !Array.isArray(data?.looks) ||
    data.looks.length !== targets.length
  )
    throw Error('Incomplete song arc. Nothing was applied.');
  const edits = new Map<number, ArcLook>();
  for (const row of data.looks) {
    if (!row || typeof row !== 'object') throw Error('Check the proposed cue.');
    const { n, ...value } = row;
    if (
      !Number.isInteger(n) ||
      !targets.includes(n - 1) ||
      edits.has(n - 1) ||
      Object.hasOwn(value, 'locked') ||
      !plain(value.reason, 160)
    )
      throw Error('The model changed the selection or omitted a reason. Try again.');
    validateArc(value);
    edits.set(n - 1, value);
  }
  return { title: data.title, story: data.story, edits };
}
// Large edits are staged in batches. The operator gets a single draft only
// after every target and value has passed validation.
export async function aiArc(
  s: Show,
  meters: ArcEvidence[],
  ids: number[],
  style: ArcStyle,
  brief: string,
  signal: AbortSignal,
  progress: (n: number, m: number) => void,
): Promise<ArcResult> {
  const targets = [...new Set(ids)].sort((a, b) => a - b).filter((i) => !s.cues[i].arc?.locked);
  if (!targets.length) throw Error('Choose at least one unlocked cue.');
  if (!brief.trim() || brief.length > 1600) throw Error('Describe the change in up to 1,600 characters.');
  let show = s,
    title = '',
    story = '';
  for (let i = 0; i < targets.length; i += 16) {
    signal.throwIfAborted();
    progress(i / 16 + 1, Math.ceil(targets.length / 16));
    const current = targets.slice(i, i + 16);
    const result = await localRequest(
      'direct',
      {
        task: 'arc',
        style,
        brief,
        bpm: s.bpm,
        duration: s.duration,
        cues: context(show, meters, current),
        ...(s.cues.length > 48 ? { sections: s.cues.map(sectionOf) } : {}),
        targets: current.map((n) => n + 1),
      },
      signal,
    );
    signal.throwIfAborted();
    const plan = readProposals(result, current);
    show = changeArc(show, current, (old, j) => {
      const result = plan.edits.get(j)!;
      return equalArc({ ...old, reason: result.reason }, result) ? old : result;
    });
    if (i === 0) {
      title = plan.title;
      story = plan.story;
    }
  }
  return { show, title, story };
}
export function writeArc(s: Show) {
  return JSON.stringify(
    {
      format: 'open-ambilight/arc/1',
      duration: s.duration,
      cues: s.cues.map((c) => ({ start: c.time, arc: c.arc ?? null })),
    },
    null,
    2,
  );
}
export function loadArc(s: Show, raw: string, ids: number[]) {
  if (raw.length > 1024 * 1024) throw Error('Use a Song arc file under 1 MiB.');
  const data = JSON.parse(raw);
  if (
    data?.format !== 'open-ambilight/arc/1' ||
    !Array.isArray(data.cues) ||
    s.cues.length !== data.cues.length ||
    data.duration !== s.duration
  )
    throw Error('This arc needs the same cue times and song length.');
  for (const [i, row] of data.cues.entries()) {
    if (!row || row.start !== s.cues[i].time) throw Error('Cue ' + (i + 1) + ' has a different start.');
    if (row.arc !== null) validateArc(row.arc);
  }
  return changeArc(s, ids, (a, i) => (a.locked ? a : (data.cues[i].arc ?? undefined)), true);
}
export function sheetArc(s: Show, meters: ArcEvidence[], mode: string) {
  const rows = arcRows(
    s,
    meters,
    s.cues.map((_, i) => i),
  );
  const csv = (v: string | number | boolean | undefined) =>
    typeof v !== 'string'
      ? String(v ?? '')
      : '"' + (/^(?:'|\s*[=+@＝＋－＠-]|\s*[\t\r\n])/u.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"';
  return (
    '\uFEFF' +
    [
      'Cue,Start seconds,End seconds,Section,Name,Light %,Motion %,Width %,Palette,Shape,Locked,Source,Energy,Bass,Air,Attacks,Tone,Rise,Related cue,Attack seconds,Music notes,Direction',
      ...rows.map(
        (
          {
            n,
            start,
            end,
            section,
            level,
            motion,
            width,
            palette,
            shape,
            locked,
            energy,
            bass,
            air,
            attacks,
            tone,
            rise,
            repeat,
          },
          i,
        ) =>
          [
            n,
            start,
            end,
            section,
            s.cues[i].name,
            level,
            motion,
            width,
            palette,
            shape,
            locked,
            meters[i].source ?? mode,
            energy,
            bass,
            air,
            attacks,
            tone,
            rise,
            repeat,
            meters[i].peak,
            meters[i].reason,
            s.cues[i].arc?.reason,
          ]
            .map(csv)
            .join(','),
      ),
    ].join('\r\n') +
    '\r\n'
  );
}
