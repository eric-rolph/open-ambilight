import { expect, it } from 'vitest';
import { importBundle, productionZip, readBundle } from '../bundle';
import { compareRehearsals } from '../changeBook';
import { exportCsv, exportMvr, importCsv, importMvrForStudio } from '../exchange';
import { hasRates, motorTargets, setMotorRates } from '../fixtureRates';
import { History } from '../history';
import { validateRig, validateShow } from '../model';
import { swapModes } from '../patchCommands';
import { applyPersonality, type Personality } from '../personalities';
import { packPlayer, unpackPlayer } from '../playerPackage';
import { createShow, fixture } from '../presets';

const measurement = { panRate: 122.3, tiltRate: 80.2, settleSeconds: 0.25 };
const mode: Personality = {
  manufacturer: 'Venue',
  name: 'Wash',
  mode: 'Standard',
  cells: 1,
  panRange: 540,
  tiltRange: 240,
  channels: [
    { name: 'Master', role: 'dimmer' },
    { name: 'Pan', role: 'pan' },
    { name: 'Tilt', role: 'tilt' },
  ],
};

it('keeps unmeasured axes absent and allows an explicit zero settling delay', () => {
  const f = fixture('moving_head', 'truss');
  expect(hasRates(f)).toBe(false);
  setMotorRates([f], { tiltRate: 45, settleSeconds: 0 });
  expect(f.panRate).toBeUndefined();
  expect(importCsv(exportCsv([f]))).toEqual([f]);
  const legacy = exportCsv([f])
    .trimEnd()
    .split('\r\n')
    .map((row) => row.split(',').slice(0, -3).join(','))
    .join('\r\n');
  expect(hasRates(importCsv(legacy)[0])).toBe(false);
  expect(() => validateRig([{ ...f, panRate: 0.01, tiltRate: 3600, settleSeconds: 60 }])).not.toThrow();
  for (const bad of [
    { panRate: 0 },
    { tiltRate: -1 },
    { tiltRate: 3600.01 },
    { panRate: Number.NaN },
    { settleSeconds: -1 },
    { settleSeconds: 61 },
    { settleSeconds: Infinity },
    { tiltRate: '10' },
    { settleSeconds: null },
  ])
    expect(() => validateRig([Object.assign({}, f, bad)])).toThrow();
});

it('applies only supplied fields to a matching selection in one undoable edit', () => {
  const s = createShow('blank');
  const a = applyPersonality(fixture('moving_head', 'truss'), mode, true);
  const b = { ...a, id: 'side', enabled: false, dmxChannel: 5, settleSeconds: 0.5 };
  const c = { ...a, id: 'floor', group: 'floor' as const, dmxChannel: 10 };
  const d = { ...a, id: 'revision', personality: { ...mode, panRange: 360 }, dmxChannel: 15 };
  const e = fixture('moving_head', 'truss');
  s.fixtures = [a, b, c, d, e];
  const h = new History(s);
  expect(motorTargets(s.fixtures, a, 'one')).toEqual([a]);
  expect(motorTargets(s.fixtures, a, 'group')).toEqual([a, b]);
  const all = motorTargets(s.fixtures, a, 'rig');
  expect(all).toEqual([a, b, c]);
  expect(() => setMotorRates(all, { panRate: 23, tiltRate: 0 })).toThrow();
  expect(a.panRate).toBeUndefined();
  setMotorRates(all, { panRate: 23 });
  h.commit();
  expect(b.settleSeconds).toBe(0.5);
  expect(d.panRate).toBeUndefined();
  h.move(false);
  expect(h.show.fixtures.every((f) => f.panRate === undefined)).toBe(true);
  const report = compareRehearsals(h.show, s);
  expect(report.rows.filter((r) => r.after === '23°/s')).toHaveLength(3);
  h.move(true);
  expect(h.show.fixtures[2].panRate).toBe(23);
});

it('requires an explicit reset before changing a measured mode', () => {
  const f = applyPersonality(fixture('moving_head', 'truss'), mode);
  setMotorRates([f], measurement);
  expect(applyPersonality(f, structuredClone(mode))).toMatchObject(measurement);
  const other = { ...mode, mode: 'Fast' };
  expect(() => swapModes([f], [0], other)).toThrow(/Motor timing/);
  expect(() => applyPersonality(f, { ...mode, channels: [...mode.channels].reverse() })).toThrow(
    /Motor timing/,
  );
  expect(f).toMatchObject(measurement);
  setMotorRates([f], null);
  expect(hasRates(swapModes([f], [0], other)[0])).toBe(false);
});

it('keeps measured motion with physical fixtures across all project formats', async () => {
  const s = createShow('blank');
  const f = applyPersonality(fixture('moving_head', 'truss'), mode, true);
  s.fixtures = [f];
  setMotorRates([f], measurement);
  expect(validateShow(JSON.parse(JSON.stringify(s)))).toEqual(s);
  expect(importCsv(exportCsv([f]))).toEqual([f]);
  expect(importMvrForStudio(exportMvr([f], s.venue), s.venue).fixtures[0]).toMatchObject(measurement);
  const zip = productionZip(s);
  const restored = importBundle(createShow('blank'), await readBundle(new Blob([zip])));
  expect(restored).toEqual(s);
  const player = await packPlayer({ mode: 'timeline', show: s, audio: 'clock', sensitivity: 1 });
  expect((await unpackPlayer(player.bytes)).plan.show).toEqual(s);
});
