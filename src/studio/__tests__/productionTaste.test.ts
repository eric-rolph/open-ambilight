import { describe, expect, it } from 'vitest';
import { arcFallback } from '../arcMusic';
import { productionNightfall } from '../nightfallRig';
import { recordingMap } from '../nightfallRecording';
import { productionStory, type StoryBeat } from '../productionStory';
import { directProduction, type Proposal } from '../productionScore';
import { learnDirection } from '../productionTaste';
import { createShow, fixture } from '../presets';
import { applyPersonality } from '../personalities';
import { touringModes } from '../touring';

function sample(count = 8) {
  const show = createShow('blank');
  show.fixtures = [fixture('matrix', 'center', 0.5, 0.5, 0.5, { ledCount: 20 })];
  show.cues = Array.from({ length: count }, (_, i) => ({ ...show.cues[0], id: 'c' + i, time: i }));
  show.duration = count;
  const meters = show.cues.map(() => ({
    energy: 60,
    bass: 55,
    air: 30,
    attacks: 80,
    tone: 30,
    rise: 12,
    reason: '',
  }));
  const story: StoryBeat[] = show.cues.map((_, i) => ({
    role: 'impact',
    target: 80,
    contrast: 55,
    accent: i,
    reason: '',
  }));
  const rows: Proposal[] = directProduction(show, meters, show, 'matrix').map((p) => ({
    ...p,
    optic: 'inherit',
    light: { ...p.light, level: 70, palette: 'gold' },
  }));
  return { show, meters, story, rows };
}

describe('Learn from edits', () => {
  it('learns from one Nightfall entrance and preserves relative levels and timing through the finale', () => {
    const show = productionNightfall(false, 'redrocks');
    const meters = arcFallback(show, recordingMap().moments);
    const story = productionStory(show, meters);
    const rows = directProduction(show, meters, show);
    const before = rows[6];
    const after: Proposal = {
      ...before,
      origin: 'Edited',
      light: { ...before.light, level: before.light.level - 9, palette: 'jade' },
    };
    rows[6] = after;
    const examples = new Map([[6, { before, after }]]);
    const targets = rows.map((_, i) => i);
    const snapshot = structuredClone(rows);
    const next = learnDirection(examples, rows, story, meters, targets, show);
    expect(next.changed).toBe(3);
    for (const [i, row] of rows.entries()) {
      if (![11, 22, 27].includes(i)) expect(next.rows[i]).toBe(row);
      else
        expect(next.rows[i]).toEqual({
          ...row,
          origin: 'Learned',
          reason: expect.stringContaining('cue 7'),
          light: { ...row.light, palette: 'jade', level: row.light.level - 9 },
        });
    }
    expect(rows).toEqual(snapshot);
    expect(learnDirection(examples, next.rows, story, meters, targets, show)).toEqual({
      ...next,
      changed: 0,
    });
  });
  it('abstains on conflicting colors, learns a weighted residual and ignores unrelated effect changes', () => {
    const { show, meters, story, rows } = sample();
    const examples = new Map(
      [0, 1].map((i) => {
        const before = rows[i];
        const after: Proposal = {
          ...before,
          light: { ...before.light, level: i ? 50 : 60, palette: i ? 'jade' : 'rose' },
          effect: 'laser',
          motif: 'wave',
          formation: 'line',
          peak: 3,
        };
        return [i, { before, after }];
      }),
    );
    const next = learnDirection(examples, rows, story, meters, [2, 2], show);
    expect(next.changed).toBe(1);
    expect(next.rows[2]).toEqual({
      ...rows[2],
      light: { ...rows[2].light, level: 55 },
      origin: 'Learned',
      reason: expect.stringContaining('cues 1, 2'),
    });
    expect(next.rows[3]).toBe(rows[3]);
    meters[1].energy = 82;
    meters[1].bass = 74;
    const biased = learnDirection(new Map([...examples].reverse()), rows, story, meters, [2], show);
    expect(biased.rows[2].light.palette).toBe('rose');
    expect(biased.rows[2].light.level).toBeGreaterThan(55);
  });
  it('skips manual, locked, inactive, silent, dissimilar, invalid and differently staged cues', () => {
    const { show, meters, story, rows } = sample(10);
    const before = rows[0];
    const after: Proposal = { ...before, light: { ...before.light, palette: 'ember' } };
    rows[1].origin = 'Edited';
    rows[2].use = false;
    show.cues[3].arc = { ...before.light, locked: true };
    meters[4].energy = 0;
    meters[5].bass = 1;
    story[6].role = 'withhold';
    meters[7].rise = NaN;
    story[8].target = 24;
    Object.assign(meters[9], { source: 'Live input' });
    expect(
      learnDirection(
        new Map([[0, { before, after }]]),
        rows,
        story,
        meters,
        rows.map((_, i) => i),
        show,
      ),
    ).toEqual({ rows, changed: 0 });
  });
  it('bounds the residual, keeps blackout levels, and respects real feed and wheel support', () => {
    const { show, meters, story, rows } = sample();
    const before = rows[0];
    const after: Proposal = {
      ...before,
      light: { ...before.light, level: 0, motion: 60, width: 25 },
      optic: 'fan',
      pattern: 'facets',
    };
    const examples = new Map([[0, { before, after }]]);
    rows[2].pattern = undefined;
    rows[2].light.level = 0;
    const next = learnDirection(examples, rows, story, meters, [1, 2], show);
    expect(next.rows[1]).toMatchObject({
      light: { level: 50, motion: 0, width: 100 },
      optic: 'inherit',
      pattern: 'facets',
    });
    expect(next.rows[2]).toBe(rows[2]);
    show.fixtures.push(
      applyPersonality(
        fixture('moving_head', 'truss'),
        touringModes().find((p) => p.catalog === 'rivale-42')!,
        true,
      ),
    );
    expect(learnDirection(examples, rows, story, meters, [1], show).rows[1].optic).toBe('fan');
  });
  it('is deterministic at the 512 cue limit and independent of example order', () => {
    const { show, meters, story, rows } = sample(512);
    const targets = rows.map((_, i) => i);
    const examples = new Map(
      targets.slice(0, 256).map((i) => {
        const before = rows[i];
        return [i, { before, after: { ...before, light: { ...before.light, level: 60 } } }];
      }),
    );
    const next = learnDirection(examples, rows, story, meters, targets, show);
    expect(next.changed).toBe(256);
    expect(learnDirection(new Map([...examples].reverse()), rows, story, meters, targets, show)).toEqual(
      next,
    );
  });
});
