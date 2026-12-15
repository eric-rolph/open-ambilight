import { describe, expect, it } from 'vitest';
import { glbMesh, placeMesh } from '../mvrMesh';
import { IDENTITY } from '../mvr';
import { maxTriangles } from '../scenic';
import { writeGLB } from '../scenicGltf';

const venue = { width: 20, height: 8, depth: 12 };
const glb = (points: number[]) => new Uint8Array(writeGLB(new Float32Array(points)));
const tri = [1,2,-3, 2,2,-3, 2,3,-3];

describe('MVR mesh staging', () => {
  it('respects ZIP view boundaries, preserves metres and welds shared points before simplification', () => {
    const bytes = glb([...tri, 1,2,-3, 2,3,-3, 1,3,-3]);
    const pool = new Uint8Array(bytes.length + 18);
    pool.set(bytes, 8);
    const mesh = glbMesh(pool.subarray(8, 8 + bytes.length));
    expect(mesh.vertices).toEqual([1,2,3, 2,3,3, 2,2,3, 1,3,3]);
    expect(mesh.indices).toEqual([0,1,2, 0,3,1]);
    const m = placeMesh([{mesh,world:IDENTITY}], venue, 0);
    expect(m.vertices).toEqual([11,2,9, 12,3,9, 12,2,9, 11,3,9]);
    expect(m.indices).toEqual(mesh.indices);
  });

  it('applies basis vectors in MVR axes and converts translation and floor from mm exactly once', () => {
    const mesh = glbMesh(glb(tri));
    // X maps to positive MVR Y, Y to negative X, Z (height) doubles.
    const world = [0,1,0, -1,0,0, 0,0,2, 500,-1500,250];
    const m = placeMesh([{mesh,world}],venue,-750);
    expect(m.vertices).toEqual([7.5,5,5.5, 7.5,7,6.5, 7.5,5,6.5]);
    expect(m.indices).toEqual([0,1,2]);
  });

  it('reverses winding for mirrored instances and shares coincident points across parts', () => {
    const mesh = glbMesh(glb(tri));
    const world = [-1,0,0, 0,1,0, 0,0,1, 2000,0,0];
    const m = placeMesh([{mesh,world:IDENTITY},{mesh,world}],venue,0);
    expect(m.vertices.length).toBe(15);
    expect(m.indices).toEqual([0,1,2, 0,4,3]);
    expect(mesh.indices).toEqual([0,1,2]);
  });

  it('discards zero-area facets and rejects malformed, empty, nonfinite and extreme geometry', () => {
    const flat = [1,0,0, 2,0,0, 3,0,0];
    expect(glbMesh(glb([...flat,...tri])).indices).toHaveLength(3);
    expect(() => glbMesh(glb(flat))).toThrow(/usable triangles/);
    expect(() => glbMesh(new Uint8Array())).toThrow();
    expect(() => glbMesh(new Uint8Array(32))).toThrow();
    expect(() => glbMesh(glb([NaN,...tri.slice(1)]))).toThrow();
    expect(() => glbMesh(glb([1e9,...tri.slice(1)]))).toThrow();
  });

  it('checks transforms, indices and expanded face budgets before placement', () => {
    const mesh = glbMesh(glb(tri));
    const part = {mesh,world:IDENTITY};
    expect(() => placeMesh([],venue,0)).toThrow();
    for (const world of [IDENTITY.slice(1),Array(12).fill(0),[...IDENTITY.slice(0,11),Infinity]]) {
      expect(() => placeMesh([{mesh,world}],venue,0)).toThrow(/transform/);
    }
    expect(() => placeMesh([{...part,mesh:{...mesh,indices:[0,1,3]}}],venue,0)).toThrow(/index/);
    const full = {...mesh,indices:Array(maxTriangles*3).fill(0)};
    expect(() => placeMesh(Array(11).fill({...part,mesh:full}),venue,0)).toThrow(/expanded/);
  });
});
