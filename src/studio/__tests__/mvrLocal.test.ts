import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { importMvr } from '../mvr';
import { formatMatrix, localMatrix } from '../mvrLocal';

const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

describe('MVR local transforms', () => {
  it('rotates the offset from the parent origin and leaves the axes free of translation', () => {
    const parent = [0, 1, 0, -1, 0, 0, 0, 0, 1, 100, -200, 300];
    const world = [...identity.slice(0, 9), 90, -180, 320];
    expect(localMatrix(parent, world)).toEqual([0, -1, 0, 1, 0, 0, 0, 0, 1, 20, 10, 20]);
  });

  it('reimports a serialized fixture under a rotated layer and a sheared, scaled, reflected group', () => {
    const parent = [-0.2, 2, 0.1, -0.7, 0, 0.25, -0.4, 0.3, -1.1, 820, -1930, 3250];
    const world = [0.8, 0.6, 0, 0.6, -0.8, 0, 0, 0.1, -1, 1443, -877, 4178];
    const matrix = formatMatrix(localMatrix(parent, world));
    const xml = `<GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers>
      <Layer><Matrix>{0,1,0}{-1,0,0}{0,0,1}{1000,-2000,3000}</Matrix><ChildList>
      <GroupObject><Matrix>{2,0.2,0.1}{0,0.7,0.25}{0.3,0.4,-1.1}{70,180,250}</Matrix><ChildList>
      <Fixture name="Lamp"><Matrix>${matrix}</Matrix></Fixture>
      </ChildList></GroupObject></ChildList></Layer></Layers></Scene></GeneralSceneDescription>`;
    const archive = zipSync({ 'GeneralSceneDescription.xml': strToU8(xml) });
    const [fixture] = importMvr(archive, { width: 20, depth: 10, height: 8 }).fixtures;
    expect(fixture).toMatchObject({ x: 0.57215, depth: 0.4123, y: 0.47775 });
    world.slice(0, 9).forEach((n, j) => expect(fixture.mvr!.basis![j]).toBeCloseTo(n, 11));
  });

  it('avoids determinant overflow or underflow and keeps full precision until serialization', () => {
    for (const scale of [1e150, 1e-150, 3]) {
      const parent = identity.map((n) => n * scale);
      const result = localMatrix(parent, identity);
      expect(result).toEqual(identity.map((n) => n / scale));
      expect(formatMatrix(result)).not.toMatch(/e/i);
    }
  });

  it('writes four decimal triples without trailing zeros, negative zero or exponent notation', () => {
    const matrix = [1, -1e-16, 0, -0, 1, 0, 0, 0, 1, 1e-9, -1e21, 1 / 3];
    expect(formatMatrix(matrix)).toBe(
      '{1,0,0}{0,1,0}{0,0,1}{0.000000001,-1000000000000000000000,0.333333333333}',
    );
  });

  it('keeps both the basis and position when only one parent axis has a large scale', () => {
    const local = localMatrix(identity.with(0, 1e14), identity.with(9, 25));
    expect(formatMatrix(local)).toBe('{0.00000000000001,0,0}{0,1,0}{0,0,1}{0.00000000000025,0,0}');
  });

  it('rejects incomplete, nonfinite and singular matrices on input and output', () => {
    const sparse = identity.slice();
    delete sparse[10];
    for (const bad of [
      identity.slice(0, 11),
      [...identity, 1],
      sparse,
      identity.with(1, NaN),
      identity.with(11, Infinity),
      identity.with(8, 0).with(6, 1),
    ]) {
      expect(() => localMatrix(bad, identity)).toThrow(/MVR/);
      expect(() => localMatrix(identity, bad)).toThrow(/MVR/);
      expect(() => formatMatrix(bad)).toThrow(/MVR/);
    }
    expect(() => localMatrix(identity.with(0, Number.MIN_VALUE), identity)).toThrow(/MVR/);
  });
});
