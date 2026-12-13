import { it, expect, vi } from 'vitest';
import { saveFollow, readFollow, direction, oscSession } from '../followSession';
import { setupDefault } from '../followRoute';
import { onFloor } from '../followPlot';
import { cameraFor, cameraAngles } from '../gpu/camera';
import { fixture } from '../presets';

const v = { width: 12, depth: 10, height: 10 },
  head = fixture('moving_head', 'truss'),
  b = fixture('moving_head', 'rim');
const corners = [
  { x: 0.25, y: 0.3 },
  { x: 0.78, y: 0.29 },
  { x: 0.96, y: 0.85 },
  { x: 0.04, y: 0.8 },
];

it('round-trips a hand pickup on the floor in every 3D camera', () => {
  for (const pose of cameraAngles) {
    const c = cameraFor(v, pose, 1200, 530);
    const p = c.project(0.37, 1, 0.61);
    const focus = onFloor(v, c, 1200, 530, p.x, p.y)!;
    expect(focus.x).toBeCloseTo(0.37, 5);
    expect(focus.y).toBeCloseTo(0.61, 5);
  }
});
it('recalls calibrated setups by fixture ID, never recalling performers, authority or hardware output', () => {
  const file = saveFollow(v, [head, b], [1, 0], corners, setupDefault);
  const restored = readFollow(file, [b, head], v);
  expect(restored).toEqual({ width: 12, depth: 10, assigned: [0, 1], setup: setupDefault, corners });
  expect(() => readFollow(file, [head], v)).toThrow(/stage/);
  expect(() => readFollow(file, [head, b], { ...v, width: 15 })).toThrow(/stage/);
  const data = JSON.parse(file);
  data.setup.level = 2;
  expect(() => readFollow(JSON.stringify(data), [head, b])).toThrow(/valid/);
  data.setup.level = 1;
  data.corners.fill({ x: 1, y: 1 });
  expect(() => readFollow(JSON.stringify(data), [head, b])).toThrow();
});
it('understands scoped directions and rejects missing performers or wrong units', () => {
  const go = (s: string) => direction(s, [1, 2, 4]);
  expect(go('Group P01 and P04')).toEqual({ mode: 'group', ids: [1, 4] });
  expect(go('Follow 2')).toEqual({ mode: 'single', ids: [2] });
  expect(go('split all')).toEqual({ mode: 'split', ids: [1, 2, 4] });
  expect(go('beam 2.7 m')).toEqual({ key: 'diameter', value: 2.7 });
  expect(go('dim to 68%')).toEqual({ key: 'level', value: 0.68 });
  for (const s of ['solo 8', 'level 110%', 'height 50%', 'diameter 0', 'take control'])
    expect(() => go(s)).toThrow();
});
it('emits only the latest OSC target batch and releases ownership after an outstanding request', async () => {
  const sent: string[] = [];
  let finish!: () => void;
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    sent.push(String(init.body));
    if (sent.length === 1)
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    return { ok: true };
  });
  try {
    const send = oscSession(() => {
      throw Error('unexpected failure');
    });
    const focus = { point: { x: 0.45, y: 0.8, depth: 0.3 }, diameter: 2.2, ids: [1], gain: 0.6 };
    send.output(0, [focus], 1.6);
    send.output(80, [focus], 1.6);
    send.stop();
    finish();
    await vi.waitFor(() => expect(sent.length).toBe(2));
    expect(JSON.parse(sent[0])).toEqual({
      targets: [{ x: 0.45, depth: 0.3, height: 1.6, slot: 1, gain: 0.6, diameter: 2.2 }],
    });
    expect(JSON.parse(sent[1])).toEqual({ targets: [] });
  } finally {
    vi.unstubAllGlobals();
  }
});
