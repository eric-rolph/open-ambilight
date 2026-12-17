import { arcPalettes, artistReason, neutralArc, type ArcPalette } from './arcLook';
import type { ArtistSample } from './artistBook';
import { inZone, type BalanceZone } from './balance';
import { equipment } from './equipment';
import type { Fixture, Show } from './model';
import {
  pixelDefaults,
  pixelInput,
  pixelKind,
  pixelLooks,
  pixelOn,
  setPixelTrack,
  validatePixelLook,
  validatePixelTracks,
  type PixelKind,
  type PixelLook,
} from './pixelLook';
import { backingPalette, type Proposal } from './productionScore';
import { fieldKept } from './programFields';
import { RecipeRuntime } from './recipeDesk';
import { SpeedMasters } from './speedMasters';
import { trackingAt } from './tracking';

type PixelEdits = Pick<ArtistSample['edits'], 'pattern' | 'backing' | 'pixelLevel'>;
const layerFields = [
  'enabled',
  'mask',
  'target',
  'colors',
  'level',
  'effect',
  'speed',
  'spread',
  'amount',
  'signal',
  'blend',
  'phaser',
  'choreography',
  'keepColor',
  'links',
];

// A follow instruction stays linked to the cue even after a palette change.
// Contrast is an explicit swatch, resolved against the final lighting choice.
export function pixelBacking(choice: NonNullable<Proposal['backing']>, palette: ArcPalette): ArcPalette {
  if (choice === 'follow' || choice === 'source') return 'source';
  if (choice === 'contrast') {
    if (!Object.hasOwn(arcPalettes, palette)) throw Error('Choose a cue palette before using contrast.');
    return backingPalette({ backing: choice, light: { ...neutralArc(), palette } });
  }
  if (typeof choice === 'string' && Object.hasOwn(arcPalettes, choice)) return choice;
  throw Error('Choose a backing palette, follow or contrast.');
}

// A shared canvas can drive a transferred fixture and can be hidden by local
// overrides. Match engine routing, without treating a bank as the shared look.
function context(
  show: Show,
  i: number,
  surface: PixelKind,
  replace: boolean,
  receivers?: Map<string, Fixture>,
): PixelLook | string {
  const cue = show.cues[i];
  if (!cue || !Number.isInteger(i)) return 'Choose a cue in the current show.';
  if (surface !== 'matrix' && surface !== 'strip') return 'Choose a shared matrix or strip surface.';
  if (cue.arc?.locked || cue.arc?.level === 0) return 'Keep this locked cue or blackout.';
  if (fieldKept(cue, 'pixels') || fieldKept(cue, 'pixelTracks'))
    return 'Release protected pixel programming before editing this surface.';
  validatePixelTracks(cue);
  const shared = pixelOn(cue, surface);
  if (shared?.level === 0) return 'Keep the pixel blackout. Set a positive level to use artist direction.';
  if (!replace && pixelLooks(cue).some((p) => pixelKind(p.target) === surface))
    return 'Allow pixel replacement to edit a programmed surface. Bank overrides still take priority.';

  // Creating a canvas takes over ordinary layer output. A live overlay still
  // renders on top, and updating an existing canvas cannot hide a new layer.
  const protectedLayers = shared
    ? []
    : cue.layers.filter(
        (layer) =>
          layer.enabled &&
          !layer.liveOverlay &&
          (fieldKept(cue, 'layers') ||
            layer.keepColor ||
            layer.links?.color ||
            layer.links?.level ||
            layerFields.some((key) => fieldKept(layer, key))),
      );
  const base = trackingAt(show.cues, cue);
  // Only lane ownership matters here. Recipe phase changes values, not members.
  const held = cue.recipes
    ? new RecipeRuntime().sample(show, cue, 0, show.bpm, new SpeedMasters(), base).tracking
    : base;
  const muted = (Object.keys(cue.balance ?? {}) as BalanceZone[]).filter(
    (zone) => cue.balance![zone]?.gain === 0,
  );
  let routed = false;
  for (const f of show.fixtures) {
    const bank = pixelInput(f);
    if (!f.enabled || !bank || pixelKind(bank) !== surface || pixelOn(cue, bank)) continue;
    if (
      protectedLayers.some((layer) =>
        layer.mask ? layer.mask.includes(f.id) : layer.target === 'all' || layer.target === f.group,
      )
    )
      return 'A shared canvas would hide a protected layer. Keep that fixture on layers or release the layer first.';
    // The post-canvas mix owns those values even if the move came from a
    // preceding cue. Require a receiver where all three edits are visible.
    const track = held?.get(f.id);
    if (
      (routed && !receivers) ||
      muted.some((zone) => inZone(f, zone)) ||
      track?.level !== undefined ||
      track?.color ||
      (track?.cells?.size ?? 0) >= f.ledCount ||
      !equipment(f).controls.pixels
    )
      continue;
    routed = true;
    receivers?.set(f.id, f);
    if (!receivers && !protectedLayers.length) break;
  }
  if (!routed)
    return 'Route an enabled, unmuted pixel fixture without a local bank override, tracked color or held dimmer.';
  return shared ?? { ...pixelDefaults, target: surface };
}

export function artistPixelRow(
  show: Show,
  i: number,
  row: Proposal,
  surface: PixelKind,
  replace: boolean,
): Proposal {
  const { surface: _surface, pattern, backing, pixelLevel, ...plain } = row;
  if (
    !row.use ||
    row.light.locked ||
    !row.light.level ||
    row.origin === 'Edited' ||
    row.origin === 'Learned' ||
    row.light.reason === artistReason ||
    show.cues[i]?.arc?.reason === artistReason
  )
    return plain;
  const look = context(show, i, surface, replace);
  if (typeof look === 'string') return plain;
  return {
    ...plain,
    surface,
    pattern: look.pattern,
    backing: look.palette === 'source' ? 'follow' : look.palette,
    pixelLevel: look.level,
  };
}

export function artistPixelEdits(
  before: Show,
  after: Show,
  i: number,
  surface: PixelKind,
): ArtistSample['edits'] {
  const a = before.cues[i],
    b = after.cues[i];
  if (
    !a ||
    !b ||
    a.id !== b.id ||
    a.time !== b.time ||
    !pixelOn(b, surface) ||
    a.arc?.reason === artistReason ||
    b.arc?.reason === artistReason
  )
    return {};
  const original = new Map<string, Fixture>(),
    revised = new Map<string, Fixture>();
  const from = context(before, i, surface, true, original);
  const to = context(after, i, surface, true, revised);
  if (typeof from === 'string' || typeof to === 'string' || original.size !== revised.size) return {};
  // Compare the actual recipients, not their patch order. Changes on another
  // canvas do not invalidate an otherwise comparable correction.
  for (const [id, f] of original) {
    const g = revised.get(id);
    if (
      !g ||
      f.kind !== g.kind ||
      pixelInput(f) !== pixelInput(g) ||
      f.profile !== g.profile ||
      f.ledCount !== g.ledCount ||
      f.personality?.catalog !== g.personality?.catalog
    )
      return {};
  }
  const edits: PixelEdits = {};
  if (from.pattern !== to.pattern) edits.pattern = to.pattern;
  if (from.palette !== to.palette) edits.backing = to.palette === 'source' ? 'follow' : to.palette;
  if (from.level !== to.level) edits.pixelLevel = Math.max(-20, Math.min(20, to.level - from.level));
  return edits;
}

// Matching has already converted the relative level vote to an absolute value.
// Keep ownership and arc stamping in the caller's single transaction.
export function applyArtistPixels(
  show: Show,
  i: number,
  surface: PixelKind,
  edits: PixelEdits,
  replace: boolean,
): Show {
  const prev = context(show, i, surface, replace);
  if (typeof prev === 'string') throw Error(prev);
  if (
    !edits ||
    !Object.keys(edits).length ||
    Object.keys(edits).some((key) => !['pattern', 'backing', 'pixelLevel'].includes(key))
  )
    throw Error('Choose a pixel pattern, backing or level.');
  const cue = { ...show.cues[i] };
  const next = { ...prev };
  if (Object.hasOwn(edits, 'pattern')) next.pattern = edits.pattern!;
  if (Object.hasOwn(edits, 'backing'))
    next.palette = pixelBacking(edits.backing!, cue.arc?.palette ?? 'source');
  if (Object.hasOwn(edits, 'pixelLevel')) next.level = edits.pixelLevel!;
  validatePixelLook(next);
  if (!next.level) throw Error('Use a positive pixel level. Author blackouts explicitly.');
  if (
    pixelOn(cue, surface) &&
    next.pattern === prev.pattern &&
    next.palette === prev.palette &&
    next.level === prev.level
  )
    return show;
  setPixelTrack(cue, surface, next);
  const cues = [...show.cues];
  cues[i] = cue;
  return { ...show, cues };
}
