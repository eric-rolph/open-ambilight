import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { fixture, createShow } from '../presets';
import { createPiece } from '../scenic';
import { inspectMvr } from '../mvrScene';
import { productionNightfall } from '../nightfallRig';
import { exportPortablePlot, plotProfiles } from '../portablePlot';
import { patchProfile } from '../patchProfile';
import { applyPersonality } from '../personalities';
import { zoomTravel } from '../fixtureRates';
import { factory } from '../patchCommands';
import { exportMvr, importMvrForStudio } from '../mvr';
import { readEquipment } from '../equipmentRead';
import { importGdtf } from '../fixtureImport';
import { touringModes, touringChart } from '../touring';
import { readGLTF } from '../scenicGltf';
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
  it.each([['ayrton-cobra-39', .6, 23], ['robe-megapointe-39', 1.8, 42]] as const)(
    'keeps narrow zoom travel for %s after external MVR strips Studio metadata', (key, start, end) => {
      const lamp = applyPersonality(head, factory.find(p => p.catalog === key)!, true);
      const files = unzipSync(exportPortablePlot([lamp], venue));
      const main = 'GeneralSceneDescription.xml';
      const xml = strFromU8(files[main]);
      expect(xml).toContain('<UserData>');
      files[main] = strToU8(xml.replace(/<UserData>.*?<\/UserData>/s, ''));
      const rig = importMvrForStudio(zipSync(files), venue);
      expect(rig.fixtures).toHaveLength(1);
      expect(rig.fixtures[0].enabled).toBe(false);
      expect(zoomTravel(rig.fixtures[0])).toEqual([start, end]);
    },
  );
  it.each([
    [false, 696, 1080, 40440],
    [true, 408, 840, 37344],
  ] as const)(
    'accounts for every slot with unique library names, compact=%s',
    (compact, expected, partial, total) => {
      const show = productionNightfall(compact, 'redrocks');
      const plan = plotProfiles(show.fixtures);
      expect(plan.profiles).toHaveLength(7);
      for (const field of ['Name', 'ShortName']) {
        const names = plan.profiles.map(
          (p) => xml(p.bytes).match(new RegExp('<FixtureType [^>]*\\b' + field + '="([^"]+)"'))![1],
        );
        expect(new Set(names.map((n) => n.slice(0, 30))).size).toBe(7);
      }
      let reserved = 0;
      for (const p of plan.profiles) {
        expect(slots(p.bytes)).toEqual(Array.from({ length: p.slots }, (_, i) => i + 1));
        expect(xml(p.bytes).match(/<LogicalChannel Attribute="NoFeature"/g)?.length ?? 0).toBe(p.reserved);
        reserved += p.reserved * p.count;
      }
      expect(reserved).toBe(expected);
      expect(plan.profiles.reduce((n, p) => n + p.partial * p.count, 0)).toBe(partial);
      expect(plan.slots).toBe(total);
      expect(plan.links).toHaveLength(400);
    },
  );
  it('packages self-contained models and three plan symbols per body', () => {
    const show = productionNightfall(false, 'redrocks');
    for (const p of plotProfiles(show.fixtures).profiles) {
      const files = unzipSync(p.bytes);

      expect(Object.values(files).reduce((n, f) => n + f.length, 0)).toBe(p.expanded);
      const doc = xml(p.bytes);
      const bodies = [
        ...doc.matchAll(
          /<Model Name="(\w+)" Length="([\d.]+)" Width="([\d.]+)" Height="([\d.]+)" PrimitiveType="Cube" File="(\w+)"/g,
        ),
      ];
      expect(bodies.length).toBe(doc.includes('<Axis ') ? 3 : 1);
      expect(Object.keys(files)).toHaveLength(1 + 4 * bodies.length);
      expect(doc).toContain('<Geometry Name="Base" Model="' + bodies[0][1] + '"');
      let total = 0;
      for (const [, body, w, d, h, file] of bodies) {
        const verts: number[][] = [];
        const raw = files['models/gltf/' + file + '.glb'];
        readGLTF(new Uint8Array(raw).buffer, true, (a, b, c) => verts.push(a, b, c));
        expect(verts.length).toBeGreaterThan(0);
        total += verts.length;
        for (const [axis, span] of [+w, +h, +d].entries()) {
          const values = verts.map((v) => v[axis]);
          expect(Math.max(...values) - Math.min(...values)).toBeCloseTo(span, 6);
          if (axis === 1 && body !== 'HeadBody') expect(Math.max(...values)).toBe(0);
        }
        for (const [folder, x, y] of [
          ['svg', w, d],
          ['svg_front', w, h],
          ['svg_side', d, h],
        ]) {
          const symbol = strFromU8(files['models/' + folder + '/' + file + '.svg']);
          expect(symbol).toContain(
            'viewBox="0 0 ' + Math.round(+x * 1000) + ' ' + Math.round(+y * 1000) + '"',
          );
          expect(symbol).toContain('<path ');
          expect(symbol).not.toMatch(/href|script|image/i);
        }
      }
      expect(total).toBeLessThanOrEqual(1200);
    }
  });
  it.each([true, false])('articulates every Nightfall moving head, compact=%s', (compact) => {
    let count = 0;
    for (const p of plotProfiles(productionNightfall(compact, 'redrocks').fixtures).profiles) {
      if (!xml(p.bytes).includes('<Axis ')) continue;
      count += p.count;
      const body = readEquipment(p.bytes, p.mode);
      expect(body.warnings).toEqual([]);
      expect(body.parts.map((p) => [p.source, p.joint])).toEqual([
        ['glb', 'fixed'],
        ['glb', 'pan'],
        ['glb', 'tilt'],
      ]);
      expect(body.pan).toEqual({ origin: [0, 0, -0.108], axis: [0, 0, 1] });
      expect(body.tilt?.axis).toEqual([1, 0, 0]);
      const wash = p.title.includes('Wash');
      expect(body.tilt?.origin[2]).toBeCloseTo(wash ? -0.39 : -0.48, 6);
      expect(body.beams).toHaveLength(1);
      const beam = body.beams[0];
      expect(beam.joint).toBe('tilt');
      expect(beam.origin[2]).toBeCloseTo(wash ? -0.503 : -0.746, 6);
      expect(beam.origin[2] + 0.001).toBeCloseTo(
        Math.min(...body.parts[2].vertices.filter((_, j) => j % 3 === 2)),
        6,
      );
      expect(beam.direction[2]).toBe(-1);
      for (const [joint, attr] of [
        ['Head', 'Tilt'],
        ['Yoke', 'Pan'],
      ]) {
        expect(xml(p.bytes)).toContain(
          'Geometry="' + joint + '" InitialFunction="' + joint + '_' + attr + '.' + attr + '.',
        );
      }
    }
    expect(count).toBe(192);
  });
  it('a changed embedded model invalidates the saved profile even with the same description', () => {
    const show = productionNightfall(false, 'redrocks');
    const f = show.fixtures[0],
      p = patchProfile(f);
    const files = unzipSync(exportPortablePlot([f], show.venue));
    const nested = unzipSync(files[p.file]);
    nested['models/svg/profile.svg'] = strToU8('<svg/>');
    files[p.file] = zipSync(nested, { level: 3, mtime: new Date(2020, 0, 1) });
    const data = importMvrForStudio(zipSync(files), show.venue);
    expect(data.fixtures[0].enabled).toBe(false);
    expect(data.warnings.join()).toContain('profile changed');
  });
  it('reopens the original linked format only for a byte-identical profile', () => {
    const s = productionNightfall(false, 'redrocks');
    const f = s.fixtures[0];
    const old = patchProfile(f, true);
    expect(old.file).toBe('OA-Rivale-Profile-f09d17e2-a425-58f4-b38d-e6f7c1ef2360.gdtf');
    const archive = unzipSync(exportMvr([f], s.venue, [old]));
    const read = (profile: Uint8Array) =>
      importMvrForStudio(zipSync({ ...archive, [old.file]: profile }), s.venue).fixtures[0];
    expect(read(old.bytes)).toMatchObject({ id: f.id, enabled: true, personality: f.personality });
    const changed = xml(old.bytes).replace('Manufacturer="Ayrton"', 'Manufacturer="Other"');
    expect(read(zipSync({ 'description.xml': strToU8(changed) }))).toMatchObject({
      enabled: false,
      personality: { manufacturer: 'Other' },
    });
  });
  function reviewed(catalog: string) {
    const personality = touringModes().find((p) => p.catalog === catalog)!;
    const p = patchProfile({ profile: 'head', ledCount: 1, personality });
    const channels = importGdtf(p.bytes)[0].fidelity!.channels;
    const at = (index: number) => channels.find((c) => c.offsets[0] === index)!;
    return { at, channels, personality };
  }
  it('uses manufacturer intervals, dual-byte offsets and chart homes independent of the current look', () => {
    const { at, personality } = reviewed('rivale-65');
    expect(at(11).functions[0]).toMatchObject({
      defaultValue: '32768/2',
      physicalFrom: 4,
      physicalTo: 52,
      physicalUnit: 'Angle',
    });
    expect(at(17)).toMatchObject({ attribute: 'Color1', offsets: [17, 18] });
    expect(at(17).functions[0].sets[1]).toMatchObject({ dmxFrom: '1024/2', name: 'Quarter CTB' });
    expect(at(17).functions[1]).toMatchObject({ attribute: 'Color1WheelIndex', dmxFrom: '8192/2' });
    expect(at(17).functions[2]).toMatchObject({ attribute: 'Color1WheelSpin', dmxFrom: '32768/2' });
    expect(at(25).functions[0]).toMatchObject({ attribute: 'CTO', physicalUnit: 'Percent', physicalTo: 100 });
    expect(at(32).functions[0].sets.at(-1)).toMatchObject({ dmxFrom: '70/1' });
    expect(at(33).functions.map((f) => f.dmxFrom)).toEqual(['0/2', '32768/2', '48640/2', '49664/2']);
    expect(at(33).functions[1].attribute).toBe('Gobo1PosRotate');
    expect(at(37).functions[1]).toMatchObject({ attribute: 'NoFeature', dmxFrom: '49152/2' });
    expect(at(47)).toMatchObject({ attribute: 'Blade1A', offsets: [47, 48] });
    expect(at(63)).toMatchObject({ attribute: 'ShaperRot', offsets: [63, 64] });
    expect(at(63).functions[0]).toMatchObject({ physicalFrom: -90, physicalTo: 90, defaultValue: '32768/2' });
    expect(at(65).attribute).toBe('NoFeature');
    const fixture = { profile: 'head' as const, ledCount: 1, personality };
    const initial = patchProfile(fixture);
    personality.channels[16].value = 29;
    expect(patchProfile(fixture).file).toBe(initial.file);
  });
  it('retains distinct Lucius and Vari-Lite motor centers and selector dependencies', () => {
    const lucius = reviewed('lucius-68').at;
    expect(lucius(1).functions[0].defaultValue).toBe('32639/2');
    expect(lucius(21)).toMatchObject({ attribute: 'Gobo3', offsets: [21, 22] });
    expect(lucius(23).functions[1]).toMatchObject({ attribute: 'Prism1Macro', dmxFrom: '128/1' });
    expect(lucius(63).initialFunction).toBe('Base_ShaperRot.ShaperRot.Parallel');
    expect(lucius(63).functions[1]).toMatchObject({
      physicalFrom: 0,
      physicalTo: 0,
      defaultValue: '32512/2',
    });
    const vl = reviewed('vl3600-54').at;
    expect(vl(3).functions[0].defaultValue).toBe('32767/2');
    expect(vl(21).functions[0]).toMatchObject({
      attribute: 'Gobo2Pos',
      modeMaster: 'Base_Gobo2',
      modeFrom: '0/1',
      modeTo: '40/1',
    });
    expect(vl(21).functions[2]).toMatchObject({
      attribute: 'Gobo2PosRotate',
      modeFrom: '41/1',
      modeTo: '120/1',
      dmxFrom: '32757/2',
      defaultValue: '32767/2',
    });
    expect(vl(39).functions[1]).toMatchObject({
      attribute: 'Prism1PosRotate',
      modeMaster: 'Base_Prism1',
      modeFrom: '11/1',
      modeTo: '20/1',
    });
    expect(vl(44).functions[0].sets.map((x) => x.dmxFrom)).toEqual(['0/1', '11/1', '21/1', '26/1', '37/1']);
    for (let i = 48; i <= 52; i++) {
      expect(vl(i).initialFunction).toBe('Base_' + vl(i).attribute + '.' + vl(i).attribute + '.Follow cue');
      expect(vl(i).functions.at(-1)).toMatchObject({ defaultValue: '255/1', name: 'Follow cue' });
    }
    expect(vl(54).attribute).toBe('NoFeature');
  });
  it('never advertises an effect interval as an open shutter, including the intermediate windows', () => {
    for (const id of ['rivale-42', 'lucius-43', 'vl3600-49', 'rogue-r2x-wash-15', 'x4-bar-20-88']) {
      const { channels, personality } = reviewed(id);
      const shutter = channels.find((c) => c.attribute === 'Shutter1')!;
      const open = touringChart(personality)!.open!;
      const active = shutter.functions.find(
        (f) => shutter.initialFunction === 'Base_Shutter1.Shutter1.' + f.name,
      )!;
      expect(active.defaultValue).toBe(personality.channels[shutter.offsets[0] - 1].value + '/1');
      for (let n = 0; n < 256; n++) {
        const fn = shutter.functions.findLast((f) => parseInt(f.dmxFrom) <= n)!;
        expect(fn.attribute === 'Shutter1' && fn.physicalFrom === 1 && fn.physicalTo === 1).toBe(open(n));
      }
    }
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
      const body = readEquipment(p.bytes, p.mode);
      expect(body.pan?.axis).toEqual([0, 0, 1]);
      expect(body.tilt?.axis).toEqual([1, 0, 0]);
      expect(body.beams[0].joint).toBe('tilt');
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
    const original = JSON.parse(JSON.stringify(s));
    const bytes = productionZip(s);
    const rig = 'lighting/rig.mvr';
    const entries = unzipSync(bytes, { filter: ({ name }) => name === rig || name === 'production.json' });
    const plot = unzipSync(entries[rig]);
    expect(Object.keys(plot).filter((n) => n.endsWith('.gdtf'))).toHaveLength(7);
    expect(Object.keys(plot).filter((n) => n.endsWith('.glb'))).toHaveLength(21);
    const recovered = importBundle(createShow('blank'), await readBundle(new Blob([bytes])));
    expect(JSON.parse(JSON.stringify(recovered))).toEqual(original);

    // A damaged CAD exchange copy must never prevent recovery of the Studio master.
    entries[rig] = strToU8('invalid MVR');
    const damaged = new Blob([new Uint8Array(zipSync(entries, { level: 0 }))]);
    const rescued = importBundle(createShow('blank'), await readBundle(damaged));
    expect(JSON.parse(JSON.stringify(rescued))).toEqual(original);
  }, 20000);
});
