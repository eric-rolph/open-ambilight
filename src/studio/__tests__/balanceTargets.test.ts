import { describe, expect, it } from 'vitest';
import { neutralArc } from '../arcLook';
import { arcFallback } from '../arcMusic';
import { arcOf } from '../arcPlan';
import { balanceRequest, confirmBalance, readBalance, songMoments, targetFor } from '../balanceTargets';
import type { LookSolution } from '../lookSolver';
import { recordingMap } from '../nightfallRecording';
import { nightfallShowcase } from '../nightfallShowcase';
import { createShow } from '../presets';
import { setKept } from '../programFields';
import { buildPlan } from '../showPlan';

const rig = { enabled: 400, pixels: 128, color: 300 };
function rehearsal(names = ['Drop', 'Bridge', 'Finale']) {
  const s = createShow('strip120');
  s.cues = names.map((name, i) => ({
    ...structuredClone(s.cues[0]), id: 'test-' + i, name, notes: 'private notes',
    time: i * 5, arc: neutralArc(),
  }));
  const meters = names.map((_, i) => ({
    energy: 90 - i, bass: i + 10, attacks: 8, tone: 45, air: 30, rise: 15, reason: 'private reason',
  }));
  const targets = s.cues.map((_, i) => targetFor(s, i + 1));
  return { s, meters, targets };
}

describe('musical balance targets', () => {
  it('uses the current Nightfall showcase drops and intervening breakdown with the recorded analysis', () => {
    const s = nightfallShowcase();
    const meters = arcFallback(s, recordingMap().moments);
    expect(songMoments(s, meters)).toEqual([
      targetFor(s, 7, -5), targetFor(s, 17, -1), targetFor(s, 23, 0),
    ]);
  });

  it('uses section entrances, the quietest intervening break and a finale fallback with headroom', () => {
    const { s, meters } = rehearsal(['Bridge', 'Drop', 'Drop', 'Break', 'Verse', 'Bridge', 'Bridge', 'Finale']);
    meters[0].energy = 0;
    meters[6].energy = 1;
    s.cues[7].arc = { ...neutralArc(), level: 96, palette: 'moon' };
    expect(songMoments(s, meters)).toEqual([
      targetFor(s, 2, -5), targetFor(s, 6, -1), { n: 8, delta: 2, palette: 'moon' },
    ]);
    s.cues[7].arc.level = 97;
    expect(songMoments(s, meters).at(-1)?.delta).toBe(0);
  });

  it('does not invent an arc for a single hit or assume a breakdown', () => {
    const { s, meters } = rehearsal(['Finale', 'Drop', 'Drop']);
    expect(songMoments(s, meters)).toEqual([]);
    s.cues[2].name = 'Finale';
    expect(songMoments(s, meters).map(t => t.n)).toEqual([2, 3]);
  });
});

describe('AI balance contract', () => {
  const goal = { n: 1, delta: -4, palette: 'glacier', intent: 'impact', signal: 'bass' };
  const reply = [goal, { ...goal, n: 2 }, { ...goal, n: 3 }];

  it('sends measured views, musical context and protected neighbors without serializing operator notes', () => {
    const { s, meters, targets } = rehearsal();
    setKept(s.cues[0], 'arc.level', true);
    s.cues[1].program = { origin: 'operator', released: ['arc.level'] };
    s.cues[2].arc = { ...neutralArc(), locked: true };
    const samples = [[12, 14, 15], [13, 14, 16]];
    const request = balanceRequest(s, meters, targets, rig, ['front', 'side'], new Map([[2, samples]]), '  Restrain  ', 'noir');
    expect(request).toMatchObject({
      task: 'balance', style: 'noir', brief: 'Restrain', rig, targets: [2], views: ['front', 'side'],
      readings: [{ n: 2, keep: true, delta: -3, palette: 'source', samples }],
      cues: [{ n: 1, locked: true }, { n: 2, bass: 11, section: 'breakdown' }, { n: 3, locked: true }],
    });
    expect(JSON.stringify(request)).not.toContain('private');
    const read = readBalance(s, meters, targets, rig, { goals: [{ ...goal, n: 2, palette: 'source' }] });
    expect(read[0]).toBe(targets[0]);
    expect(read[1]).toEqual({ n: 2, delta: -4, palette: 'source', note: 'Mark the accent · Bass 11' });
    expect(read[2]).toBe(targets[2]);
    expect(() => readBalance(s, meters, targets, rig, { goals: [reply[1]] })).toThrow();
  });

  it('requires an editable selection and a nonempty brief', () => {
    const { s, meters, targets } = rehearsal();
    const ask = (text: string) => balanceRequest(s, meters, targets, rig, ['wide'], new Map(), text, 'tide');
    expect(() => ask('   ')).toThrow(/describe/i);
    s.cues.forEach(c => { c.program = { origin: 'operator' }; });
    expect(() => ask('Build')).toThrow(/editable/i);
  });

  it('accepts both bounds and zero, but forbids recoloring a monochrome rig', () => {
    const { s, meters, targets } = rehearsal();
    const input = { goals: reply.map((r, i) => ({ ...r, delta: (i - 1) * 30 })) };
    expect(readBalance(s, meters, targets, rig, input).map(t => t.delta)).toEqual([-30, 0, 30]);
    expect(() => readBalance(s, meters, targets, { ...rig, color: 0 }, input)).toThrow();
    expect(targets.map(t => t.palette)).toEqual(['source', 'source', 'source']);
  });

  it('rejects the whole reply on missing, duplicated, reordered or malformed goals without partial edits', () => {
    const { s, meters, targets } = rehearsal();
    const saved = structuredClone(targets);
    const invalid = [
      null, 'text', {}, { goals: reply, command: "unrelated" }, { goals: null }, { goals: [goal] }, { goals: [...reply].reverse() },
      ...[null, goal, { ...goal, n: 4 }, { ...reply[2], command: 'blackout' },
        ...[1.5, 31, -31, Infinity, NaN, '1', null].map(delta => ({ ...reply[2], delta })),
        ...['signal', 'intent', 'palette'].flatMap(key =>
          ['unknown', 'constructor', 'toString', null].map(value => ({ ...reply[2], [key]: value }))),
      ].map(row => ({ goals: [goal, reply[1], row] })),
    ];
    for (const input of invalid) expect(() => readBalance(s, meters, targets, rig, input)).toThrow();
    expect(targets).toEqual(saved);
  });
});

describe('balance command replay', () => {
  const edit: LookSolution = {
    cue: 1, status: 'met', reason: 'Measured', line: 'cue 1 arc glacier level 55',
    level: 55, previousLevel: 100, palette: 'glacier', previousPalette: 'source',
    samples: [], views: [], delta: -5, target: -5, tolerance: .5, trials: 3,
  };
  function replay() {
    const { s } = rehearsal();
    const next = buildPlan(s, { cue: 0, layer: 0, fixture: 0 }, edit.line!).show;
    return { s, next };
  }

  it('checks the actual planner output and skips goals without commands', () => {
    const { s, next } = replay();
    const skipped = { ...edit, cue: 2, line: undefined, status: 'unreachable' as const };
    expect(() => confirmBalance(s, next, [edit, skipped])).not.toThrow();
    expect(arcOf(s.cues[0])).toEqual(neutralArc());
    expect(() => confirmBalance(s, next, [skipped])).toThrow();
    expect(() => confirmBalance(s, s, [edit])).toThrow();
    next.cues[1].arc = { ...neutralArc(), level: 40 };
    expect(() => confirmBalance(s, next, [edit, skipped])).toThrow();
  });

  it('rejects cue identity or timing drift and duplicate or invalid measured positions', () => {
    const { s, next } = replay();
    for (const cue of [1, 0, 1.5, s.cues.length + 1]) {
      expect(() => confirmBalance(s, next, [edit, { ...edit, cue }])).toThrow(/cue numbers/i);
    }
    for (const change of [{ id: 'replacement' }, { time: next.cues[1].time + .1 }]) {
      const drift = structuredClone(next);
      Object.assign(drift.cues[1], change);
      expect(() => confirmBalance(s, drift, [edit])).toThrow(/cue 2/i);
    }
  });

  it('rejects changed scope, drift in the measured look and changes to other arc attributes', () => {
    const { s, next } = replay();
    for (const changes of [{ level: 54 }, { palette: 'moon' }, { width: 95 }, { motion: 25 },
      { shape: 'swell' }, { locked: true }] as const) {
      const tampered = structuredClone(next);
      tampered.cues[0].arc = { ...arcOf(next.cues[0]), ...changes };
      expect(() => confirmBalance(s, tampered, [edit])).toThrow(/cue 1/i);
    }
    next.cues.pop();
    expect(() => confirmBalance(s, next, [edit])).toThrow(/cue list/i);
  });

  it('rechecks operator protections even when level and palette match the proposed change', () => {
    for (const key of ['arc.level', 'arc.palette']) {
      const { s, next } = replay();
      setKept(s.cues[0], key, true);
      expect(() => confirmBalance(s, next, [edit])).toThrow();
    }
  });
});
