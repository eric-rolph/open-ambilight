import { afterEach, expect, it, vi } from 'vitest';
import {
  exportVersions, importVersions, musicBinding, readRehearsal, readVersion, rehearsal, rehearsalBase,
  rehearsalSources, transferSource, writeRehearsal,
} from '../assistantVersions';
import { recordingMap } from '../nightfallRecording';
import { createShow } from '../presets';
import { linkAnalysis, readLinkAnalysis } from '../linkAnalysis';
import { readOffers, sharedScore } from '../linkReview';
import { setKept } from '../programFields';
import { buildPlan } from '../showPlan';
import { festivalNightfall } from '../../walls/rig';

const pos = { cue: 0, layer: 0, fixture: 0 };
const manual = rehearsal('master 60%', pos);
const full = rehearsal('rescore chrome', pos);
const sections = rehearsal('master 60%\n RESCORE   SECTIONS  6 keep 7 chrome 32 keep @080', pos);
const item = { name: 'Drop', base: 'f'.repeat(64), project: 'test', created: 1, colors: [], cue: 0, time: 0, draft: sections };
afterEach(() => vi.unstubAllGlobals());

it('distinguishes musical changes across identical factory copies without orphaning manual versions', async () => {
  const a = createShow('theatre'), b = createShow('theatre');
  const song = recordingMap();
  const key = await rehearsalBase('demo', a, song, true);
  expect(await rehearsalBase('demo', b, song, true)).toBe(key);
  expect(await rehearsalBase('demo', a, song)).not.toBe(await rehearsalBase('demo', b, song));
  const { base, score } = await rehearsalSources('demo', a, song, true);
  const bound = readVersion({ ...item, base, score }, item.project);
  expect(bound.score).toBe(score);
  const edited = structuredClone(song);
  edited.hits![0].time += .01;
  const next = await rehearsalSources('demo', b, edited, true);
  expect(next.base).toBe(base);
  expect(next.score).not.toBe(score);
  expect(musicBinding([bound.draft], next)).not.toBe(bound.score);
  expect(await rehearsalBase('demo', b, edited, true)).not.toBe(key);
});

it('protects hit timing, classification, stems, recording identity and clock even via portable fallback', async () => {
  const show = createShow('strip120');
  const song = recordingMap();
  const source = await transferSource(show, song);
  const body = exportVersions(source, [item, { ...item, name: 'Full', draft: full }]);
  expect(body).not.toContain(song.study!.sha256);
  expect(body).not.toMatch(/hits|downbeats|vocals/);
  expect(importVersions(body, source)).toHaveLength(2);
  const hand = exportVersions(source, [{ ...item, draft: manual }]);
  const old = JSON.parse(hand);
  expect(old.format).toMatch(/\/1$/);
  expect(Object.keys(old)).toEqual(['format','source','portable','versions']);
  old.versions[0].draft = sections;
  expect(() => importVersions(JSON.stringify(old), source)).toThrow(/matching music/);
  for (const mutate of [
    m => m.bpm++, m => m.offset += .02, m => m.duration -= .05, m => m.hits![0].time += .01,
    m => m.hits![0].strength *= .5, m => m.hits![0].band = m.hits![0].band === 'low' ? 'high' : 'low',
    m => m.study!.sha256 = 'e'.repeat(64), m => m.study!.beats[0] += .1,
    m => m.study!.sections[0][1] = 'verse', m => m.study!.kick[2] += .1,
    m => m.study!.other[2] += .1, m => m.study!.drums[2] += .1, m => m.study!.vocals[2] += .1,
    m => m.study!.bass[2] += .1, m => delete m.study, m => delete m.hits,
  ] as ((song: ReturnType<typeof recordingMap>)=>unknown)[]) {
    const changed = structuredClone(song);
    mutate(changed);
    const other = await transferSource(show, changed);
    expect(other.portable).toBe(source.portable);
    expect(() => importVersions(body, other)).toThrow(/matching music/);
    expect(() => importVersions(body, { ...other, source: 'different' })).toThrow(/matching music/);
    expect(importVersions(hand, other)[0].draft).toEqual(manual);
  }
});

it('binds a single style to the same analysis as sections and refuses incomplete legacy replays', async () => {
  const show = festivalNightfall(), song = recordingMap();
  const source = await transferSource(show, song);
  const body = exportVersions(source, [{ ...item, draft: full }]);
  expect(importVersions(body, source)[0].draft).toEqual(full);
  const noAttacks = await transferSource(show, { ...song, hits: undefined, study: undefined });
  expect(() => importVersions(body, noAttacks)).toThrow(/matching music/);
  const noStems = await transferSource(show, { ...song, study: undefined });
  expect(() => importVersions(body, noStems)).toThrow(/matching music/);
  const edited = structuredClone(song);
  edited.hits = edited.hits!.filter(h => h.time < 25 || h.time > 45);
  const replay = (map: typeof song) => buildPlan(show, pos, full.text, map, 'test').show.cues;
  expect(replay(edited)).not.toEqual(replay(song));
  const stale = await transferSource(show, edited);
  expect(stale.portable).toBe(source.portable);
  expect(() => importVersions(body, stale)).toThrow(/matching music/);
  expect(() => exportVersions(stale, [{ ...item, draft: full, score: source.score }])).toThrow(/matching music/);
  const implicit = await transferSource(show);
  const saved = exportVersions(implicit, [{ ...item, draft: full }]);
  const packet = JSON.parse(saved);
  expect(packet.score).toBe(source.score);
  delete packet.score;
  packet.format = 'open-ambilight/rehearsal-versions/1';
  expect(() => importVersions(JSON.stringify(packet), implicit)).toThrow(/matching music/);
  const late = await transferSource(show, { ...song, duration: song.duration + .2 });
  expect(() => importVersions(body, late)).toThrow(/matching music/);
  const foreign = await transferSource(show, { ...song, study: { ...song.study!, sha256: 'a'.repeat(64) } });
  expect(() => importVersions(body, foreign)).toThrow(/matching music/);
  expect((await transferSource(show)).score).toBe(source.score);
});

it('rejects a returned single style after a later operator hold even when the music has not changed', async () => {
  const show = festivalNightfall();
  const { source } = await sharedScore(show, undefined, { view: show, position: pos, time: 0 });
  const packet = exportVersions(source, [{ ...item, draft: full }]);
  const receive = () => readOffers(show, undefined, source, packet, undefined, new AbortController().signal);
  expect(await receive()).toHaveLength(1);
  setKept(show.cues[6].layers[0], 'colors', true);
  const prior = JSON.stringify(show);
  await expect(receive()).rejects.toThrow(/show changed/i);
  expect(JSON.stringify(show)).toBe(prior);
});

it('checks undo and redo as well as the current draft, rejecting pre-binding session entries', async () => {
  const bin = new Map<string,string>();
  vi.stubGlobal('sessionStorage', { getItem: bin.get.bind(bin), setItem: bin.set.bind(bin) });
  const show = createShow(), song = recordingMap();
  const first = await rehearsalSources('demo', show, song);
  const next = await rehearsalSources('demo', show, { ...song, hits: undefined });
  for (const draft of [sections, full]) for (const index of [0,1,2]) {
    const drafts = [manual, manual, manual];
    drafts[index] = draft;
    const stack = { current: drafts[0], past: [drafts[1]], future: [drafts[2]] };
    writeRehearsal(first.base, stack, first);
    expect(readRehearsal(first.base, first)).toEqual(stack);
    expect(() => readRehearsal(next.base, next)).toThrow(/matching music/);
    expect(() => readRehearsal(next.base)).toThrow(/matching music/);
    bin.set([...bin.keys()][0], JSON.stringify(stack));
    expect(() => readRehearsal(first.base, first)).toThrow(/matching music/);
  }
});

it('keeps user studies private by default and round trips exactly with consent', async () => {
  const show = festivalNightfall(), map = structuredClone(recordingMap());
  map.hits![0].strength *= .5;
  const state = { view: show, position: pos, time: .1 };
  const { payload } = await sharedScore(show, map, state);
  expect(payload.analysis?.scoring).toBe('private');
  expect(JSON.stringify(payload.analysis)).not.toMatch(/levels|beats|sha256|hits/);
  for (const draft of [sections, full])
    await expect(sharedScore(show, map, { ...state, draft })).rejects.toThrow(/Include .*analysis/);
  const shared = await sharedScore(show, map, { ...state, draft: sections }, undefined, true);
  const wire = JSON.parse(JSON.stringify(shared.payload.analysis));
  const decoded = readLinkAnalysis(wire, show)!;
  expect((await transferSource(show, decoded)).score).toBe(shared.source.score);
  expect(decoded.hits).toEqual(map.hits);
  expect(decoded.study!.bass).toEqual(map.study!.bass);
  for (const change of [
    { study: { ...wire.scoring.study, sha256: '0'.repeat(64) } }, { hits: [[1,'bass',.4]] },
    { hits: [[2,'high',.4],[1,'high',.2]] }, { hits: [[1,'low',1.01]] }, { title:'private' },
  ]) expect(() => readLinkAnalysis({ ...wire, scoring: { ...wire.scoring, ...change } }, show)).toThrow();
  expect(() => readLinkAnalysis({ ...wire, clock:[null,0,182] }, show)).toThrow();
  map.study!.bass[0] = .123456;
  expect(() => linkAnalysis(show, map, true)).toThrow(/stem analysis/);
});
