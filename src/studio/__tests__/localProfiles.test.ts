import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializeAutosave, serializeNative } from '../fixtureStorage';
import { History } from '../history';
import { validateShow } from '../model';
import { autoPatch, buildPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { pixelDecoder } from '../pixelDecoder';
import { createShow, fixture } from '../presets';
import { serializeTourShow } from '../tourShow';

function wall(count = 40) {
  const show = createShow('blank');
  const p = pixelDecoder(64);
  show.fixtures = autoPatch(Array.from({ length: count }, (_, i) =>
    applyPersonality(fixture('matrix', 'center', 0.5, 0.5, 0.5, { id: 'tile-' + i }), p, true)));
  return validateShow(show);
}

afterEach(() => vi.unstubAllGlobals());

describe('Local fixture profile snapshots', () => {
  it('leaves small patches, distinct modes and external files inline', () => {
    const small = wall(3);
    expect(serializeAutosave(small)).toBe(serializeNative(small));
    const large = wall();
    expect(serializeNative(large)).toBe(JSON.stringify(large));
    expect(serializeTourShow(large)).toBe(JSON.stringify(large));
    large.fixtures.forEach((f, i) => f.personality!.channels[0].name = 'Local ' + i);
    expect(serializeAutosave(large)).toBe(serializeNative(large));
  });

  it('preserves local edits, GDTF details, property order and independently writable mode copies', () => {
    const show = wall();
    for (const f of show.fixtures) {
      f.personality!.fidelity = {
        source: 'GDTF', root: 'Plate', beams: [], geometry: [], wheels: [], attributes: [],
        channels: [{ geometry: 'Plate', instance: 'Pixel', attribute: 'Red', offsets: [1], functions: [] }],
      };
    }
    const [a, b] = show.fixtures[0].personality!.channels;
    [a.role, b.role] = [b.role, a.role];
    const text = serializeAutosave(validateShow(show));
    const stored = JSON.parse(text);
    expect(stored.localProfiles).toHaveLength(1);
    expect(stored.fixtureDeclarations).toHaveLength(1);
    expect(stored.fixtures[0].personality.channels[0].role).toBe('green');
    expect(stored.fixtures[1].personality).toEqual({ localProfile: 0 });
    const loaded = validateShow(stored);
    expect(serializeAutosave(loaded)).toBe(text);
    expect(serializeTourShow(loaded)).toBe(serializeTourShow(show));
    const first = loaded.fixtures[1].personality!, second = loaded.fixtures[2].personality!;
    first.channels[0].name = 'Edited';
    first.fidelity!.channels[0].offsets[0] = 2;
    expect(second.channels[0].name).toBe('Pixel 1 red');
    expect(second.fidelity!.channels[0].offsets).toEqual([1]);
  });

  it('fits a large repeated rig under quota and retains cancellation, undo, redo and tab checks', () => {
    const show = wall(128);
    const full = serializeNative(show);
    const quota = Math.floor(full.length / 4);
    let stored: string | null = null;
    const write = vi.fn((_key: string, text: string) => {
      if (text.length > quota) throw Error('Quota exceeded');
      stored = text;
    });
    vi.stubGlobal('localStorage', { getItem: () => stored, setItem: write });
    const h = new History(show);
    h.commit();
    expect(write).not.toHaveBeenCalled();
    h.show.name = 'Tour wall';
    h.commit();
    expect(h.saved).toBe(true);
    expect(h.changedElsewhere).toBe(false);
    const loaded = validateShow(JSON.parse(stored!));
    expect(serializeNative(loaded)).toBe(serializeNative(h.show));
    expect(buildPatch(loaded.fixtures).valid).toBe(true);
    h.show.fixtures[0].personality!.channels[0].role = 'green';
    expect(() => h.commit()).toThrow(/duplicate/i);
    expect(h.show.fixtures[0].personality!.channels[0].role).toBe('red');
    h.move(false);
    expect(serializeNative(h.show)).toBe(full);
    h.move(true);
    expect(h.show.name).toBe('Tour wall');
    h.commit();
    expect(write).toHaveBeenCalledTimes(3);
    stored = 'newer save';
    expect(h.changedElsewhere).toBe(true);
  });

  it('rejects incomplete, mixed, recursive, corrupt or excessive links before replacing any fixture', () => {
    const saved = serializeAutosave(wall());
    for (const corrupt of [
      (s: any) => delete s.localProfiles,
      (s: any) => s.localProfiles.push(s.localProfiles[0]),
      (s: any) => s.fixtures[1].personality.localProfile = '0',
      (s: any) => s.fixtures[1].personality.localProfile = -1,
      (s: any) => s.fixtures[1].personality.localProfile = 1,
      (s: any) => s.fixtures[1].personality.channels = [],
      (s: any) => s.localProfiles[0].localProfile = 0,
      (s: any) => s.localProfiles[0].fidelityRef = 0,
      (s: any) => s.localProfiles[0].channels[1].role = 'red',
    ]) {
      const s = JSON.parse(saved);
      corrupt(s);
      expect(() => validateShow(s)).toThrow();
      expect(s.fixtures[0].personality).toEqual({ localProfile: 0 });
    }
    const big = JSON.parse(saved);
    big.fixtures = Array.from({ length: 4096 }, (_, i) => ({ ...big.fixtures[0], id: 'tile-' + i }));
    expect(() => validateShow(big)).toThrow(/16 MiB/);
    expect(big.fixtures[0].personality).toEqual({ localProfile: 0 });
  });
});
