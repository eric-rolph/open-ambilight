import { arcColors, type ArcLook } from './arcLook';
import type { Colors, Cue, Layer } from './model';
import { fieldKept } from './programFields';

/** A local color choice can precede the first arc pass. It doesn't change the
 * cue lock, unlink a shared palette or override any dimmer and travel curves. */
export function keepLayerColor(_cue: Cue, layer: Layer, keep: boolean): void {
  if (keep) layer.keepColor = true;
  else delete layer.keepColor;
}

/** Automatically expose a deliberate swatch edit, even on a locked arc. */
export function editedColor(cue: Cue, layer: Layer): void {
  if (cue.arc && cue.arc.palette !== 'source') keepLayerColor(cue, layer, true);
}

/** Keep masks and dark rests intact. A solid or rainbow may have two unused
 * colored swatches even when its controlling swatch calls for darkness. */
export function followsArcColor(cue: Cue, layer: Layer): boolean {
  if (!cue.arc || cue.arc.palette === 'source' || layer.keepColor || layer.blend === 'multiply') return false;
  if (layer.colors[0] !== '#000000') return true;
  return (
    layer.effect !== 'solid' &&
    layer.effect !== 'rainbow' &&
    (layer.colors[1] !== '#000000' || layer.colors[2] !== '#000000')
  );
}

/** A first artist palette must not hide protected source colors. Materialize
 * the normal Keep control in the draft, so preview, replay and export agree.
 * An existing active palette already owns its followers, even on older shows
 * whose underlying swatches have operator provenance. */
export function artistLayers(cue: Cue, arc: ArcLook): Layer[] {
  if (arc.palette === 'source' || (cue.arc && cue.arc.palette !== 'source')) return cue.layers;
  const next = { ...cue, arc };
  return cue.layers.map((layer) => {
    // Follow can be an explicit false or a recorded removal of Keep.
    if (
      layer.keepColor === false ||
      fieldKept(layer, 'keepColor') ||
      layer.program?.released?.includes('keepColor') ||
      !followsArcColor(next, layer)
    )
      return layer;
    const protectedLink = layer.links?.color && fieldKept(layer, 'links');
    return fieldKept(layer, 'colors') || protectedLink ? { ...layer, keepColor: true } : layer;
  });
}

/** Resolve the roles before keyed hue offsets. Index the authored stack so
 * muting a neighbor or keeping its color never reorders the other layers.
 * The renderer can supply its cached palette once per cue. */
export function arcLayerColors(cue: Cue, layer: Layer, palette?: Colors): Colors | undefined {
  if (!followsArcColor(cue, layer)) return;
  const inks = palette ?? arcColors(cue.arc!.palette)!;
  // A live overlay can target only one group. Prepending or recording it
  // must not rotate colors on the rest of the rig.
  let index = cue.layers.indexOf(layer);
  if (index < 0) index = cue.layers.findIndex((l) => l.id === layer.id);
  let offset = 0;
  for (let i = 0; i < index; i++) if (!cue.layers[i].liveOverlay) offset++;
  return layer.colors.map((c, i) =>
    c === '#000000' && layer.effect !== 'solid' ? c : inks[(i + offset) % 3],
  ) as Colors;
}

/** A detached swatch triplet for editors. Native effects can use one or more
 * of these swatches depending on their pattern. */
export function visibleColors(cue: Cue, layer: Layer): Colors {
  return arcLayerColors(cue, layer) ?? [...layer.colors];
}
