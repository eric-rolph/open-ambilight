import type { Fixture } from './model';
import type { FixtureFidelity } from './fixtureFidelity';
import { importGdtf } from './fixtureImport';
import { patchProfile } from './patchProfile';

// A restored catalog personality owns its reviewed slot roles, not the source
// XML. Reuse the exchange writer's declarations without bloating saved shows.
const cache = new WeakMap<object, { key: string; data?: FixtureFidelity }>();
export function declarations(f: Fixture) {
  const p = f.personality;
  if (p?.fidelity || !p?.catalog) return p?.fidelity;
  const key = JSON.stringify([f.profile, f.ledCount, p]);
  const saved = cache.get(p);
  if (saved?.key === key) return saved.data;
  let data: FixtureFidelity | undefined;
  try {
    data = importGdtf(patchProfile(f).bytes)[0].fidelity;
  } catch {
    // If the mode cannot be exported or re-read, keep the original slot list.
  }
  cache.set(p, { key, data });
  return data;
}
