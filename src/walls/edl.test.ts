import { expect, it } from 'vitest';
import { recordingHash, recordingLength } from '../studio/nightfallRecording';
import { demoMap } from '../studio/score';
import { cmx, insert, endOf, readCmx, retime, saveList, loadList, sourceTime } from './edl';
import { draft, initialCuts, recut } from './director';
import { arrange, firstPattern, lookPresets, looks, nightMap, wallFrame, type Score } from './score';

const sample = (): Score => ({
  format: 'open-ambilight/walls-1',
  scenes: initialCuts(nightMap),
  mesh: false,
  mix: 82,
  mask: 1,
});
it('drafts to measured song sections and preserves the human decisions on another pass', () => {
  const map = demoMap(132, 120);
  const a = initialCuts(map);
  expect(a.map((c) => c.time)).toEqual(map.moments.map((m) => m.time));
  a[0].pinned = true;
  a[0].laser = 'wave';
  const b = draft(a, map, 'club', 1, [{ slot: 4, brightness: 0.5, color: 0.45, moving: true }]);
  expect(b[0]).toEqual(a[0]);
  expect(b.some((c) => c.slot === 4)).toBe(true);
  expect(b).toEqual(draft(a, map, 'club', 1, [{ slot: 4, brightness: 0.5, color: 0.45, moving: true }]));
  const retry = draft(b, map, 'cinema', 2, [], 1);
  expect(retry[1].look).not.toBe(b[1].look);
  expect(retry.slice(2)).toEqual(b.slice(2));
  expect(retry[1].flash).toBe(0);
});
it('uses a pinned palette to teach a similar passage of a different song', () => {
  const map = demoMap(120, 120);
  map.moments = [0, 30, 60, 90].map((time) => ({ ...map.moments[0], time, scene: 'groove' }));
  const a = initialCuts(map);
  Object.assign(a[1], { ink: '#fadabc', pinned: true, laser: 'liquid' });
  const b = draft(a, map, 'concert', 0);
  expect(b[2].ink).toEqual('#fadabc');
  expect(b[2].laser).toBe('liquid');
  expect(b[2].pinned).toBe(false);
});
it('splits without jumping the media or the generator and protects a pinned cue from record', () => {
  const a = sample().scenes;
  a[0].inPoint = 4;
  const b = insert(a, 5, recordingLength);
  expect(sourceTime(b[1], 6)).toBe(10);
  expect(wallFrame(b, 6).seconds).toBeCloseTo(wallFrame(a, 6).seconds);
  expect(() => insert(b, 6, recordingLength, a[3])).toThrow(/pinned/);
  expect(() => retime(b, 0, 2, recordingLength)).toThrow();
  expect(() => retime(b, 1, b[2].time, recordingLength)).toThrow();
  retime(b, 1, 4.5, recordingLength);
  expect(endOf(b, 0, recordingLength)).toBe(4.5);
  expect(a).toHaveLength(9);
  const take = insert(a, 0, recordingLength, a[4]);
  expect(take[0]).toMatchObject({ time: 0, look: a[4].look, pinned: true, transition: 'cut' });
});
it('validates native scores, retains old scores, and never loads unknown directives', () => {
  const old = { ...sample(), scenes: arrange() };
  expect(loadList(old, recordingHash, recordingLength)).toEqual(old);
  const doc = sample();
  doc.scenes = insert(doc.scenes, 8, recordingLength);
  const data = JSON.parse(saveList(doc, recordingHash));
  data.scenes[0].address = 'external';
  expect(loadList(data, recordingHash, recordingLength)).toEqual(doc);
  expect(() => loadList(data, 'other', recordingLength)).toThrow(/matching/);
  for (const prop of [
    { laser: 'unsafe' },
    { slot: 7 },
    { time: 0 },
    { inPoint: -2 },
    { transition: 'bad' },
    { pinned: 'yes' },
  ]) {
    const bad = structuredClone(data);
    Object.assign(bad.scenes[1], prop);
    expect(() => loadList(bad, recordingHash, recordingLength)).toThrow();
  }
});
it('exports one continuous 30 fps V list and rejects gaps, unexpected reels and wrong lengths', () => {
  const a = sample().scenes;
  a[2].slot = 4;
  a[2].inPoint = 9.25;
  const list = cmx(a, recordingLength);
  const b = readCmx(list, recordingLength);
  expect(b[2].slot).toBe(4);
  expect(b.every((c) => c.pinned && c.flash === 0)).toBe(true);
  expect(cmx(b, recordingLength)).toEqual(list);
  for (const bad of [
    list.replace('SLOT0004', 'NOTAREEL'),
    list.replace('NON-DROP', 'DROP'),
    list
      .split('\n')
      .filter((r) => !r.startsWith('002'))
      .join('\n'),
  ]) {
    expect(() => readCmx(bad, recordingLength)).toThrow();
  }
  expect(() => readCmx(list, 161)).toThrow();
});

it('uses phrase boundaries and measured attacks for faster edits without trimming a protected shot', () => {
  const cuts = sample().scenes;
  const fast = recut(cuts, nightMap, 'fast');
  const phrases = recut(cuts, nightMap, 'phrases');
  expect(fast.length).toBeGreaterThan(phrases.length);
  expect(phrases.length).toBeGreaterThan(cuts.length);
  const times = new Set([...nightMap.hits!, ...nightMap.moments].map((m) => m.time));
  expect(fast.filter((c) => c.generated).every((c) => times.has(c.time))).toBe(true);
  expect(recut(fast, nightMap, 'fast')).toEqual(fast);
  const idx = fast.findIndex((c, i) => c.generated && fast[i + 1]?.generated);
  expect(idx).toBeGreaterThan(0);
  fast[idx].pinned = true;
  const again = recut(fast, nightMap, 'phrases');
  expect(again[again.indexOf(fast[idx]) + 1].time).toBe(fast[idx + 1].time);
  expect(recut(fast, nightMap, 'keep')).toEqual(fast);
});
it('allows every creative direction to reopen and conform with the same number of cuts', () => {
  for (const brief of ['cinema', 'club', 'concert'] as const) {
    const score = sample();
    score.scenes = draft(recut(score.scenes, nightMap, 'fast'), nightMap, brief, 4, [
      { slot: 2, brightness: 0.55, color: 0.4, moving: true },
    ]);
    const data = JSON.parse(saveList(score, recordingHash));
    expect(loadList(data, recordingHash, recordingLength)).toEqual(score);
    expect(readCmx(cmx(score.scenes, recordingLength), recordingLength)).toHaveLength(score.scenes.length);
  }
});

it('reopens every graphic reel, preserving old IDs and rejecting nonexistent looks and decks', () => {
  const cuts = lookPresets().map((s, i) => ({ ...s, time: i * 3 }));
  expect(cuts.map(s => looks[s.look])).toEqual(looks);
  const text = cmx(cuts, recordingLength);
  expect(text).toContain('LOOK0012  V');
  expect(text).toContain('LOOK0016  V');
  expect(looks.slice(6,12)).toEqual(['Silk', 'Battens', 'Slipstream', 'Rotor', 'Blades', 'Prism']);
  expect(text).not.toContain('LOOK00012');
  const loaded = readCmx(text, recordingLength);
  expect(loaded.map(s => s.look)).toEqual(cuts.map(s => s.look));
  expect(cmx(loaded, recordingLength)).toEqual(text);
  for (const reel of ['LOOK0000', 'LOOK0017', 'SLOT0007', 'LOOK00012'])
    expect(() => readCmx(text.replace('LOOK0001', reel), recordingLength)).toThrow();
});

it('keeps the demo and editor in sync and separates pattern and scenic directions', () => {
  const cuts = initialCuts(nightMap);
  expect(cuts.map(c => c.look)).toEqual([12, 7, 13, 9, 12, 7, 10, 15, 12]);
  for (const t of [4, 30.28, 46, 102, 121, 154])
    expect(wallFrame(cuts, t)).toMatchObject(wallFrame(arrange(), t));
  expect(draft(cuts, nightMap, 'cinema', 1).every(c => c.look < firstPattern && !c.flash)).toBe(true);
  for (const brief of ['concert', 'club'] as const)
    expect(draft(cuts, nightMap, brief, 1).every(c => c.look >= firstPattern)).toBe(true);
});

it('drives patterns from local source beats through retiming, reversed motion, holds and splits', () => {
  const a = initialCuts(nightMap);
  Object.assign(a[0], { speed: 100, inPoint: 1 });
  const frame = (t: number, bpm: number, cues = a) =>
    wallFrame(cues, t, [], recordingLength, [0, 0, 0], undefined, bpm);
  expect(frame(3, 120).beats).toBe(8);
  expect(frame(3, 90).beats).toBe(6);
  const split = insert(a, 2, recordingLength);
  expect(frame(3, 90, split).beats).toBe(frame(3, 90).beats);
  a[0].reverse = true;
  expect(frame(3, 90).beats).toBe(-6);
  a[0].speed = 0;
  expect(Math.abs(frame(3, 120).beats)).toBe(0);
  const hold = { ...a[0], time: 30, speed: 50 };
  expect(wallFrame(a, 33, [], recordingLength, [0, 0, 0], hold, 90).beats).toBe(-3);
});

it('persists strobe bars and pixel bursts while honoring the cue mute and power', () => {
  const score = sample();
  const time = score.scenes[2].time;
  expect(wallFrame(score.scenes, time).photo?.kind).toBe(6);
  for (const kind of [6, 7]) {
    score.events = [{ time, kind, strength: 0.5 }];
    const restored = loadList(JSON.parse(saveList(score, recordingHash)), recordingHash, recordingLength);
    const current = () => wallFrame(restored.scenes, time + 0.07, restored.events).photo;
    expect(current()).toMatchObject({ kind, power: 0.41 });
    restored.scenes[2].power = 0;
    expect(current()).toBeUndefined();
    restored.scenes[2].power = 100;
    restored.scenes[2].flash = 0;
    expect(current()).toBeUndefined();
  }
});
