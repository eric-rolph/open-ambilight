import { it, expect } from 'vitest';
import { balanceDemo } from '../balanceTools';
import { packageDemo } from '../patchDesk';
import { Nightfall, NIGHTFALL_LENGTH } from '../nightfall';
import { showTravel } from '../showTravel';
import { rehearseFit } from '../motorRehearsal';
import { validateShow, type Show } from '../model';

it('keeps the touring show intact while reducing late moves on Nightfall', async () => {
  const show = packageDemo(balanceDemo().show);
  const demo = new Nightfall(Math.round(show.bpm));
  const probe = (t: number) => demo.analysis((t * NIGHTFALL_LENGTH) / show.duration, 1);
  const indices = show.cues.map((_, i) => i);
  const signal = new AbortController().signal;
  const sample = (s: Show) => showTravel(s, indices, signal, probe);
  const rows = await sample(show);
  const result = await rehearseFit(show, rows, undefined, sample, signal);
  expect(result.changed.length).toBeGreaterThan(0);
  const total = (list: typeof rows) => list.reduce((n, r) => n + r.issues, 0);
  expect(total(result.rows)).toBeLessThan(total(rows));
  expect(validateShow(result.show).cues.map(({ transition, ...cue }) => cue)).toEqual(
    show.cues.map(({ transition, ...cue }) => cue),
  );
}, 30000);
