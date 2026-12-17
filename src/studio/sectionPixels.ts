import { equipment } from './equipment';
import { clamp, type Cue, type Layer, type Show } from './model';
import { ensembleTracks, pixelSurfaces } from './pixelCommands';
import {
  pixelInput,
  pixelKind,
  pixelLooks,
  pixelTargets,
  setPixelTrack,
  validatePixelTracks,
  type PixelBank,
  type PixelKind,
  type PixelLook,
  type PixelPattern,
  type PixelTarget,
} from './pixelLook';
import { fieldKept } from './programFields';
import { layerPreserves } from './programming';
import type { Style } from './score';
import type { Moment } from './songScan';
import { roles } from './stageGroups';

const routing = Symbol('physical pixel destinations');
type Surfaces = ReturnType<typeof pixelSurfaces> & {
  [routing]?: { ids: Set<string>; groups: Set<Layer['target']>; split: Set<PixelKind> };
};

// Compile once per score. A grouped track reaches every routed unit of its
// kind, including transfers from a different physical group or fixture type.
export function sectionPixelSurfaces(show: Show): Surfaces {
  const counts: Surfaces = pixelSurfaces(show);
  const blocked = new Set<PixelBank>();
  for (const f of show.fixtures) {
    const bank = pixelInput(f);
    if (!f.enabled || !bank) continue;
    const { controls } = equipment(f);
    if (!controls.pixels || !controls.color) blocked.add(bank);
  }
  // A track cannot exclude a single unit in its own bank. Keep the rest
  // of the rig usable by addressing compatible sibling banks explicitly.
  const split = new Set<PixelKind>();
  for (const bank of blocked) {
    const kind = pixelKind(bank);
    counts[kind] -= counts[bank];
    counts[bank] = 0;
    split.add(kind);
  }
  const ids = new Set<string>(),
    groups = new Set<Layer['target']>();
  for (const f of show.fixtures) {
    const bank = pixelInput(f);
    if (!f.enabled || !bank || !counts[bank]) continue;
    ids.add(f.id);
    groups.add(f.group);
  }
  counts[routing] = { ids, groups, split };
  return counts;
}

const paintFields = [
  'enabled',
  'target',
  'mask',
  'effect',
  'colors',
  'level',
  'speed',
  'spread',
  'signal',
  'amount',
  'blend',
  'phaser',
  'choreography',
  'keepColor',
  'liveOverlay',
];

export function sectionPixelEligibility(cue: Cue, surfaces: Surfaces): string | undefined {
  if (!surfaces.matrix && !surfaces.strip) return 'No compatible pixel surfaces';
  if (cue.arc?.locked || fieldKept(cue, 'layers')) return 'Locked lighting layers';
  if (cue.pixels !== undefined || cue.pixelTracks !== undefined) return 'Existing pixel tracks';
  if (fieldKept(cue, 'pixels') || fieldKept(cue, 'pixelTracks')) return 'Protected pixel settings';
  if (cue.videoCall !== undefined || fieldKept(cue, 'videoCall')) return 'Reserved for video';
  // A pixel track replaces the underlying layer paint. Mask IDs take
  // precedence over group membership, just as they do in ShowEngine.
  const route = surfaces[routing];
  for (const l of cue.layers) {
    if (
      route &&
      !(l.mask ? l.mask.some((id) => route.ids.has(id)) : l.target === 'all' || route.groups.has(l.target))
    )
      continue;
    const keep = layerPreserves(l);
    if (paintFields.some((k) => keep.has(k))) return 'Protected lighting on a pixel surface';
  }
}

// Each pair is the texture of a phrase and its answer on release.
const textures: Record<Style, [PixelPattern, PixelPattern]> = {
  prism: ['ripple', 'chevrons'],
  nocturne: ['silk', 'blades'],
  inferno: ['facets', 'ripple'],
  chrome: ['blades', 'facets'],
  lagoon: ['ripple', 'orbit'],
  candy: ['facets', 'orbit'],
  velvet: ['silk', 'ripple'],
  ice: ['orbit', 'silk'],
};

function leadLook(cue: Cue, target: PixelTarget, style: Style, m: Moment, next?: Moment): PixelLook {
  const [verse, release] = textures[style];
  const soft = style === 'velvet' || style === 'nocturne' || style === 'ice';
  const energy = clamp(m.energy),
    bass = clamp(m.bass),
    air = clamp(m.brightness);
  // At speed 100 phase advances one cycle in four beats. Keep changes on
  // musical subdivisions, with negative travel when the energy recedes.
  const look = (
    pattern: PixelPattern,
    level: number,
    speed: number,
    detail: number,
    response: number,
  ): PixelLook => ({
    target,
    pattern,
    palette: 'source',
    level: Math.round(level * (0.68 + 0.32 * energy) * (soft ? 0.78 : 1)),
    speed: Math.round(clamp((speed * (soft ? 0.5 : 1) * (cue.arc?.motion ?? 100)) / 100, -200, 200)),
    detail: Math.round(detail + (detail > 1 ? 2 * air : 0)),
    response: Math.round(response * (0.4 + 0.6 * bass) * (soft ? 0.7 : 1)),
  });
  switch (m.scene) {
    case 'intro':
      return look('silk', 45, 25, 2, 24);
    case 'groove':
      return look(verse, 65, 50, 3, 60);
    case 'build':
      return next && ['drop', 'finale', 'suspense'].includes(next.scene)
        ? look(soft ? 'silk' : 'blades', 74, 100, 5, 78)
        : look(verse, 58, 50, 3, 52);
    case 'suspense':
      return look('silk', 5, 0, 1, 0);
    case 'drop':
      return look(release, 88, 100, 4, 90);
    case 'breakdown':
      return look('ripple', 36, -25, 2, 25);
    case 'finale':
      return look(release, 94, energy > 0.78 ? 200 : 100, 6, 96);
    case 'outro':
      return look('silk', next ? 36 : 14, -25, 1, 12);
  }
}

export function scoreSectionPixels(
  show: Show,
  i: number,
  style: Style,
  moment: Moment,
  next: Moment | undefined,
  surfaces: Surfaces,
): { added: number; reason?: string } {
  const cue = show.cues[i];
  if (!surfaces[routing]) surfaces = sectionPixelSurfaces(show);
  const reason = sectionPixelEligibility(cue, surfaces);
  if (reason) return { added: 0, reason };
  const strips = roles.map((g) => `strip-${g}` as const).filter((t) => surfaces[t]);
  const target = surfaces.matrix
    ? 'matrix'
    : strips.length < 2
      ? 'strip'
      : (strips.find((t) => t !== 'strip-ambient' && t !== 'strip-floor') ?? strips[0]);
  const staged = { ...cue };
  setPixelTrack(staged, target, leadLook(cue, target, style, moment, next));
  // One continuous wall. The rails counter the lead at half speed and
  // floor/ambient banks carry a dimmer, slower echo.
  for (const p of ensembleTracks(staged, undefined, surfaces)) setPixelTrack(staged, p.target, p);
  for (const p of pixelLooks(staged)) {
    const kind = pixelKind(p.target);
    if (kind !== p.target || !surfaces[routing]?.split.has(kind)) continue;
    setPixelTrack(staged, kind);
    for (const bank of pixelTargets)
      if (bank.startsWith(kind + '-') && surfaces[bank]) setPixelTrack(staged, bank, { ...p, target: bank });
  }
  validatePixelTracks(staged);
  cue.pixels = staged.pixels;
  if (staged.pixelTracks) cue.pixelTracks = staged.pixelTracks;
  return { added: pixelLooks(staged).length };
}
