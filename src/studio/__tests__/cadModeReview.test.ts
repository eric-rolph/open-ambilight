import { describe, expect, it } from 'vitest';
import { reviewCadModes } from '../cadModeFit';
import { cadAlternatives, cadReplacements } from '../cadReplacements';
import { productionNightfall } from '../nightfallRig';
import { buildPatch } from '../patch';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import type { Fixture } from '../model';

const mode = (key: string) => factory.find((p) => p.catalog === key)!;
const head = (id: string, key: string, channel: number) =>
  applyPersonality(
    fixture('moving_head', 'truss', 0.5, 0.2, 0.3, { id, name: id, dmxChannel: channel }),
    mode(key),
    true,
  );
function show(...fixtures: Fixture[]) {
  return { ...createShow('blank'), fixtures };
}

describe('CAD mode review before adding to the draft', () => {
  it('matches every alternative in the selector at a free address and preserves all sources', () => {
    const original = structuredClone(factory);
    for (const p of factory) {
      const f = head('spot', p.catalog!, 1);
      const before = structuredClone(f);
      const { rows } = reviewCadModes(show(f), f.id, new Map())!;
      expect(rows).toHaveLength(factory.length - 1);
      expect(
        rows
          .filter((r) => r.fit)
          .map((r) => r.key)
          .sort(),
      ).toEqual(
        cadAlternatives(f)
          .map((r) => r.key)
          .sort(),
      );
      expect(rows.filter((r) => !r.fit).every((r) => !!r.reason)).toBe(true);
      expect(f).toEqual(before);
    }
    expect(factory).toEqual(original);
  });

  it('reports effective prism, blade and iris resolution together with loss of mapped controls', () => {
    const s = show(head('A', 'rivale-65', 100));
    const report = reviewCadModes(s, 'A', new Map())!;
    expect(report.address).toBe('U1.100–1.164');
    expect(report.rows[0]).toMatchObject({
      key: 'rivale-42',
      fit: true,
      same: true,
      address: 'U1.100–1.141',
    });
    expect(report.rows[0].diff.fineLost).toEqual(
      expect.arrayContaining(['prism1', 'prism2', 'iris', 'blade1a', 'blade4b', 'moduleturn']),
    );
    const wash = report.rows.find((r) => r.key === 'rogue-r2x-wash-15')!;
    expect(wash.fit).toBe(false);
    expect(wash.diff.lost).toContain('nativeBlades');
    expect(wash.diff.detentsLost.length).toBeGreaterThan(0);
    expect(wash.reason).toMatch(/control would be lost/);
  });

  it('reports the intersection with every muted and staged neighbor by current row even after a reorder', () => {
    const muted = { ...head('B', 'rivale-42', 43), enabled: false };
    const s = show(muted, head('A', 'rivale-42', 1));
    const before = structuredClone(s);
    const choices = new Map([['A', 'rivale-65']]);
    const report = reviewCadModes(s, 'A', choices)!;
    expect(report.staged).toBe('rivale-65');
    expect(report.plot).toMatchObject({ start: 1, end: 42, capacity: 42 });
    expect(report.rows.find((r) => r.key === 'rivale-65')).toMatchObject({
      fit: false,
      reason: '',
      overlaps: [{ number: 1, name: 'B', muted: true, start: 43, end: 65 }],
    });
    expect(reviewCadModes(s, 'B', choices)!.plot.capacity).toBe(0);
    expect(reviewCadModes(s, 'B', choices)!.overlaps).toMatchObject([{ number: 2, start: 43, end: 65 }]);
    expect(reviewCadModes(s, 'B', choices)!.rows.find((r) => r.key === 'rivale-65')).toMatchObject({
      fit: false,
      overlaps: [{ number: 2, name: 'A', muted: true, start: 43, end: 65 }],
    });
    expect(reviewCadModes(s, 'B', new Map())!.rows.find((r) => r.key === 'rivale-65')?.fit).toBe(true);
    expect(() => cadReplacements(s, choices)).toThrow(/overlap/i);
    expect(s).toEqual(before);
    expect([...choices]).toEqual([['A', 'rivale-65']]);
  });

  it('respects padded RGB strip tails, exact universe limits and each downstream conflict', () => {
    const strip = fixture('strip', 'wings', 0, 0, 0, { dmxChannel: 506, ledCount: 5 });
    const a = { ...head('A', 'rivale-42', 10), dmxUniverse: 2 };
    const s = show(
      a,
      strip,
      ...[52, 73, 75].map((channel) =>
        fixture('spot', 'floor', 0, 0, 0, { dmxUniverse: 2, dmxChannel: channel, profile: 'dimmer' }),
      ),
    );
    expect(buildPatch(s.fixtures).valid).toBe(true);
    const profile = () => reviewCadModes(s, 'A', new Map())!.rows.find((r) => r.key === 'rivale-65')!;
    expect(reviewCadModes(s, 'A', new Map())!.plot.capacity).toBe(42);
    expect(profile().overlaps.map((p) => [p.number, p.start, p.end])).toEqual([
      [3, 52, 52],
      [4, 73, 73],
    ]);
    a.dmxChannel = 9;
    expect(profile().overlaps[0]).toMatchObject({ number: 2, start: 9, end: 9 });
    a.dmxChannel = 448;
    expect(profile()).toMatchObject({ fit: true, overflow: 0, address: 'U2.448–2.512' });
    a.dmxChannel = 449;
    expect(profile()).toMatchObject({ fit: false, overflow: 1, address: 'U2.449–2.512' });
    expect(reviewCadModes(s, strip.id, new Map())!.address).toBe('U1.506–2.009');
  });

  it('reports edited settings, protected measurements and stale selections without recommending them', () => {
    const f = head('A', 'rogue-r2x-wash-23', 1);
    const s = show(f);
    const review = () => reviewCadModes(s, 'A', new Map())!.rows.find((r) => r.key === 'rogue-r2x-wash-15')!;
    const ctc = f.personality!.channels.find((ch) => ch.name === 'CTC')!;
    ctc.value = 131;
    expect(review().reason).toMatch(/edited CTC/);
    ctc.value = 96;
    f.panRate = 180;
    expect(review().reason).toMatch(/Motor timing/);
    delete f.panRate;
    expect(review().fit).toBe(true);
    for (const entry of [[['A', 'bad-mode']], [['removed', 'rivale-42']]] as const) {
      const result = reviewCadModes(s, 'A', new Map<string, string>(entry))!;
      expect(result.stale).toBe(true);
      expect(result.rows.some((r) => r.fit)).toBe(false);
    }
    expect(reviewCadModes(s, 'gone', new Map())).toBeUndefined();
  });

  it('uses revised footprints for the entire 400-unit Red Rocks rig while leaving the current patch alone', () => {
    const s = productionNightfall(false, 'redrocks');
    const original = JSON.stringify(s);
    const first = s.fixtures[0];
    const staged = new Map(
      s.fixtures.filter((f) => f.personality?.catalog === 'rivale-65').map((f) => [f.id, 'rivale-42']),
    );
    expect(s.fixtures).toHaveLength(400);
    const proposal = reviewCadModes(s, first.id, staged)!;
    expect(proposal.rows[0]).toMatchObject({ key: 'rivale-42', fit: true, overlaps: [] });
    expect(proposal.staged).toBe('rivale-42');
    expect(JSON.stringify(s)).toBe(original);
  });
});
