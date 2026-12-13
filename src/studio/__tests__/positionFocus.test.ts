import { it, expect } from 'vitest';
import { positionStudy } from '../positionStudy';
import { checkPosition, focusPlot } from '../positionFocus';
import { ShowEngine } from '../engine';
import { axes } from '../heads';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { type Point3 } from '../scenic';

it('retains the third coordinate when aiming from a scaled two-dimensional drawing', () => {
  const s = positionStudy();
  const plot = { scale: 10, left: 30, bottom: 200, handles: [], bounds: [] };
  const mark: Point3 = [10, 3.1, 12];
  expect(focusPlot(s, 'front', plot, mark, 106, 93, 0.5)).toEqual([7.5, 10.5, 12]);
  expect(focusPlot(s, 'plan', plot, mark, 137, 48, 1)).toEqual([11, 3.1, 15]);
  expect(focusPlot(s, 'side', plot, mark, 420, -40, 0)).toEqual([10, 17, 28]);
});
it('isolates the test look and measures only available lamps with a solution', () => {
  const s = positionStudy(),
    v = s.venue;
  s.fixtures[0].enabled = false;
  const original = JSON.stringify(s);
  const target: Point3 = [16.5, 1.3, 14];
  const { show, aimed, total } = checkPosition(s, 0, target);
  expect([aimed, total]).toEqual([23, 24]);
  expect(checkPosition(s, 0, [14, 17, 14]).aimed).toBe(0);
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const frame = engine.render({
    show,
    cue: show.cues[0],
    time: 30,
    blackout: false,
    mix: 1,
    audio: EMPTY_AUDIO_ANALYSIS,
  });
  for (const [i, f] of s.fixtures.entries()) {
    const lit = !!frame.rgb.get(f.id)?.some((x) => x > 0);
    expect(lit).toBe(i > 0 && i < 24);
    if (!lit) continue;
    const { ray } = axes(f, frame.aim.get(f.id)!);
    const distance = (v.height * (1 - f.y) - target[1]) / ray.y;
    expect(f.x * v.width + ray.x * distance).toBeCloseTo(target[0], 4);
    expect(f.depth * v.depth + ray.depth * distance).toBeCloseTo(target[2], 4);
  }
  expect(JSON.stringify(s)).toBe(original);
});
