import { describe, expect, it } from 'vitest';
import { lightRig } from '../optics';
import { fixture } from '../presets';

const room = { width: 12, height: 8, depth: 6 };
const camera = (x: number, y: number, z: number) => ({ x: x * 400, y: y * 300 - z * 60 });

// Capture draw calls independently for the beam mask and the final surface.
function surface() {
  const cones: [number, string][] = [];
  const disks: string[] = [];
  const pools: number[] = [];
  const modes: string[] = [];
  const g = new Proxy({
    canvas: { width: 192, height: 128 },
    createConicGradient: () => ({ addColorStop: (at: number, c: string) => cones.push([at, c]) }),
    createRadialGradient: () => ({ addColorStop: (at: number, c: string) => { if (!at) disks.push(c); } }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    fillRect: () => pools.push(g.globalAlpha),
  }, {
    get: (obj, key) => Reflect.get(obj, key) ?? (() => {}),
    set: (obj, key, value) => {
      if (key === 'globalCompositeOperation') modes.push(value);
      return Reflect.set(obj, key, value);
    },
  }) as unknown as CanvasRenderingContext2D;
  return { g, cones, disks, pools, modes };
}

function preview(zoom: number, transmission = 1, enabled = true, blackout = false, haze = true) {
  const f = fixture('moving_head', 'truss', 0.5, 0.1, 0.5, {
    enabled, accessory: { name: 'Filter', transmission },
  });
  const scene = surface(), mask = surface();
  const path = {} as Path2D;
  const b = Uint8Array.of(200, 40, 80);
  const lamp = { f, p: camera(f.x, f.y, f.depth), aim: { pan: 0, tilt: 0, zoom }, b };
  lightRig(scene.g, camera, room, [lamp], 1, haze, blackout, path, path, mask.g);
  expect([...b]).toEqual([200, 40, 80]);
  return { scene, mask };
}

describe('Canvas stage lighting', () => {
  it('attenuates wider washes and keeps beam feathering off the deck buffer', () => {
    const narrow = preview(10), wide = preview(40);
    expect(wide.scene.pools[0]).toBeLessThan(narrow.scene.pools[0]);
    expect(wide.scene.modes).toContain('screen');
    expect(wide.scene.modes).not.toContain('destination-in');
    expect(wide.mask.modes).toContain('destination-in');
    const stops = wide.mask.cones.sort(([a], [b]) => a - b);
    expect(stops[0][1]).toBe('rgba(0,0,0,0)');
    expect(stops.at(-1)![1]).toBe(stops[0][1]);
    expect(stops).toContainEqual([0.5, 'rgba(0,0,0,1)']);
  });

  it('attenuates the lens and the pool together, including with haze disabled', () => {
    const full = preview(14), dim = preview(14, 0.25, true, false, false);
    expect(dim.scene.pools[0]).toBeCloseTo(full.scene.pools[0] * 0.25);
    expect(dim.scene.disks.at(-1)).toBe('rgb(50,10,20)');
    expect(dim.mask.cones).toHaveLength(0);
  });

  it('suppresses the flare, footprint and shaft for an opaque filter, disabled head or blackout', () => {
    for (const { scene, mask } of [preview(18, 0), preview(18, 1, false), preview(18, 1, true, true)]) {
      expect(scene.disks).toHaveLength(0);
      expect(mask.cones).toHaveLength(0);
    }
  });
});
