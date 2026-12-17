import { arrange, exitFade, looks, nightMap, sceneAt, transitionAt, type Scene, type Score } from '../walls/score';
import { endOf } from '../walls/edl';
import { cueAt, type Show } from './model';
import { recordingHash, recordingLength } from './nightfallRecording';
import { bindWall, projectWall } from './projectWall';
import { inks } from './revision';
import type { Step } from './showPlan';
import { sectionOf } from './arcPlan';
import { planSteps } from './planSteps';

export function nightfallWall(show: Show) {
  return show.beatSha256 === recordingHash && show.duration === recordingLength;
}

// Never overwrite a detached edit with the default demonstration.
export function wallSource(show: Show): Score | undefined {
  if (show.wallScore) return projectWall(show);
  if (nightfallWall(show))
    return { format: 'open-ambilight/walls-1', scenes: arrange(), mix: 0, mask: 0, mesh: false };
}

export function wallShots(show: Show) {
  const source = wallSource(show);
  if (!source)
    throw Error(
      show.wallScore
        ? 'The saved wall belongs to a different recording or duration. Restore its music before editing.'
        : 'Open a matching wall score first, or start with the Nightfall recording.',
    );
  return source;
}

const generators = looks.map((name) => name.toLowerCase().replaceAll(' ', '-'));
const syntax = 'Try “wall 3 look crown colors teal amber gain 80 speed 125 transition cut”.';
const color = (value: string) =>
  Object.hasOwn(inks, value) ? inks[value] : /^#[0-9a-f]{6}$/i.test(value) ? value : undefined;

type Patch = Partial<
  Pick<
    Scene,
    'look' | 'ink' | 'flare' | 'gain' | 'speed' | 'detail' | 'amount' | 'transition' | 'reverse' | 'pinned'
  >
>;
function readPatch(words: string[]): Patch {
  const patch: Patch = {};
  function set<K extends keyof Patch>(key: K, value: Patch[K]) {
    if (key in patch) throw Error('Give each wall setting once.');
    patch[key] = value;
  }
  if (!words.length) throw Error(syntax);
  while (words.length) {
    const key = words.shift()!;
    if (key === 'unpin' || key === 'release')
      throw Error('Unpin a wall shot by hand in the wall editor before redrafting it.');
    if (key === 'pin') set('pinned', true);
    else if (key === 'reverse' || key === 'forward') set('reverse', key === 'reverse');
    else if (key === 'look') {
      const look = generators.indexOf(words.shift()!);
      if (look < 0) throw Error('Choose a wall generator such as Vault, Crown or Gold-dust.');
      set('look', look);
    } else if (key === 'colors') {
      const ink = color(words.shift()!);
      const flare = color(words.shift()!);
      if (!ink || !flare) throw Error('Give two wall colors as names or six-digit hex values.');
      set('ink', ink);
      set('flare', flare);
    } else if (key === 'transition') {
      const type = words.shift();
      if (type !== 'cut' && type !== 'dip' && type !== 'hit' && type !== 'auto')
        throw Error('Choose cut, dip, hit or auto for the transition.');
      set('transition', type === 'auto' ? undefined : type);
    } else if (['gain', 'speed', 'motion', 'detail', 'response'].includes(key)) {
      const field =
        key === 'motion' ? 'speed' : key === 'response' ? 'amount' : (key as 'detail' | 'gain' | 'speed');
      const raw = words.shift() ?? '';
      const max = field === 'speed' ? 200 : 100;
      if (!/^\d{1,3}%?$/.test(raw) || parseInt(raw) > max)
        throw Error('Use a wall ' + key + ' of 0–' + max + '%.');
      set(field, parseInt(raw));
    } else throw Error(syntax);
  }
  return patch;
}

function range(cuts: Scene[], value: string) {
  const match = /^([1-9]\d{0,2})(?:-([1-9]\d{0,2}))?$/.exec(value);
  if (!match) throw Error('Choose a shot such as 3, 2-4 or current.');
  const from = Number(match[1]),
    to = Number(match[2] ?? match[1]);
  if (from > to || to > cuts.length) throw Error('Choose wall shots from 1 to ' + cuts.length + '.');
  return Array.from({ length: to - from + 1 }, (_, n) => from - 1 + n);
}

const reversed = (s: Scene) => s.reverse ?? s.name === 'Firebreak';
export function wallMoment(show: Show, score: Score, i: number) {
  const time = score.scenes[i].time;
  const end = score.scenes[i + 1]?.time ?? show.duration;
  const previewTime = time + Math.min(0.85, (end - time) / 2);
  return { previewTime, cueIndex: cueAt(show.cues, previewTime) };
}

// The edit scope is a shot, not a lighting cue. A shot may cross many cues.
// Work on a detached score and only attach it once the entire range passes.
export function wallCommand(show: Show, cueIndex: number, line: string): Step | undefined {
  if (!/^wall\b/i.test(line)) return;
  const source = wallShots(show);
  const [, address, ...words] = line.toLowerCase().trim().split(/\s+/);
  const ids =
    address === 'current'
      ? [sceneAt(source.scenes, show.cues[cueIndex].time)]
      : range(source.scenes, address);
  const patch = readPatch(words);
  const score = { ...source, scenes: source.scenes.slice() };
  let previousExit = false;
  for (const i of ids) {
    const original = source.scenes[i];
    if (original.pinned)
      throw Error('Wall shot ' + (i + 1) + ' is pinned. Release it in the wall editor first.');
    const next = { ...original, ...patch };
    const prev = source.scenes[i - 1];
    if (prev && exitFade(prev, original) !== exitFade(prev, next)) {
      if (prev.pinned)
        throw Error('That would change the ending of pinned wall shot ' + i + '. Keep its fade.');
      previousExit = true;
    }
    score.scenes[i] = next;
  }
  const start = ids[0];
  const cut = score.scenes[start];
  const moment = wallMoment(show, score, start);
  const detail = [
    cut.time.toFixed(3) + ' s',
    ...(ids.length === 1
      ? [looks[cut.look], cut.gain + '% gain', cut.speed + '% motion']
      : [ids.length + ' shots']),
    ...(previousExit ? ['Changes the preceding fade'] : []),
    ...(ids.some((i) => score.scenes[i].slot) ? ['Generator behind offline media'] : []),
    'Stage preview only',
  ].join(' · ');
  show.wallScore = bindWall(show, score);
  return {
    title: 'Wall ' + (ids.length === 1 ? 'shot ' + (start + 1) : 'shots ' + address),
    detail,
    ...moment,
    freezePreview: true,
  };
}

export function wallReview(base: Show, next: Show) {
  if (!base.wallScore && !next.wallScore) return [];
  const before = wallSource(base);
  const after = projectWall(next);
  if (!after) return [];
  return after.scenes.flatMap((cut, i) => {
    // A section edit may insert cuts. Compare against the shot playing at
    // this instant, including when a split returns to its original source.
    const j = before ? sceneAt(before.scenes, cut.time) : i;
    const old = before?.scenes[j];
    const fields: { label: string; before: string; after: string }[] = [];
    function add(label: string, a: string | undefined, b: string) {
      if (a !== b) fields.push({ label, before: a ?? '—', after: b });
    }
    const split = old && old.time !== cut.time;
    if (before && old) {
      const span = (start: number, end: number) => start.toFixed(3) + '–' + end.toFixed(3) + ' s';
      add('Shot range', span(old.time, endOf(before.scenes, j, base.duration)),
        span(cut.time, endOf(after.scenes, i, next.duration)));
      if (split) add('Source in', (old.inPoint ?? 0).toFixed(3) + ' s', (cut.inPoint ?? 0).toFixed(3) + ' s');
    }
    add('Generator', old && looks[old.look], looks[cut.look]);
    const pair = (s: Scene) => s.ink + ' ' + s.flare;
    add('Colors', old && pair(old), pair(cut));
    const labels = { gain: 'Gain', speed: 'Motion', amount: 'Music response', detail: 'Detail' };
    for (const k of Object.keys(labels) as (keyof typeof labels)[])
      add(labels[k], old && old[k] + '%', cut[k] + '%');
    if (split) add('Transition', 'Continuous', transitionAt(cut, i));
    else if (!old || j === i || old.transition || transitionAt(old, j) !== transitionAt(cut, i))
      add('Transition', old?.transition ?? 'Auto', cut.transition ?? 'Auto');
    const direction = (s: Scene) => (reversed(s) ? 'Reverse' : 'Forward');
    add('Direction', old && direction(old), direction(cut));
    add('Pinned', old?.pinned ? 'Yes' : 'No', cut.pinned ? 'Yes' : 'No');
    if (!split && i && old && before?.scenes[j - 1]) {
      const ms = (v: number) => Math.round(v * 1000) + ' ms';
      add(
        'Fade out of shot ' + i,
        ms(exitFade(before.scenes[j - 1], old)),
        ms(exitFade(after.scenes[i - 1], cut)),
      );
    }
    if (!fields.length) return [];
    const { cueIndex: cue, previewTime } = wallMoment(next, after, i);
    return [
      {
        type: 'wall' as const,
        name: 'Wall shot ' + (i + 1) + ' · ' + cut.time.toFixed(3) + ' s',
        fields,
        cue,
        previewTime,
      },
    ];
  });
}

export function wallStatus(show: Show) {
  if (!show.wallScore) return;
  return (projectWall(show) ? 'Saved' : 'Detached') + ' · ' + show.wallScore.score.scenes.length + ' shots';
}

export function guardWall(before: Show, next: Show) {
  const locks = before.wallScore?.mapping;
  if (locks?.length) {
    // Assistant drafts may move or mute panels. Keep a dormant lock from
    // attaching to an unrelated new fixture and leave remapping to CAD review.
    const panels = (s: Show) => new Set(s.fixtures.filter((f) => f.kind === 'matrix').map((f) => f.id));
    const left = panels(before), right = panels(next);
    if (
      locks.some(({ id }) => left.has(id) !== right.has(id)) ||
      JSON.stringify(locks) !== JSON.stringify(next.wallScore?.mapping) ||
      (projectWall(before) && !projectWall(next))
    )
      throw Error('That would change or detach locked video wall cabinets. Review the cabinet layout first.');
  }
  const protectedShots = before.wallScore?.score.scenes.some((c) => c.pinned);
  if (protectedShots && (!next.wallScore || (projectWall(before) && !projectWall(next))))
    throw Error(
      'That would remove or detach a pinned wall shot. Change the project in the wall editor first.',
    );
  if (
    next.wallScore &&
    !projectWall(next) &&
    JSON.stringify(before.wallScore) !== JSON.stringify(next.wallScore)
  )
    throw Error(
      'A wall edit would be detached. Keep the linked recording and duration for the whole draft.',
    );
}

export function wallExamples(show: Show, cue: number) {
  const score = wallSource(show);
  if (!score) return [];
  const { scenes } = score;
  let i = sceneAt(scenes, show.cues[cue].time);
  if (scenes[i].pinned) i = scenes.findIndex((s) => !s.pinned);
  if (i < 0) return [];
  const prefix = 'wall ' + (i + 1) + ' ';
  const s = scenes[i];
  const options = [
    ['Amber horizon', 'look umbra colors indigo amber speed 40 gain 70'],
    ['Electric crown', 'look crown colors violet cyan speed 125 response 80'],
    ['Twin pulses', 'look duplex colors teal rose detail 55 reverse'],
    ['Hold this shot', 'pin'],
  ];
  const examples = options.flatMap(([label, edit]) => {
    const next = { ...s, ...readPatch(edit.split(' ')) };
    if (scenes[i - 1]?.pinned && exitFade(scenes[i - 1], s) !== exitFade(scenes[i - 1], next)) return [];
    if (JSON.stringify(s) === JSON.stringify(next)) return [];
    return [[label + ' · ' + (i + 1), prefix + edit]];
  });
  return examples;
}

// Musical selectors use the shot at the section entrance. Never silently
// select the whole score when a section is absent or ambiguous.
export function wallAddress(show: Show, cue: number, text: string, shotIndex?: number) {
  const { scenes } = wallShots(show);
  const at = shotIndex ?? sceneAt(scenes, show.cues[cue].time);
  if (!Number.isInteger(at) || !scenes[at]) throw Error('Choose an existing wall shot.');
  const address = /\b(?:shots?|cuts?)\s+#?(\d+(?:\s*(?:-|through|to)\s*\d+)?)\b/.exec(text);
  const whole = /\b(?:all (?:wall )?(?:shots|cuts)|(?:whole|entire) (?:score|wall|song|show))\b/.exec(text);
  // A full-song direction can describe several sections, e.g. "whole song,
  // build to gold then repeat the opening". Do not treat those as addresses.
  const section =
    /\b(?:(first|second|third|last|final) )?(opening|intro|groove|drop|build|peak|break|breakdown|finale|outro)\b/.exec(
      text,
    );
  if (address && whole) throw Error('Choose one wall shot range or musical entrance at a time.');
  if (address) {
    const ids = range(scenes, address[1].replace(/\s*(?:through|to|-)\s*/, '-'));
    return { ids, rest: text.replace(address[0], ' ') };
  }
  if (whole) return { ids: scenes.map((_, i) => i), rest: text.replace(whole[0], ' ') };
  if (!section) return { ids: [at], rest: text.replace(/\b(?:current|this) (?:shot|cut)\b/, ' ') };
  const part = section[2];
  const target =
    part === 'opening' ? 'intro' : part === 'break' ? 'breakdown' : part === 'peak' ? 'drop' : part;
  const moments = nightfallWall(show)
    ? nightMap.moments
    : show.cues.map((c) => ({ time: c.time, scene: sectionOf(c) }));
  const hits = moments.filter((m, i) => m.scene === target && moments[i - 1]?.scene !== target);
  if (hits.length > 1 && !section[1])
    throw Error('Name a wall entrance such as first drop, second drop or last drop.');
  const n =
    section[1] === 'second'
      ? 1
      : section[1] === 'third'
        ? 2
        : ['final', 'last'].includes(section[1])
          ? hits.length - 1
          : 0;
  if (!hits[n]) throw Error('No matching musical entrance. Choose a shot number instead.');
  return { ids: [sceneAt(scenes, hits[n].time)], rest: text.replace(section[0], ' ') };
}

const addressed = /\b(?:video wall|wall (?:shots?|cuts?|score|generator|look|current|\d+))\b/i;
export const wantsWall = (text: string) => addressed.test(text);
export const wallWords = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[–—]/g, '-')
    .replace(/[.!?]$/, '')
    .replace(/\s+/g, ' ')
    .replace(/\bwall\s+(\d+)/, 'wall shot $1');

// cue and optional shotIndex are zero-based. Resolve to fixed one-based steps
// before showing a draft, so a later playhead move cannot retarget the edit.
export function wallPhrase(show: Show, cue: number, text: string, shotIndex?: number) {
  const words = wallWords(text);
  if (shotIndex === undefined && !wantsWall(words)) return;
  const { ids, rest } = wallAddress(show, cue, words, shotIndex);
  const phrase = rest
    .replace(/\b(?:(?:video|led) )?wall\b/, ' ')
    .replace(/\bfade to hit\b/g, 'hit')
    .replace(
      /\b(?:please|make|set|give|use|change|turn|the|to|at|on|for|this|with|and|into|current)\b|,/g,
      ' ',
    )
    .replace(/\bgold dust\b/g, 'gold-dust')
    .replace(/\b(?:brightness|level)\b/g, 'gain')
    .replace(/\b(?:generator|pattern)\b/g, 'look')
    .replace(/\bmusic response\b/g, 'response')
    .replace(/\b(?:still|static)\b/g, 'speed 0 response 0')
    .replace(/\b(?:in )?reverse motion\b/g, 'reverse')
    .replace(/\s+/g, ' ')
    .trim();
  if (/\b(?:unpin|release)\b/.test(phrase)) throw Error('Release the pin by hand in the wall editor.');
  const tokens = phrase.split(' ');
  const args: string[] = [];
  for (let j = 0; j < tokens.length; j++) {
    const token = tokens[j];
    const scalar = /^(?:gain|speed|motion|response|detail)$/;
    if (/^\d{1,3}%?$/.test(token) && scalar.test(tokens[j + 1]) && !scalar.test(args.at(-1) ?? '')) {
      args.push(tokens[++j], token);
      continue;
    }
    if (generators.includes(token) && tokens[j - 1] !== 'look') args.push('look');
    if (color(token) && color(tokens[j + 1]) && tokens[j - 1] !== 'colors') args.push('colors');
    if (['cut', 'dip', 'hit'].includes(token) && tokens[j - 1] !== 'transition') args.push('transition');
    args.push(token);
  }
  readPatch([...args]);
  const address = String(ids[0] + 1) + (ids.length > 1 ? '-' + (ids.at(-1)! + 1) : '');
  return planSteps(['wall', address, ...args].join(' '))[0];
}
