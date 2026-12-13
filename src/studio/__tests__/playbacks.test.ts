import { describe, expect, it } from 'vitest';
import { validateShow } from '../model';
import { buildPatch } from '../patch';
import { LiveLooks } from '../playbacks';
import { createShow, makeLayer, templates } from '../presets';

describe('LiveLooks', () => {
  it('keeps group looks above the full rig while recalling or fading between cues', () => {
    const [previous, current] = createShow().cues;
    const stored = structuredClone(current);
    const live = new LiveLooks();
    expect(live.overlay(current)).toBe(current);
    live.edit({ effect: 'aurora' });
    live.setTarget('truss');
    live.edit({ effect: 'fan' });
    const overlay = live.overlay(current);
    expect(live.overlay(current)).toBe(overlay);
    expect(overlay.id).toBe(current.id);
    expect(live.overlay(previous).id).toBe(previous.id);
    expect(overlay.layers.slice(0, 2).map((l) => l.target)).toEqual(['truss', 'all']);
    live.edit({ effect: 'mirror' });
    expect(live.overlay(current).layers[0].effect).toBe('mirror');
    expect(overlay.layers[0].effect).toBe('fan');
    live.release();
    expect(live.on).toBe(false);
    expect(live.count).toBe(1);
    expect(live.overlay(previous).layers[0].effect).toBe('aurora');
    live.release(true);
    expect(live.current.target).toBe('all');
    expect(live.overlay(current)).toBe(current);
    expect(current).toEqual(stored);
  });

  it('records independent copies into only the current cue and clears all overrides', () => {
    const show = createShow();
    const [previous, current] = show.cues;
    const before = structuredClone(previous);
    const id = current.id;
    const storedIds = current.layers.map((l) => l.id);
    const live = new LiveLooks();
    live.edit({ effect: 'cascade' });
    live.setTarget('floor');
    live.edit({ effect: 'pulse' });
    const overlay = live.overlay(current);
    live.record(current);
    expect(live.count).toBe(0);
    expect(live.target).toBe('all');
    expect(live.current.target).toBe('all');
    expect(previous).toEqual(before);
    expect(current.id).toBe(id);
    expect(current.layers.slice(2).map((l) => l.id)).toEqual(storedIds);
    expect(current.layers.map((l) => l.effect)).toEqual(overlay.layers.map((l) => l.effect));
    expect(current.layers[0].colors).not.toBe(overlay.layers[0].colors);
    expect(current.layers[1].colors).not.toBe(overlay.layers[1].colors);
    expect(current.layers[0].colors).not.toBe(current.layers[1].colors);
    expect(current.layers[0].id).not.toBe(overlay.layers[0].id);
    expect(validateShow(show)).toBe(show);
  });

  it('refuses empty or oversized recordings without changing the cue or releasing a live look', () => {
    const show = createShow();
    const cue = show.cues[0];
    const live = new LiveLooks();
    expect(() => live.record(cue)).toThrow();
    cue.layers = Array.from({ length: 24 }, () => makeLayer());
    const before = structuredClone(cue);
    live.edit({ effect: 'rainbow' });
    expect(() => live.record(cue)).toThrow(/24/);
    expect(cue).toEqual(before);
    expect(live.on).toBe(true);
    cue.layers.pop();
    live.record(cue);
    expect(cue.layers).toHaveLength(24);
    expect(validateShow(show)).toBe(show);
  });
});

it.each(Object.keys(templates))(
  'starter %s has a valid show, patch and reachable layer targets',
  (template) => {
    const show = validateShow(createShow(template));
    const patch = buildPatch(show.fixtures);
    if (template === 'blank') {
      expect(show.fixtures).toHaveLength(0);
      expect(patch.valid).toBe(false);
      return;
    }
    expect(patch.errors).toEqual([]);
    expect(patch.valid).toBe(true);
    const active = show.fixtures.filter((f) => f.enabled);
    for (const cue of show.cues) {
      for (const layer of cue.layers.filter((l) => l.enabled)) {
        const reached = active.some((f) =>
          layer.mask ? layer.mask.includes(f.id) : layer.target === 'all' || layer.target === f.group,
        );
        expect(reached, cue.name + ' / ' + layer.name + ' → ' + layer.target).toBe(true);
      }
    }
  },
);
