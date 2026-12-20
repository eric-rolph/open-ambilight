import { sectionPixelSurfaces, sectionPixelEligibility, scoreSectionPixels } from './sectionPixels';
import { scoreWall, sectionScreen, wallLabel, wallTokens, wallWindow } from './sectionWall';
import { leadOf } from './figures';
import { alterArc } from './arcPlan';
import { neutralArc } from './arcLook';
import { fieldKept } from './programFields';
import { layerPreserves, rebuildLayers } from './programming';
import { scoreAccents } from './accentScore';
import { scoreDynamics } from './songDynamics';
import { motifParts } from './motif';
import { inventory } from './equipment';
import type { Cue, Layer, Show } from './model';
import { section } from './revision';
import {
  activeRoles,
  initialDirection,
  musicScore,
  orchestrate,
  sceneNames,
  styles,
  type Style,
} from './score';
import type { Moment, Scene, SongMap } from './songScan';
import { peakIn } from './stemStudy';
import { recordingHash, recordingMap } from './nightfallRecording';

export type Treatment = Style | 'keep';
// Coordinates are inclusive one-based cue positions, never editable call numbers.
// Store every boundary (including Keep) so editing a saved command is lossless.
export type Passage = {
  end: number;
  style: Treatment;
  author?: 'local' | 'model';
  pinned?: true;
  pixels?: true;
  wall?: string;
  wallAuthor?: 'local' | 'model';
};
export const sectionLimit = 16;
export function isTreatment(key: unknown): key is Treatment {
  return typeof key === 'string' && (key === 'keep' || Object.hasOwn(styles, key));
}

export function readSectionStyles(reply: unknown, count: number): Treatment[] {
  if (
    Number.isInteger(count) &&
    count > 0 &&
    count <= sectionLimit &&
    reply &&
    typeof reply === 'object' &&
    Object.keys(reply).length === 1 &&
    'styles' in reply &&
    Object.hasOwn(reply, 'styles') &&
    Array.isArray(reply.styles) &&
    reply.styles.length === count &&
    Array.from(reply.styles).every(isTreatment)
  )
    return [...reply.styles];
  throw Error('Expected one lighting style per section. Your choices are unchanged.');
}

export function expandSections(parts: Passage[], count: number) {
  if (
    !Array.isArray(parts) ||
    !parts.length ||
    parts.length > sectionLimit ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 512
  )
    throw Error('Use 1–16 sections on a valid cue list.');
  const cues: Treatment[] = [];
  for (const part of parts) {
    if (
      !part ||
      !isTreatment(part.style) ||
      !Number.isInteger(part.end) ||
      part.end <= cues.length ||
      part.end > count ||
      ('author' in part && (part.style === 'keep' || !['local', 'model'].includes(part.author!))) ||
      ('pinned' in part && part.pinned !== true) ||
      ('pixels' in part && (part.pixels !== true || part.style === 'keep')) ||
      ('wall' in part && (wallTokens.indexOf(part.wall!) < 1 || !!part.pixels)) ||
      ('wallAuthor' in part && (!part.wall || !['local', 'model'].includes(part.wallAuthor!))) ||
      Object.keys(part).some(
        (k) => !['end', 'style', 'author', 'pinned', 'pixels', 'wall', 'wallAuthor'].includes(k),
      )
    )
      throw Error('Use increasing section ends and a supported style or keep.');
    while (cues.length < part.end) cues.push(part.style);
  }
  if (cues.length !== count) throw Error('The last section must end at cue position ' + count + '.');
  return cues;
}

export function sectionCommand(parts: Passage[], count: number) {
  expandSections(parts, count);
  // Keep the common hand-typed form. A version can carry one nibble per
  // passage for attribution, suggestion pins and optional pixel accompaniment.
  const flags = parts
    .map((p) =>
      (
        (p.author === 'local' ? 1 : p.author === 'model' ? 2 : 0) |
        (p.pinned ? 4 : 0) |
        (p.pixels ? 8 : 0)
      ).toString(16),
    )
    .join('');
  const suffix = /^0+$/.test(flags) ? '' : ' @' + flags;
  const prefix = 'rescore sections ';
  const full =
    prefix +
    parts
      .map(
        (p) =>
          p.end + ' ' + p.style + (p.wall ? '/' + p.wall + (p.wallAuthor ? ':' + p.wallAuthor : '') : ''),
      )
      .join(' ') +
    suffix;
  if (full.length <= 240) return full;
  if (!parts.some((p) => p.wall)) return prefix + parts.map((p) => p.end + p.style).join(' ') + suffix;
  // Keep all 16 passages in one editable command even on a 512-cue show.
  // One style ID, one wall ID and one wall attribution digit per section.
  return (
    prefix +
    parts
      .map(
        (p) =>
          p.end +
          '.' +
          styleIds.indexOf(p.style) +
          wallTokens.indexOf(p.wall ?? 'keep').toString(36) +
          (p.wallAuthor === 'local' ? 1 : p.wallAuthor === 'model' ? 2 : 0),
      )
      .join(' ') +
    ' @' +
    flags
  );
}

const styleIds = ['keep', 'prism', 'nocturne', 'inferno', 'chrome', 'lagoon', 'candy', 'velvet', 'ice'];

export function parseSections(line: string, count: number) {
  if (!/^rescore\s+sections\b/i.test(line)) return;
  const tokens = line.toLowerCase().split(/\s+/).slice(2);
  let flags = '';
  if (tokens.at(-1)?.startsWith('@')) {
    flags = tokens.pop()!.slice(1);
    if (!/^[01245689acde]{1,16}$/.test(flags)) throw Error('Invalid section options.');
    if (tokens.length === flags.length) {
      const compact = tokens.splice(0);
      for (const pair of compact) {
        const dense = /^([1-9]\d{0,2})\.([0-8])([0-9a-j])([012])$/.exec(pair);
        if (dense) {
          const id = parseInt(dense[3], 36);
          if (!id && dense[4] !== '0') throw Error('A held wall has no new direction.');
          tokens.push(
            dense[1],
            styleIds[+dense[2]] + (id ? '/' + wallTokens[id] + ['', ':local', ':model'][+dense[4]] : ''),
          );
          continue;
        }
        const match = /^([1-9]\d{0,2})([a-z]+)$/.exec(pair);
        if (!match) throw Error('Expected paired section ends and styles.');
        tokens.push(match[1], match[2]);
      }
    }
    if (tokens.length !== flags.length * 2) throw Error('Expected options for each section.');
  }
  const parts: Passage[] = [];
  for (let i = 0; i < tokens.length; i += 2) {
    const choice = /^([a-z]+)(?:\/([a-z-]+)(?::(local|model))?)?$/.exec(tokens[i + 1] ?? '');
    const style = choice?.[1];
    if (!/^[1-9]\d{0,2}$/.test(tokens[i]) || !isTreatment(style))
      throw Error('Give each section an ending cue position and a style. Try 2 velvet 8 prism.');
    const bits = parseInt(flags[i / 2] ?? '0', 16);
    const p: Passage = { end: Number(tokens[i]), style };
    if (choice?.[2]) p.wall = choice[2];
    if (choice?.[3]) p.wallAuthor = choice[3] as Passage['wallAuthor'];
    if (bits & 3) p.author = bits & 1 ? 'local' : 'model';
    if (bits & 4) p.pinned = true;
    if (bits & 8) p.pixels = true;
    parts.push(p);
  }
  expandSections(parts, count);
  return parts;
}

export function assignSuggestions(
  parts: Passage[],
  choices: Treatment[],
  source: 'model' | 'local',
): Passage[] {
  const styles = readSectionStyles({ styles: choices }, parts.length);
  return parts.map((p, i) => {
    if (p.pinned) return { ...p };
    const style = styles[i];
    if (style !== 'keep') return { ...p, style, author: source };
    const { pixels, author, ...rest } = p;
    return { ...rest, style };
  });
}

export function jointSuggestions(
  show: Show,
  parts: Passage[],
  rows: SectionRow[],
  reply: unknown,
  source: 'local' | 'model',
) {
  if (
    !reply ||
    typeof reply !== 'object' ||
    !('styles' in reply) ||
    !('wall' in reply) ||
    Object.keys(reply).length !== 2 ||
    !Array.isArray(reply.wall) ||
    reply.wall.length !== parts.length ||
    !Array.from(reply.wall).every((id) => typeof id === 'string' && wallTokens.includes(id))
  )
    throw Error('Expected one lighting and one wall choice for each section. Your draft is unchanged.');
  const wall = reply.wall;
  const screen = sectionScreen(show);
  const lighting = readSectionStyles({ styles: reply.styles }, parts.length);
  return assignSuggestions(
    parts,
    lighting.map((s, i) => (rows[i].editable === undefined ? 'keep' : s)),
    source,
  ).map((p, i): Passage => {
    if (p.pinned || p.pixels) return p;
    const { wall: previous, wallAuthor, ...rest } = p;
    if (wall[i] === 'keep' || wallWindow(screen, show, rows[i]).first === undefined) return rest;
    return { ...rest, wall: wall[i], wallAuthor: source };
  });
}

// Freeze the request scope before sending. A model can return a complete
// replacement array even when given explicit exceptions. The mask is never
// saved as an operator pin or applied to the unselected passages.
export function suggestionScope(parts: Passage[], selected: ReadonlySet<number>) {
  const editable = parts.map((p, i) => !p.pinned && selected.has(i));
  if (!editable.some(Boolean)) throw Error('Choose an unpinned section for suggestions.');
  return {
    request: parts.map((p, i): Passage => (editable[i] ? { ...p } : { ...p, pinned: true })),
    merge(picks: Passage[]) {
      if (parts.length !== picks.length || parts.some((p, i) => p.end !== picks[i]?.end))
        throw Error('Section boundaries changed. Ask again on the new timeline.');
      return parts.map((p, i) => ({ ...(editable[i] ? picks[i] : p) }));
    },
  };
}

// Group by recorded section identity, never by obsolete cue times alone.
// All sections start as Keep so reopening cannot regenerate an approved look.
export function resumeSections(show: Show, automatic: Passage[]): Passage[] {
  const history = show.cues.map((c) => c.scoreOrigin);
  const groups = history.map(
    (o) => o && JSON.stringify([o.section, o.from, o.to, o.author, o.style, o.analysis, o.pinned]),
  );
  const ends = new Set(automatic.map((p) => p.end));
  const parts: Passage[] = [];
  for (let i = 0; i < groups.length; i++) {
    if (i + 1 === groups.length || groups[i] !== groups[i + 1] || (!groups[i] && ends.has(i + 1))) {
      parts.push({ end: i + 1, style: 'keep', ...(history[i]?.pinned ? { pinned: true } : {}) });
    }
  }
  if (parts.length <= sectionLimit) return parts;
  // Imports and repeated partial edits can fragment a score. Hold an
  // entire automatic section if even one of its cues has a recorded pin.
  return automatic.map(({ end }, i) => ({
    end,
    style: 'keep',
    ...(history.slice(automatic[i - 1]?.end ?? 0, end).some((o) => o?.pinned) ? { pinned: true } : {}),
  }));
}

export function alignedMusic(show: Show, map?: SongMap) {
  if (
    map &&
    Math.abs(map.duration - show.duration) < 0.01 &&
    map.moments.length === show.cues.length &&
    show.cues.every((c, i) => Math.abs(c.time - map.moments[i].time) < 0.01) &&
    (!map.study || !show.beatSha256 || map.study.sha256 === show.beatSha256)
  )
    return map;
}

export function inferMoment(cue: Cue, i: number, all: Cue[]): Moment {
  const tag = section(cue) + ' ' + cue.name;
  const scene: Scene =
    (Object.keys(sceneNames) as Scene[]).find((key) =>
      new RegExp('\\b(' + key + '|' + sceneNames[key] + ')\\b', 'i').test(tag),
    ) ?? (/rise/i.test(tag) ? 'build' : i === 0 ? 'intro' : i === all.length - 1 ? 'finale' : 'groove');
  const energy = Math.max(0, ...cue.layers.map((l) => (l.enabled ? l.level : 0)));
  return {
    time: cue.time,
    scene,
    energy,
    brightness: energy,
    bass: energy * 0.7,
    motif: i,
    confidence: 0,
    reason: 'Cue arrangement',
  };
}

export function sectionMusic(show: Show, map?: SongMap) {
  return alignedMusic(show, map ?? (show.beatSha256 === recordingHash ? recordingMap() : undefined));
}

// Group contiguous scenes. Fold a short breath into its buildup before
// grouping short phrases. Keep the downbeat of each drop as long as possible.
export function groupSections(moments: Moment[], duration: number): Passage[] {
  const parts: Passage[] = [];
  const start = (i: number) => parts[i - 1]?.end ?? 0;
  for (const [i, m] of moments.entries()) {
    if (
      i &&
      (moments[i - 1].scene === m.scene || (m.scene === 'suspense' && moments[i - 1].scene === 'build'))
    )
      parts.at(-1)!.end++;
    else parts.push({ end: i + 1, style: 'keep' });
  }
  while (parts.length > sectionLimit) {
    let best = 0,
      cost = Infinity;
    for (let i = 0; i < parts.length - 1; i++) {
      const left = moments[start(i)],
        right = moments[parts[i].end];
      const span = (moments[parts[i + 1].end]?.time ?? duration) - left.time;
      const score = span + (['drop', 'finale', 'breakdown', 'outro'].includes(right.scene) ? duration : 0);
      if (score < cost) {
        cost = score;
        best = i;
      }
    }
    parts.splice(best, 1);
  }
  return parts;
}

const protectedStack = (cue: Cue) => cue.arc?.locked || fieldKept(cue, 'layers');

export function sectionData(show: Show, parts: Passage[], map?: SongMap) {
  expandSections(parts, show.cues.length);
  const music = alignedMusic(show, map);
  const moments = music?.moments ?? show.cues.map(inferMoment);
  return parts.map(({ end }, i) => {
    const first = parts[i - 1]?.end ?? 0;
    const list = moments.slice(first, end);
    const from = show.cues[first].time,
      to = show.cues[end]?.time ?? show.duration;
    const study = music?.study;
    const stems =
      study &&
      [study.drums, study.bass, study.vocals, study.other].map((a) => Math.round(100 * peakIn(a, from, to)));
    const scenes = [...new Set(list.map((m) => m.scene))];
    const peak = (key: 'energy' | 'bass') => Math.round(100 * Math.max(...list.map((m) => m[key])));
    const locked = show.cues.slice(first, end).filter(protectedStack).length;
    const energy = peak('energy'),
      bass = peak('bass');
    const hits = music?.hits?.filter((h) => h.time >= from && h.time < to).length;
    const firstOpen = show.cues.slice(first, end).findIndex((c) => !protectedStack(c));
    return {
      first,
      end,
      from,
      to,
      scenes,
      energy,
      bass,
      hits,
      locked,
      stems,
      title: scenes.map((s) => sceneNames[s]).join(' + '),
      editable: firstOpen < 0 ? undefined : first + firstOpen,
    };
  });
}
export type SectionRow = ReturnType<typeof sectionData>[number];

export function sectionContext(show: Show, parts: Passage[], map?: SongMap, together = false) {
  const rows = sectionData(show, parts, map);
  const rig = inventory(show.fixtures);
  const music = alignedMusic(show, map);
  const screen = together ? sectionScreen(show) : undefined;
  return [
    together ? 'Production sections v2' : 'Production sections v1',
    'Sections ' + rows.length,
    'Active fixture counts by mapped capability ' + JSON.stringify(rig.counts),
    'Groups ' + rig.byGroup.map((g) => g.role + ' ' + g.units).join(', '),
    show.bpm +
      ' BPM. ' +
      (music
        ? 'Aligned analysis. Peak energy and bass in percent. ' +
          (music.study ? 'Stem peaks in percent ordered drums, bass, vocals, other.' : 'No isolated stems.')
        : 'Estimated from cue tags and lighting levels. No aligned audio.'),
    ...rows.map((r, i) =>
      [
        String(i + 1),
        r.scenes.join('+'),
        parts[i].pinned ? 'fixed style ' + parts[i].style : '',
        !screen
          ? ''
          : parts[i].pinned
            ? 'fixed wall ' + (parts[i].wall ?? 'keep')
            : parts[i].pixels || wallWindow(screen, show, r).first === undefined
              ? 'wall unavailable'
              : 'wall available',
        'cues ' + (r.first + 1) + '-' + r.end,
        +r.from.toFixed(3) + '-' + +r.to.toFixed(3) + 's',
        r.editable === undefined ? 'fully locked' : r.locked + ' locked',
        music ? 'energy ' + r.energy + ' bass ' + r.bass : 'current level ' + r.energy,
        r.hits === undefined ? '' : r.hits + ' attacks',
        r.stems ? 'stems ' + r.stems.join(' ') : '',
      ]
        .filter(Boolean)
        .join(' | '),
    ),
  ].join('\n');
}

// A starting point for offline editors. Suggestions are always explicit.
// Never derive a vocal solo from a small nonzero separation residual.
export function suggestedStyle(row: SectionRow, priorDrops: number): Treatment {
  if (row.editable === undefined) return 'keep';
  const scenes = row.scenes;
  if (scenes.includes('finale')) return 'candy';
  if (scenes.includes('drop')) return ['prism', 'chrome', 'inferno'][priorDrops % 3] as Style;
  if (row.stems && row.stems[2] > 12 && row.stems[2] > Math.max(row.stems[0], row.stems[1])) return 'velvet';
  if (scenes.includes('breakdown')) return 'ice';
  if (scenes.includes('build') || scenes.includes('suspense')) return 'nocturne';
  if (scenes.includes('intro') || scenes.includes('outro')) return 'velvet';
  return row.bass > 53 ? 'chrome' : 'lagoon';
}

// Only valid within one prepared score. Cue and layer indices survive the
// worker boundary and ID rebinding. Never infer a link from an editable name.
export type Pickup = { source: number; layer: number; target: number };

// Replace only the two generated accent stops. A shallow copy of the cue
// array suffices, so a held cue and the initial review remain untouched.
export function followPickups(cues: Cue[], pickups: Pickup[]) {
  for (const { source, layer, target } of pickups) {
    const cue = cues[source],
      before = cue.layers[layer];
    const accent = cues[target].layers[leadOf(cues[target])].colors[1];
    if (before.colors[0] === accent && before.colors[2] === accent) continue;
    const layers = cue.layers.slice();
    layers[layer] = { ...before, colors: [accent, before.colors[1], accent] };
    cues[source] = { ...cue, layers };
  }
}

// Compose only requested layers. All sections share the same scene counts,
// musical clock, measured hit positions and phrase-return history.
export function scorePassages(show: Show, parts: Passage[], map?: SongMap) {
  return compose(show, parts, sectionMusic(show, map), true);
}

// A single style uses the same phrase history and hit timing. It doesn't
// create a new section, change a saved suggestion pin or move the selection.
export function scoreRecording(show: Show, style: Style, music: SongMap) {
  const result = compose(show, [{end: show.cues.length, style}], music, false);
  return { title: 'Rescore around protected edits', detail: result.detail, pickups: result.pickups };
}

function compose(show: Show, parts: Passage[], music: SongMap | undefined, sections: boolean) {
  const requested = expandSections(parts, show.cues.length);
  const rows = parts.some((p) => p.wall) ? sectionData(show, parts, music) : undefined;
  const originalHolds = rows && sectionScreen(show).locked;
  const moments = music?.moments ?? show.cues.map(inferMoment);
  const available = activeRoles(show.fixtures);
  if (!available.length) throw Error('Enable a group of fixtures for the score first.');
  const concepts = new Map<Style, ReturnType<typeof musicScore>>();
  const counts = new Map<Scene, number>();
  const phrases = music ? motifParts(music) : [];
  const changed: number[] = [];
  const recolor: number[] = [];
  const accents = new Map<number, string>();
  const fresh = show.cues.map((cue, i) => {
    const style = requested[i],
      m = moments[i];
    const count = counts.get(m.scene) ?? 0;
    counts.set(m.scene, count + 1);
    // Keep a placeholder for adjacent transitions and hit cursors. Never
    // feed unrelated masks into accent allocation or rebuild held layers.
    const phrase = phrases[i];
    if (style === 'keep' || protectedStack(cue)) {
      if (phrase && !accents.has(phrase.family))
        accents.set(phrase.family, cue.layers[leadOf(cue)].colors[1]);
      const { mask: _, ...lead } = cue.layers[leadOf(cue)];
      return { ...cue, layers: [structuredClone(lead)], arc: { ...neutralArc(), locked: true } };
    }
    changed.push(i);
    if (cue.arc && cue.arc.palette !== 'source' && !fieldKept(cue, 'arc.palette')) recolor.push(i);
    if (!concepts.has(style))
      concepts.set(style, musicScore(style, 0, show.bpm, moments, available, music?.profile));
    const beats = (((show.cues[i + 1]?.time ?? show.duration) - cue.time) * show.bpm) / 60;
    const next = orchestrate(
      m,
      concepts.get(style)!,
      { ...initialDirection, style },
      available,
      phrase?.visit ?? count,
      beats,
      phrase?.family,
      i,
    );
    if (phrase) {
      const lead = next.layers[leadOf(next)];
      const accent = accents.get(phrase.family) ?? lead.colors[1];
      accents.set(phrase.family, accent);
      lead.colors[1] = accent;
    }
    return next;
  });
  if (!changed.length && !rows) throw Error('Choose a new style for at least one unlocked section.');
  const targets = new Map<number, { layer: Layer; target: number }>();
  const pickups: Pickup[] = [];
  if (music?.hits?.length) {
    const { motion, contrast } = initialDirection;
    scoreAccents(fresh, music, show.fixtures, 'concert', motion, contrast);
    scoreDynamics(fresh, music, show.fixtures, 'long', motion, contrast, targets);
  }
  const surfaces = parts.some((p) => p.pixels) ? sectionPixelSurfaces(show) : undefined;
  let added = 0;
  const skipped = new Map<string, number>();
  for (const i of changed) {
    const cue = show.cues[i];
    const pickup = targets.get(i);
    const resolved = pickup && new Map<Layer, Layer>();
    const layers = rebuildLayers(cue, fresh[i].layers, 'assistant', resolved);
    const n = parts.findIndex((p) => i < p.end);
    const part = parts[n];
    const first = show.cues[parts[n - 1]?.end ?? 0];
    const style = part.style;
    if (style === 'keep') continue;
    show.cues[i] = { ...cue, layers };
    if (sections) {
      show.cues[i].scoreOrigin = {
        style,
        author: part.author ?? 'operator',
        section: first.id,
        from: first.time,
        to: show.cues[part.end]?.time ?? show.duration,
        scene: moments[i].scene,
        analysis: music?.study ? 'stems' : music ? 'mix' : 'estimated',
        ...(part.pinned ? { pinned: true } : {}),
      };
    }
    if (surfaces && part.pixels) {
      // Check the original paint too, before rebuilding can change routing.
      const original = sectionPixelEligibility(cue, surfaces);
      const result = original
        ? { added: 0, reason: original }
        : scoreSectionPixels(show, i, style, moments[i], moments[i + 1], surfaces);
      added += result.added;
      if (result.reason) skipped.set(result.reason, (skipped.get(result.reason) ?? 0) + 1);
    }
    if (pickup) {
      const layer = resolved?.get(pickup.layer);
      if (layer && !layerPreserves(layer).has('colors'))
        pickups.push({ source: i, layer: layers.indexOf(layer), target: pickup.target });
    }
  }
  // The future lead itself may have inherited a protected operator color.
  followPickups(show.cues, pickups);
  if (recolor.length) show.cues = alterArc(show, recolor, { palette: 'source' }).cues;
  const wall = rows && scoreWall(show, parts, rows, undefined, originalHolds);
  if (!changed.length && !wall?.changed)
    throw Error((wall?.detail ?? '') + ' · Choose an editable wall image or lighting style.');
  const source = music?.study ? 'Four stems' : music ? 'Analyzed song' : 'Existing cue structure';
  const details = parts.map((p, i) => {
    if (p.style === 'keep' && !p.wall) return '';
    const n = 1 + (parts[i - 1]?.end ?? 0);
    return (
      (n === p.end ? n : n + '–' + p.end) +
      ' ' +
      (p.style === 'keep' ? 'Wall only' : styles[p.style].split(' · ')[0]) +
      (p.wall
        ? ' + ' +
          wallLabel(p.wall) +
          (p.wallAuthor === 'model' ? ' (AI)' : p.wallAuthor === 'local' ? ' (local)' : '')
        : '')
    );
  });
  return {
    title: 'Score by section',
    ...(added ? { sectionPixelTracks: added } : {}),
    pickups,
    ...(wall?.changed ? { sectionWall: wall.affected } : {}),
    cueIndex: changed[0] ?? wall?.affected[0],
    detail:
      source +
      ' · ' +
      changed.length +
      ' of ' +
      show.cues.length +
      ' cues selected · ' +
      details.filter(Boolean).join(' / ') +
      (wall ? ' · ' + wall.detail : '') +
      (surfaces
        ? ' · LED tracks added ' + added + Array.from(skipped, ([why, n]) => ' · ' + why + ' × ' + n).join('')
        : '') +
      (recolor.length ? ' · Source colors restored on ' + recolor.length : ''),
  };
}
