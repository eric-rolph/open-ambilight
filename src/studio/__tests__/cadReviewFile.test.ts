import { describe, expect, it } from 'vitest';
import { reviewPairs, type PairingDecisions, type PairPick } from '../cadPairing';
import { maxCadReviewBytes, readCadReview, saveCadReview } from '../cadReviewFile';
import { serializeNative } from '../fixtureStorage';
import { type Show, validateShow } from '../model';
import { stableUuid } from '../mvr';
import { applyCadRevision, CadPatchError, defaultCad, type CadOptions } from '../mvrCad';
import { inspectMvr } from '../mvrScene';
import { productionNightfall } from '../nightfallRig';
import { exportPortablePlot } from '../portablePlot';
import { createShow, fixture } from '../presets';

const plot = (show: Show) => exportPortablePlot(show.fixtures, show.venue, show.set);
const reopen = (show: Show) => validateShow(JSON.parse(serializeNative(show)));

async function rehearsal() {
  const show = createShow('blank');
  show.fixtures = ['a', 'b', 'c', 'd', 'e'].map((id, i) =>
    fixture('moving_head', 'truss', 0.1 + 0.1 * i, 0.2, 0.3, {
      id,
      name: 'Private fixture ' + id,
      dmxChannel: 10 * i + 1,
    }),
  );
  const original = plot(show);
  const copy = structuredClone(show);
  const [a, b, c, d, e] = copy.fixtures;
  a.x = 0.35;
  b.name = 'Revised name';
  c.id = stableUuid('guest');
  d.id = stableUuid('alternate');
  e.id = stableUuid('addition');
  e.dmxChannel = 91;
  copy.fixtures = [e, d, c, b, a];
  const incoming = plot(copy);
  show.fixtures[0].x = 0.51;
  show.cues[0].notes = 'Secret operator note';
  const study = await inspectMvr(incoming, show.venue, show);
  const base = await inspectMvr(original, show.venue, show);
  const pairing: PairingDecisions = {
    picks: new Map<number, PairPick>([
      [0, 'add'],
      [1, 'skip'],
      [2, 2],
    ]),
    templates: new Map([[0, 1]]),
    retain: true,
    retire: new Set([4]),
  };
  const options: CadOptions = {
    ...defaultCad,
    base,
    pairing,
    patch: true,
    axes: false,
    plotFocus: true,
    name: true,
    reaim: true,
    decisions: new Map([
      ['0/xyz', 'returned'],
      ['1/name', 'studio'],
    ]),
    excluded: new Set([1]),
  };
  return { show, original, incoming, study, base, pairing, options };
}

describe('resume a saved CAD review', () => {
  it('round-trips picks, template, retirement, exclusions and conflicts through separate files, without approving the result', async () => {
    const { show, study, base, incoming, original, options, pairing } = await rehearsal();
    const before = structuredClone(show);
    const text = await saveCadReview(show, study, options);
    expect(text).not.toMatch(
      /Private fixture|Secret operator|Revised name|outputTarget|enabled|approved|\.gdtf/,
    );
    const local = reopen(show);
    const next = await inspectMvr(incoming, local.venue, local);
    const ancestor = await inspectMvr(original, local.venue, local);
    const result = await readCadReview(text, local, next, ancestor);
    expect(result).toEqual({ ...options, base: undefined });
    expect(result.pairing).not.toBe(pairing);
    const resumed = applyCadRevision(local, next, { ...result, base: ancestor });
    expect(resumed.show).toEqual(applyCadRevision(show, study, options).show);
    expect(resumed.unresolved).toBe(0);
    expect(resumed.show.fixtures[0].x).toBeCloseTo(0.35);
    expect(resumed.show.fixtures[1].name).toBe(show.fixtures[1].name);
    expect(resumed.show.fixtures.at(-1)).toMatchObject({ id: stableUuid('addition'), enabled: false });
    expect(resumed.removed).toEqual(new Set(['e']));
    expect(local).toEqual(before);
    expect(show).toEqual(before);
    expect(base.rig!.fixtures).toHaveLength(5);
  });

  it('allows partial pairing before choosing the original, retaining pending additions and checks', async () => {
    const { show, study, base } = await rehearsal();
    const partial: CadOptions = { ...defaultCad, pairing: { picks: new Map([[0, 'add']]), retain: false } };
    const saved = saveCadReview(show, study, partial);
    partial.pairing!.picks.clear();
    const text = await saved;
    const draft = await readCadReview(text, show, study);
    expect(reviewPairs(show, study, draft.pairing!).pending).toBe(3);
    expect(draft.pairing!.picks.get(0)).toBe('add');
    expect(() => applyCadRevision(show, study, draft)).toThrow(/original/);
    expect(() => applyCadRevision(show, study, { ...draft, base })).toThrow(/Resolve/);
    await expect(readCadReview(text, show, study, base)).rejects.toThrow(/Remove the original/);
  });

  it('detects stale show programming, profile evidence, parent paths, identity, position, deck and base', async () => {
    const { show, study, base, options } = await rehearsal();
    const file = await saveCadReview(show, study, options);
    const changed = structuredClone(show);
    changed.cues[0].layers[0].level += 1e-8;
    await expect(readCadReview(file, changed, study, base)).rejects.toThrow(/Studio show/);
    await expect(readCadReview(file, show, study)).rejects.toThrow(/original MVR/);
    const wrong = structuredClone(base);
    wrong.rig!.fixtures[1].rotation = 30;
    await expect(readCadReview(file, show, study, wrong)).rejects.toThrow(/original MVR/);
    const edits: ((copy: typeof study) => void)[] = [
      (copy) => {
        copy.rig!.cadLinks![0].compatible.pop();
      },
      (copy) => {
        copy.rig!.cadLinks![0].path.push('New parent');
      },
      (copy) => {
        copy.rig!.fixtures.reverse();
      },
      (copy) => {
        copy.rig!.fixtures[0].x += 1e-10;
      },
      (copy) => {
        copy.rig!.fixtures[0].id = stableUuid('different');
      },
      (copy) => {
        copy.floor -= 1;
      },
      (copy) => {
        copy.rig!.currentPlot = stableUuid('different revision');
      },
    ];
    for (const change of edits) {
      const copy = structuredClone(study);
      change(copy);
      await expect(readCadReview(file, show, copy, base)).rejects.toThrow(/returned MVR/);
    }
  });

  it('resumes a two-way address conflict for correction, but never repairs or energizes it', async () => {
    const { show } = await rehearsal();
    const remote = structuredClone(show);
    [remote.fixtures[0].dmxChannel, remote.fixtures[1].dmxChannel] = [11, 1];
    const data = await inspectMvr(plot(remote), show.venue, show);
    const settings = { ...defaultCad, patch: true, excluded: new Set([0]) };
    const text = await saveCadReview(show, data, settings);
    const draft = await readCadReview(text, show, data);
    expect(draft.pairing).toBeUndefined();
    expect(() => applyCadRevision(show, data, draft)).toThrow(CadPatchError);
    draft.excluded.clear();
    expect(
      applyCadRevision(show, data, draft)
        .show.fixtures.slice(0, 2)
        .every((f) => !f.enabled),
    ).toBe(true);
  });

  it('rejects foreign data, edits, duplicate entries, corrupt choices and excess bytes', async () => {
    const { show, study, base, options } = await rehearsal();
    const text = await saveCadReview(show, study, options);
    const data = JSON.parse(text);
    const settings = data.settings;
    const malformed = (overrides: object) =>
      JSON.stringify({ ...data, settings: { ...settings, ...overrides } });
    for (const bad of [
      'null',
      '{',
      JSON.stringify({ ...data, approved: true }),
      malformed({ patch: 1 }),
      malformed({ xyz: false }),
      malformed({ excluded: [0, 0] }),
      malformed({
        decisions: [
          ['0/xyz', 'studio'],
          ['0/xyz', 'returned'],
        ],
      }),
      malformed({ decisions: [['3/__proto__', 'studio']] }),
      malformed({
        pairing: {
          ...settings.pairing,
          picks: [
            [0, 0],
            [0, 0],
          ],
        },
      }),
      malformed({ pairing: { ...settings.pairing, retire: [-1] } }),
      malformed({ pairing: { ...settings.pairing, templates: [[0, 0.5]] } }),
    ])
      await expect(readCadReview(bad, show, study, base)).rejects.toThrow(/review/i);
    await expect(readCadReview(' '.repeat(maxCadReviewBytes + 1), show, study, base)).rejects.toThrow(
      /8 MiB/,
    );
  });

  it('rejects a malicious retirement and obsolete conflict even after recalculating the checksum', async () => {
    const { show, study, base, options } = await rehearsal();
    const { settings, checksum, ...packet } = JSON.parse(await saveCadReview(show, study, options));
    async function recalculate() {
      const edits = { ...packet, settings };
      const keys = new Set<string>();
      JSON.stringify(edits, (key, value) => {
        keys.add(key);
        return value;
      });
      const source = new TextEncoder().encode(JSON.stringify(edits, [...keys].sort()));
      const hash = await crypto.subtle.digest('SHA-256', source);
      const signature = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
      return { ...edits, checksum: signature };
    }
    expect((await recalculate()).checksum).toBe(checksum);
    settings.pairing.retire = [0];
    await expect(readCadReview(JSON.stringify(await recalculate()), show, study, base)).rejects.toThrow(
      /missing/,
    );
    settings.pairing.retire = [4];
    settings.decisions[0][0] = '0/axes';
    await expect(readCadReview(JSON.stringify(await recalculate()), show, study, base)).rejects.toThrow(
      /Invalid CAD/,
    );
  });

  it('checks target validity even for writable in-memory recommendations', async () => {
    const { show, study, options, pairing } = await rehearsal();
    const save = (edit: Partial<CadOptions>) => saveCadReview(show, study, { ...options, ...edit });
    await expect(save({ decisions: new Map([['1/xyz', 'studio']]) })).rejects.toThrow();
    await expect(save({ excluded: new Set([4]) })).rejects.toThrow();
    await expect(save({ pairing: { ...pairing, templates: new Map([[1, 1]]) } })).rejects.toThrow();
    await expect(save({ pairing: { ...pairing, retire: new Set([0]) } })).rejects.toThrow();
  });

  it('reopens a 400-fixture native show and keeps the CAD packet independent of geometry size', async () => {
    const show = productionNightfall(false, 'redrocks');
    const archive = plot(show);
    const study = await inspectMvr(archive, show.venue, show);
    const file = await saveCadReview(show, study, { ...defaultCad, base: study });
    expect(file.length).toBeLessThan(1024);
    const local = reopen(show);
    const restored = await inspectMvr(archive, local.venue, local);
    const draft = await readCadReview(file, local, restored, restored);
    expect(applyCadRevision(local, restored, { ...draft, base: restored }).changed).toBe(0);
    restored.items[0].source.mesh!.vertices[0] += 0.001;
    await expect(readCadReview(file, local, restored, study)).rejects.toThrow(/returned MVR/);
  }, 20_000);
});
