import { looks, sceneAt, type Scene } from '../walls/score';
import { visibleColors } from './arcColor';
import { leadOf } from './figures';
import { harmony, hue } from './harmony';
import { clamp, cueAt, type Show } from './model';
import { hasMatrix } from './pixelLook';
import { fieldKept } from './programFields';
import { bindWall } from './projectWall';
import type { Style } from './scoreOrigin';
import type { Passage, SectionRow } from './sectionScore';
import { spliceWall } from './sectionSplice';
import { trackingAt } from './tracking';
import { wallSource } from './wallCommands';

// IDs in section commands are stable. Keep new generators at the end, as in LOOK reels.
const names = looks.map((s) => s.toLowerCase().replaceAll(' ', '-'));
export const wallTokens = ['keep', 'follow', 'contrast', 'rest', ...names];
export const wallMenu: Record<string, string> = {
  keep: 'Keep current picture',
  follow: 'Follow stage colors',
  contrast: 'Complement stage colors',
  rest: 'Rest · zero generator gain',
  ...Object.fromEntries(names.map((key, i) => [key, looks[i]])),
};
export const wallLabel = (s: string) =>
  (({ follow: 'Follow', contrast: 'Contrast', rest: 'Rest' }) as Record<string, string>)[s] ?? wallMenu[s];

export function sectionScreen(show: Show) {
  const score = wallSource(show);
  const panels = show.fixtures.filter((f) => f.kind === 'matrix');
  const arena = !panels.length && show.fixtures.length === 48 && show.fixtures[0]?.id === 'night-arena-1';
  const surface = arena || panels.some((f) => f.enabled && !('projection' in f && f.projection));
  const reason = !surface
    ? 'No active video surface'
    : !score
      ? show.wallScore
        ? 'Relink the wall recording'
        : 'Create a track in Video wall first'
      : panels.some((f) => f.pixelFeed !== undefined)
        ? 'Matrix routing owns the screen'
        : !show.master
          ? 'Master is down'
          : undefined;
  const ids = new Set(panels.map((f) => f.id));
  const locked = show.cues.map((c, i) => {
    if (reason) return reason;
    if (c.arc?.locked || fieldKept(c, 'layers')) return 'Locked cue';
    if (c.videoCall || fieldKept(c, 'videoCall')) return 'Reserved for video';
    if (
      c.arc?.level === 0 ||
      c.balance?.all?.gain === 0 ||
      c.balance?.pixels?.gain === 0 ||
      c.balance?.matrix?.gain === 0 ||
      !c.layers.some((l) => l.enabled && l.level > 0)
    )
      return 'Dark cue';
    if (hasMatrix(c)) return 'Matrix program';
    if (c.fade && hasMatrix(show.cues[i - 1])) return 'Matrix crossfade';
    const state = ids.size && trackingAt(show.cues, c);
    if (state && [...state.keys()].some((id) => ids.has(id))) return 'Tracked matrix';
  });
  return { score, surface, reason, locked };
}

type Screen = ReturnType<typeof sectionScreen>;
export function wallWindow(screen: Screen, show: Show, row: SectionRow) {
  const { score, reason, locked } = screen;
  const holds = new Set<string>();
  let first: number | undefined;
  if (score && !reason) {
    const cuts = score.scenes;
    for (let i = row.first; i < row.end; i++) {
      const from = show.cues[i].time,
        to = show.cues[i + 1]?.time ?? show.duration;
      for (let j = sceneAt(cuts, from); j < cuts.length && cuts[j].time < to - 1e-9; j++) {
        const cut = cuts[j];
        const held =
          locked[i] ??
          (cut.pinned
            ? 'Pinned shot'
            : cut.slot
              ? 'Media slot'
              : cut.laser && cut.laser !== 'score' && cut.laser !== 'off'
                ? 'Laser override'
                : undefined);
        if (held) holds.add(held);
        else first ??= Math.max(cut.time, from);
      }
    }
  }
  return { first, reason: reason ?? [...holds].join(' · ') };
}

// Let the rig carry accents. Preserve a slow, legible figure through a vocal line.
// Reprise an opening shape at the close, with changing density on each release.
const motifs: Record<Style, [number, number, number]> = {
  prism: [12, 13, 15],
  inferno: [4, 10, 9],
  nocturne: [0, 13, 4],
  chrome: [7, 14, 10],
  lagoon: [5, 8, 3],
  candy: [6, 11, 15],
  velvet: [6, 2, 12],
  ice: [5, 12, 8],
};
export function wallSuggestion(row: SectionRow) {
  if (row.scenes.includes('suspense') && row.scenes.length === 1) return 'rest';
  return row.scenes.some((s) => s === 'drop' || s === 'finale') ? 'contrast' : 'follow';
}

function treatment(show: Show, row: SectionRow, p: Passage, visit: number, source: Scene, at: number) {
  if (p.wall === 'rest') return { gain: 0 };
  const cue = show.cues[cueAt(show.cues, at)];
  const layer = cue.layers[leadOf(cue)];
  const colors = visibleColors(cue, layer);
  const ink = colors.find((c) => c !== '#000000') ?? colors[0];
  const flare = colors.findLast((c) => c !== ink && c !== '#000000') ?? ink;
  const pair = p.wall === 'contrast' ? harmony(hue(ink), 'split').slice(1) : [ink, flare];
  const [drums, bass, vocals, melody] = row.stems ?? [row.energy, row.bass, 0, 0];
  const vocal = vocals > Math.max(12, drums, bass);
  const release = row.scenes.some((s) => s === 'drop' || s === 'finale');
  const quiet = vocal || row.scenes.some((s) => ['intro', 'outro', 'breakdown'].includes(s));
  const start = row.scenes.includes('build');
  const style = p.style === 'keep' ? (cue.scoreOrigin?.style ?? 'prism') : p.style;
  const pick = names.indexOf(p.wall!);
  const look = pick >= 0 ? pick : motifs[style][release ? 1 + (visit % 2) : start ? 2 : 0];
  const pct = (n: number) => Math.round(100 * clamp(n / 100));
  const gain = pct(quiet ? 24 + row.energy * 0.21 : release ? 40 + bass * 0.36 : 33 + row.energy * 0.29);
  return {
    look,
    ink: pair[0],
    flare: pair[1],
    gain,
    speed: quiet ? 25 : release && drums >= 65 ? 100 : start || release ? 75 : 50,
    detail: pct(24 + 0.28 * melody + 0.19 * drums + 0.1 * row.energy),
    amount: pct((quiet ? 16 : 32) + 0.34 * bass + 0.24 * drums),
    reverse: release ? !!(visit % 2) : (source.reverse ?? source.name === 'Firebreak'),
  };
}

export function scoreWall(
  show: Show,
  parts: Passage[],
  rows: SectionRow[],
  exclude?: ReadonlySet<number>,
  before?: Screen['locked'],
) {
  const { score, reason, locked } = sectionScreen(show);
  if (!score || reason) throw Error(reason ?? 'Choose a linked wall track.');
  // Rebuilding the lighting can lift a blackout or change matrix ownership.
  // Never use that change to grant new permission to edit the wall.
  if (before)
    before.forEach((hold, i) => {
      if (hold) locked[i] = hold;
    });
  const held = new Set<string>();
  const ranges: Parameters<typeof spliceWall>[2] = [];
  let visits = 0;
  for (const [n, row] of rows.entries()) {
    const visit = visits;
    if (row.scenes.some((s) => s === 'drop' || s === 'finale')) visits++;
    const p = parts[n];
    if (!p.wall) continue;
    // Avoid gratuitous edits at lighting cue boundaries. Start a new
    // fragment only on an actual gap, explicit hold or new direction.
    for (let i = row.first; i < row.end; ) {
      if (exclude?.has(i) || locked[i]) {
        held.add(exclude?.has(i) ? 'Original cue' : locked[i]!);
        i++;
        continue;
      }
      const from = show.cues[i].time;
      do {
        i++;
      } while (i < row.end && !locked[i] && !exclude?.has(i));
      ranges.push({
        from,
        to: show.cues[i]?.time ?? show.duration,
        pin: p.pinned,
        paint: (s) => treatment(show, row, p, visit, s, Math.max(from, s.time)),
      });
    }
  }
  const affected = new Set<number>();
  const result = spliceWall(score, show.duration, ranges, (from, to) => {
    for (let i = cueAt(show.cues, from); i < show.cues.length && show.cues[i].time < to; i++) affected.add(i);
  });
  const notes = [...held, ...new Set(result.skipped)];
  if (result.changed) show.wallScore = bindWall(show, result.score);
  return {
    changed: result.changed,
    affected: [...affected],
    detail: [
      result.changed + (result.changed === 1 ? ' wall shot edited' : ' wall shots edited'),
      ...notes,
    ].join(' · '),
  };
}
