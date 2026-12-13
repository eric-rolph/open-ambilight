import { expect, describe, it, vi } from 'vitest';
import { Emitters } from '../gpu/emitters';
import { axes, type Aim } from '../heads';
import type { Fixture, Show } from '../model';

const show = { master: 1, venue: { width: 22, height: 10, depth: 9 } } as Show;
const program = {} as WebGLProgram;
const fixture = (id: string, kind: Fixture['kind'], ledCount = 1): Fixture =>
  ({
    id,
    kind,
    ledCount,
    enabled: true,
    pan: 0,
    tilt: 0,
    x: 0.5,
    y: 0.5,
    depth: 0.4,
    width: 0.08,
    height: 0.08,
    group: 'truss',
    rotation: 0,
  }) as Fixture;

function mockDevice() {
  const noop = () => {};
  const uploads: (Float32Array | Uint8Array)[] = [];
  const mesh: number[][] = [];
  const sprites: number[][] = [];
  const api = {
    TRIANGLES: 4,
    TRIANGLE_STRIP: 5,
    UNSIGNED_SHORT: 5123,
    UNSIGNED_BYTE: 5121,
    ARRAY_BUFFER: 1,
    ELEMENT_ARRAY_BUFFER: 2,
    STATIC_DRAW: 3,
    DYNAMIC_DRAW: 4,
    FLOAT: 5126,
    createVertexArray: () => ({}),
    createBuffer: () => ({}),
    bindBuffer: noop,
    bindVertexArray: noop,
    useProgram: noop,
    enableVertexAttribArray: noop,
    vertexAttribPointer: noop,
    vertexAttribDivisor: noop,
    bufferData: vi.fn(),
    bufferSubData: (_target: number, _offset: number, data: Float32Array | Uint8Array) =>
      uploads.push(data.slice()),
    drawElementsInstanced: (...values: number[]) => mesh.push(values),
    drawArraysInstanced: (...values: number[]) => sprites.push(values),
    deleteVertexArray: vi.fn(),
    deleteBuffer: vi.fn(),
  };
  return { emitters: new Emitters(api as unknown as WebGL2RenderingContext), api, uploads, mesh, sprites };
}

describe('WebGL stage hardware and LED instance streams', () => {
  it('batches the whole rig in two draws, tracks actual pan/tilt axes and uses serpentine source indices', () => {
    const { emitters, api, uploads, mesh, sprites } = mockDevice();
    const lamp = fixture('A', 'moving_head'),
      floor = { ...fixture('B', 'spot'), group: 'floor' as const };
    const panel = fixture('P', 'matrix', 9),
      strip = fixture('S', 'strip', 4);
    const points = [
      { x: 0.46, y: 0.46 },
      { x: 0.54, y: 0.46 },
      { x: 0.54, y: 0.54 },
      { x: 0.46, y: 0.54 },
    ];
    const remap = Uint32Array.of(0, 2, 8, 6);
    emitters.prepare(
      [lamp, floor, panel, strip],
      new Map([
        ['P', points],
        ['S', points],
      ]),
      new Map([['P', remap]]),
    );
    const aim = new Map<string, Aim>([
      ['A', { pan: 50, tilt: 31 }],
      ['B', { pan: 0, tilt: 0 }],
    ]);
    const rgb = new Map([
      ['A', Uint8Array.of(0, 255, 0)],
      ['B', Uint8Array.of(255, 0, 0)],
      ['P', Uint8Array.from({ length: 27 }, (_, i) => i)],
      ['S', Uint8Array.from({ length: 12 }, (_, i) => 80 + i)],
    ]);
    emitters.draw(show, { rgb, aim }, program, false);
    expect(mesh).toHaveLength(1);
    expect(mesh[0][4]).toBe(2);
    expect(sprites).toEqual([[5, 0, 4, 8]]);
    const pose = axes(lamp, aim.get('A')!);
    expect(uploads[0].slice(4, 10)).toEqual(
      Float32Array.of(...Object.values(pose.right), ...Object.values(pose.ray)),
    );
    expect([...uploads[0].slice(10, 13)]).toEqual([0, 1, 0]);
    expect(uploads[0][16]).toBeLessThan(0);
    expect(uploads[0][21]).toBe(-1);
    expect([...uploads[1]]).toEqual([
      0, 1, 2, 0, 6, 7, 8, 0, 24, 25, 26, 0, 18, 19, 20, 0, 80, 81, 82, 0, 83, 84, 85, 0, 86, 87, 88, 0, 89,
      90, 91, 0,
    ]);
    expect(
      api.bufferData.mock.calls
        .filter((c) => c[1] instanceof Float32Array)
        .every((c) => c[1].every(Number.isFinite)),
    ).toBe(true);
    emitters.draw(show, { rgb, aim }, program, true);
    expect(uploads[2].slice(0, 10)).toEqual(uploads[0].slice(0, 10));
    expect([...uploads[2].slice(10, 13)]).toEqual([0, 0, 0]);
    expect(uploads[3].every((v) => v === 0)).toBe(true);
    expect(rgb.get('A')![1]).toBe(255);
    emitters.destroy();
    expect(api.deleteVertexArray).toHaveBeenCalledTimes(2);
    expect(api.deleteBuffer).toHaveBeenCalledTimes(5);
  });

  it('bounds festival geometry and downgrades only the display mesh when the active patch grows', () => {
    const { emitters, mesh, api } = mockDevice();
    const lamps = Array.from({ length: 600 }, (_, i) => fixture(String(i), 'moving_head'));
    const frame = { rgb: new Map(), aim: new Map() };
    for (const n of [28, 192, 400, 600]) {
      emitters.prepare(lamps.slice(0, n), new Map(), new Map());
      emitters.draw(show, frame, program, false);
    }
    const counts = mesh.map((c) => c[1] / 3);
    expect(mesh.map((c) => c[4])).toEqual([28, 192, 400, 600]);
    expect(counts[1]).toBeLessThan(400);
    expect(counts[1]).toBe(counts[2]);
    expect(counts[0]).toBeGreaterThan(counts[1]);
    expect(counts[3]).toBeLessThan(counts[2]);
    expect(api.bufferData.mock.calls.filter((c) => c[0] === api.ELEMENT_ARRAY_BUFFER)).toHaveLength(3);
  });

  it('caps dense previews while reserving samples for the last small fixtures, clearing muted and missing RGB', () => {
    const { emitters, uploads, sprites } = mockDevice();
    const panel = fixture('panel', 'matrix', 249998),
      dot = fixture('dot', 'pathway');
    const muted = { ...fixture('muted', 'strip'), enabled: false };
    const points = new Map([
      ['panel', Array(249998).fill({ x: 0.1, y: 0.4 })],
      ['dot', [{ x: 0.2, y: 0.2 }]],
      ['muted', [{ x: 0.4, y: 0.3 }]],
    ]);
    emitters.prepare([panel, dot, muted], points, new Map());
    const rgb = new Map([
      ['dot', Uint8Array.of(255, 4, 5)],
      ['muted', Uint8Array.of(9, 9, 9)],
    ]);
    emitters.draw(show, { rgb, aim: new Map() }, program, false);
    expect(sprites[0][3]).toBeLessThanOrEqual(65536);
    expect(sprites[0][3]).toBeGreaterThan(64000);
    expect([...uploads[0].slice(-8)]).toEqual([255, 4, 5, 0, 0, 0, 0, 0]);
    rgb.clear();
    emitters.draw(show, { rgb, aim: new Map() }, program, false);
    expect(uploads[1].every((v) => v === 0)).toBe(true);
  });
});
