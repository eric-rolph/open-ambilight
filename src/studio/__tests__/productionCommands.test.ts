import { afterEach, describe, expect, it, vi } from 'vitest';
import { createShow } from '../presets';
import { buildPlan, needsConfirmation, planContext } from '../showPlan';
import { productionCommand } from '../productionCommands';
import { origin } from '../scenic';
import { validateShow } from '../model';
import { History } from '../history';

const here = { cue: 1, layer: 1, fixture: 0 };
const arena = () => createShow('arena');
const draft = (...commands: string[]) => buildPlan(arena(), here, commands.join('\n'));
afterEach(() => vi.unstubAllGlobals());

describe('Programming playbacks on a working copy', () => {
  it.each(['festival', 'club', 'theatre', 'winter'])(
    'generates only the requested eight-slot %s page',
    (style) => {
      const show = arena();
      const plan = buildPlan(show, here, `desk ${style} page 3`);
      expect(plan.show.executors?.map((e) => e.slot)).toEqual([17, 18, 19, 20, 21, 22, 23, 24]);
      expect(plan.steps[0].executor).toBe(17);
      expect(plan.changes).toHaveLength(8);
      expect(
        plan.changes.every((c) => c.type === 'executor' && c.fields.some((f) => f.label === 'Step 1')),
      ).toBe(true);
      expect(needsConfirmation(show, plan)).toBe(false);
      expect(plan.show.take).toBeUndefined();
      expect(plan.show.cues).toEqual(show.cues);
      expect(plan.show.fixtures).toEqual(show.fixtures);
      expect(validateShow(plan.show)).toBe(plan.show);
    },
  );
  it('designs a song page and replaces the entire take using only the eight new playback IDs', () => {
    const show = draft('executor 1 cue 1', 'executor 33 cue 2', 'executor 40 cue 3', 'executor 41 cue 4').show;
    show.take = show.executors!.map((e, i) => ({ at: i, executor: e.id, action: 'go' }));
    const original = structuredClone(show);
    const p = buildPlan(show, here, 'desk song page 5');
    expect(show).toEqual(original);
    expect(needsConfirmation(show, p)).toBe(true);
    expect(p.steps[0]).toMatchObject({ executor: 33, destructive: true });
    expect(p.steps[0].executorStep).toBeUndefined();
    expect(p.steps[0].detail).toContain('discard 4 recorded events');
    expect(p.steps[0].detail).toContain('create ' + p.show.take!.length + ' events');
    expect(p.show.executors!.map((e) => e.slot)).toEqual([1, 33, 34, 35, 36, 37, 38, 39, 40, 41]);
    expect([p.show.executors![0], p.show.executors![9]]).toEqual([show.executors![0], show.executors![3]]);
    const fresh = p.show.executors!.slice(1, 9).map((e) => e.id);
    expect(show.executors!.every((e) => !fresh.includes(e.id))).toBe(true);
    expect(p.show.take!.length).toBeGreaterThan(0);
    expect(p.show.take!.every((event) => fresh.includes(event.executor))).toBe(true);
    expect(p.show.cues).toEqual(show.cues);
    expect(validateShow(p.show)).toBe(p.show);
    vi.stubGlobal('localStorage', { setItem: vi.fn() });
    const history = new History(show);
    history.show = p.show;
    history.commit();
    history.move(false);
    expect(history.show).toEqual(original);
    history.move(true);
    expect(history.show).toEqual(p.show);
  });
  it('confirms song programming for an occupied page or a take recorded entirely on another page', () => {
    const show = draft('executor 8 cue 1').show;
    const empty = buildPlan(show, here, 'desk song page 8');
    expect(needsConfirmation(show, empty)).toBe(false);
    expect(empty.steps[0].executor).toBe(57);
    expect(empty.steps[0].detail).toContain('discard 0 recorded events');
    expect(needsConfirmation(show, buildPlan(show, here, 'desk song'))).toBe(true);
    show.take = [{ at: 0, action: 'go', executor: show.executors![0].id }];
    const occupied = buildPlan(show, here, 'desk song page 8');
    expect(needsConfirmation(show, occupied)).toBe(true);
    expect(occupied.steps[0].detail).toContain('discard 1 recorded event');
    expect(occupied.show.take!.some((e) => e.executor === show.take![0].executor)).toBe(false);
  });
  it('stores ordered repeated snapshots with independent layer and cue IDs and programs settings', () => {
    const p = draft(
      'executor 63 stack 1-2,4,2',
      'executor 63 name Chorus',
      'executor 63 beat 0.125',
      'executor 63 mode loop',
      'executor 63 level 72%',
      'executor 63 attack 0.75',
      'executor 63 release 30',
      'executor 63 blend multiply',
      'executor 63 motion on',
      'executor 63 exclusive 8',
      'executor 63 step 2 layer lead teal, opening fan, half speed',
    );
    const e = p.show.executors![0];
    expect(e).toMatchObject({
      name: 'Chorus',
      slot: 63,
      beat: 0.125,
      mode: 'loop',
      level: 0.72,
      attack: 0.75,
      release: 30,
      blend: 'multiply',
      motion: true,
      exclusive: 8,
    });
    expect(e.steps.map((c) => c.time)).toEqual([0, 1, 2, 3]);
    expect(e.steps.map((c) => c.name)).toEqual(['Intro', 'Verse', 'Drop', 'Verse']);
    expect(new Set(e.steps.map((c) => c.id)).size).toBe(4);
    expect(e.steps[1].layers[0].id).not.toEqual(e.steps[3].layers[0].id);
    expect(e.steps[1].layers.map((l) => l.colors)).not.toEqual(e.steps[3].layers.map((l) => l.colors));
    expect(e.steps[3].layers.map((l) => l.colors)).toEqual(p.show.cues[1].layers.map((l) => l.colors));
    expect(p.steps.at(-1)).toMatchObject({ executor: 63, executorStep: 2 });
    expect(p.position.cue).toBe(1);
  });
  it('uses the selected cue identity after inserts and refuses stale selections', () => {
    const p = draft('insert cue at 7.5 Front', 'executor 2 cue current', 'cue current rename Timeline only');
    expect(p.show.executors![0].steps[0].name).toBe('Verse');
    expect(p.show.cues[2].name).toBe('Timeline only');
    expect(() => draft('cue 2 remove', 'executor 2 cue current')).toThrow(/Step 2/);
  });
  it('reviews edits to a retained playback by step while keeping existing take events and the timeline', () => {
    const show = draft('executor 1 stack 2-4').show;
    const id = show.executors![0].id;
    show.take = [
      { at: 2, executor: id, action: 'go' },
      { at: 3, executor: id, action: 'off' },
    ];
    const p = buildPlan(
      show,
      here,
      [
        'executor 1 step all layer 1 fixtures 3-5',
        'executor 1 step 3 layer 1 amber, half speed',
        'executor 1 step 2 layer 1 rename Local layer',
        'executor 1 step 2 add layer wings Answer',
        'executor 1 step 3 focus fixtures 3 pan 10 tilt -2',
        'executor 1 level 85%',
      ].join('\n'),
    );
    expect(needsConfirmation(show, p)).toBe(false);
    expect(p.show.take).toEqual(show.take);
    expect(p.show.cues).toEqual(show.cues);
    const entry = p.changes.find((x) => x.executor === 1)!;
    expect(entry.fields.map((f) => f.label)).toEqual(
      expect.arrayContaining([
        'Level',
        expect.stringMatching(/Step 3.*Palette/),
        expect.stringMatching(/Step 2.*New layer/),
        expect.stringMatching(/Step 3.*Focus/),
        expect.stringMatching(/Step 1.*Fixtures/),
      ]),
    );
    expect(JSON.stringify(entry)).not.toContain(id);
  });
  it('removes recorded events only for replaced or deleted slots; a single undo restores the exact take', () => {
    const show = draft('desk theatre', 'executor 9 cue current', 'executor 10 stack 1-3').show;
    show.take = show.executors!.map((e, i) => ({ at: i, executor: e.id, action: 'go' }));
    vi.stubGlobal('localStorage', { setItem: vi.fn() });
    const h = new History(show);
    const p = buildPlan(show, here, 'desk winter\nexecutor 9 remove\nexecutor 10 blend htp');
    expect(needsConfirmation(show, p)).toBe(true);
    expect(p.show.take).toEqual(show.take.slice(-1));
    expect(p.show.executors?.find((e) => e.slot === 1)?.id).not.toBe(show.executors![0].id);
    expect(
      p.changes.filter((x) => x.fields.some((f) => f.label === 'Recorded events' && f.after === '0')),
    ).toHaveLength(9);
    expect(p.steps[0].detail).toContain('discard 8');
    h.show = p.show;
    h.commit();
    h.move(false);
    expect(h.show).toEqual(show);
    h.move(true);
    expect(h.show).toEqual(p.show);
  });
  it('prunes deleted fixture links without converting an emptied executor selection to a group', () => {
    const p = draft(
      'executor 1 cue 1',
      'executor 1 step 1 layer 1 fixtures 1-2',
      'executor 1 step 1 focus fixtures 1-2 pan 5 tilt 5',
      'fixtures 1-2 remove',
    );
    const c = p.show.executors![0].steps[0];
    expect(c.focus).toEqual({});
    expect(c.layers[0].mask).toEqual([]);
  });
  it('rejects oversized banks and invalid sequence selections', () => {
    const show = arena();
    const sequence = Array(32).fill('1').join(',');
    const bank = Array.from({ length: 8 }, (_, i) => `executor ${i + 1} stack ${sequence}`).join('\n');
    expect(() => buildPlan(show, here, bank + '\nexecutor 9 cue 1')).toThrow(/256/);
    expect(() => draft('executor 1 stack ' + sequence + ',2')).toThrow(/32/);
  });
  it.each([
    'desk club page 0',
    'desk club page 9',
    'desk song page 9',
    'desk song page 5 go',
    'desk unknown',
    'executor 65 cue 1',
    'executor 0 cue 2',
    'executor 1 cue 1-2',
    'executor 1 stack 2-1',
    'executor 1 stack 1,99',
    'executor 1 stack 1,',
    'executor 1e0 remove',
    'executor 1 beat 0.124',
    'executor 1 beat 65',
    'executor 1 attack -1',
    'executor 1 release 31',
    'executor 1 blend unknown',
    'executor 1 level 110%',
    'executor 1 level 20',
    'executor 1 exclusive 9',
    'executor 1 motion trigger',
    'executor 1 step 3 layer 1 mute',
    'executor 1 step 1 move 5',
    'executor 1 step 1 layer current mute',
    'executor 1 trigger',
    'executor 1 go',
    'executor 1 play',
    'executor 1 flash',
    'executor 1 release',
    'executor 1 record',
    'executor 1 level 0%; start blank',
  ])('never partially applies an invalid production command %s', (line) => {
    const show = arena(),
      before = structuredClone(show);
    expect(() => buildPlan(show, here, 'executor 1 cue current\nmaster 45%\n' + line)).toThrow(/Step 3/);
    expect(show).toEqual(before);
  });
});

describe('Set assistant geometry', () => {
  it('creates and edits primitives in metres, including local rotations, colors and copies', () => {
    const p = draft(
      'set add house Main house',
      'set last position 3 4 5',
      'set 1 size 6 7 8',
      'set 1 rotation 30 -15 90',
      'set 1 color amber',
      'set 1 duplicate',
      'set last name Second house',
      'set last color #33aaff',
      'set last position 12 4 5',
    );
    const [a, b] = p.show.set!;
    expect(a).toMatchObject({
      name: 'Main house',
      kind: 'house',
      x: 3,
      y: 4,
      z: 5,
      width: 6,
      height: 7,
      depth: 8,
      yaw: 30,
      pitch: -15,
      roll: 90,
      color: '#ff970f',
    });
    expect(b).toMatchObject({ name: 'Second house', color: '#33aaff', x: 12 });
    expect(a.id).not.toBe(b.id);
    expect(p.changes.map((c) => c.type)).toEqual(['set', 'set']);
    expect(p.changes[0].fields).toContainEqual(expect.objectContaining({ label: 'Roll (°)', after: '90' }));
    expect(p.steps.at(-1)?.scene).toBe(true);
  });
  it('attaches, offsets and detaches with world position intact, then detects a removed fixture anchor', () => {
    const show = draft(
      'set add cylinder Body',
      'set last anchor fixture 2',
      'set last position 0 0.5 0',
    ).show;
    const c = origin(show.set![0], show.venue, new Map(show.fixtures.map((f) => [f.id, f])))!;
    const detached = buildPlan(show, here, 'set 1 anchor venue').show.set![0];
    expect([detached.x, detached.y, detached.z]).toEqual(c);
    expect(detached.fixtureId).toBeUndefined();
    const p = buildPlan(show, here, 'fixtures 2 remove');
    const row = p.changes.find((x) => x.type === 'set')!;
    expect(row.fields).toContainEqual({ label: 'Anchor', before: 'Fixture 2', after: 'Missing fixture' });
    expect(JSON.stringify(row)).not.toContain(show.fixtures[1].id);
  });
  it('reviews removals and clears, and does not expose mesh filenames, private notes, IDs or take data as context', () => {
    const show = draft('desk club', 'set add truss', 'set add stairs', 'set last deck').show;
    for (const cmd of [
      'set clear',
      'set last remove',
      'executor 1 cue 3',
      'executor 1 remove',
      'desk winter',
    ])
      expect(needsConfirmation(show, buildPlan(show, here, cmd))).toBe(true);
    const e = show.executors![0];
    e.steps[0].notes = 'SECRET';
    show.take = [{ executor: e.id, at: 19.02, action: 'bump' }];
    show.set![0] = {
      ...show.set![0],
      name: 'SECRET.obj',
      kind: 'mesh',
      mesh: { vertices: [0, 0, 0, 0.5, 0, 0, 0, 0.5, 0], indices: [0, 1, 2] },
    };
    const context = planContext(show, here);
    expect(context).toContain('Executor 1');
    expect(context).toContain('Piece 1 mesh');
    expect(context).not.toContain(e.id);
    expect(context).not.toMatch(/SECRET|19\.02|bump/);
    expect(context.length).toBeLessThanOrEqual(6000);
  });
  it('keeps unrelated commands outside this parser', () =>
    expect(productionCommand(arena(), 'master 50%', 0)).toBeUndefined());
  it.each([
    'set add mesh File',
    'set add __proto__',
    'set last size 1 0 2',
    'set 1 position 23 40',
    'set 1 rotation 40 10 400',
    'set last color url(red)',
    'set 1 anchor 9000',
    'set 1 duplicate 7',
    'set 0 remove',
    'set 1 output 255',
    'set clear now',
    'set 1 size 1 1 Infinity',
  ])('refuses unsupported geometry edits %s', (line) => {
    expect(() => draft('set add box', line)).toThrow(/Step 2/);
  });
});
