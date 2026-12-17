import { keepLayerColor } from './arcColor';
import { scoreArc } from './programFields';
import { type Show, type Cue } from './model';
import type { ArcEvidence } from './arcMusic';
import { clearArcExplanation, neutralArc, validateArc, type ArcLook } from './arcLook';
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
  strongest: 'Strongest hit',
  builds: 'Builds',
  quiet: 'Breaks & pauses',
  returns: 'Related phrases',
};
export type ArcScope = keyof typeof arcScopes;
// Rank once across the whole song. Adjacent batches and partial selections
// must identify the same accent, even if its cue is locked or out of scope.
export function strongestHit(s: Show, meters: ArcEvidence[], climax = false) {
  const parts = s.cues.map(sectionOf);
  const finale = climax && parts.includes('finale');
  let winner = -1,
    best = -Infinity;
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] !== 'finale' && (finale || parts[i] !== 'drop')) continue;
    const e = meters[i];
    if (!e) continue;
    const weight = 4 * e.energy + 3 * e.bass + 2 * e.attacks + e.rise;
    if (weight >= best) {
      winner = i;
      best = weight;
    }
  }
  return winner;
}
export function locateAccents(s: Show, meters: ArcEvidence[], brief: string) {
  return brief.replace(
    /\b(?:the\s+)?(?:strongest|biggest|loudest|hardest|largest)\s+(drop|peak|hit|climax|finale)\b/gi,
    (_, word: string) => {
      const i = strongestHit(s, meters, /^(climax|finale)$/i.test(word));
      if (i < 0) throw Error('No drop or finale found. Choose a numbered cue for the accent.');
      return 'cue ' + (i + 1);
    },
  );
}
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
  if (scope === 'strongest') {
    const i = strongestHit(s, meters);
    return i < 0 ? [] : [i];
  }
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
    if (!equalArc(a, next)) clearArcExplanation(next);
    return next;
  });
}
export function gradient(s: Show, ids: number[], key: Dimension, from: number, to: number) {
  const start = s.cues[ids[0]]?.time,
    span = s.cues[ids.at(-1)!]?.time - start;
  return changeArc(s, ids, (a, i) => {
    const v = percent(span ? from + ((to - from) * (s.cues[i].time - start)) / span : to);
    if (a[key] !== v) clearArcExplanation(a);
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
  return changeArc(s, ids, (_, i) => scoreArc(s.cues[i],scores[i]));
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
export function arcContext(s: Show, meters: ArcEvidence[], target: number[], anchors: number[] = []) {
  const order = new Set<number>(target);
  const add = (i: number) => {
    if (order.size < 48 && i >= 0 && i < s.cues.length) order.add(i);
  };
  add(0);
  add(s.cues.length - 1);
  add(target[0] - 1);
  add(target.at(-1)! + 1);
  // Keep the actual source look in view even on long songs and sparse edits.
  for (const i of anchors) add(i);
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
  production?: {
    context: object;
    anchors?: (ids: number[]) => number[];
    contextFor?: (cues: ReturnType<typeof arcRows>, targets: number[]) => object;
    read: (response: unknown, ids: number[]) => void;
  },
): Promise<ArcResult> {
  const targets = [...new Set(ids)].sort((a, b) => a - b).filter((i) => !s.cues[i].arc?.locked);
  if (!targets.length) throw Error('Choose at least one unlocked cue.');
  if (!brief.trim() || brief.length > 1600) throw Error('Describe the change in up to 1,600 characters.');
  const direction = locateAccents(s, meters, brief);
  let show = s,
    title = '',
    story = '';
  for (let i = 0; i < targets.length; i += 16) {
    signal.throwIfAborted();
    progress(i / 16 + 1, Math.ceil(targets.length / 16));
    const current = targets.slice(i, i + 16);
    const rows = arcContext(show, meters, current, production?.anchors?.(current));
    const result = await localRequest(
      'direct',
      {
        task: 'arc',
        ...(production ? { production: production.contextFor?.(rows, current) ?? production.context } : {}),
        style,
        brief: direction,
        bpm: s.bpm,
        duration: s.duration,
        cues: rows,
        ...(s.cues.length > 48 ? { sections: s.cues.map(sectionOf) } : {}),
        targets: current.map((n) => n + 1),
      },
      signal,
    );
    signal.throwIfAborted();
    const plan = readProposals(result, current);
    production?.read(result,current);
    show = changeArc(show, current, (old, j) => {
      const result = scoreArc(show.cues[j],plan.edits.get(j)!);
      return equalArc({ ...old, reason: result.reason }, result) ? old : result;
    });
    if (i === 0) {
      title = plan.title;
      story = plan.story;
    }
  }
  return { show, title, story };
}
export function equalTreatment(a: Cue, b: Cue) {
  return (
    a === b ||
    (equalArc(a.arc, b.arc) &&
      a.layers.length === b.layers.length &&
      a.layers.every((layer, i) => !!layer.keepColor === !!b.layers[i].keepColor))
  );
}
export function layerTreatment(s: Show, edits: { i: number; j: number; keep: boolean }[]) {
  const cues = s.cues.slice();
  let changed = false;
  for (const { i, j, keep } of edits) {
    const c = cues[i];
    if (!c?.layers[j]) throw Error('Select an existing layer.');
    if (c.arc?.locked || !!c.layers[j].keepColor === keep) continue;
    if (c === s.cues[i]) cues[i] = { ...c, layers: c.layers.slice() };
    const l = { ...c.layers[j] };
    keepLayerColor(c, l, keep);
    cues[i].layers[j] = l;
    changed = true;
  }
  return changed ? { ...s, cues } : s;
}
export const maxArcBytes = 24 * 1024 * 1024;
export function writeArc(s: Show) {
  return JSON.stringify({
    format: 'open-ambilight/arc/1',
    duration: s.duration,
    layerColors: true,
    cues: s.cues.map((c) => ({
      start: c.time,
      arc: c.arc ?? null,
      ...(c.layers.some((l) => l.keepColor) ? { layers: c.layers.map((l) => [l.id, !!l.keepColor]) } : {}),
    })),
  });
}
export function loadArc(s: Show, raw: string, ids: number[]) {
  if (raw.length > maxArcBytes || new TextEncoder().encode(raw).length > maxArcBytes)
    throw Error('Use a Song arc file up to 24 MiB.');
  const data = JSON.parse(raw);
  if (
    data?.format !== 'open-ambilight/arc/1' ||
    !Array.isArray(data.cues) ||
    s.cues.length !== data.cues.length ||
    data.duration !== s.duration
  )
    throw Error('This arc needs the same cue times and song length.');
  if (data.layerColors !== undefined && data.layerColors !== true)
    throw Error('Invalid layer color settings.');
  const edits: { i: number; j: number; keep: boolean }[] = [];
  const selected = new Set(ids);
  for (const [i, row] of data.cues.entries()) {
    if (!row || row.start !== s.cues[i].time) throw Error('Cue ' + (i + 1) + ' has a different start.');
    if (row.arc !== null) validateArc(row.arc);
    if (row.layers !== undefined) {
      const layers = s.cues[i].layers;
      if (
        !data.layerColors ||
        !Array.isArray(row.layers) ||
        row.layers.length !== layers.length ||
        layers.some((l, j) => {
          const pair = row.layers[j];
          return (
            !Array.isArray(pair) || pair.length !== 2 || pair[0] !== l.id || typeof pair[1] !== 'boolean'
          );
        })
      )
        throw Error('Cue ' + (i + 1) + ' needs matching layer IDs and order for its color settings.');
    }
    // Old files changed only the arc. A new file can explicitly restore Follow arc.
    if (data.layerColors && selected.has(i))
      s.cues[i].layers.forEach((_, j) => edits.push({ i, j, keep: row.layers?.[j][1] ?? false }));
  }
  return changeArc(
    layerTreatment(s, edits),
    ids,
    (a, i) => (a.locked ? a : (data.cues[i].arc ?? undefined)),
    true,
  );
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
