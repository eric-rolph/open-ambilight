import type { Show } from './model';
import { encodeDmx } from './patch';
import type { PlayerCore } from './playerCore';

/** Load the first transitions on a throwaway timeline. No transport, observer,
 * audio playback or shared motor history. The caller builds a fresh core for GO.
 * Work is capped independent of show length. Never advance a live player's clock. */
export function prepareTimeline(show: Show, rate: 40 | 44, create: () => PlayerCore) {
  const probe = create();
  if (probe.mode !== 'timeline' || probe.status().state !== 'ready')
    throw Error('Preparation requires a new timeline.');
  let wire: Uint8Array<ArrayBuffer> | undefined;
  let count = 0;
  probe.command('go', 0);
  for (let i = 0; i < Math.min(6, show.cues.length); i++) {
    const start = Math.ceil(show.cues[i].time * rate);
    const end = (show.cues[i + 1]?.time ?? show.duration) * rate;
    for (let k = start; k < end && k < start + 4; k++) {
      const now = 1000 * count / rate;
      probe.command('seek', now, k / rate);
      const frame = probe.tick(now);
      wire = encodeDmx(probe.patch, frame.rgb, false, frame.aim, wire);
      count++;
    }
  }
  return count;
}
