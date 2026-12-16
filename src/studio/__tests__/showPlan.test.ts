import { afterEach, describe, expect, it, vi } from 'vitest';
import { assistantExamples } from '../assistantExamples';
import { History } from '../history';
import { validateShow } from '../model';
import { buildPatch } from '../patch';
import { createShow } from '../presets';
import { fieldSource, setKept } from '../programFields';
import { activeRoles, builtIn, demoMap, initialDirection, stageMap } from '../score';
import { buildPlan, planContext, planSteps, suggestPlan } from '../showPlan';

const here = { cue: 1, layer: 1, fixture: 0 };
const first = { cue: 0, layer: 0, fixture: -1 };

afterEach(() => vi.unstubAllGlobals());

describe('Show assistant preview and approval', () => {
  it('records assistant sources on the reviewed cue, layer and stored playback without mutating the show', () => {
    const show = createShow('arena');
    show.cues[0].layers[0].program = { fields: { speed: 'operator' } };
    const original = structuredClone(show);
    const draft = buildPlan(show, first, 'cue 1 fade 0.37\ncue 1 layer 1 zoom 18\nexecutor 2 cue 1').show;
    const cue = draft.cues[0];
    expect(fieldSource(cue, 'fade')).toBe('assistant');
    expect(fieldSource(cue.layers[0], 'zoom')).toBe('assistant');
    expect(fieldSource(cue.layers[0], 'speed')).toBe('operator');
    expect(fieldSource(cue.layers[0], 'gobo')).toBeUndefined();
    expect(fieldSource(draft.executors![0].steps[0].layers[0], 'zoom')).toBe('assistant');
    expect(show).toEqual(original);
    const fresh = buildPlan(show, first, 'start arena\ncue 1 fade 0.37').show;
    expect(fieldSource(fresh.cues[0], 'fade')).toBe('assistant');
  });
  it('retains saved fields when rescoring and refuses explicit edits until released', () => {
    const show = createShow('arena');
    const layer = show.cues[0].layers[0];
    layer.zoom = 9;
    layer.program = { fields: { zoom: 'operator' } };
    expect(planContext(show, first)).toContain('layer.zoom');
    expect(() => buildPlan(show, first, 'cue 1 layer 1 zoom 18')).toThrow(/Protected zoom/);
    const result = buildPlan(show, first, 'rescore nocturne').show;
    const saved = result.cues[0].layers.find((l) => l.id === layer.id)!;
    expect(saved.zoom).toBe(9);
    expect(fieldSource(saved, 'zoom')).toBe('operator');
    setKept(layer, 'zoom', false);
    const changed = buildPlan(show, first, 'cue 1 layer 1 zoom 18').show;
    expect(fieldSource(changed.cues[0].layers[0], 'zoom')).toBe('assistant');
  });
  it('reviews only the changed blades on a multi-layer edit without copying the first frame', () => {
    const source = createShow();
    const s = buildPlan(source, first, 'cue 1 layer 1 frame trapezoid\ncue 2 layer 1 frame diamond').show;
    const plan = buildPlan(s, first, 'cue 1-2 layer 1 blade top 0%, blade left angle -2');
    expect(plan.changes).toHaveLength(2);
    expect(plan.changes[0].fields.map((f) => [f.before, f.after])).toEqual([
      ['18% · 0°', '0% · 0°'],
      ['24.5% · 14°', '24.5% · -2°'],
    ]);
    expect(plan.show.cues[1].layers[0].framing).toEqual({
      cuts: [0, 0.18, 0.18, 0.18],
      angles: [0, 0, 0, -2],
      rotation: 45,
    });
    expect(s.cues[0].layers[0].framing?.angles[3]).toBe(14);
    expect(source.cues[0].layers[0].framing).toBeUndefined();
    expect(() => buildPlan(s, first, 'cue 1-2 layer 1 blade top 2%, blade left angle -31')).toThrow();
  });
  it('starts from a shared rig shape on layers and executor steps, and refuses partial edits of mixed defaults', () => {
    const s = buildPlan(
      createShow('blank'),
      first,
      [
        'add 2 moving_head truss',
        'fixtures truss frame diamond',
        'cue 1 layer 1 target truss',
        'executor 2 cue 1',
      ].join('\n'),
    ).show;
    const p = buildPlan(
      s,
      first,
      'cue 1 layer 1 blade left 25%\nexecutor 2 step 1 layer 1 blade right angle -4',
    ).show;
    const base = s.fixtures[0].framing;
    expect(p.cues[0].layers[0].framing).toEqual({ ...base, cuts: [0.18, 0.18, 0.18, 0.25] });
    expect(p.executors![0].steps[0].layers[0].framing).toEqual({ ...base, angles: [0, -4, 0, 0] });
    const mixed = buildPlan(s, first, 'fixtures 2 frame letterbox').show;
    for (const command of [
      'blade left 25%',
      'frame rotate 0',
      'frame cuts 10 20 10 20',
      'frame cuts 10 20 10 20, frame angles 0 0 0 0',
    ])
      expect(() => buildPlan(mixed, first, 'cue 1 layer 1 ' + command)).toThrow(/mixed framing/i);
    const explicit = buildPlan(
      mixed,
      first,
      'cue 1 layer 1 frame cuts 10 20 10 20, frame angles 0 -8 0 8, frame rotate 0',
    ).show;
    expect(explicit.cues[0].layers[0].framing).toEqual({
      cuts: [0.1, 0.2, 0.1, 0.2],
      angles: [0, -8, 0, 8],
      rotation: 0,
    });
    const preset = buildPlan(mixed, first, 'cue 1 layer 1 frame portrait, blade top 10%').show;
    expect(preset.cues[0].layers[0].framing?.cuts).toEqual([0.1, 0.31, 0.09, 0.31]);
    expect(
      buildPlan(preset, first, 'cue 1 layer 1 blade left 15%').show.cues[0].layers[0].framing?.cuts,
    ).toEqual([0.1, 0.31, 0.09, 0.15]);
    expect(mixed.cues[0].layers[0].framing).toBeUndefined();
  });
  it('reviews fixture defaults and linked beam changes in palettes, cues and stored steps', () => {
    const s = buildPlan(
      createShow('blank'),
      first,
      [
        'add 2 moving_head truss',
        'fixtures 1 frame box',
        'cue 1 layer 1 frame portrait',
        'executor 2 cue 1',
        'palette beam store Special',
        'palette last link cue 1 layer 1',
        'palette last link executor 2 step 1 layer 1',
      ].join('\n'),
    ).show;
    const p = buildPlan(s, first, 'fixtures 1 blade top 3%\npalette last beam blade left 10%');
    const context = planContext(p.show, { ...first, fixture: 0 });
    expect(context).toContain('frame cuts 3 17 17 17, frame angles 0 0 0 0, frame rotate 0');
    expect(context).toContain('Palette 1 beam Special frame cuts 9 31 9 10');
    const touched = p.changes.map((c) => [c.type, c.fields.map((f) => f.after)]);
    expect(touched).toEqual(
      expect.arrayContaining([
        ['fixture', ['3% · 0°']],
        ['palette', ['10% · 0°']],
        ['cue', ['10% · 0°']],
        ['executor', ['10% · 0°']],
      ]),
    );
    expect(p.show.cues[0].layers[0].framing?.cuts[3]).toBe(0.1);
    expect(s.cues[0].layers[0].framing?.cuts[3]).toBe(0.31);
  });
  it('reviews aperture and diffusion as percentages without changing the gobo', () => {
    const s = createShow();
    s.cues[0].layers[0].gobo = 'dots';
    const plan = buildPlan(s, first, 'cue 1 layer 1 iris 0%, frost 55%');
    expect(plan.show.cues[0].layers[0]).toMatchObject({ iris: 0, frost: 0.55, gobo: 'dots' });
    expect(plan.changes[0].fields.map((f) => f.after)).toEqual(['0%', '55%']);
    expect(s.cues[0].layers[0].iris).toBeUndefined();
    expect(() => buildPlan(s, first, 'cue 1 layer 1 iris 60%, frost 105%')).toThrow();
  });
  it('reviews stack rules at the incoming cue, including clearing a threshold to manual GO', () => {
    const s = createShow();
    s.cues[2].trigger = { kind: 'hit', signal: 'hat', value: 65.25 };
    const reset = buildPlan(s, first, 'cue 3 trigger go');
    expect(reset.position.cue).toBe(2);
    expect(reset.changes).toHaveLength(1);
    expect(reset.changes[0]).toMatchObject({
      type: 'cue',
      cue: 2,
      fields: [{ label: 'Stack trigger', before: 'Hi-hat 65.25%', after: 'GO' }],
    });
    expect(reset.show.cues[2]).not.toHaveProperty('trigger');
    const plan = buildPlan(s, first, 'cue 2 trigger follow 0.25\ncue 3 trigger beats .125');
    expect(plan.changes.map((c) => c.fields[0].after)).toEqual(['Follow + 0.25 s', '0.125 beats']);
    expect(planContext(plan.show, first, '')).toContain('Stack 0.125 beats');
    expect(() => buildPlan(s, first, 'cue 3 trigger hit hat 65.25%')).toThrow(/unchanged/);
    expect(() => buildPlan(s, first, 'cue 3 trigger go\ncue 2 trigger beats 0')).toThrow();
    expect(s.cues[2].trigger?.kind).toBe('hit');
  });

  it('warns about linked optics against the final draft without enabling playback motion', () => {
    const s = createShow();
    const draft = (suffix = '') =>
      buildPlan(
        s,
        first,
        'executor 4 stack 1-3\npalette point store Key\npalette last link executor 4 step 2 layer 1' + suffix,
      );
    const p = draft();
    expect(p.steps[2].detail).toContain('Motion off on slot 4');
    expect(draft('\npalette "Key" point up 1').steps[3].detail).toContain('Motion off on slot 4');
    expect(p.steps[1].detail).not.toContain('Motion off');
    expect(p.checks.some((c) => c.title === 'Playback motion is off')).toBe(true);
    expect(p.show.executors![0].motion).toBe(false);
    expect(s.executors).toBeUndefined();
    for (const suffix of ['executor 4 motion on', 'palette 1 unlink', 'executor 4 cue 3']) {
      const resolved = draft('\n' + suffix);
      expect(resolved.steps[2].detail).not.toContain('Motion off');
      expect(resolved.checks.some((c) => c.title === 'Playback motion is off')).toBe(false);
    }
  });
  it('tracks copied masters and cross-slot edits by ID despite renumbering', () => {
    const s = createShow();
    const plan = buildPlan(
      s,
      first,
      [
        'palette color store Blue',
        'palette beam store Lens',
        'palette last link cue 1 layer 1',
        'executor 3 cue 1',
        'executor 6 cue 1',
        'executor 8 cue 1',
        'executor 8 motion on',
        'palette 1 link executor 3 step 1 layer 1',
        'palette 2 beam zoom 4',
        'palette 1 remove',
      ].join('\n'),
    );
    expect(plan.steps[3].detail).toContain('Motion off on slot 3');
    expect(plan.steps[4].detail).toContain('Motion off on slot 6');
    expect(plan.steps[5].detail).not.toContain('Motion off');
    expect(plan.steps[7].detail).not.toContain('Motion off');
    expect(plan.steps[8].detail).toContain('Motion off on slots 3, 6.');
    const update = buildPlan(plan.show, first, 'executor 8 motion off');
    expect(update.steps[0].detail).toContain('Motion off on slot 8');
  });
  it('runs each advertised recipe on a fresh arena through the real planner', () => {
    const show = createShow();
    const untouched = structuredClone(show);
    const recipes = assistantExamples(show, first);
    for (const [label, script] of Object.values(recipes).flat()) {
      const plan = buildPlan(show, first, script);
      expect(
        plan.steps.map((step) => step.line),
        label,
      ).toEqual(planSteps(script));
      expect(plan.changes.length, label).toBeGreaterThan(0);
      expect(buildPatch(plan.show.fixtures).valid, label).toBe(true);
      expect(plan.replaces, label).toBe(script.startsWith('start '));
    }
    expect(show).toEqual(untouched);
  });

  it('offers valid rig edits even at the end of a short fixture list', () => {
    const show = createShow();
    const pos = { ...first, fixture: show.fixtures.length - 2 };
    const [, script] = assistantExamples(show, pos).Rig.find(([label]) => label === 'Grid')!;
    const plan = buildPlan(show, pos, script);
    expect(plan.changes.map((change) => change.fixture)).toEqual([pos.fixture, pos.fixture + 1]);
    expect(assistantExamples(createShow('strip120'), first).Rig.map(([name]) => name)).not.toContain('Grid');
  });

  it('shows a single review across settings, patch and cue edits, then undoes/redoes it in one step', () => {
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { setItem });
    const history = new History(createShow(), 'preview-only');
    const before = structuredClone(history.show);
    const plan = buildPlan(
      history.show,
      here,
      [
        'cue current layer current fixtures 2-4',
        'cue 2 focus fixtures 1-4 pan -20 tilt 15',
        'fixtures 1-2 name Front line',
        'master 72%',
        'group truss 45%',
        'bpm 134',
        'venue 32 14 10 rock',
      ].join('\n'),
    );
    expect(setItem).not.toHaveBeenCalled();
    expect(history.show).toEqual(before);
    expect(history.undoable).toBe(false);
    expect(plan.replaces).toBe(false);
    expect(plan.position).toEqual(here);
    expect(plan.show).toMatchObject({
      master: 0.72,
      levels: { truss: 0.45 },
      bpm: 134,
      venue: { width: 32, height: 14, depth: 10, backdrop: 'rock' },
    });
    const cueDiff = plan.changes.find((change) => change.cue === 1)!;
    expect(cueDiff.fields).toContainEqual(expect.objectContaining({ before: 'Group', after: '2, 3, 4' }));
    expect(cueDiff.fields.filter((f) => f.after === '-20°, 15°')).toHaveLength(4);
    expect(plan.changes.filter((change) => change.type === 'fixture').map((row) => row.fixture)).toEqual([
      0, 1,
    ]);
    expect(plan.changes.find((change) => change.type === 'show')?.fields).toContainEqual({
      label: 'BPM',
      before: String(before.bpm),
      after: '134',
    });
    history.show = plan.show;
    history.commit();
    expect(setItem).toHaveBeenCalledExactlyOnceWith('preview-only', JSON.stringify(plan.show));
    history.move(false);
    expect(history.show).toEqual(before);
    expect(history.undoable).toBe(false);
    history.move(true);
    expect(history.show).toEqual(plan.show);
    expect(history.redoable).toBe(false);
  });

  it('keeps the selected cue and layer by identity through insertions', () => {
    const show = createShow();
    const plan = buildPlan(
      show,
      here,
      [
        'insert cue at 0:06 Pulse',
        'cue current add layer wings Halo',
        'cue current layer current rename Original',
      ].join('\n'),
    );
    expect(plan.position).toMatchObject({ cue: 2, layer: 2 });
    expect(plan.show.cues[1].name).toBe('Pulse');
    expect(plan.show.cues[2].id).toBe(show.cues[1].id);
    expect(plan.show.cues[2].layers[0].name).toBe('Halo');
    expect(plan.show.cues[2].layers[2]).toEqual({
      ...show.cues[1].layers[1], name: 'Original', program: { fields: { name: 'assistant' } },
    });
  });

  it.each([
    ['cue 2 remove', 'cue current rename Wrong cue'],
    ['cue 2 remove', 'cues current rename Wrong cue'],
    ['cue 2 layer 2 remove', 'cue 2 layer current rename Wrong layer'],
    ['cue 2 layer 2 remove', 'cue 2 layers current rename Wrong layer'],
    ['rescore prism', 'cue current layer current mute'],
  ])('refuses a stale current selector after %s, including %s', (remove, edit) => {
    const show = createShow();
    const before = structuredClone(show);
    expect(() => buildPlan(show, here, [remove, edit].join('\n'))).toThrow(/Step 2.*(removed|current)/i);
    expect(show).toEqual(before);
  });

  it.each([
    ['fixtures 2 patch 40 1', /overlap/i],
    ['cue 2 layer 1 fixtures 1,9999', /range/i],
    ['duration 30', /last cue/i],
    ['start winter', /first line/i],
    ['master 70%; start waves', /command|level/i],
    ['arm output', /unknown/i],
    ['rescore constructor', /style/i],
  ] as const)('rejects %s without partially applying earlier domains', (last, reason) => {
    const show = createShow();
    const before = structuredClone(show);
    const run = () =>
      buildPlan(
        show,
        here,
        ['show name New show', 'cue 3 layer 1 teal, half speed', 'fixtures 1 patch 40 1', last].join('\n'),
      );
    expect(run).toThrow(/Step 4/);
    expect(run).toThrow(reason);
    expect(show).toEqual(before);
  });

  it('does not offer an undo entry for a batch that cancels itself', () => {
    const show = createShow();
    expect(() => buildPlan(show, here, `bpm 135\nbpm ${show.bpm}`)).toThrow(/unchanged/i);
  });
});

describe('Show assistant rig replacement', () => {
  it('restores the old patch and redoes the exact new show without regenerating fixture IDs or channels', () => {
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { setItem });
    const history = new History(createShow('strip120'));
    const source = structuredClone(history.show);
    const plan = buildPlan(
      history.show,
      first,
      'start waves x4-bar-20-89+jdc1-easy-11\nshow name Vertical waves',
    );
    const next = JSON.stringify(plan.show);
    expect(setItem).not.toHaveBeenCalled();
    history.show = plan.show;
    history.commit();
    history.move(false);
    expect(history.show).toEqual(source);
    history.move(true);
    expect(JSON.stringify(history.show)).toBe(next);
    expect(history.saved).toBe(true);
  });

  it.each([
    ['waves x4-bar-20-89+jdc1-easy-11', 132, 25, 2412, 'x4-bar-20-89', 89],
    ['sandstone rivale-42', 88, 8, 88, 'rivale-42', 42],
    ['breakup vl3600-54', 32, 4, 32, 'vl3600-54', 54],
  ] as const)(
    'starts %s with its real seven cues and complete channel map',
    (study, count, universes, pixels, mode, slots) => {
      const original = createShow();
      const plan = buildPlan(original, here, `start ${study}\ncue current layer current rename New opening`);
      expect(plan.replaces).toBe(true);
      expect(plan.position).toEqual(first);
      expect(plan.show.cues).toHaveLength(7);
      expect(plan.show.cues[0].layers[0].name).toBe('New opening');
      expect(plan.show.cues.some((c) => original.cues.some((o) => o.id === c.id))).toBe(false);
      expect(plan.show.fixtures).toHaveLength(count);
      expect(plan.pixels).toBe(pixels);
      expect(plan.universes).toBe(universes);
      expect(buildPatch(plan.show.fixtures).valid).toBe(true);
      const accents = plan.show.fixtures.filter((f) => f.optic === 'hybrid');
      expect(accents).toHaveLength(mode === 'x4-bar-20-89' ? 12 : 0);
      expect(
        plan.show.fixtures.every((f) =>
          f.optic === 'hybrid'
            ? f.personality?.catalog === 'jdc1-easy-11' && f.personality.channels.length === 11
            : f.personality?.catalog === mode && f.personality.channels.length === slots,
        ),
      ).toBe(true);
      expect(plan.changes.filter((row) => row.type === 'fixture' && row.fixture === undefined)).toHaveLength(
        original.fixtures.length,
      );
    },
  );

  it.each([
    'start arena rivale-42',
    'start waves rivale-65',
    'start __proto__',
    'start sandstone constructor',
  ])('rejects unavailable template or mismatched fixture package %s', (line) => {
    const show = createShow();
    const original = structuredClone(show);
    expect(() => buildPlan(show, here, line)).toThrow(/Step 1/);
    expect(show).toEqual(original);
  });

  it('edits the entire 400-fixture festival rig and resolves masks against new IDs', () => {
    const show = createShow('strip120');
    const plan = buildPlan(
      show,
      first,
      [
        'start amphitheatre',
        'fixtures 1-400 name Festival',
        'cue all layer 1 fixtures 1-400',
        'cue current layer 1 half speed',
      ].join('\n'),
    );
    const ids = plan.show.fixtures.map((f) => f.id);
    expect(ids).toHaveLength(400);
    expect(new Set(ids).size).toBe(400);
    expect(ids).not.toContain(show.fixtures[0].id);
    expect(plan.show.fixtures.at(-1)?.name).toBe('Festival 400');
    for (const cue of plan.show.cues) expect(cue.layers[0].mask).toEqual(ids);
    expect(plan.pixels).toBe(9408);
    expect(plan.universes).toBe(58);
    expect(validateShow(plan.show)).toBe(plan.show);
    expect(show.fixtures).toHaveLength(1);
  });
});

describe('Show assistant score and timing', () => {
  it('honors matching musical evidence, preserving names, timing, notes, and focus through a rescore', () => {
    const show = createShow();
    const map = demoMap(show.duration, show.bpm);
    show.cues = stageMap(map, builtIn('prism'), initialDirection, activeRoles(show.fixtures));
    show.cues[2].name = 'Guest solo';
    show.cues[2].focus[show.fixtures[0].id] = { pan: -12, tilt: 36 };
    const original = structuredClone(show);
    const mapBefore = structuredClone(map);
    const plan = buildPlan(show, first, 'rescore nocturne', map);
    expect(plan.steps[0].detail).toContain('Analyzed song');
    for (const [i, { layers, ...metadata }] of plan.show.cues.entries()) {
      const { layers: old, ...before } = show.cues[i];
      expect(metadata).toEqual({ ...before, program: { fields: { layers: 'assistant' } } });
      expect(layers.every((l) => old.every((o) => o.id !== l.id))).toBe(true);
    }
    expect(plan.show.cues.map((c) => c.layers[0].colors)).not.toEqual(
      show.cues.map((c) => c.layers[0].colors),
    );
    const stale = buildPlan(show, first, 'cue 2 shift 0.5\nrescore velvet', map);
    expect(stale.steps[1].detail).toContain('Existing cue structure');
    expect(stale.show.cues[1].time).toBe(show.cues[1].time + 0.5);
    expect(show).toEqual(original);
    expect(map).toEqual(mapBefore);
  });

  it('never carries a previous analysis across a replacement, even with identical cue times', () => {
    const show = createShow();
    const map = demoMap(show.duration, show.bpm);
    map.moments = show.cues.map((c, i) => ({ ...map.moments[i], time: c.time }));
    expect(buildPlan(show, first, 'rescore prism', map).steps[0].detail).toContain('Analyzed song');
    expect(buildPlan(show, first, 'start arena\nrescore prism', map).steps[1].detail).toContain(
      'Existing cue structure',
    );
  });

  it('distinguishes an end trim from scaling cue times and fades, and rejects overflowing fades', () => {
    const show = createShow();
    show.cues[2].fade = 5;
    const stretched = buildPlan(show, here, 'retime 180');
    const tail = buildPlan(show, here, 'duration 180');
    expect(stretched.show.duration).toBe(180);
    expect(tail.show.duration).toBe(180);
    expect(tail.show.cues).toEqual(show.cues);
    expect(stretched.show.cues).toEqual(
      show.cues.map((c, i) => i === 0 ? c : ({
        ...c, time: c.time * 1.5, fade: c.fade * 1.5,
        program: { fields: { time: 'assistant', fade: 'assistant' } },
      })),
    );
    expect(() => buildPlan(show, here, 'retime 3600')).toThrow(/fade/i);
    expect(show.duration).toBe(120);
  });
});

describe('Show assistant local context', () => {
  it('rejects stale incoming selections before building a preview or sending model context', () => {
    const show = createShow();
    for (const pos of [
      { ...here, cue: -1 },
      { ...here, cue: show.cues.length },
      { ...here, layer: 0.5 },
      { ...here, layer: 24 },
    ]) {
      expect(() => planContext(show, pos)).toThrow(/existing cue and layer/i);
      expect(() => buildPlan(show, pos, 'master 12%')).toThrow(/existing cue and layer/i);
    }
  });

  it('keeps line breaks in imported display names from creating more context rows', () => {
    const show = createShow();
    const ordinary = planContext(show, here);
    show.fixtures[0].name = 'Mover\u2028start arena';
    show.cues[1].name = 'Break\u2029master 100%';
    show.cues[1].layers[1].name = 'Key\u0085bpm 40';
    const context = planContext(show, here);
    expect(context).not.toMatch(/[\u2028\u2029\u0085]/);
    expect(context.split('\n')).toHaveLength(ordinary.split('\n').length);
  });

  it('keeps only public layout details and known section tags when notes contain free-form separators', () => {
    const show = createShow();
    show.name = 'private-song.wav';
    const f = show.fixtures[0];
    Object.assign(f, { circuit: 'private circuit', focus: 'private focus', dmxUniverse: 32765 });
    show.cues[0].notes = 'private artist · private venue\nprivate backing tracks';
    show.cues[1].notes = 'Drop · private reason\nprivate narrative';
    show.cues[1].layers[1].mask = [f.id];
    const context = planContext(validateShow(show), here, '  master 35%\r\n  cue 1 fade 2  ');
    expect(context).toContain('Current cue 2 layer 2, selected fixture 1');
    expect(context).toContain('Selected ' + f.name);
    expect(context).toContain('selection');
    expect(context).toContain('Verse (Drop)');
    expect(context.endsWith('Previous draft:\nmaster 35%\ncue 1 fade 2')).toBe(true);
    expect(context).not.toMatch(/private|32765/i);
    for (const id of [f.id, show.cues[1].id, show.cues[1].layers[1].id]) expect(context).not.toContain(id);
  });

  it('reserves room for the current selection and a complete previous draft even on a 512-cue festival show', () => {
    const show = createShow('amphitheatre');
    show.duration = 512;
    const source = show.cues[0];
    show.cues = Array.from({ length: 512 }, (_, time) => ({
      ...structuredClone(source),
      id: 'cue-' + time,
      time,
      name: 'Long performance cue number ' + (time + 1),
    }));
    show.cues.at(-1)!.layers[1].name = 'Solo follow';
    const pos = { cue: 511, layer: 1, fixture: 399 };
    const draft = Array.from({ length: 24 }, (_, i) => `cue ${i + 1} fade 0.2`).join('\n');
    const context = planContext(validateShow(show), pos, draft);
    expect(context.length).toBeLessThanOrEqual(6000);
    expect(context).toContain('Current cue 512 layer 2, selected fixture 400');
    expect(context).toContain('512 cues, 400 fixtures');
    expect(context).toContain('Long performance cue number 512');
    expect(context).toContain('Layer 2 Solo follow');
    expect(context.endsWith(draft)).toBe(true);
    const tooLong = Array(24)
      .fill('cue 1 note ' + 'x'.repeat(229))
      .join('\n');
    expect(() => planContext(show, pos, tooLong)).toThrow(/draft.*too long/i);
  });

  it('normalizes blank lines and CRLF but rejects oversized plans, control characters and empty drafts', () => {
    const oneLine = 'cue 1 note ' + 'x'.repeat(229);
    expect(oneLine).toHaveLength(240);
    expect(planSteps(' \r\n  master 50% \r\n\r\n' + oneLine + '\n')).toEqual(['master 50%', oneLine]);
    expect(planSteps('bpm 130\n'.repeat(24))).toHaveLength(24);
    for (const input of [' ', oneLine + 'x', 'bpm 130\n'.repeat(25), 'bpm\u0000120', 'master 50%\rbpm 120'])
      expect(() => planSteps(input)).toThrow();
  });
});

function localModel(reply: unknown, status = 200) {
  const show = createShow();
  const controller = new AbortController();
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json(reply, { status }));
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
  return {
    show,
    controller,
    request,
    ask: (brief = '  Calm the opening  ', draft = '') =>
      suggestPlan(brief, show, here, draft, controller.signal),
  };
}

describe('Show assistant model boundary', () => {
  it('sends a bounded context only to the local director, then requires a separate review of the proposal', async () => {
    const s = localModel({ commands: ['  master 65%  ', 'cue 1 layer lead half speed'] });
    const before = structuredClone(s.show);
    const draft = 'cue 1 layer lead half speed';
    const reply = await s.ask(undefined, draft);
    expect(reply).toBe('master 65%\n' + draft);
    expect(s.request).toHaveBeenCalledTimes(1);
    const [url, init] = s.request.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:5193/api/direct');
    expect(init).toMatchObject({
      method: 'POST',
      cache: 'no-store',
      headers: { 'X-Studio-Input': 'director' },
    });
    expect(JSON.parse(String(init.body))).toEqual({
      task: 'plan',
      brief: 'Calm the opening',
      context: planContext(s.show, here, draft),
    });
    expect(buildPlan(s.show, here, reply).show.master).toBe(0.65);
    expect(s.show).toEqual(before);
  });

  it('makes no request for invalid briefs, oversized drafts, hosted pages, or canceled jobs', async () => {
    const s = localModel({ commands: ['master 70%'] });
    await expect(s.ask(' ')).rejects.toThrow(/1,600/);
    await expect(s.ask('x'.repeat(1601))).rejects.toThrow(/1,600/);
    await expect(s.ask('Make it warm', 'x'.repeat(241))).rejects.toThrow(/240/);
    vi.stubGlobal('location', { origin: 'https://lighting.example' });
    await expect(s.ask()).rejects.toThrow(/launcher/i);
    s.controller.abort();
    await expect(s.ask()).rejects.toMatchObject({ name: 'AbortError' });
    expect(s.request).not.toHaveBeenCalled();
  });

  it('discards a late completion after cancellation even if the provider ignored the abort signal', async () => {
    const s = localModel({ commands: ['start arena'] });
    const response = s.ask();
    s.controller.abort();
    await expect(response).rejects.toMatchObject({ name: 'AbortError' });
    expect(s.request).toHaveBeenCalledTimes(1);
  });

  it.each([
    { commands: null },
    { commands: 'master 10%' },
    { commands: [] },
    { commands: [null] },
    { commands: ['master 20%', {}] },
    { commands: ['  '] },
    { commands: ['bpm 100\nstart arena'] },
    { commands: ['bpm 120\rstart waves'] },
    { commands: ['master\u202825%'] },
    { commands: ['bpm\u2029120'] },
    { commands: ['master\u008510%'] },
    { commands: ['cue 1 note ' + 'z'.repeat(230)] },
    { commands: Array(25).fill('master 10%') },
  ])('refuses malformed or injected model output %#', async (reply) => {
    const s = localModel(reply);
    await expect(s.ask()).rejects.toThrow();
  });

  it('never applies an unrecognized model command after a valid step and surfaces explicit provider failures', async () => {
    const s = localModel({ commands: ['master 10%', 'connect bridge'] });
    const before = structuredClone(s.show);
    const script = await s.ask();
    expect(() => buildPlan(s.show, here, script)).toThrow(/Step 2.*unknown/i);
    expect(s.show).toEqual(before);
    await expect(localModel({ error: 'No loaded model' }, 503).ask()).rejects.toThrow('No loaded model');
  });
});
