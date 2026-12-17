import { expect, it } from 'vitest';
import { arrange, flashes, looks, levels, lookPresets, loadScore, nightMap, wallFrame, type Score } from './score';
import { flashNames, scoreFlashes, shutterSweep } from '../studio/flashScore';
import { festivalFace, festivalNightfall, raster, rehearsal, study, wall } from './rig';
import { validateSet } from '../studio/scenic';
import { fxSourceX } from '../studio/fx';
import type { Stage } from '../studio/stage';
import { whoElseShow } from '../studio/whoElse';
import { DemoWall, DemoWallSource } from './demo';
import { nightfallRecordingShow } from '../studio/nightfallRecording';

it('fits the wall and equipment to the full Nightfall stage without removing the pixel patch', () => {
  const show = festivalNightfall();
  const { width, height, depth } = show.venue;
  expect(show.fixtures.map(f => f.id)).toEqual(nightfallRecordingShow().fixtures.map(f => f.id));
  expect(show.fixtures.filter(f => f.kind === 'matrix')).toHaveLength(128);
  expect(show.cues).toHaveLength(32);
  expect(show.effects).toHaveLength(12);
  validateSet(show.set!, show.venue);
  const header = show.set!.find(p => p.name === 'Wall header')!;
  expect(header.width).toBeCloseTo(width * festivalFace.width + .4);
  expect(header.y - header.height / 2).toBeCloseTo(height * (1 - festivalFace.y));
  expect(header.z).toBeCloseTo(depth * festivalFace.depth + wall.thickness / 2);
});

it('derives a separate render-only study without changing the festival patch', () => {
  const { show, sources } = rehearsal();
  expect(study.height).toBeCloseTo(12.8524, 6);
  expect(raster).toEqual([1792, 896]);
  expect(wall.elevation + wall.cabinet * wall.rows).toBeLessThan(study.height);
  expect(show.fixtures).toHaveLength(272);
  expect(show.fixtures.some(f => f.kind === 'matrix')).toBe(false);
  expect(nightfallRecordingShow().fixtures).toHaveLength(400);
  validateSet(show.set!, show.venue);
  const bodies = show.set!.filter(p => p.name.endsWith(' body') && p.name !== 'Hoist body');
  expect(bodies).toHaveLength(sources.size);
  expect([...sources.values()].some(s => s.length > 1)).toBe(true);
  for (const clip of show.effects!) {
    for (let i = 0; i < clip.count; i++) {
      const x = fxSourceX(clip, i) * study.width;
      const outlet = show.set!.find(p => p.name === clip.kind + ' outlet' &&
        Math.abs(p.x - x) < .00001 && p.z === clip.depth * study.depth + .04);
      expect(outlet?.y).toBeCloseTo((1 - clip.y) * study.height);
    }
  }
});

it('uses the measured musical grid and deterministic, bounded instrument levels after seeks', () => {
  const scenes = arrange();
  expect(scenes).toHaveLength(9);
  const first = scenes[2].time, second = scenes[6].time;
  expect(first).toBeCloseTo(30.205, 3);
  expect(second).toBeCloseTo(120.194, 3);
  const hit = wallFrame(scenes, first);
  expect(hit.gain).toBeGreaterThan(80);
  expect(wallFrame(scenes, first - .05).gain).toBeLessThan(22);
  expect(wallFrame(scenes, first + 1).seconds).toBeGreaterThan(0);
  expect(wallFrame(scenes, second + 1).seconds).toBeLessThan(0);
  expect(wallFrame(scenes, 182.72).gain).toBe(0);
  for (let i = 0; i < 183; i++) expect(levels(i).every(x => x >= 0 && x <= 1)).toBe(true);
  expect(wallFrame(scenes, first)).toEqual(hit);
});

it('round trips a bounded wall-only document and ignores unknown directives', () => {
  const score: Score = { format: 'open-ambilight/walls-1', scenes: arrange(), mix: 35, mesh: true, mask: 1 };
  score.scenes[3].flare = '#12ab34';
  const json = JSON.stringify(score);
  expect(loadScore({ ...JSON.parse(json), route: 'external' })).toEqual(score);
  for (const patch of [{ time: 17 }, { speed: 9999 }, { ink: 'url(bad)' }, { look: looks.length }, { amount: NaN }, { flash: flashNames.length }, { power: -10 }]) {
    const modified = JSON.parse(json);
    Object.assign(modified.scenes[0], patch);
    expect(() => loadScore(modified)).toThrow();
  }
  expect(() => loadScore({ ...score, mask: -1 })).toThrow();
  expect(() => loadScore({ ...score, scenes: [] })).toThrow();
});

it('omits automatic white sweeps from the wall while preserving explicit sweeps and other attacks', () => {
  const scenes = arrange();
  const fixtureHits = scoreFlashes(nightMap);
  const sweeps = fixtureHits.filter(f => f.kind === shutterSweep);
  expect(sweeps).toHaveLength(11);
  expect(flashes.map(f => f.time)).toEqual(fixtureHits.filter(f => f.kind !== shutterSweep).map(f => f.time));
  expect(flashes.some(f => f.kind === shutterSweep)).toBe(false);
  for (const hit of sweeps) {
    const time = hit.time + .1;
    expect(wallFrame(scenes, time).photo).toBeUndefined();
    expect(wallFrame(scenes, time, [hit]).photo?.kind).toBe(shutterSweep);
  }
});

it('reserves exposure for releases and measured attacks with clean seeks and quiet breaks', () => {
  const scenes = arrange();
  for (const i of [2, 3, 6, 7]) {
    const t = scenes[i].time;
    expect(wallFrame(scenes, t).photo?.age).toBe(0);
    expect(wallFrame(scenes, t).photo?.power).toBeCloseTo(.82);
    expect(wallFrame(scenes, t).gain).toBeGreaterThan(80);
    expect(wallFrame(scenes, t + .6).photo).toBeUndefined();
    scenes[i].flash = 0;
    expect(wallFrame(scenes, t).photo).toBeUndefined();
  }
  expect(flashes.length).toBeGreaterThan(9);
  expect(flashes.every((f,i) => !i || f.time - flashes[i-1].time >= 1.29)).toBe(true);
  expect(flashes.some(f => f.time >= scenes[4].time && f.time < scenes[5].time)).toBe(false);
});

it('limits the preview surface to stock demo plots and preserves the authored question glyph', () => {
  const gpu = { layer: new EventTarget(), surface: undefined };
  const wall = new DemoWall({ gpu } as unknown as Stage);
  const tell = whoElseShow();
  wall.attach(tell, 0, true);
  expect(gpu.surface).toBeUndefined();
  wall.attach(tell, 51.5, true);
  expect(gpu.surface).toBeTypeOf('function');
  wall.detach();
  const festival = nightfallRecordingShow();
  wall.attach(festival, 32, true);
  expect(gpu.surface).toBeTypeOf('function');
  wall.detach();
  festival.fixtures.find(f => f.kind === 'matrix')!.x += .05;
  wall.attach(festival, 32, true);
  expect(gpu.surface).toBeUndefined();
  const small = nightfallRecordingShow('arena');
  wall.attach(small, 32, false);
  expect(gpu.surface).toBeTypeOf('function');
  wall.detach();
  small.master = 0;
  wall.attach(small, 32, true);
  expect(gpu.surface).toBeUndefined();
});

it('saves manual flash edits and strips extra content, rejects overlapping exposures', () => {
  const score: Score = { format: 'open-ambilight/walls-1', scenes: arrange(), mask: 0, mesh: false, mix: 0 };
  const a = {time: 2, kind: 2, strength: 1};
  const loaded = loadScore({ ...score, events: [{...a, url: 'private'}, ...flashes] });
  expect(loaded.events![0]).toEqual(a);
  expect(wallFrame(loaded.scenes, 2, loaded.events).photo?.kind).toBe(2);
  for (const change of [{time: 2.15},{time: Infinity},{time: 4,kind: 9},{time: 6,strength: -1}])
    expect(() => loadScore({...score,events:[a,{...a,...change}]})).toThrow();
});

it('previews a wall cut without altering the show or leaving an effects override attached',()=>{
  const wall=new DemoWall({gpu:{layer:new EventTarget()}} as unknown as Stage);
  const festival=nightfallRecordingShow();
  const original=structuredClone(festival.effects);
  const edit:Score={format:'open-ambilight/walls-1',scenes:arrange(),mask:0,mix:0,mesh:false};
  edit.scenes[2].laser='wave';
  wall.attach(festival,32,true,edit);
  const preview=wall.renderShow(festival);
  expect(preview.effects?.filter(c=>c.kind==='laser')).toMatchObject([{pattern:'wave'}]);
  expect(festival.effects).toEqual(original);
  wall.detach();
  expect(wall.renderShow(festival)).toBe(festival);
  const other=whoElseShow();
  wall.attach(other,51.5,true,edit);
  expect(wall.renderShow(other)).toBe(other);
});

it('preserves the first Nightfall build frame for frame and the amber diamonds while adding new reels', () => {
  const now = arrange(), prior = arrange('original');
  for (let i = 19 * 60; i <= 29 * 60; i++) expect(wallFrame(now, i / 60)).toEqual(wallFrame(prior, i / 60));
  expect(wallFrame(now, 141)).toEqual(wallFrame(prior, 141));
  expect(lookPresets().map(scene => scene.look)).toEqual(looks.map((_, i) => i));
  expect([5, 31, 95, 156, 172].map(t => looks[wallFrame(now, t).look]))
    .toEqual(['Umbra', 'Vault', 'Umbra', 'Crown', 'Umbra']);
});

it('Who Else answers the two voices in turn, leaves type alone and lands the offbeat and Us', () => {
  const source = new DemoWallSource(), show = whoElseShow();
  const sample = (t: number) => source.sample(show, t, true)?.frame;
  const beat = 60 / 134, bar = (n: number) => .09 + (1 + n * 4) * beat;
  expect(sample(4.08)!.beats).toBeCloseTo(0);
  expect(sample(7.69)!.beats).toBeCloseTo(4);
  expect(sample(4.08)!.ink).not.toEqual(sample(7.69)!.ink);
  for (const t of [0, 11.4, 30.6, 39.8, 136.8, bar(80), bar(91), bar(112)]) expect(sample(t)).toBeUndefined();
  expect(looks[sample(bar(8))!.look]).toBe('Vault');
  expect(looks[sample(bar(28))!.look]).toBe('Duplex');
  expect(sample(bar(28) + 2 * beat)!.stems[0]).toBeLessThan(.01);
  expect(sample(bar(28) + 2.5 * beat)!.stems[0]).toBeCloseTo(1);
  expect(looks[sample(bar(100))!.look]).toBe('Crown');
  expect(sample(bar(100))!.photo?.kind).toBeDefined();
  expect(source.sample(show, bar(100), false)!.frame.photo).toBeUndefined();
  for (let n = 0; n < 112; n++) expect(sample(bar(n))?.photo?.kind).not.toBe(shutterSweep);
  const screen = show.cues.find(c => c.name === 'Us')!.layers.find(l => l.name.startsWith('Screen · '))!;
  const gain = sample(bar(100))!.gain;
  screen.colors[0] = '#771acc';
  screen.level *= .5;
  expect(sample(bar(100))!.gain).toBeCloseTo(gain / 2);
  expect(sample(bar(100))!.ink).toBe('#771acc');
});
