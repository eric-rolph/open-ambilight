import { describe, it, expect } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { createScene } from '../../classic/modelDesign';
import { importScene, exportScene } from '../../classic/modelIO';
import { configureStudy, studyModes } from '../rockPatch';
import { housePaths } from '../aerial';
import { ShowEngine } from '../engine';
import { axes } from '../heads';
import { exportCsv, importCsv } from '../exchange';
import { buildPatch } from '../patch';
import { createShow, makeLayer } from '../presets';
import { activeRoles, demoMap, initialDirection, musicScore, stageMap } from '../score';
import { validateShow, type Layer } from '../model';

describe('Red Rocks production studies', () => {
  it.each([
    ['waves', 132],
    ['sandstone', 88],
    ['breakup', 32],
  ] as const)('shares %s inventory and coordinates between editors', (id, n) => {
    const show = validateShow(createShow(id));
    expect(show.fixtures).toHaveLength(n);
    expect(buildPatch(show.fixtures).valid).toBe(true);
    expect(importCsv(exportCsv(show.fixtures))).toEqual(show.fixtures);
    const scene = importScene(exportScene(createScene(id)));
    const lights = scene.nodes.filter((q) => q.light);
    expect(lights).toHaveLength(n);
    show.fixtures.forEach((f, i) => {
      const q = lights[i];
      expect(q.name).toBe(f.name);
      expect(q.light?.ledCount).toBe(f.ledCount);
      expect(q.z).toBeCloseTo((0.5 - f.depth) * scene.depth);
    });
    if (id === 'waves') {
      expect(lights.filter((q) => q.light?.roll === 90)).toHaveLength(120);
      expect(lights.filter((q) => q.light?.profile === 'hybrid')).toHaveLength(12);
      expect(importScene(JSON.stringify(show)).nodes.filter((q) => q.light?.profile === 'batten')).toHaveLength(
        120,
      );
    }
    if (id === 'breakup') expect(lights.filter((q) => q.light?.breakup)).toHaveLength(12);
  });
  it.each(['waves', 'sandstone', 'breakup'] as const)(
    'builds reviewable, non-overlapping %s factory substitutions',
    (id) => {
      const raw = createShow(id);
      for (const option of Object.keys(studyModes[id])) {
        const show = configureStudy(raw, id, option);
        const patch = buildPatch(show.fixtures);
        expect(patch.requiresReview).toBe(true);
        expect(patch.valid).toBe(true);
        expect(show.fixtures.map((f) => f.id)).toEqual(raw.fixtures.map((f) => f.id));
        const [main, accent = 'strike-array-4-4'] = option.split('+');
        if (id === 'waves') {
          const panels = show.fixtures.filter((f) => f.optic === 'hybrid');
          expect(panels).toHaveLength(12);
          expect(panels.every((f) => f.personality?.catalog === accent)).toBe(true);
        }
        expect(show.fixtures.filter((f) => f.personality?.catalog === main)).toHaveLength(
          id === 'waves' ? 120 : raw.fixtures.length,
        );
        expect(raw.fixtures.some((f) => f.personality)).toBe(false);
      }
    },
  );
  it('sends the second build over the house and leaves rear rock specials alone', () => {
    const show = createShow('amphitheatre'),
      engine = new ShowEngine();
    const map = demoMap(120, 128),
      roles = activeRoles(show.fixtures);
    show.cues = stageMap(map, musicScore('prism', 0, 128, map.moments, roles), initialDirection, roles);
    engine.prepare(show.fixtures);
    const render = (i: number, time: number) =>
      engine.render({ show, cue: show.cues[i], audio, time, blackout: false, mix: 1 });
    const aimed = (i: number, time: number) => {
      const frame = render(i, time);
      return show.fixtures.filter((f) => f.group === 'truss' && axes(f, frame.aim.get(f.id)!).ray.depth < -0.8)
        .length;
    };
    expect(aimed(8, 99)).toBeGreaterThan(70);
    expect(aimed(7, 82)).toBeLessThan(30);
    expect(aimed(10, 109)).toBeGreaterThan(45);
    for (const f of show.fixtures.filter((f) => f.focus === 'Rock face'))
      expect(engine.frame.aim.get(f.id)!.tilt).toBeLessThan(0);
  });
  it('isolates every house path from the physical drive including fades, stored focus, inertia and blackout', () => {
    const show = createShow('arena'),
      engine = new ShowEngine(),
      head = show.fixtures[0];
    engine.prepare(show.fixtures);
    let t = 0;
    const cue = show.cues[1],
      previous = show.cues[0];
    previous.layers = [makeLayer({ movement: 'hold' })];
    const sample = (mix: number, blackout = false) => {
      t += 0.05;
      const frame = engine.render({ show, cue, previous, mix, time: t, motionTime: t, audio, blackout });
      expect(engine.outputAim.get(head.id)?.tilt).toBeCloseTo(head.tilt);
      expect(engine.outputAim.get(head.id)?.pan).toBeCloseTo(head.pan);
      return frame.aim.get(head.id)!;
    };
    for (const movement of Object.keys(housePaths) as (keyof typeof housePaths)[]) {
      cue.layers = [makeLayer({ movement, travel: 1 })];
      sample(0.5);
      sample(0.8, true);
      for (let i = 0; i < 20; i++) sample(1);
      expect(sample(1).tilt).toBeGreaterThan(55);
    }
    cue.focus[head.id] = { pan: head.pan, tilt: head.tilt };
    for (let i = 0; i < 36; i++) sample(1);
    expect(sample(1).tilt).toBeCloseTo(head.tilt, 2);
  });
  it('keeps the single JDC1 motor on the operator tilt while the vertical bars chase', () => {
    const show = configureStudy(createShow('waves'), 'waves', 'x4-bar-20-89+jdc1-easy-11');
    const engine = new ShowEngine();
    const panel = show.fixtures.find((f) => f.optic === 'hybrid')!;
    panel.tilt = -33;
    engine.prepare(show.fixtures);
    for (const cue of show.cues) {
      const frame = engine.render({ show, cue, mix: 1, time: cue.time + 1, audio, blackout: false });
      expect(frame.aim.get(panel.id)?.tilt).toBeCloseTo(-33);
      expect(engine.outputAim.get(panel.id)?.tilt).toBeCloseTo(-33);
    }
  });
  it('rotates the tilt axis with the bar and reverses the inverted mount', () => {
    const show = createShow('waves'),
      engine = new ShowEngine();
    const cue = show.cues[0],
      bar = show.fixtures[0];
    engine.prepare(show.fixtures);
    for (const roll of [90, -90, 0]) {
      bar.rotation = roll;
      const aim = engine.render({ show, cue, mix: 1, time: 2, audio, blackout: false }).aim.get(bar.id)!;
      const motor = engine.outputAim.get(bar.id)!;
      expect(motor.tilt).toBeCloseTo(roll ? Math.sign(roll) * aim.pan : aim.tilt);
      expect(motor.pan).toBe(0);
    }
  });
  it('runs each new color effect across pixels with real variation and respects blackout', () => {
    const show = createShow('strip120'),
      engine = new ShowEngine(),
      cue = show.cues[0];
    engine.prepare(show.fixtures);
    for (const effect of ['blocks', 'curtain', 'marquee', 'blinders', 'tracer'] as Layer['effect'][]) {
      cue.layers = [makeLayer({ effect })];
      const sample = (time: number, blackout = false) =>
        Array.from(engine.render({ show, cue, mix: 1, time, audio, blackout }).rgb.get(show.fixtures[0].id)!);
      expect(sample(1)).not.toEqual(sample(2));
      expect(sample(1, true).every((x) => !x)).toBe(true);
    }
  });
});
