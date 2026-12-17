import { describe, expect, it } from 'vitest';
import { agentDraft, replayEdit } from '../agentDraft';
import { makeExecutor } from '../executorDesign';
import { validateShow, type Show } from '../model';
import { productionNightfall } from '../nightfallRig';
import { buildPatch, encodeDmx } from '../patch';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { cook, emptyDesk, modelKey, stepValue } from '../recipeDesk';
import { applyRigCommand } from '../rigCommands';
import { defaultSpread } from '../selectionGrid';
import { buildPlan, needsConfirmation } from '../showPlan';
import { guardProtectedTracking } from '../trackingCommands';

const position = { cue: 0, layer: 0, fixture: 0 };
const mode = (key: string) => factory.find(p => p.catalog === key)!;
const lock = { owner: 'operator', kind: 'move', protected: true } as const;
const command = 'fixtures 1 substitute rivale-42';

function rig(keys = ['rivale-65', 'rivale-65']) {
  const s = createShow('blank');
  s.fixtures = keys.map((key, i) => applyPersonality(
    fixture('moving_head', 'truss', .25 + i * .25, .2, .3, {
      id: 'key' + i, name: 'Key ' + i, dmxChannel: 1 + i * 80,
    }), mode(key), true,
  ));
  s.cues = [0, 5, 10].map((time, i) => ({ ...s.cues[0], time, id: 'cue' + i }));
  return validateShow(s);
}

function programmed() {
  const s = rig();
  s.cues[0].tracking = {
    key0: {
      indexedGobo: { ...lock, value: 'rivale-65:3@reverse35' },
      pan: { ...lock, value: 4 },
    },
    key1: { fixedGobo: { ...lock, value: 'rivale-65:2' } },
  };
  s.cues[2].tracking = { key0: { indexedGobo: { ...lock, kind: 'restore', value: null } } };
  const x = { ...makeExecutor(1, s.cues), trackingPriority: 30 };
  x.steps[0].tracking = { key0: { prism1: { ...lock, value: 'rivale-65:1@forward50' } } };
  x.steps[1].assert = { fixtures: { key0: ['prism1'] } };
  s.executors = [x, makeExecutor(2, s.cues)];
  return validateShow(s);
}

function timedRecipe(s: Show) {
  const d = s.desk = emptyDesk();
  d.groups = [{ n: 4, name: 'Keys', points: s.fixtures.map(({ id }, x) => ({ id, x, y: 0, z: 0 })) }];
  d.presets = [{
    n: 7, name: 'Width', attr: 'zoom', scope: 'global', models: [modelKey(s.fixtures[0])],
    bpm: 0, master: 0, steps: [stepValue(15)],
  }];
  s.cues[0].recipes = [{ group: 4, preset: 7, part: 0, spread: { ...defaultSpread, delay: [0, 1] }, timed: true }];
  return d;
}

describe('profile substitution through the editable planner', () => {
  it('replays a muted replacement with exact protected detents, playback ownership and a human review gate', () => {
    const s = programmed();
    const before = structuredClone(s);
    const revision = 'b'.repeat(64);
    const version = agentDraft(s, { lines: [command] }, revision);
    const { plan, confirmation } = replayEdit(s, version.draft, revision);
    expect(confirmation).toBe(true);
    expect(needsConfirmation(s, plan)).toBe(true);
    expect(plan.steps[0]).toMatchObject({ destructive: true, fixtureIndex: 0 });
    expect(plan.show).toEqual(version.plan.show);
    expect(plan.show.cues[0].tracking!.key0).toEqual({
      indexedGobo: { ...lock, value: 'rivale-42:3@reverse35' }, pan: { ...lock, value: 4 },
    });
    expect(plan.show.cues[0].tracking!.key1).toEqual(s.cues[0].tracking!.key1);
    expect(plan.show.cues[2].tracking).toEqual(s.cues[2].tracking);
    const x = plan.show.executors![0];
    expect(x.steps[0].tracking!.key0.prism1).toEqual({ ...lock, value: 'rivale-42:1@forward50' });
    expect(x.steps[1].assert).toEqual(s.executors![0].steps[1].assert);
    expect(x.trackingPriority).toBe(30);
    expect(plan.show.fixtures[0]).toMatchObject({
      enabled: false, id: 'key0', dmxChannel: 1, personality: { catalog: 'rivale-42' },
    });
    expect(s).toEqual(before);
  });

  it('allows only the exact substitution and rejects retiming, ownership, wheel or Assert changes', () => {
    const s = programmed();
    const p = buildPlan(s, position, command).show;
    const scope = new Map([['key0', 'rivale-42']]);
    expect(() => guardProtectedTracking(s, p)).toThrow(/Protected/);
    expect(() => guardProtectedTracking(s, p, new Map([['key1', 'rivale-42']]))).toThrow(/Protected/);
    expect(() => guardProtectedTracking(s, p, scope)).not.toThrow();
    function reject(change: (next: Show) => void) {
      const next = structuredClone(p);
      change(next);
      expect(() => guardProtectedTracking(s, next, scope)).toThrow(/Protected/);
    }
    reject(n => { n.fixtures[0].enabled = true; });
    reject(n => { n.cues[0].tracking!.key0.indexedGobo!.value = 'rivale-42:3@forward35'; });
    reject(n => { n.cues[0].tracking!.key0.indexedGobo!.value = 'rivale-42:1@reverse35'; });
    reject(n => { n.cues[0].tracking!.key0.indexedGobo!.owner = 'assistant'; });
    reject(n => { n.cues[0].tracking!.key0.pan!.value = 5; });
    reject(n => { n.cues[2].time++; });
    reject(n => { n.executors![0].trackingPriority = 70; });
    reject(n => { delete n.executors![0].steps[1].assert; });
    reject(n => { n.executors![0].steps[0].tracking!.key0.prism1!.value = 'rivale-42:1@forward51'; });
    for (const extra of ['retime 180', 'executor 1 attack 3', 'executor 1 assert all'])
      expect(() => buildPlan(s, position, command + '\n' + extra)).toThrow(/Protected/);
    expect(() => buildPlan(s, position, 'fixtures 1 swap rivale-42')).toThrow(/factory mode/);
  });

  it('retains unaffected objects, IDs and enablement in a mixed selection and rejects all-identical requests', () => {
    const s = programmed();
    s.fixtures[1] = applyPersonality(s.fixtures[1], mode('rivale-42'), true);
    s.cues[0].tracking!.key1.fixedGobo!.value = 'rivale-42:2';
    const { fixtures, cues, executors } = s;
    const step = applyRigCommand(s, 'fixtures truss substitute RIVALE-42');
    expect(step?.detail).toMatch(/1 unchanged/);
    expect(s.fixtures[0]).not.toBe(fixtures[0]);
    expect(s.fixtures[1]).toBe(fixtures[1]);
    expect(s.fixtures[1].enabled).toBe(true);
    expect(s.cues[0].layers).toBe(cues[0].layers);
    expect(s.cues[0].tracking!.key1).toBe(cues[0].tracking!.key1);
    expect(s.cues[0].tracking!.key0.pan).toBe(cues[0].tracking!.key0.pan);
    expect(s.cues[1]).toBe(cues[1]);
    expect(s.cues[2]).toBe(cues[2]);
    expect(s.executors![0].steps[1]).toBe(executors![0].steps[1]);
    expect(s.executors![1]).toBe(executors![1]);
    expect(cues[0].tracking!.key0.indexedGobo!.value).toBe('rivale-65:3@reverse35');
    expect(() => applyRigCommand(s, 'fixtures all substitute rivale-42')).toThrow(/already use/);
  });

  it('does not recook a timed recipe onto a smaller group or redistribute its delay', () => {
    const s = rig();
    const desk = timedRecipe(s);
    const before = structuredClone(s);
    expect(() => applyRigCommand(s, command)).toThrow(/Cue 1.*group 4.*preset 7/);
    expect(s).toEqual(before);
    desk.presets[0].models!.push(modelKey(applyPersonality(s.fixtures[0], mode('rivale-42'))));
    const recipe = (source: Show) => cook(source.desk!, source.cues[0].recipes![0],
      new Map(source.fixtures.map(f => [f.id, f])));
    const { show } = buildPlan(s, position, command);
    expect(show.desk).toEqual(desk);
    expect(recipe(show).times).toEqual(recipe(s).times);
    expect(recipe(show).members).toEqual(recipe(s).members);
  });

  it('rejects unsupported playback presets and retains independent emitters on a reordered wash mode', () => {
    const s = rig();
    const d = timedRecipe(s);
    const x = makeExecutor(6, s.cues);
    delete s.cues[0].recipes;
    s.executors = [x];
    d.presets[0].attr = 'indexedGobo';
    d.presets[0].steps = [stepValue('rivale-65:3@reverse35')];
    const source = structuredClone(validateShow(s));
    expect(() => buildPlan(s, position, command)).toThrow(/Playback 6 step 1.*group 4.*preset 7/);
    expect(s).toEqual(source);
    const wash = rig(['rogue-r2x-wash-54']);
    wash.cues[0].tracking = {
      key0: { 'cell:5:level': { ...lock, value: 0 }, 'cell:5:color': { ...lock, value: '#3344aa' } },
    };
    const { show } = buildPlan(wash, position, 'fixtures all substitute rogue-r2x-wash-54-ms');
    expect(show.cues).toEqual(wash.cues);
    expect(show.fixtures[0]).toMatchObject({ enabled: false, personality: { catalog: 'rogue-r2x-wash-54-ms' } });
  });

  it('enforces resolution and total slot limits when editing or replaying an approved draft', () => {
    const s=rig(['rivale-65','rivale-42']);
    const line='fixtures 1-2 substitute rivale-42 slots ';
    const parent=agentDraft(s,{lines:[line+'84']},'test');
    const restored=replayEdit(s,parent.draft,'test');
    expect(restored.plan.show).toEqual(parent.plan.show);
    expect(restored.plan.show.fixtures[1]).toEqual(s.fixtures[1]);
    expect(restored.plan.steps[0].detail).toContain('limit 84 slots');
    expect(()=>buildPlan(s,position,line+'83')).toThrow(/84 slots/);
    expect(()=>buildPlan(s,position,line+'84 fine')).toThrow(/Fine control required/);
    expect(()=>buildPlan(s,position,line+'0')).toThrow(/substitute KEY/);
    expect(()=>buildPlan(s,position,line+'1.5')).toThrow(/substitute KEY/);
    expect(()=>buildPlan(s,position,line+'99999999')).toThrow(/whole slot limit/);
    expect(buildPlan(rig(['rivale-42']),position,'fixtures all substitute rivale-65 fine').steps[0].detail)
      .toContain('keep fine controls');
  });

  it('rejects invalid or incompatible multi-edits atomically and keeps automatic repacking exclusive to swap', () => {
    const s = rig(['rivale-42', 'rivale-42']);
    s.fixtures[1].dmxChannel = 43;
    const before = structuredClone(s);
    for (const [text, message] of [
      ['fixtures 1-2 substitute rivale-65', /patch conflict.*overlap/i],
      ['fixtures 1 substitute unknown', /factory profile/],
      ['fixtures 1 substitute', /substitute KEY/],
      ['fixtures 1 substitute rivale-65 auto', /substitute KEY/],
      ['fixtures 1 substitute rogue-r2x-wash-15', /control would be lost/],
    ] as const) {
      expect(() => applyRigCommand(s, text)).toThrow(message);
      expect(s).toEqual(before);
    }
    const home = rig(['rogue-r2x-wash-23']);
    const channel = home.fixtures[0].personality!.channels.find(c => c.name === 'CTC')!;
    channel.value = 131;
    expect(() => applyRigCommand(home, 'fixtures 1 substitute rogue-r2x-wash-15')).toThrow(/edited CTC/);
    expect(channel.value).toBe(131);
    const mixed = rig(['rivale-65', 'rogue-r2x-wash-54']);
    const saved = structuredClone(mixed);
    expect(() => applyRigCommand(mixed, 'fixtures 1, 2 substitute rivale-42')).toThrow(/cells/);
    expect(mixed).toEqual(saved);
    const swapped = buildPlan(s, position, 'fixtures 1-2 swap rivale-65');
    expect(swapped.show.fixtures[1].dmxChannel).toBe(66);
    expect(swapped.steps[0].destructive).toBe(true);
    expect(swapped.steps[0].detail).toMatch(/factory defaults.*repatch/);
    expect(needsConfirmation(s,swapped)).toBe(true);
    for (const line of ['fixtures 1-2 swap rivale-65',' FIXTURES 1, 2   SWAP rivale-42 ','fixtures all swap rivale-65'])
      expect(() => agentDraft(s,{lines:[line]},'source')).toThrow(/propose_substitution/);
    expect(s).toEqual(before);
  });

  it('carries Nightfall home edits and protected tracking on a 400-fixture patch with no address changes', () => {
    const s = productionNightfall(false, 'redrocks');
    const f = s.fixtures[0];
    const home = (show: Show) => show.fixtures[0].personality!.channels.find(c => c.name === 'Color wheel')!;
    home(s).value = 17;
    const move = s.cues[0].tracking![f.id].fixedGobo!;
    move.protected = true;
    const { show } = buildPlan(s, position, 'fixtures 1-96 substitute rivale-42');
    const patch = buildPatch(show.fixtures);
    expect(patch).toMatchObject({ valid: true, channels: 40440 - 96 * 23 });
    expect(show.fixtures.slice(0, 96).every(x => !x.enabled && x.personality?.catalog === 'rivale-42')).toBe(true);
    expect(show.fixtures.slice(96)).toEqual(s.fixtures.slice(96));
    expect(home(show).value).toBe(17);
    expect(show.fixtures.map(x => [x.id, x.dmxUniverse, x.dmxChannel]))
      .toEqual(s.fixtures.map(x => [x.id, x.dmxUniverse, x.dmxChannel]));
    expect(show.cues[0].tracking![f.id].fixedGobo).toEqual({ ...move, value: 'rivale-42:2' });
    expect(move.value).toBe('rivale-65:2');
    const frame = encodeDmx(patch, new Map([[f.id, Uint8Array.of(255, 255, 255)]]));
    const offset = patch.rows[0].spans[0].offset;
    expect(frame.slice(offset, offset + 65)).toEqual(new Uint8Array(65));
    const restored = buildPlan(show, position, 'fixtures 1-96 substitute rivale-65').show;
    expect(home(restored).value).toBe(17);
    expect(restored.cues).toEqual(s.cues);
    expect(restored.fixtures.slice(0, 96)).toEqual(s.fixtures.slice(0, 96).map(x => ({ ...x, enabled: false })));
  });
});
