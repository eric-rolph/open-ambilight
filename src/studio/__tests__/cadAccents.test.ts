import { describe, expect, it } from 'vitest';
import { adaptationPlan } from '../cadAdapt';
import { checkAccentPatch } from '../cadAccents';
import { cadChannelSource } from '../cadChannelSource';
import { caution } from '../cadModeDescription';
import { reviewCadModes } from '../cadModeFit';
import { cadModeImpact } from '../cadModeImpact';
import { cadProgramPreflight, cadReplacements } from '../cadReplacements';
import { bindSequence, makeExecutor } from '../executorDesign';
import { validateShow } from '../model';
import { reviewMode } from '../modeReview';
import { sampleCadCue } from '../mvrCadPreview';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { applyRigCommand } from '../rigCommands';
import { buildPlan } from '../showPlan';

const strike = 'color-strike-m-30';
const normal = 'jdc1-normal-23';
const easy = 'jdc1-easy-11';
const cobra = 'ayrton-cobra-39';
const mega = 'robe-megapointe-39';
const pulse = { mode: 'pulse', rate: 12, duty: 0.4, tube: 0.6 } as const;
const held = { origin: 'assistant', fields: { strobe: 'operator' } } as const;
const swap = (key: string) => new Map([['left', key]]);
function show(key = strike) {
  const s = createShow('blank');
  const p = factory.find((p) => p.catalog === key)!;
  s.fixtures = ['left', 'right'].map((id, i) =>
    applyPersonality(fixture('moving_head', 'truss', 0.2 + 0.6 * i, 0.3, 0.2, {
      name: id, id, dmxChannel: 1 + 128 * i,
    }), p, true),
  );
  s.cues[0].layers = [makeLayer({ name: 'Downbeat', mask: ['left'], strobe: pulse, program: held })];
  return validateShow(s);
}

describe('CAD shutter, hybrid tube and continuous motor control', () => {
  it('rejects both a false fit and a forced replacement without editing the project', () => {
    const s = show();
    const original = structuredClone(s);
    const rows = reviewCadModes(s, 'left', new Map())!.rows;
    expect(rows.find((r) => r.key === easy)).toMatchObject({ fit: false, reason: expect.stringMatching(/Downbeat.*strobe/i) });
    expect(rows.find((r) => r.key === normal)?.fit).toBe(true);
    const report = reviewMode(s, [0], easy);
    expect(report.status).toBe('blocked');
    expect(report.groups[0].lost).toEqual(expect.arrayContaining(['strobe', 'strobeDuration', 'beamDimmer']));
    expect(cadProgramPreflight(s, 'left', easy, new Map())).toMatch(/Cue 1.*strobe/i);
    expect(() => cadReplacements(s, swap(easy))).toThrow(/strobe/i);
    for (const verb of ['swap', 'substitute']) {
      const cmd = 'fixtures 1 ' + verb + ' ' + easy;
      expect(() => applyRigCommand(s, cmd)).toThrow(/strobe/i);
      expect(() => buildPlan(s, {cue:0, layer:0, fixture:0}, cmd)).toThrow(/strobe/i);
    }
    expect(() => adaptationPlan(s, 'left', easy, new Map())).toThrow(/Protected Layer.*strobe/i);
    expect(s).toEqual(original);
  });

  it('checks direct Patch edits, rejecting an unmapped reset and unverified, duplicate or narrowed rates', () => {
    const s = show();
    const f = structuredClone(s.fixtures[0]);
    const check = () => checkAccentPatch(s, new Map([[f.id, f]]));
    const p = f.personality!;
    delete p.catalog;
    f.name = 'Relabeled';
    expect(check).not.toThrow();
    const shutter = p.channels.find(ch => ch.role === 'strobe')!;
    shutter.range = [10, 100, 1, 10];
    expect(check).toThrow(/1–10 Hz/);
    delete shutter.range;
    expect(check).toThrow(/verified strobe/);
    p.channels.push({...shutter});
    expect(check).toThrow(/multiple slots/);
    delete f.personality;
    expect(check).toThrow(/strobe/i);
  });

  it('traces the programmed bytes on both charts and identifies the protected operator', () => {
    const s = show();
    const rows = cadModeImpact(s, 'left', normal, new Map())!.rows.filter((r) => r.attribute === 'strobe');
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toMatchObject({ kind: 'Layer', first: 1, owner: 'operator', protected: true });
      expect(row.status).not.toBe('blocked');
    }
    const detail = rows.map((r) => r.detail).join('\n');
    expect(detail).toMatch(/Pulse.*12 Hz.*U1\.006.*118.*U1\.005.*123/);
    expect(detail).toMatch(/40%.*U1\.016.*102.*U1\.004.*102/);
    expect(detail).toMatch(/60%.*U1\.013.*153.*U1\.007.*153/);
    expect(detail).toMatch(/rate only/i);
    expect(cadReplacements(s, swap(normal)).cues[0].layers[0].strobe).toEqual(pulse);
  });

  it('follows a disabled playback and its linked follower on a muted unit, respecting masks and groups', () => {
    const s = show();
    s.fixtures[0].enabled = false;
    s.cues[0].layers = [
      makeLayer({ target: 'all', mask: ['right'], strobe: pulse }),
      makeLayer({ target: 'ambient', strobe: pulse }),
    ];
    expect(cadProgramPreflight(s, 'left', easy, new Map())).toBe('');
    expect(caution(reviewCadModes(s, 'left', new Map())!.rows.find((r) => r.key === easy)!)).toContain('Hybrid tube');
    const q = structuredClone(s.cues[0]);
    q.layers = [makeLayer({ name: 'Encore', enabled: false, level: 0, target: 'truss', strobe: pulse, program: held })];
    const x = makeExecutor(11, [q]);
    s.executors = [x, bindSequence(makeExecutor(15, [q]), [x], 11)];
    const rows = cadModeImpact(validateShow(s), 'left', easy, new Map())!.rows.filter((r) => r.attribute === 'strobe');
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toMatchObject({
      playback: 11, followers: [15], status: 'blocked', protected: true, label: expect.stringMatching(/Encore.*Disabled.*Dark/),
    });
    expect(() => cadReplacements(s, swap(easy))).toThrow(/Playback 11 step 1.*Encore/);
  });

  it('checks fixture defaults and independent tube output even with an open shutter', () => {
    const s = show();
    s.cues[0].layers = [makeLayer()];
    s.fixtures[0].strobe = { mode: 'open', rate: 0, tube: 0.6 };
    expect(() => cadReplacements(s, swap(easy))).toThrow(/tube/i);
    const blocked = cadModeImpact(s, 'left', easy, new Map())!.rows.filter((r) => r.status === 'blocked');
    expect(blocked).toMatchObject([{ kind: 'Fixture', attribute: 'strobe', detail: expect.stringMatching(/tube/i) }]);
    s.fixtures[0].strobe.tube = 0;
    expect(cadProgramPreflight(s, 'left', easy, new Map())).toBe('');
  });

  it('resolves the topmost non-dark layer, explicit stops, inherited defaults and control ownership per slot', () => {
    const s = show();
    const cue = s.cues[0];
    const source = (offset: number) => cadChannelSource(s, { index: 0 }, 0, offset)[0];
    const fixture = s.fixtures[0];
    fixture.strobe = { ...pulse, rate: 8 };
    const top = makeLayer({ name: 'Hold', strobe: { mode: 'open', rate: 0 }, program: held });
    cue.layers.unshift(makeLayer({ name: 'Other', mask: ['right'], strobe: pulse }), top);
    expect(source(5).lines).toEqual([expect.stringMatching(/Hold.*Open.*Operator.*Protected/), expect.stringMatching(/Downbeat.*Overridden/)]);
    expect(source(12).lines[0]).toContain('0%');
    expect(source(15).lines[0]).toContain('Inactive');
    expect(sampleCadCue(s, { index: 0 }, 0.5).outputAim.get('left')?.strobe?.mode).toBe('open');
    top.level = 0;
    expect(source(5).lines[0]).toContain('Dark');
    expect(source(12).lines[1]).toContain('60%');
    expect(source(15).lines[1]).toContain('40%');
    cue.layers[2].enabled = false;
    expect(source(5).lines.at(-1)).toMatch(/Fixture default.*8 Hz/);
    expect(sampleCadCue(s, { index: 0 }, 0.5).outputAim.get('left')?.strobe?.rate).toBe(8);
  });

  it('does not assign a stored layer to tracking-only playback or a playback with motion off', () => {
    const s = show();
    const x = makeExecutor(5, [s.cues[0]]);
    s.executors = [x];
    s.cues[0].layers = [makeLayer()];
    const src = () => cadChannelSource(s, { index: 0, slot: 5 }, 0, 5)[0].lines;
    expect(src()[0]).toContain('Motion off');
    expect(src().at(-1)).toContain('Default · Open');
    x.motion = true;
    expect(src()[0]).toContain('12 Hz');
    x.motion = false;
    x.trackingPriority = 0;
    expect(src()[0]).toContain('No claim');
    expect(src().join(' ')).not.toContain('Downbeat');
    expect(cadProgramPreflight(s, 'left', easy, new Map())).toBe('');
    expect(cadModeImpact(s, 'left', easy, new Map())!.rows.some((r) => r.attribute === 'strobe')).toBe(false);
  });

  it('blocks silent clamping on a narrower shutter and accepts the inclusive upper endpoint', () => {
    const s = show(cobra);
    const layer = s.cues[0].layers[0];
    layer.strobe = { mode: 'strobe', rate: 24 };
    expect(() => adaptationPlan(s, 'left', mega, new Map())).toThrow(/24 Hz.*1–20 Hz/);
    layer.strobe.rate = 20;
    expect(cadModeImpact(s, 'left', mega, new Map())!.rows.find((r) => r.detail.includes('20 Hz'))).toMatchObject({
      status: 'review', detail: expect.stringMatching(/U1\.029.*95/),
    });
  });

  it('traces each signed spin independently, including explicit stops, without accepting a missing motor', () => {
    const s = show(cobra);
    s.cues[0].layers = [makeLayer({
      panSpin: 0.5, tiltSpin: -0.5, program: { origin: 'assistant', fields: { tiltSpin: 'operator' } },
    })];
    const rows = cadModeImpact(s, 'left', mega, new Map())!.rows;
    expect(cadChannelSource(s, { index: 0 }, 0, 6)[0].lines[0]).toMatch(/-50%.*Operator.*Protected/);
    expect(rows.find((r) => r.attribute === 'panSpin')).toMatchObject({
      status: 'blocked', protected: false, detail: expect.stringMatching(/Pan spin.*50%.*U1\.006.*159/),
    });
    expect(rows.find((r) => r.attribute === 'tiltSpin')).toMatchObject({
      status: 'blocked', protected: true, detail: expect.stringMatching(/Tilt spin.*-50%.*U1\.007.*225/),
    });
    expect(() => adaptationPlan(s, 'left', mega, new Map())).toThrow(/spin/i);
    s.cues[0].layers[0].panSpin = 0;
    s.cues[0].layers[0].tiltSpin = -0.004;
    const stopped = cadModeImpact(s, 'left', mega, new Map())!.rows.filter((r) => r.attribute.endsWith('Spin'));
    expect(stopped).toHaveLength(2);
    for (const row of stopped) expect(row.status).not.toBe('blocked');
  });

  it('does not silently arm dormant spin or shutter instructions on a more capable replacement', () => {
    const s = show(mega);
    s.cues[0].layers = [makeLayer({ panSpin: -0.5 })];
    const spin = cadModeImpact(s, 'left', cobra, new Map())!.rows.find((r) => r.attribute === 'panSpin');
    expect(spin).toMatchObject({ status: 'blocked', detail: expect.stringMatching(/hardware/i) });
    const dormant = show(easy);
    expect(() => cadReplacements(dormant, swap(normal))).toThrow(/hardware/i);
  });
});
