import { it, expect } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { neutralArc } from '../arcLook';
import { ShowEngine } from '../engine';
import { validateShow, type Show } from '../model';
import { fitMotorTiming } from '../motorTiming';
import { createShow, fixture, makeLayer } from '../presets';
import { showTravel } from '../showTravel';
import { cueDuration } from '../transition';

const signal = new AbortController().signal;
const check = (s: Show, indices = [1]) => showTravel(s, indices, signal);
function testRig(count = 1) {
  const s = createShow('blank');
  s.fixtures = Array.from({ length: count }, (_, i) =>
    fixture('moving_head', i === 0 ? 'truss' : 'wings', 0.5, 0.5, 0.5, {
      panRate: 95,
      tiltRate: 70,
      settleSeconds: 0.25,
    }),
  );
  s.cues = s.cues.slice(0, 3).map((q, i) => ({
    ...q,
    time: i * 5,
    fade: i ? 2 : 0,
    layers: [
      makeLayer({
        signal: 'off',
        movement: 'hold',
        zoom: i ? 8 : 30,
        level: i ? 0.85 : 0.5,
        colors: i ? ['#2ca8ff', '#bd7ae0', '#f093c2'] : ['#ff6120', '#ffe36e', '#cafbdf'],
      }),
    ],
    focus: Object.fromEntries(
      s.fixtures.map((f) => [f.id, i === 1 ? { pan: 60, tilt: -24 } : { pan: -45, tilt: 18 }]),
    ),
  }));
  return validateShow(s);
}

function render(s: Show, age: number) {
  const e = new ShowEngine();
  e.prepare(s.fixtures);
  const q = s.cues[1];
  const frame = e.render({
    show: s,
    cue: q,
    previous: s.cues[0],
    mix: age / cueDuration(q),
    time: q.time + age,
    cueAge: age,
    blackout: false,
    audio: EMPTY_AUDIO_ANALYSIS,
  });
  return s.fixtures.map((f) => ({ rgb: [...frame.rgb.get(f.id)!], aim: e.outputAim.get(f.id)! }));
}

it('lands an entered-rate motor before the base fade ends while retaining RGB, optics and the final focus', async () => {
  const s = testRig();
  const before = structuredClone(s);
  const rows = await check(s);
  const fit = fitMotorTiming(s, rows);
  expect(fit.changed).toEqual([1]);
  expect(fit.skipped).toEqual([]);
  expect(s).toEqual(before);
  expect(fit.show.cues[1]).toEqual({
    ...s.cues[1],
    transition: {
      landPosition: true,
      parts: [
        {
          number: 1,
          name: 'Motor lead',
          fixtures: [s.fixtures[0].id],
          lanes: ['position'],
          delay: 0,
          duration: 1.5,
          ease: 'linear',
        },
      ],
    },
  });
  validateShow(fit.show);
  for (let i = 0; i <= 20; i++) {
    const [a] = render(s, i / 10),
      [b] = render(fit.show, i / 10);
    expect(b.rgb).toEqual(a.rgb);
    expect(b.aim.zoom).toEqual(a.aim.zoom);
    if (i === 20) expect(b.aim).toEqual(a.aim);
  }
  const [after] = await check(fit.show);
  expect(rows[0].lag).toBeGreaterThan(5);
  expect(after.lag).toBeLessThan(1);
  expect(after.issues).toBe(0);
  expect(after.measured).toBe(1);
});

it('locks a moving path to the original landing phase without changing its movement after the fade', async () => {
  const s = testRig();
  Object.assign(s.cues[1].layers[0], { movement: 'circle', travel: 0.65, speed: 1.25 });
  const fit = fitMotorTiming(s, await check(s));
  expect(fit.changed).toEqual([1]);
  expect(render(fit.show, 1.8)[0].aim.pan).toBeCloseTo(render(s, 2)[0].aim.pan);
  expect(render(fit.show, 2.2)).toEqual(render(s, 2.2));
});

it('retains unrelated parts and independent focus decisions on the same cue', async () => {
  const s = testRig(4);
  const [a, b, c, d] = s.fixtures;
  const q = s.cues[1];
  q.focus[d.id] = s.cues[0].focus[d.id];
  q.transition = {
    individual: {
      [b.id]: { tilt: { start: 0.25, end: 1, ease: 'out' } },
      [a.id]: { zoom: { start: 0.15, end: 0.8, ease: 'in' } },
    },
    parts: [
      {
        name: 'Color',
        number: 1,
        lanes: ['color'],
        fixtures: [a.id],
        delay: 0.4,
        duration: 1.5,
        ease: 'smooth',
      },
      {
        name: 'Hold pan',
        number: 3,
        lanes: ['pan'],
        fixtures: [c.id],
        delay: 0.4,
        duration: 1.6,
        ease: 'hold',
      },
    ],
  };
  const fit = fitMotorTiming(s, await check(s));
  expect(fit.changed).toEqual([1]);
  const t = fit.show.cues[1].transition!;
  expect(t.individual).toEqual(q.transition.individual);
  expect(t.parts!.slice(0, 2)).toEqual(q.transition.parts);
  expect(t.parts!.at(-1)).toMatchObject({ number: 2, fixtures: [a.id] });
  for (const age of [0.3, 0.6, 1.5, 1.85, 2]) {
    const result = render(fit.show, age),
      original = render(s, age);
    expect(result.slice(1)).toEqual(original.slice(1));
    expect(result[0].rgb).toEqual(original[0].rgb);
    expect(result[0].aim.zoom).toEqual(original[0].aim.zoom);
  }
  validateShow(fit.show);
});

it('groups compatible movers, splits incompatible travel windows and skips infeasible moves', async () => {
  const s = testRig(100);
  const [slow, settle, impossible] = s.fixtures;
  slow.panRate = 65;
  settle.settleSeconds = 0.75;
  impossible.panRate = 40;
  const rows = await check(s, [2, 1]);
  const fit = fitMotorTiming(s, rows);
  expect(fit.changed).toEqual([1, 2]);
  const parts = fit.show.cues[1].transition!.parts!;
  expect(parts).toHaveLength(2);
  expect(parts.flatMap((p) => p.fixtures)).not.toContain(impossible.id);
  expect(parts.find((p) => p.fixtures.includes(slow.id))!.duration).toBeGreaterThanOrEqual(105 / 65);
  expect(parts.find((p) => p.fixtures.includes(settle.id))!.duration).toBeLessThanOrEqual(1.25);
  expect(parts.flatMap((p) => p.fixtures)).toHaveLength(99);
  expect(fitMotorTiming(fit.show, rows).changed).toEqual([]);
  validateShow(fit.show);
});

it('protects later part clocks and handles the full 99-part capacity without renumbering', async () => {
  const s = testRig(99);
  const q = s.cues[1];
  const parts = s.fixtures.map((f, i) => ({
    number: i + 1,
    name: 'Color',
    fixtures: [f.id],
    lanes: ['color' as const],
    delay: 0,
    duration: 1,
    ease: 'linear' as const,
  }));
  q.transition = { parts };
  validateShow(s);
  const full = fitMotorTiming(s, await check(s));
  expect(full.show).toBe(s);
  expect(full.skipped[0].reason).toMatch(/part numbers/i);
  parts[0].duration = 2.5;
  const extended = fitMotorTiming(s, await check(s));
  expect(extended.show).toBe(s);
  expect(extended.skipped[0].reason).toMatch(/extends past/i);
});

it('leaves cuts, interruptions, marks, locked and managed cues alone with an explanation', async () => {
  const s = testRig();
  const [row] = await check(s);
  function skip(edit: (draft: Show) => void, reason: RegExp) {
    const draft = structuredClone(s);
    edit(draft);
    const result = fitMotorTiming(draft, [row]);
    expect(result.show).toBe(draft);
    expect(result.skipped).toEqual([{ index: 1, reason: expect.stringMatching(reason) }]);
  }
  skip((d) => (d.cues[1].fade = 0), /cut/i);
  skip((d) => (d.cues[2].time = 6), /interrupt/i);
  skip((d) => (d.cues[1].arc = { ...neutralArc(), locked: true }), /unlock/i);
  skip(
    (d) =>
      (d.cues[1].marks = {
        [s.fixtures[0].id]: { mode: 'early', delay: 0, duration: 0.5, settle: 0, lanes: ['pan'] },
      }),
    /Move in black/,
  );
  skip((d) => (d.referencePassages = [{ ids: [s.cues[1].id], start: 4, length: 4, score: '' }]), /Reference/);
  skip((d) => (d.cues[1].transition = { position: { start: 0, end: 1, ease: 'smooth' } }), /manual/i);
  skip(
    (d) =>
      (d.cues[1].transition = {
        parts: [
          {
            number: 1,
            name: 'Existing',
            delay: 0,
            duration: 1,
            lanes: ['position'],
            fixtures: [s.fixtures[0].id],
            ease: 'linear',
          },
        ],
      }),
    /position part/i,
  );
  expect(fitMotorTiming(s, [{ ...row, interrupted: true }]).changed).toEqual([]);
});

it('avoids affected fixtures during an existing dark move and reports insufficient time and travel stops', async () => {
  const s = testRig();
  s.fixtures[0].panRate = 40;
  expect(fitMotorTiming(s, await check(s)).skipped[0].reason).toMatch(/too short/i);
  const [row] = await check(s);
  row.checks[0].clipped = true;
  expect(fitMotorTiming(s, [row]).skipped[0].reason).toMatch(/clip/i);
  s.cues[1].layers = [];
  s.cues[2].marks = {
    [s.fixtures[0].id]: { mode: 'early', delay: 0, duration: 0.5, settle: 0, lanes: ['pan'] },
  };
  row.checks[0].clipped = false;
  expect(fitMotorTiming(s, [row]).skipped[0].reason).toMatch(/Move in black/i);
});
