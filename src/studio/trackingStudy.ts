import { validateShow, type Show } from './model';
import { autoPatch } from './patch';
import { applyPersonality } from './personalities';
import { touringModes } from './touring';
import { editTracking, type Attribute, type Operation } from './tracking';

/** A separate Nightfall project. Keep the released concert arrangement untouched. */
export function trackingStudy(base: Show): Show {
  const lead = base.fixtures.find((f) => f.enabled && f.kind === 'moving_head')!;
  // The generic head has no zoom channel. Fit one profiled special and
  // re-address the rehearsal copy to make room for its 42-channel footprint.
  const profile = touringModes().find((p) => p.catalog === 'rivale-42')!;
  const f = applyPersonality(lead, profile, true);
  const fixtures = autoPatch(base.fixtures.map((unit) => unit === lead ? f : unit));
  let cues = base.cues;
  function write(index: number, attr: Attribute, operation: Operation, value?: number | string) {
    cues = editTracking(cues, { index, id: f.id, attr, operation, value, owner: 'operator' });
  }
  write(0, 'level', 'track', 0.4);
  write(0, 'color', 'track', '#f8a761');
  write(1, 'level', 'only', 0.7);
  write(3, 'color', 'track', '#6ecdfc');
  write(4, 'level', 'block');
  write(5, 'color', 'only', '#bc86ff');
  write(6, 'level', 'track', 0.9);
  write(7, 'color', 'release');
  write(7, 'level', 'release');
  // Track a focus through the first build, briefly punch in, then free
  // the axes independently for the layer movement on the downbeat.
  write(0, 'pan', 'track', 36);
  write(0, 'tilt', 'track', 23);
  write(0, 'zoom', 'track', 26);
  write(0, 'gobo', 'track', 'petals');
  write(1, 'pan', 'only', 18);
  write(1, 'zoom', 'only', 8);
  write(2, 'tilt', 'release');
  write(3, 'gobo', 'only', 'bars');
  write(3, 'pan', 'release');
  write(3, 'zoom', 'release');
  write(5, 'gobo', 'release');
  return validateShow({ ...base, name: 'Nightfall · Tracking rehearsal', fixtures, cues });
}
