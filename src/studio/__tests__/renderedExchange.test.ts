import { it, expect, vi } from 'vitest';
import { unzipSync } from 'fflate';
import { productionNightfall } from '../nightfallRig';
import { productionZip } from '../bundle';
import { inspectExchange } from '../fileExchange';
import { exportFixturePlot } from '../fixturePlot3d';
import { exportGLB } from '../scenicCad';
import { allocFseq } from '../fseq';
vi.mock('../ui', () => ({}));

const compareBytes = (a: Uint8Array, b: Uint8Array) => a.every((v, i) => v === b[i]);
const s = productionNightfall(false, 'redrocks');
function incoming(name: string, buf: ArrayBuffer) {
  return { name, size: buf.byteLength, arrayBuffer: async () => buf } as File;
}
it('delivers an individually editable plot in the recovery ZIP and keeps scenic assets separate', async () => {
  const z = unzipSync(productionZip(s));
  const plot = exportFixturePlot(s);
  const same = (a: Uint8Array, b: ArrayBuffer) =>
    a.length === b.byteLength && compareBytes(a, new Uint8Array(b));
  expect(same(z['lighting/mounts.glb'], plot)).toBe(true);
  const show = JSON.parse(new TextDecoder().decode(z['show.json']));
  const review = await inspectExchange(show, incoming('rig.GLB', plot));
  if (typeof review === 'string') throw Error(review);
  expect(review.positions).toBe(true);
  expect(review.compare!()).toMatchObject({ rows: 400, changed: 0, preview: [] });
  expect(same(z['scenery/set.glb'], exportGLB(s))).toBe(true);
  expect(await inspectExchange(s, incoming('plain.glb', exportGLB(s)))).toBe('buildSet');
  await expect(inspectExchange(s, incoming('Rig.blend', plot))).rejects.toThrow(/Blender/);
  await expect(inspectExchange(s, { name: 'rig.glb', size: 13 * 1024 * 1024 } as File)).rejects.toThrow(
    /12 MiB/,
  );
});
it('defers potentially large sequences to the isolated rehearsal panel with an input limit', async () => {
  const f = incoming('Home.FSEQ', allocFseq({ channels: 360, frames: 240, stepMs: 25 }).file.buffer);
  const spy = vi.spyOn(f, 'arrayBuffer');
  const review = await inspectExchange(s, f);
  if (typeof review === 'string') throw Error(review);
  expect(review.frames).toBe(f);
  expect(spy).not.toHaveBeenCalled();
  for (const size of [0, 512 * 1024 * 1024 + 1])
    await expect(inspectExchange(s, { name: 'bad.fseq', size } as File)).rejects.toThrow(/512 MiB/);
});
