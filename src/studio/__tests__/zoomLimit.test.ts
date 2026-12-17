import { expect, it } from 'vitest';
import { importBundle, productionZip, readBundle } from '../bundle';
import { compareRehearsals } from '../changeBook';
import { exportCsv, exportMvr, importCsv, importMvrForStudio } from '../exchange';
import { canLimitZoom, fullSweep, motorTargets, setMotorRates, zoomTravel } from '../fixtureRates';
import { validateRig, validateShow } from '../model';
import { factory, swapModes } from '../patchCommands';
import { applyPersonality, type Personality } from '../personalities';
import { packPlayer, unpackPlayer } from '../playerPackage';
import { createShow, fixture } from '../presets';
import { qualificationSheet, reviewQualification } from '../qualification';

const rivale = factory.find(p => p.catalog === 'rivale-65')!;
const reversed: Personality = {
  manufacturer: 'Venue', name: 'Profile', mode: 'Standard', cells: 1,
  panRange: 540, tiltRange: 240,
  channels: [
    { name: 'Master', role: 'dimmer' },
    { name: 'Pan', role: 'pan' },
    { name: 'Tilt', role: 'tilt' },
    { name: 'Beam', role: 'zoom', range: [0, 255, 52, 4] },
  ],
};
const head = (p: Personality) => applyPersonality(fixture('moving_head', 'truss'), p, true);

it('converts measured sweep time using mapped endpoints, including reversed lenses', () => {
  expect(zoomTravel(head(rivale))).toEqual([4, 52]);
  expect(zoomTravel(head(reversed))).toEqual([52, 4]);
  const malformed = head(structuredClone(reversed));
  malformed.personality!.channels[3].range = [0, 255, 4, 4];
  expect(canLimitZoom(malformed)).toBe(false);
  for (const mode of [rivale, reversed]) {
    const f = head(mode);
    const range = zoomTravel(f)!;
    expect(f.zoomRate).toBeUndefined();
    expect(fullSweep(range, 2)).toBe(24);
    expect(fullSweep(range, 24)).toBe(2);
    for (const bad of [NaN, 0, -1, Infinity]) expect(() => fullSweep(range, bad)).toThrow();
    for (const good of [0.01, 3600]) expect(() => validateRig([{ ...f, zoomRate: good }])).not.toThrow();
    for (const bad of [0, 0.009, 3600.01, NaN, Infinity, '20', null])
      expect(() => validateRig([Object.assign({}, f, {zoomRate: bad})])).toThrow();
  }
});

it('rejects an unmapped limit atomically and prevents inheritance across profile edits', () => {
  const f = head(reversed);
  const unbounded = head({ ...reversed, channels: reversed.channels.map(({ range, ...ch }) => ch) });
  for (const g of [fixture('moving_head', 'truss'), unbounded]) {
    expect(canLimitZoom(g)).toBe(false);
    expect(() => validateRig([{ ...g, zoomRate: 24 }])).toThrow(/zoom/i);
    expect(() => setMotorRates([f, g], { panRate: 22, zoomRate: 24 })).toThrow(/zoom/i);
    expect(f.panRate).toBeUndefined();
    expect(f.zoomRate).toBeUndefined();
    expect(motorTargets([f, g], f, 'rig')).toEqual([f]);
  }
  setMotorRates([f], { zoomRate: 24 });
  expect(() => swapModes([f], [0], unbounded.personality!)).toThrow(/Motor timing/);
  expect(applyPersonality(f, structuredClone(reversed)).zoomRate).toBe(24);
  setMotorRates([f], null);
  expect(swapModes([f], [0], rivale)[0].zoomRate).toBeUndefined();
});

it('flags changed limits for requalification and round-trips independent lens timing', async () => {
  const s = createShow('blank');
  const f = { ...head(rivale), matchedPreview: true };
  s.fixtures = [f];
  const old = structuredClone(s);
  const sheet = qualificationSheet(s);
  expect(exportCsv(s.fixtures)).not.toContain('Zoom limit (deg/s)');
  setMotorRates([f], { zoomRate: 24 });
  expect(reviewQualification(s, sheet).lines[0].detail).toContain('Assignment changed');
  expect(compareRehearsals(old, s).rows.some(r => r.after === '24°/s')).toBe(true);
  setMotorRates([f], { tiltRate: 95, settleSeconds: 0 });
  const timing = { zoomRate: 24, tiltRate: 95, settleSeconds: 0 };
  expect(validateShow(JSON.parse(JSON.stringify(s)))).toEqual(s);
  expect(importCsv(exportCsv(s.fixtures))[0]).toMatchObject(timing);
  expect(importMvrForStudio(exportMvr(s.fixtures, s.venue), s.venue).fixtures[0]).toMatchObject({
    ...timing, matchedPreview: true,
  });
  const zip = productionZip(s);
  expect(importBundle(createShow('blank'), await readBundle(new Blob([zip])))).toEqual(s);
  const player = await packPlayer({ mode: 'timeline', show: s, audio: 'clock', sensitivity: 1 });
  expect((await unpackPlayer(player.bytes)).plan.show).toEqual(s);
});
