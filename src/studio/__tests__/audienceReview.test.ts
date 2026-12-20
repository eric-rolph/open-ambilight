import { expect, it } from 'vitest';
import {
  audienceStudy,
  evidenceState,
  handoff,
  specialistBrief,
  occupiedAreas,
  summarize,
  uphillExample,
} from '../audienceReview';
import { audienceRevision, defaultRecords, protections, type OccupiedArea } from '../audienceRecords';
import { makeFx, laserPreviewLimit } from '../fx';
import { createShow } from '../presets';
import { proposeProjection } from '../projection';
import { rockRoom } from '../rockPlots';
import { productionNightfall } from '../nightfallRig';
import { nightfallShowcase } from '../nightfallShowcase';
import { FxPlan } from '../gpu/fx';
import { controlCoverage, coverageText } from '../controlCoverage';

const revision = 'c'.repeat(64);

it('divides an authored clip at actual projection changes, including an explicit dark interval', () => {
  const { show, r, effect } = setup();
  const first = show.cues[0];
  show.cues = [
    {...first,time:0},
    {...first,id:'quiet',time:4,projection:{enabled:false}},
    {...first,id:'new',time:5,projection:{formation:'towers',count:3}},
    {...first,id:'hold',time:6,projection:{count:3,formation:'towers'}},
  ];
  const run = audienceStudy(show,r);
  const cues = run.demand.rows.map(run.study);
  const data = handoff(show,r,revision,run,cues,false);
  expect(data.cues.map(c=>[c.start,c.end,c.status,c.sources.length])).toEqual([
    [3,4,'Scored',1],[4,5,'Cue off',0],[5,7,'Scored',3],
  ]);
  expect(data.cues[2].sources[0].name).toBe('TL-01');
  expect(data.cues[2].projectionOverride).toMatchObject({formation:'towers',count:3});
  expect(data.cues.every(c=>c.clip === effect)).toBe(true);
  expect(effect.duration).toBe(4);
  expect(data.summary).toContain('2 scored laser intervals');
  expect(run.demand.spans).toEqual([{from:3,to:4,requested:1},{from:5,to:7,requested:3}]);
  expect(coverageText(controlCoverage(show))).toContain('Cue off');
  expect(specialistBrief(data)).toContain('TL-01');
  expect(specialistBrief(data)).toContain('Projection held dark');
  expect(() => handoff(show,r,revision,run,[cues[0],cues[1],cues[0]],false)).toThrow();
});

it('handles a cue-only design without inventing occupied areas or reusing the previous bank', () => {
  const { show, r } = setup();
  delete show.projection;
  r.areas = [];
  show.cues = [
    {...show.cues[0],time:0,projection:{formation:'floor',count:2}},
    {...show.cues[0],time:5,id:'canopy',projection:{formation:'canopy',count:2}},
  ];
  const run = audienceStudy(show, r);
  expect(run.missing).toEqual(['audience','performer','crew']);
  const cues = run.demand.rows.map(run.study);
  expect(cues[0].sweep.sources[0].height).toBeCloseTo(0.6);
  expect(cues[1].sweep.sources[0].height).toBeCloseTo(8.8);
  expect(cues[0].sweep.unresolved).toEqual([0,1]);
  const packet = handoff(show,r,revision,run,cues,false);
  expect(packet.projectionBanks[0].path).toEqual(cues[0].design!.path);
  expect(packet.projectionBanks[0].art).toHaveLength(6);
  expect(packet.cues.map(c => c.projectionBank)).toEqual([1,2]);
});

it('matches the GPU source count at every interval of the 400-fixture Showcase', () => {
  const show = nightfallShowcase('redrocks'), r = defaultRecords();
  const run = audienceStudy(show,r), plan = new FxPlan();
  const cues = run.demand.rows.map(run.study);
  const data = handoff(show,r,revision,run,cues,false);
  const report = controlCoverage(show);
  expect(new Set(cues.map(c=>c.index)).size).toBe(8);
  const cuts = [...new Set(data.cues.flatMap(c=>[c.start,c.end]))].sort((a,b)=>a-b);
  for (let i=1; i<cuts.length; i++) {
    const t = (cuts[i-1]+cuts[i])/2;
    if (cuts[i]-cuts[i-1] < 1e-9) continue;
    plan.populate(show,t,false);
    const n = data.cues.filter(c=>c.start<=t && c.end>t && c.status==='Scored')
      .reduce((n,c)=>n+c.sources.length,0);
    expect(n).toBe(plan.counts[2]);
    expect(report.laser.spans.find(s=>s.from<=t && s.to>t)?.requested ?? 0).toBe(n);
  }
  expect(cues.filter(c=>c.status==='Scored').every(c=>c.sweep.rows.length===70)).toBe(true);
  expect(data.cues.some(c=>c.status==='Cue off' && !c.sources.length)).toBe(true);
  expect(data.cues.some(c=>c.projectionOverride?.formation==='arc' && c.sources.length===10)).toBe(true);
  expect(data.cues.some(c=>c.sources[0]?.name==='TL-01')).toBe(true);
});
function setup() {
  const show = createShow('four');
  show.venue = { width: 20, height: 10, depth: 8, backdrop: 'stage' };
  const effect = { ...makeFx('laser', 3, 24, 120, 4), id: 'vector', seed: 1 };
  show.effects = [effect];
  const design = proposeProjection(show, 'line', 'diamond', 1);
  design.projectors = [{ x: 0.5, y: 0.5, z: 0.5, name: 'Center', phase: 0 }];
  design.path = [{ x: 0.5, y: 0.5 }];
  design.art = [
    { x: 0.5, y: 0.49 },
    { x: 0.5, y: 0.51 },
  ];
  design.radius = 0.01;
  design.depth = -0.25;
  design.zones = [
    { kind: 'performer', name: 'Stage lift', x: 0.25, y: 0.4, z: 0.125, w: 0.5, h: 0.2, d: 0.25 },
  ];
  show.projection = design;
  const r = defaultRecords();
  const area: OccupiedArea = {
    kind: 'crew',
    name: 'Camera',
    x: 0,
    distance: 60,
    rise: 4,
    width: 1,
    height: 2,
    depth: 1,
  };
  r.areas = [area, { ...area, name: 'Balcony', kind: 'audience', x: 12 }];
  return { show, r, design, effect };
}

it('combines designer and custom areas in deck coordinates without assuming a drawing plane stops rays', () => {
  const { show, r } = setup();
  const areas = occupiedAreas(show, r);
  expect(areas[0]).toMatchObject({
    kind: 'performer',
    name: 'Stage lift',
    x: 0,
    distance: -2,
    width: 10,
    height: 2,
    depth: 2,
  });
  expect(areas[0].rise).toBeCloseTo(4);
  expect(areas[1]).toMatchObject(r.areas[0]);
  const run = audienceStudy(show, r);
  expect(run.rock).toBe(false);
  expect(run.missing).toEqual([]);
  const { sweep } = run.study(run.demand.rows[0]);
  expect(sweep.rows).toEqual([]);
  expect(summarize(sweep)).toEqual({ audience: [], crew: [], areas: [0, 1], unresolved: [] });
  expect(summarize(sweep, 0).areas).toEqual([0, 1]);
  expect(summarize(sweep, 1).areas).toEqual([]);
});

it('retains local laser design conflicts and reports unresolved geometry at a coplanar target', () => {
  const { show, r, design } = setup();
  design.depth = 0.5;
  design.zones[0].z = 0.4;
  const run = audienceStudy(show, r);
  const cue = run.study(run.demand.rows[0]);
  expect(summarize(cue.sweep).unresolved).toEqual([0]);
  expect(summarize(cue.sweep).areas).toContain(0);
  const data = handoff(show, r, revision, run, [cue], false);
  expect(data.cues[0].sources[0]).toMatchObject({ id: 1, unresolved: true });
});

it('flags an upstage operator area behind the projector even without an audience-facing ray', () => {
  const { show, r, design } = setup();
  design.depth = 0.9;
  design.zones = [];
  r.areas[0].distance = -6;
  const run = audienceStudy(show, r);
  const c = run.study(run.demand.rows[0]);
  expect(summarize(c.sweep)).toMatchObject({ areas: [0], unresolved: [0] });
});

it('marks every unstudied source unresolved when neither a bowl nor occupied areas are available', () => {
  const { show, r, design, effect } = setup();
  design.zones = [];
  design.clipIds = [effect.id];
  show.effects!.push({ ...effect, id: 'procedure', count: 2 });
  r.areas = [];
  const run = audienceStudy(show, r);
  const cues = run.demand.rows.map(run.study);
  expect(cues.map((c) => summarize(c.sweep).unresolved)).toEqual([[0], [0, 1]]);
  const data = handoff(show, r, revision, run, cues, false);
  expect(data.cues.flatMap((c) => c.sources).every((s) => s.unresolved)).toBe(true);
  expect(data.missingOccupancy).toEqual(['audience', 'performer', 'crew']);
});

it('distinguishes missing occupancy from a timeline with no laser clips and omits unrelated effects', () => {
  const { show } = setup();
  const r = defaultRecords();
  delete show.projection;
  show.effects = [makeFx('haze', 0, 4, 120)];
  const run = audienceStudy(show, r);
  expect(run.missing).toEqual(['audience', 'performer', 'crew']);
  expect(run.demand.rows).toEqual([]);
  expect(handoff(show, r, revision, run, [], false).cues).toEqual([]);
  show.venue = { ...rockRoom };
  expect(audienceStudy(show, r).missing).toEqual(['performer']);
  expect(() => audienceStudy(show, { ...r, height: 0 })).toThrow();
});

it('reviews muted and zero-level vectors but excludes them from procedural demand', () => {
  const { show, r, design, effect } = setup();
  design.clipIds = ['vector', 'zero'];
  const procedural = { ...effect, id: 'sweep', start: 9, count: 3, x: 0.5, y: 0.5, depth: 0.5 };
  show.effects = [
    procedural,
    makeFx('haze', 2, 6, 120),
    { ...effect, enabled: false },
    { ...effect, id: 'zero', start: 5, intensity: 0 },
  ];
  const run = audienceStudy(show, r);
  const cues = run.demand.rows.map(run.study);
  expect(cues.map((c) => [c.status, c.index, c.vector, c.sweep.sources.length])).toEqual([
    ['Muted', 2, true, 1],
    ['Zero level', 3, true, 1],
    ['Scored', 0, false, 3],
  ]);
  expect(run.demand.peak).toBe(3);
  expect(cues[0].sweep).toBe(cues[1].sweep);
  expect(cues[2].sweep).not.toBe(cues[1].sweep);
  expect(summarize(cues[2].sweep, 1).areas).toContain(0);
  const data = handoff(show, r, revision, run, cues, true);
  expect(data.cues.map((c) => c.clip.id)).toEqual(['vector', 'zero', 'sweep']);
  expect(data.cues[0].clip.count).toBe(effect.count);
  expect(data.cues[0].sources).toHaveLength(1);
  expect(data.cues[0].sources[0].possibleAreas).toEqual([
    { id: 1, name: 'Stage lift', kind: 'performer' },
    { id: 2, name: 'Camera', kind: 'crew' },
  ]);
  expect(data.cues[0].end).toBe(7);
  expect(data.draft).toBe(true);
  expect(data.bowl).toMatch(/no seating/i);
  expect(data.limits.join(' ')).toMatch(/exposure/i);
});

it('includes every authored source when the preview is overbooked and refuses incomplete checks', () => {
  const { show, r, effect } = setup();
  delete show.projection;
  show.effects = [
    { ...effect, count: 32 },
    { ...effect, id: 'duplicate timing', count: 32 },
  ];
  const run = audienceStudy(show, r);
  const cues = run.demand.rows.map(run.study);
  expect(() => handoff(show, r, '', run, cues, true)).toThrow();
  expect(() => handoff(show, r, revision, run, cues.slice(1), true)).toThrow();
  expect(() => handoff(show, r, revision, run, [cues[0], cues[0]], true)).toThrow();
  expect(() => handoff(show, r, revision, run, [...cues].reverse(), true)).toThrow();
  // A site change reuses the procedural clip objects but invalidates earlier geometry.
  const changed = { ...r, height: r.height + 1 };
  const newer = audienceStudy(show, changed);
  expect(() => handoff(show, changed, revision, newer, cues, true)).toThrow();
  const data = handoff(show, r, revision, run, cues, true);
  expect(data.preview).toEqual({
    limit: laserPreviewLimit,
    peak: 64,
    overbooked: [{ from: 3, to: 7, requested: 64 }],
  });
  expect(data.cues.map((c) => c.sources.length)).toEqual([32, 32]);
});

it('ties reported evidence to this revision without treating even a linked reference as approval', async () => {
  const { show, r } = setup();
  const digest = await audienceRevision(show, r);
  expect(evidenceState(r, 'masking', digest)).toBe('Missing reference');
  r.entries.masking = { owner: 'Lead', reference: '', revision: '' };
  expect(evidenceState(r, 'masking', digest)).toBe('Missing reference');
  r.entries.masking.reference = 'Document 12';
  expect(evidenceState(r, 'masking', digest)).toBe('Unlinked');
  r.entries.masking.revision = digest;
  expect(evidenceState(r, 'masking', '')).toBe('Revision unknown');
  const run = audienceStudy(show, r);
  const data = handoff(show, r, digest, run, run.demand.rows.map(run.study), false);
  expect(data.evidence.map((e) => e.id)).toEqual(protections.map((p) => p.id));
  expect(data.evidence.find((e) => e.id === 'masking')?.state).toBe('Linked · unverified');
  show.venue.height += 1;
  expect(evidenceState(r, 'masking', await audienceRevision(show, r))).toBe('Earlier revision');
});

it('rehearses the uphill example separately, without altering authored sources or evidence', () => {
  const { show } = setup();
  const before = structuredClone(show);
  const example = uphillExample(show);
  expect(summarize(example)).toEqual({ audience: [26, 27, 28, 29], crew: [], areas: [], unresolved: [] });
  expect(show).toEqual(before);
});

it('reviews the actual Nightfall bowl, retaining all 70 rows per authored laser clip', () => {
  const show = productionNightfall(false, 'redrocks');
  const r = defaultRecords(),
    run = audienceStudy(show, r);
  const cues = run.demand.rows.map(run.study);
  expect(cues).toHaveLength(8);
  expect(cues.every((c) => c.sweep.rows.length === 70)).toBe(true);
  const result = handoff(show, r, revision, run, cues, false);
  expect(result.bowl).toMatch(/estimated/i);
  const text = specialistBrief(result);
  expect(text).toContain('8 of 8 scored');
  expect(text).toContain('Mix rows 8–15');
  expect(text).toContain('Audience rows 1–69');
  expect(text).toContain('Missing occupied areas · performer');
  expect(text).toContain('No operational clearance');
  expect(text).toContain('Independent emergency stops');
  expect(result.cues.some((c) => c.sources.some((s) => s.possibleAudienceRows.length))).toBe(true);
  expect(result.cues.every((c) => c.sources.every((s, i) => s.id === i + 1))).toBe(true);
});
