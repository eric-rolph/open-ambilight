import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { balanceZones } from '../balance';
import { hue } from '../harmony';
import { measureLook } from '../balanceMeter';
import { balancePlan, balanceTarget } from '../balancePlan';
import {
  balanceDemo,
  balanceSuggestion,
  gradeText,
  measureContext,
  meterCSV,
  scopedLines,
  trimToReference,
  zoneOrder,
} from '../balanceTools';
import { localRequest } from '../director';
import { makeExecutor } from '../executorDesign';
import { validateShow } from '../model';
import { createShow, fixture, makeLayer } from '../presets';
import { cueChecks } from '../tourAudit';

vi.mock('../director', () => ({ localRequest: vi.fn() }));
const request = vi.mocked(localRequest);
beforeEach(() => request.mockReset());

const first = { cue: 0 };
function rig() {
  const s = createShow('blank');
  s.name = 'Private tour';
  s.master = 1;
  s.fixtures = [
    fixture('spot', 'truss', 0.3, 0.3, 0.1, { name: 'Private key', id: 'private-id' }),
    fixture('strip', 'floor', 0.6, 0.6, 0.8, {
      name: 'Private LED',
      ledCount: 3,
      dmxUniverse: 7,
      dmxChannel: 41,
    }),
  ];
  s.cues = s.cues.slice(0, 2);
  for (const cue of s.cues) {
    cue.name = 'Private look';
    cue.notes = 'Private notes';
    cue.layers = [
      makeLayer({
        name: 'Private layer',
        effect: 'solid',
        signal: 'off',
        level: 1,
        colors: ['#ff0000', '#ff0000', '#ff0000'],
      }),
    ];
  }
  s.executors = [makeExecutor(3, s.cues)];
  return validateShow(s);
}

describe('Trimming against a reference', () => {
  it('recovers cue 17 on the festival demo without dimming a single moving head or changing other checks', () => {
    const { show, from } = balanceDemo();
    const saved = JSON.stringify([from, show]);
    const look = { cue: 16 },
      target = balanceTarget(look);
    const reference = measureLook(from, look).zones.all.mean;
    const before = measureLook(show, look);
    expect(before.zones.heads.count).toBe(192);
    expect(before.zones.pixels.count).toBe(208);
    expect(before.zones.all.mean).toBeGreaterThan(4 * reference);
    const line = trimToReference(show, look, target, 'pixels', before, reference);
    expect(line).toBe('balance cue 17 pixels gain 24');
    const draft = balancePlan(show, [line], look.cue);
    const after = measureLook(draft, look);
    expect(Math.abs(after.zones.all.mean - reference)).toBeLessThan(0.002);
    expect(after.zones.pixels.lit).toBe(before.zones.pixels.lit);
    // A head's share of the total rises, even when its own output is unchanged.
    const heads = (meter: typeof before) =>
      show.fixtures.flatMap((f, i) => {
        if (f.kind !== 'moving_head') return [];
        const { share, ...own } = meter.fixtures[i];
        return [own];
      });
    expect(heads(after)).toEqual(heads(before));
    expect(after.zones.heads.share).toBeGreaterThan(before.zones.heads.share);
    const changes = (destination: typeof show) => {
      const checks = cueChecks(from, destination);
      return Array.from({ length: checks.count }, (_, i) => checks.run(i)).filter((r) => r.change);
    };
    const flags = changes(show);
    expect(flags).toContainEqual(expect.objectContaining({ cue: 16, change: 'Higher level' }));
    expect(changes(draft)).toEqual(flags.filter((r) => r.cue !== 16));
    expect(JSON.stringify([from, show])).toBe(saved);
  });
  it('refines a clipped step against its audio probe and preserves hue, saturation and unrelated steps', () => {
    const show = rig(),
      look = { cue: 0, slot: 3, step: 1 };
    const x = show.executors![0];
    x.level = 1;
    Object.assign(x.steps[1].layers[0], { signal: 'bass', amount: 1 });
    x.steps[1].balance = { all: { gain: 2, saturation: 0.8, hue: -30 } };
    const music = vi.fn(() => ({ ...EMPTY_AUDIO_ANALYSIS, bass: 0.625, active: true }));
    const before = measureLook(show, look, music);
    expect(before.zones.all.clip).toBe(1);
    music.mockClear();
    const line = trimToReference(show, look, balanceTarget(look), 'all', before, 0.3, music);
    expect(music.mock.calls.length).toBeGreaterThan(3);
    expect(line).toBe('balance playback 3 step 2 all gain 48');
    const draft = balancePlan(show, [line], look.cue);
    expect(measureLook(draft, look, music).zones.all.mean).toBeCloseTo(0.3, 2);
    expect(draft.executors![0].steps[1].balance?.all).toEqual({ gain: 0.48, saturation: 0.8, hue: -30 });
    expect(draft.executors![0].steps[0]).toEqual(x.steps[0]);
    expect(draft.cues).toEqual(show.cues);
    expect(x.steps[1].balance.all!.gain).toBe(2);
  });
  it('finds the nearest gain for a clipped spot even when its entire share is below 0.01%', () => {
    const s = rig();
    s.fixtures[1] = fixture('matrix', 'floor', 0.6, 0.6, 0.8, { ledCount: 10_000 });
    const clipped = balancePlan(s, ['balance cue 1 heads gain 200'], 0);
    const before = measureLook(clipped, first);
    const wanted = measureLook(balancePlan(s, ['balance cue 1 heads gain 75'], 0), first);
    expect(before.zones.heads.share).toBeLessThan(0.0001);
    // The first estimate near 150% is still clipped, but 75% matches exactly.
    expect(trimToReference(clipped, first, 'cue 1', 'heads', before, wanted.zones.all.mean)).toBe(
      'balance cue 1 heads gain 75',
    );
  });
  it('refuses to brighten, introduce light or trim below a closer existing setting', () => {
    const s = balancePlan(rig(), ['balance cue 1 pixels gain 0'], 0);
    const before = measureLook(s, first);
    const trim = (ref: number) => trimToReference(s, first, 'cue 1', 'heads', before, ref);
    expect(() => trim(before.zones.all.mean)).toThrow(/no excess/);
    expect(() => trim(0.9)).toThrow(/no excess/);
    expect(() => trim(before.zones.all.mean - 0.00001)).toThrow(/nearest/);
    expect(() => trimToReference(s, first, 'cue 1', 'pixels', before, 0)).toThrow(/no excess/);
  });
});

describe('Balance export and operator scope', () => {
  it('includes populated zones, names, addresses and weighted percentages in spreadsheet-safe CSV', () => {
    const s = rig();
    s.fixtures[1].name = '=SUM("A",7)';
    const before = measureLook(s, first);
    const after = measureLook(balancePlan(s, ['balance cue 1 pixels gain 50'], 0), first);
    const text = meterCSV(s, '@Look', before, after);
    const rows = text.split('\r\n');
    expect(rows.pop()).toBe('');
    expect(rows[0]).toMatch(/^\uFEFF"Look".*"Before Pixel mean %".*"After Tint"$/);
    const populated = zoneOrder.filter((z) => before.zones[z].count);
    expect(rows).toHaveLength(1 + populated.length + s.fixtures.length);
    expect(rows[1]).toContain(
      `"'@Look","Zone","","All fixtures","all","","",2,4,2,100,100,100,100,100,"#ff0000",2,75.098,62.6471,100,100,25,"#ff0000"`,
    );
    expect(rows.at(-1)).toContain(
      `"strip",2,"'=SUM(""A"",7)","floor",7,41,1,3,1,100,100,100,75,100,"#ff0000",1,50.1961,50.1961`,
    );
    expect(text).not.toContain('"matrix"');
  });
  it('normalizes matching targets including ranges and playback steps, with one command per populated zone', () => {
    const meter = measureLook(rig(), first);
    expect(new Set(zoneOrder)).toEqual(new Set(Object.keys(balanceZones)));
    for (const target of ['cue 1', 'cue 1-2', 'cue all', 'playback 3 step 1', 'playback 3 step all']) {
      const lines = ['balance ' + target + ' all reset', 'balance ' + target + ' pixels gain 51'];
      expect(
        scopedLines(
          lines.map((l) => '  ' + l.toUpperCase().replaceAll(' ', '  ') + ' '),
          target,
          meter,
        ),
      ).toEqual(lines);
    }
    const valid = 'balance cue 1 pixels gain 80';
    for (const input of [
      null,
      valid,
      [],
      [null],
      [valid, 'BALANCE CUE 1 PIXELS RESET'],
      [valid.repeat(10)],
      Array(zoneOrder.length + 1).fill(valid),
      ['balance cue 11 all reset'],
      ['balance cue 1-2 all reset'],
      ['balance playback 3 step 1 all reset'],
      ['balance cue 1 matrix reset'],
      ['balance cue 1 constructor reset'],
      ['balance cue 1 nowhere reset'],
      ['fixtures 1 remove'],
      [valid + '\n' + valid],
      [valid + '\u2028' + valid],
      [valid + '\t'],
    ])
      expect(() => scopedLines(input, 'cue 1', meter)).toThrow();
  });
});

describe('Local balance suggestion', () => {
  it('sends only the trimmed brief, target and aggregate numeric zone context with step grades', async () => {
    const s = rig(),
      look = { cue: 0, slot: 3, step: 1 },
      target = balanceTarget(look);
    const grade = { gain: 0.655, saturation: 1.127, hue: -27.1 };
    s.executors![0].steps[1].balance = { strip: grade };
    const meter = measureLook(s, look);
    const before = structuredClone(s);
    const context = measureContext(s, look, meter, target, 'strip');
    expect(gradeText(grade)).toBe('gain 66 hue -27 saturation 113');
    expect(context).toEqual({
      target,
      zone: 'strip',
      zones: zoneOrder
        .filter((z) => meter.zones[z].count)
        .map((zone) => {
          const m = meter.zones[zone];
          return {
            zone,
            count: m.count,
            lit: m.lit,
            tint: Math.round(hue(m.color)) % 360,
            level: Math.round(100 * m.level),
            share: Math.round(100 * m.share),
            clip: Math.round(100 * m.clip),
            ...(zone === 'strip'
              ? { gain: 66, saturation: 113, hue: -27 }
              : { gain: 100, saturation: 100, hue: 0 }),
          };
        }),
    });
    const signal = new AbortController().signal;
    request.mockResolvedValueOnce({
      commands: ['BALANCE playback 3 step 2 strip gain 50', 'balance playback 3 step 2 heads hue -7'],
    });
    const text = await balanceSuggestion('  Less red  ', s, look, meter, target, 'strip', signal);
    expect(text).toBe('balance playback 3 step 2 strip gain 50\nbalance playback 3 step 2 heads hue -7');
    expect(request).toHaveBeenCalledExactlyOnceWith(
      'direct',
      { task: 'plan', brief: 'Less red', context: 'Balance v1\n' + JSON.stringify(context) },
      signal,
    );
    expect(JSON.stringify(request.mock.calls[0][1])).not.toMatch(/private|#ff0000|dmx|fixture|notes|layers/i);
    expect(s).toEqual(before);
  });
  it('rejects malformed replies, changed scope and invalid adjustments before offering a draft', async () => {
    const s = rig(),
      meter = measureLook(s, first),
      saved = structuredClone(s);
    const ask = (brief: string) =>
      balanceSuggestion(brief, s, first, meter, 'cue 1', 'all', new AbortController().signal);
    for (const brief of ['  ', 'x'.repeat(1601)]) await expect(ask(brief)).rejects.toThrow(/1,600/);
    expect(request).not.toHaveBeenCalled();
    for (const response of [
      null,
      {},
      { commands: ['balance cue 1 all reset'], other: true },
      { commands: ['balance cue all all reset'] },
      { commands: ['balance cue 1 all hue 181'] },
      { commands: ['balance cue 1 all gain 15', 'balance cue 1 pixels gain 999'] },
      { commands: ['balance cue 1 all gain 80 remove fixtures'] },
    ]) {
      request.mockResolvedValueOnce(response);
      await expect(ask('Adjust')).rejects.toThrow();
    }
    expect(s).toEqual(saved);
  });
  it('rejects canceled work before dispatch and after a late local reply', async () => {
    const s = rig(),
      meter = measureLook(s, first);
    const ask = (c: AbortController) =>
      balanceSuggestion('Cooler', s, first, meter, 'cue 1', 'all', c.signal);
    const canceled = new AbortController();
    canceled.abort();
    await expect(ask(canceled)).rejects.toMatchObject({ name: 'AbortError' });
    expect(request).not.toHaveBeenCalled();
    const late = new AbortController();
    request.mockImplementationOnce(async () => {
      late.abort();
      return { commands: ['balance cue 1 all hue -10'] };
    });
    await expect(ask(late)).rejects.toMatchObject({ name: 'AbortError' });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
