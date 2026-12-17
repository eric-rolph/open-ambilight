import { describe, expect, it, vi } from 'vitest';
import { Pass } from '../gpu/gl';
import { buildScenery } from '../gpu/scenery';
import view from '../gpu/view.glsl?raw';
import visibility from '../gpu/visibility.glsl?raw';
import { createShow, fixture } from '../presets';
import { createPiece, transform, type Point3, type SetPiece } from '../scenic';

const venue = { width: 20, height: 10, depth: 12 };
const anchor = fixture('moving_head', 'truss', 0.25, 0.4, 0.5, { id: 'anchor' });
const scene = (...set: SetPiece[]) =>
  buildScenery({ ...createShow('desk'), venue, fixtures: [anchor], scenic: false, set });
const wall = {
  ...createPiece('panel', venue),
  fixtureId: anchor.id, x: -1, y: -2, z: 1,
  yaw: 43, pitch: -23, roll: 17,
};
const steps = {
  ...createPiece('stairs', venue),
  height: 1.08, depth: 6, y: 4,
  yaw: -48, pitch: 21, roll: 14,
};

describe('GPU scenery shadows', () => {
  it('maps the rendered corners of attached scenery back to their true local bounds', () => {
    const { vertices, casters, oriented } = scene(wall);
    expect(casters).toHaveLength(0);
    expect(oriented).toHaveLength(16);
    expect([...oriented.slice(0, 4)]).toEqual([4, 6, 7, 0]);
    const size = [wall.width, wall.height, wall.depth];
    let corners = 0;
    for (let i = 0; i < vertices.length; i += 10) {
      if (vertices[i + 9] === 1) continue; // deck
      corners++;
      for (const [j, length] of size.entries()) {
        const axis = 4 * (j + 1);
        let distance = 0;
        for (let k = 0; k < 3; k++) distance += (vertices[i + k] - oriented[k]) * oriented[axis + k];
        expect(Math.abs(distance)).toBeCloseTo(length / 2, 5);
        expect(oriented[axis + 3]).toBeCloseTo(length / 2, 5);
      }
    }
    expect(corners).toBe(36);
  });

  it.each([[0.18, 3], [1.08, 6], [6, 14]])('packs a %sm flight as one caster matching all %i treads', (height, count) => {
    const { vertices, casters, oriented } = scene({ ...steps, height });
    expect(casters).toHaveLength(0);
    expect(oriented).toHaveLength(16);
    expect(oriented[3]).toBe(count);
    expect(vertices.length / 10 - 4).toBe(36 * count);
  });

  it('never fills a truss, open mesh, missing attachment or buried wall with a solid proxy', () => {
    const mesh = { vertices: [0, 0, 0, 0, 1, 0, 1, 0, 0], indices: [0, 1, 2] };
    const { casters, oriented } = scene(
      createPiece('truss', venue), { ...wall, mesh }, { ...createPiece('box', venue), mesh },
      { ...wall, fixtureId: 'missing' }, { ...wall, y: -12 },
    );
    expect(casters).toHaveLength(0);
    expect(oriented).toHaveLength(0);
    // A roll can bring a corner above the deck even with the centre below it.
    expect(scene({ ...wall, width: 6, y: -8, roll: 90 }).oriented).toHaveLength(16);
  });

  it('retains all six fast slots, prioritizes broad faces in the extra six and clears both counts on scene changes', () => {
    const box = createPiece('box', venue);
    const solids = scene(
      ...Array.from({ length: 7 }, () => box),
      ...Array.from({ length: 7 }, () => ({ ...box, yaw: 45 })),
      { ...wall, width: 10, depth: 0.02 },
    );
    expect(solids.casters).toHaveLength(36);
    expect(solids.oriented).toHaveLength(96);
    expect(solids.oriented[7]).toBe(5);
    const gl = { uniform3fv: vi.fn(), uniform4fv: vi.fn() };
    const pass = { gl, int: vi.fn(), u: (key: string) => key } as unknown as Pass;
    Pass.prototype.shadows.call(pass, solids);
    expect(gl.uniform3fv).toHaveBeenCalledWith('uCasters[0]', solids.casters);
    expect(gl.uniform4fv).toHaveBeenCalledWith('uOriented[0]', solids.oriented);
    Pass.prototype.shadows.call(pass, scene());
    expect(vi.mocked(pass.int).mock.calls).toEqual([
      ['uCasterCount', 6], ['uOrientedCount', 6], ['uCasterCount', 0], ['uOrientedCount', 0],
    ]);
  });
});

// Opt-in because CI and offline programming machines need not have Chrome.
const chrome = import.meta.env.VITE_WEBGL_TEST_CHROME;
it.runIf(chrome)('renders light through clear air and blocks only actual walls, treads and risers', async () => {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: chrome, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
  try {
    const page = await browser.newPage();
    const rays: { a: Point3; b: Point3; solid: number[]; blocked: boolean }[] = [];
    const probe = (piece: SetPiece, center: Point3) => {
      const pos = transform(piece, center);
      const { casters, oriented } = scene(piece);
      const solid = [...(casters.length ? casters : oriented)];
      const world = (p: Point3): Point3 => {
        const [x, y, z] = pos(...p);
        return [x, venue.height - y, z];
      };
      return (a: Point3, b: Point3, blocked: boolean) =>
        rays.push({ a: world(a), b: world(b), solid, blocked });
    };
    const panel = probe(wall, [4, 4, 7]);
    panel([0, 0, -2], [0, 0, 2], true);
    panel([0, 0, -2], [0, 0, -wall.depth / 2], false); // front face
    panel([-3, 0, 0.08], [3, 0, 0.08], false); // inside world bounds, outside actual wall
    probe({ ...wall, depth: 0.001 }, [4, 4, 7])([0, 0, -3], [0, 0, 3], true);
    const flat = probe({ ...wall, yaw: 0, pitch: 0, roll: 0, depth: 0.001 }, [4, 4, 7]);
    flat([0, 0, -3], [0, 0, 3], true);
    flat([0, 0, -3], [0, 0, -0.0005], false);
    const flight = probe(steps, [steps.x, steps.y, steps.z]);
    for (let i = 0; i < 6; i++) {
      const z = -2.5 + i, y = -0.54 + (i + 1) * 0.18;
      flight([-2, y - 0.09, z], [2, y - 0.09, z], true);
      flight([-2, y + 0.09, z], [2, y + 0.09, z], false);
    }
    // Both ends are above a tread, but the middle crosses risers.
    flight([0, -0.32, -2.2], [0, 0.22, 0.8], true);
    flight([0, 0.22, 0.8], [0, -0.32, -2.2], true);
    flight([0, -0.2, -2.2], [0, 0.34, 0.8], false);
    const pixels = await page.evaluate(({ rays, shader }) => {
      const gl = document.createElement('canvas').getContext('webgl2')!;
      const program = gl.createProgram()!;
      function attach(type: number, source: string) {
        const stage = gl.createShader(type)!;
        gl.shaderSource(stage, '#version 300 es\nprecision highp float;\nprecision highp int;\n' + source);
        gl.compileShader(stage);
        if (!gl.getShaderParameter(stage, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(stage)!);
        gl.attachShader(program, stage);
      }
      attach(gl.VERTEX_SHADER, 'void main(){gl_Position=vec4(0.,0.,0.,1.);gl_PointSize=1.;}');
      attach(gl.FRAGMENT_SHADER, shader + '\nuniform vec3 a,b;out vec4 pixel;void main(){pixel=vec4(visible(a,b));}');
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program)!);
      gl.useProgram(program);
      gl.viewport(0, 0, 1, 1);
      const uniform = (name: string) => gl.getUniformLocation(program, name);
      gl.uniform3f(uniform('uSize'), 20, 10, 12);
      const sample = new Uint8Array(4);
      return rays.map(({ a, b, solid }) => {
        const flat = solid.length === 6;
        gl.uniform1i(uniform('uCasterCount'), flat ? 1 : 0);
        gl.uniform1i(uniform('uOrientedCount'), flat ? 0 : 1);
        if (flat) gl.uniform3fv(uniform('uCasters[0]'), solid);
        else gl.uniform4fv(uniform('uOriented[0]'), solid);
        gl.uniform3fv(uniform('a'), a);
        gl.uniform3fv(uniform('b'), b);
        gl.drawArrays(gl.POINTS, 0, 1);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, sample);
        if (gl.getError()) throw Error('WebGL readback failed');
        return sample[0];
      });
    }, { rays, shader: view + '\n' + visibility });
    for (const [i, ray] of rays.entries()) expect(Math.abs(pixels[i] - (ray.blocked ? 15 : 255)), 'Ray ' + i).toBeLessThan(2);
  } finally {
    await browser.close();
  }
}, 20000);
