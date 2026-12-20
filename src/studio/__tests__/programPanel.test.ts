import { describe, expect, it, vi } from 'vitest';
import { nightfallShowcase } from '../nightfallShowcase';
import { stageValue } from '../programPanel';

vi.mock('../ui', async () => ({ esc: (await import('../escapeHtml')).esc }));

describe('Stored stage values in Programming sources', () => {
  const show = nightfallShowcase();
  const first = show.cues[0], layer = first.layers[0];

  it('keeps explicit zero values distinct from inherited defaults', () => {
    expect(stageValue(show, first, 'wallMix')).toContain('IMAG camera 0%');
    expect(stageValue(show, first, 'wallMix')).toContain('fascia 24%');
    expect(stageValue(show, first, 'twilight')).toBe('86%');
    expect(stageValue(show, { ...first, twilight: 0 }, 'twilight')).toBe('0%');
    expect(stageValue(show, { ...first, twilight: undefined }, 'twilight')).toBeUndefined();
    expect(stageValue(show, first, 'projection')).toBe('Off');
  });

  it('matches the drawing plane and artwork size in Laser design', () => {
    const value = stageValue(show, show.cues[11], 'projection');
    expect(value).toContain('Simulation · Canopy · Tunnel ring · 8 projectors · 8 beats');
    expect(value).toContain('plane ' + +(0.16 * show.venue.depth).toFixed(3) + ' m');
    expect(value).toContain('artwork 48%');
    expect(stageValue(show, { ...first, projection: { count: 1, depth: 0 } }, 'projection'))
      .toBe('Simulation · 1 projector · plane 0 m');
  });

  it('lists each target in physical units without treating names as markup', () => {
    const firstId = Object.keys(first.kinetic!)[0];
    const piece = show.set!.find(p => p.id === firstId)!;
    const rig = { ...show, set: [{ ...piece, name: '<L> & R' }] };
    const c = { ...first, kinetic: {
      [firstId]: { liftY: -2, pitch: 0, yaw: 15, slideX: 0.52, slideZ: -1, roll: -17 },
      '<test>': { liftY: 1.25 },
    }};
    const value = stageValue(rig, c, 'kinetic');
    expect(value).toContain('2 targets · lift -2 to 1.25 m');
    expect(value).toContain('Lift -2 m, Slide X 0.52 m, Slide Z -1 m, Pitch 0°, Roll -17°, Yaw 15°');
    expect(value).toContain('&lt;L&gt; &amp; R');
    expect(value).toContain('&lt;test&gt;');
    expect(value).not.toContain('<test>');
  });

  it('reports signed spin, strobe rate and shutter state', () => {
    const finale = show.cues[27].layers;
    const outer = finale.find(l => l.name === 'Release · outer')!;
    expect(stageValue(show, outer, 'panSpin')).toBe('34%');
    expect(stageValue(show, outer, 'tiltSpin')).toBe('14%');
    expect(stageValue(show, finale.find(l => l.name === 'Spectrum pulse · pixel rails')!, 'strobe'))
      .toBe('Pulse · 12 Hz · width 42% · tube 100%');
    const l = { ...layer, panSpin: -0.27, tiltSpin: 0.43 };
    expect(stageValue(show, l, 'panSpin')).toBe('-27%');
    expect(stageValue(show, l, 'tiltSpin')).toBe('43%');
    expect(stageValue(show, { ...l, strobe: { mode: 'open', rate: 5 } }, 'strobe')).toBe('Open');
    expect(stageValue(show, { ...l, strobe: { mode: 'open', rate: 0, tube: .6 } }, 'strobe')).toBe('Open · tube 60%');
    expect(stageValue(show, { ...l, strobe: { mode: 'pulse', rate: 0 } }, 'strobe')).toContain('Open');
    expect(stageValue(show, { ...l, strobe: { mode: 'thunder', rate: 16, duty: .28, tube: 0 } }, 'strobe'))
      .toBe('Thunder burst · 16 Hz · width 28% · tube 0%');
  });
});
