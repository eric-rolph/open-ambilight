import { afterEach, describe, expect, it, vi } from 'vitest';
import { cameraFor } from '../gpu/camera';
import { buildKineticScenery, buildScenery, buildStaticScenery } from '../gpu/scenery';
import { WallSurfacesRenderer } from '../gpu/wallSurfacesGpu';
import { evaluateKineticSet } from '../kineticRig';
import { nightfallShowcase } from '../nightfallShowcase';
import { createShow } from '../presets';
import { createPiece } from '../scenic';
import type { WallSurface } from '../wallSurfaces';

function mockGl() {
  let nextId = 1;
  const calls = {
    createBuffer: 0,
    deleteBuffer: 0,
    createVertexArray: 0,
    deleteVertexArray: 0,
    bufferData: [] as Array<{ target: number; usage: number; byteLength: number }>,
    bufferSubData: [] as Array<{ target: number; offset: number; byteLength: number }>,
    enable: [] as number[],
    disable: [] as number[],
    drawElements: 0,
  };
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    DEPTH_TEST: 0x0b71,
    BLEND: 0x0be2,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    TRIANGLES: 0x0004,
    UNSIGNED_INT: 0x1405,
    createProgram: () => ({ id: nextId++ }),
    createShader: () => ({ id: nextId++ }),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    attachShader: vi.fn(),
    deleteShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    getShaderInfoLog: () => '',
    deleteProgram: vi.fn(),
    useProgram: vi.fn(),
    getUniformLocation: (_p: unknown, name: string) => name,
    uniform1f: vi.fn(),
    uniform1i: vi.fn(),
    uniform2f: vi.fn(),
    uniform3f: vi.fn(),
    uniform3fv: vi.fn(),
    uniform4fv: vi.fn(),
    uniformMatrix4fv: vi.fn(),
    createTexture: () => ({ id: nextId++ }),
    deleteTexture: vi.fn(),
    activeTexture: vi.fn(),
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
    createBuffer: () => {
      calls.createBuffer++;
      return { id: nextId++ };
    },
    deleteBuffer: () => {
      calls.deleteBuffer++;
    },
    createVertexArray: () => {
      calls.createVertexArray++;
      return { id: nextId++ };
    },
    deleteVertexArray: () => {
      calls.deleteVertexArray++;
    },
    bindVertexArray: vi.fn(),
    bindBuffer: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    vertexAttribDivisor: vi.fn(),
    bufferData: (target: number, data: ArrayBufferView | number, usage: number) => {
      calls.bufferData.push({
        target,
        usage,
        byteLength: typeof data === 'number' ? data : data.byteLength,
      });
    },
    bufferSubData: (target: number, offset: number, data: ArrayBufferView) => {
      calls.bufferSubData.push({ target, offset, byteLength: data.byteLength });
    },
    enable: (cap: number) => {
      calls.enable.push(cap);
    },
    disable: (cap: number) => {
      calls.disable.push(cap);
    },
    blendFunc: vi.fn(),
    drawElements: () => {
      calls.drawElements++;
    },
  };
  return { gl: gl as unknown as WebGL2RenderingContext, calls };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('WallSurfacesRenderer GPU caching and state management', () => {
  it('avoids JSON.stringify and reuses static and kinetic GPU buffers via bufferSubData', () => {
    const { gl, calls } = mockGl();
    const renderer = new WallSurfacesRenderer(gl);
    const show = createShow('arena_kinetic');
    const stringifySpy = vi.spyOn(JSON, 'stringify');

    const eval0 = evaluateKineticSet(show, 0);
    renderer.prepare({ ...show, set: eval0.set, fixtures: eval0.fixtures }, eval0, show.set);
    expect(stringifySpy).not.toHaveBeenCalled();

    const staticCount = show.wallSurfaces!.filter((s) => !s.parentPieceId).length;
    const kineticCount = show.wallSurfaces!.filter((s) => !!s.parentPieceId).length;
    expect(staticCount).toBeGreaterThan(0);
    expect(kineticCount).toBeGreaterThan(0);
    expect(calls.createVertexArray).toBe(staticCount + kineticCount);
    expect(calls.createBuffer).toBe((staticCount + kineticCount) * 2);
    expect(calls.deleteVertexArray).toBe(0);
    expect(calls.deleteBuffer).toBe(0);

    const staticVboUploads = calls.bufferData.filter(
      (b) => b.target === gl.ARRAY_BUFFER && b.usage === gl.STATIC_DRAW,
    );
    const dynamicVboUploads = calls.bufferData.filter(
      (b) => b.target === gl.ARRAY_BUFFER && b.usage === gl.DYNAMIC_DRAW,
    );
    expect(staticVboUploads).toHaveLength(staticCount);
    expect(dynamicVboUploads).toHaveLength(kineticCount);

    // Same kinetic evaluation: zero buffer reallocations or sub-data uploads.
    calls.bufferData.length = 0;
    calls.bufferSubData.length = 0;
    renderer.prepare({ ...show, set: eval0.set, fixtures: eval0.fixtures }, eval0, show.set);
    expect(stringifySpy).not.toHaveBeenCalled();
    expect(calls.bufferData).toHaveLength(0);
    expect(calls.bufferSubData).toHaveLength(0);
    expect(calls.deleteBuffer).toBe(0);
    expect(calls.deleteVertexArray).toBe(0);

    // Advance kinetic time: only kinetic VBOs update in-place via bufferSubData.
    const eval1 = evaluateKineticSet(show, 2.5);
    renderer.prepare({ ...show, set: eval1.set, fixtures: eval1.fixtures }, eval1, show.set);
    expect(stringifySpy).not.toHaveBeenCalled();
    expect(calls.createVertexArray).toBe(staticCount + kineticCount);
    expect(calls.createBuffer).toBe((staticCount + kineticCount) * 2);
    expect(calls.deleteVertexArray).toBe(0);
    expect(calls.deleteBuffer).toBe(0);
    expect(calls.bufferData).toHaveLength(0);
    expect(calls.bufferSubData).toHaveLength(kineticCount);
    expect(calls.bufferSubData.every((u) => u.target === gl.ARRAY_BUFFER && u.offset === 0)).toBe(true);

    // Removing one surface deletes only that surface's VAO and 2 buffers.
    const trimmedShow = { ...show, wallSurfaces: show.wallSurfaces!.slice(1) };
    renderer.prepare(trimmedShow, eval1, show.set);
    expect(calls.deleteVertexArray).toBe(1);
    expect(calls.deleteBuffer).toBe(2);

    renderer.destroy();
  });

  it('restores DEPTH_TEST after transparent drawFiltered exit', () => {
    const { gl, calls } = mockGl();
    const renderer = new WallSurfacesRenderer(gl);
    const show = createShow('blank');
    const transparentWall: WallSurface = {
      id: 'v8t-scrim',
      name: 'V8T Scrim',
      shape: 'flat',
      role: 'program',
      x: show.venue.width * 0.5,
      y: show.venue.height * 0.5,
      z: show.venue.depth * 0.7,
      width: 10,
      height: 5,
      depth: 0.1,
      transparency: 0.5,
    };
    show.wallSurfaces = [transparentWall];
    renderer.prepare(show);

    const cam = cameraFor(show.venue, { yaw: 0, elevation: 7, zoom: 1 }, 800, 600);
    const depthTex = {} as WebGLTexture;
    renderer.drawTransparent(
      show,
      cam,
      800,
      600,
      1.0,
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      0.8,
      0,
      depthTex,
    );

    expect(calls.drawElements).toBe(1);
    expect(calls.disable).toEqual([gl.DEPTH_TEST, gl.BLEND]);
    expect(calls.enable).toEqual([gl.BLEND, gl.DEPTH_TEST]);
    renderer.destroy();
  });
});

describe('Split static and kinetic GPU scenery parity', () => {
  it('matches full buildScenery shadows and triangle totals across Nightfall Showcase and Arena Kinetic', () => {
    for (const baseShow of [nightfallShowcase(), createShow('arena_kinetic')]) {
      const kineticIds = new Set<string>();
      for (const p of baseShow.set ?? []) if (p.kinetic !== undefined) kineticIds.add(p.id);
      for (const c of baseShow.cues) if (c.kinetic) for (const id of Object.keys(c.kinetic)) kineticIds.add(id);

      const bowl = baseShow.venue.backdrop === 'rock';
      const eval1 = evaluateKineticSet(baseShow, 5.5, baseShow.cues[1], baseShow.cues[0], 0.5);
      const liveShow = { ...baseShow, set: eval1.set, fixtures: eval1.fixtures };

      const full = buildScenery(liveShow, bowl);
      const stat = buildStaticScenery(baseShow, bowl, kineticIds);
      const dyn = buildKineticScenery(liveShow, stat, kineticIds);

      expect(stat.indices.length + dyn.indices.length).toBe(full.indices.length);
      expect(stat.vertices.length + dyn.vertices.length).toBe(full.vertices.length);
      expect(dyn.shadows.casters).toEqual(full.casters);
      expect(dyn.shadows.oriented).toEqual(full.oriented);
    }
  });

  it('merges shadow casters and oriented proxies from kinetic solids cleanly', () => {
    const base = createShow('blank');
    const staticBox = createPiece('box', base.venue);
    staticBox.id = 'static-deck';
    staticBox.width = 4;
    staticBox.height = 1;
    staticBox.depth = 3;
    const kineticPanel = { ...createPiece('panel', base.venue), id: 'moving-wall', yaw: 30, kinetic: { motion: 'wave' as const, liftRange: 2 } };
    const kineticBox = { ...createPiece('box', base.venue), id: 'moving-pod', width: 6, height: 1.5, depth: 4, kinetic: { motion: 'wave' as const, slideRange: 2 } };
    base.set = [staticBox, kineticPanel, kineticBox];

    const kineticIds = new Set(['moving-wall', 'moving-pod']);
    const eval1 = evaluateKineticSet(base, 3.0);
    const live = { ...base, set: eval1.set, fixtures: eval1.fixtures };

    const full = buildScenery(live, false);
    const stat = buildStaticScenery(base, false, kineticIds);
    const dyn = buildKineticScenery(live, stat, kineticIds);

    expect(stat.indices.length + dyn.indices.length).toBe(full.indices.length);
    expect(dyn.shadows.casters).toEqual(full.casters);
    expect(dyn.shadows.oriented).toEqual(full.oriented);
  });
});
