import { expect, it } from 'vitest';
import { fixtureNumbers } from '../deskExchange';
import { scanEosLevels, saveEosLevels } from '../eosLevels';
import { createEosStudy } from '../eosStudy';
import { scanEosTargets } from '../eosTargets';
import { mapLook, practiceLevels } from '../intensityLook';
import { applyCueLevels } from '../levelCommand';
import { productionNightfall } from '../nightfallRig';
import { createShow, fixture } from '../presets';
import { trackingAt } from '../tracking';

function rig() {
  const show = createShow('blank');
  show.fixtures = [
    fixture('spot', 'truss', 0.5, 0.2, 0.5, {
      id: 'spot',
      profile: 'dimmer',
      enabled: false,
      mvr: { sourceId: 'spot', fixtureIdNumeric: 75 },
    }),
    fixture('strip', 'wings', 0, 0.5, 0.5, {
      id: 'bar',
      ledCount: 3,
      dmxChannel: 2,
      mvr: { sourceId: 'bar', fixtureId: '32' },
    }),
    fixture('spot', 'floor', 0, 0.9, 0.5, { id: 'key', profile: 'dimmer', dmxChannel: 11 }),
  ];
  show.cues[0].tracking = {
    spot: { level: { kind: 'move', owner: 'operator', value: 0 } },
    key: { level: { kind: 'move', owner: 'operator', value: 0.7 } },
  };
  show.cues[1].tracking = { key: { level: { kind: 'move', owner: 'operator', value: null } } };
  return show;
}

const withPatch = (raw: Uint8Array, patch: string[]) =>
  new TextEncoder().encode(
    new TextDecoder().decode(raw) +
      'START_CHANNELS\r\nCHANNEL,FIXTURE_TYPE,ADDRESS\r\n' +
      patch.join('\r\n') +
      '\r\nEND_CHANNELS\r\n',
  );

it('maps numbers in original file order despite fixture and edit reordering, without changing the show', () => {
  const s = rig();
  const bytes = practiceLevels(s);
  const look = scanEosLevels(bytes)!.looks[0];
  const edits = {
    ...look,
    levels: [
      { channel: 3, value: 0.25 },
      { channel: 32, value: 0.75 },
      { channel: 75, value: 0 },
    ],
  };
  s.fixtures.reverse();
  const before = structuredClone(s);
  expect(mapLook(s, 1, edits, bytes)).toEqual([
    { fixture: 3, channel: 75, value: 0, current: 0, mode: 'Direct' },
    { fixture: 2, channel: 32, value: 0.75, mode: 'RGB' },
    { channel: 3, value: 0.25, reason: expect.stringMatching(/matching/) },
  ]);
  expect(s).toEqual(before);
  s.fixtures.reverse();
  expect(mapLook(s, 0, look, bytes)[2].current).toBe(0.7);
  expect(mapLook(s, 1, look, bytes)[2]).not.toHaveProperty('current');
});

it('checks explicit slot counts, keeps addresses local and bypasses widths for study placeholders', () => {
  const s = rig();
  const file = withPatch(practiceLevels(s), ['75,Dimmer,22/23', '32,RGB bar,615<621', '3,Dimmer,23/51<51']);
  const [look] = scanEosLevels(file)!.looks;
  const rows = mapLook(s, 0, look, file);
  expect(rows.map((r) => r.reason)).toEqual([undefined, expect.stringMatching(/7 slots.*9/), undefined]);
  expect(s.fixtures[0].dmxUniverse).toBe(1);
  const study = createEosStudy(file).show;
  expect(mapLook(study, 0, look, file).map((r) => r.reason)).toEqual([undefined, undefined, undefined]);
  const ok = withPatch(practiceLevels(s), ['75,Dimmer,23', '32,RGB bar,3/12<3/20', '3,Dimmer,']);
  expect(mapLook(s, 0, look, ok).every((r) => !r.reason)).toBe(true);
  s.fixtures[1].dmxChannel = 510;
  expect(mapLook(s, 0, look, ok)[1].reason).toMatch(/multi-universe/);
  s.fixtures[1].dmxChannel = 11;
  expect(() => mapLook(s, 0, look, ok)).toThrow(/Overlap/);
});

it('respects inherited protection and cell ownership even on disabled fixtures', () => {
  const s = rig();
  const bytes = practiceLevels(s);
  const look = scanEosLevels(bytes)!.looks[1];
  s.cues[0].tracking!.spot.level!.protected = true;
  s.cues[0].tracking!.bar = { 'cell:2:level': { kind: 'move', owner: 'operator', value: 0 } };
  const rows = mapLook(s, 1, look, bytes);
  expect(rows[0].reason).toMatch(/protect/i);
  expect(rows[1].reason).toMatch(/cell/i);
  expect(rows[2].reason).toBeUndefined();
});

it('requires a complete patch header when a rig comparison is requested', () => {
  const s = rig();
  const file = new TextEncoder().encode(
    new TextDecoder().decode(practiceLevels(s)) + 'START_CHANNELS\nCHANNEL\n75\n32\n3\nEND_CHANNELS\n',
  );
  const [look] = scanEosLevels(file)!.looks;
  expect(() => mapLook(s, 0, look, file)).toThrow(/FIXTURE_TYPE/);
  const study = createEosStudy(file).show;
  expect(mapLook(study, 0, look, file).every((r) => !r.reason)).toBe(true);
});

it('requires a valid source look with exact membership and unambiguous Studio identities', () => {
  const s = rig(),
    bytes = practiceLevels(s);
  const look = scanEosLevels(bytes)!.looks[0];
  expect(() => mapLook(s, -1, look, bytes)).toThrow(/cue/);
  expect(() => mapLook(s, 0, { ...look, id: 'Preset 2' }, bytes)).toThrow(/recorded/);
  expect(() => mapLook(s, 0, { ...look, reason: 'Effect' }, bytes)).toThrow(/Effect/);
  expect(() => mapLook(s, 0, { ...look, levels: [...look.levels, look.levels[0]] }, bytes)).toThrow(
    /complete/,
  );
  expect(() => mapLook(s, 0, { ...look, levels: look.levels.slice(1) }, bytes)).toThrow(/complete/);
  for (const value of [NaN, 1.01, -0.1, Infinity])
    expect(() =>
      mapLook(s, 0, { ...look, levels: look.levels.map((l) => ({ ...l, value })) }, bytes),
    ).toThrow(/100%/);
  s.fixtures[0].mvr!.fixtureIdNumeric = 3;
  expect(() => mapLook(s, 0, look, bytes)).toThrow(/Ambiguous/);
  expect(() => practiceLevels(s)).toThrow(/Ambiguous/);
  s.fixtures[0].mvr!.fixtureIdNumeric = 1000000000;
  expect(() => practiceLevels(s)).toThrow(/nine digits/);
  expect(() => practiceLevels(createShow('blank'))).toThrow(/fixtures/);
});

it('builds three distinct practice looks for the entire 400-fixture production using no source names or control data', () => {
  const s = productionNightfall(false, 'redrocks');
  s.fixtures[0].name = '=12345';
  const bytes = practiceLevels(s);
  expect(new TextDecoder().decode(bytes)).not.toContain('=12345');
  expect(scanEosTargets(bytes)).toBeUndefined();
  const scan = scanEosLevels(bytes)!;
  expect(scan.hasPatch).toBe(false);
  expect(scan.looks.map((l) => l.id)).toEqual(['Sub 1', 'Sub 2', 'Preset 1']);
  const levels = scan.looks.map((look) => {
    const rows = mapLook(s, 0, look, bytes);
    expect(rows.map((r) => r.channel)).toEqual([...fixtureNumbers(s.fixtures).index.keys()]);
    expect(rows).toHaveLength(400);
    expect(rows.filter((r) => r.reason)).toEqual([]);
    expect(rows.filter((r) => r.mode === 'Direct')).toHaveLength(240);
    expect(rows.filter((r) => r.mode === 'RGB')).toHaveLength(160);
    const values = rows.map((r) => r.value);
    const edits = rows.map((r) => ({ fixture: r.fixture!, value: r.value }));
    const preview = applyCueLevels(s, 0, edits, 'operator');
    const tracked = trackingAt(preview.cues, preview.cues[0]);
    expect(preview.fixtures.map((f) => tracked?.get(f.id)?.level)).toEqual(values);
    expect(trackingAt(preview.cues, preview.cues[1])).toEqual(trackingAt(s.cues, s.cues[1]));
    expect(new Set(values).size).toBeGreaterThan(20);
    expect(saveEosLevels(bytes, look.id, rows)).toEqual(bytes);
    return values;
  });
  expect(levels[0]).not.toEqual(levels[1]);
  expect(levels[1]).not.toEqual(levels[2]);
  expect(levels[0]).not.toEqual(levels[2]);
  const study = createEosStudy(bytes).show;
  expect(study.fixtures.every((f) => !f.enabled)).toBe(true);
  expect(study.cues).toHaveLength(3);
});
