import { afterEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import {
  cuePartsCsv,
  exportBundle,
  importBundle,
  individualTimingCsv,
  parseBundle,
  productionZip,
  readBundle,
} from '../bundle';
import { exportCueCsv, parseRows } from '../exchange';
import { makeExecutor } from '../executorDesign';
import { copyFixtureTiming, removeFixtureTiming } from '../fixtureTimingRefs';
import { mergeRig, validateShow, type Cue } from '../model';
import { printPlan } from '../paper';
import { individualClocks, partOwners } from '../partClocks';
import { autoPatch, buildPatch } from '../patch';
import { packPlayer, unpackPlayer } from '../playerPackage';
import { PlayerCore } from '../playerCore';
import { preflight } from '../preflight';
import { createShow, fixture, makeLayer } from '../presets';
import { applyRigCommand } from '../rigCommands';
import { alignSetRig } from '../setRig';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';
import { applyTour } from '../tourShow';
import { cueDuration, type CuePart } from '../transition';

function rig(prefix = 'x', overrides = true) {
  const id = prefix + '1';
  const show = createShow('blank');
  show.fixtures = autoPatch([
    fixture('moving_head', 'truss', 0.2, 0.3, 0.5, { id, name: 'Key' }),
    fixture('moving_head', 'wings', 0.8, 0.3, 0.5, { id: prefix + '2', name: 'Fill' }),
  ]);
  show.master = show.levels.truss = show.levels.wings = 1;
  show.bpm = 120;
  show.duration = 15;
  show.cues = ['#ff0000', '#0000ff', '#00ff00'].map((color, i): Cue => ({
    id: 'cue' + i,
    time: i * 5,
    name: 'Scene ' + (i + 1),
    notes: '',
    fade: 2,
    focus: {},
    layers: [
      makeLayer({ target: 'all', signal: 'off', level: 1, effect: 'solid', colors: [color, color, color] }),
    ],
  }));
  const parts: CuePart[] = [
    {
      number: 4,
      name: 'Gliss <wind>',
      fixtures: [id],
      lanes: ['pan', 'iris'],
      ease: 'smooth',
      delay: 1,
      duration: 3,
    },
    { number: 2, name: '=Cycle', fixtures: [id], lanes: ['color'], ease: 'linear', delay: 2, duration: 2 },
  ];
  show.cues[1].transition = { parts };
  if (overrides)
    show.cues[1].transition.individual = {
      [id]: {
        position: { start: 0.25, end: 0.75, ease: 'linear' },
        iris: { start: 0.2, end: 0.5, ease: 'hold' },
      },
    };
  show.cues[2].trigger = { kind: 'follow', value: 0.25 };
  show.executors = [{ ...makeExecutor(3, show.cues), mode: 'loop', beat: 1, motion: true }];
  return validateShow(show);
}

const members = (cue: Cue) => cue.transition?.parts?.map((p) => p.fixtures);
afterEach(() => vi.unstubAllGlobals());

describe('multipart cue exchange and handoff', () => {
  it('relinks explicit part-only references in cue, playback, rig and aligned set imports', () => {
    const a = rig('x', false),
      b = rig('b', false);
    const modules = (['cues', 'playbacks'] as const).map((kind) => parseBundle(exportBundle(a, kind)));
    for (const m of modules) {
      expect(m).toMatchObject({ refs: [{ id: 'x1' }] });
      expect(() => parseBundle(JSON.stringify({ ...m, refs: [] }))).toThrow(/fixture/i);
      const blank = createShow('blank');
      expect(() => importBundle(blank, m)).toThrow(/Missing fixture/);
      const warnings: string[] = [];
      const omitted = importBundle(blank, m, { reconcile: 'omit', warnings });
      expect(warnings.join(' ')).toContain('unmatched fixtures');
      expect(warnings.join(' ')).toContain('Shorter transitions · 1');
      const cue = m.kind === 'cues' ? omitted.cues[1] : omitted.executors![0].steps[1];
      expect(cue.transition).toBeUndefined();
      expect(cueDuration(cue)).toBe(2);
    }
    for (const show of [
      importBundle(importBundle(b, modules[0]), modules[1]),
      importBundle(a, parseBundle(exportBundle(b, 'rig'))),
      alignSetRig(parseSet(serializeSet({ ...emptySet(), items: [createSetItem(b), createSetItem(a)] })))
        .items[1].show,
    ]) {
      expect(members(show.cues[1])).toEqual([['b1'], ['b1']]);
      expect(members(show.executors![0].steps[1])).toEqual([['b1'], ['b1']]);
      expect(cueDuration(show.cues[1])).toBe(4);
    }
    expect(members(a.cues[1])).toEqual([['x1'], ['x1']]);
  });

  it('detaches shallow history, keeps clones aligned and trims every membership on delete', () => {
    const show = rig();
    const before = structuredClone(show);
    const copy = { ...show.cues[1] };
    copyFixtureTiming(copy, 'x1', 'x3');
    copyFixtureTiming(copy, 'x1', 'x3');
    expect(members(copy)).toEqual([
      ['x1', 'x3'],
      ['x1', 'x3'],
    ]);
    copy.transition!.parts![0].lanes.push('tilt');
    removeFixtureTiming(copy, 'x1');
    expect(members(copy)).toEqual([['x3'], ['x3']]);
    removeFixtureTiming(copy, 'x3');
    expect(copy.transition).toBeUndefined();
    const merged = mergeRig(show, show.fixtures.slice(1));
    expect(merged.cues[1].transition).toBeUndefined();
    expect(merged.executors![0].steps[1].transition).toBeUndefined();
    expect(show).toEqual(before);
    applyRigCommand(show, 'fixtures 1 remove');
    expect(show.cues[1].transition).toBeUndefined();
    expect(show.executors![0].steps[1].transition).toBeUndefined();
    expect(validateShow(show)).toBe(show);
  });

  it('retains part ownership through one-to-many pins, partial skips and merged groups', () => {
    const a = rig('x', false),
      b = rig('b', false);
    const pins = { x1: ['b1', 'b2'], x2: [] };
    for (const mode of ['fixtures', 'roles'] as const) {
      const { show } = applyTour(a, b, { mode: 'identity', roles: {}, pins }, 'same', mode);
      for (const cue of [show.cues[1], show.executors![0].steps[1]])
        expect(members(cue)).toEqual([
          ['b1', 'b2'],
          ['b1', 'b2'],
        ]);
    }
    const t = a.cues[1].transition!;
    t.parts![0].fixtures.push('x2');
    const lost = applyTour(a, b, { mode: 'identity', roles: {}, pins: { x1: [], x2: ['b2'] } });
    expect(members(lost.show.cues[1])).toEqual([['b2']]);
    expect(lost.show.executors![0].steps[1].transition).toBeUndefined();
    expect(lost.warnings.join(' ')).toContain('Removed cue part members');
    t.parts![0].fixtures.pop();
    t.groups = { truss: { start: 0.1, end: 0.3 }, wings: { start: 0.8, end: 1 } };
    b.fixtures[0].group = 'wings';
    const merged = applyTour(
      a,
      b,
      {
        mode: 'identity',
        roles: {},
        pins: { x1: ['b1'], x2: ['b2'] },
      },
      'same',
      'fixtures',
    );
    const rows = merged.show.cues[1].transition!.individual!.b1;
    expect(Object.keys(rows).sort()).toEqual(['down', 'framing', 'frost', 'gobo', 'tilt', 'up', 'zoom']);
    expect(rows.tilt).toEqual({ start: 0.1, end: 0.3, ease: 'linear' });
    expect(rows.zoom).toEqual(rows.tilt);
    expect(members(a.cues[1])).toEqual([['x1'], ['x1']]);
  });

  it('bounds one-to-many part expansion before allocating thousands of repeated assignments', () => {
    const a = rig('x', false),
      b = rig('b', false);
    b.fixtures = Array.from({ length: 4096 }, (_, i) => ({
      ...b.fixtures[0],
      id: 'dest-' + String(i).padStart(100, '0'),
    }));
    a.cues = Array.from({ length: 24 }, (_, i) => ({ ...a.cues[1], id: 'cue' + i, time: i }));
    a.duration = 25;
    expect(() =>
      applyTour(a, b, {
        mode: 'spread',
        roles: {},
        pins: { x1: b.fixtures.map((f) => f.id) },
      }),
    ).toThrow(/16 MiB/);
  });

  it('keeps native JSON and compressed modules intact and lists actual times in both worksheets', async () => {
    const s = rig();
    const bytes = productionZip(s);
    expect(importBundle(createShow('blank'), await readBundle(new Blob([bytes])))).toEqual(s);
    const files = unzipSync(bytes);
    expect(JSON.parse(strFromU8(files['show.json']))).toEqual(s);
    const csv = (path: string) => strFromU8(files['lighting/' + path + '.csv']);
    const parts = parseRows(csv('cue-parts'));
    expect(parts).toHaveLength(5);
    expect(parts[1]).toEqual([
      '2',
      '',
      '',
      'Scene 2',
      '2',
      "'=Cycle",
      '1',
      'color',
      'linear',
      '2',
      '2',
      '2',
      '2',
      '2',
      '4',
      '4',
    ]);
    expect(parts[4]).toEqual([
      '',
      '3',
      '2',
      'Scene 2',
      '4',
      'Gliss <wind>',
      '1',
      'pan, iris',
      'smooth',
      '2',
      '1',
      '3',
      '0.125',
      '0.375',
      '0.5',
      '0.5',
    ]);
    const rows = parseRows(csv('individual-timing'));
    expect(rows).toHaveLength(7);
    expect(rows[1].slice(7)).toEqual(['position', 'linear', '25', '75', '3', '1.75', '1.5', '4', 'pan', '1']);
    expect(rows[2].slice(7)).toEqual(['position', 'linear', '25', '75', '2', '0.5', '1', '', 'tilt', '0']);
    expect(rows[3].slice(7)).toEqual(['iris', 'hold', '20', '50', '3', '2.5', '0', '4', 'iris', '1']);
    expect(rows[4].slice(11)).toEqual(['0.375', '0.21875', '0.1875', '4', 'pan', '0.125']);
    expect(rows[5].slice(11)).toEqual(['0.25', '0.0625', '0.125', '', 'tilt', '0']);
    expect(rows[6].slice(11)).toEqual(['0.375', '0.3125', '0', '4', 'iris', '0.125']);
    expect(csv('playbacks')).toContain('Step transition s');
    expect(parseRows(csv('playbacks'))[2].slice(-3)).toEqual(['2', '4', '0.5']);
    expect(csv('cues')).toBe(exportCueCsv(s).slice(1));
    expect(csv('cues')).toContain('#4 Gliss <wind> · 1 s + 3 s');
    expect(strFromU8(files['README.txt'])).toContain('lighting/cue-parts.csv');
    const marker = JSON.parse(strFromU8(files['effects/previews.otio'])).tracks.markers[1];
    expect(marker.metadata['org.openambilight.studio']).toMatchObject({ fade: 2, transitionDuration: 4 });
    expect(cuePartsCsv(s, 10)).toBeUndefined();
    expect(individualTimingCsv(s, 10)).toBeUndefined();
    s.executors![0].mode = 'manual';
    expect(parseRows(cuePartsCsv(s)!)[4].slice(-4)).toEqual(['1', '3', '4', '4']);
  });

  it('collapses patch ranges, splits nested timing and distinguishes hidden family values from output', () => {
    const s = rig();
    const transition = s.cues[1].transition!;
    const row = transition.individual!.x1;
    transition.parts![0].fixtures = ['x2', 'x1'];
    row.pan = { start: 0, end: 0, ease: 'hold' };
    row.tilt = { start: 0.1, end: 0.2, ease: 'in' };
    row.beam = { start: 0, end: 1, ease: 'smooth' };
    expect(parseRows(cuePartsCsv(s)!)[2][6]).toBe('1-2');
    const timing = parseRows(individualTimingCsv(s)!);
    expect(timing[1].slice(12, 16)).toEqual(['', '', '', 'Overridden']);
    expect(timing[2][15]).toBe('zoom, frost, framing, gobo');
    expect(timing[3].slice(12, 16)).toEqual(['1', '0', '4', 'pan']);
    delete s.cues[1].transition;
    delete s.executors;
    expect(cuePartsCsv(s)).toBe('');
    expect(unzipSync(productionZip(s))).not.toHaveProperty('lighting/cue-parts.csv');
  });

  it('matches indexed export to editor lookup on part families and timed child overrides', () => {
    const s = rig();
    const cue = s.cues[1];
    cue.transition!.parts![0].lanes = ['position', 'beam'];
    const owners = partOwners(cue.transition);
    expect(individualClocks(cue, 'x1', 'position', owners)).toEqual(individualClocks(cue, 'x1', 'position'));
    expect(individualClocks(cue, 'x1', 'position', owners)).toMatchObject([
      { part: { number: 4 }, delay: 1, duration: 3, lanes: ['pan', 'tilt'] },
    ]);
    expect(individualClocks(cue, 'x1', 'iris', owners)).toEqual(individualClocks(cue, 'x1', 'iris'));
    expect(individualClocks(cue, 'x2', 'tilt', owners)).toMatchObject([
      { delay: 0, duration: 2, lanes: ['tilt'] },
    ]);
  });

  it('prints escaped part labels, numbers and step windows and flags interrupted transitions', () => {
    const s = rig();
    s.cues[2].time = 8;
    s.cues[2].trigger = { kind: 'time', value: 3 };
    s.executors![0].motion = false;
    const issues = preflight(s, buildPatch(s.fixtures));
    expect(issues.find((item) => item.title.includes('extends past'))?.detail).toContain('Part 4 Gliss');
    expect(issues.find((item) => item.title.includes('interrupts'))?.cueIndex).toBe(2);
    expect(issues.find((item) => item.title.includes('compresses'))?.detail).toContain('12.5%');
    expect(issues.find((item) => item.title.includes('parts with motion off'))?.detail).toContain('Slot 3');
    s.cues[2].trigger = { kind: 'beats', value: 8 };
    expect(preflight(s, buildPatch(s.fixtures)).some((item) => item.title.includes('interrupts'))).toBe(
      false,
    );
    const root = { innerHTML: '', remove() {} };
    vi.stubGlobal('document', { createElement: () => root, body: { append() {} } });
    vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {}, print() {} });
    printPlan(s);
    expect(root.innerHTML).toContain('Gliss &lt;wind&gt;');
    expect(root.innerHTML).toContain('Slot 3 · Step 2');
    expect(root.innerHTML).toContain('0.375');
    expect(root.innerHTML).not.toContain('<wind>');
    expect(root.innerHTML).toContain('oa-p-parts');
    expect(root.innerHTML).toContain('viewBox="-4 0 128 12"');
  });

  it.each(['timeline', 'stack'] as const)(
    'renders a delayed color change after %s player recovery',
    async (mode) => {
      const show = rig();
      const archive = await packPlayer({ mode, show, audio: 'clock', sensitivity: 1 });
      const { plan } = await unpackPlayer(archive.bytes);
      expect(plan.show).toEqual(show);
      expect((await packPlayer(plan)).digest).toBe(archive.digest);
      const p = new PlayerCore(plan.show, mode, () => EMPTY_AUDIO_ANALYSIS);
      if (mode === 'timeline') p.command('seek', 0, 5);
      else p.command('load', 0, 2);
      p.command('go', 0);
      const rgb = (time: number) => [...p.tick(time).rgb.get('x1')!];
      expect(rgb(2000)).toEqual([255, 0, 0]);
      // This is a color-only change, so the peak stays at full intensity.
      expect(rgb(2500)).toEqual([255, 0, 85]);
      expect(rgb(3000)).toEqual([255, 0, 255]);
      expect(rgb(3500)).toEqual([85, 0, 255]);
      expect(rgb(4000)).toEqual([0, 0, 255]);
      if (mode === 'stack') {
        expect(p.status()).toMatchObject({ cue: 2, remaining: 0.25 });
        p.tick(4250);
        expect(p.status().cue).toBe(3);
      }
    },
  );
});
