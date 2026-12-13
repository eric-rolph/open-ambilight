import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { aimAtPoint, along, axes, pointAim } from '../heads';
import { focusPlot, dragPoint, pointReach } from '../focusPoints';
import { createShow, fixture, makeLayer } from '../presets';

import type { Personality } from '../personalities';

const point = { x: 0.55, y: 0.82, depth: 0.43 };
const rig = () => {
  const show = createShow('blank');
  const f = fixture('moving_head', 'truss', 0.2, 0.12, 0.43, { pan: 4, tilt: 17 });
  show.fixtures = [f];
  show.venue = { width: 20, height: 10, depth: 10 };
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const layer = makeLayer({ point: { ...point }, signal: 'off', effect: 'tunnel' });
  const cue = show.cues[0];
  cue.layers = [layer];
  const sample = (time = 0) => {
    const frame = engine.render({ show, cue, mix: 1, time, audio: EMPTY_AUDIO_ANALYSIS, blackout: false });
    return { visual: frame.aim.get(f.id)!, output: engine.outputAim.get(f.id)! };
  };
  return { show, f, layer, cue, sample };
};
function limits(panRange = 540, tiltRange = 270): Personality {
  return {
    manufacturer: 'Stage',
    name: 'Test',
    mode: '3ch',
    cells: 1,
    panRange,
    tiltRange,
    channels: [
      { name: 'Pan', role: 'pan' },
      { name: 'Tilt', role: 'tilt' },
      { name: 'Intensity', role: 'dimmer' },
    ],
  };
}
describe('Shared world focus', () => {
  it('keeps Auto and Hold fixed regardless of the color animation, and follows venue edits', () => {
    const { show, f, layer, sample } = rig();
    const expected = aimAtPoint(f, show.venue, point);
    for (const path of [undefined, 'hold', 'auto'] as const) {
      layer.movement = path;
      for (const t of [0, 3, 9]) expect(sample(t)).toMatchObject({ visual: expected, output: expected });
    }
    show.venue.width = 37;
    expect(sample().output.tilt).toBeGreaterThan(expected.tilt);
    layer.movement = 'circle';
    layer.travel = 0;
    expect(sample().output).toMatchObject(aimAtPoint(f, show.venue, point));
  });
  it('respects specific targets and individual cue focus while isolating house paths', () => {
    const { f, layer, cue, sample } = rig();
    const local = makeLayer({
      target: 'floor',
      mask: [f.id],
      point: { x: f.x, y: 0.7, depth: f.depth },
      movement: 'hold',
    });
    cue.layers.push(local);
    expect(sample().visual.tilt).toBe(0);
    local.mask = [];
    layer.movement = 'canopy';
    expect(sample().output).toMatchObject({ pan: 4, tilt: 17 });
    expect(sample().visual).not.toMatchObject({ pan: 4, tilt: 17 });
    layer.movement = 'circle';
    cue.focus[f.id] = { pan: -50, tilt: 22 };
    expect(sample(1)).toMatchObject({ visual: cue.focus[f.id], output: cue.focus[f.id] });
  });
  it('holds the programmed pose for unreachable points and incomplete or restricted modes', () => {
    const { f, layer, sample } = rig();
    layer.movement = 'ballyhoo';
    const hold = () =>
      expect(sample(2)).toMatchObject({ visual: { pan: 4, tilt: 17 }, output: { pan: 4, tilt: 17 } });
    layer.point = { x: f.x, y: f.y, depth: f.depth };
    hold();
    layer.point = { ...point, y: 0 };
    hold();
    layer.point = { ...point, x: 2 };
    hold();
    layer.point = { ...point };
    f.personality = limits(10);
    hold();
    f.personality = limits(360, 40);
    hold();
    f.personality = limits();
    f.personality.channels.shift();
    hold();
    delete f.personality;
    f.group = 'floor';
    hold();
    f.y = 0.95;
    expect(sample(2).output.pan).not.toBe(4);
  });
  it('travels around the target at a constant height without flipping through a lateral axis', () => {
    const { f, layer, show, sample } = rig();
    layer.movement = 'circle';
    layer.travel = 1;
    layer.phase = 0;
    const centered: number[] = [];
    let prior = sample(0).output.pan;
    for (let i = 0; i < 240; i++) {
      const pose = sample(i / 30).output;
      expect(Math.abs(pose.pan - prior)).toBeLessThan(3);
      prior = pose.pan;
      const ray = axes(f, pose).ray;
      const hit = along(f, show.venue, ray, (show.venue.height * (point.y - f.y)) / ray.y);
      centered.push(hit.depth - point.depth);
      expect(Math.abs(hit.x - point.x)).toBeLessThan(0.12);
    }
    expect(Math.min(...centered)).toBeLessThan(-0.1);
    expect(Math.max(...centered)).toBeGreaterThan(0.1);
    layer.point = { x: f.x, y: 1, depth: f.depth };
    expect(sample(1).output).toMatchObject({ pan: f.pan, tilt: 0 });
    expect(sample(9).visual).toMatchObject({ pan: f.pan, tilt: 0 });
  });
  it('honors restricted motor travel throughout every explicit stage path', () => {
    const { f, layer, sample } = rig();
    f.personality = limits(180, 92);
    for (const m of [
      'wave',
      'circle',
      'figure8',
      'fan',
      'cross',
      'sweep',
      'pendulum',
      'diamond',
      'corkscrew',
      'ballyhoo',
    ] as const) {
      layer.movement = m;
      for (const t of [0, 0.5, 1, 2, 4, 7]) {
        const aim = sample(t).output;
        expect(Math.abs(aim.pan)).toBeLessThanOrEqual(90);
        expect(Math.abs(aim.tilt)).toBeLessThanOrEqual(46);
      }
    }
  });
});

describe('Direct focus editor', () => {
  it('counts only selected lamps and safely distinguishes unreachable marks from beam lines', () => {
    const { show, f } = rig();
    f.name = '<image href="bad">';
    const floor = fixture('moving_head', 'floor', 0.3, 0.94, 0.75);
    const batten = fixture('strip', 'wings', 0.2, 0.1, 0.15, { optic: 'batten' });
    const disabled = fixture('spot', 'truss', 0.5, 0.1, 0.4, { enabled: false });
    show.fixtures.push(floor, batten, disabled, fixture('spot', 'truss'));
    expect(pointAim(floor, show.venue, point)).toBeDefined();
    const ids = new Set([f.id, floor.id, batten.id, disabled.id, 'missing']);
    expect(pointReach(show, point, ids)).toEqual({ aimed: 2, unreachable: 3 });
    expect(pointReach(show, point, new Set())).toEqual({ aimed: 0, unreachable: 0 });
    const html = focusPlot(show, point, ids);
    expect(html).toContain('2 aimed, 3 unreachable');
    expect(html).toContain('AUDIENCE');
    expect(html).not.toMatch(/<image|NaN|undefined/);
    expect(html).toContain('viewBox="0 0 600 340"');
  });
  it('inverts the SVG transform, including rotation, zoom and offset, and preserves height', () => {
    const svg = {
      viewBox: { baseVal: { height: 340 } },
      getScreenCTM: () => ({ a: 0, b: 2, c: -2, d: 0, e: 801, f: 130 }),
    } as unknown as SVGSVGElement;
    const mouse = (x: number, y: number) => ({ clientX: 801 - 2 * y, clientY: 130 + 2 * x }) as PointerEvent;
    expect(dragPoint(svg, mouse(165, 99.5), point)).toEqual({ x: 0.25, y: point.y, depth: 0.75 });
    expect(dragPoint(svg, mouse(-8, 401), point)).toEqual({ x: 0, y: point.y, depth: 0 });
    expect(dragPoint(svg, mouse(678, -5), point)).toEqual({ x: 1, y: point.y, depth: 1 });
    svg.getScreenCTM = () => null;
    expect(dragPoint(svg, mouse(0, 0), point)).toEqual(point);
  });
});
