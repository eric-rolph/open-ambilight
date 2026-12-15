import { validateShow, type Show } from './model';
import { editTracking, type Attribute, type Operation } from './tracking';

/** A separate Nightfall project. Keep the released concert arrangement untouched. */
export function trackingStudy(base: Show): Show {
  const f = base.fixtures.find((f) => f.enabled && f.kind === 'moving_head') ?? base.fixtures[0];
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
  return validateShow({ ...base, name: 'Nightfall · Tracking rehearsal', cues });
}
