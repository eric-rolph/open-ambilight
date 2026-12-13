import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine, type Playback } from '../engine';
import { Nightfall } from '../nightfall';
import { aimAtPoint, along, axes, HeadDrive, isLamp, type Aim } from '../heads';
import { traceBeam } from '../optics';
import { fixture, createShow, makeLayer } from '../presets';
import type { Fixture, Venue } from '../model';

const room: Venue = { width: 31, height: 8, depth: 13 };
function player(template = 'arena') {
  const show = createShow(template);
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const cue = show.cues[0];
  const run = (time: number, opts: Partial<Playback> = {}) =>
    engine.render({
      show,
      cue,
      time,
      mix: 1,
      blackout: false,
      audio: EMPTY_AUDIO_ANALYSIS,
      ...opts,
    });
  const pose = (f: Fixture, time: number, opts?: Partial<Playback>) => run(time, opts).aim.get(f.id)!;
  return { show, engine, cue, run, pose };
}

describe('physical focus and lens', () => {
  it.each(['floor', 'truss'] as const)(
    'converts metre-scaled targets to signed angles on the %s mount',
    (group) => {
      const f = fixture('moving_head', group, 0.46, group === 'floor' ? 0.9 : 0.1, 0.36);
      for (const point of [
        { x: 0.92, y: 0.5, depth: 0.09 },
        { x: 0.02, y: 0.6, depth: 0.8 },
        { x: 0.4, y: 0.4, depth: 0.36 },
      ]) {
        const aim = aimAtPoint(f, room, point);
        const distance = Math.hypot(
          (point.x - f.x) * room.width,
          (point.y - f.y) * room.height,
          (point.depth - f.depth) * room.depth,
        );
        const { ray, up, right } = axes(f, aim);
        const hit = along(f, room, ray, distance);
        expect(hit.x).toBeCloseTo(point.x, 8);
        expect(hit.y).toBeCloseTo(point.y, 8);
        expect(hit.depth).toBeCloseTo(point.depth, 8);
        expect(Math.abs(aim.pan)).toBeLessThanOrEqual(90);
        for (const tangent of [up, right])
          expect(ray.x * tangent.x + ray.y * tangent.y + ray.depth * tangent.depth).toBeCloseTo(0, 9);
      }
    },
  );
  it('resolves the first strike, sky, proscenium gap, beam angle and focus distance', () => {
    const f = fixture('spot', 'truss', 0.5, 0.25, 0.3);
    const tight = traceBeam(f, room, { pan: 0, tilt: 0, zoom: 2 });
    expect(tight.surface).toBe('y');
    expect(tight.distance).toBeCloseTo(6);
    const wide = traceBeam(f, room, { pan: 0, tilt: 0, zoom: 60, focusDistance: 0 });
    expect(wide.radius - 0.055).toBeCloseTo(Math.tan(Math.PI / 6) * 6);
    expect(wide.radius).toBeGreaterThan(tight.radius * 10);
    expect(wide.defocus).toBeGreaterThan(0.6);
    expect(tight.defocus).toBe(0);
    expect(traceBeam(f, room, { pan: 0, tilt: 89 }).surface).toBeUndefined();
    expect(traceBeam(f, room, { pan: 0, tilt: -89 }).surface).toBe('depth');
    const venue: Venue = { ...room, backdrop: 'rock' };
    expect(traceBeam(f, venue, { pan: 0, tilt: -89 }).surface).toBeUndefined();
    const goal = { x: 0.08, y: 0.36, depth: 1 };
    const face = traceBeam(f, venue, aimAtPoint(f, venue, goal));
    expect(face.surface).toBe('depth');
    expect(face.end.x).toBeCloseTo(0.08);
    expect(face.end.y).toBeCloseTo(0.36);
  });
  it('projects the two canyon specials onto the actual rock faces', () => {
    const { show, run } = player('red_rocks_stage');
    const heads = show.fixtures.filter((f) => isLamp(f) && f.group === 'truss');
    expect(heads.length).toBe(2);
    for (const t of [0, 1, 4, 7, 11]) {
      const { aim } = run(t);
      for (const f of heads) {
        const pose = aim.get(f.id)!;
        expect(pose.gobo).toBe('petals');
        expect(traceBeam(f, show.venue, pose).surface).toBe('depth');
      }
    }
  });
});

describe('motion programs and dynamics', () => {
  it('runs the full Nightfall intro without beat reversals or over-speed pan through the pivot', () => {
    const { show, run } = player();
    const score = new Nightfall(show.bpm);
    const heads = show.fixtures.filter((f) => f.kind === 'moving_head' && f.group === 'truss');
    const last = heads.map(() => ({ pan: 0, tilt: 0, dp: 0, dt: 0 }));
    let reversals = 0,
      peak = 0,
      path = 0;
    for (let tick = 0; tick < show.cues[1].time * 60; tick++) {
      const time = tick / 60;
      // Omit motionTime to catch target jumps before drive smoothing masks them.
      const frame = run(time, { audio: score.analysis(time, 1) });
      heads.forEach((head, i) => {
        const { pan, tilt } = frame.aim.get(head.id)!;
        const prior = last[i],
          dp = pan - prior.pan,
          dt = tilt - prior.tilt;
        if (tick) {
          if (tick > 1 && dp * prior.dp + dt * prior.dt < 0) reversals++;
          peak = Math.max(peak, Math.abs(dp) * 60);
          path += Math.hypot(dp, dt);
        }
        last[i] = { pan, tilt, dp, dt };
      });
    }
    expect(reversals).toBe(0);
    expect(peak).toBeLessThanOrEqual(155);
    expect(path / heads.length).toBeGreaterThan(300);
  });

  it.each([60, 128, 175, 240])('gives the rake a forward speed accent without reversing at %i BPM', (bpm) => {
    const { show, cue, pose } = player();
    const f = show.fixtures[0];
    cue.layers = [makeLayer({ movement: 'rake', speed: 0.3, amount: 1, signal: 'bass' })];
    const pan = Array.from({ length: 33 }, (_, i) => {
      const t = ((i / 32) * 60) / bpm;
      return pose(f, t, {
        audio: { ...EMPTY_AUDIO_ANALYSIS, active: true, beatPhase: i / 32, bpmEstimate: bpm },
      }).pan;
    });
    const mean = (pan[32] - pan[0]) / 32;
    const speeds = pan.slice(1).map((p, i) => p - pan[i]);
    expect(Math.min(...speeds)).toBeGreaterThan(mean * 0.68);
    expect(Math.max(...speeds)).toBeLessThan(mean * 1.32);
    expect(speeds[0]).toBeGreaterThan(speeds[16]);
    expect(pan[32]).toBeCloseTo(pose(f, 60 / bpm).pan, 8);
  });
  it.each(['arena', 'amphitheatre', 'theatre'])(
    'animates a substantial part of the %s from its first cue',
    (name) => {
      const { show, run } = player(name);
      const lamps = show.fixtures.filter(isLamp);
      const first = new Map(run(0).aim);
      const next = run(2.63).aim;
      const moved = lamps.filter((f) => {
        const a = first.get(f.id)!,
          b = next.get(f.id)!;
        return Math.hypot(a.pan - b.pan, a.tilt - b.tilt) > 4;
      });
      expect(moved.length).toBeGreaterThan(lamps.length * 0.58);
    },
  );
  it('creates distinct trajectories and mirrored pairs with a spread of phases', () => {
    const { show, cue, run, pose } = player();
    const lamp = show.fixtures[0],
      right = show.fixtures[11];
    const layer = makeLayer({ effect: 'solid', level: 1, travel: 1, phase: 0.65, signal: 'off' });
    cue.layers = [layer];
    const signatures = new Set<string>();
    for (const path of ['wave', 'circle', 'cross', 'sweep', 'figure8', 'fan', 'ballyhoo'] as const) {
      layer.movement = path;
      const samples = [0, 0.7, 2, 4].map((t) => pose(lamp, t));
      expect(Math.max(...samples.map((a) => a.pan)) - Math.min(...samples.map((a) => a.pan))).toBeGreaterThan(
        2,
      );
      signatures.add(samples.map((a) => a.pan.toFixed(1)).join());
    }
    expect(signatures.size).toBe(7);
    const { aim } = run(1);
    const a = aim.get(lamp.id)!,
      b = aim.get(right.id)!;
    expect(a.pan).toBeCloseTo(-b.pan, 6);
    expect(a.tilt).toBeCloseTo(b.tilt, 6);
    layer.phase = 0;
    expect(pose(lamp, 1).pan).not.toBeCloseTo(a.pan);
  });
  it('preserves precise cue focus, holds unselected heads, and fades optics', () => {
    const { show, cue, pose } = player();
    const [f, b] = show.fixtures;
    f.focusDistance = 0.3;
    cue.focus[f.id] = { pan: 10, tilt: -24 };
    const target = makeLayer({ movement: 'auto', mask: [f.id], zoom: 18, gobo: 'iris' });
    cue.layers = [target];
    const first = pose(f, 2);
    expect(first).toMatchObject({ pan: 10, tilt: -24, zoom: 18, gobo: 'iris', focusDistance: 0.3 });
    expect(pose(b, 2)).toEqual({ pan: b.pan, tilt: b.tilt });
    const previous = { ...cue, layers: [makeLayer({ movement: 'hold', zoom: 30, gobo: 'bars' })] };
    expect(pose(f, 2, { previous, mix: 0.25 })).toMatchObject({ pan: 10, tilt: -24, zoom: 27, gobo: 'bars' });
    target.movement = 'figure8';
    expect(pose(f, 2).pan).not.toBeCloseTo(10);
    target.travel = 0;
    expect(pose(f, 2).pan).toBe(10);
  });
  it('bounds angular slew during cue jumps and returns exact focus for inspection', () => {
    const drive = new HeadDrive({ pan: 0, tilt: 0 });
    const target: Aim = { pan: 136, tilt: 76, zoom: 30 };
    let prev = drive.update({ pan: 0, tilt: 0, zoom: 10 }, 0);
    for (let i = 1; i <= 160; i++) {
      const next = drive.update(target, 10 + i / 60);
      expect(Math.abs(next.pan - prev.pan)).toBeLessThanOrEqual(155 * (i === 1 ? 0.1 : 1 / 60) + 1e-6);
      expect(Math.abs(next.tilt - prev.tilt)).toBeLessThanOrEqual(115 * (i === 1 ? 0.1 : 1 / 60) + 1e-6);
      prev = next;
    }
    expect(prev.pan).toBeCloseTo(136, 2);
    expect(prev.tilt).toBeCloseTo(76, 2);
    expect(prev.zoom).toBeCloseTo(30, 2);
    expect(drive.update({ pan: -170, tilt: -89 }, undefined)).toEqual({ pan: -170, tilt: -89 });
  });
  it('never moves heads through blackout and retains exact zeros', () => {
    const { show, run } = player();
    const pose = new Map(run(0.5, { motionTime: 1 }).aim);
    const dark = run(22, { motionTime: 11, blackout: true });
    for (const f of show.fixtures.filter(isLamp)) {
      expect(dark.aim.get(f.id)).toEqual(pose.get(f.id));
      expect(dark.rgb.get(f.id)!.some((x) => x !== 0)).toBe(false);
    }
  });
});
