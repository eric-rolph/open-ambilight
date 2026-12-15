import { it, expect } from 'vitest';
import { importGdtf } from '../fixtureImport';
import { productionNightfall } from '../nightfallRig';
import { patchProfile } from '../patchProfile';
import { plotProfiles } from '../portablePlot';
import { touringModes } from '../touring';
import { strFromU8, unzipSync } from 'fflate';

function read(id: string) {
  const p = touringModes().find((p) => p.catalog === id)!;
  const { bytes } = patchProfile({ profile: 'head', ledCount: 1, personality: p });
  const data = importGdtf(bytes)[0].fidelity!;
  return (slot: number) => data.channels.find((c) => c.offsets[0] === slot)!;
}
async function sha(data: Uint8Array<ArrayBuffer>) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

it('preserves wash zone and CTC ranges, paired offsets and MS order in GDTF planning data', () => {
  const normal = read('rogue-r2x-wash-56'), ms = read('rogue-r2x-wash-54-ms');
  expect(normal(9)).toMatchObject({ offsets: [9,10], geometry: 'Cell1', attribute: 'ColorAdd_R' });
  expect(ms(53)).toMatchObject({ offsets: [53,54], geometry: 'Cell5', attribute: 'ColorAdd_W' });
  expect(ms(10).functions[0].sets).toHaveLength(32);
  expect(normal(51).functions[0].sets.at(-1)).toMatchObject({ dmxFrom: '251/1', name: 'Color 24' });
  expect(normal(53).functions[0].sets.at(-1)).toMatchObject({ dmxFrom: '248/1', name: 'Movement 16' });
  expect(normal(56).attribute).toBe('NoFeature');
  expect(read('rogue-r2x-wash-55')(9).functions[0]).toMatchObject({
    physicalFrom: 2800, physicalTo: 10000, physicalUnit: 'Temperature', defaultValue: '96/1',
  });
});

// Checksums of the concatenated seven archives from actual previous MVRs,
// not newly generated examples of the old serializers.
it.each([
  [true, false, 'f4c35356a85820305d4961c77c63237b9400ec30c66dd838c93dc03867f9d481'],
  [true, true, '455c23262f3c0d8798988359da3ddf9108442d927627efe7e0f3ae488094990f'],
  ['v2', false, 'd628ec59c669f148d6b8d78b188dea602efec2b2ce17baa668e28071282263f7'],
  ['v2', true, '7eb5df203061a16fd0971b739524cc8f33b94c88b702abffc885f99d01ae4dc7'],
  ['v3', false, '47e4666a08aed51675b34ebe537ad74d04de4f8a176eb03a6c3b84bd5d6ce133'],
  ['v3', true, '982c56c2ebf98f1972947f6a6a8b0868ccca9a1d2b2c1a0b706890e8d138eb86'],
] as const)('preserves previous archive bytes version=%s compact=%s', async (version, compact, expected) => {
  const show = productionNightfall(compact, 'redrocks');
  const distinct = new Map(show.fixtures.map((f) => [JSON.stringify(f.personality), f]));
  expect(distinct.size).toBe(7);
  const data = Array.from(distinct.values()).flatMap((f) => Array.from(patchProfile(f, version).bytes));
  expect(await sha(new Uint8Array(data))).toBe(expected);
});

it('exports all 254 timed values from the VL chart plus the two special states', async () => {
  const at = read('vl3600-54');
  for (let n = 48; n <= 52; n++) {
    const timer = at(n);
    expect(timer.physicalUnit).toBe('Time');
    const [zero, ramp, steps, cue] = timer.functions;
    expect(zero).toMatchObject({ name: 'Full speed', dmxFrom: '0/1' });
    expect(cue).toMatchObject({ name: 'Follow cue', dmxFrom: '255/1', defaultValue: '255/1' });
    expect(ramp.dmxFrom).toBe('1/1');
    expect(steps.dmxFrom).toBe('54/1');
    const tenths = Array.from({ length: 254 }, (_, i) => {
      if (i < 53)
        return Math.round((ramp.physicalFrom! + ((ramp.physicalTo! - ramp.physicalFrom!) * i) / 52) * 10);
      const set = steps.sets.findLast((set) => parseInt(set.dmxFrom) <= i + 1)!;
      expect(set.physicalFrom).toBe(set.physicalTo);
      return set.physicalFrom! * 10;
    });
    // SHA-256 of the time column in tenths of a second (DMX 1..254)
    // independently extracted from VL3600 Profile IP charts, pp. 11-12.
    expect(await sha(new TextEncoder().encode(tenths.join(',')))).toBe(
      'c9da01dcb2e4d5150e47a82493cf8f2a8a451d0afcb65133f3b973a09e838f8f',
    );
  }
  expect(read('vl3600-49')(48).attribute).toBe('NoFeature');
});
it.each([false, true])(
  'resolves every declared wheel, feature, activation and attribute link, compact=%s',
  (compact) => {
    const plan = plotProfiles(productionNightfall(compact, 'redrocks').fixtures);
    let wheels = 0;
    for (const p of plan.profiles) {
      const xml = strFromU8(unzipSync(p.bytes)['description.xml']);
      const data = importGdtf(p.bytes)[0].fidelity!;
      wheels += data.wheels.length;
      for (const def of data.attributes) {
        const [group, feature] = def.feature!.split('.');
        const body = xml.split('<FeatureGroup Name="' + group + '"')[1].split('</FeatureGroup>')[0];
        expect(body).toContain('<Feature Name="' + feature + '"');
        if (def.activationGroup) expect(xml).toContain('<ActivationGroup Name="' + def.activationGroup + '"');
        if (def.mainAttribute) expect(data.attributes.some((a) => a.name === def.mainAttribute)).toBe(true);
      }
      for (const c of data.channels) {
        const key = c.geometry + '_' + c.attribute + '.' + c.attribute + '.';
        if (c.initialFunction)
          expect(c.functions.filter((f) => key + f.name === c.initialFunction)).toHaveLength(1);
        for (const fn of c.functions) {
          expect(data.attributes.some((a) => a.name === fn.attribute)).toBe(true);
          if (fn.modeMaster)
            expect(data.channels.some((d) => d.geometry + '_' + d.attribute === fn.modeMaster)).toBe(true);
          const wheel = data.wheels.find((w) => w.name === fn.wheel);
          if (fn.wheel) expect(wheel?.slots.length).toBeGreaterThan(1);
          let last = -1;
          for (const set of fn.sets) {
            expect(parseInt(set.dmxFrom)).toBeGreaterThan(last);
            last = parseInt(set.dmxFrom);
            if (wheel) expect(wheel.slots[Number(set.wheelSlotIndex) - 1]).toBeDefined();
            else expect(set.wheelSlotIndex).toBeUndefined();
          }
        }
      }
    }
    expect(wheels).toBe(12);
  },
);
it('uses physical slot references for repeated shake, spin, stepped and open banks', () => {
  const rivale = read('rivale-65'),
    lucius = read('lucius-68'),
    vl = read('vl3600-54');
  expect(rivale(32).functions[1].sets.at(-1)).toMatchObject({ dmxFrom: '174/1', wheelSlotIndex: '8' });
  expect(rivale(35).functions[3]).toMatchObject({ dmxFrom: '222/1', attribute: 'NoFeature' });
  expect(lucius(15).functions[1].sets.at(-1)).toMatchObject({ dmxFrom: '170/1', wheelSlotIndex: '7' });
  expect(lucius(21).functions[3]).toMatchObject({ dmxFrom: '56832/2', name: 'Stop' });
  expect(
    vl(20)
      .functions[0].sets.filter((x) => x.wheelSlotIndex === '1')
      .map((x) => x.dmxFrom),
  ).toEqual(['0/1', '41/1', '81/1', '121/1']);
  expect(
    vl(24)
      .functions[0].sets.filter((x) => x.wheelSlotIndex === '4')
      .map((x) => x.dmxFrom),
  ).toEqual(['57/1', '137/1', '217/1']);
  expect(vl(19).functions.at(-1)).toMatchObject({ dmxFrom: '151/1', attribute: 'NoFeature' });
  expect(vl(23).functions.at(-1)).toMatchObject({ dmxFrom: '211/1', attribute: 'NoFeature' });
});
it('declares chart presets while keeping service channels and unspecified functions reserved', () => {
  const rivale = read('rivale-65'),
    lucius = read('lucius-68'),
    vl = read('vl3600-54');
  expect(rivale(15).offsets).toEqual([15, 16]);
  expect(rivale(15).functions.map((f) => f.physicalFrom)).toEqual([0, 5, 7.5, 10, 15]);
  expect(lucius(33).functions.map((f) => f.dmxFrom)).toEqual([
    '0/2',
    '13056/2',
    '25856/2',
    '38656/2',
    '51456/2',
  ]);
  expect(rivale(27).offsets).toEqual([27, 28]);
  expect(lucius(46).functions[0].sets.at(-1)).toMatchObject({ dmxFrom: '248/1', name: 'Random CMY' });
  expect(lucius(66).functions[0].sets.at(-1)).toMatchObject({ dmxFrom: '248/1', name: 'Preset 31' });
  expect(read('rogue-r2x-wash-15')(13).functions[0].sets.at(-1)?.name).toBe('Color 34');
  expect(read('x4-bar-20-88')(7).functions[0]).toMatchObject({ physicalUnit: 'Time', physicalTo: 2 });
  for (const c of [
    rivale(29),
    rivale(30),
    rivale(31),
    rivale(65),
    lucius(38),
    lucius(68),
    vl(46),
    vl(47),
    vl(53),
    vl(54),
    read('rogue-r2x-wash-15')(15),
    read('x4-bar-20-89')(7),
  ]) {
    expect(c.attribute).toBe('NoFeature');
    expect(c.functions).toHaveLength(1);
  }
});
