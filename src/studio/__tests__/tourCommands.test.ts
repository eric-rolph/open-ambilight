import { afterEach, describe, expect, it, vi } from 'vitest';
import { createShow } from '../presets';
import { applyTourCommands, suggestTour } from '../tourCommands';
import { mapRig, type TourRules } from '../tourMap';

function rig() {
  const source = createShow('arena');
  const destination = createShow('amphitheatre');
  const rules: TourRules = { mode: 'spatial', roles: {}, pins: {} };
  const src = (n: number) => source.fixtures[n - 1].id;
  const dst = (n: number) => destination.fixtures[n - 1].id;
  return { source, destination, rules, src, dst };
}

describe('Review touring rules without touching either show', () => {
  it('maps a 400-fixture destination by role, pair or one-to-many pins and skips individual fixtures', () => {
    const { source, destination, rules, src, dst } = rig();
    const snapshot = structuredClone({ source, destination, rules });
    const result = applyTourCommands(
      source,
      destination,
      rules,
      [
        'match spread',
        'map truss to wings',
        'map floor to none',
        'clone 1 to 3-6',
        'clone 2-4 to 8-10',
        'skip 5-7',
        'clone 8,9 to 400,399',
      ].join('\r\n'),
    );
    expect(result.mode).toBe('spread');
    expect(result.roles).toEqual({ truss: 'wings', floor: null });
    expect(result.pins[src(1)]).toEqual([3, 4, 5, 6].map(dst));
    for (const i of [2, 3, 4]) expect(result.pins[src(i)]).toEqual([dst(i + 6)]);
    for (const i of [5, 6, 7]) expect(result.pins[src(i)]).toEqual([]);
    expect(result.pins[src(5)]).not.toBe(result.pins[src(6)]);
    expect(result.pins[src(8)]).toEqual([dst(400)]);
    expect(result.pins[src(9)]).toEqual([dst(399)]);
    const links = mapRig(source.fixtures, destination.fixtures, result);
    expect(links[0]).toEqual({ source: src(1), targets: [3, 4, 5, 6].map(dst), reason: 'manual' });
    expect(links[4].reason).toBe('skip');
    const ids = links.flatMap((link) => link.targets);
    expect(new Set(ids).size).toBe(ids.length);
    expect({ source, destination, rules }).toEqual(snapshot);
  });

  it('handles displayed role labels, reset, release and clearing overrides independent of match mode', () => {
    const { source, destination, rules, src, dst } = rig();
    const mapped = applyTourCommands(
      source,
      destination,
      rules,
      'Spread the rig across all matching fixtures\nMap overhead to side towers\nClone fixture 1 to fixtures 5 through 8\nskip 2-4',
    );
    expect(mapped.roles.truss).toBe('wings');
    expect(mapped.pins[src(1)]).toEqual([5, 6, 7, 8].map(dst));
    const reset = applyTourCommands(
      source,
      destination,
      mapped,
      'map truss to reset\nrelease 1-3\nclone 3 to 8',
    );
    expect(reset.roles).toEqual({});
    expect(reset.pins).toEqual({ [src(4)]: [], [src(3)]: [dst(8)] });
    expect(mapped.pins[src(3)]).toEqual([]);
    expect(applyTourCommands(source, destination, mapped, 'clear overrides')).toEqual({
      mode: 'spread',
      roles: {},
      pins: {},
    });
    expect(applyTourCommands(source, destination, mapped, 'match identity').pins).toEqual(mapped.pins);
  });

  it('fills unassigned center fixtures from backline without stealing a pending clone', () => {
    const { source, destination, rules, src } = rig();
    const original = structuredClone({ source, destination, rules });
    const center = destination.fixtures.filter((f) => f.group === 'center');
    const reserved = center[0];
    const before = 'match identity\nclone 1 to ' + (destination.fixtures.indexOf(reserved) + 1);
    const draft = before + '\nFill center stage from backline';
    const filled = applyTourCommands(source, destination, rules, draft);
    expect(filled.pins[src(1)]).toEqual([reserved.id]);
    const baseline = mapRig(
      source.fixtures,
      destination.fixtures,
      applyTourCommands(source, destination, rules, before),
    );
    const taken = new Set(baseline.flatMap((l) => l.targets));
    const free = center.filter((f) => !taken.has(f.id));
    expect(free.length).toBeGreaterThan(0);
    const links = mapRig(source.fixtures, destination.fixtures, filled);
    const extras = links.flatMap((link, i) => {
      const added = link.targets.filter((id) => !taken.has(id));
      if (added.length) expect(source.fixtures[i].group).toBe('rim');
      return added;
    });
    expect(extras.sort()).toEqual(free.map((f) => f.id).sort());
    const occupied = destination.fixtures.indexOf(free[0]) + 1;
    expect(() => applyTourCommands(source, destination, rules, draft + '\nclone 2 to ' + occupied)).toThrow(
      /Step 4.*Duplicate/,
    );
    expect({ source, destination, rules }).toEqual(original);
  });

  it('respects skipped donors and allows later clearing of all fill results', () => {
    const { source, destination, rules, src, dst } = rig();
    const draft = 'match identity\nskip 1-11\nclone 12 to 400\nfill all from truss';
    const filled = applyTourCommands(source, destination, rules, draft);
    expect(filled.pins[src(12)][0]).toBe(dst(400));
    expect(filled.pins[src(12)].length).toBeGreaterThan(1);
    for (let i = 1; i <= 11; i++) expect(filled.pins[src(i)]).toEqual([]);
    const assigned = mapRig(source.fixtures, destination.fixtures, filled).flatMap((l) => l.targets);
    expect(new Set(assigned)).toEqual(new Set(destination.fixtures.map((f) => f.id)));
    expect(assigned).toHaveLength(400);
    expect(applyTourCommands(source, destination, rules, draft + '\nclear overrides')).toEqual({
      mode: 'identity',
      roles: {},
      pins: {},
    });
  });

  it('supports an intentional reassignment together but rejects stealing a claimed destination', () => {
    const { source, destination, rules, src, dst } = rig();
    rules.pins = { [src(1)]: [dst(2)], [src(2)]: [dst(1)] };
    expect(applyTourCommands(source, destination, rules, 'clone 1-2 to 1-2').pins).toEqual({
      [src(1)]: [dst(1)],
      [src(2)]: [dst(2)],
    });
    expect(() => applyTourCommands(source, destination, rules, 'skip 2\nclone 3 to 2')).toThrow(
      /Step 2.*Duplicate/,
    );
    expect(rules.pins[src(2)]).toEqual([dst(1)]);
  });

  it('does not invent groups or accept stale identities', () => {
    const { source, destination, rules, src } = rig();
    const strip = createShow('strip120');
    expect(() => applyTourCommands(source, strip, rules, 'map truss to ambient')).toThrow(
      /destination group/,
    );
    expect(() => applyTourCommands(strip, destination, rules, 'map floor to none')).toThrow(/source group/);
    expect(() => applyTourCommands(source, createShow('blank'), rules, 'match spatial')).toThrow();
    rules.pins[src(1)] = ['stale-target'];
    expect(() => applyTourCommands(source, destination, rules, 'match spread')).toThrow();
  });

  it.each([
    '',
    'match direct',
    'match spread\nmatch identity',
    'map floor to missing',
    'map unknown to wings',
    'fill unknown from truss',
    'fill all from all',
    'fill truss to wings',
    'fill center from none',
    'map rim to none\nfill center from rim',
    'skip 1-12\nfill all from truss',
    'match identity\nfill all from rim\nfill center from truss',
    'map truss to wings\nmap truss to floor',
    'clone 0 to 1',
    'clone 49 to 2',
    'clone 4 to 401',
    'clone 1-4 to 5-7',
    'clone 3,3 to 1-2',
    'clone 1 to 3-5,5',
    'clone 4-2 to 6-8',
    'clone 1 to all',
    'clone 1 to 2\nclone 2 to 2',
    'clone 1 to 3\nskip 1',
    'release 1,',
    'skip 0',
    'skip 1; release 2',
    'clear',
    'clear overrides and go',
    'match spread\nfixture 1 patch auto',
    'clone 1 to 2\nmaster 100%',
    'clone 1 to 2\nexecutor 1 go',
    'clone 1 to 2\u2028trigger cue 1',
    'match spread\n'.repeat(25),
  ])('rejects the whole plan · %s', (text) => {
    const { source, destination, rules } = rig();
    expect(() => applyTourCommands(source, destination, rules, text)).toThrow();
    expect(rules).toEqual({ mode: 'spatial', roles: {}, pins: {} });
  });
});

afterEach(() => vi.unstubAllGlobals());
function mock(reply: unknown) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(reply));
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
  return fetch;
}

describe('Local touring drafts', () => {
  it('validates a suggested fill after applying preceding pins to an isolated draft', async () => {
    const { source, destination, rules } = rig();
    mock({ commands: ['clone 1 to 5-8', 'fill center from rim'] });
    const text = await suggestTour(
      'Clone 1 to 5-8 then fill center stage from backline',
      source,
      destination,
      rules,
      new AbortController().signal,
    );
    expect(text).toBe('clone 1 to 5-8\nfill center from rim');
    expect(rules.pins).toEqual({});
  });

  it('sends only counts, present groups, match mode and brief to the local Director', async () => {
    const { source, destination, rules, src, dst } = rig();
    rules.pins[src(3)] = [dst(1)];
    source.name = destination.fixtures[0].name = 'Private production';
    const initial = structuredClone(rules);
    const request = mock({ commands: ['clone 1 to 5-8'] });
    const controller = new AbortController();
    const brief = 'Clone fixture 1 to fixtures 5 through 8';
    const text = await suggestTour(brief, source, destination, rules, controller.signal);
    expect(text).toBe('clone 1 to 5-8');
    const [url, init] = request.mock.calls[0],
      data = JSON.parse(String(init.body));
    expect(url).toBe('http://127.0.0.1:5193/api/direct');
    expect(data).toEqual({ task: 'plan', brief, context: expect.stringMatching(/^Tour v1\n/) });
    expect(JSON.parse(data.context.split('\n')[1])).toEqual({
      source: 48,
      destination: 400,
      mode: 'spatial',
      sourceGroups: expect.arrayContaining(['truss', 'wings']),
      destinationGroups: expect.arrayContaining(['truss', 'wings']),
    });
    expect(data.context).not.toMatch(/private|address|pins|circuit/i);
    expect(data.context).not.toContain(src(3));
    expect(data.context).not.toContain(dst(1));
    expect(rules).toEqual(initial);
    controller.abort();
    await expect(suggestTour(brief, source, destination, rules, controller.signal)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('rejects a stale draft when fixture numbers change during inference', async () => {
    const { source, destination, rules } = rig();
    mock({ commands: ['clone 1 to 2'] });
    const pending = suggestTour(
      'Clone fixture 1 to 2',
      source,
      destination,
      rules,
      new AbortController().signal,
    );
    destination.fixtures.reverse();
    await expect(pending).rejects.toThrow(/changed/);
  });

  it.each([
    { commands: [] },
    { commands: ['clone 1 to 2\nskip 1'] },
    { commands: ['clone 1 to 2'], extra: true },
    { commands: ['clone 1 to 2', 'clone 3 to 2'] },
    { commands: ['clone 1 to 401'] },
    { commands: ['output on'] },
    { commands: Array(25).fill('clear overrides') },
    { commands: ['match identity', 'executor 1 go'] },
  ])('rejects an invalid AI reply %#', async (reply) => {
    const { source, destination, rules } = rig();
    mock(reply);
    await expect(
      suggestTour('Match by identity', source, destination, rules, new AbortController().signal),
    ).rejects.toThrow();
  });
});
