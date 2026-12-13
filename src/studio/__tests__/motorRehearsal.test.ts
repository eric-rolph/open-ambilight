import { it, expect } from 'vitest';
import { balanceDemo } from '../balanceTools';
import { packageDemo } from '../patchDesk';
import { Nightfall, NIGHTFALL_LENGTH } from '../nightfall';
import { showTravel } from '../showTravel';
import { rehearseFit } from '../motorRehearsal';
import { validateShow, type Show } from '../model';
import { createShow, fixture, makeLayer } from '../presets';
import { reviewMoves } from '../motorReview';

it('keeps the touring show intact while reducing late moves on Nightfall', async () => {
  const show = packageDemo(balanceDemo().show);
  const demo = new Nightfall(Math.round(show.bpm));
  const probe = (t: number) => demo.analysis((t * NIGHTFALL_LENGTH) / show.duration, 1);
  const indices = show.cues.map((_, i) => i);
  const signal = new AbortController().signal;
  const sample = (s: Show) => showTravel(s, indices, signal, probe);
  const rows = await sample(show);
  let passes = 0;
  const result = await rehearseFit(
    show,
    rows,
    undefined,
    (s) => {
      passes++;
      return sample(s);
    },
    signal,
  );
  expect(passes).toBeLessThanOrEqual(3);
  expect(result.changed.length).toBeGreaterThanOrEqual(10);
  const total = (list: typeof rows) => list.reduce((n, r) => n + r.issues, 0);
  // An all-or-nothing retry used to leave 793 of the 832 flags on this rig.
  expect(total(result.rows)).toBeLessThan(total(rows) * 0.65);
  expect(reviewMoves(rows, result.rows)).toEqual({ improved: result.changed, conflicts: [] });
  expect(validateShow(result.show).cues.map(({ transition, ...cue }) => cue)).toEqual(
    show.cues.map(({ transition, ...cue }) => cue),
  );
}, 30000);

function nativeRig() {
  const s = createShow('blank');
  s.fixtures = Array.from({ length: 4 }, () => fixture('moving_head', 'truss'));
  s.cues = s.cues.slice(0, 3).map((q, i) => ({
    ...q,
    time: 5 * i,
    fade: i ? 2 : 0,
    layers: [makeLayer({ movement: 'hold', signal: 'off' })],
    focus: Object.fromEntries(s.fixtures.map((f) => [f.id, { pan: i === 1 ? 50 : -50, tilt: 0 }])),
  }));
  s.cues[1].transition = {
    parts: [
      {
        number: 4,
        name: 'Lens',
        fixtures: [s.fixtures[0].id],
        lanes: ['zoom'],
        delay: 0,
        duration: 0.5,
        ease: 'in',
      },
    ],
  };
  // The slower motor limits the shared part to a longer duration.
  s.fixtures[0].panRate = 60;
  return validateShow(s);
}

it('removes only the conflicting motor including a regression in a later, unedited cue', async () => {
  const s = nativeRig();
  const signal = new AbortController().signal;
  const sample = (show: Show) => showTravel(show, [1, 2], signal);
  const rows = await sample(s);
  const proposals: Show[] = [];
  const result = await rehearseFit(
    s,
    rows,
    1,
    async (draft) => {
      proposals.push(draft);
      const test = await sample(draft);
      // Simulate drift on one axis and carry-over on a different mover.
      if (proposals.length === 1) {
        test[0].checks.find((c) => c.fixture === 0)!.targetPan += 1;
        test[1].checks.find((c) => c.fixture === 1)!.tiltError += 1;
      }
      return test;
    },
    signal,
  );
  expect(proposals).toHaveLength(2);
  expect(result.show).toBe(proposals[1]);
  expect(result.changed).toEqual([1]);
  expect(result.rows).toEqual(await sample(result.show));
  expect(result.show.cues[2]).toBe(s.cues[2]);
  const parts = result.show.cues[1].transition!.parts!;
  expect(parts).toHaveLength(2);
  expect(parts[0]).toEqual(s.cues[1].transition!.parts![0]);
  expect(parts[1].fixtures).toEqual(s.fixtures.slice(2).map((f) => f.id));
  expect(parts[1].duration).toBe(proposals[0].cues[1].transition!.parts![1].duration);
});

it('returns the untouched draft if conflicts persist on the third simulation', async () => {
  const s = nativeRig();
  const signal = new AbortController().signal;
  const rows = await showTravel(s, [1, 2], signal);
  let runs = 0;
  const result = await rehearseFit(
    s,
    rows,
    1,
    async (draft) => {
      const fresh = await showTravel(draft, [1, 2], signal);
      fresh[0].checks.find((c) => c.fixture === runs)!.targetTilt += 1;
      runs++;
      return fresh;
    },
    signal,
  );
  expect(runs).toBe(3);
  expect(result.changed).toEqual([]);
  expect(result.show).toBe(s);
  expect(result.rows).toBe(rows);
});

it('honours cancellation before processing and after sampling', async () => {
  const s = nativeRig(),
    control = new AbortController();
  const rows = await showTravel(s, [1, 2], control.signal);
  let runs = 0;
  const run = () =>
    rehearseFit(
      s,
      rows,
      1,
      async () => {
        runs++;
        control.abort();
        return rows;
      },
      control.signal,
    );
  await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
  await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
  expect(runs).toBe(1);
});
