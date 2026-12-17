import type { Scene } from './songScan';

// Shared by the generator and native-file validation. Keep this module free
// of runtime dependencies on the generator, which itself depends on Cue.
export const sceneNames = {
  intro: 'Opening',
  groove: 'Groove',
  build: 'Build',
  suspense: 'Suspension',
  drop: 'Drop',
  breakdown: 'Breakdown',
  finale: 'Climax',
  outro: 'Afterglow',
} satisfies Record<Scene, string>;
export const styles = {
  prism: 'Prism · euphoric EDM',
  nocturne: 'Nocturne · cinematic',
  inferno: 'Embers · bass music',
  chrome: 'Chrome · techno',
  lagoon: 'Tidal · organic house',
  candy: 'Kaleidoscope · rainbow',
  velvet: 'Velvet · intimate',
  ice: 'Halation · dream pop',
};
export type Style = keyof typeof styles;

/** Historical direction, not a command or an active reference. A copied or
 * retimed cue can outlive the section and even the song it came from. */
export type ScoreOrigin = {
  style: Style;
  author: 'operator' | 'model' | 'local';
  scene: Scene;
  analysis: 'stems' | 'mix' | 'estimated';
  from: number;
  to: number;
  section: string;
  pinned?: true;
};

const keys = ['style', 'author', 'scene', 'analysis', 'from', 'to', 'section'] as const;
export function validateScoreOrigin(value: ScoreOrigin): void {
  if (
    !value ||
    typeof value !== 'object' ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Reflect.ownKeys(value).length !== keys.length + Number(Object.hasOwn(value, 'pinned')) ||
    (Object.hasOwn(value, 'pinned') && value.pinned !== true) ||
    !keys.every((key) => Object.prototype.propertyIsEnumerable.call(value, key)) ||
    typeof value.style !== 'string' ||
    !Object.hasOwn(styles, value.style) ||
    typeof value.scene !== 'string' ||
    !Object.hasOwn(sceneNames, value.scene) ||
    !['operator', 'model', 'local'].includes(value.author) ||
    !['stems', 'mix', 'estimated'].includes(value.analysis) ||
    !Number.isFinite(value.from) ||
    !Number.isFinite(value.to) ||
    value.from < 0 ||
    value.from >= value.to ||
    value.to > 86400 ||
    typeof value.section !== 'string' ||
    !value.section.trim() ||
    value.section.length > 128 ||
    /[\x00-\x1f]/.test(value.section)
  )
    throw Error('Invalid section score origin.');
}

export const directionSource = { operator: 'Handpicked', local: 'Local suggestion', model: 'AI suggestion' };
export function scoreLabel(o?: ScoreOrigin) {
  if (!o) return;
  const source = { stems: 'Four stems', mix: 'Song analysis', estimated: 'Cue estimate' }[o.analysis];
  return [
    styles[o.style].split(' · ')[0],
    directionSource[o.author],
    sceneNames[o.scene],
    source,
    +o.from.toFixed(3) + '–' + +o.to.toFixed(3) + ' s',
    o.pinned && 'Pinned',
  ]
    .filter(Boolean)
    .join(' · ');
}
