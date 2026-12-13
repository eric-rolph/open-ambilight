import type { Venue } from '../model';

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** Axial range of illuminated haze in metres. A narrow house-facing beam can
 * reach past the last audience row even from the back truss. Wide wash cones
 * disperse sooner, and a near-camera cap would overdraw the entire viewport.
 * This affects the preview only. The actual fixture's aim is never changed. */
export function hazeRange(v: Venue, z: number, directionZ: number, tangent: number) {
  const { width, height, depth } = v;
  const base = Math.min(Math.hypot(width, height, depth), Math.max(height * 1.68, depth * 1.14));
  const forward = -directionZ;
  if (forward <= 0.12 || tangent >= 0.16) return base;
  const throwToHouse = (z + Math.max(1.14 * depth, 1.18 * height)) / Math.max(0.53, forward);
  const limit = Math.max(width, height, depth) * 1.14;
  const extension = Math.max(0, Math.min(limit, throwToHouse) - base);
  return base + extension * smooth((forward - 0.12) / 0.55) * smooth((0.16 - tangent) / 0.11);
}
