import { clamp, cueAt, type Show } from './model';
import { visibleColors } from './arcColor';
import type { SongMap, Scene } from './songScan';
import { section, inks } from './revision';
import { sceneNames } from './score';
import { type EffectClip, type EffectKind, fxKinds, laserPhrases, patternsFor, makeFx, validateEffects } from './fx';

export const fxStyles = { festival: 'Festival', club: 'Laser club', cinema: 'Cinema', winter: 'Winter' };
export type FxStyle = keyof typeof fxStyles;
export function fxSections(show: Show, map?: SongMap) {
  const use =
    map?.moments.length === show.cues.length &&
    show.cues.every((c, i) => Math.abs(c.time - map!.moments[i].time) < 0.01);
  return show.cues.map((c, i) => {
    const moment = use ? map!.moments[i] : undefined;
    const tag = section(c) + ' ' + c.name;
    const scene: Scene =
      moment?.scene ??
      (Object.keys(sceneNames) as Scene[]).find((k) =>
        new RegExp('\\b(' + k + '|' + sceneNames[k] + ')\\b', 'i').test(tag),
      ) ??
      (/rise|lift/i.test(tag)
        ? 'build'
        : i === 0
          ? 'intro'
          : i === show.cues.length - 1
            ? 'finale'
            : 'groove');
    const energy = clamp(moment?.energy ?? Math.max(0, ...c.layers.map((l) => (l.enabled ? l.level : 0))));
    const accent = c.layers.findLast((l) => l.enabled);
    return {
      scene,
      energy,
      accent: accent ? visibleColors(c, accent)[1] : '#70ddff',
      start: c.time,
      end: show.cues[i + 1]?.time ?? show.duration,
    };
  });
}
// Visual stems only. Never allocate fixtures, channels, or device events.
export function scoreFx(show: Show, style: FxStyle, map?: SongMap) {
  if (!Object.hasOwn(fxStyles, style)) throw Error('Choose festival, club, cinema or winter.');
  const beat = 60 / show.bpm,
    clips: EffectClip[] = [];
  let drop = 0;
  for (const [i, s] of fxSections(show, map).entries()) {
    const size = s.end - s.start;
    if (size < 0.05 || s.scene === 'suspense') continue;
    const add = (
      kind: EffectKind,
      name: string,
      atBeats: number,
      beats: number,
      custom: Partial<EffectClip> = {},
    ) => {
      const at = s.start + atBeats * beat;
      if (at + 0.05 > s.end) return;
      const c = makeFx(kind, at, s.end, show.bpm, Math.min(beats * beat, s.end - at));
      c.seed = (503 * i + 107 * clips.length + 613) % 65536;
      c.intensity *= 0.64 + s.energy * 0.36;
      c.volume = clamp(0.4 + s.energy * 0.5);
      clips.push(Object.assign(c, { name }, custom));
    };
    const finale = s.scene === 'finale',
      hit = finale || s.scene === 'drop';
    const low = s.scene === 'intro' || s.scene === 'breakdown' || s.scene === 'outro';
    const lift = s.scene === 'build';
    const alternate = hit ? drop++ % 2 : i % 2;
    if (style === 'winter') {
      if (hit) {
        add('confetti', 'Iridescent release', 0, 12, { color: s.accent });
        add('snow', 'Snowfall', 2, 64, { volume: 0.9 });
      } else if (lift) add('bubbles', 'Rising ice', 0, 24, { color: '#93f5ff' });
      else if (low || !alternate)
        add('snow', low ? 'First flakes' : 'Drift', 0, 48, {
          intensity: low ? 0.38 : 0.64,
          speed: low ? 0.45 : 0.9,
        });
    } else if (low) {
      add(s.scene === 'breakdown' ? 'fog' : 'haze', s.scene === 'breakdown' ? 'Low tide' : 'Halo', 0, 64, {
        color: s.accent,
        intensity: 0.32,
        speed: 0.65,
      });
    } else if (hit) {
      if (style === 'club') {
        add('laser', 'Crossing planes', 0, 32, { pattern: alternate ? 'liquid' : 'sheet', count: 4, color: s.accent,
          spectrum: finale ? .68 : .18, phrasing: 'trade', rays: 9 });
        add('jet', 'White accent', 0, 3);
        add('laser', 'Answer', 8, 12, { pattern: 'braid', count: 2, color: '#a2ff5c', depth: 0.32,
          phrasing: 'chase', rays: 12, spectrum: .22 });
      } else if (style === 'cinema') {
        add('spark', 'Golden arc', 0, 9, { count: 5, speed: 0.75 });
        if (finale) add('firework', 'Curtain call', 4, 7, { color: '#ffe3a3' });
      } else {
        add(
          finale ? 'spark' : alternate ? 'flame' : 'jet',
          finale ? 'Crown' : 'Downbeat',
          0,
          finale ? 7 : 2.5,
          { count: 8 },
        );
        add('laser', alternate ? 'Folding fans' : 'Ceiling sweep', 0, 24, {
          color: alternate ? '#39ffe4' : '#65eaff',
          pattern: finale ? 'braid' : alternate ? 'fan' : 'wave',
          phrasing: finale ? 'trade' : alternate ? 'fold' : 'chase',
          spectrum: finale ? .78 : .16, rays: 9, count: 4,
        });
        if (finale) {
          add('firework', 'Sky bloom', 4, 6, { count: 3, color: '#ffae54' });
          add('confetti', 'Last chorus', 8, 20, { color: '#ffe683' });
        } else add(alternate ? 'spark' : 'flame', 'Answer', 4, 3, { count: 4 });
      }
    } else if (lift) {
      add(style === 'cinema' ? 'fog' : 'laser', 'Gather', 0, 64, {
        color: s.accent,
        pattern: style === 'club' ? 'tunnel' : 'cone',
        ...(style === 'cinema' ? {} : { spectrum: .15, opening: .48 }),
        count: 3,
        spread: 0.54,
        speed: 1.4,
        fadeIn: Math.min(size * 0.42, beat * 6),
        fadeOut: Math.min(beat * 0.4, size * 0.2),
      });
      if (style === 'festival' && size >= beat * 8)
        add('spark', 'Pickup', size / beat - 4, 4, { count: 2, intensity: 0.6 });
    } else if (style === 'cinema') add('haze', 'Silhouette', 0, 40, { color: s.accent, intensity: 0.27 });
    else if (alternate || style === 'club')
      add('laser', 'Counterpoint', Math.min((size * 0.18) / beat, 2), 16, {
        count: 2,
        color: s.accent,
        pattern: 'sheet',
        speed: 0.55,
        intensity: 0.55,
      });
    else add('fog', 'Undercurrent', 0, 24, { color: s.accent, intensity: 0.28 });
  }
  if (!clips.length)
    throw Error('No sections have room for this score. Insert a single effect or add a longer musical cue.');
  validateEffects(clips, show.duration);
  return clips;
}
const seconds = (s: string) => {
  if (!/^(?:\d{1,4}:([0-5]\d)|\d+)(?:\.\d+)?$/.test(s)) throw Error('Enter seconds or mm:ss.');
  const [m, t] = s.split(':');
  return t === undefined ? +m : +m * 60 + Number(t);
};
export function fxCommand(show: Show, line: string, index: number, map?: SongMap) {
  if (!/^fx\s/i.test(line)) return;
  const [, who, field = '', ...args] = line.trim().split(/\s+/);
  const op = who.toLowerCase(),
    key = field.toLowerCase(),
    arg = args.join(' ');
  const clips = (show.effects ??= []);
  let hit: EffectClip | undefined;
  let title = 'Edit visual effect';
  if (op === 'score' && !arg) {
    show.effects = scoreFx(show, key as FxStyle, map);
    title = 'Score visual effects · ' + fxStyles[key as FxStyle];
    hit = show.effects.find((c) => ['jet', 'confetti', 'flame'].includes(c.kind)) ?? show.effects[0];
  } else if (op === 'clear' && !field) {
    show.effects = [];
    title = 'Clear visual effects';
  } else if (op === 'add' && Object.hasOwn(fxKinds, key) && args.length === 2) {
    const when = args[0].toLowerCase();
    const t =
      when === 'current'
        ? show.cues[index]?.time
        : /^[a-z]+$/.test(when)
          ? fxSections(show, map).find((x) => x.scene === when)?.start
          : seconds(when);
    const len = seconds(args[1]);
    if (t === undefined || t + len > show.duration || !len)
      throw Error('Choose an existing section and fit the clip inside the show.');
    hit = makeFx(key as EffectKind, t, show.duration, show.bpm, len);
    // Preview, Undo and saved versions replay the same particle pattern.
    // A subsequent "fx last seed" step can still direct a different one.
    hit.seed = (Math.round(t * 1000) + 107 * clips.length + 613) % 65536;
    clips.push(hit);
    title = 'Add visual effect ' + clips.length;
  } else {
    const n = op === 'last' ? clips.length : /^[1-9]\d*$/.test(op) ? Number(op) : 0;
    const c = clips[n - 1];
    if (!c) throw Error('Choose a visual effect by number, or use fx add laser current 2.');
    hit = c;
    title += ' ' + n;
    if (key === 'remove' && !arg) {
      clips.splice(n - 1, 1);
      title = 'Remove visual effect ' + n;
    } else if (key === 'duplicate') {
      const at = seconds(arg);
      hit = { ...c, start: at, id: makeFx(c.kind, at, show.duration, show.bpm).id };
      clips.push(hit);
    } else if ((key === 'mute' || key === 'unmute') && !arg) c.enabled = key === 'unmute';
    else if (key === 'name') c.name = arg;
    else if (key === 'color')
      c.color = Object.hasOwn(inks, arg.toLowerCase()) ? inks[arg.toLowerCase()] : arg;
    else if (key === 'pattern' && patternsFor(c.kind).includes(arg))
      c.pattern = arg as EffectClip['pattern'];
    else if (c.kind === 'laser' && key === 'phrasing' && Object.hasOwn(laserPhrases, arg))
      c.phrasing = arg as keyof typeof laserPhrases;
    else if (c.kind === 'laser' && key === 'rays' && /^\d+$/.test(arg)) c.rays = +arg;
    else if (c.kind === 'laser' && (key === 'opening' || key === 'incline' || key === 'spectrum') &&
      /^\d+(\.\d+)?%$/.test(arg)) c[key] = parseFloat(arg) / 100;
    else if (key === 'start' || key === 'duration' || key === 'fadein' || key === 'fadeout')
      c[key === 'fadein' ? 'fadeIn' : key === 'fadeout' ? 'fadeOut' : key] = seconds(arg);
    else if ((key === 'count' || key === 'speed' || key === 'seed') && /^\d+(\.\d+)?$/.test(arg))
      c[key] = +arg;
    else if (
      (key === 'intensity' ||
        key === 'volume' ||
        key === 'spread' ||
        key === 'x' ||
        key === 'y' ||
        key === 'depth') &&
      /^\d+(\.\d+)?%$/.test(arg)
    )
      c[key] = parseFloat(arg) / 100;
    else throw Error('Check the FX parameter or its units.');
  }
  validateEffects(show.effects, show.duration);
  const previewTime = hit ? hit.start + Math.min(hit.duration * 0.45, Math.max(0.15, hit.fadeIn)) : undefined;
  return {
    title,
    detail:
      (hit ? hit.name + ' · ' + Number(hit.start.toFixed(3)) + ' s · ' : '') +
      show.effects.length +
      ' clips · preview only',
    previewTime,
    cueIndex: previewTime !== undefined ? cueAt(show.cues, previewTime) : undefined,
  };
}
