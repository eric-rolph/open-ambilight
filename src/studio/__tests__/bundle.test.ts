import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  bundleSummary,
  exportBundle,
  importBundle,
  parseBundle,
  productionZip,
  readBundle,
  type BundleKind,
  type ProductionBundle,
} from '../bundle';
import { exportReaper } from '../reaperExchange';
import { exportSvgPlot } from '../svgPlot';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';
import { makeFigure } from '../figures';
import { emptyDesk, stepValue, type Recipe } from '../recipeDesk';
import { defaultSpread, selectGrid } from '../selectionGrid';
import { makeExecutor } from '../executorDesign';
import { type Show, validateShow } from '../model';
import { createShow, fixture } from '../presets';
import { applyPersonality } from '../personalities';
import { vl3600 } from '../vl3600';
import { autoPatch, buildPatch } from '../patch';
import { makeFx } from '../fx';
import { createPiece } from '../scenic';
import { importCsv, importMvr } from '../exchange';

const bundle = (s: Show, kind: BundleKind) => parseBundle(exportBundle(s, kind));

function production() {
  const s = createShow('arena');
  s.name = 'Lantern Hall';
  s.fixtures = autoPatch(
    ['Front', 'Back'].map((name, i) =>
      applyPersonality(
        fixture('moving_head', 'truss', 0.1 + i * 0.8, 0.3, 0.7, {
          id: 'id' + i,
          name,
          circuit: 'Grid A',
          watts: 180,
          cable: 3,
        }),
        vl3600(true),
        !i,
      ),
    ),
  );
  s.cues = s.cues.slice(0, 3);
  s.cues.forEach((c, i) => {
    c.time = i * 12;
    c.focus = { id0: { pan: 20, tilt: -15 } };
    c.layers[0].mask = ['id0'];
  });
  s.set = [{ ...createPiece('box', s.venue), fixtureId: 'id1' }];
  s.effects = [makeFx('snow', 5, s.duration, 128, 2)];
  return validateShow(s);
}

describe('portable production modules', () => {
  it('preserves audio identity, repeated phrases and keys in a show, a cue stack and a set list', () => {
    const s = production();
    s.beatOffset = 0.19;
    s.beatSha256 = 'abc3'.repeat(16);
    s.cues[0].phraseFamily = 0;
    const l = s.cues[0].layers[0];
    l.choreography = makeFigure(l, 'release', 12.25);
    expect(importBundle(createShow('blank'), bundle(s, 'show'))).toEqual(s);
    expect(bundle(s, 'cues')).toMatchObject({ cues: s.cues });
    const list = { ...emptySet(), items: [createSetItem(s)] };
    expect(parseSet(serializeSet(list)).items[0].show).toEqual(s);
    const raw = JSON.parse(exportBundle(s, 'show'));
    raw.cues[0].layers[0].choreography.keys[0].pan = 999;
    expect(() => parseBundle(JSON.stringify(raw))).toThrow(/key fields/);
  });
  it('normalizes repeated capability maps, restores all six authoring domains and detaches shared identity', () => {
    const s = production();
    const packet = bundle(s, 'show');
    if (packet.kind !== 'show') throw Error();
    expect(packet.profiles).toHaveLength(1);
    expect(packet.fixtures.map((f) => f.profileIndex)).toEqual([0, 0]);
    const restored = importBundle(createShow('blank'), packet);
    expect(restored).toEqual(s);
    expect(bundleSummary(packet)).toContain('2 fixtures');
    const [a, b] = restored.fixtures;
    a.personality!.channels[13].value = 64;
    expect(b.personality!.channels[13].value).toBe(0);
    expect(packet.profiles[0].channels[13].value).toBe(0);
    expect(() => importBundle(s, packet, { mode: 'append' })).toThrow(/replaces/);
  });
  it.each(['blank', 'desk', 'amphitheatre', 'wall', 'winter', 'waves', 'sandstone'])(
    'round-trips %s without adding required optional data',
    (name) => {
      const s = createShow(name);
      const imported = importBundle(createShow('blank'), bundle(s, 'show'));
      expect(imported).toEqual(s);
    },
  );
  it('writes a self-contained ZIP including a native recovery file and independent standard worksheets', async () => {
    const s = production();
    const bytes = productionZip(s),
      files = unzipSync(bytes);
    expect(importBundle(createShow('blank'), await readBundle(new Blob([bytes])))).toEqual(s);
    expect(JSON.parse(strFromU8(files['show.json']))).toEqual(s);
    expect(strFromU8(files['README.txt'])).toContain('effects/markers.mid');
    expect(strFromU8(files['lighting/plan.svg'])).toEqual(exportSvgPlot(s));
    expect(files['music/cues.rpp']).toEqual(exportReaper(s));
    expect(strFromU8(files['README.txt'])).toContain('confirm rights to the plot');
    for (const key of ['rig', 'power', 'set', 'effects', 'cues'])
      expect(parseBundle(strFromU8(files['modules/' + key + '.json'])).kind).toBe(key);
    expect(importMvr(files['lighting/rig.mvr'], s.venue).fixtures[0].personality).toEqual(vl3600(true));
    expect(importCsv(strFromU8(files['lighting/patch.csv']))).toEqual(s.fixtures);
    expect(strFromU8(files['power/circuits.csv'])).toContain('"Grid A",2,360,6');
    expect(strFromU8(files['scenery/set.obj'])).toContain('\nf ');
    expect(strFromU8(files['scenery/set.dxf'])).toContain('3DFACE');
    expect(strFromU8(files['scenery/set.glb'].slice(0, 4))).toBe('glTF');
    expect((await readBundle(new Blob([exportBundle(s, 'rig')]))).kind).toBe('rig');
  });
  it.each(['cues', 'playbacks', 'both'])('keeps the full ZIP and independent modules for recipes on %s', async (where) => {
    const s = production();
    s.desk = emptyDesk();
    s.desk.groups.push({ n: 1, name: 'Front', points: selectGrid(s.fixtures, '1') });
    s.desk.presets.push({
      n: 1, name: 'Quarter', scope: 'universal', attr: 'level', steps: [stepValue(0.25)], master: 0, bpm: 0,
    });
    const line: Recipe = { group: 1, preset: 1, part: 1, spread: defaultSpread, timed: false };
    s.executors = [makeExecutor(1, s.cues)];
    if (where !== 'playbacks') s.cues[0].recipes = [line];
    if (where !== 'cues') s.executors[0].steps[0].recipes = [line];
    const archive = productionZip(s);
    const files = unzipSync(archive);
    const restored = importBundle(createShow('blank'), await readBundle(new Blob([archive])));
    expect(restored.desk).toEqual(s.desk);
    expect(restored.cues[0].recipes).toEqual(s.cues[0].recipes);
    expect(restored.executors![0].steps[0].recipes).toEqual(s.executors[0].steps[0].recipes);
    expect(strFromU8(files['README.txt'])).toContain('shared recipe groups and presets');
    for (const kind of ['cues', 'playbacks', 'set', 'power', 'rig', 'effects', 'library'] as const) {
      const bytes = files['modules/' + kind + '.json'];
      const linked = (kind === 'cues' || kind === 'playbacks') && (where === 'both' || where === kind);
      if (linked) {
        expect(bytes).toBeUndefined();
        expect(() => exportBundle(s, kind)).toThrow(/complete show/);
      } else {
        expect(parseBundle(strFromU8(bytes)).kind).toBe(kind);
      }
    }
  });

  it('rejects malformed archives, versions, extra fields and untrusted IDs before merging', async () => {
    const s = production();
    const raw = JSON.parse(exportBundle(s, 'show'));
    await expect(readBundle(new Blob([zipSync({ 'show.json': strToU8('{}') })]))).rejects.toThrow(
      /production.json/,
    );
    await expect(readBundle(new Blob([Uint8Array.of(255)]))).rejects.toThrow();
    const bad = [
      { ...raw, format: 'open-ambilight/production/2' },
      { ...raw, kind: 'unknown' },
      { ...raw, secret: 'x' },
      { ...raw, profiles: [] },
      { ...raw, profiles: [{ ...raw.profiles[0], cells: 2 }] },
      { ...raw, fixtures: [{ ...raw.fixtures[0], profileIndex: 12 }] },
      { ...raw, fixtures: [{ ...raw.fixtures[0], id: '__proto__' }] },
      { ...raw, fixtures: [raw.fixtures[0], raw.fixtures[0]] },
      { ...raw, effects: [{ ...raw.effects[0], endpoint: 'http://example.invalid' }] },
      { ...raw, effects: [{ ...raw.effects[0], duration: s.duration + 1 }] },
      { ...raw, set: [{ ...raw.set[0], fixtureId: 'bad' }] },
      { ...raw, set: [{ ...raw.set[0], width: -1 }] },
      { ...raw, cues: [{ ...raw.cues[0], focus: { id0: { pan: 540, tilt: 0 } } }] },
      { ...raw, cues: [{ ...raw.cues[0], focus: { orphan: { pan: 1, tilt: 0 } } }] },
    ];
    for (const v of bad) expect(() => parseBundle(JSON.stringify(v))).toThrow();
    const altered = bundle(s, 'show');
    if (altered.kind === 'show') altered.profiles[0].channels[44].value = 80;
    expect(() => importBundle(s, altered)).toThrow(/assignment/);
  });
});

describe('merging production modules', () => {
  it('leaves the destination length intact when the incoming effects list is empty', () => {
    const s = production();
    const empty = bundle({ ...s, effects: [], duration: s.duration + 120 }, 'effects');
    expect(importBundle(s, empty, { mode: 'append' })).toEqual(s);
    expect(importBundle(s, empty)).toEqual({ ...s, effects: [] });
  });
  it('readdresses appended rigs, remaps duplicate fixture and set IDs and rejects overlaps atomically', () => {
    const s = production(),
      original = structuredClone(s),
      packet = bundle(s, 'rig');
    expect(() => importBundle(s, packet, { mode: 'append', repatch: false })).toThrow(/Overlap/);
    const result = importBundle(s, packet, { mode: 'append' });
    expect(result.fixtures.map((f) => f.dmxUniverse)).toEqual([1, 1, 2, 2]);
    expect(new Set(result.fixtures.map((f) => f.id)).size).toBe(4);
    expect(result.set![1].fixtureId).toBe(result.fixtures[3].id);
    expect(result.set![1].id).not.toBe(result.set![0].id);
    expect(buildPatch(result.fixtures).valid).toBe(true);
    expect(result.cues).toEqual(original.cues);
    expect(s).toEqual(original);
    const empty = importBundle(createShow('blank'), packet, { mode: 'append' });
    expect(empty.fixtures[0].dmxUniverse).toBe(1);
  });
  it('relinks recorded focus, mask and scenery on independent replacement by unique name', () => {
    const s = production(),
      rig = production();
    rig.fixtures[0].id = 'left';
    rig.fixtures[1].id = 'right';
    rig.set![0].fixtureId = 'right';
    for (const c of rig.cues) {
      c.layers[0].mask = ['left'];
      c.focus = {};
    }
    const result = importBundle(s, bundle(rig, 'rig'));
    expect(result.cues[0].focus.left).toEqual({ pan: 20, tilt: -15 });
    expect(result.cues[0].layers[0].mask).toEqual(['left']);
    expect(importBundle(result, bundle(s, 'set')).set![0].fixtureId).toBe('right');
    expect(importBundle(result, bundle(s, 'cues')).cues[0].layers[0].mask).toEqual(['left']);
  });
  it('requires explicit reconciliation and never broadens an empty mask or moves dangling scenery to the origin', () => {
    const s = production(),
      empty = createShow('blank'),
      warnings: string[] = [];
    const p = bundle(s, 'cues');
    expect(() => importBundle(empty, p)).toThrow(/Missing/);
    const omitted = importBundle(empty, p, { reconcile: 'omit', warnings });
    expect(omitted.cues[0].layers[0].mask).toEqual([]);
    expect(omitted.cues[0].focus).toEqual({});
    expect(warnings[0]).toContain('Omitted');
    expect(importBundle(empty, bundle(s, 'set'), { reconcile: 'omit' }).set).toEqual([]);
    const amb = production();
    amb.fixtures.forEach((f, i) => {
      f.name = 'Front';
      f.id = 'other' + i;
    });
    expect(() => importBundle(amb, p)).toThrow(/Ambiguous/);
  });
  it('copies an inclusive range with relative time, original fades, final hold, layer IDs and collision checks', () => {
    const s = production();
    const p = parseBundle(exportBundle(s, 'cues', { first: 2, last: 2 }));
    expect(p).toMatchObject({ origin: 12, duration: 12, cues: [{ time: 0 }] });
    const result = importBundle(s, p, { mode: 'append', at: 36 });
    expect(result.cues.map((c) => c.time)).toEqual([0, 12, 24, 36]);
    const c = result.cues[3];
    expect(c.id).not.toBe(s.cues[1].id);
    expect(c.layers[0].id).not.toBe(s.cues[1].layers[0].id);
    expect(c.fade).toBe(s.cues[1].fade);
    expect(c.focus).toEqual(s.cues[1].focus);
    expect(importBundle(s, p, { mode: 'append' }).duration).toBe(s.duration + 12);
    expect(() => importBundle(s, p, { mode: 'append', at: 12 })).toThrow(/empty interval/);
    expect(() => exportBundle(s, 'cues', { first: 0, last: 2 })).toThrow();
    expect(() => importBundle(s, p, { mode: 'append', at: 86399 })).toThrow(/24 hours/);
  });
  it('allows overlapping effect previews, retaining seeds, offsets and unrelated domains', () => {
    const s = production(),
      packet = bundle(s, 'effects');
    const next = importBundle(s, packet, { mode: 'append', at: 1 });
    expect(next.effects![1]).toMatchObject({ start: 6, seed: s.effects![0].seed });
    expect(next.effects![1].id).not.toBe(s.effects![0].id);
    expect(next.duration).toBe(s.duration + 1);
    expect(next.cues).toEqual(s.cues);
    expect(next.set).toEqual(s.set);
    expect(next.fixtures).toEqual(s.fixtures);
  });
  it('merges load rows only and rejects ambiguous many-to-one matches', () => {
    const s = production(),
      p = bundle(s, 'power');
    const current = production();
    current.fixtures[0].circuit = 'Keep';
    current.fixtures[1].circuit = '';
    expect(importBundle(current, p, { mode: 'append' }).fixtures.map((f) => f.circuit)).toEqual([
      'Keep',
      'Grid A',
    ]);
    const result = importBundle(current, p);
    expect(result.fixtures).toEqual(s.fixtures);
    expect(result.effects).toEqual(current.effects);
    if (p.kind === 'power') p.rows[1] = { ...p.rows[0], id: 'unseen' };
    expect(() => importBundle(current, p)).toThrow(/More than one/);
  });
});
