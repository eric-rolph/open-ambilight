import type { MusicHit } from './songScan';

/** Find local attacks in normalized band envelopes. Unlike section changes,
 * these events are not quantized. Keep the offbeat and the player's pickup.
 * Look ahead through the attack but locate its leading edge, not its crest. */
export function measureHits(
  hz: number, energy: Float32Array, bass: Float32Array, air: Float32Array, mid = energy,
): MusicHit[] {
  if (hz < 20) return [];
  const hits: MusicHit[] = [];
  const before = Math.max(1, Math.round(0.06 * hz));
  const after = Math.max(1, Math.round(0.03 * hz));
  const gap = Math.round(hz * 0.085);
  for (const [band, signal, floor] of [
    ['low', bass, 0.17], ['mid', mid, 0.095], ['high', air, 0.145],
  ] as const) {
    const start = hits.length;
    for (let i = 0; i < signal.length - after; i++) {
      const prior = Math.max(0, i - before);
      const delta = signal[i + after] - signal[prior];
      if (delta < floor || energy[i + after] < 0.065) continue;
      // The mid estimate from broadband power must not count every kick twice.
      if (band === 'mid' && mid === energy && bass[i + after] - bass[prior] > delta * 0.85) continue;
      let first = prior;
      const threshold = signal[prior] + delta * 0.26;
      while (first < i + after && signal[first] < threshold) first++;
      const time = first / hz;
      const last = hits.at(-1);
      const strength = Math.min(1, delta * (band === 'mid' ? 2.2 : 1.55));
      if (hits.length > start && last && time - last.time < gap / hz) {
        if (last.strength >= strength) continue;
        hits.pop();
      }
      hits.push({ time, strength, band });
    }
  }
  return hits.sort((a, b) => a.time - b.time);
}
