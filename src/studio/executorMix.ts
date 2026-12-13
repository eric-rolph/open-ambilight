import type { ExecutorFrame } from './executors';

// Single-layer looks can sample the spatial LUT directly. Stacked looks are
// already composited into a contiguous RGB buffer for this fixture.
export type ExecutorImage = { bytes: Uint8Array | Float64Array; indices?: Uint16Array };

// Add normally saturates at full scale before master. A graded look can
// carry extra headroom through a subsequent fader. Preserve that headroom
// on either operand so adding a black or dim layer never reduces a channel.
function additive(base: number, overlay: number) {
  return Math.min(Math.max(255, base, overlay), base + overlay);
}

/** Both gains include the fader and transition. An absent endpoint is
 * transparent, so a changing target returns to the lower-priority look.
 * Preserve fractions until the final group and master intensity pass. */
export function mixExecutor(
  dest: Float64Array,
  size: number,
  blend: ExecutorFrame['blend'],
  current: ExecutorImage,
  previous: ExecutorImage,
  incoming: number,
  outgoing: number,
) {
  const keep = 1 - (incoming + outgoing);
  // Fold an outgoing-only transition into the fast single-source case.
  const first = incoming ? current : previous;
  const src = first.bytes,
    map = first.indices;
  const weight = incoming || outgoing;
  const dual = incoming && outgoing;
  const other = previous.bytes,
    oldMap = previous.indices;
  // Resolve string comparisons once for large video surfaces.
  const op = blend === 'htp' ? 0 : blend === 'add' ? 1 : blend === 'replace' ? 2 : 3;
  for (let j = 0, i = 0; j < size; j += 3, i++) {
    const a = map ? map[i] : j;
    let r = src[a] * weight,
      g = src[a + 1] * weight,
      b = src[a + 2] * weight;
    if (dual) {
      const z = oldMap ? oldMap[i] : j;
      r += other[z] * outgoing;
      g += other[z + 1] * outgoing;
      b += other[z + 2] * outgoing;
    }
    if (op === 0) {
      dest[j] = Math.max(dest[j], r);
      dest[j + 1] = Math.max(dest[j + 1], g);
      dest[j + 2] = Math.max(dest[j + 2], b);
    } else if (op === 1) {
      dest[j] = additive(dest[j], r);
      dest[j + 1] = additive(dest[j + 1], g);
      dest[j + 2] = additive(dest[j + 2], b);
    } else if (op === 2) {
      dest[j] = dest[j] * keep + r;
      dest[j + 1] = dest[j + 1] * keep + g;
      dest[j + 2] = dest[j + 2] * keep + b;
    } else {
      dest[j] *= keep + r / 255;
      dest[j + 1] *= keep + g / 255;
      dest[j + 2] *= keep + b / 255;
    }
  }
}
