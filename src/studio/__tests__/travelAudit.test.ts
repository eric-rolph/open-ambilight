import { describe, it, expect } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { createShow, fixture, makeLayer } from '../presets';
import { travelAudit } from '../travelAudit';

const signal = new AbortController().signal;
function setup() {
  const s = createShow('blank');
  const head = fixture('moving_head', 'truss');
  s.fixtures = [head];
  s.cues = s.cues.slice(0, 2).map((q, i) => ({
    ...q,
    time: i * 5,
    fade: i,
    layers: [makeLayer({ movement: 'hold', signal: 'off' })],
    focus: { [head.id]: i ? { pan: 70, tilt: -32 } : { pan: -50, tilt: 28 } },
  }));
  return { s, head };
}
const period = { go: 5, at: 6 };

describe('Main timeline yoke travel', () => {
  it('uses concurrent axes, combines known rates with estimates and charges settle only on a move', async () => {
    const { s, head } = setup();
    Object.assign(head, { panRate: 100, tiltRate: 20, settleSeconds: 0.25 });
    const saved = structuredClone(s);
    const [row, opening] = await travelAudit(s, [period, { go: 0, at: 0 }], signal);
    expect(s).toEqual(saved);
    expect(row).toMatchObject({
      fixture: 0,
      index: 0,
      pan: 120,
      tilt: -60,
      available: 1,
      measured: true,
      startPan: -50,
      startTilt: 28,
      targetPan: 70,
      targetTilt: -32,
      rateSeconds: 3,
      required: 3.25,
      settle: 0.25,
      clipped: false,
    });
    expect(opening).toMatchObject({
      index: 1,
      pan: 0,
      tilt: 0,
      required: 0,
      settle: 0,
      panError: 0,
      tiltError: 0,
    });
    delete head.tiltRate;
    expect((await travelAudit(s, [period], signal))[0]).toMatchObject({ required: 1.45, measured: false });
    delete head.panRate;
    delete head.settleSeconds;
    expect((await travelAudit(s, [period], signal))[0].required).toBeCloseTo(120 / 155);
  });
  it('retains the pre-cut position and simulates momentum through nearby landings', async () => {
    const { s } = setup();
    s.cues[1].fade = 0;
    const [cut, mid, late] = await travelAudit(
      s,
      [
        { go: 5, at: 5 },
        { go: 5, at: 5.2 },
        { go: 5, at: 7 },
      ],
      signal,
    );
    expect(cut.panError).toBeCloseTo(120, 5);
    expect(cut.tiltError).toBeCloseTo(60, 5);
    expect(mid.panError).toBeGreaterThan(85);
    expect(mid.panError).toBeLessThan(cut.panError);
    expect(late.panError).toBeLessThan(0.01);
    expect(late.tiltError).toBeLessThan(0.01);
  });
  it('respects individual part delays even after the main fade is over', async () => {
    const { s, head } = setup();
    s.cues[1].transition = {
      parts: [
        {
          number: 1,
          name: 'Late pan',
          fixtures: [head.id],
          lanes: ['pan'],
          delay: 1,
          duration: 2,
          ease: 'linear',
        },
      ],
    };
    const [start, mid, end] = await travelAudit(s, [period, { go: 5, at: 7 }, { go: 5, at: 8 }], signal);
    expect(start.pan).toBeCloseTo(0);
    expect(start.tilt).toBeCloseTo(-60);
    expect(mid.pan).toBeCloseTo(60);
    expect(end.pan).toBeCloseTo(120);
  });
  it('audits only patched active axes and reports saturated requests', async () => {
    const { s, head } = setup();
    head.personality = {
      manufacturer: 'Studio',
      name: 'Test',
      mode: 'Tilt',
      cells: 1,
      panRange: 360,
      tiltRange: 50,
      channels: [
        { name: 'Tilt', role: 'tilt' },
        { name: 'Master', role: 'dimmer' },
      ],
    };
    head.tiltRate = 25;
    head.settleSeconds = 0;
    s.fixtures.unshift(fixture('spot', 'truss'), fixture('moving_head', 'wings'), fixture('strip', 'truss'));
    s.fixtures.push({ ...head, id: 'disabled', enabled: false });
    s.levels.wings = 0;
    const rows = await travelAudit(s, [period], signal);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      fixture: 3,
      pan: 0,
      panError: 0,
      tilt: -50,
      clipped: true,
      measured: true,
      required: 2,
    });
    s.master = 0;
    expect(await travelAudit(s, [period], signal)).toEqual([]);
  });
  it('uses the motor axis of a vertically mounted pixel bar, including its mounting sense', async () => {
    const { s, head } = setup();
    s.fixtures = [
      fixture('strip', 'truss', 0.5, 0.5, 0.5, {
        id: head.id,
        optic: 'batten',
        rotation: -90,
        ledCount: 2,
        personality: {
          manufacturer: 'Studio',
          name: 'Bar',
          mode: 'Vertical',
          cells: 2,
          panRange: 360,
          tiltRange: 180,
          channels: [
            { name: 'Tilt', role: 'tilt' },
            { name: 'Master', role: 'dimmer' },
          ],
        },
      }),
    ];
    const [bar] = await travelAudit(s, [period], signal);
    expect(bar).toMatchObject({
      pan: 0,
      panError: 0,
      startTilt: 50,
      targetTilt: -70,
      tilt: -120,
      clipped: false,
    });
    expect(bar.required).toBeCloseTo(120 / 115);
  });
  it('excludes house-only movement and includes native dark positioning before the reveal', async () => {
    const { s, head } = setup();
    s.cues[0].layers[0].movement = 'canopy';
    const [house] = await travelAudit(s, [{ go: 0.1, at: 1.5 }], signal);
    expect(house).toMatchObject({ pan: 0, tilt: 0, panError: 0, tiltError: 0 });
    s.cues.splice(1, 0, { ...s.cues[0], id: 'dark', time: 1, fade: 0, layers: [], focus: {} });
    s.cues[2].marks = {
      [head.id]: { mode: 'early', delay: 0, duration: 2, settle: 0.5, lanes: ['pan', 'tilt'] },
    };
    const [move, reveal] = await travelAudit(s, [{ go: 1, at: 3 }, period], signal);
    expect(move.pan).toBeCloseTo(120);
    expect(reveal).toMatchObject({ pan: 0, tilt: 0, required: 0 });
    expect(reveal.panError).toBeLessThan(0.01);
  });
  it('bounds sparse warmup work, probes exact show times in order and cancels cleanly', async () => {
    const { s } = setup();
    s.duration = 600;
    s.cues[1].time = 500;
    const sampled: number[] = [];
    await travelAudit(
      s,
      [
        { go: 500, at: 501 },
        { go: 0, at: 0 },
      ],
      signal,
      (t) => {
        sampled.push(t);
        return EMPTY_AUDIO_ANALYSIS;
      },
    );
    expect(sampled).toContain(500);
    expect(sampled.at(-1)).toBe(501);
    expect(sampled.length).toBeLessThan(155);
    expect(sampled.every((t, i) => !i || t > sampled[i - 1])).toBe(true);
    const controller = new AbortController();
    await expect(
      travelAudit(s, [period], controller.signal, () => {
        controller.abort();
        return EMPTY_AUDIO_ANALYSIS;
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await expect(travelAudit(s, [], controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(travelAudit(s, [{ go: 2, at: 1 }], signal)).rejects.toThrow(/GO/);
  });
});
