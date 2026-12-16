import { describe, expect, it, vi } from 'vitest';
import { CadStageRenderer } from '../cadStageRenderer';
import { cameraAngles } from '../gpu/camera';
import { createShow, fixture } from '../presets';
import { matrixIndex } from '../stage';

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
    prepare: vi.fn(), draw: vi.fn(), destroy: vi.fn(),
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
