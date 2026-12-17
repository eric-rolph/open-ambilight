import { describe, expect, it } from 'vitest';
import { cadReplacements } from '../cadReplacements';
import { makeExecutor } from '../executorDesign';
import { reviewMode, summaryOfMode } from '../modeReview';
import { validateShow } from '../model';
import { productionNightfall } from '../nightfallRig';
import { autoPatch, buildPatch } from '../patch';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { emptyDesk, modelKey, stepValue } from '../recipeDesk';
import { defaultSpread } from '../selectionGrid';

const mode = (key: string) => factory.find((p) => p.catalog === key)!;
const lock = { kind: 'block', owner: 'operator', protected: true } as const;

function pair(key = 'rivale-65') {
  const show = createShow('blank');
  const p = mode(key);
  show.fixtures = ['left', 'right'].map((id, i) =>
    applyPersonality(fixture('moving_head', 'truss', 0.25 + i * 0.5, 0.3, 0.4,
      { id, name: id, dmxChannel: 1 + i * p.channels.length }), p, true));
  return validateShow(show);
}

describe('mode review shared by the operator and assistant', () => {
  it('hands the exact isolated muted draft to rehearsal only after approval by the whole-show guard', () => {
    const s = pair(), drafts: (typeof s)[] = [];
    for (const key of ['other', 'rivale-65', 'rogue-r2x-wash-15', 'rivale-42']) {
      const r = reviewMode(s, [0], key, (draft) => drafts.push(draft));
      expect(r).not.toHaveProperty('fixtures');
      expect(r).not.toHaveProperty('proposal');
    }
    expect(drafts).toEqual([cadReplacements(s, new Map([['left', 'rivale-42']]))]);
    drafts[0].fixtures[0].name = 'Rehearsal only';
    expect(s.fixtures[0].name).toBe('left');
    expect(() => reviewMode(s, [0], 'rivale-42', () => { throw Error('Rehearsal failed'); }))
      .toThrow('Rehearsal failed');
  });

  it('reports the complete factory footprint, cell count, effective roles and optical resolution', () => {
    for (const p of factory) {
      const result = summaryOfMode(p);
      expect(result).toMatchObject({ source: 'factory', key: p.catalog, cells: p.cells, channels: p.channels.length });
      expect(Object.values(result.roles).reduce((a, b) => a + b, 0)).toBe(p.channels.length);
    }
    const extended = summaryOfMode(mode('rivale-65'));
    expect(extended.pan).toBe(mode('rivale-65').panRange);
    expect(extended.tilt).toBe(mode('rivale-65').tiltRange);
    expect(extended.zoom![1]).toBeGreaterThan(extended.zoom![0]);
    expect(extended.fine).toEqual(expect.arrayContaining(['pan', 'tilt', 'prism1', 'prism2']));
    expect(extended.detents.fixedGobo).toBeGreaterThan(1);
    expect(extended.controls).toContain('nativeBlades');
  });

  it('follows an owned wheel through transparent cues to release and a separate playback interval', () => {
    const s=pair();
    s.cues=Array.from({length:5},(_,i)=>({...s.cues[0],id:'cue'+i,time:i*2}));
    s.cues[0].tracking={left:{fixedGobo:{...lock,value:'rivale-65:2'}}};
    s.cues[3].tracking={left:{fixedGobo:{owner:'operator',kind:'move',value:null}}};
    const x={...makeExecutor(7,s.cues.slice(0,2)),trackingPriority:50};
    x.steps[0].tracking={left:{prism1:{...lock,value:'rivale-65:1@forward50'}}};
    s.executors=[x];
    const {program}=reviewMode(s,[0],'rivale-42');
    expect(program.coverage).toMatchObject({total:2,translated:2,inherited:3,spans:[
      {fixture:1,first:1,last:3,owner:'operator',protected:true,value:'rivale-65:2',after:'rivale-42:2'},
      {fixture:1,playback:7,first:1,last:2,after:'rivale-42:1@forward50'},
    ]});
  });

  it('forecasts actual carried settings, reduced resolution, protected moves and independent playback', () => {
    const s = pair(), cue = s.cues[0];
    s.fixtures[0].personality!.channels.find((c) => c.name === 'Color wheel')!.value = 17;
    cue.focus.left = { pan: 15, tilt: -8 };
    cue.tracking = {
      left: { fixedGobo: { ...lock, value: 'rivale-65:2' }, pan: { ...lock, value: 0 } },
      right: { level: { ...lock, value: 0.5 } },
    };
    const x = { ...makeExecutor(7, [cue]), trackingPriority: 50 };
    x.steps[0].tracking = { left: { prism1: { ...lock, value: 'rivale-65:1@forward50' } } };
    x.steps[0].assert = { fixtures: { left: ['prism1'] } };
    s.executors = [x];
    s.take = [{ at: 0, action: 'go', executor: x.id }];
    const original = structuredClone(s);
    const r = reviewMode(s, [0], 'rivale-42');
    expect(r).toMatchObject({
      status: 'ready', selected: 1, changed: 1, muted: 1, beforeChannels: 65, afterChannels: 42,
      rows: [{ fixture: 1, before: '1.001–1.065', after: '1.001–1.042', muted: true, issues: [] }],
      program: { moves: 3, protected: 3, wheels: 2, asserts: 1, playbacks: 1, steps: 1, takeEvents: 1 },
    });
    expect(r.groups[0].fineLost).toEqual(expect.arrayContaining(['prism1', 'prism2']));
    expect(r.groups[0].detentsLost).toEqual([]);
    expect(r.program.settings.join()).toContain('Fixture 1 · Color wheel 17');
    expect(r.program.examples.join()).toContain('Playback 7');
    expect(s).toEqual(original);
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });

  it('includes muted, unselected neighbors and occupied universe tails without moving any address', () => {
    const s = pair('rivale-42');
    s.fixtures[1].enabled = false;
    const r = reviewMode(s, [0], 'rivale-65');
    expect(r).toMatchObject({
      status: 'blocked', conflicts: 1, afterChannels: 65, rows: [{ fixture: 1, neighbors: [2] }],
    });
    expect(r.reason).toMatch(/overlap/i);
    expect(s.fixtures[1].dmxChannel).toBe(43);
    expect(reviewMode(s, [0, 1], 'rivale-65').conflicts).toBe(2);
    s.fixtures[1].dmxChannel = 470;
    const beyond = reviewMode(s, [1], 'rivale-65');
    expect(beyond.rows[0].issues.join()).toMatch(/one universe/i);
    expect(beyond.universesAfter).toBeNull();
    expect(beyond.rows[0].after).toContain('does not fit');
  });

  it('caps the neighboring fixture list but retains the number omitted even on a blocked selection', () => {
    const s = createShow('blank');
    s.fixtures = autoPatch([
      fixture('moving_head', 'truss'),
      ...Array.from({ length: 30 }, () => fixture('spot', 'floor', 0.3, 0.3, 0.3, { profile: 'dimmer' })),
    ]);
    const r = reviewMode(s, [0], 'rivale-65');
    expect(r.status).toBe('blocked');
    expect(r.rows[0].neighbors).toHaveLength(12);
    expect(r.rows[0].omittedNeighbors).toBe(18);
    expect(r.rows[0].beforeMuted).toBe(false);
  });

  it('checks each neighboring strip after a split at the universe boundary, including the trailing pixel', () => {
    const s = createShow('blank');
    s.fixtures = [
      fixture('strip', 'wings', 0.5, 0.5, 0.4, { dmxChannel: 507, ledCount: 5 }),
      fixture('moving_head', 'truss', 0.5, 0.5, 0.4, { dmxUniverse: 2, dmxChannel: 10 }),
      fixture('strip', 'wings', 0.5, 0.5, 0.4, { dmxUniverse: 2, dmxChannel: 40, ledCount: 4 }),
      fixture('spot', 'wings', 0.5, 0.5, 0.4, { dmxUniverse: 2, dmxChannel: 52 }),
    ];
    expect(buildPatch(s.fixtures).valid).toBe(true);
    const r = reviewMode(s, [1], 'rivale-65');
    expect(r.rows[0].neighbors).toEqual([3, 4]);
    expect(reviewMode(s, [0], 'rivale-65').rows[0].before).toBe('1.507–2.009');
  });

  it('requires the whole-show arbiter even when each address and capability fits', () => {
    const s = pair(), d = s.desk = emptyDesk();
    d.groups = [{ n: 4, name: 'Keys', points: s.fixtures.map(({ id }, x) => ({ id, x, y: 0, z: 0 })) }];
    d.presets = [{
      n: 7, name: 'Width', attr: 'zoom', scope: 'global', models: [modelKey(s.fixtures[0])],
      bpm: 0, master: 0, steps: [stepValue(15)],
    }];
    s.cues[0].recipes = [{ group: 4, preset: 7, part: 0, spread: defaultSpread, timed: true }];
    const r = reviewMode(s, [0], 'rivale-42');
    expect(r).toMatchObject({ status: 'blocked', conflicts: 0, program: { groups: 1, presets: 1, recipes: 1 } });
    expect(r.reason).toMatch(/Cue 1.*group 4.*preset 7/);
    d.presets[0].models!.push(modelKey(applyPersonality(s.fixtures[0], mode('rivale-42'))));
    expect(reviewMode(s, [0], 'rivale-42').status).toBe('ready');
    d.worlds = [{ n: 2, name: 'Right only', ids: ['right'] }];
    s.cues[0].recipes[0].world = 2;
    expect(reviewMode(s, [0], 'rivale-42').program.recipes).toBe(0);
    expect(reviewMode(s, [1], 'rivale-42').program.recipes).toBe(1);
  });

  it('distinguishes calibration, cell and capability losses from unavailable and custom modes', () => {
    const s = pair(), f = s.fixtures[0];
    f.panRate = 140;
    expect(reviewMode(s, [0], 'rivale-42')).toMatchObject({
      status: 'blocked', rows: [{ calibration: ['Motor timing'] }],
    });
    delete f.panRate;
    f.photometry = { mode: 'rivale-65', distance: 5, source: 'Lab', samples: [{ zoom: 10, field: 14, lux: 3400 }] };
    expect(reviewMode(s, [0], 'rivale-42')).toMatchObject({
      status: 'blocked', rows: [{ calibration: ['Photometry'] }],
    });
    delete f.photometry;
    const loss = reviewMode(s, [0], 'rogue-r2x-wash-15');
    expect(loss.status).toBe('blocked');
    expect(loss.groups[0].lost).toContain('nativeBlades');
    expect(loss.groups[0].detentsLost.length).toBeGreaterThan(0);
    expect(reviewMode(s, [0], 'x4-bar-20-89').reason).toMatch(/cells/i);
    f.personality = { manufacturer: 'Lab', name: 'Custom', mode: 'Test', cells: 1,
      panRange: 540, tiltRange: 270, channels: [{ role: 'pan', name: 'Pan' }, { role: 'dimmer', name: 'Intensity' }] };
    const custom = reviewMode(s, [0], 'rivale-42');
    expect(custom.status).toBe('blocked');
    expect(custom.groups[0].source.source).toBe('custom');
    expect(custom.reason).toMatch(/custom channel/i);
    expect(reviewMode(s, [0], 'other')).toMatchObject({
      status: 'unavailable', target: null, afterChannels: null, rows: [{ after: null }],
    });
  });

  it('preserves identity on mixed selections and rejects stale or duplicate indices', () => {
    const s = pair('rivale-42');
    delete s.fixtures[0].personality;
    const r = reviewMode(s, [1, 0], 'rivale-42');
    expect(r).toMatchObject({
      status: 'ready', changed: 1, selected: 2, muted: 1, beforeChannels: 50, afterChannels: 84,
      rows: [{ fixture: 1, changed: true, muted: true }, { fixture: 2, changed: false, muted: false }],
    });
    expect(r.groups[0].source).toMatchObject({ source: 'generic', pan: 360, tilt: 180, roles: { panFine: 1 } });
    expect(reviewMode(s, [1], 'rivale-42')).toMatchObject({ status: 'unchanged', changed: 0, muted: 0 });
    for (const indices of [[], [-1], [2], [0, 0], [0.1], [NaN]])
      expect(() => reviewMode(s, indices, 'rivale-42')).toThrow(RangeError);
  });

  it('keeps a legacy iris chart distinct even when its catalog key already matches', () => {
    const s = pair(), p = s.fixtures[0].personality!;
    const iris = p.channels.findIndex((c) => c.name === 'Iris fine');
    p.channels[iris] = { name: 'Iris fine', role: 'off' };
    const r = reviewMode(s, [0, 1], 'rivale-65');
    expect(r.status).toBe('unchanged');
    expect(r.groups.map((g) => g.source.legacy)).toEqual([true, false]);
    expect(r.groups[0].source.fine).not.toContain('iris');
    expect(r.groups[1].source.fine).toContain('iris');
    expect(r.groups[0].fineGained).toEqual([]);
    expect(r.warnings.join()).toMatch(/earlier revision/);
  });

  it('reports when an old optical measurement would become active again without sending it as a setting', () => {
    const s = pair();
    s.fixtures[0].photometry = {
      mode: 'rivale-42', distance: 6, source: 'Private reading', samples: [{ zoom: 11, field: 16, lux: 4100 }],
    };
    const r = reviewMode(s, [0], 'rivale-42');
    expect(r.status).toBe('ready');
    expect(r.rows[0].calibration).toContain('Photometry · reactivated');
    expect(r.warnings.join()).toMatch(/previously inactive/);
    expect(JSON.stringify(r)).not.toContain('Private reading');
  });

  it('counts linked recall slots and recorded events without duplicating the stored step', () => {
    const s = pair(), cue = s.cues[0];
    s.cues = [cue];
    cue.layers.forEach((l) => { l.mask = ['right']; });
    const source = makeExecutor(2, [cue]);
    source.steps[0].layers[0].mask = ['left'];
    const linked = { ...makeExecutor(3, [cue]), steps: [], sequenceSource: source.id };
    const other = makeExecutor(5, [cue]);
    s.executors = [linked, other, source];
    s.take = [source, linked, other].map((x, at) => ({ at, action: 'go', executor: x.id }));
    const r = reviewMode(s, [0], 'rivale-42');
    expect(r.status).toBe('ready');
    expect(r.program).toMatchObject({ playbacks: 2, steps: 1, takeEvents: 2, layers: 1 });
  });

  it('preserves counts despite many source groups and omitted rows', () => {
    const s = createShow('blank');
    s.fixtures = autoPatch(Array.from({ length: 120 }, (_, i) =>
      fixture('strip', 'wings', 0.5, 0.5, 0.4, { ledCount: i + 1, name: '舞台'.repeat(48) })));
    const r = reviewMode(s, s.fixtures.map((_, i) => i), 'x4-bar-20-89');
    expect(r.groups.length + r.omittedGroups).toBe(120);
    expect(r.rows.length + r.omittedRows).toBe(120);
    expect(r.rows[0].issues.length).toBeGreaterThan(0);
    expect(new TextEncoder().encode(JSON.stringify(r)).length).toBeLessThan(40_000);
  });

  it('bounds a full Red Rocks patch, redacts names and agrees with an actual stack substitution', () => {
    const s = productionNightfall(false, 'redrocks');
    const indices = s.fixtures.map((_, i) => i);
    s.fixtures.forEach((f) => { f.name = '舞台'.repeat(30); });
    s.fixtures[0].name = 'C:/Private/secret.show';
    s.cues[0].notes = 'DO NOT EXPORT';
    const all = reviewMode(s, indices, 'rivale-42');
    expect(all.status).toBe('blocked');
    expect(all.selected).toBe(400);
    expect(all.rows.length + all.omittedRows).toBe(400);
    expect(all.beforeChannels).toBe(buildPatch(s.fixtures).channels);
    expect(new TextEncoder().encode(JSON.stringify(all)).length).toBeLessThan(40_000);
    expect(JSON.stringify(all)).not.toMatch(/Private|secret|DO NOT EXPORT/);
    const heads = indices.filter((i) => s.fixtures[i].personality?.catalog === 'rivale-65');
    const next = cadReplacements(s, new Map(heads.map((i) => [s.fixtures[i].id, 'rivale-42'])));
    const review = reviewMode(s, heads, 'rivale-42');
    expect(review).toMatchObject({
      status: 'ready', selected: heads.length, changed: heads.length,
      afterChannels: 42 * heads.length, universesAfter: buildPatch(next.fixtures).universes.length,
    });
    expect(review.program.wheels).toBeGreaterThan(0);
    expect(review.rows[0].name).toBe('[hidden]');
  }, 30_000);
});
