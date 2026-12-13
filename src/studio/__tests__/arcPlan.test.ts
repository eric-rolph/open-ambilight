import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportBundle, parseBundle } from '../bundleData';
import { arcFallback } from '../arcMusic';
import { arcStyles, type ArcStyle } from '../arcDesign';
import { neutralArc, validateArc } from '../arcLook';
import {
  aiArc,
  alterArc,
  arcOf,
  arcRows,
  arcTargets,
  changeArc,
  composeArc,
  gradient,
  loadArc,
  readProposals,
  sectionOf,
  setLocks,
  sheetArc,
  writeArc,
} from '../arcPlan';
import { directArc } from '../arcWords';
import { builtIn, initialDirection, orchestrate, demoMap } from '../score';
import { localRequest } from '../directorRequest';
import { syncStudy } from '../syncDesk';
import { createStackDemo } from '../stackRecipes';

vi.mock('../directorRequest', () => ({ localRequest: vi.fn() }));
const request = vi.mocked(localRequest);
beforeEach(() => {
  request.mockReset();
});
const show = () => syncStudy(createStackDemo('strip120'));
const initial = show(),
  ids = initial.cues.map((_, i) => i);
function proposal(targets: number[]) {
  return {
    title: 'Second wind',
    story: 'Make the last response warmer.',
    looks: targets.map((n) => ({ ...neutralArc(), n, level: 81, reason: 'A warmer answer.' })),
  };
}
describe('Song arc editing', () => {
  it('keeps live measurements only on their original interval and uses the right per-cue CSV source', () => {
    const s = show();
    const c = s.cues[0];
    const reading = {
      start: c.time,
      end: s.cues[1].time,
      energy: 97,
      air: 32,
      bass: 84,
      rise: 22,
      tone: 30,
      attacks: 76,
      peak: 0.17,
    };
    c.live = reading;
    const bundle = parseBundle(exportBundle(s, 'show'));
    if (bundle.kind !== 'show') throw Error('Missing full score');
    expect(bundle.cues[0].live).toEqual(reading);
    bundle.cues[0].live!.peak = reading.end;
    expect(() => parseBundle(JSON.stringify(bundle))).toThrow(/live/i);
    const meter = arcFallback(s);
    expect(meter[0]).toMatchObject({ source: 'Live input', peak: 0.17, energy: 97, air: 32 });
    const csv = sheetArc(s, meter, 'Cue estimates').split('\r\n');
    expect(csv[1]).toContain('"Live input"');
    expect(csv[2]).toContain('"Cue estimates"');
    expect(arcFallback(s, undefined, false)[0].peak).toBeUndefined();
    const edited = alterArc(s, [0], { level: 22 });
    expect(edited.cues[0].live).toEqual(reading);
    s.cues[1].time -= 0.1;
    expect(arcFallback(s)[0].peak).toBeUndefined();
    expect(arcFallback(s)[0].source).toBeUndefined();
  });

  it('supports the overhead fan between hits while keeping a solo bank and holds clear', () => {
    const design = builtIn('prism');
    const { moments } = demoMap(120, 128);
    for (const m of moments) {
      const stage = orchestrate(m, design, initialDirection, ['center', 'truss', 'wings', 'floor']);
      const strip = orchestrate(m, design, initialDirection, ['truss']);
      const bank = stage.layers.find((l) => l.name === 'Aerial color');
      expect(strip.layers.some((l) => l.name === 'Aerial color')).toBe(false);
      if (['intro', 'breakdown', 'outro', 'suspense'].includes(m.scene)) expect(bank).toBeUndefined();
      if (m.scene === 'drop' || m.scene === 'finale') {
        expect(bank).toMatchObject({ target: 'truss', effect: 'solid', signal: 'bass' });
        expect(bank!.level * (1 - bank!.amount)).toBeGreaterThan(0.55);
        expect(bank!.movement).toBeUndefined();
        expect(stage.layers.some((l) => l.target === 'truss' && l.movement)).toBe(true);
      }
    }
  });
  it('resolves named passages as entire adjacent groups within the selection', () => {
    const s = show(),
      before = structuredClone(s);
    const peaks = arcTargets(s, arcFallback(s), 0, 'peaks');
    expect(peaks).toEqual([8, 9, 17, 18]);
    const draft = directArc(
      s,
      ids,
      'First drop glacier strike at 96% light with 85% motion.\nLast drop gold strike width 100',
    );
    expect(peaks.map((i) => draft.cues[i].arc?.palette)).toEqual(['glacier', 'glacier', 'gold', 'gold']);
    for (const i of [8, 9])
      expect(draft.cues[i].arc).toMatchObject({ shape: 'strike', level: 96, motion: 85 });
    expect(draft.cues.filter((c, i) => c !== s.cues[i])).toHaveLength(4);
    expect(directArc(s, [18], 'Last drop gold').cues[17]).toBe(s.cues[17]);
    expect(() => directArc(s, [8, 9], 'Last drop gold')).toThrow(/matching/);
    expect(directArc(draft, ids, 'Cue 9 rose').cues[9]).toBe(draft.cues[9]);
    expect(directArc(s, ids, 'Last cue ember').cues[19].arc?.palette).toBe('ember');
    expect(s).toEqual(before);
  });
  it('supports layered directions without unrequested changes and rejects incomplete edits', () => {
    const s = show(),
      before = structuredClone(s);
    const d = directArc(s, ids, 'Cues 3-5 lagoon breathe. Cue 4 motion 0. Builds rise motion 72 width 45');
    expect(d.cues[2].arc?.shape).toBe('breathe');
    expect(d.cues[3].arc).toMatchObject({ palette: 'lagoon', motion: 0 });
    expect(d.cues[5].arc).toMatchObject({ shape: 'rise', motion: 72, width: 45 });
    for (const text of [
      '',
      'cue 0 rose',
      'Cues 3-2 gold',
      'Cue 10 motion -4',
      'selected level 100.1',
      'First drop gold blue',
      'First drop 101%',
      'Cue 3 rose\nunknown direction',
      'selected motion',
      'Drop amber\n'.repeat(33),
    ]) {
      expect(() => directArc(s, ids, text)).toThrow();
    }
    expect(s).toEqual(before);
  });
  it('groups earlier phrases, guards empty ranges and recognizes common imported labels', () => {
    const s = show(),
      m = arcFallback(s);
    for (const e of m) delete e.repeat;
    for (const c of s.cues) delete c.phraseFamily;
    m[5].repeat = 2;
    m[14].repeat = 5;
    expect(arcTargets(s, m, 5, 'returns')).toEqual([2, 5, 14]);
    s.cues[2].phraseFamily = 3;
    s.cues[8].phraseFamily = 3;
    expect(arcTargets(s, m, 2, 'returns')).toEqual([2, 5, 8, 14]);
    expect(arcTargets(s, m, 8, 'range', 4, 5)).toEqual([4, 5]);
    expect(() => arcTargets(s, m, 0, 'range', 8, 5)).toThrow();
    expect(() => arcTargets(s, m, 0, 'range', 0, s.cues.length)).toThrow();
    expect(() => arcTargets(s, m, 20, 'range')).toThrow();
    for (const [name, key] of [
      ['Verse two', 'groove'],
      ['Hook reprise', 'drop'],
      ['Interlude 3', 'breakdown'],
      ['Unknown', 'other'],
    ]) {
      expect(sectionOf({ ...s.cues[0], notes: '', name })).toBe(key);
    }
  });
  it('keeps locks through ramps and manual edits, clears stale reasons and leaves layers intact', () => {
    const s = show();
    s.cues[0].time = 0;
    s.cues[1].time = 1;
    s.cues[2].time = 6;
    s.cues[3].time = 10;
    s.cues[1].arc = { ...neutralArc(), reason: 'Slow fade.' };
    const d = setLocks(s, [2], true),
      a = gradient(d, [0, 1, 2, 3], 'motion', 10, 90);
    expect(a.cues[1].arc?.motion).toBe(18);
    expect(a.cues[1].arc?.reason).toBeUndefined();
    expect(a.cues[2]).toBe(d.cues[2]);
    expect(a.cues[3].arc?.motion).toBe(90);
    expect(a.cues[1].layers).toBe(s.cues[1].layers);
    expect(alterArc(a, [1], { motion: 18 })).toBe(a);
    expect(() => alterArc(a, [1], { locked: true })).toThrow(/Lock/);
    expect(() => alterArc(a, [2], { motion: 20 })).toThrow(/locked/);
    expect(() => changeArc(a, [], () => undefined)).toThrow();
    expect(() => changeArc(a, [99], () => undefined)).toThrow();
    expect(setLocks(d, [2], false).cues[2].arc).toEqual(s.cues[2].arc);
  });
  it.each(Object.keys(arcStyles) as ArcStyle[])(
    'scores a complete %s treatment around an existing protected cue',
    (style) => {
      const s = setLocks(show(), [3], true),
        m = arcFallback(s);
      Object.assign(m[4], { energy: 0, bass: 0, air: 0, attacks: 0 });
      const d = composeArc(s, m, ids, style);
      expect(d.cues[3]).toBe(s.cues[3]);
      for (const [i, c] of d.cues.entries()) {
        validateArc(c.arc);
        expect(c.layers).toBe(s.cues[i].layers);
        expect(c.time).toBe(s.cues[i].time);
      }
      expect(d.cues[4].arc).toMatchObject({ level: 0, motion: 0 });
      expect(d.cues[7].arc!.level).toBeLessThan(d.cues[8].arc!.level);
      expect(new Set(d.cues.map((c) => c.arc?.palette)).size).toBeGreaterThan(3);
      expect(() => composeArc(s, [], [2], style)).toThrow(/incomplete/);
    },
  );
  it('recalls the earlier palette for a measured return and shows a one-based cue number', () => {
    const s = alterArc(show(), [2], { palette: 'rose' }),
      m = arcFallback(s);
    m[3].repeat = 2;
    const d = composeArc(s, m, [3], 'tide');
    expect(d.cues[3].arc?.palette).toBe('rose');
    expect(d.cues[3].arc?.reason).toContain('cue 3 ');
    expect(arcRows(d, m, [3])[0]).toMatchObject({ n: 4, repeat: 3 });
  });
  it('round trips selected rows only and validates even off-scope timing and settings', () => {
    const s = setLocks(show(), [2], true);
    const d = alterArc(show(), [1, 2, 3], { shape: 'echo', level: 84 });
    const file = writeArc(d);
    const imported = loadArc(s, file, [1, 2]);
    expect(imported.cues[1]).toEqual({ ...s.cues[1], arc: d.cues[1].arc });
    for (const i of [0, 2, 3]) expect(imported.cues[i]).toBe(s.cues[i]);
    for (const key of ['start', 'arc']) {
      const bad = JSON.parse(file);
      bad.cues[3][key] = 75.35;
      expect(() => loadArc(s, JSON.stringify(bad), [1])).toThrow();
    }
    expect(() => loadArc(s, '{}', [1])).toThrow();
    expect(() => loadArc(s, '0'.repeat(1024 * 1024 + 1), [1])).toThrow();
  });
  it('escapes cue names, spreadsheet expressions and quoted musical comments', () => {
    const s = show();
    s.cues[0].name = ' =1+"x"';
    const m = arcFallback(s);
    m[0].reason = '@unexpected';
    m[1].reason = 'One, "two"';
    const sheet = sheetArc(s, m, 'Recording');
    expect(sheet).toContain('"\' =1+""x"""');
    expect(sheet).toContain('"\'@unexpected"');
    expect(sheet).toContain('"One, ""two"""');
    expect(sheet.split('\r\n')).toHaveLength(s.cues.length + 2);
  });
});

describe('Local model boundaries', () => {
  it('rejects omitted, repeated, unexpected, lock-changing and malformed proposals', () => {
    const good = proposal([2, 4]);
    expect(readProposals(good, [1, 3]).edits.size).toBe(2);
    for (const change of [
      { n: 2 },
      { n: 99 },
      { n: 2.2 },
      { locked: false },
      { motion: 130 },
      { reason: '' },
      { reason: 'two\nlines' },
      { palette: 'toString' },
      { hardware: true },
    ]) {
      const bad = structuredClone(good);
      Object.assign(bad.looks[1], change);
      expect(() => readProposals(bad, [1, 3])).toThrow();
    }
    for (const input of [
      null,
      {},
      proposal([2]),
      { ...good, title: '\na' },
      { ...good, story: 'x'.repeat(361) },
    ]) {
      expect(() => readProposals(input, [1, 3])).toThrow();
    }
  });
  it('uses global one-based cue IDs with locked context, stages sequential batches and skips protected cues', async () => {
    const s = setLocks(show(), [2], true),
      progress = vi.fn();
    request.mockImplementation(async (_, input) => proposal((input as { targets: number[] }).targets));
    const result = await aiArc(
      s,
      arcFallback(s),
      [...ids, 1, 1].reverse(),
      'noir',
      'Go quiet',
      new AbortController().signal,
      progress,
    );
    expect(progress.mock.calls).toEqual([
      [1, 2],
      [2, 2],
    ]);
    expect(result.show.cues[2]).toBe(s.cues[2]);
    expect(arcOf(result.show.cues[3]).level).toBe(81);
    const packets = request.mock.calls.map(
      (c) => c[1] as { targets: number[]; cues: ReturnType<typeof arcRows> },
    );
    expect(packets.map((p) => p.targets.length)).toEqual([16, 3]);
    expect(packets.flatMap((p) => p.targets)).not.toContain(3);
    expect(packets[0].cues[2].locked).toBe(true);
    expect(packets[1].cues[0].level).toBe(81);
    expect(packets[1].cues[0]).not.toHaveProperty('layers');
  });
  it('provides full passage order without exceeding the music context limit', async () => {
    const s = show();
    s.duration = 188;
    s.cues = Array.from({ length: 188 }, (_, i) => ({ ...s.cues[i % 20], time: i }));
    const targets = [104, 137, 186];
    request.mockResolvedValueOnce(proposal(targets.map((n) => n + 1)));
    await aiArc(
      s,
      arcFallback(s),
      targets,
      'noir',
      'Keep the first drop cool',
      new AbortController().signal,
      vi.fn(),
    );
    const body = request.mock.calls[0][1] as { sections: string[]; cues: ReturnType<typeof arcRows> };
    expect(body.sections).toEqual(s.cues.map(sectionOf));
    expect(body.cues.length).toBeLessThanOrEqual(48);
    for (const row of body.cues) expect(row.section).toBe(body.sections[row.n - 1]);
  });
  it('does not apply a first batch after a failed or cancelled final request', async () => {
    const s = show(),
      before = structuredClone(s),
      m = arcFallback(s);
    for (const stop of [false, true]) {
      const a = new AbortController();
      request
        .mockImplementationOnce(async (_, input) => proposal((input as { targets: number[] }).targets))
        .mockImplementationOnce(async (_, input) => {
          if (stop) a.abort();
          return proposal(stop ? (input as { targets: number[] }).targets : []);
        });
      await expect(aiArc(s, m, ids, 'festival', 'Raise the roof', a.signal, vi.fn())).rejects.toThrow();
      expect(s).toEqual(before);
    }
  });
  it('rejects an empty brief and an entirely protected selection locally', async () => {
    const s = setLocks(show(), [0], true),
      m = arcFallback(s);
    for (const [selected, text] of [
      [[0], 'quiet'],
      [[1], ' '],
      [[1], 'x'.repeat(1601)],
    ] as [number[], string][]) {
      await expect(
        aiArc(s, m, selected, 'tide', text, new AbortController().signal, vi.fn()),
      ).rejects.toThrow();
    }
    expect(request).not.toHaveBeenCalled();
  });
});
