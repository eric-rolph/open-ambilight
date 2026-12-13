import { afterEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import {
  bundleSummary,
  exportBundle,
  importBundle,
  marksCsv,
  parseBundle,
  productionZip,
  readBundle,
} from '../bundle';
import { exportCueCsv, parseRows } from '../exchange';
import { makeExecutor } from '../executorDesign';
import { copyFixtureTiming, removeFixtureTiming } from '../fixtureTimingRefs';
import { planMarks, type Mark } from '../marks';
import { stackMargins } from '../markReports';
import { mergeRig, validateShow, type Cue } from '../model';
import { printPlan } from '../paper';
import { autoPatch, buildPatch } from '../patch';
import { packPlayer, unpackPlayer } from '../playerPackage';
import { preflight } from '../preflight';
import { createShow, fixture, makeLayer } from '../presets';
import { applyRigCommand } from '../rigCommands';
import { alignSetRig } from '../setRig';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';
import { applyTour } from '../tourShow';

const mark = (): Mark => ({
  mode: 'defined',
  from: 'q1',
  delay: 0.5,
  duration: 2,
  settle: 0.25,
  lanes: ['pan', 'tilt'],
});
function rig(prefix = 'x') {
  const s = createShow('blank');
  s.fixtures = autoPatch([
    fixture('moving_head', 'truss', 0.2, 0.3, 0.5, { id: prefix + '1', name: '=Key' }),
    fixture('moving_head', 'wings', 0.8, 0.3, 0.5, { id: prefix + '2', name: 'Fill' }),
  ]);
  s.master = s.levels.truss = s.levels.wings = 1;
  s.bpm = 120;
  s.duration = 20;
  s.cues = ['Front', 'Dark <house>', 'Hold', 'Reveal'].map((name, i): Cue => ({
    id: 'q' + i,
    time: i * 5,
    name,
    notes: '',
    fade: 1,
    focus: {},
    layers: [
      makeLayer({
        target: 'all',
        signal: 'off',
        level: i === 1 || i === 2 ? 0 : 1,
        effect: 'solid',
        point: { x: i === 3 ? 0.8 : 0.2, y: 0.8, depth: 0.2 },
      }),
    ],
  }));
  s.cues[3].marks = { [prefix + '1']: mark() };
  return validateShow(s);
}
function print(show: ReturnType<typeof rig>) {
  const root = { innerHTML: '', remove() {} };
  vi.stubGlobal('document', { createElement: () => root, body: { append() {} } });
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {}, print() {} });
  printPlan(show);
  return root.innerHTML;
}
afterEach(() => vi.unstubAllGlobals());

describe('mark exchange and crew handoff', () => {
  it('validates mark-only references and relinks fixtures in cue modules, rig swaps and aligned set lists', () => {
    const a = rig(),
      b = rig('b');
    const module = parseBundle(exportBundle(a, 'cues'));
    expect(module).toMatchObject({ refs: [{ id: 'x1' }] });
    expect(bundleSummary(module)).toContain('1 mark');
    expect(() => parseBundle(JSON.stringify({ ...module, refs: [] }))).toThrow(/fixture/i);
    const blank = createShow('blank');
    expect(() => importBundle(blank, module)).toThrow(/Missing fixture/);
    const warnings: string[] = [];
    expect(importBundle(blank, module, { reconcile: 'omit', warnings }).cues[3].marks).toBeUndefined();
    expect(warnings.join(' ')).toContain('Removed marks');
    for (const show of [
      importBundle(b, module),
      importBundle(a, parseBundle(exportBundle(b, 'rig'))),
      alignSetRig(parseSet(serializeSet({ ...emptySet(), items: [createSetItem(b), createSetItem(a)] })))
        .items[1].show,
    ])
      expect(show.cues[3].marks).toEqual({ b1: mark() });
    expect(a.cues[3].marks).toEqual({ x1: mark() });
  });

  it('links appended marks to copies of their source cues and keeps omitted sources blocked', () => {
    const a = rig(),
      b = rig('b');
    for (const first of [1, 2, 3]) {
      const module = parseBundle(exportBundle(a, 'cues', { first, last: 4 }));
      const warnings: string[] = [];
      const merged = importBundle(b, module, { mode: 'append', warnings });
      const from = merged.cues.at(-1)!.marks!.b1.from;
      expect(from).not.toBe('q1');
      expect(merged.cues[3].marks!.b1.from).toBe('q1');
      if (first < 3) expect(from).toBe(merged.cues.at(-3)!.id);
      else {
        expect(merged.cues.some((cue) => cue.id === from)).toBe(false);
        expect(planMarks(merged).at(-1)?.status).toBe('blocked');
        expect(warnings.join(' ')).toContain('Kept these marks blocked');
        expect(importBundle(b, module).cues[1].marks!.b1.from).toBe('q1');
      }
    }
  });

  it('isolates cloned lanes and shallow undo snapshots, trims deletes and rejects playback step marks', () => {
    const s = rig();
    const copy = { ...s.cues[3] };
    copyFixtureTiming(copy, 'x1', 'x2');
    copy.marks!.x2.lanes.push('zoom');
    copyFixtureTiming(copy, 'x1', 'x2');
    expect(copy.marks!.x2.lanes).toContain('zoom');
    removeFixtureTiming(copy, 'x1');
    removeFixtureTiming(copy, 'x2');
    expect(copy.marks).toBeUndefined();
    expect(mergeRig(s, s.fixtures.slice(1)).cues[3].marks).toBeUndefined();
    expect(s.cues[3].marks).toEqual({ x1: mark() });
    const x = makeExecutor(1, s.cues);
    expect(x.steps[3].marks).toBeUndefined();
    x.steps[3].marks = { x1: mark() };
    expect(() => validateShow({ ...s, executors: [x] })).toThrow(/main cues/);
    expect(applyRigCommand(s, 'fixtures 1 remove')?.detail).toContain('1 cue reference');
    expect(s.cues[3].marks).toBeUndefined();
  });

  it('copies independent marks to pinned heads and reports skipped and incompatible destinations', () => {
    const a = rig(),
      b = rig('b');
    b.fixtures[1].enabled = false;
    for (const mode of ['fixtures', 'roles'] as const) {
      const { show, warnings } = applyTour(
        a,
        b,
        { mode: 'identity', roles: {}, pins: { x1: ['b1', 'b2'], x2: [] } },
        'same',
        mode,
      );
      const marks = show.cues[3].marks!;
      expect(marks).toEqual({ b1: mark(), b2: mark() });
      expect(warnings.join(' ')).toContain('Fixture disabled');
      marks.b1.lanes.push('iris');
      expect(marks.b2).toEqual(mark());
    }
    const lost = applyTour(a, b, { mode: 'identity', roles: {}, pins: { x1: [], x2: ['b2'] } });
    expect(lost.warnings.join(' ')).toContain('Removed marks');
    expect(lost.show.cues[3].marks).toBeUndefined();
    expect(a.cues[3].marks!.x1).toEqual(mark());
  });

  it('bounds expanded timing before allocating thousands of copies', () => {
    const a = rig(),
      b = rig('b');
    b.fixtures = Array.from({ length: 4096 }, (_, i) => ({ ...b.fixtures[0], id: 'dest-' + i }));
    a.cues = Array.from({ length: 48 }, (_, i) => ({ ...a.cues[3], id: 'cue' + i, time: i }));
    a.duration = 50;
    expect(() =>
      applyTour(a, b, { mode: 'spread', roles: {}, pins: { x1: b.fixtures.map((f) => f.id) } }),
    ).toThrow(/Marks.*16 MiB/);
  });

  it('restores ZIP, player and native data with accurate mark times and names', async () => {
    const s = rig();
    const archive = productionZip(s);
    const files = unzipSync(archive);
    expect(importBundle(createShow('blank'), await readBundle(new Blob([archive])))).toEqual(s);
    expect(JSON.parse(strFromU8(files['show.json']))).toEqual(s);
    expect(strFromU8(files['README.txt'])).toContain('lighting/marks.csv');
    const row = parseRows(strFromU8(files['lighting/marks.csv']))[1];
    expect(row.slice(0, 16)).toEqual([
      '4',
      'Reveal',
      'q3',
      '15',
      '1',
      "'=Key",
      'x1',
      'defined',
      'pan, tilt',
      '2',
      '2',
      'Dark <house>',
      'q1',
      '0.5',
      '2',
      '0.25',
    ]);
    expect(row.slice(16, 20).map(Number)).toEqual([6.5, 8.5, 8.75, 6.25]);
    expect(row.slice(20)).toEqual(['ready', planMarks(s)[0].reason, '', '6']);
    expect(parseRows(exportCueCsv(s))[4].slice(-4, -2)).toEqual(['1', '0']);
    expect(marksCsv(s, 10)).toBeUndefined();
    for (const mode of ['timeline', 'stack'] as const) {
      const packed = await packPlayer({ show: s, mode, audio: 'clock', sensitivity: 1 });
      const { plan } = await unpackPlayer(packed.bytes);
      expect(plan.show).toEqual(s);
      expect((await packPlayer(plan)).digest).toBe(packed.digest);
    }
    delete s.cues[3].marks;
    expect(marksCsv(s)).toBe('');
    expect(exportCueCsv(s)).not.toContain('Marks ready');
    expect(unzipSync(productionZip(s))).not.toHaveProperty('lighting/marks.csv');
  });

  it('reports conflicts on the right cue and fixture, with blank times for an unresolved source', () => {
    const s = rig();
    s.cues[3].marks = { x1: { ...mark(), duration: 18 }, x2: { ...mark(), from: '<deleted>' } };
    const issues = preflight(s, buildPatch(s.fixtures));
    expect(issues.find((item) => item.title.includes('Short mark'))).toMatchObject({
      cueIndex: 3,
      fixtureIndex: 0,
    });
    expect(issues.find((item) => item.title.includes('Blocked mark'))).toMatchObject({
      cueIndex: 3,
      fixtureIndex: 1,
    });
    const rows = parseRows(marksCsv(s)!);
    expect(Number(rows[1][19])).toBeLessThan(0);
    expect(rows[2][12]).toBe('<deleted>');
    expect(rows[2].slice(16, 21)).toEqual(['', '', '', '', 'blocked']);
    const html = print(s);
    expect(html).toContain('Mark calls');
    expect(html).toContain('Dark &lt;house&gt;');
    expect(html).toContain('&lt;deleted&gt;');
    expect(html).not.toContain('<deleted>');
    expect(html).toContain('SHORT');
    expect(html).toContain('BLOCKED');
  });

  it('predicts early GO across dark cues, includes Follow parts and leaves manual holds open', () => {
    const s = rig();
    s.cues[3].marks!.x2 = mark();
    s.cues[2].trigger = { kind: 'time', value: 0.25 };
    s.cues[3].trigger = { kind: 'beats', value: 1 };
    const p = planMarks(s)[0];
    const warning = () =>
      preflight(s, buildPatch(s.fixtures)).find((i) => i.title.includes('before the mark settles'));
    expect(stackMargins(s)(p)).toBe(-3);
    expect(Number(parseRows(marksCsv(s)!)[1][22])).toBe(-3);
    expect(warning()).toMatchObject({ cueIndex: 3, fixtureIndex: 0 });
    const html = print(s);
    expect(html).toContain('Early Live stack trigger');
    expect(html).toContain('Mark timing for cue 4');
    expect(html).toContain('GO · 15 s');
    expect(html).toContain('<td>1-2</td>');
    s.cues[3].trigger = { kind: 'follow', value: 0 };
    s.cues[2].transition = {
      parts: [
        {
          name: 'Long hold',
          number: 1,
          delay: 1,
          duration: 4,
          fixtures: ['x1'],
          lanes: ['pan'],
          ease: 'linear',
        },
      ],
    };
    expect(stackMargins(s)(p)).toBe(1.5);
    expect(warning()).toBeUndefined();
    delete s.cues[2].trigger;
    expect(stackMargins(s)(p)).toBeUndefined();
  });
});
