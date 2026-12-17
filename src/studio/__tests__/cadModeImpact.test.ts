import { describe, expect, it } from 'vitest';
import { cadModeImpact } from '../cadModeImpact';
import { reviewCadModes } from '../cadModeFit';
import { cadReplacements } from '../cadReplacements';
import { bindSequence, makeExecutor } from '../executorDesign';
import { validateShow } from '../model';
import { productionNightfall } from '../nightfallRig';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { emptyDesk, modelKey, stepValue } from '../recipeDesk';
import { defaultSpread } from '../selectionGrid';
import { editTracking } from '../tracking';

const mode = (key: string) => factory.find((p) => p.catalog === key)!;
const lock = { owner: 'operator', kind: 'block', protected: true } as const;
const wash = 'rogue-r2x-wash-15';
function show(key = 'rivale-65') {
  const s = createShow('blank');
  s.fixtures = ['left', 'right'].map((id, i) =>
    applyPersonality(
      fixture('moving_head', 'truss', 0.2 + 0.6 * i, 0.3, 0.2, { name: id, id, dmxChannel: 1 + 128 * i }),
      mode(key),
      true,
    ),
  );
  return validateShow(s);
}

describe('CAD mode programming trace', () => {
  it('follows sparse boundaries by ordinal, not call number, with cue-only restoration and zero levels', () => {
    const s = show();
    s.cues[0].callNumber = 0.5;
    s.cues = editTracking(s.cues, {
      id: 'left',
      index: 0,
      operation: 'track',
      owner: 'operator',
      attr: 'blade1a',
      value: 0,
    });
    s.cues = editTracking(s.cues, {
      id: 'left',
      index: 2,
      operation: 'only',
      owner: 'operator',
      attr: 'blade1a',
      value: 0.45,
    });
    s.cues = editTracking(s.cues, {
      id: 'left',
      index: 5,
      operation: 'release',
      owner: 'operator',
      attr: 'blade1a',
      protect: false,
    });
    s.cues[0].tracking!.left.level = { ...lock, value: 0 };
    const report = cadModeImpact(validateShow(s), 'left', 'rivale-42', new Map())!;
    const spans = report.rows.filter((r) => r.kind === 'Tracking' && r.attribute === 'blade1a');
    expect(spans.map((r) => [r.first, r.last, r.status, r.protected])).toEqual([
      [1, 2, 'precision', true],
      [3, 3, 'precision', true],
      [4, 5, 'precision', true],
      [6, 7, 'preserved', false],
    ]);
    expect(spans[0].label).toContain('Cue 0.5 through Cue 2');
    expect(spans[0].detail).toContain('16-bit → 8-bit');
    expect(spans[0].detail).not.toContain('blade1a');
    expect(spans[2].detail).toContain('Restore');
    expect(spans[3].detail).toContain('Release');
    expect(report.rows.find((r) => r.kind === 'Tracking' && r.attribute === 'level')?.detail).toContain('0%');
    expect(report.blockers).toBe(0);
    expect(report.protected).toBe(report.rows.filter((row) => row.protected).length);
  });

  it('projects a blocked replacement without mutating Nightfall or masking the selected alternative', () => {
    const s = productionNightfall(false, 'redrocks');
    const head = s.fixtures[0],
      id = head.id;
    head.personality!.channels.find((ch) => ch.name === 'Color wheel')!.value = 17;
    const cue = s.cues[0];
    cue.tracking![id].fixedGobo = { ...lock, value: 'rivale-65:2' };
    const x = { ...makeExecutor(7, s.cues.slice(0, 3)), trackingPriority: 50 };
    x.steps[0].tracking = {
      [id]: {
        prism1: { ...lock, value: 'rivale-65:1@forward50' },
        prism2: { ...lock, value: 'rivale-65:1' },
      },
    };
    x.steps[1].assert = { fixtures: { [id]: ['prism1'] } };
    s.executors = [x];
    validateShow(s);
    const original = JSON.stringify(s);
    const choices = new Map([[id, wash]]);
    const blocked = cadModeImpact(s, id, wash, choices)!;
    const fits = cadModeImpact(s, id, 'rivale-42', choices)!;
    const wheel = fits.rows.find((r) => r.attribute === 'fixedGobo' && r.first === 1)!;
    expect(wheel).toMatchObject({ status: 'preserved', owner: 'operator', protected: true, last: 3 });
    expect(wheel.detail).toContain('Smoke rings');
    expect(wheel.detail).toContain('U1.035 → U1.024 · Byte 24');
    expect(wheel.detail).not.toContain('rivale-42');
    expect(wheel.detail).toContain('Byte 24');
    expect(fits.blockers).toBe(0);
    const independent = fits.rows.filter((r) => r.kind === 'Tracking' && r.playback === 7);
    expect(independent.find((r) => r.attribute === 'prism1')).toMatchObject({
      status: 'precision',
      first: 1,
      last: 3,
      detail: expect.stringContaining('Assert on Step 2'),
    });
    expect(independent.find((r) => r.attribute === 'prism2')?.status).toBe('preserved');
    expect(fits.rows.find((r) => r.kind === 'Patch')?.detail).toContain('Byte 17');
    expect(blocked.rows.find((r) => r.attribute === 'fixedGobo')?.status).toBe('blocked');
    expect(blocked.rows.find((r) => r.kind === 'Patch')?.status).toBe('blocked');
    expect(blocked.blockers).toBeGreaterThan(0);
    const color = blocked.rows.find((r) => r.attribute === 'color' && r.kind === 'Layer')!;
    expect(color.detail).toContain('CMY → RGBW');
    expect(color.detail).not.toContain('16-bit → 8-bit');
    expect(JSON.stringify(s)).toBe(original);
    expect(choices.get(id)).toBe(wash);
  });

  it('checks independent cells on muted fixtures and identifies a released cell as following its parent', () => {
    const s = show('rogue-r2x-wash-54');
    s.fixtures[0].enabled = false;
    s.cues[0].tracking = {
      left: {
        'cell:5:level': { ...lock, value: 0 },
        'cell:5:color': { ...lock, value: '#733ffa' },
      },
    };
    s.cues[1].tracking = {
      left: {
        'cell:5:level': { value: null, kind: 'move', owner: 'assistant' },
      },
    };
    const fits = cadModeImpact(validateShow(s), 'left', 'rogue-r2x-wash-54-ms', new Map())!;
    expect(fits).toMatchObject({ muted: true, blockers: 0 });
    const release = fits.rows.find((r) => r.attribute === 'cell:5:level' && r.first === 2)!;
    expect(release).toMatchObject({ last: 7, protected: false, owner: 'assistant' });
    expect(release.detail).toContain('Follow fixture');
    expect(release.detail).not.toContain('Layers');
    const blocked = cadModeImpact(s, 'left', wash, new Map())!;
    expect(blocked.rows.filter((row) => row.status === 'blocked' && row.kind === 'Tracking')).toHaveLength(3);
  });

  it('honors groups and masks, shows dark or disabled layer values and resolves shared playback only once', () => {
    const s = show();
    const q = s.cues[0];
    q.layers = [
      makeLayer({ name: 'Masked elsewhere', mask: ['right'], iris: 0.54 }),
      makeLayer({ name: 'Wrong group', target: 'ambient', iris: 0.9 }),
      makeLayer({
        name: 'Held iris',
        level: 0,
        iris: 0,
        target: 'truss',
        enabled: false,
        program: { origin: 'assistant', fields: { iris: 'operator' } },
      }),
    ];
    const master = makeExecutor(11, [q]);
    const linked = bindSequence(makeExecutor(15, [q]), [master], 11);
    s.executors = [master, linked];
    const result = cadModeImpact(validateShow(s), 'left', 'rivale-42', new Map())!;
    const affected = result.rows.filter((r) => r.attribute === 'iris' && r.first === 1);
    expect(affected).toHaveLength(2);
    expect(affected[1]).toMatchObject({
      playback: 11,
      status: 'precision',
      protected: true,
      owner: 'operator',
    });
    expect(affected[1].label).toContain('Disabled');
    expect(affected[1].label).toContain('Dark');
    expect(affected[1].label).toContain('Shared with playback 15');
    expect(affected[1].detail).toContain('0%');
    expect(affected[1].detail).toContain('16-bit → 5 indexed positions');
    expect(result.rows.some((r) => /Masked elsewhere|Wrong group/.test(r.label))).toBe(false);
  });

  it('recomputes recipes with all staged modes and flags a lost member even when the group can still run', () => {
    const s = show();
    const d = (s.desk = emptyDesk());
    d.groups = [{ n: 1, name: 'Pair', points: s.fixtures.map(({ id }, x) => ({ id, x, y: 0, z: 0 })) }];
    d.presets = [
      {
        n: 4,
        name: 'Spot',
        scope: 'global',
        models: [modelKey(s.fixtures[0])],
        attr: 'zoom',
        bpm: 0,
        master: 0,
        steps: [stepValue(12)],
      },
    ];
    s.cues[1].recipes = [{ group: 1, preset: 4, part: 0, spread: defaultSpread, timed: true }];
    const recipe = (choices: Map<string, string>) =>
      cadModeImpact(s, 'left', 'rivale-42', choices)!.rows.find((r) => r.kind === 'Recipe')!;
    expect(recipe(new Map())).toMatchObject({
      status: 'blocked',
      first: 2,
      detail: expect.stringContaining('2 → 1 members'),
    });
    const staged = new Map([['right', 'rivale-42']]);
    expect(recipe(staged).detail).toContain('no compatible members');
    d.presets[0].models!.push(modelKey(applyPersonality(s.fixtures[0], mode('rivale-42'))));
    expect(recipe(staged).status).toBe('preserved');
    expect(() => cadReplacements(s, new Map(staged).set('left', 'rivale-42'))).not.toThrow();
  });

  it('checks actuator limits in world space and keeps dormant calibration separate from active measurements', () => {
    const s = show('x4-bar-20-89');
    s.fixtures[0].rotation = 90;
    s.cues[0].focus.left = { pan: 120, tilt: 0 };
    const x = makeExecutor(6, [s.cues[0]]);
    s.executors = [x];
    s.cues[0].focus.left.pan = 90;
    const result = cadModeImpact(validateShow(s), 'left', 'x4-bar-20-88', new Map())!;
    const blocked = result.rows.filter((r) => r.status === 'blocked');
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ kind: 'Focus', attribute: 'pan', playback: 6, first: 1 });
    expect(blocked[0].detail).toContain('tilt motor limit');

    const head = show();
    head.fixtures[0].photometry = {
      mode: 'rivale-42',
      source: 'Lab',
      distance: 10,
      samples: [{ zoom: 12, field: 14, lux: 3000 }],
    };
    const report = cadModeImpact(validateShow(head), 'left', 'rivale-42', new Map())!;
    expect(report.blockers).toBe(0);
    expect(report.rows.find((r) => r.kind === 'Calibration')).toMatchObject({
      status: 'review',
      detail: expect.stringContaining('active again'),
    });
  });

  it('checks per-cell recorded and playback claims, part timing and lost RGBW resolution', () => {
    const s = show('rogue-r2x-wash-54');
    const x = { ...makeExecutor(8, [s.cues[0]]), trackingPriority: 70 };
    x.steps[0].tracking = { left: { 'cell:4:color': { ...lock, value: '#abec32' } } };
    x.steps[0].transition = {
      individual: { left: { color: { start: 0.2, end: 0.75, ease: 'linear' } } },
      parts: [
        {
          number: 1,
          name: 'Reveal',
          fixtures: ['left'],
          lanes: ['color'],
          delay: 0.2,
          duration: 1,
          ease: 'smooth',
        },
      ],
    };
    x.steps[0].assert = { fixtures: { left: ['cell:4:color'] }, parts: [1] };
    s.executors = [x];
    s.take = [
      { action: 'reclaim', at: 1, executor: x.id, target: { fixture: 'left', attr: 'cell:4:color' } },
    ];
    const blocked = cadModeImpact(validateShow(s), 'left', wash, new Map())!;
    expect(blocked.rows.filter((r) => r.status === 'blocked').map((r) => r.kind)).toEqual(
      expect.arrayContaining(['Tracking', 'Assert', 'Recorded assert']),
    );
    const collapsed = cadModeImpact(s, 'left', 'rogue-r2x-wash-33', new Map())!;
    const rows = collapsed.rows.filter((r) => r.playback === 8);
    expect(rows.find((r) => r.kind === 'Individual fade')?.detail).toContain('20%–75%');
    expect(rows.find((r) => r.kind === 'Cue part')?.detail).toContain('Assert part');
    expect(rows.find((r) => r.kind === 'Tracking')?.status).toBe('precision');
    expect(rows.find((r) => r.kind === 'Assert')?.status).toBe('preserved');
  });

  it('reports active calibration, skips unknown IDs and never contradicts a fit in the selection table', () => {
    const s = show();
    s.fixtures[0].panRate = 60;
    expect(
      cadModeImpact(s, 'left', 'rivale-42', new Map())!.rows.find((r) => r.kind === 'Calibration')?.status,
    ).toBe('blocked');
    expect(cadModeImpact(s, 'left', 'unlisted', new Map())).toBeUndefined();
    expect(cadModeImpact(s, 'missing', 'rivale-42', new Map())).toBeUndefined();
    let fits = 0;
    for (const p of factory) {
      const baseline = show(p.catalog!);
      baseline.fixtures.length = 1;
      const options = reviewCadModes(baseline, 'left', new Map())!.rows;
      expect(options).toHaveLength(factory.length - 1);
      for (const item of options) {
        const report = cadModeImpact(baseline, 'left', item.key, new Map())!;
        const source = p.catalog + ' → ' + item.key;
        expect(report.rows.length, source).toBe(
          report.blockers + report.precision + report.review + report.preserved,
        );
        if (!item.fit) continue;
        fits++;
        expect(report.blockers, source).toBe(0);
        expect(() => cadReplacements(baseline, new Map([['left', item.key]])), source).not.toThrow();
      }
    }
    expect(fits).toBeGreaterThan(0);
  });
});
