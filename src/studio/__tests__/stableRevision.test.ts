import { describe, expect, it } from 'vitest';
import { agentDraft } from '../agentDraft';
import { previewMode } from '../modeRehearsal';
import { verifyModeDraft } from '../modeSelection';
import type { Show } from '../model';
import { createShow } from '../presets';
import { configureStudy } from '../rockPatch';
import { buildPlan } from '../showPlan';

const position = { cue: 0, layer: 0, fixture: 0 };
const revision = 'same-session';
const plan = (s: Show, text: string, seed = revision) => buildPlan(s, position, text, undefined, seed).show;
const ids = (s: Show) => s.cues.map((q) => [q.id, ...q.layers.map((l) => l.id)]);
const fixtures = (s: Show) => s.fixtures.map((f) => f.id);
const choice = { selection: '1', key: 'rivale-42' };
const line = 'fixtures 1 substitute rivale-42';

describe('identity across revision-bound rehearsal prefixes', () => {
  it('replays an inserted cue and its explicit mark before a mode preview on a child MCP draft', () => {
    const s = configureStudy(createShow('sandstone'), 'sandstone', 'rivale-65');
    const original = structuredClone(s);
    const parent = agentDraft(s, { lines: ['insert cue at 5 Test', 'cue 4 mark 1 from 2 0 1 0 all'] }, revision);
    const child = agentDraft(s, { lines: [line] }, revision, parent);
    const a = parent.plan.show, b = child.plan.show;
    expect(a.cues[1].id).not.toBe(s.cues[1].id);
    expect(a.cues[2].id).toBe(s.cues[1].id);
    expect(a.cues[3].marks![s.fixtures[0].id].from).toBe(a.cues[1].id);
    expect(ids(b)).toEqual(ids(a));
    expect(b.cues[3].marks).toEqual(a.cues[3].marks);
    const active = previewMode(a, b, verifyModeDraft(a, b, choice));
    expect(active.fixtures[0].enabled).toBe(true);
    expect(b.fixtures[0].enabled).toBe(false);
    expect(s).toEqual(original);
  });

  it('keeps template references to fixtures and cues stable through the mode desk', () => {
    const s = createShow('arena');
    const prefix = 'start sandstone rivale-65\ncue 1 layer 1 fixtures 1,3\ncue 4 mark 1 from 2 0 1 0 all';
    const a = plan(s, prefix), b = plan(s, prefix + '\n' + line);
    expect(fixtures(a)).toEqual(fixtures(b));
    expect(ids(a)).toEqual(ids(b));
    expect(b.cues[0].layers[0].mask).toEqual([a.fixtures[0].id, a.fixtures[2].id]);
    expect(b.cues[3].marks![a.fixtures[0].id].from).toBe(a.cues[1].id);
    expect(previewMode(a, b, verifyModeDraft(a, b, choice)).fixtures[0].enabled).toBe(true);
  });

  it('keeps all authored tie points and transfer IDs for venue and Classic layouts', () => {
    const s = createShow('arena');
    for (const key of ['redrocks-house', 'sydney', 'classic_house']) {
      const start = plan(s, 'start ' + key);
      const native = createShow(key);
      expect(fixtures(start)).toEqual(fixtures(native));
      expect(start.set).toEqual(native.set);
      for (const piece of start.set ?? [])
        for (const id of piece.hung ?? []) expect(fixtures(start)).toContain(id);
    }
  });

  it('makes the same grid, duplicate and layer copies without renaming existing objects', () => {
    const s = createShow('arena');
    const prefix = 'insert cues every 10 seconds\ncue 1 duplicate at 5\ncue 1 layer 1 duplicate';
    const a = plan(s, prefix), b = plan(s, prefix + '\nmaster 42%');
    expect(ids(a)).toEqual(ids(b));
    expect(ids(a)[0][0]).toBe(s.cues[0].id);
    expect(ids(a)[0][1]).toBe(s.cues[0].layers[0].id);
    expect(ids(a)[0][2]).not.toBe(ids(a)[0][1]);
    expect(new Set(ids(a).flat()).size).toBe(ids(a).flat().length);
  });

  it('separates unrelated roots, revisions, command histories and new fixtures', () => {
    const s = createShow('arena');
    const a = plan(s, 'start arena');
    const b = plan(s, 'start arena\nmaster 20%');
    expect(ids(a)).toEqual(ids(b));
    expect(fixtures(a)).toEqual(fixtures(b));
    for (const other of [plan(createShow('arena'), 'start arena'), plan(s, 'start arena', 'other'),
      plan(s, 'start theatre')]) {
      expect(a.fixtures[0].id).not.toBe(other.fixtures[0].id);
      expect(a.cues[0].id).not.toBe(other.cues[0].id);
    }
    const add = 'add 2 moving_head truss';
    const fresh = plan(s, add);
    expect(fixtures(fresh)).toEqual(fixtures(plan(s, add + '\nmaster 20%')));
    expect(fixtures(fresh).at(-1)).not.toBe(fixtures(plan(s, 'master 20%\n' + add)).at(-1));
  });
});
