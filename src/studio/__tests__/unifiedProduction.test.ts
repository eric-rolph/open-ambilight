import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { attributeSource } from '../attributeSource';
import { expandDeclarations, serializeNative } from '../fixtureStorage';
import { along, axes } from '../heads';
import { History } from '../history';
import { validateShow, type Show } from '../model';
import { applyCadRevision, defaultCad } from '../mvrCad';
import { sampleCadCue } from '../mvrCadPreview';
import { inspectMvr } from '../mvrScene';
import { productionNightfall, configureNightfall, modePreset, bankFixtures, banks } from '../nightfallRig';
import { outputFrame, playbackCore, type ClockSetup } from '../playbackClock';
import { PlayerRenderer } from '../playerRenderer';
import { exportPortablePlot } from '../portablePlot';
import { createShow, fixture, makeLayer } from '../presets';
import { fieldKept, fieldSource } from '../programFields';
import { assertProgramKept } from '../programming';
import { buildPlan } from '../showPlan';
import { applyTour } from '../tourShow';
import { editTrackingBatch, protectInstruction } from '../tracking';

const here = { cue: 0, layer: 0, fixture: 0 };
const lane = 'cell:2:color';

function production() {
  const show = createShow('blank');
  show.master = 1;
  show.duration = 16;
  show.fixtures = [
    fixture('moving_head', 'truss', 0.5, 0.15, 0.4, { id: 'key', name: 'Key' }),
    fixture('strip', 'rim', 0.5, 0.45, 0.42, { id: 'bar', name: 'Rail', ledCount: 3, dmxChannel: 9 }),
  ];
  show.cues = ['Intro', 'Build', 'Drop', 'Outro'].map((name, i) => ({
    name,
    id: 'look-' + i,
    time: 4 * i,
    fade: 0,
    notes: '',
    focus: { key: { pan: 0, tilt: 0 } },
    layers: [makeLayer({ effect: 'solid', signal: 'off', movement: 'hold', target: 'all', level: 1 })],
  }));
  return show;
}

function operatorEdit(h: History) {
  const s = h.show;
  s.fixtures[0].x = 0.46;
  s.cues[0].focus.key = { pan: 12, tilt: 6 };
  s.cues[1].fade = 1.25;
  const edit = { id: 'bar', owner: 'operator' as const, index: 0, operation: 'track' as const };
  s.cues = editTrackingBatch(s.cues, [
    { ...edit, attr: 'cell:2:level', value: 1 },
    { ...edit, attr: lane, value: '#00ff00' },
    { ...edit, attr: lane, index: 1, operation: 'only', value: '#0000ff' },
  ]);
  h.commit('operator');
}

function assertProtection(show: Show, id: string) {
  const unit = show.fixtures.find((f) => f.id === id)!;
  expect(show.cues[0].focus.key).toEqual({ pan: 12, tilt: 6 });
  expect(fieldSource(show.cues[0], 'focus')).toBe('operator');
  expect(fieldKept(show.cues[0], 'focus')).toBe(true);
  expect(fieldKept(show.cues[1], 'focus')).toBe(false);
  expect(show.cues[1].fade).toBe(1.25);
  expect(fieldSource(show.cues[1], 'fade')).toBe('operator');
  expect(fieldKept(show.cues[1], 'fade')).toBe(true);
  for (const [i, origin, value, kind] of [
    [0, 0, '#00ff00', 'move'],
    [1, 1, '#0000ff', 'move'],
    [2, 2, '#00ff00', 'restore'],
    [3, 2, '#00ff00', 'restore'],
  ] as const) {
    expect(attributeSource(show, i, unit, lane)).toMatchObject({
      protected: true,
      effective: { owner: 'operator', index: origin, value, kind },
    });
  }
}

function assessOutput(show: Show, id: string, channel: number) {
  const plan: ClockSetup = { show, mode: 'timeline', audio: 'clock', sensitivity: 1, rate: 40 };
  const core = playbackCore(plan);
  const player = new PlayerRenderer(plan, new Uint8Array());
  core.command('go', 0);
  // 10 bytes of OAD header and universe, then the first emitter before our protected cell.
  const start = 10 + channel - 1 + 3;
  for (const [ms, rgb] of [
    [0, [0, 255, 0]],
    [4625, [0, 128, 128]],
    [6000, [0, 0, 255]],
    [10000, [0, 255, 0]],
    [14000, [0, 255, 0]],
  ] as const) {
    const wire = outputFrame(core, ms);
    const portable = player.sample(ms, ms === 0 ? { action: 'go' } : undefined);
    expect(portable.error).toBeUndefined();
    expect([...core.preview.rgb.get(id)!.subarray(3, 6)]).toEqual(rgb);
    expect([...wire.subarray(start, start + 3)]).toEqual(rgb);
    expect(wire).toEqual(portable.packet);
    if (channel !== 9) expect([...wire.subarray(18, 27)]).toEqual(Array(9).fill(0));
  }
}

function archive(show: Show, external = false) {
  const data = exportPortablePlot(show.fixtures, show.venue, show.set);
  if (!external) return data;
  // Force the external drawing path with no private Studio round-trip metadata.
  const files = unzipSync(data);
  const scene = 'GeneralSceneDescription.xml';
  files[scene] = strToU8(strFromU8(files[scene]).replace(/<UserData>.*?<\/UserData>/s, ''));
  return zipSync(files);
}

describe('protected programming through an AI rescore and CAD return', () => {
  it('keeps a held focus, fade and cue-only emitter through a revised hang and manual replacement', async () => {
    const base = production();
    const h = new History(structuredClone(base));
    const stale = buildPlan(h.show, here, 'rescore prism').show;
    operatorEdit(h);
    expect(() => assertProgramKept(h.show.cues, stale.cues, h.show.duration, stale.duration)).toThrow(
      /cue|protected/i,
    );
    expect(() => buildPlan(h.show, here, 'cue 4 fixture 2 cell 2 color #ff0000 track')).toThrow(/protected/i);
    const local = serializeNative(h.show);
    const score = buildPlan(h.show, here, 'rescore prism').show;
    expect(score.cues[2].layers).not.toEqual(h.show.cues[2].layers);
    assertProtection(score, 'bar');
    assessOutput(score, 'bar', 9);

    const incoming = structuredClone(base);
    incoming.fixtures[0].x = 0.56;
    incoming.fixtures.reverse();
    const options = { ...defaultCad, reaim: true, base: await inspectMvr(archive(base), score.venue, score) };
    const drawing = await inspectMvr(archive(incoming, true), score.venue, score);
    const pending = applyCadRevision(score, drawing, options);
    expect(pending).toMatchObject({ matched: 2, unresolved: 1, changed: 0 });
    expect(pending.differences).toContainEqual(expect.objectContaining({ field: 'xyz', branch: 'conflict' }));
    const revision = applyCadRevision(score, drawing, {
      ...options,
      decisions: new Map([['0/xyz', 'returned']]),
    });
    expect(revision).toMatchObject({
      changed: 1,
      unresolved: 0,
      impact: { cues: 4, skipped: 1, adjusted: 3 },
    });
    const { show: moved } = revision;
    assertProtection(moved, 'bar');
    const repeated = applyCadRevision(moved, drawing, options);
    expect(repeated).toMatchObject({ changed: 0, unresolved: 0 });
    expect(repeated.show).toBe(moved);
    const head = moved.fixtures[0];
    expect(head.x).toBeCloseTo(0.56);
    const ray = axes(head, moved.cues[1].focus.key).ray;
    const hit = along(head, moved.venue, ray, ((1 - head.y) * moved.venue.height) / ray.y);
    expect(hit.x).toBeCloseTo(0.46);
    expect(hit.depth).toBeCloseTo(0.4);
    const row = revision.impact.rows.find((r) => r.index === 1)!;
    const before = sampleCadCue(score, row, 0.5);
    const after = sampleCadCue(moved, row, 0.5);
    expect(after.age).toBe(before.age);
    expect(after.frame.rgb.get('bar')).toEqual(before.frame.rgb.get('bar'));
    expect(moved.cues[1].focus.key).not.toEqual(score.cues[1].focus.key);

    const replacement = structuredClone(moved);
    Object.assign(replacement.fixtures[1], { id: 'newRail', name: 'Guest rail', dmxChannel: 41 });
    const map = { mode: 'identity' as const, roles: {}, pins: { bar: ['newRail'] } };
    const incompatible = structuredClone(replacement);
    incompatible.fixtures[1].ledCount = 1;
    expect(() => applyTour(moved, incompatible, map, 'copy', 'fixtures')).toThrow(/Guest rail.*cell/i);
    const touring = applyTour(moved, replacement, map, 'copy', 'fixtures').show;
    const approved = buildPlan(touring, here, 'rescore nocturne').show;
    expect(approved.cues[3].layers).not.toEqual(touring.cues[3].layers);
    assertProtection(approved, 'newRail');
    expect(approved.cues.some((c) => c.tracking?.bar)).toBe(false);
    expect(serializeNative(h.show)).toBe(local);

    h.show = approved;
    h.commit();
    const saved = serializeNative(h.show);
    const reopened = validateShow(expandDeclarations(JSON.parse(saved)));
    assertProtection(reopened, 'newRail');
    assessOutput(reopened, 'newRail', 41);
    h.move(false);
    expect(serializeNative(h.show)).toBe(local);
    assertProtection(h.show, 'bar');
    h.move(true);
    expect(serializeNative(h.show)).toBe(saved);
    assessOutput(h.show, 'newRail', 41);
  });
  it('keeps a protected Rivale wheel detent and GLP emitter when the touring rig changes footprints', () => {
    const original = productionNightfall(false, 'redrocks');
    const rail = bankFixtures(original, banks[4])[0];
    const head = bankFixtures(original, banks[0])[0];
    expect(rail.personality?.catalog).toBe('x4-bar-20-89');
    const h = new History(original);
    original.cues = protectInstruction(original.cues, 0, head.id, 'fixedGobo', true);
    const keep = { id: rail.id, index: 0, owner: 'operator' as const, operation: 'track' as const };
    original.cues = editTrackingBatch(original.cues, [
      { ...keep, attr: 'cell:20:color', value: '#ff0000' },
      { ...keep, attr: 'cell:20:level', value: 1 },
    ]);
    h.commit('operator');
    const before = serializeNative(original);
    const compact = configureNightfall(original, modePreset(true));
    const draft = buildPlan(compact, here, 'rescore prism').show;
    expect(draft.cues[2].layers).not.toEqual(compact.cues[2].layers);
    expect(draft.effects).toEqual(original.effects);
    expect(draft.cues.map((c) => c.time)).toEqual(original.cues.map((c) => c.time));
    expect(serializeNative(h.show)).toBe(before);
    h.show = draft;
    h.commit();

    function check(show: Show, reduced: boolean) {
      const core = playbackCore({ show, mode: 'timeline', audio: 'clock', sensitivity: 1, rate: 40 });
      expect(core.patch.rows).toHaveLength(400);
      expect(core.patch.universes).toHaveLength(reduced ? 93 : 101);
      const key = show.fixtures.find((f) => f.id === head.id)!;
      const bar = show.fixtures.find((f) => f.id === rail.id)!;
      expect(attributeSource(show, 1, key, 'fixedGobo')).toMatchObject({
        protected: true,
        effective: { owner: 'operator', value: reduced ? 'rivale-42:2' : 'rivale-65:2', index: 0 },
      });
      expect(attributeSource(show, 1, bar, 'cell:20:color')).toMatchObject({
        protected: true,
        effective: { owner: 'operator', value: '#ff0000', index: 0 },
      });
      const offset = (f: typeof bar) =>
        10 + 514 * core.patch.universes.indexOf(f.dmxUniverse) + f.dmxChannel - 1;
      const fixed = key.personality!.channels.findIndex((ch) => ch.name === 'Fixed gobo');
      expect(fixed).toBeGreaterThan(0);
      const lastCell = offset(bar) + (reduced ? 88 : 89) - 4;
      core.command('go', 0);
      const midpointSeconds = (show.cues[1].time + show.cues[2].time) / 2;
      const bytes = outputFrame(core, midpointSeconds * 1000);
      expect(core.status().cue).toBe(2);
      // Rivale fixed-wheel detent 2 is byte 24 in both supported footprints.
      expect(bytes[offset(key) + fixed]).toBe(24);
      expect([...bytes.subarray(lastCell, lastCell + 4)]).toEqual([255, 0, 0, 0]);
      return lastCell;
    }

    const relocated = check(h.show, true);
    h.move(false);
    expect(check(h.show, false)).not.toBe(relocated);
    h.move(true);
    expect(check(h.show, true)).toBe(relocated);
  }, 20000);
});
