import { describe, expect, it, vi } from 'vitest';
import { CadStageRenderer } from '../cadStageRenderer';
import { cameraAngles } from '../gpu/camera';
import { createShow, fixture } from '../presets';
import { matrixIndex } from '../stage';
import { productionNightfall } from '../nightfallRig';
import { arrange, wallFrame } from '../../walls/score';

vi.mock('../../walls/display', () => ({
  Display: class {
    constructor(readonly gl: ReturnType<typeof device>['gl']) {}
    get draw() { return this.gl.wall; }
    get destroy() { return this.gl.closeWall; }
  },
}));

// The browser rehearsal covers real WebGL. Here inspect the renderer boundary
// without importing a browser or sampling its real-time graphics preferences.
vi.mock('../gpu/renderer', () => ({
  Renderer: class {
    constructor(readonly gl: ReturnType<typeof device>['gl']) {}
    get lightScale() { return this.gl.scale; }
    get prepare() { return this.gl.prepare; }
    get draw() { return this.gl.draw; }
    get destroy() { return this.gl.destroy; }
  },
}));

function device() {
  const canvas = new EventTarget() as HTMLCanvasElement;
  const release = vi.fn();
  const gl = {
    canvas, scale: 1,
    prepare: vi.fn(), draw: vi.fn(), destroy: vi.fn(), wall: vi.fn(), closeWall: vi.fn(),
    isContextLost: vi.fn(() => false),
    getExtension: () => ({ loseContext: release }),
  };
  canvas.getContext = (() => gl) as unknown as HTMLCanvasElement['getContext'];
  return { gl, canvas, release };
}

describe('paired 3D rehearsal', () => {
  it('locks preview poses, LED mapping, clock and gain to the same sample with a muted spare', () => {
    const left = device(), right = device();
    const stage = new CadStageRenderer(left.canvas, right.canvas, vi.fn());
    const show = createShow('blank');
    const tile = fixture('matrix', 'center', 0.5, 0.5, 0.5, { ledCount: 800 });
    show.fixtures = [tile, fixture('moving_head', 'truss')];
    const proposal = structuredClone(show);
    proposal.fixtures.push(fixture('moving_head', 'truss', 0.6, 0.5, 0.4, { enabled: false }));
    const pose = cameraAngles[1];
    const a = { aim: new Map(), rgb: new Map(), fxTime: 9 };
    const b = { aim: new Map(), rgb: new Map(), fxTime: 10 };
    stage.draw(show, proposal, a, b, pose, 30.125, true);
    expect(a.fxTime).toBe(9);
    expect(b.fxTime).toBe(10);
    for (const { gl } of [left, right]) {
      const [, coords, pixels] = gl.prepare.mock.calls[0];
      expect(coords.get(tile.id)).toHaveLength(300);
      expect(pixels.get(tile.id)).toEqual(matrixIndex(tile, 300));
      const args = gl.draw.mock.calls[0];
      expect(args[1].rgb).toBe(gl === left.gl ? a.rgb : b.rgb);
      expect(args[1].aim).toBe(gl === left.gl ? a.aim : b.aim);
      expect(args[1].fxTime).toBe(30.125);
      expect(args[3]).toBe(pose);
      expect(args[4]).toMatchObject({ quality: 'high', exposure: 0 });
      expect(args.slice(5)).toEqual([640, 400, 1, true, 30125, undefined, { lamps: 1, fixtures: 2 }]);
    }
    stage.draw(show, proposal, a, b, pose, 0, false, false);
    for (const { gl } of [left, right]) {
      expect(gl.prepare).toHaveBeenCalledTimes(1);
      expect(gl.draw.mock.calls[1][1].fxTime).toBe(-1);
      expect(gl.draw.mock.calls[1][9]).toBeGreaterThan(0);
    }
    const changed = structuredClone(proposal);
    changed.fixtures[0].x = 0.25;
    stage.draw(show, changed, a, b, pose, 0, false);
    expect(left.gl.prepare).toHaveBeenCalledTimes(1);
    expect(right.gl.prepare).toHaveBeenCalledTimes(2);
    right.gl.scale = 0.34;
    expect(() => stage.draw(show, changed, a, b, pose, 0, false)).toThrow(/color range/);
    changed.venue.width += 1;
    expect(() => stage.draw(show, changed, a, b, pose, 0, false)).toThrow(/Align/);
    stage.destroy();
  });

  it('shows the same local cut or independent matrix programs on both sides, never a one-sided overlay', () => {
    const left = device(), right = device();
    const stage = new CadStageRenderer(left.canvas, right.canvas, vi.fn());
    const s = productionNightfall(false, 'redrocks');
    const g = structuredClone(s);
    const rgb = (value: number) => new Map(s.fixtures.map(f => [f.id, new Uint8Array(3 * f.ledCount).fill(value)]));
    const a = { rgb: rgb(17), aim: new Map(), matrixImage: false };
    const b = { rgb: rgb(17), aim: new Map(), matrixImage: false };
    const scenes = arrange(), at = scenes[2].time;
    expect(wallFrame(scenes, at).photo).toBeDefined();
    const render = (next: typeof s, effects = true, wall = true) =>
      stage.draw(s, next, a, b, cameraAngles[0], at, true, effects, wall);
    const sample = ({ gl }: ReturnType<typeof device>) => {
      gl.draw.mock.calls.at(-1)![10](gl, {}, 640, 400);
      return gl.wall.mock.calls.at(-1)![0];
    };
    expect(render(g, true, false)).toBe('fixture pixels');
    expect(render(g, false)).toBe('fixture pixels');
    expect(render(g)).toBe('demo wall');
    const local = sample(left);
    expect(local).toEqual(sample(right));
    expect(local.photo).toBeUndefined();
    expect(local.source).toBeUndefined();
    expect(local.rgb).toBeUndefined();

    const tile = g.fixtures.find(f => f.kind === 'matrix')!;
    b.matrixImage = true;
    expect(render(g)).toBe('matrix program');
    b.matrixImage = false;
    b.rgb.get(tile.id)!.fill(126);
    b.rgb.get(tile.id)!.set([1, 2, 3], 3 * 5);
    expect(render(g)).toBe('matrix program');
    const l = sample(left), r = sample(right);
    expect(l.rgb.data).not.toBe(r.rgb.data);
    expect(l.gain).toBe(100);
    expect(r.photo).toBeUndefined();
    expect([...l.rgb.data.slice(0, 4)]).toEqual([17, 17, 17, 255]);
    expect([...r.rgb.data.slice(0, 4)]).toEqual([126, 126, 126, 255]);
    // Pixel 6 is the rightmost site on the second serpentine row.
    const at6 = (16 * 5 + 4) * 4;
    expect([...r.rgb.data.slice(at6, at6 + 4)]).toEqual([1, 2, 3, 255]);
    b.rgb.get(tile.id)!.fill(17);

    for (const update of [{ enabled: false }, { x: tile.x + 0.0001 }, { rotation: 90 }, { ledCount: 32 }]) {
      const changed = { ...g, fixtures: g.fixtures.map(f => f === tile ? { ...f, ...update } : f) };
      expect(render(changed)).toBe('fixture pixels');
      for (const { gl } of [left, right]) expect(gl.draw.mock.calls.at(-1)![10]).toBeUndefined();
    }
    expect(render({ ...g, name: 'User show' })).toBe('fixture pixels');
    expect(render({ ...g, levels: { ...g.levels, center: 0 } })).toBe('fixture pixels');
    expect(render({ ...g, fixtures: [...g.fixtures, fixture('spot', 'floor')] })).toBe('fixture pixels');
    expect(render(g)).toBe('demo wall');
    b.rgb.delete(tile.id);
    expect(render(g)).toBe('fixture pixels');
    stage.destroy();
    for (const { gl } of [left, right]) expect(gl.closeWall).toHaveBeenCalledTimes(1);
  });

  it('releases the first view if the second GPU context is unavailable', () => {
    const left = device(), right = device();
    right.canvas.getContext = () => null;
    expect(() => new CadStageRenderer(left.canvas, right.canvas, vi.fn())).toThrow(/WebGL/);
    expect(left.gl.destroy).toHaveBeenCalledTimes(1);
    expect(left.release).toHaveBeenCalledTimes(1);
  });

  it('falls back as a pair on a lost context and ignores subsequent disposal events', () => {
    const left = device(), right = device(), lost = vi.fn();
    const stage = new CadStageRenderer(left.canvas, right.canvas, lost);
    left.gl.isContextLost.mockReturnValue(true);
    left.canvas.dispatchEvent(new Event('webglcontextlost'));
    right.canvas.dispatchEvent(new Event('webglcontextlost'));
    stage.destroy();
    expect(lost).toHaveBeenCalledTimes(1);
    expect(left.gl.destroy).not.toHaveBeenCalled();
    expect(right.gl.destroy).toHaveBeenCalledTimes(1);
    expect(right.release).toHaveBeenCalledTimes(1);
  });
});
