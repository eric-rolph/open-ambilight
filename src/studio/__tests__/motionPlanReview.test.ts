import { describe, expect, it } from 'vitest';
import { motionChanges } from '../motionPlanReview';
import { nightfallShowcase } from '../nightfallShowcase';
import { makeLayer } from '../presets';

const venue = { width: 48, height: 17, depth: 28 };
function gesture() {
  return makeLayer({
    focusPath: { active: true, keys: [
      { time: 0, x: 0, y: 1, depth: 0, curve: 'linear' },
      { time: 1.5, x: .25, y: .75, depth: .5, curve: 'smooth' },
      { time: 3, x: 1, y: 0, depth: 1, curve: 'hold' },
    ] },
    choreography: { beats: 4, loop: true, keys: [
      { at: 0, level: 0, ease: 'linear' },
      { at: 1, level: .65, zoom: 8, hue: -12, ease: 'smooth' },
      { at: 4, level: 0, ease: 'linear' },
    ] },
  });
}

describe('Assistant motion review', () => {
  it('reports a single retimed release accent on the festival rig', () => {
    const show = nightfallShowcase();
    const source = show.cues[6].layers.find(l => l.name === 'Release · middle')!;
    const next = structuredClone(source);
    next.choreography!.keys[2].at = .75;
    expect(motionChanges(source, next, show.venue)).toEqual([
      { label: 'Motion key 3 · Beat', before: '0.5 beats', after: '0.75 beats' },
    ]);
  });

  it('uses stage coordinates in metres, times from GO, activation and outgoing curves', () => {
    const a = gesture(), b = structuredClone(a);
    b.focusPath!.active = false;
    Object.assign(b.focusPath!.keys[1], { time: 2, x: .5, y: 1, depth: .25, curve: 'hold' });
    expect(motionChanges(a, b, venue)).toEqual([
      { label: 'Focus path', before: 'Active', after: 'Inactive' },
      { label: 'Focus mark 2 · Time', before: '1.5 s', after: '2 s' },
      { label: 'Focus mark 2 · 2 s · Across', before: '12 m', after: '24 m' },
      { label: 'Focus mark 2 · 2 s · Height', before: '4.25 m', after: '0 m' },
      { label: 'Focus mark 2 · 2 s · Upstage', before: '14 m', after: '7 m' },
      { label: 'Focus mark 2 · 2 s · Curve', before: 'Smooth', after: 'Hold' },
    ]);
  });

  it('distinguishes unkeyed lanes, zero, angles, percentages, easing, loop mode and length', () => {
    const a = gesture(), b = structuredClone(a);
    const m = b.choreography!;
    m.loop = false;
    m.beats = m.keys[2].at = 8;
    m.keys[1] = { at: 1, level: .8, travel: 0, zoom: 6.5, iris: .45, frost: 1, phase: .1, spread: .9, ease: 'hold' };
    const rows = motionChanges(a, b, venue);
    expect(rows.map(r => [r.label.split(' · ').at(-1), r.before, r.after])).toEqual([
      ['Playback', 'Loop', 'Once'], ['Length', '4 beats', '8 beats'], ['Easing', 'Smooth', 'Hold'],
      ['Intensity', '65%', '80%'], ['Travel', 'Unkeyed', '0%'], ['Zoom', '8°', '6.5°'],
      ['Iris', 'Unkeyed', '45%'], ['Frost', 'Unkeyed', '100%'], ['Spread', 'Unkeyed', '90%'],
      ['Phase', 'Unkeyed', '10%'], ['Hue', '-12°', 'Unkeyed'], ['Beat', '4 beats', '8 beats'],
    ]);
  });

  it('keeps adjacent keys stable on insertion and removal and identifies removed paths', () => {
    const a = gesture(), b = structuredClone(a);
    b.focusPath!.keys.splice(1, 1);
    b.choreography!.keys.splice(1, 0, { at: .5, level: .31, zoom: 5, ease: 'hold' });
    expect(motionChanges(a, b, venue)).toEqual([
      { label: 'Focus mark 2 · 1.5 s', before: 'Across 12 m · Height 4.25 m · Upstage 14 m · Smooth' },
      { label: 'Motion key 2 · Beat 0.5', after: 'Hold · Intensity 31% · Zoom 5°' },
    ]);
    const blank = makeLayer();
    const erased = motionChanges(a, blank, venue);
    expect(erased).toHaveLength(9);
    expect(erased.every(row => row.before && !row.after)).toBe(true);
    expect(motionChanges(blank, a, venue)).toEqual(erased.map(({ label, before }) => ({ label, after: before })));
  });

  it('keeps values distinct below six decimals, including conversion roundoff', () => {
    const a = gesture(), b = structuredClone(a);
    b.focusPath!.keys[2].y = 1e-18;
    b.focusPath!.keys[1].time += 1e-8;
    b.choreography!.keys[1].level! += 1e-10;
    b.choreography!.keys[1].zoom! += 1e-8;
    const rows = motionChanges(a, b, venue);
    expect(rows).toHaveLength(4);
    for (const row of rows) expect(row.before).not.toEqual(row.after);
  });

  it('ignores object identity, property order and edits to non-motion properties', () => {
    const a = gesture(), b = structuredClone(a);
    b.level = .23;
    b.choreography!.keys[1] = { ease: 'smooth', at: 1, zoom: 8, hue: -12, level: .65, iris: undefined };
    expect(motionChanges(a, b, venue)).toEqual([]);
  });
});
