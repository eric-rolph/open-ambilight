import { it, expect } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { validateShow, type Show } from '../model';
import { createShow, makeLayer } from '../presets';
import { ShowEngine } from '../engine';
import { HeadDrive, axes } from '../heads';
import { makePath } from '../pathDirector';
import { sampleFocusPath } from '../focusPath';
import { cameraAngles, cameraFor } from '../gpu/camera';
import { stageDrag } from '../pathStage';

it('keeps the selected stage depth or height across all seven cameras', () => {
  const s = createShow('arena'),
    v = s.venue;
  const start = { x: 0.3, y: 0.76, depth: 0.55 };
  for (const [i, angle] of cameraAngles.entries()) {
    const c = cameraFor(v, angle, 584, 312);
    for (const level of [false, true]) {
      const end = level ? { ...start, x: 0.34, depth: 0.67 } : { ...start, x: 0.38, y: 0.67 };
      const b = c.project(end.x, end.y, end.depth),
        a = c.project(start.x, start.y, start.depth);
      const actual = { ...start, ...stageDrag(v, i, 584, 312, start, b.x - a.x, b.y - a.y, level) };
      expect(actual.depth).toBeCloseTo(end.depth, 7);
      expect(actual.y).toBeCloseTo(end.y, 7);
      expect(actual.x).toBeCloseTo(end.x, 7);
    }
  }
});
function study() {
  const show = createShow('arena');
  show.cues = show.cues.slice(0, 1);
  const path = makePath('arc', { duration: 15, bpm: 128, venue: show.venue });
  show.cues[0].layers = [makeLayer({ target: 'truss', signal: 'off', effect: 'solid', focusPath: path })];
  return { show: validateShow(show), path };
}
function player(show: Show) {
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  return (t: number, wall: number | null = t) => {
    engine.render({
      show,
      cue: show.cues[0],
      mix: 1,
      blackout: false,
      audio: EMPTY_AUDIO_ANALYSIS,
      time: t,
      motionTime: wall ?? undefined,
    });
    return engine.outputAim;
  };
}
it.each([30, 60, 120])('reduces performer lag at %i Hz against a stationary-target drive', (hz) => {
  const { show, path } = study(),
    v = show.venue;
  const run = player(show);
  const heads = show.fixtures.filter((f) => f.group === 'truss').slice(0, 12);
  const drives = heads.map((f) => new HeadDrive(f));
  const exact = player(show);
  const deviations: number[] = [];
  let n = 0,
    oldSum = 0,
    sum = 0;
  for (let tick = 0; tick <= 15 * hz; tick++) {
    const time = tick / hz,
      actual = run(time),
      point = sampleFocusPath(path, time);
    const reference = exact(time, null);
    for (const [i, f] of heads.entries()) {
      const aim = actual.get(f.id)!;
      const intended = reference.get(f.id)!;
      const ordinary = drives[i].update({ pan: intended.pan, tilt: intended.tilt }, time);
      const a = (point.x - f.x) * v.width,
        b = (point.y - f.y) * v.height,
        c = (point.depth - f.depth) * v.depth;
      const r = Math.hypot(a, b, c);
      const error = (x: typeof aim) => {
        const { ray } = axes(f, x);
        return Math.hypot(ray.x * r - a, ray.y * r - b, ray.depth * r - c);
      };
      const d = error(aim);
      deviations.push(d);
      sum += d;
      oldSum += error(ordinary);
      n++;
    }
  }
  const p95 = deviations.sort((a, b) => a - b)[Math.floor(0.95 * n)];
  console.log(hz, 'Hz · baseline', oldSum / n, 'm · tracking', sum / n, 'm · p95', p95, 'm');
  expect(sum).toBeLessThan(oldSum * 0.3);
  expect(p95).toBeLessThan(0.09);
});
it('keeps motor speed bounded on cuts, stutters and resumed playback', () => {
  const { show, path } = study();
  path.keys[0].curve = 'hold';
  const run = player(show);
  const id = show.fixtures[5].id;
  let before = run(0).get(id)!;
  for (const [position, wall, limit] of [
    [3.7, 0.016, 0.016],
    [3.76, 0.032, 0.016],
    [3.8, 0.032, 0],
    [10, 5, 0.1],
    [0, 5.01, 0.01],
  ]) {
    const after = run(position, wall).get(id)!;
    expect(Math.abs(after.pan - before.pan)).toBeLessThanOrEqual(limit * 155 + 1e-8);
    expect(Math.abs(after.tilt - before.tilt)).toBeLessThanOrEqual(limit * 115 + 1e-8);
    before = after;
  }
});
