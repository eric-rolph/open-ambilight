import { exitFade, looks, nightMap, sceneAt, type Scene } from '../walls/score';
import { arcColors, type ArcPalette } from './arcLook';
import { visibleColors } from './arcColor';
import { sectionOf } from './arcPlan';
import { localRequest } from './directorRequest';
import { leadOf } from './figures';
import { cueAt, type Show } from './model';
import { session } from './modelConnection';
import { maxSteps, planSteps } from './planSteps';
import { peakIn } from './stemStudy';
import { nightfallWall, wallAddress, wallCommand, wallShots, wallWords } from './wallCommands';

const palettes = [
  'keep',
  'stage',
  'ember',
  'glacier',
  'orchid',
  'citrus',
  'lagoon',
  'rose',
  'gold',
  'prism',
  'moon',
  'jade',
  'ultraviolet',
  'silver',
] as const;

type Treatment = {
  look: string;
  palette: (typeof palettes)[number];
  speed: number;
  gain: number;
  transition: 'keep' | 'cut' | 'dip' | 'hit';
};
type Anchor = Partial<Pick<Treatment, 'look' | 'palette'>>;

// Specific opening and ending choices often drift across a long generation.
// Treat simple, affirmative instructions as operator constraints. Resolve
// first/last against the addressed shots BEFORE skipping any pinned rows.
// Leave negation, alternatives and less literal imagery to the model.
function anchorChoices(show: Show, scenes: Scene[], brief: string, ids: number[]) {
  const anchors = new Map<number, Anchor>();
  if (ids.length < 2) return anchors;
  const text = wallWords(brief);
  const colors = new Map<string, Treatment['palette']>([
    ...palettes.filter((p) => p !== 'keep').map((p) => [p, p] as [string, Treatment['palette']]),
    ['golden', 'gold'],
    ['warm', 'gold'],
    ['teal', 'lagoon'],
    ['blue', 'glacier'],
  ]);
  const generators = new Map(looks.map((name) => [name.toLowerCase(), name]));
  generators.set('horizon', 'Umbra');
  generators.set('veil', 'Silk');
  const first = /^(?:open|begin|start)(?: with| in| on)? (?:a |an )?(.+)$/;
  const last = /^(?:end|finish|close)(?: with| in| on)? (?:a |an )?(.+)$/;
  const suffix =
    /^(?:return to |a |an )?(.+) (?:at|on|for) (?:the )?(opening|beginning|end|ending|(?:first |second |third |last |all )?(?:drops?|builds?|breakdowns?|finale))$/;
  const moments = nightfallWall(show)
    ? nightMap.moments
    : show.cues.map((c) => ({ time: c.time, scene: sectionOf(c) }));
  function entrances(key: string | undefined) {
    if (!key || ['end', 'ending'].includes(key)) return [ids.at(-1)!];
    if (['opening', 'beginning'].includes(key)) return [ids[0]];
    const words = key.split(' ');
    const role = words.at(-1)!.replace(/s$/, '');
    const matches = moments
      .filter((m, i) => m.scene === role && moments[i - 1]?.scene !== role)
      .map((m) => sceneAt(scenes, m.time));
    const ordinal = ['first', 'second', 'third'].indexOf(words[0]);
    if (ordinal >= 0) return [matches[ordinal]];
    return words[0] === 'last' ? [matches.at(-1)!] : matches;
  }
  const anchored = new Set<number>();
  for (const clause of text.split(/[,;.!]|\b(?:and|then)\b/)) {
    const words = clause.trim().replace(/^(?:the )?(?:whole|entire) song\s*[:\-]?\s*/, '');
    const match = words.match(first) ?? words.match(last) ?? words.match(suffix);
    if (!match) continue;
    const terms = match[1]
      .replace(/\bvault architecture\b/, 'vault')
      .replace(/\bgold dust\b/g, 'gold-dust')
      .split(' ')
      .map((w) => (w === 'gold-dust' ? 'gold dust' : w));
    if (terms.length > 2) continue;
    const result: Anchor = {};
    for (const term of terms) {
      if (generators.has(term)) result.look = generators.get(term);
      else if (colors.has(term)) result.palette = colors.get(term);
    }
    if (Object.keys(result).length !== terms.length) continue;
    for (const i of new Set(entrances(first.test(words) ? 'opening' : match[2]))) {
      if (!ids.includes(i)) continue;
      if (anchored.has(i)) {
        anchors.delete(i);
        continue;
      }
      anchored.add(i);
      anchors.set(i, result);
    }
  }
  return anchors;
}

function targetShots(show: Show, cue: number, brief: string, shotIndex?: number) {
  if (!brief.trim() || brief.length > 1600) throw Error('Give a wall direction of 1–1,600 characters.');
  const { scenes } = wallShots(show);
  const { ids } = wallAddress(show, cue, wallWords(brief), shotIndex);
  // Skip pinned shots on a broad pass. Never move to another shot when
  // the selected one is pinned. Decisions address immutable shot ordinals.
  const targets = ids.filter((i) => !scenes[i].pinned);
  if (!targets.length) throw Error('The requested wall shots are pinned. Release a pin by hand first.');
  if (targets.length > 512) throw Error('Use a wall score with up to 512 shots.');
  return { scenes, targets, ids };
}

export function wallRequestCount(show: Show, cue: number, brief: string, shotIndex?: number) {
  return Math.ceil(targetShots(show, cue, brief, shotIndex).targets.length / maxSteps);
}

function describe(show: Show, cue: number, brief: string, shotIndex?: number) {
  const { scenes, targets, ids } = targetShots(show, cue, brief, shotIndex);
  const anchors = anchorChoices(show, scenes, brief, ids);
  const measured = nightfallWall(show);
  const shots = targets.map((i) => {
    const s = scenes[i];
    const end = scenes[i + 1]?.time ?? show.duration;
    const layerCue = show.cues[cueAt(show.cues, s.time)];
    const layer = layerCue.layers[leadOf(layerCue)] ?? layerCue.layers[0];
    const lighting = visibleColors(layerCue, layer);
    const scene = measured
      ? nightMap.moments.findLast((m) => m.time <= s.time)!.scene
      : sectionOf(layerCue);
    const study = measured ? nightMap.study : undefined;
    const peaks = study
      ? [study.kick, study.bass, study.vocals, study.other].map((a) =>
          Math.round(100 * peakIn(a, s.time, end)),
        )
      : [];
    return {
      id: i,
      lighting,
      anchor: anchors.get(i),
      // Only approved fields. No scene names, notes, file paths, media, user IDs or hashes.
      data: [
        i + 1,
        Math.round(s.time * 1000),
        Math.round((end - s.time) * 1000),
        scene,
        looks[s.look],
        s.ink,
        s.flare,
        s.gain,
        s.speed,
        s.transition ?? 'auto',
        !!scenes[i - 1]?.pinned,
        lighting[0],
        lighting[2],
        peaks,
      ],
    };
  });
  const bpm = Math.round(show.bpm);
  return { shots, scenes, bpm };
}

type Selection = ReturnType<typeof describe>;
function contextFor(draft: Selection, start: number, previous?: Scene) {
  return (
    'Wall shots v1\n' +
    JSON.stringify({
      bpm: draft.bpm,
      shots: draft.shots.slice(start, start + maxSteps).map((s) => s.data),
      ...(draft.shots.length > maxSteps
        ? {
            sequence: [start, draft.shots.length],
            previous: previous
              ? [looks[previous.look], previous.ink, previous.flare, previous.gain, previous.speed]
              : [],
          }
        : {}),
    })
  );
}

const tooMany = 'Choose up to 24 editable shots or use the Video wall editor for the whole score.';
export function wallContext(show: Show, cue: number, brief: string, shotIndex?: number) {
  const draft = describe(show, cue, brief, shotIndex);
  if (draft.shots.length > maxSteps) throw Error(tooMany);
  return contextFor(draft, 0);
}

// A model supplies artistic choices. The host owns the edit scope, times,
// media, colors, pins and command compilation. Check the provider again even
// when the launcher confirms schema compliance.
function decision(value: unknown, s: Scene, prev: Scene | undefined, lighting: string[], anchor?: Anchor) {
  const bad = Error('The model returned an invalid wall choice. No edits were made.');
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).sort().join() !== 'gain,look,palette,speed,transition'
  )
    throw bad;
  const v = value as Treatment;
  const valid = (n: number, max: number) => Number.isInteger(n) && n >= -1 && n <= max;
  if (
    ![...looks, 'keep'].includes(v.look) ||
    !palettes.includes(v.palette) ||
    !['cut', 'dip', 'hit', 'keep'].includes(v.transition) ||
    !valid(v.speed, 200) ||
    !valid(v.gain, 100)
  )
    throw bad;
  const { look, palette, speed, gain, transition } = { ...v, ...anchor };
  const next = { ...s };
  if (look !== 'keep') next.look = looks.indexOf(look);
  if (transition !== 'keep') next.transition = transition;
  if (prev?.pinned && exitFade(prev, s) !== exitFade(prev, next)) {
    next.transition = s.transition;
    if (exitFade(prev, s) !== exitFade(prev, next)) next.look = s.look;
  }
  const fields: string[] = [];
  if (next.look !== s.look) fields.push('look ' + look.toLowerCase().replaceAll(' ', '-'));
  if (palette !== 'keep') {
    const pair =
      palette === 'stage'
        ? lighting
        : palette === 'silver'
          ? ['#465b87', '#90b2dd', '#f4f9ff']
          : arcColors(palette as ArcPalette)!;
    const ink = pair[0],
      flare = pair[2] === ink ? pair[1] : pair[2];
    if (ink !== s.ink || flare !== s.flare) fields.push('colors ' + ink + ' ' + flare);
  }
  if (gain !== -1 && gain !== s.gain) fields.push('gain ' + gain);
  if (speed !== -1 && speed !== s.speed) fields.push('speed ' + speed);
  if (next.transition !== s.transition) fields.push('transition ' + next.transition);
  return fields.join(' ');
}

// cue and optional shotIndex are both zero-based indices into the current draft.
export async function suggestWall(
  show: Show,
  cue: number,
  brief: string,
  signal: AbortSignal,
  shotIndex?: number,
) {
  signal.throwIfAborted();
  if (wallRequestCount(show, cue, brief, shotIndex) > 1) throw Error(tooMany);
  return planSteps(await suggestWallTrack(show, cue, brief, signal, shotIndex)).join('\n');
}

// Video wall can review a full 512-shot score as a single transaction.
// Batches run sequentially. Hold edits in a private draft through the final
// reply, including cancellation, stale selection and provider changes.
export async function suggestWallTrack(
  show: Show,
  cue: number,
  brief: string,
  signal: AbortSignal,
  shotIndex?: number,
  progress?: (done: number, total: number) => void,
) {
  signal.throwIfAborted();
  const draft = describe(show, cue, brief, shotIndex);
  const { shots, scenes } = draft;
  const total = Math.ceil(shots.length / maxSteps);
  const route = session();
  const current = () =>
    JSON.stringify([show.beatSha256, show.duration, show.wallScore, show.cues, show.bpm]);
  const snapshot = current();
  function check() {
    signal.throwIfAborted();
    if (route !== session()) throw Error('The AI connection changed. Request a fresh draft.');
    if (current() !== snapshot)
      throw Error('The wall changed while drafting. Review the new shots and try again.');
  }
  const working = { ...show };
  const edits: string[] = [];
  for (let batch = 0; batch < total; batch++) {
    progress?.(batch, total);
    check();
    const start = batch * maxSteps;
    const previous = start ? wallShots(working).scenes[shots[start - 1].id] : undefined;
    const context = contextFor(draft, start, previous);
    const group = shots.slice(start, start + maxSteps);
    const reply = await localRequest('direct', { task: 'plan', brief: brief.trim(), context }, signal);
    check();
    if (
      !reply ||
      Object.keys(reply).join() !== 'shots' ||
      !Array.isArray(reply.shots) ||
      reply.shots.length !== group.length
    )
      throw Error('The model must choose one treatment per editable wall shot.');
    for (const [i, { id, lighting, anchor }] of group.entries()) {
      const change = decision(reply.shots[i], scenes[id], scenes[id - 1], lighting, anchor);
      if (!change) continue;
      const line = 'wall ' + (id + 1) + ' ' + change;
      wallCommand(working, cue, line);
      edits.push(line);
    }
  }
  progress?.(total, total);
  check();
  if (!edits.length) throw Error('The proposed choices leave the wall unchanged. Try another direction.');
  return edits.join('\n');
}
