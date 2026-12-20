import { expect, it } from 'vitest';
import { projectorMounts, projectorHousingLimit, buildStaticScenery } from '../gpu/scenery';
import { FxPlan, fxStride } from '../gpu/fx';
import { nightfallShowcase } from '../nightfallShowcase';
import { createShow } from '../presets';
import { makeFx } from '../fx';

it('gives every simulated Showcase laser an installed mount and shares coincident positions', () => {
  const show = nightfallShowcase('redrocks');
  const mounts = projectorMounts(show);
  const {width,height,depth} = show.venue;
  const plan = new FxPlan();
  const used = new Set<number>();
  for (const clip of show.effects!.filter(c=>c.kind==='laser')) {
    plan.populate(show, clip.start + clip.duration/2, false);
    for (let i=0; i<plan.counts[2]; i++) {
      const j = plan.first(2) + i*fxStride;
      const mount = mounts.findIndex(p=>Math.hypot(
        p.x*width-plan.data[j], p.y*height-plan.data[j+1], p.z*depth-plan.data[j+2]) < 0.00001);
      expect(mount, clip.name).toBeGreaterThanOrEqual(0);
      used.add(mount);
    }
  }
  expect(used.size).toBeGreaterThanOrEqual(34);
  expect(mounts.length).toBeLessThan(projectorHousingLimit);
  expect(new Set(mounts.map(m=>JSON.stringify(m))).size).toBe(mounts.length);
  const duplicate = {...show, cues:[...show.cues,...show.cues]};
  expect(projectorMounts(duplicate)).toEqual(mounts);
});

it('builds static geometry for a cue-only bank without an extra pattern row', () => {
  const show = createShow();
  delete show.projection;
  show.effects = [makeFx('laser',2,12,120,4)];
  const cue = show.cues[0];
  show.cues = [{...cue, time:0, projection:{count:3,formation:'floor'}}];
  expect(projectorMounts(show)).toHaveLength(3);
  const mesh = buildStaticScenery(show,false,new Set());
  const empty = buildStaticScenery({...show,effects:[],cues:[cue]},false,new Set());
  expect(mesh.indices.length).toBeGreaterThan(empty.indices.length);
  expect(mesh.vertices.every(Number.isFinite)).toBe(true);
});

it('bounds decorative housings without modifying the score or projector demand', () => {
  const show = createShow();
  show.effects = Array.from({length:10}, (_,i)=>({
    ...makeFx('laser',1,12,120,4), count:32, x:0.5, spread:1, depth:i/10,
  }));
  const before = structuredClone(show);
  expect(projectorMounts(show)).toHaveLength(projectorHousingLimit);
  expect(show).toEqual(before);
});
