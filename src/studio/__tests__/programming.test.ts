import { it, expect } from 'vitest';
import { History } from '../history';
import { createShow, fixture } from '../presets';
import { validateShow } from '../model';
import { buildPlan } from '../showPlan';
import { Director } from '../director';
import { StudioAudio } from '../audio';
import { neutralArc } from '../arcLook';
import { setKept, fieldKept, fieldSource, templateSources, recordEdits } from '../programFields';
import { planContext } from '../showPlan';
import { compileProduction } from '../productionScore';
import { exportBundle, parseBundle } from '../bundleData';
import { assertProgramKept, rebuildProgram, layerPreserves, cuePreserves, protectedDesign, reviewProgram } from '../programming';
import { visibleColors } from '../arcColor';

it('carries uncredited stage settings through two drafts until an operator releases them', () => {
  const cue = createShow().cues[0];
  cue.layers = [cue.layers[0]];
  const layer = cue.layers[0];
  delete cue.program;
  delete layer.program;
  const draft = structuredClone(cue);
  const stage = {twilight:0, wallMix:{imag:0}, projection:{enabled:false}, kinetic:{pod:{liftY:-0.25, pitch:0, roll:0}}};
  const optics = {strobe:{mode:'open' as const,rate:0}, panSpin:0, tiltSpin:-0.25};
  Object.assign(draft, {twilight:1,wallMix:{imag:1},projection:{enabled:true}});
  Object.assign(draft.layers[0], {panSpin:0.5,tiltSpin:0.5,strobe:{mode:'pulse',rate:4}});
  Object.assign(layer, optics);
  expect(protectedDesign(cue)).toBe(true);
  Object.assign(cue, stage);
  const [once] = rebuildProgram([cue], [draft]);
  const [again] = rebuildProgram([once], [draft], 'assistant');
  expect(again).toMatchObject(stage);
  expect(again.layers[0]).toMatchObject(optics);
  expect(fieldSource(again,'projection')).toBeUndefined();
  expect(reviewProgram([cue],[again],120,120).ok).toBe(true);
  expect(reviewProgram([cue],[draft],120,120).ok).toBe(false);
  setKept(again,'projection',false);
  setKept(again.layers[0],'panSpin',false);
  const [released] = rebuildProgram([again],[draft]);
  expect(released.projection).toEqual({enabled:true});
  expect(released.layers[0]).toMatchObject({...optics,panSpin:0.5});
  expect(released.wallMix).toEqual({imag:0});
  expect(cuePreserves(released).has('projection')).toBe(false);
  expect(cue.projection).toEqual({enabled:false});
});

it('leaves generated stage controls open to change while respecting deliberate removals', () => {
  const show = createShow();
  templateSources(show);
  const cue = show.cues[0], layer = cue.layers[0];
  cue.twilight = 0;
  layer.panSpin = 0;
  expect(cuePreserves(cue).has('twilight')).toBe(false);
  expect(layerPreserves(layer).has('panSpin')).toBe(false);
  const draft = structuredClone(cue);
  draft.projection = {enabled:true};
  draft.layers[0].strobe = {mode:'pulse',rate:3};
  setKept(cue,'projection',true);
  setKept(layer,'strobe',true);
  const [next] = rebuildProgram([cue],[draft]);
  expect(next.projection).toBeUndefined();
  expect(next.layers[0].strobe).toBeUndefined();
  expect(fieldKept(next,'projection')).toBe(true);
  expect(fieldKept(next.layers[0],'strobe')).toBe(true);
});

it.each(['Lead', 'Gather'])('keeps the protected %s on a shared target when regrading the palette', role => {
  const cue = createShow().cues[0];
  const base = { ...cue.layers[0], target: 'truss' as const, mask: undefined, program: { origin: 'director' as const } };
  const name = role + ' · Twilight';
  cue.layers = [{ ...base, name, id: 'trim', level: 0.27,
    program: { origin: 'director', fields: { level: 'operator' } } }];
  const fresh = (name: string) => ({ ...cue, layers: [
    { ...base, id: 'fill', name: 'Aerial color', level: 0.65 },
    { ...base, id: 'new', name, level: 0.8 },
  ] });
  const grade = fresh(role + ' · Inversion');
  const [changed] = rebuildProgram([cue], [grade]);
  const [restored] = rebuildProgram([changed], [fresh(name)]);
  for (const next of [changed, restored]) {
    expect(next.layers.map(l => l.id)).toEqual(['fill', 'trim']);
    expect(next.layers.map(l => l.level)).toEqual([0.65, 0.27]);
    expect(fieldSource(next.layers[1], 'level')).toBe('operator');
  }
  expect(changed.layers[1].name).toBe(role + ' · Inversion');
  expect(restored.layers[1].name).toBe(name);
  // Two possible leads cannot silently claim the same operator edit.
  grade.layers.push({ ...base, id: 'other', name: role + ' · Daylight' });
  expect(rebuildProgram([cue], [grade])[0].layers).toHaveLength(4);
});

it('retains palette links without overriding the arc and lets the operator release pinned colors',()=>{
  const s = createShow();
  const c = s.cues[0], l = c.layers[0];
  c.arc = {...neutralArc(), palette:'ember'};
  l.links = {color:'ember-link'};
  const built = rebuildProgram([c],[structuredClone(c)])[0];
  expect(visibleColors(built,built.layers[0])).toEqual(visibleColors(c,l));
  delete l.links;
  l.keepColor=true;
  setKept(l,'colors',false);
  expect(layerPreserves(l).has('colors')).toBe(false);
});

it('locks only one musical dimension through production scoring and a cue package round trip',()=>{
  const h = new History(createShow());
  const s = h.show;
  s.cues[0].arc = {...neutralArc(),motion:27};
  h.commit('operator');
  const plan = s.cues.map(c=>({use:true, peak:c.time, reason:'Phrase', motif:'star' as const,
    formation:'line' as const, light:{...neutralArc(),motion:55,level:37}}));
  const score = compileProduction(s,plan,{lighting:true,pixels:false,replacePixels:false,effects:false,projection:false,match:false,optics:false}).show;
  expect(score.cues[0].arc).toMatchObject({motion:27,level:37});
  expect(score.cues[1].arc?.motion).toBe(55);
  const pkg = parseBundle(exportBundle(score,'cues'));
  if (pkg.kind!=='cues') throw Error('Missing cues');
  expect(pkg.cues[0].program?.fields?.['arc.motion']).toBe('operator');
  expect(()=>assertProgramKept(s.cues,score.cues.slice(1),120,120)).toThrow(/matching cue/i);
});

it('blocks conflicting assistant commands until a human releases the field, including batch edits',()=>{
  const h = new History(createShow());
  const l = h.show.cues[0].layers[0];
  l.speed = .07;
  h.commit('operator');
  expect(()=>buildPlan(h.show,here,'cue 1 layer 1 level 80%\ncue 1 layer 1 speed 2')).toThrow(/protected.*speed/i);
  expect(planContext(h.show,here)).toMatch(/preserve.*speed/i);
  setKept(l,'speed',false);
  const next = buildPlan(h.show,here,'cue 1 layer 1 speed 2');
  expect(next.show.cues[0].layers[0].speed).toBe(2);
  expect(l.speed).toBe(.07);
});

it('keeps manual fades, individual arc edits, focus, and locked cues through real Director previews',async()=>{
  const h = new History(createShow('four'));
  const s = h.show;
  const originalLayer = s.cues[0].layers[0];
  originalLayer.zoom = 14;
  s.cues[0].fade = 2.5;
  s.cues[0].focus[s.fixtures[0].id] = {pan:16,tilt:-12};
  s.cues[1].arc = {...neutralArc(), locked:true};
  h.commit('operator');
  const source = structuredClone(s);
  const audio = new StudioAudio();
  await audio.standby('clock', s.duration,120,0);
  const d = new Director(audio,s,()=>{});
  try {
    d.rebuild();
    const {cues}=d.snapshot;
    expect(cues[0].fade).toBe(2.5);
    expect(cues[0].focus).toEqual(s.cues[0].focus);
    expect(cues[0].layers.find(l=>l.id===originalLayer.id)?.zoom).toBe(14);
    expect(cues[1]).toEqual(s.cues[1]);
    expect(cues[2].program?.origin).toBe('director');
    expect(s).toEqual(source);
  } finally {d.dispose();audio.dispose();}
});

const here = {cue:0,layer:0,fixture:-1};
it('prevents a new carried fixture move from bypassing a later protected layer on only its selected heads',()=>{
  const s=createShow('blank');
  s.fixtures=['first','second'].map((id,i)=>fixture('moving_head','truss',.3+i*.3,.2,.4,{id,dmxChannel:1+8*i}));
  s.cues=[0,10,20].map((time,i)=>({...structuredClone(s.cues[0]),id:'cue'+i,time}));
  const l=s.cues[1].layers[0];
  l.mask=['first'];
  l.level=.45;
  setKept(l,'level',true);
  expect(()=>buildPlan(s,here,'cue 1 fixture 1 level 60% track')).toThrow(/protected.*level/i);
  expect(()=>buildPlan(s,here,'cue 1 fixture 1 level 60% only')).not.toThrow();
  expect(()=>buildPlan(s,here,'cue 1 fixture 2 level 60% track')).not.toThrow();
});
it('recognizes fresh templates, preserves explicit removals and rejects forged protection metadata',()=>{
  const s=createShow();
  const l=s.cues[0].layers[0];
  l.zoom=22;
  templateSources(s);
  expect(fieldSource(l,'level')).toBe('template');
  expect(fieldKept(l,'level')).toBe(false);
  const draft=structuredClone(s);
  const next=draft.cues[0].layers[0];
  delete next.zoom;
  recordEdits(s,draft,'operator');
  expect(fieldKept(next,'zoom')).toBe(true);
  expect(fieldSource(next,'level')).toBe('template');
  const rebuilt=rebuildProgram(draft.cues,s.cues);
  expect(rebuilt[0].layers[0].zoom).toBeUndefined();
  expect(fieldSource(rebuilt[0].layers[0],'zoom')).toBe('operator');
  const bad=structuredClone(draft);
  for (const policy of [{fields:{zoom:'pretend'}},{pinned:['zoom'],released:['zoom']},{pinned:['unknown']},{fields:[]}]) {
    Object.assign(bad.cues[0].layers[0],{program:policy});
    expect(()=>validateShow(bad)).toThrow(/programming source/);
  }
});
it('does not lock absent settings on a new manual cue or silently protect a released field again',()=>{
  const s=createShow();
  recordEdits({cues:[]},s,'operator');
  const c=s.cues[0];
  expect(fieldKept(c,'arc.motion')).toBe(false);
  expect(fieldKept(c,'layers')).toBe(false);
  setKept(c,'fade',false);
  const after=structuredClone(s);
  after.cues[0].fade=3;
  recordEdits(s,after,'assistant');
  expect(fieldKept(after.cues[0],'fade')).toBe(false);
  expect(fieldSource(after.cues[0],'fade')).toBe('assistant');
  const edit=structuredClone(after);
  edit.cues[0].fade=2;
  recordEdits(after,edit,'operator');
  expect(fieldKept(edit.cues[0],'fade')).toBe(true);
});
it('rescores around a manual trim and pinned swatches while preserving the target', () => {
  const h = new History(createShow());
  const l = h.show.cues[0].layers[0];
  l.level = .137;
  l.keepColor = true;
  h.commit('operator');
  const draft = buildPlan(h.show,here,'rescore nocturne').show;
  const kept = draft.cues[0].layers.find(x => x.id === l.id);
  expect(kept).toMatchObject({level:.137,colors:l.colors,keepColor:true,target:l.target});
  expect(draft.cues[1].layers[0].id).not.toBe(h.show.cues[1].layers[0].id);
  expect(kept?.program?.fields?.level).toBe('operator');
});
it('remembers exactly which decisions were changed by hand through undo and file reload', () => {
  const h = new History(createShow());
  const c = h.show.cues[0];
  c.layers[0].level = .137;
  c.fade = 3.2;
  h.commit('operator');
  expect(c.layers[0].program?.fields).toEqual({level:'operator'});
  expect(c.program?.fields).toEqual({fade:'operator'});
  h.move(false);
  expect(h.show.cues[0].layers[0].program).toBeUndefined();
  h.move(true);
  const copy = validateShow(JSON.parse(JSON.stringify(h.show)));
  expect(copy.cues[0].layers[0].program?.fields).toEqual({level:'operator'});
  expect(copy.cues[0].layers[1].program).toBeUndefined();
});
