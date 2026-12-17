import type { Patch, PatchRow } from './patch';

export const mergePolicies = {
  mixed: 'HTP dimmers · LTP attributes',
  htp: 'HTP · highest value',
  ltp: 'LTP · last change',
};
export type MergePolicy = keyof typeof mergePolicies;

/** One-based Studio addresses. The fine slot may precede the coarse slot. */
export interface MergeUniverse {
  universe: number;
  mode: MergePolicy;
  intensity: number[];
  pairs: [number, number][];
}

type Parameter = (coarse: number, fine?: number, intensity?: boolean) => void;

/** Count only functions driven by the cue encoder. Resolve factory lens maps,
 * wheel motors and blade trims before considering the legacy role on a byte. */
function customParameters(row: PatchRow, visit: Parameter) {
  const c = row.custom!;
  const channels = c.mode.channels;
  const lenses = new Map(c.optics.map((op) => [op.slot, op]));
  for (let i = 0; i < channels.length; i++) {
    const { role } = channels[i];
    const wheel = c.wheels?.get(i);
    if (wheel) {
      visit(i);
      if (wheel.drive) {
        visit(i + 1, wheel.drive === 2 ? i + 2 : undefined);
        i += wheel.drive;
      }
      continue;
    }
    const lens = lenses.get(i);
    if (lens) {
      visit(i, lens.fine);
      continue;
    }
    if (role === 'nativeMotor') {
      visit(i, c.native?.stride === 2 ? i + 1 : undefined);
      continue;
    }
    if (
      role.endsWith('Fine') ||
      ['off', 'fixed', 'shutterOpen', 'strobe', 'strobeDuration', 'nativeTrim', 'wheel', 'gobo', 'goboMotion', 'optic'].includes(role)
    )
      continue;
    visit(
      i,
      c.fineOffsets[i] ? i + c.fineOffsets[i] : undefined,
      role === 'dimmer' || role === 'beamDimmer' || (role === 'white' && c.intensityOnly),
    );
  }
}

const counts = new WeakMap<PatchRow, number>();
export function parameterCount(row: PatchRow) {
  if (!row.custom) return row.fixture.profile === 'head' ? 6 : row.channels;
  const found = counts.get(row);
  if (found !== undefined) return found;
  let total = 0;
  customParameters(row, () => total++);
  counts.set(row, total);
  return total;
}

/** Catch an old map after repatching. This is a change detector, not authentication. */
const tags = new WeakMap<Patch, number>();
export function mergeLayout(patch: Patch) {
  const cached = tags.get(patch);
  if (cached !== undefined) return cached;
  let tag = 2166136261;
  for (let i = 0; i < patch.layoutKey.length; i++)
    tag = Math.imul(tag ^ patch.layoutKey.charCodeAt(i), 16777619);
  tags.set(patch, tag >>> 0);
  return tag >>> 0;
}

export function consoleMergePlan(patch: Patch, modes: ReadonlyMap<number, MergePolicy>) {
  if (!patch.valid) throw Error(patch.errors[0]);
  if (patch.universes.length > 4096) throw Error('Console preview accepts up to 4096 occupied universes.');
  const byUniverse = new Map<number, MergeUniverse>();
  for (const universe of patch.universes) {
    const mode = modes.get(universe) ?? 'mixed';
    if (!Object.hasOwn(mergePolicies, mode)) throw Error('Choose a console merge mode.');
    byUniverse.set(universe, { universe, mode, pairs: [], intensity: [] });
  }
  for (const row of patch.rows) {
    const { universe, channel } = row.spans[0];
    const { pairs, intensity } = byUniverse.get(universe)!;
    if (row.custom) {
      customParameters(row, (slot, fine, htp) => {
        if (fine !== undefined) pairs.push([channel + slot, channel + fine]);
        if (htp) intensity.push(channel + slot);
      });
    } else if (row.fixture.profile === 'head') {
      pairs.push([channel, channel + 1], [channel + 2, channel + 3]);
      intensity.push(channel + 4);
    } else if (row.fixture.profile === 'dimmer') intensity.push(channel);
    // Generic RGB(W) strips can cross universes. Every component is a
    // separate 8-bit color attribute, so no exceptions are needed for them.
  }
  return {
    version: 1,
    kind: 'console-merge',
    layout: mergeLayout(patch),
    universes: [...byUniverse.values()],
  };
}

/** A recalled file can select policies only. Never import a foreign slot map. */
export function recallConsoleMerge(patch: Patch, text: string) {
  const plan = JSON.parse(text);
  const modes = new Map<number, MergePolicy>();
  if (Array.isArray(plan?.universes)) {
    for (const row of plan.universes) {
      if (typeof row?.mode === 'string') modes.set(row.universe, row.mode as MergePolicy);
    }
  }
  const expected = consoleMergePlan(patch, modes);
  if (JSON.stringify(expected) !== JSON.stringify(plan))
    throw Error('Merge file differs from the current patch. Export a new console merge file.');
  return modes;
}
