import { describe, expect, it } from 'vitest';
import { fxKinds, fxLevel, fxLimit, fxPatterns, makeFx, type EffectClip, type EffectKind } from '../fx';
import { FxPlan, fxStride } from '../gpu/fx';
import { nightfallShowcase } from '../nightfallShowcase';
import { cueAt } from '../model';
import { proposeProjection } from '../projection';
import { createShow } from '../presets';

function source(kind: EffectKind, patch: Partial<EffectClip> = {}): EffectClip {
  return {
    ...makeFx(kind, 2, 14, 120, 8),
    count: 1,
    seed: 4831,
    intensity: 0.8,
    fadeIn: 1,
    fadeOut: 2,
    ...patch,
  };
}

function stage(...effects: EffectClip[]) {
  const show = createShow('blank');
  show.venue = { width: 32, height: 12, depth: 20, backdrop: 'black' };
  show.master = 0.5;
  show.effects = effects;
  return show;
}

describe('GPU timeline source packing', () => {
  it('mutes the entire virtual laser lane on a dark cue and restores scoped projection and independent rows on seek', () => {
    const row = source('laser', { count: 3, pattern: 'sheet' });
    const clip = source('laser');
    const show = stage(clip, row, source('fog'), source('jet'), source('confetti'));
    show.cues[0].projection = { enabled: false };
    const plan = new FxPlan();
    expect(plan.populate(show, 4, false)).toBe(3);
    expect([...plan.counts]).toEqual([1, 1, 0, 1]);
    show.projection = proposeProjection(show, 'line', 'wave', 8);
    show.projection.clipIds = [clip.id];
    show.cues[1].time = 5;
    show.cues[1].projection = { enabled: true, count: 2 };
    for (const t of [5, 4, 6]) {
      plan.populate(show, t, false);
      expect([...plan.counts]).toEqual([1, 1, t < 5 ? 0 : 5, 1]);
      expect(plan.artLength).toBe(t < 5 ? 0 : 19);
      if (t >= 5) {
        expect(plan.data[plan.first(2) + 12]).toBe(8);
        expect(plan.data[plan.first(2) + 2 * fxStride + 12]).toBe(2);
      }
    }
  });

  it('keeps Nightfall quiet acts dark even while unbound laser clips have a nonzero envelope', () => {
    const show = nightfallShowcase();
    const plan = new FxPlan();
    expect(show.projection?.clipIds).toEqual(['night-fx-3', 'night-fx-5', 'night-fx-9', 'night-fx-11']);
    for (const [id, count] of [[2, 0], [3, 8], [4, 2], [5, 8], [7, 0], [9, 8], [10, 3], [11, 10]] as const) {
      const clip = show.effects!.find((f) => f.id === 'night-fx-' + id)!;
      const time = clip.start + 0.5 * clip.duration;
      expect(fxLevel(clip, time)).toBeGreaterThan(0);
      expect(show.cues[cueAt(show.cues, time)].projection?.enabled).toBe(count > 0);
      plan.populate(show, time, false);
      expect(plan.counts[2], clip.name).toBe(count);
      expect(plan.artLength > 0).toBe(show.projection!.clipIds.includes(clip.id));
    }
  });

  it('refreshes a same-count design after replacement or edits in place, including inherited paths and clip routing', () => {
    const clip = source('laser', { count: 1, pattern: 'fan' });
    const show = stage(clip);
    const plan = new FxPlan();
    const j = plan.first(2);
    show.cues[0].projection = { count: 3 };
    show.projection = proposeProjection(show, 'line', 'wave', 2);
    plan.populate(show, 4, false);
    expect(plan.artLength).toBe(19);
    show.projection = proposeProjection(show, 'wings', 'star', 2);
    plan.populate(show, 4, false);
    expect(plan.artLength).toBe(10);
    const base = show.projection;
    base.depth = 0.6;
    base.radius = 0.4;
    base.path = [{ x: 0.3, y: 0.7 }];
    base.projectors[0].x = 0.2;
    base.projectors[1] = { ...base.projectors[1], x: 0.6 };
    plan.populate(show, 4, false);
    expect(plan.data[j + 2 * fxStride]).toBeCloseTo(0.4 * show.venue.width);
    expect(plan.scans[0]).toBeCloseTo(0.3 * show.venue.width);
    expect(plan.scans[2]).toBeCloseTo(0.6 * show.venue.depth);
    expect(plan.art[1]).toBeCloseTo(-0.4 * show.venue.height);
    base.projectors[0].x = 0.4;
    plan.populate(show, 4, false);
    expect(plan.data[j + 2 * fxStride]).toBeCloseTo(0.5 * show.venue.width);
    base.depth = 0.2;
    plan.populate(show, 4, false);
    expect(plan.scans[2]).toBeCloseTo(0.2 * show.venue.depth);
    base.clipIds = ['other'];
    plan.populate(show, 4, false);
    expect(plan.counts[2]).toBe(1);
    expect(plan.data[j + 12]).toBe(0);
    base.clipIds = [];
    show.cues[0].projection.count = 4;
    show.cues[0].projection.motif = 'diamond';
    plan.populate(show, 4, false);
    expect(plan.counts[2]).toBe(4);
    expect(plan.artLength).toBe(4);
  });

  it('packs laser parameters per source and keeps the settings aligned across the bank limit', () => {
    const p = new FxPlan();
    const s = stage(source('laser', { count: 32, pattern: 'tunnel', rays: 17, opening: .5 }),
      source('laser', { count: 32, pattern: 'liquid', rays: 8, incline: .75, spectrum: .25 }));
    p.populate(s, 5, false);
    expect(p.counts[2]).toBe(48);
    for (let i = 0; i < 48; i++) {
      const scan = p.scans.slice(i*4,i*4+4);
      expect(scan[0]).toBe(i < 24 ? 17 : 8);
      expect(scan[1]).toBeCloseTo(i < 24 ? .5 : .76);
      expect(scan[2]).toBe(i < 24 ? .5 : .75);
      expect(scan[3]).toBe(i < 24 ? 0 : .25);
    }
  });

  it.each(['curvedArc', 'towerLeft', 'towerRight', 'trussDown'] as const)(
    'retains the authored %s mounts, row phases and individual seeds when 32 sources are thinned to 24',
    (mount) => {
      const bank = source('laser', { count: 32, mount, pattern: 'fan', spread: 0.9, depth: 0.4 });
      const full = new FxPlan(), reduced = new FxPlan();
      full.populate(stage(bank), 5, false);
      reduced.populate(stage(bank, source('laser', { count: 32 })), 5, false);
      const first = reduced.first(2);
      expect(reduced.counts[2]).toBe(48);
      for (let i = 0; i < 24; i++) {
        const authored = Math.round(i * 31 / 23);
        const a = first + authored * fxStride, b = first + i * fxStride;
        expect(reduced.data.slice(b, b + 15)).toEqual(full.data.slice(a, a + 15));
        expect(reduced.data[b + 15]).toBe(24);
      }
    },
  );

  it('selects an actual middle mount without changing the authored fan gesture when just one survives', () => {
    const bank = source('laser', { count: 4, mount: 'curvedArc', pattern: 'fan' });
    const full = new FxPlan(), reduced = new FxPlan();
    full.populate(stage(bank), 5, false);
    const others = Array.from({ length: 6 }, () => source('laser', { count: 32 }));
    reduced.populate(stage(bank, ...others), 5, false);
    const j = full.first(2);
    expect(reduced.data.slice(j, j + 15)).toEqual(full.data.slice(j + 2 * fxStride, j + 2 * fxStride + 15));
    // Fan pitch uses a >= 3 branch. Optical compensation only begins above 5.
    expect(reduced.data[j + 15]).toBeGreaterThanOrEqual(3);
    expect(reduced.data[j + 15]).toBeLessThanOrEqual(5);
  });

  it('projects an off-center row in metres and converts tint to linear RGB', () => {
    const plan = new FxPlan();
    const f = source('laser', {
      count: 3,
      x: 0.25,
      y: 0.5,
      depth: 0.75,
      spread: 0.5,
      speed: 1.5,
      color: '#8040ff',
      pattern: 'sheet',
    });
    const show = stage(f);
    const original = structuredClone(show);
    expect(plan.populate(show, 4, false)).toBe(3);
    const j = plan.first(2);
    const row = [0, 1, 2].map((i) => j + i * fxStride);
    expect(row.map((a) => plan.data[a])).toEqual([4, 8, 12]);
    expect(row.map((a) => plan.data[a + 13])).toEqual([-1, 0, 1]);
    expect([...plan.data.slice(j + 1, j + 4)]).toEqual([6, 15, 4]);
    expect(plan.data[j + 4]).toBeCloseTo((128 / 255) ** 2);
    expect(plan.data[j + 5]).toBeCloseTo((64 / 255) ** 2);
    expect(plan.data[j + 6]).toBe(1);
    expect(plan.data[j + 8]).toBe(3);
    expect(plan.data[j + 12]).toBe(fxPatterns.indexOf('sheet'));
    expect(new Set(row.map((a) => plan.data[a + 11])).size).toBe(3);
    expect(show).toEqual(original);
  });

  it('keeps single sources centered, rows on the plot and a zero-speed phase frozen', () => {
    const plan = new FxPlan();
    const show = stage(
      source('spark', { x: 0.875, spread: 1, count: 3 }),
      source('snow', { x: 0.5, spread: 1, speed: 0 }),
    );
    expect(plan.populate(show, 7, false)).toBe(4);
    const j = plan.first(3);
    expect([0, 1, 2, 3].map((i) => plan.data[j + i * fxStride])).toEqual([24, 28, 32, 16]);
    expect(plan.data[j + 3 * fxStride + 8]).toBe(0);
  });

  it('synchronizes each laser bank without losing individual detail or the fog clock', () => {
    const plan = new FxPlan();
    const show = stage(
      source('laser', { count: 4, pattern: 'wave', speed: 0 }),
      source('laser', { count: 2, seed: 717 }),
      source('fog', { speed: 0.5 }),
    );
    plan.populate(show, 5, false);
    const lane = (i: number) => plan.first(2) + i * fxStride;
    const phases = [0, 1, 2, 3, 4, 5].map(i => plan.data[lane(i) + 14]);
    expect(new Set(phases.slice(0, 4)).size).toBe(1);
    expect(phases[4]).toBe(phases[5]);
    expect(phases[0]).not.toBe(phases[4]);
    expect(plan.data[lane(0) + 15]).toBe(4);
    expect(plan.data[lane(5) + 15]).toBe(2);
    expect(plan.data[lane(3) + 8]).toBe(0);
    expect(plan.data[plan.first(0) + 14]).toBe(3);
    expect(plan.data[plan.first(0) + 15]).toBe(8);
  });

  it('uses the timeline envelope and master once and drops every stale instance on blackout or seek', () => {
    const plan = new FxPlan();
    const show = stage(source('flame'));
    const gain = plan.first(1) + 7;
    for (const [time, value] of [
      [2.5, 0.2],
      [4, 0.4],
      [9.5, 0.1],
    ]) {
      expect(plan.populate(show, time, false)).toBe(1);
      expect(plan.data[gain]).toBeCloseTo(value);
    }
    for (const t of [undefined, NaN, -1, 2, 10, 11]) {
      expect(plan.populate(show, t, false)).toBe(0);
      expect([...plan.counts]).toEqual([0, 0, 0, 0]);
    }
    expect(plan.populate(show, 4, true)).toBe(0);
    show.master = 0;
    expect(plan.populate(show, 4, false)).toBe(0);
    show.master = 1;
    show.effects![0].enabled = false;
    expect(plan.populate(show, 4, false)).toBe(0);
    delete show.effects;
    expect(plan.populate(show, 4, false)).toBe(0);
  });

  it('separates all ten effects, keeps all five laser patterns and reproduces a frame after a jump', () => {
    const plan = new FxPlan();
    const show = stage(
      ...(Object.keys(fxKinds) as EffectKind[]).map((k) => source(k)),
      ...fxPatterns.map((pattern) => source('laser', { pattern })),
    );
    expect(plan.populate(show, 4, false)).toBe(15);
    expect([...plan.counts]).toEqual([2, 2, 6, 5]);
    const pattern = plan.first(2) + fxStride + 12;
    expect(fxPatterns.map((_, i) => plan.data[pattern + i * fxStride])).toEqual([0, 1, 2, 3, 4]);
    const first = plan.data.slice();
    plan.populate(show, 7.5, false);
    expect(plan.data).not.toEqual(first);
    plan.populate(show, 4, false);
    expect(plan.data).toEqual(first);
  });

  it('bounds simultaneous emitters and particle work even at the show clip limit', () => {
    const kinds: EffectKind[] = ['haze', 'jet', 'laser', 'firework'];
    const show = stage(
      ...Array.from({ length: fxLimit }, (_, i) =>
        source(kinds[i % kinds.length], { count: 32, id: String(i), spread: 1 }),
      ),
    );
    const plan = new FxPlan();
    expect(plan.populate(show, 5, false)).toBe(168);
    expect([...plan.counts]).toEqual([8, 48, 48, 64]);
    expect(plan.data.every(Number.isFinite)).toBe(true);
    expect(plan.rate(3, 0) * plan.counts[3]).toBeLessThanOrEqual(4096);
    expect(plan.rate(3, 3) * plan.counts[3]).toBeLessThanOrEqual(18432);
    expect(plan.rate(2, 0)).toBe(49);
    const row = stage(source('fog', { count: 32, spread: 1 }));
    expect(plan.populate(row, 4, false)).toBe(8);
    expect(plan.data[0]).toBe(0);
    expect(plan.data[7 * fxStride]).toBe(32);
  });
});
