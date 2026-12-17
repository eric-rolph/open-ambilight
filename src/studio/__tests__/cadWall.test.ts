import { describe, expect, it } from 'vitest';
import { wallLayout } from '../../walls/panelPlot';
import { arrange } from '../../walls/score';
import { chooseProductionCues, prepareProduction } from '../cadProduction';
import type { CadProductionDraft } from '../cadProductionDraft';
import { readCadReview, saveCadReview } from '../cadReviewFile';
import { transferWall, validateWallPlan, type CadWallPlan } from '../cadWall';
import { reviseWall } from '../cadWallSource';
import { History } from '../history';
import { validateShow, type Show } from '../model';
import { applyCadRevision, defaultCad } from '../mvrCad';
import { inspectMvr } from '../mvrScene';
import { nightfallShowcase } from '../nightfallShowcase';
import { exportPortablePlot } from '../portablePlot';
import { createShow, fixture } from '../presets';
import { bindWall, projectWall } from '../projectWall';
import { buildPlan } from '../showPlan';
import { wallSource } from '../wallCommands';

function project() {
  const s = createShow('blank');
  s.beatOffset = 0;
  s.beatSha256 = '2'.repeat(64);
  s.venue = { width: 20, height: 10, depth: 12 };
  s.fixtures = ['left', 'mid', 'right'].map((id, i) =>
    fixture('matrix', 'center', 0.25 + 0.25 * i, 0.5, 0.9, {
      id,
      name: 'Custom ' + id,
      width: 0.2,
      height: 0.2,
      ledCount: 16,
      dmxChannel: 1 + 48 * i,
    }),
  );
  const [a, b] = arrange();
  s.wallScore = bindWall(s, {
    format: 'open-ambilight/walls-1',
    mask: 1,
    mix: 60,
    mesh: true,
    scenes: [
      { ...a, pinned: true, slot: 2, inPoint: 9 },
      { ...b, time: 5, transition: 'dip' },
    ],
  });
  return validateShow(s);
}
const layout = (show: Show) => new Map(wallLayout(show).map(({ id, uv }) => [id, uv]));

describe('CAD video wall', () => {
  it('finds collateral framing changes and preserves the complete affine crop by fixture ID', () => {
    const show = project();
    const revised = structuredClone(show);
    revised.fixtures[0].x = 0.1;
    revised.fixtures[2].rotation = 180;
    revised.fixtures.reverse();
    const original = structuredClone([show, revised]);
    const auto = transferWall(show, revised);
    expect(auto.report).toMatchObject({
      active: true,
      attached: true,
      before: 3,
      after: 3,
      added: 0,
      removed: 0,
      moved: 2,
      changed: 3,
      wouldChange: 3,
      locked: 0,
      dormant: 0,
      pinned: 1,
      cuts: 2,
    });
    expect(auto.report!.panels[1]).toMatchObject({ id: 'mid', moved: false, changed: true });
    const kept = transferWall(show, revised, { mode: 'keep' });
    expect(kept.report).toMatchObject({ changed: 0, wouldChange: 3, locked: 3 });
    expect(layout(kept.show)).toEqual(layout(show));
    expect(kept.show.fixtures).toBe(revised.fixtures);
    expect(kept.show.cues).toBe(revised.cues);
    expect(kept.show.wallScore!.score).toEqual(show.wallScore!.score);
    kept.report!.panels[0].after![0] += 0.5;
    expect(layout(kept.show)).toEqual(layout(show));
    kept.show.wallScore!.mapping![0].uv[1] += 0.5;
    kept.show.wallScore!.score.scenes[0].name = 'Test';
    expect([show, revised]).toEqual(original);
  });

  it('distinguishes a physical move from a changed image, even for a spin around a fixed centre', () => {
    const show = project();
    const revised = structuredClone(show);
    revised.fixtures[1].rotation = 180;
    const report = transferWall(show, revised).report!;
    expect(report).toMatchObject({ moved: 1, changed: 1 });
    expect(report.panels[1].shift).toBeCloseTo(Math.hypot(0.2, 0.2) / 0.7, 5);
    revised.fixtures[1].rotation = 0;
    revised.fixtures.forEach((f) => (f.x += 0.05));
    expect(transferWall(show, revised).report).toMatchObject({ active: true, moved: 3, changed: 0 });
    expect(transferWall(show, show).report).toMatchObject({ active: false, changed: 0, moved: 0 });
  });

  it('swaps immutable sources, restores a dormant lock after reactivation, and fits only enabled targets', () => {
    const show = project();
    const original = layout(show);
    const swap = transferWall(show, show, {
      mode: 'existing',
      overrides: [
        { id: 'left', mode: 'keep', source: 'right' },
        { id: 'right', mode: 'keep', source: 'left' },
      ],
    });
    expect(swap.report).toMatchObject({ locked: 2, changed: 2 });
    expect(layout(swap.show).get('left')).toEqual(original.get('right'));
    expect(layout(swap.show).get('right')).toEqual(original.get('left'));
    const muted = structuredClone(swap.show);
    muted.fixtures[2].enabled = false;
    const release = transferWall(swap.show, muted, { mode: 'fit' });
    expect(release.report).toMatchObject({ removed: 1, locked: 0, dormant: 1 });
    expect(release.report!.panels[2]).toMatchObject({ reason: 'muted', locked: true });
    expect(release.show.wallScore!.mapping).toEqual([{ id: 'right', uv: original.get('left') }]);
    const restore = transferWall(release.show, show);
    expect(restore.report).toMatchObject({ added: 1, locked: 1, dormant: 0 });
    expect(layout(restore.show).get('right')).toEqual(original.get('left'));
    const fit = transferWall(restore.show, restore.show, { mode: 'fit' });
    expect(fit.show.wallScore).not.toHaveProperty('mapping');
    expect(layout(fit.show)).toEqual(original);
  });

  it('reports lost surfaces and copies a removed crop to a new cabinet only on explicit assignment', () => {
    const show = project();
    const revised = structuredClone(show);
    Object.assign(revised.fixtures[0], { projection: [{ x: 0.5, y: 0.5 }] });
    revised.fixtures[1].kind = 'strip';
    revised.fixtures[2].id = 'replacement';
    const auto = transferWall(show, revised, { mode: 'keep' });
    expect(auto.report).toMatchObject({ before: 3, after: 1, added: 1, removed: 3, locked: 0, changed: 0 });
    expect(auto.report!.panels.map((p) => p.reason)).toEqual(['wiring', 'replaced', 'removed', undefined]);
    const keep: CadWallPlan = {
      mode: 'keep',
      overrides: [{ id: 'replacement', mode: 'keep', source: 'right' }],
    };
    const assigned = transferWall(show, revised, keep);
    expect(layout(assigned.show).get('replacement')).toEqual(layout(show).get('right'));
    expect(assigned.report!.panels.at(-1)).toMatchObject({ source: 'right', locked: true });
    delete keep.overrides![0].source;
    expect(() => transferWall(show, revised, keep)).toThrow(/source cabinet/);
    keep.overrides![0].id = 'left';
    expect(() => transferWall(show, revised, keep)).toThrow(/revised drawing/);
  });

  it('assigns a new muted destination explicitly without changing the active image, patch or output state', () => {
    const show = project();
    const revised = structuredClone(show);
    revised.fixtures.push(
      fixture('matrix', 'center', 0.1, 0.2, 0.3, {
        id: 'new',
        enabled: false,
        ledCount: 16,
        dmxChannel: 145,
        name: 'Spare',
      }),
    );
    const group = transferWall(show, revised, { mode: 'keep' });
    expect(group.report).toMatchObject({
      active: true,
      before: 3,
      after: 3,
      added: 0,
      removed: 0,
      locked: 3,
      muted: 1,
      newMuted: 1,
      dormant: 0,
      changed: 0,
    });
    expect(group.report!.panels.at(-1)).toMatchObject({ id: 'new', reason: 'muted', locked: false });
    const planned = transferWall(show, revised, {
      mode: 'fit',
      overrides: [{ id: 'new', mode: 'keep', source: 'mid' }],
    });
    expect(planned.report).toMatchObject({ locked: 0, dormant: 1, changed: 0 });
    expect(planned.report!.panels.at(-1)).toMatchObject({
      name: 'Spare',
      source: 'mid',
      reason: 'muted',
      locked: true,
      after: undefined,
    });
    expect(layout(planned.show)).toEqual(layout(show));
    expect(planned.show.fixtures.at(-1)).toMatchObject({ enabled: false, dmxChannel: 145 });
    const active = structuredClone(planned.show);
    active.fixtures.at(-1)!.enabled = true;
    expect(layout(active).get('new')).toEqual(layout(show).get('mid'));
    const release = transferWall(planned.show, planned.show, {
      mode: 'existing',
      overrides: [{ id: 'new', mode: 'fit' }],
    });
    expect(release.report).toMatchObject({ locked: 0, dormant: 0, newMuted: 0 });
    expect(release.show.wallScore).not.toHaveProperty('mapping');
  });

  it('keeps a detached score offline and does not invent a wall on an unrelated project', () => {
    const show = project();
    const offline = { ...show, beatSha256: '3'.repeat(64) };
    const result = transferWall(offline, offline, { mode: 'keep' });
    expect(result.report).toMatchObject({ attached: false, locked: 3 });
    expect(projectWall(result.show)).toBeUndefined();
    expect(result.show.wallScore!.music).toBe(show.beatSha256);
    delete show.wallScore;
    expect(reviseWall(show, show)).toEqual({ show });
    expect(() => reviseWall(show, show, { mode: 'keep' })).toThrow(/Save a video wall/);
  });

  it('protects pinned frames and their fade but allows an unpinned shot to change', () => {
    const show = project();
    const revised = structuredClone(show);
    const [a, b] = revised.wallScore!.score.scenes;
    b.gain = 21;
    expect(transferWall(show, revised).show.wallScore!.score.scenes[1].gain).toBe(21);
    b.transition = 'cut';
    expect(() => transferWall(show, revised)).toThrow(/pinned wall shot 1/);
    b.transition = 'dip';
    a.slot = 3;
    expect(() => transferWall(show, revised)).toThrow(/pinned wall shot 1/);
    revised.wallScore!.music = '4'.repeat(64);
    expect(() => transferWall(show, revised)).toThrow(/recording/);
  });

  it('rejects imported transforms, unknown commands, duplicate and invalid identities, and ambiguous fit sources', () => {
    const item = { id: 'left', mode: 'keep' };
    for (const value of [
      null,
      {},
      [],
      { mode: 'accept' },
      { mode: 'existing', approve: true },
      { mode: 'keep', overrides: {} },
      ...[
        [item, item],
        [null],
        [{ ...item, id: '__proto__' }],
        [{ ...item, source: '\x00' }],
        [{ ...item, id: '' }],
        [{ ...item, uv: [1, 2] }],
        [{ ...item, mode: 'fit', source: 'mid' }],
      ].map((overrides) => ({ mode: 'fit', overrides })),
    ])
      expect(() => validateWallPlan(value)).toThrow(/video wall/);
  });

  it('warns that adding a spare disconnects the stock wall even with no cabinet moves', () => {
    const show = nightfallShowcase();
    const revised = structuredClone(show);
    revised.fixtures.push({ ...revised.fixtures[0], enabled: false, id: 'spare' });
    const preview = reviseWall(show, revised);
    expect(preview.report).toMatchObject({ active: true, moved: 0, changed: 0, before: 128, after: 128 });
    expect(preview.show.wallScore).toBeUndefined();
    const result = reviseWall(show, revised, { mode: 'fit' });
    expect(projectWall(result.show)).toEqual(wallSource(show));
  });

  it('carries the implicit 400-fixture Nightfall wall only by choice, with one crop left to refit', () => {
    const show = nightfallShowcase();
    const edited = {
      ...show,
      fixtures: show.fixtures.map((f) => (f.id === 'night-amphitheatre-193' ? { ...f, x: 0.12 } : f)),
    };
    expect(show.wallScore).toBeUndefined();
    const preview = reviseWall(show, edited);
    expect(preview.show).toBe(edited);
    expect(preview.report).toMatchObject({
      before: 128,
      after: 128,
      moved: 1,
      wouldChange: 128,
      changed: 128,
    });
    const id = 'night-amphitheatre-194';
    const result = reviseWall(show, edited, { mode: 'keep', overrides: [{ id, mode: 'fit' }] });
    expect(result.report).toMatchObject({ changed: 1, locked: 127 });
    expect(projectWall(result.show)).toEqual(wallSource(show));
    const expected = layout(show);
    expected.set(id, layout(edited).get(id)!);
    expect(layout(result.show)).toEqual(expected);
    const ai = buildPlan(result.show, { cue: 0, layer: 0, fixture: -1 }, 'wall 2 gain 33');
    expect(ai.show.wallScore!.mapping).toEqual(result.show.wallScore!.mapping);
    expect(projectWall(ai.show)!.scenes[1].gain).toBe(33);
  });

  it('reopens a wall-only decision for a readdressed cabinet without re-enabling it', async () => {
    const show = project();
    const revised = structuredClone(show);
    revised.fixtures[0].dmxChannel = 145;
    const bytes = exportPortablePlot(revised.fixtures, revised.venue);
    const study = await inspectMvr(bytes, show.venue, show);
    const wall: CadWallPlan = { mode: 'existing', overrides: [{ id: 'left', mode: 'keep', source: 'mid' }] };
    const file = await saveCadReview(
      show,
      study,
      { ...defaultCad, patch: true },
      {
        choices: new Map(),
        style: '',
        originalLooks: new Set(),
        wall,
      },
    );
    const restored = await readCadReview(file, show, study);
    expect(restored.production!.wall).toEqual(wall);
    const revision = applyCadRevision(show, study, restored);
    const result = reviseWall(show, revision.show, restored.production!.wall);
    expect(result.report).toMatchObject({
      before: 3,
      after: 2,
      removed: 1,
      muted: 1,
      newMuted: 0,
      dormant: 1,
    });
    expect(result.show.fixtures[0]).toMatchObject({ id: 'left', enabled: false, dmxChannel: 145 });
    expect(result.show.wallScore!.mapping).toEqual([{ id: 'left', uv: layout(show).get('mid') }]);
  });

  it('rebuilds a wall + lighting rescore from three-way MVR and undoes the approved revision in one operation', async () => {
    const show = project();
    const inspect = (s: Show) => inspectMvr(exportPortablePlot(s.fixtures, s.venue), show.venue, show);
    const revised = structuredClone(show);
    revised.fixtures[0].x = 0.12;
    const base = await inspect(show);
    const returned = await inspect(revised);
    const plan: CadWallPlan = { mode: 'keep', overrides: [{ id: 'mid', mode: 'fit' }] };
    const request: CadProductionDraft = {
      choices: new Map(),
      style: 'ice',
      originalLooks: new Set(),
      wall: plan,
    };
    const file = await saveCadReview(show, returned, { ...defaultCad, base }, request);
    const packet = JSON.parse(file);
    expect(packet.format).toBe('open-ambilight/cad-review-10');
    expect(packet.production.wall).toEqual(plan);
    expect(file).not.toMatch(/Custom left|wallScore|inPoint|approved|"uv"/);
    const restored = await readCadReview(file, show, returned, base);
    expect(restored.production).toEqual(request);
    const revision = applyCadRevision(show, returned, { ...restored, base });
    const draft = restored.production!;
    const review = prepareProduction(revision.show, draft.choices, draft.style);
    const scored = chooseProductionCues(review, new Set());
    const result = reviseWall(show, scored, draft.wall);
    expect(result.report).toMatchObject({ moved: 1, changed: 1, locked: 2, pinned: 1 });
    expect(result.show.fixtures[0].x).toBeCloseTo(0.12);
    expect(result.show.cues).not.toEqual(show.cues);
    expect(projectWall(result.show)).toEqual(projectWall(show));
    const history = new History(show);
    history.show = result.show;
    history.commit();
    history.move(false);
    expect(history.show).toEqual(show);
    expect(history.undoable).toBe(false);
    history.move(true);
    expect(history.show).toEqual(result.show);
    packet.production.wall.mode = 'fit';
    await expect(readCadReview(JSON.stringify(packet), show, returned, base)).rejects.toThrow(/damaged/);
    const stale = structuredClone(show);
    stale.wallScore!.score.scenes[0].slot = 3;
    await expect(readCadReview(file, stale, returned, base)).rejects.toThrow(/Studio show/);
    await expect(readCadReview(file, show, base, base)).rejects.toThrow(/returned MVR/);
    plan.overrides![0].id = 'missing';
    await expect(saveCadReview(show, returned, { ...defaultCad, base }, request)).rejects.toThrow(
      /revised drawing/,
    );
  });
});
