import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { fixture, createShow } from '../presets';
import { createPiece } from '../scenic';
import { inspectMvr } from '../mvrScene';
import { productionNightfall } from '../nightfallRig';
import { exportPortablePlot, plotProfiles } from '../portablePlot';
import { patchProfile } from '../patchProfile';
import { productionZip, readBundle, importBundle } from '../bundle';

const xml = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)['description.xml']);
function slots(bytes: Uint8Array) {
  return [...xml(bytes).matchAll(/<DMXChannel [^>]*Offset="([\d,]+)"/g)]
    .flatMap((m) => m[1].split(',').map(Number))
    .sort((a, b) => a - b);
}
const venue = { width: 20, depth: 10, height: 8, mvrFloorMm: -350 };
const head = fixture('moving_head', 'truss');

describe('Portable plot planning profiles', () => {
  it('accounts for every slot in each extended mode, including placeholders', () => {
    const show = productionNightfall(false, 'redrocks');
    const plan = plotProfiles(show.fixtures);
    expect(plan.profiles).toHaveLength(7);
    let reserved = 0;
    for (const p of plan.profiles) {
      expect(slots(p.bytes)).toEqual(Array.from({ length: p.slots }, (_, i) => i + 1));
      expect(xml(p.bytes).match(/<LogicalChannel Attribute="NoFeature"/g)?.length ?? 0).toBe(p.reserved);
      reserved += p.reserved * p.count;
    }
    expect(reserved).toBe(8208);
    expect(plan.slots).toBe(40440);
    expect(plan.links).toHaveLength(400);
  });
  it.each([
    ['rgb', 120, 360],
    ['rgbw', 128, 512],
    ['head', 1, 8],
    ['dimmer', 1, 1],
  ] as const)('maps generic %s cells and preserves coarse/fine offsets', (profile, ledCount, width) => {
    const p = patchProfile({ profile, ledCount });
    expect(p.reserved).toBe(0);
    expect(slots(p.bytes)).toEqual(Array.from({ length: width }, (_, i) => i + 1));
    const file = xml(p.bytes);
    if (profile === 'head') {
      expect(file).toContain('Offset="1,2"');
      expect(file).toContain('Offset="3,4"');
    }
    if (ledCount > 1) expect(file.match(/<Geometry Name="Cell\d+"/g)).toHaveLength(ledCount);
  });
  it('refuses collisions, invalid XML, disconnected set links and split profiles', () => {
    expect(() => plotProfiles([head, { ...head, id: 'second' }])).toThrow();
    expect(() => plotProfiles([fixture('matrix', 'truss')])).toThrow();
    expect(() => patchProfile({ profile: 'rgb', ledCount: 171 })).toThrow();
    const piece = createPiece('box', venue);
    expect(() => exportPortablePlot([head], venue, [{ ...piece, fixtureId: 'absent' }])).toThrow();
    expect(() => exportPortablePlot([head], venue, [{ ...piece, name: 'bad\u0000name' }])).toThrow();
  });
  it('preserves off-centre, rotated scenic geometry relative to a nonzero floor', async () => {
    const piece = { ...createPiece('box', venue), name: 'A & B', x: 7, z: 3, y: 1.2, yaw: 90 };
    const original = exportPortablePlot([head], venue, [piece]);
    const study = await inspectMvr(original, venue);
    expect(study.sceneryErrors).toEqual([]);
    expect(study.floor).toBe(-350);
    const result = study.items[0].source;
    expect(result.name).toContain('A & B');
    for (const key of ['x', 'y', 'z', 'height'] as const) expect(result[key]).toBeCloseTo(piece[key], 5);
    expect(result.width).toBeCloseTo(piece.depth, 5);
    expect(result.depth).toBeCloseTo(piece.width, 5);
  });
  it('restores Studio programming independently of the embedded plot', async () => {
    const s = productionNightfall(false, 'redrocks');
    const bytes = productionZip(s);
    const plot = unzipSync(unzipSync(bytes)['lighting/rig.mvr']);
    expect(Object.keys(plot).filter((n) => n.endsWith('.gdtf'))).toHaveLength(7);
    expect(Object.keys(plot).filter((n) => n.endsWith('.glb'))).toHaveLength(21);
    const recovered = importBundle(createShow('blank'), await readBundle(new Blob([bytes])));
    expect(JSON.parse(JSON.stringify(recovered))).toEqual(JSON.parse(JSON.stringify(s)));
  });
});
