import { describe, expect, it } from 'vitest';
import { exportVersions, importVersions, rehearsal, rehearsalBase, transferSource } from '../assistantVersions';
import { validateShow, type Show } from '../model';
import { applyPersonality } from '../personalities';
import { createShow } from '../presets';
import { serializeTourShow } from '../tourShow';

function customShow() {
  const show = createShow('strip120');
  // A live profile can have its declaration between the mode and cell count.
  // Saving pools the declaration, so reopening appends it after the channels.
  const fixture = applyPersonality(show.fixtures[0], {
    manufacturer: 'Local', name: 'Bench dimmer', mode: 'Unit',
    fidelity: {
      source: 'GDTF', root: 'body', beams: [], geometry: [], attributes: [], wheels: [],
      channels: [{ attribute: 'Zoom', geometry: 'body', instance: 'lens', offsets: [2], functions: [] }],
    },
    cells: 1, panRange: 1, tiltRange: 1,
    channels: [{ name: 'Intensity', role: 'dimmer' }, { name: 'Zoom', role: 'off' }],
  });
  show.fixtures = [fixture, { ...structuredClone(fixture), id: 'second', dmxChannel: 3 }];
  show.cues[0].layers[0].level = 0.7880900011820138;
  return validateShow(show);
}

const version = {
  project: 'local', base: 'a'.repeat(64), created: 15, name: 'One', colors: [], cue: 0, time: 0,
  draft: rehearsal('cue current layer current gold', { cue: 0, layer: 0, fixture: 1 }),
};
const reopen = (s: Show) => validateShow(JSON.parse(serializeTourShow(s)));

describe('Shared GDTF declarations in portable rehearsals', () => {
  it('exchanges a draft both ways between the editor and saved file without changing their exact IDs', async () => {
    const show = customShow();
    const original = JSON.stringify(show);
    const file = reopen(show);
    expect(file).toEqual(show);
    expect(Object.keys(file.fixtures[0].personality!).at(-1)).toBe('fidelity');
    const live = await transferSource(show);
    const reopened = await transferSource(file);
    expect(live.source).toBe(await rehearsalBase('transfer', show));
    expect(live.source).not.toBe(reopened.source);
    expect(live.portable).toBe(reopened.portable);
    for (const [from, to] of [[reopened, live], [live, reopened]]) {
      const packet = exportVersions(from, [version]);
      expect(Object.keys(JSON.parse(packet))).toEqual(['format', 'source', 'portable', 'versions']);
      expect(importVersions(packet, to)[0].draft).toEqual(version.draft);
    }
    expect(JSON.stringify(show)).toBe(original);
  });

  it('still reads exact-only packets and the previous rounded digest without weakening precision checks', async () => {
    const show = customShow();
    const oldSource = await rehearsalBase('transfer', show);
    const rounded = JSON.parse(JSON.stringify(show, (_, n) =>
      typeof n === 'number' && !Number.isInteger(n) ? Number(n.toPrecision(12)) : n));
    const previous = exportVersions({ source: oldSource, portable: await rehearsalBase('transfer', rounded) }, [version]);
    const legacy = JSON.stringify({ ...JSON.parse(previous), portable: undefined });
    expect(importVersions(legacy, await transferSource(show))).toHaveLength(1);
    show.cues[0].layers[0].level = 0.7880900011820137;
    const changed = await transferSource(show);
    expect(changed.source).not.toBe(oldSource);
    expect(importVersions(previous, changed)).toHaveLength(1);
    expect(() => importVersions(legacy, changed)).toThrow(/source show/);
    const returned = exportVersions(await transferSource(reopen(show)), [version]);
    show.cues[0].layers[0].level += 1e-8;
    const edited = await transferSource(show);
    for (const packet of [previous, returned, legacy]) {
      expect(() => importVersions(packet, edited)).toThrow(/source show/);
    }
  });

  it('rejects changes to fixture identity, patch, channel assignments, declaration contents and order', async () => {
    const show = customShow();
    const packet = exportVersions(await transferSource(reopen(show)), [version]);
    const changes: ((s: Show) => void)[] = [
      s => { s.fixtures[0].id = 'replacement'; },
      s => { s.fixtures[1].dmxChannel++; },
      s => { s.fixtures.reverse(); },
      s => { s.fixtures[0].personality!.channels.reverse(); },
      s => { s.fixtures.forEach(f => { f.personality!.fidelity!.root = 'other'; }); },
      s => { s.cues[0].layers.reverse(); },
      s => {
        const { mode, ...rest } = s.fixtures[0].personality!;
        s.fixtures[0].personality = { mode, ...rest };
      },
    ];
    for (const apply of changes) {
      const edited = structuredClone(show);
      apply(edited);
      const destination = await transferSource(validateShow(edited));
      expect(() => importVersions(packet, destination)).toThrow(/source show/);
    }
  });

  it('does not reorder a single inline declaration the native serializer leaves untouched', async () => {
    const show = customShow();
    show.fixtures.pop();
    const original = await transferSource(show);
    expect(await transferSource(reopen(show))).toEqual(original);
    const { fidelity, ...mode } = show.fixtures[0].personality!;
    show.fixtures[0].personality = { ...mode, fidelity };
    expect((await transferSource(show)).portable).not.toEqual(original.portable);
  });
});
