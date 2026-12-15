import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { productionZip, readBundle } from '../bundle';
import { nativeShow, validateBundle } from '../bundleData';
import { fixtureNumbers } from '../deskExchange';
import { ShowEngine } from '../engine';
import { createEosStudy } from '../eosStudy';
import { serializeAutosave } from '../fixtureStorage';
import { validateShow, type Show } from '../model';
import { buildPatch, encodeDmx } from '../patch';
import { buildPlan } from '../showPlan';
import { trackingAt } from '../tracking';
import { saveUsitt } from '../usittExchange';

const table = (levels: string[], targets: string[], patch: string[] = []) =>
  new TextEncoder().encode(
    [
      'START_LEVELS',
      'TARGET_TYPE,TARGET_TYPE_AS_TEXT,TARGET_LIST_NUMBER,TARGET_ID,TARGET_PART_NUMBER,CHANNEL,PARAMETER_TYPE,PARAMETER_TYPE_AS_TEXT,LEVEL,LEVEL_REFERENCE_TYPE,LEVEL_REFERENCE_TYPE_AS_TEXT,LEVEL_REFERENCE_LIST_NUMBER,LEVEL_REFERENCE_ID,FADE_TIME,DELAY_TIME,MARK_CUE,TRACK_TYPE,EFFECT',
      ...levels,
      'END_LEVELS',
      'START_TARGETS',
      'TARGET_TYPE,TARGET_TYPE_AS_TEXT,TARGET_LIST_NUMBER,TARGET_ID,PART_NUMBER,LABEL,EFFECTS,CUE_NOTES',
      ...targets,
      'END_TARGETS',
      ...(patch.length ? ['START_CHANNELS', 'CHANNEL,FIXTURE_TYPE,ADDRESS', ...patch, 'END_CHANNELS'] : []),
    ].join('\r\n'),
  );
const sub = (id: number, ch: number, level: string | number, fx = '') =>
  '2,Sub,,' + id + ',,' + ch + ',1,Intens,' + level + ',,,,,0,0,,,' + fx;
const target = (id: number) => '2,Sub,,' + id + ',,Submaster ' + id + ',,';
const study = () =>
  createEosStudy(
    table(
      [
        sub(1, 72, 90),
        sub(1, 12, '62.5000'),
        sub(2, 88, 80),
        sub(3, 99, 0, '401.00'),
        sub(3, 72, 100),
        '4,Preset,,4,,88,1,Intens,0,,,,,0,0,,,',
      ],
      ['2,Sub,,1,,"Key, fill",,"Hold for delivery"', target(2), target(3), '4,Preset,,4,,End,,'],
      ['12,Source_4,1', '72,Source_4,2', '88,Source_4,3', '99,Source_4,4', '100,Source_4,5'],
    ),
  );

function levels(show: Show, index: number) {
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const cue = show.cues[index];
  const frame = engine.render({
    show,
    cue,
    time: cue.time,
    mix: 1,
    audio: EMPTY_AUDIO_ANALYSIS,
    blackout: false,
  });
  return show.fixtures.map((f) => frame.rgb.get(f.id)?.[0] ?? 0);
}

it('isolates literal levels and keeps disabled channels independent of the original patch', () => {
  const { show, warnings, preview } = study();
  expect(preview).toEqual([
    { number: 'Sub 1', name: 'Key, fill', lit: 2 },
    { number: 'Sub 2', name: 'Submaster 2', lit: 1 },
    { number: 'Preset 4', name: 'End', lit: 0 },
  ]);
  expect(warnings.join(' ')).toContain('Sub 3');
  expect(show.cues.map((c) => c.time)).toEqual([0, 5, 10]);
  expect(show.duration).toBe(15);
  expect(show.cues[0].notes).toContain('Hold for delivery');
  expect(
    show.cues.every((c) => c.fade === 0 && !c.trigger && c.layers.length === 1 && !c.layers[0].level),
  ).toBe(true);
  expect(
    show.fixtures.every(
      (f) => !f.enabled && f.profile === 'dimmer' && !f.personality && !f.watts && f.dmxUniverse === 32768,
    ),
  ).toBe(true);
  expect([...fixtureNumbers(show.fixtures).index]).toEqual([
    [12, 0],
    [72, 1],
    [88, 2],
  ]);
  expect(show.fixtures.map((f) => f.mvr?.fixtureId)).toEqual(['12', '72', '88']);
  expect(levels(show, 0)).toEqual([0, 0, 0]);
  expect(show.cues.map((c) => show.fixtures.map((f) => c.tracking?.[f.id]?.level?.value))).toEqual([
    [0.625, 0.9, 0],
    [0, 0, 0.8],
    [0, 0, 0],
  ]);
  // Software-only preview on a clone. The study itself remains muted.
  const lit = { ...show, fixtures: show.fixtures.map((f) => ({ ...f, enabled: true })) };
  expect(levels(lit, 2)).toEqual([0, 0, 0]);
  expect(levels(lit, 0)).toEqual([159, 230, 0]);
  expect(levels(lit, 1)).toEqual([0, 0, 204]);
  const next = buildPlan(show, { cue: 0, layer: 0, fixture: 0 }, 'cue 1 fixture 1 level 50% track').show;
  expect(trackingAt(next.cues, next.cues[0])?.get(show.fixtures[0].id)?.level).toBe(0.5);
  expect(trackingAt(next.cues, next.cues[1])?.get(show.fixtures[0].id)?.level).toBe(0);
  expect(next.fixtures.every((f) => !f.enabled)).toBe(true);
});

it('requires complete cue membership and never creates an ASCII hardware patch', () => {
  const { show, warnings } = createEosStudy(
    table(
      [
        '1,Cue,7,0.1,,5,1,Intens,50,,,,,0,0,,,',
        '1,Cue,7,3,,5,1,Intens,20,,,,,0,0,,,',
        '1,Cue,7,3,,10,1,Intens,75,,,,,0,0,,,',
      ],
      ['1,Cue,7,0.1,,Partial,,', '1,Cue,7,3,,Fill,,'],
      ['5,Spot,28', '10,Spot,30'],
    ),
  );
  expect(warnings.join(' ')).toContain('Cue 7/0.1');
  expect(show.cues.map((c) => c.name)).toEqual(['Cue 7/3 - Fill']);
  const asc = new TextDecoder().decode(saveUsitt(show));
  expect(asc).toContain('5@20 10@75');
  expect(asc).not.toMatch(/^(?:Patch|Set Dimmers)/m);
});

it('restores all intensity boundaries and identities from browser and production data', async () => {
  const n = 400;
  const { show } = createEosStudy(
    table(
      [1, 2].flatMap((id) => Array.from({ length: n }, (_, i) => sub(id, 10_000 + i * 2, (i + id) % 101))),
      [target(1), target(2)],
    ),
  );
  expect(show.fixtures).toHaveLength(n);
  expect(buildPatch(show.fixtures).valid).toBe(true);
  expect(validateShow(JSON.parse(serializeAutosave(show)))).toEqual(show);
  const pkg = await readBundle(new Blob([productionZip(show)]));
  expect(pkg.kind).toBe('show');
  if (pkg.kind !== 'show') throw Error('Expected study show.');
  const restored = nativeShow(pkg, validateBundle(pkg));
  expect(restored).toEqual(show);
  expect([...fixtureNumbers(restored.fixtures).index][399]).toEqual([10798, 399]);
});

it('keeps temporary addresses unique and muted across universe boundaries', () => {
  const { show } = createEosStudy(
    table(
      Array.from({ length: 513 }, (_, i) => sub(1, 999999999 - i, 100)),
      [target(1)],
    ),
  );
  const patch = buildPatch(show.fixtures);
  expect(patch.universes).toEqual([32767, 32768]);
  expect(patch.rows[511].endChannel).toBe(512);
  expect(patch.rows[512].endChannel).toBe(1);
  const white = new Map(show.fixtures.map((f) => [f.id, new Uint8Array([255, 255, 255])]));
  const frame = encodeDmx(patch, white);
  expect(patch.rows.every((row) => frame[row.spans[0].offset] === 0)).toBe(true);
  expect(fixtureNumbers(show.fixtures).index.get(999999999)).toBe(512);
});

it('refuses studies without safe looks and bounds expansion before constructing the stack', () => {
  expect(() => createEosStudy(table([sub(30, 1, 0, '401')], [target(30)]))).toThrow(/No complete/);
  expect(() => createEosStudy(table([], []))).toThrow(/No complete/);
  const large = (n: number) =>
    table(
      Array.from({ length: n }, (_, i) => sub(i + 1, i + 1, 40)),
      Array.from({ length: n }, (_, i) => target(i + 1)),
    );
  expect(() => createEosStudy(large(513))).toThrow(/512/);
  expect(() => createEosStudy(large(448))).toThrow(/200,000/);
  const overflow = table(
    [...Array.from({ length: 8192 }, (_, i) => sub(1, i + 1, 50)), sub(2, 8193, 40)],
    [target(1), target(2)],
  );
  expect(() => createEosStudy(overflow)).toThrow(/8,192/);
});
