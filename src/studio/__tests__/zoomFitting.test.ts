import { it, expect } from 'vitest';
import { neutralArc } from '../arcLook';
import { makeExecutor } from '../executorDesign';
import { planMarks } from '../marks';
import { validateShow, type Show } from '../model';
import { tracePlayer } from '../outputTrace';
import { autoPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import { zoomArrivals } from '../zoomArrivals';
import { rehearseZoomFit } from '../zoomFitting';

const signal = new AbortController().signal;
const sample = (show: Show, indices: number[]) => zoomArrivals(show, indices, signal);
const rivale = touringModes().find((m) => m.catalog === 'rivale-65')!;
function rig(count = 2) {
  const s = createShow('blank');
  s.master = s.levels.truss = 1;
  s.duration = 14;
  s.fixtures = Array.from({ length: count }, (_, i) => {
    const lamp = applyPersonality(
      fixture('moving_head', 'truss', 0.5, 0.2, 0.5, { id: 'lamp' + i }),
      rivale,
      true,
    );
    return { ...lamp, zoomRate: 30, settleSeconds: 0.2 };
  });
  s.fixtures = autoPatch(s.fixtures);
  s.cues = [0, 3, 7, 10].map((time, i) => ({
    ...s.cues[0],
    id: 'cue' + i,
    time,
    fade: [0, 0, 0.2, 2][i],
    layers: [
      makeLayer({
        effect: 'solid',
        target: 'all',
        signal: 'off',
        movement: 'hold',
        level: i === 1 ? 0 : 1,
        zoom: i === 2 ? 40 : 10,
        gobo: i === 3 ? 'dots' : 'open',
      }),
    ],
  }));
  return validateShow(s);
}
async function fit(s: Show, indices = [2, 3]) {
  const rows = await sample(s, indices);
  return rehearseZoomFit(s, rows, undefined, sample, signal);
}

it('prepares a fast entrance in black and releases a measured zoom before the following fade ends', async () => {
  const s = rig();
  const saved = structuredClone(s);
  const rows = await sample(s, [2, 3]);
  expect(rows.map((r) => r.issues)).toEqual([2, 2]);
  const result = await rehearseZoomFit(s, rows, undefined, sample, signal);
  expect(result.changed, JSON.stringify([...result.notes])).toEqual([2, 3]);
  expect(result.rows.map((r) => r.issues)).toEqual([0, 0]);
  expect(result.rows[0].checks[0].goLate).toBe(0);
  expect(result.rows[0].checks[0].goZoom).toBeCloseTo(40);
  expect(result.rows[1].checks[0].error).toBeLessThan(0.5);
  expect(result.rows).toEqual(await sample(result.show, [2, 3]));
  expect(s).toEqual(saved);
  const adjusted = result.show;
  validateShow(adjusted);
  expect(adjusted.cues[1]).toBe(s.cues[1]);
  expect(adjusted.cues[2].transition).toBeUndefined();
  expect(planMarks(adjusted)).toMatchObject(
    [0, 1].map((fixture) => ({
      fixture,
      status: 'ready',
      dark: 1,
      target: 2,
      mark: { lanes: ['zoom'] },
    })),
  );
  expect(adjusted.cues[3].transition).toEqual({
    parts: [
      {
        name: 'Zoom lead',
        number: 1,
        delay: 0,
        duration: 1.675,
        lanes: ['zoom'],
        fixtures: ['lamp0', 'lamp1'],
        ease: 'linear',
      },
    ],
  });
  const music = { audio: 'clock', sensitivity: 1 } as const;
  const before = tracePlayer(s, music, 0),
    after = tracePlayer(adjusted, music, 0);
  const zoomChannels = new Set(
    before.patch.rows.flatMap((row) => [10, 11].map((i) => i + row.spans[0].offset)),
  );
  for (let ms = 0; ms < 14000; ms += 25) {
    const a = before.read(ms),
      b = after.read(ms);
    for (let c = 0; c < a.length; c++)
      if (!zoomChannels.has(c) && a[c] !== b[c])
        throw Error('Unexpected channel ' + (c + 1) + ' change at ' + ms + ' ms');
  }
});

it('preserves every authored beam window, mark, operator track and unrelated part on a mixed cue', async () => {
  const s = rig(7);
  const q = s.cues[3];
  const part = {
    name: 'Authored',
    number: 1,
    delay: 0,
    duration: 1.8,
    lanes: ['color' as const],
    fixtures: ['lamp0'],
    ease: 'linear' as const,
  };
  q.transition = {
    parts: [part, { ...part, number: 3, lanes: ['beam'], fixtures: ['lamp1'] }],
    individual: {
      lamp2: { zoom: { start: 0, end: 1, ease: 'in' } },
      lamp3: { beam: { start: 0, end: 1, ease: 'linear' } },
    },
  };
  q.marks = { lamp4: { mode: 'early', duration: 0.1, delay: 0, settle: 0, lanes: ['pan'] } };
  q.tracking = { lamp5: { zoom: { owner: 'operator', kind: 'move', value: 10, protected: true } } };
  delete s.fixtures[6].zoomRate;
  const saved = structuredClone(s);
  const result = await fit(s, [3]);
  expect(result.changed).toEqual([3]);
  expect(result.show.cues[3].transition?.parts).toEqual([
    ...q.transition.parts!,
    expect.objectContaining({ number: 2, fixtures: ['lamp0'], lanes: ['zoom'] }),
  ]);
  expect(result.show.cues[3].transition?.individual).toBe(q.transition.individual);
  expect(result.show.cues[3].marks).toBe(q.marks);
  expect(result.show.cues[3].tracking).toBe(q.tracking);
  expect(s).toEqual(saved);
  validateShow(result.show);
});

it('does not mark through an executor, a changing visible fade-down or an early stack trigger', async () => {
  const s = rig(1);
  const ex = { ...makeExecutor(1, [s.cues[0]]), motion: true, attack: 0, release: 0 };
  s.executors = [ex];
  s.take = [
    { executor: ex.id, action: 'go', at: 4 },
    { executor: ex.id, action: 'off', at: 5 },
  ];
  expect((await fit(s, [2])).show).toBe(s);
  delete s.take;
  s.cues[1].fade = 1;
  const interrupted = await fit(s, [2]);
  expect(interrupted.show).toBe(s);
  expect(interrupted.notes.get(2)).toMatch(/visible/);
  s.cues[1].fade = 0;
  s.cues[2].trigger = { kind: 'time', value: 0.7 };
  expect((await fit(s, [2])).show).toBe(s);
});

it('guards target and source locks, inherited protected releases, saved passages and manual timing', async () => {
  const s = rig(1);
  const rows = await sample(s, [2, 3]);
  async function skip(edit: (draft: Show) => void, index = 2) {
    const d = structuredClone(s);
    edit(d);
    const result = await rehearseZoomFit(
      d,
      rows,
      index,
      async () => {
        throw Error('Expected no new clock');
      },
      signal,
    );
    expect(result.show).toBe(d);
    expect(result.notes.has(index)).toBe(true);
  }
  await skip((d) => (d.cues[1].arc = { ...neutralArc(), locked: true }));
  await skip((d) => (d.cues[2].arc = { ...neutralArc(), locked: true }));
  await skip((d) => (d.cues[2].program = { pinned: ['marks'] }));
  await skip((d) => (d.cues[3].program = { pinned: ['transition'] }), 3);
  await skip(
    (d) =>
      (d.cues[0].tracking = {
        lamp0: { zoom: { value: null, kind: 'move', owner: 'operator', protected: true } },
      }),
  );
  await skip((d) => (d.referencePassages = [{ ids: ['cue2'], start: 7, length: 3, score: '' }]));
  await skip((d) => (d.cues[2].transition = { beam: { start: 0, end: 1, ease: 'out' } }));
  await skip((d) => (d.cues[3].transition = { groups: { truss: { start: 0, end: 1 } } }), 3);
  await skip((d) => (d.cues[3].transition = { stagger: 0.2, order: 'center' }), 3);
  await skip(
    (d) =>
      (d.cues[2].layers[0].choreography = {
        beats: 4,
        loop: true,
        keys: [
          { at: 0, zoom: 40, ease: 'linear' },
          { at: 4, zoom: 30, ease: 'linear' },
        ],
      }),
  );
});

it('samples unselected downstream cues, removes only the regressing fixture and verifies again', async () => {
  const s = rig(3);
  const rows = await sample(s, [2]);
  const attempts: Show[] = [];
  const result = await rehearseZoomFit(
    s,
    rows,
    2,
    async (show, ids) => {
      const revised = await sample(show, ids);
      if (show === s) expect(ids).toEqual([1, 3]);
      else {
        expect(ids).toEqual([1, 2, 3]);
        attempts.push(show);
        if (attempts.length === 1) {
          revised[2].checks[1].peakError += 2;
          revised[1].checks[0].targetZoom += 1;
        }
      }
      return revised;
    },
    signal,
  );
  expect(attempts.length).toBe(2);
  expect(result.show).toBe(attempts[1]);
  expect(result.changed).toEqual([2]);
  expect(Object.keys(result.show.cues[2].marks!)).toEqual(['lamp2']);
  expect(result.rows).toEqual(await sample(result.show, [2]));
});

it('rejects partial coverage, changed clocks and new errors on unrelated lenses', async () => {
  const s = rig();
  delete s.fixtures[1].zoomRate;
  const rows = await sample(s, [3]);
  const run = (change: (r: typeof rows) => void) =>
    rehearseZoomFit(
      s,
      rows,
      3,
      async (show, ids) => {
        const revised = await sample(show, ids);
        change(revised);
        return revised;
      },
      signal,
    );
  expect((await run((r) => (r[0].checks[1].error += 1))).show).toBe(s);
  await expect(run((r) => r[0].checks.pop())).rejects.toThrow(/coverage/);
  await expect(run((r) => (r[0].at += 0.05))).rejects.toThrow(/timing/);
  await expect(run((r) => r.pop())).rejects.toThrow(/coverage/);
});

it('honours cancellation before processing, after baseline extension, and after rehearsal', async () => {
  const s = rig(1);
  for (const indices of [[2], [3]]) {
    const rows = await sample(s, indices);
    const ctrl = new AbortController();
    let calls = 0;
    const run = () =>
      rehearseZoomFit(
        s,
        rows,
        undefined,
        async () => {
          calls++;
          ctrl.abort();
          return rows;
        },
        ctrl.signal,
      );
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBe(1);
  }
});

it('fits from the outgoing lens, including a stable fade to black, and accepts measured speeds with no dwell entry', async () => {
  const s = rig(1);
  const f = s.fixtures[0];
  delete f.settleSeconds;
  s.cues[1].layers[0].level = 1;
  s.cues[1].fade = 0.8;
  s.cues[1].tracking = { lamp0: { level: { value: 0, kind: 'move', owner: 'operator' } } };
  s.cues[2].tracking = { lamp0: { level: { value: 1, kind: 'move', owner: 'operator' } } };
  const result = await fit(s);
  expect(result.changed, JSON.stringify([...result.notes])).toEqual([2, 3]);
  expect(result.show.cues[2].marks!.lamp0.duration).toBe(1);
  expect(result.rows.map((r) => r.issues)).toEqual([0, 0]);
  const [a] = await sample(s, [1]),
    [b] = await sample(result.show, [1]);
  expect(a.checks[0].dark).toBe(false);
  expect(a.checks[0].litHash).toBe(b.checks[0].litHash);
});

it('splits incompatible rate and dwell budgets without guessing unmeasured or clipped endpoints', async () => {
  const s = rig(5);
  s.fixtures[0].settleSeconds = 0.55;
  s.fixtures[1].zoomRate = 20;
  delete s.fixtures[3].zoomRate;
  const rows = await sample(s, [3]);
  rows[0].checks[4].clipped = true;
  const result = await rehearseZoomFit(s, rows, undefined, sample, signal);
  expect(result.changed).toEqual([3]);
  const parts = result.show.cues[3].transition!.parts!;
  expect(parts).toHaveLength(2);
  expect(parts[0].fixtures).toEqual(['lamp0', 'lamp2']);
  expect(parts[1].fixtures).toEqual(['lamp1']);
  expect(parts[1].duration).toBeGreaterThanOrEqual(1.5);
  expect(result.notes.get(3)).toMatch(/clipped/);
});

it('refuses a part when all 99 clocks are occupied and skips an interrupted fade', async () => {
  const s = rig(99);
  s.cues[3].transition = {
    parts: s.fixtures.map((f, i) => ({
      name: 'Part ' + i,
      number: i + 1,
      fixtures: [f.id],
      lanes: ['color'],
      ease: 'linear',
      delay: 0,
      duration: 1,
    })),
  };
  const full = await fit(s, [3]);
  expect(full.show).toBe(s);
  expect(full.notes.get(3)).toMatch(/part numbers/);
  const short = rig(1);
  short.duration = 11;
  const skipped = await fit(short, [3]);
  expect(skipped.show).toBe(short);
  expect(skipped.notes.get(3)).toMatch(/uninterrupted/);
});

it('fails closed after three conflicting simulations and never accepts an unverified subset', async () => {
  const s = rig(4);
  let passes = 0;
  const rows = await sample(s, [3]);
  const result = await rehearseZoomFit(
    s,
    rows,
    3,
    async (show, ids) => {
      const revised = await sample(show, ids);
      revised[0].checks[passes++].issue = true;
      return revised;
    },
    signal,
  );
  expect(passes).toBe(3);
  expect(result.show).toBe(s);
  expect(result.rows).toBe(rows);
  expect(result.changed).toEqual([]);
});
