import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { practiceReturn } from '../nativePractice';
import { traceEdits } from '../nativeLineage';
import {
  compareFiles,
  handoff,
  inspectProject,
  packageProject,
  reviewReturn,
  revised,
  unpackProject,
} from '../nativeProject';
import { createShow, fixture } from '../presets';
import { newQlc } from '../qlcExchange';
import { productionNightfall } from '../nightfallRig';
import { exportPortablePlot } from '../portablePlot';
import { checkReturn, previewFields } from '../nativeReturn';

const file = (name: string, body: string | Uint8Array) =>
  new File([typeof body === 'string' ? body : body.slice()], name);
const rig = createShow('theatre');

it('practises a real comparison without changing the source timeline or assuming a minimum cue count', async () => {
  for (const show of [rig, { ...rig, cues: rig.cues.slice(0, 1) }]) {
    const before = JSON.stringify(show);
    const [[original], sent, returned] = practiceReturn(show);
    const { report } = await reviewReturn(show, sent, [returned], await inspectProject(original));
    const edits = show === rig ? 1 : 0;
    expect(report.lineage!.counts).toEqual({ external: 1, retained: edits, reverted: edits, diverged: 0 });
    expect(JSON.stringify(show)).toBe(before);
  }
});
const sequence = (names: string[]) =>
  strToU8(
    '<GMA3 DataVersion="2.5.1.1"><Sequence Name="Three">' +
      names.map((name, i) => '<Cue No="' + (i + 1) + '" Name="' + name + '"/>').join('') +
      '</Sequence></GMA3>',
  );
const original = sequence(['A', 'B', 'C', 'D', 'E']);
const proposal = sequence(['A1', 'B1', 'C1', 'D', 'E']);
const edited = sequence(['A1', 'B', 'C2', 'D2', 'E']);
const project = () => inspectProject(file('Source.show', 'GMA3\0synthetic workspace'));
const baseline = file('Original.xml', original);
const sent = file('Revision.xml', proposal);
const returned = file('After.xml', edited);

describe('Three-way native revision history', () => {
  it('separates retained, reverted, changed again and independent edits without leaking field values', () => {
    const result = traceEdits('xml', original, proposal, edited);
    expect(result.counts).toEqual({ retained: 1, reverted: 1, diverged: 1, external: 1 });
    expect(result.edits.map((e) => e.id)).toEqual(['Cue 1', 'Cue 2', 'Cue 3', 'Cue 4']);
    expect(result.unchanged).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toContain('D2');
  });

  it('stores an export independently of its opaque project and checks its hash on reopen', async () => {
    const p = await project();
    const proof = await reviewReturn(rig, sent, [returned], p, baseline);
    const raw = await packageProject(p, sent, proof);
    const restored = await unpackProject(raw);
    expect(await restored.baseline?.text()).toBe(strFromU8(original));
    const replay = await reviewReturn(
      rig,
      restored.sent,
      [restored.returned!],
      restored.project,
      restored.baseline,
    );
    expect(replay.report).toEqual(proof.report);
    const entries = unzipSync(raw);
    entries['baseline.xml'] = sequence(['X', 'B', 'C', 'D', 'E']);
    await expect(unpackProject(zipSync(entries, { level: 0 }))).rejects.toThrow(/SHA-256/);
    delete entries['baseline.xml'];
    expect(() => unpackProject(zipSync(entries, { level: 0 }))).toThrow(/manifest/);
  });

  it('keeps legacy archives as two-way comparisons and supports companion-only handoffs', async () => {
    const p = await project();
    const next = await unpackProject(await packageProject(p, sent, undefined, baseline));
    expect(next.baseline?.name).toBe(baseline.name);
    const old = await unpackProject(await packageProject(p, sent));
    expect(old.baseline).toBeUndefined();
    const proof = await reviewReturn(rig, old.sent, [returned], old.project);
    expect(proof.report.lineage).toBeUndefined();
    expect(proof.report.differences).toBe(3);
    await expect(packageProject(p, sent, undefined, file('Other.csv', 'A,B'))).rejects.toThrow();
  });

  it('follows numbered cue additions and deletions through a partial rollback', () => {
    const before = sequence(['A', 'B', 'C', 'D']);
    const next = sequence(['A', 'B']);
    const result = traceEdits('xml', before, next, sequence(['A', 'B', 'C']));
    expect(result.edits).toContainEqual({ id: 'Cue 3', outcome: 'reverted' });
    expect(result.edits).toContainEqual({ id: 'Cue 4', outcome: 'retained' });
    expect(traceEdits('xml', next, before, next).counts.reverted).toBe(2);
  });

  it('tracks changed MVR locations using mount UUID and not slot order', () => {
    const source = productionNightfall(false, 'redrocks');
    const plot = () => exportPortablePlot(source.fixtures, source.venue, source.set);
    const before = plot();
    source.fixtures[0].x += 0.01;
    const after = plot();
    const result = traceEdits('mvr', before, after, before);
    expect(result.counts.reverted).toBeGreaterThan(0);
    expect(result.edits.some((e) => e.id.endsWith('world'))).toBe(true);
    expect(result.counts.diverged).toBe(0);
  }, 25000);

  it('checks QLC+ workspace addressing and a separate function change after saving a review', async () => {
    const s = createShow('blank');
    s.fixtures = [
      fixture('spot', 'floor', 0.2, 0.2, 0.2, {
        name: 'Key',
        profile: 'dimmer',
        dmxUniverse: 3,
        dmxChannel: 6,
      }),
    ];
    const source = strFromU8(newQlc(s)).replace(
      '</Engine>',
      '<Function ID="12" Type="Scene"><FixtureVal ID="0">0,201</FixtureVal></Function></Engine>',
    );
    s.fixtures[0].dmxChannel = 42;
    const p = await inspectProject(file('School.qxw', source));
    const input = await handoff(s, p);
    const copy = revised(p.file, input.actions[0].prepare().data);
    const patch = await compareFiles(s, p.file, copy, p);
    expect(patch[previewFields]?.get(0)).toEqual([
      { label: 'Fixture 0 patch · Address', before: '3/6', after: '3/42' },
    ]);
    const local = file('Saved.qxw', (await copy.text()).replace('0,201', '0,179'));
    const proof = await reviewReturn(s, copy, [local], p);
    expect(proof.report.lineage?.counts).toMatchObject({ retained: 1, external: 1 });
    expect(JSON.stringify(proof.report)).not.toContain('179]');
    const restored = await unpackProject(await packageProject(p, copy, proof));
    expect(await restored.returned!.text()).toBe(await local.text());
  });

  it('writes an xLights cue track into a sequence with no timing tracks, detecting changes in model effects', async () => {
    const template =
      '<xsequence FixedPointTiming="1"><head><sequenceTiming>25 ms</sequenceTiming>' +
      '<sequenceDuration>600</sequenceDuration></head><DisplayElements/><ElementEffects>' +
      '<Element type="model" name="Wall"><EffectLayer><Effect palette="2" name="private"/></EffectLayer></Element>' +
      '</ElementEffects></xsequence>';
    const p = await inspectProject(file('Venue.xsq', template));
    const input = await handoff(rig, p);
    expect(input.actions).toHaveLength(1);
    const copy = revised(p.file, input.actions[0].prepare().data);
    const changed = file('Return.xsq', (await copy.text()).replace('palette="2"', 'palette="4"'));
    const proof = await reviewReturn(rig, copy, [changed], p);
    expect(proof.report.issues).toHaveLength(1);
    expect(proof.report.lineage!.counts.retained).toBeGreaterThan(0);
    expect(proof.report.lineage!.counts).toMatchObject({ external: 1, diverged: 0 });
    expect(JSON.stringify(proof.report)).not.toContain('private');
    const back = await unpackProject(await packageProject(p, copy, proof));
    expect(await back.project.file.text()).toBe(template);
    expect((await compareFiles(rig, back.sent, back.returned!)).differences).toBe(1);
    expect(() => checkReturn(rig, 'xsq', strToU8(template), strToU8('<!DOCTYPE test>' + template))).toThrow();
  });
});
