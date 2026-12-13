import { describe, expect, it } from 'vitest';
import { framePreset } from '../framing';
import { axes, type Aim } from '../heads';
import { frameGate, lightRig, traceBeam, writeFramePlanes } from '../optics';
import { fixture } from '../presets';

const room = { width: 12, height: 8, depth: 6 };
const head = fixture('moving_head', 'truss', 0.5, 0.5, 0.25);

describe('Optical framing gate', () => {
  it('skips open gates, closes crossed blades and refreshes an edited gate in place', () => {
    const framing = framePreset('open');
    expect(frameGate(undefined)).toBeUndefined();
    expect(frameGate(framing)).toBeUndefined();
    framing.cuts[0] = 0.5;
    const top = frameGate(framing)!;
    expect(top.area).toBeCloseTo(0.5, 3);
    expect(frameGate(framing)).toBe(top);
    expect(top.polygon.every((p) => p.y >= -1e-6)).toBe(true);
    framing.rotation = 90;
    const right = frameGate(framing)!;
    expect(right.polygon.every((p) => p.x <= 1e-6)).toBe(true);
    framing.angles[0] = -30;
    expect(frameGate(framing)).not.toBe(right);
    framing.angles[0] = 0;
    framing.cuts[2] = 0.62;
    expect(frameGate(framing)?.area).toBe(0);
    framing.cuts = [0, 0, 0, 0];
    expect(frameGate(framing)).toBeUndefined();
  });

  it.each(['truss', 'floor'] as const)('packs the same four planes in 3D on the %s', (group) => {
    const f = { ...head, group };
    const framing = framePreset('trapezoid');
    framing.angles = [3, -17, -8, 22];
    framing.rotation = 32;
    const pose = { pan: 54, tilt: -62, gobo: 'bars' as const, framing };
    const { right, up, ray } = axes(f, pose);
    const gpu = new Float32Array(20).fill(NaN);
    const gate = traceBeam(f, room, pose).gate!;
    expect(writeFramePlanes(gpu, 2, gate, right, up)).toBe(18);
    const other = traceBeam(f, room, { ...pose, rotation: Math.PI / 2 });
    expect(other.gate).toBe(gate);
    expect(Number.isNaN(gpu[18])).toBe(true);
    // The shader's half-space margin must agree with the Canvas cut at
    // oblique incidence, even on a narrow beam far from the lens.
    for (const [x, y] of [
      [0, 0],
      [-0.75, 0.2],
      [0.3, -0.55],
      [0.07, 0.6],
    ]) {
      for (const [z, r] of [
        [1, 0.6],
        [30, 0.14],
      ]) {
        const p = (k: 'x' | 'y' | 'depth') => z * ray[k] + r * (x * right[k] + y * up[k]);
        gate.planes.forEach((plane, i) => {
          const at = 2 + i * 4;
          const margin = r * gpu[at + 3] - p('x') * gpu[at] - p('y') * gpu[at + 1] - p('depth') * gpu[at + 2];
          expect(margin).toBeCloseTo(r * (plane.limit - plane.x * x - plane.y * y), 5);
        });
      }
    }
  });

  it('clips the Canvas footprint before rotating a gobo and suppresses crossed beams', () => {
    const events: string[] = [];
    const g = new Proxy(
      {
        createRadialGradient: () => ({ addColorStop: () => events.push('disk') }),
        createLinearGradient: () => ({ addColorStop: () => events.push('shaft') }),
      },
      { get: (obj, k) => Reflect.get(obj, k) ?? (() => events.push(String(k))) },
    ) as unknown as CanvasRenderingContext2D;
    const aim: Aim = {
      pan: 0,
      tilt: -90,
      zoom: 32,
      gobo: 'bars',
      rotation: 0.25,
      framing: framePreset('diamond'),
    };
    function draw() {
      events.length = 0;
      const path = {} as Path2D;
      lightRig(
        g,
        (x, y, z) => ({ x: x * 400 + z * 70, y: y * 300 }),
        room,
        [{ f: head, p: { x: 200, y: 150 }, b: Uint8Array.of(255, 0, 0), aim }],
        1,
        true,
        false,
        path,
        path,
      );
    }
    draw();
    expect(events.filter((k) => k === 'clip')).toHaveLength(2);
    expect(events.lastIndexOf('clip')).toBeLessThan(events.indexOf('rotate'));
    expect(events).toContain('shaft');
    expect(events).toContain('disk');
    aim.framing!.cuts = [0.7, 0, 0.6, 0];
    draw();
    expect(events).not.toContain('clip');
    expect(events).not.toContain('disk');
    expect(events).not.toContain('shaft');
  });
});
