import type { Show } from './model';
import { exportReaper } from './reaperExchange';

// Build marker-only projects with the same writer used by File Exchange.
// No media, device state or actual session file is needed for the exercise.
export function practiceReturn(show: Show): [File[], File, File] {
  const delayed = new Map<number, number>();
  for (let i = 1; i < show.cues.length && delayed.size < 2; i++) {
    const time = show.cues[i].time;
    const next = show.cues[i + 1]?.time ?? show.duration;
    if (next - time >= 0.25) delayed.set(i, time + 0.125);
  }
  const first = delayed.keys().next().value;
  const sample = (name: string, version: 'original' | 'sent' | 'return') => {
    const cues = show.cues.map((cue, i) =>
      delayed.has(i) && (version === 'original' || (version === 'return' && i === first))
        ? { ...cue, time: delayed.get(i)! }
        : cue,
    );
    const bpm = version === 'return' ? show.bpm + (show.bpm >= 200 ? -1 : 1) : show.bpm;
    return new File([exportReaper({ ...show, cues, bpm }).slice()], 'Practice - ' + name + '.rpp');
  };
  return [[sample('Original', 'original')], sample('Sent', 'sent'), sample('Simulated return', 'return')];
}
