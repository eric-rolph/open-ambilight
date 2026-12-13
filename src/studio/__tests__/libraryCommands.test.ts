import { describe, expect, it } from 'vitest';
import { validateShow } from '../model';
import { createShow } from '../presets';
import { buildPlan, needsConfirmation, planContext } from '../showPlan';
import { inks } from '../revision';
import { paletteBrief, paletteSuggestion } from '../libraryCommands';
import { usesOf } from '../library';
import { assistantExamples } from '../assistantExamples';

const pos = { cue: 1, layer: 1, fixture: 0 };
const arena = () => createShow('arena');
const draft = (...lines: string[]) => buildPlan(arena(), pos, lines.join('\n'));
const stored = 'palette color store Arctic';
const linked = 'palette 1 link cue 1-4 layer lead';

describe('Shared look programming', () => {
  it('targets unique named palettes and moves a focus in plot metres across every use', () => {
    const show = draft('palette point store Stage mark', 'palette 01 link cue 1-3 layer lead').show;
    const moved = buildPlan(
      show,
      pos,
      'palette "stage MARK" point downstage 1.5\npalette 1 point up 1\npalette 1 point left 2',
    ).show;
    const point = moved.library![0].values.point!;
    expect(point.x).toBeCloseTo(0.5 - 2 / show.venue.width);
    expect(point.y).toBeCloseTo(1 - 1 / show.venue.height);
    expect(point.depth).toBeCloseTo(0.5 - 1.5 / show.venue.depth);
    expect(usesOf(moved, moved.library![0].id).every((u) => u.layer.point?.x === point.x)).toBe(true);
    expect(paletteBrief('Move palette “stage mark” upstage 2 m', show)).toBe('Move palette 1 upstage 2 m');
    expect(() => buildPlan(show, pos, 'palette 1 point down 2')).toThrow(/outside/);
    expect(() => buildPlan(show, pos, 'palette "missing" point left 1')).toThrow(/find/);
    const clash = buildPlan(show, pos, 'palette group store Stage mark');
    expect(() => paletteBrief('Set palette "Stage mark" to teal', clash.show)).toThrow(/number/);
  });
  it('limits in-panel commands to one palette, leaving the source intact', () => {
    const show = draft(stored, linked).show;
    const copy = structuredClone(show);
    const entry = show.library![0];
    expect(paletteSuggestion(show, entry, 'teal and amber').colors).toEqual([
      inks.teal,
      inks.amber,
      inks.teal,
    ]);
    for (const bad of [
      'teal\\nmaster 10%',
      'half speed',
      'remove',
      'link cue 1 layer lead',
      'teal, speed 1',
    ]) {
      expect(() => paletteSuggestion(show, entry, bad)).toThrow();
    }
    expect(show).toEqual(copy);
  });
  it('stores the original selected layer after reordering without implicitly linking it', () => {
    const show = arena();
    const p = buildPlan(show, pos, 'cue current layer current up\n' + stored);
    expect(p.show.library![0].values).toEqual({ colors: show.cues[1].layers[1].colors });
    expect(p.show.cues[1].layers[0].links).toBeUndefined();
    expect(p.position).toMatchObject({ cue: 1, layer: 0 });
    expect(show.library).toBeUndefined();
    expect(needsConfirmation(show, p)).toBe(false);
  });

  it('propagates a shared color edit to cues and live snapshots and reports links when values match', () => {
    const start = draft('executor 4 stack 1-3', 'palette color store Arctic from cue 1 layer 1').show;
    const same = buildPlan(start, pos, 'palette 1 link cue 1 layer 1');
    expect(same.changes.map((c) => c.type)).toEqual(['palette', 'cue']);
    expect(same.changes[1].fields.some((f) => f.label.endsWith('Color link') && f.before === 'Local')).toBe(
      true,
    );
    const p = buildPlan(
      start,
      pos,
      [linked, 'palette 1 link executor 4 step all layer 1', 'palette last color teal and amber'].join('\n'),
    );
    const entry = p.show.library![0];
    const uses = usesOf(p.show, entry.id);
    expect(uses).toHaveLength(7);
    expect(uses.every(({ layer }) => layer.colors.join() === [inks.teal, inks.amber, inks.teal].join())).toBe(
      true,
    );
    expect(uses[0].layer.colors).not.toBe(entry.values.colors);
    expect(uses[1].layer.colors).not.toBe(uses[0].layer.colors);
    expect(p.changes[0].fields).toContainEqual({ label: 'Linked layers', before: '0', after: '7' });
    expect(p.changes.filter((c) => c.type === 'cue')).toHaveLength(4);
    expect(p.changes.find((c) => c.executor === 4)?.executorStep).toBe(1);
    expect(JSON.stringify(p.changes)).not.toContain(entry.id);
    expect(validateShow(p.show)).toBe(p.show);
  });

  it('auditions the precise playback step on store, relink and propagated changes', () => {
    const p = draft(
      'executor 4 stack 1-4',
      'palette color store Sky from executor 4 step 3 layer 1',
      'palette last link executor 4 step 2 layer 1',
      'palette last color #b0c0d0',
    );
    expect(p.steps[1]).toMatchObject({ executor: 4, executorStep: 3 });
    for (const s of p.steps.slice(2)) expect(s).toMatchObject({ executor: 4, executorStep: 2 });
    expect(p.changes[0]).toMatchObject({ type: 'palette', executor: 4, executorStep: 2 });
    const next = buildPlan(p.show, pos, 'palette last color violet');
    expect(next.changes.find((c) => c.type === 'executor')?.executorStep).toBe(2);
    expect(next.show.cues).toEqual(p.show.cues);
  });

  it('detaches ordinary local edits before later master updates, preserving unrelated attributes', () => {
    const p = draft(
      stored,
      'palette beam store Lens',
      'palette 1 link cue 1-3 layer 1',
      'palette 2 link cue 1-3 layer 1',
      'executor 4 stack 1-3',
      'cue 2 layer 1 violet',
      'executor 4 step 1 layer 1 zoom 15',
      'palette 1 color ice',
      'palette 2 beam zoom 4, gobo bars',
    );
    const [color, beam] = p.show.library!;
    const layer = p.show.cues[1].layers[0];
    const playback = p.show.executors![0].steps[0].layers[0];
    expect(layer.links).toEqual({ beam: beam.id });
    expect(layer).toMatchObject({ colors: [inks.violet, inks.violet, inks.violet], zoom: 4, gobo: 'bars' });
    expect(playback.links).toEqual({ color: color.id });
    expect(playback).toMatchObject({ colors: [inks.ice, inks.ice, inks.ice], zoom: 15 });
    expect(p.steps[5].detail).toContain('detach 1 palette link');
    expect(p.steps[6].detail).toContain('detach 1 palette link');
    expect(usesOf(p.show, color.id)).toHaveLength(5);
    expect(usesOf(p.show, beam.id)).toHaveLength(5);
  });

  it('edits movement and intensity without touching the original until linked', () => {
    const p = draft(
      'palette move store Cue path',
      'palette last move opening fan, half speed, travel 25%, phase 75%',
      'palette level store Low',
      'palette 2 level 60%, signal kick, amount 25%',
      'palette 1 link cue current layer current',
      'palette 2 link cue current layer current',
    );
    expect(p.show.cues[1].layers[1]).toMatchObject({
      movement: 'canopy',
      travel: 0.25,
      phase: 0.75,
      speed: arena().cues[1].layers[1].speed / 2,
      signal: 'kickOnset',
      level: 0.6,
      amount: 0.25,
    });
  });

  it('duplicates, recaptures, renames and relinks by family, then freezes values on unlink and removal', () => {
    const p = draft(
      stored,
      'palette 1 link cue 1-4 layer 1',
      'palette 1 duplicate',
      'palette last name Tropical',
      'palette last update from cue 6 layer 1',
      'palette 2 relink cue 2-4 layer 1',
      'palette 2 unlink cue 3 layer 1',
      'palette 1 unlink',
      'palette 2 color amber',
    );
    const [a, b] = p.show.library!;
    expect(a.id).not.toBe(b.id);
    expect(b.name).toBe('Tropical');
    expect(usesOf(p.show, a.id)).toHaveLength(0);
    expect(usesOf(p.show, b.id)).toHaveLength(2);
    expect(p.show.cues[2].layers[0].colors).toEqual(p.show.cues[5].layers[0].colors);
    expect(p.show.cues[2].layers[0].links).toBeUndefined();
    const frozen = buildPlan(p.show, pos, 'palette 2 remove');
    expect(needsConfirmation(p.show, frozen)).toBe(true);
    expect(frozen.show.cues[1].layers[0].colors).toEqual(b.values.colors);
    expect(frozen.show.cues[1].layers[0].links).toBeUndefined();
    expect(frozen.show.library).toEqual([a]);
    expect(frozen.changes[0].fields[0].label).toBe('Remove palette');
  });

  it('keeps stage points in metres and group masks explicit even after deleting their fixtures', () => {
    const p = draft(
      'palette point store Solo',
      'palette last point 3 1.5 4',
      'palette 1 link cue 1 layer 1',
      'palette group store Four',
      'palette 2 group fixtures 1-3,7',
      'palette 2 link cue 1 layer 1',
    );
    const layer = p.show.cues[0].layers[0],
      v = p.show.venue;
    expect(layer.point).toEqual({ x: 3 / v.width, y: 1 - 1.5 / v.height, depth: 4 / v.depth });
    expect(layer.mask).toEqual([0, 1, 2, 6].map((i) => p.show.fixtures[i].id));
    expect(p.changes[0].fields).toContainEqual({ label: 'Point X Y Z (m)', before: '—', after: '3 1.5 4' });
    expect(() => buildPlan(p.show, pos, 'fixtures 1-3,7 remove')).toThrow(/empty the fixture mask/);
    const partial = buildPlan(p.show, pos, 'fixtures 1-3 remove').show;
    expect(partial.library![1].values.mask).toEqual([p.show.fixtures[6].id]);
    expect(partial.cues[0].layers[0].links?.group).toBe(partial.library![1].id);
    const stripped = buildPlan(
      p.show,
      pos,
      'executor 1 cue 1\ncue 1 layer 1 target all\nfixtures 1-3,7 remove',
    ).show;
    expect(stripped.library![1].values.mask).toEqual([]);
    expect(stripped.executors![0].steps[0].layers[0].mask).toEqual([]);
    expect(stripped.executors![0].steps[0].layers[0].links?.group).toBe(stripped.library![1].id);
  });

  it('keeps internal references private and all examples available when names are taken', () => {
    const start = draft('palette color store Glacier', 'palette 1 link cue current layer current').show;
    const text = planContext(start, pos);
    expect(text).toContain('Palette 1 color Glacier');
    expect(text).not.toContain(start.library![0].id);
    expect(text.length).toBeLessThanOrEqual(6000);
    for (const [, example] of assistantExamples(start, pos).Palettes)
      expect(buildPlan(start, pos, example).show.library).toHaveLength(2);
  });

  it.each([
    'palette 1 link cue all layer 99',
    'palette 1 link executor 65 step 1 layer 1',
    'palette color store arCTIC',
    'palette color store',
    'palette color store from cue 1 layer 1',
    'palette 1 name ' + 'X'.repeat(97),
    'palette 1 duplicate Arctic',
    'palette last color teal, half speed',
    'palette 1 color red and bad',
    'palette 1 move half speed',
    'palette 1 remove now',
    'palette 1 link cue 1 layer 2 go',
    'palette 1 unlink cue 7 layer 1',
    'palette 1 update from cue 1-2 layer 1',
    'palette point store P\npalette last point -1 0 5',
    'palette point store P\npalette last point 1 1001 0',
    'palette group store G\npalette last group fixtures 99999',
    'palette 1 remove\npalette last link cue all layer lead',
  ])('rejects invalid or stale palette edits atomically · %s', (line) => {
    const show = draft(stored, linked).show;
    const original = structuredClone(show);
    expect(() => buildPlan(show, pos, 'master 80%\n' + line)).toThrow(/Step/);
    expect(show).toEqual(original);
  });
});
