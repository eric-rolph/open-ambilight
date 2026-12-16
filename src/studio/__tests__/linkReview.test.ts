import { expect, it } from 'vitest';
import { festivalNightfall } from '../../walls/rig';
import { exportVersions, rehearsal } from '../assistantVersions';
import { linkAnalysis, readLinkAnalysis } from '../linkAnalysis';
import { linkAvailable, linkCode, readOffers, replayOffer, sharedScore } from '../linkReview';
import { recordingMap } from '../nightfallRecording';
import { createShow } from '../presets';
import { envelopeMap } from '../songScan';

const pos = { cue: 0, layer: 0, fixture: -1 };
const token = 'e'.repeat(32);

it('pins the launch origins and never treats a pasted code as a host or URL', () => {
  const allowed = (url:string) => linkAvailable(new URL(url));
  expect(allowed('http://127.0.0.1:5191/')).toBe(true);
  expect(allowed('https://eric-rolph.github.io/open-ambilight/?show=nightfall')).toBe(true);
  for (const site of ['http://localhost:5191/', 'http://127.0.0.1:5264/',
    'https://eric-rolph.github.io/open-ambilight-classic/', 'https://eric-rolph.github.io/open-ambilight/../',
    'https://eric-rolph.github.io.example.org/open-ambilight/']) expect(allowed(site)).toBe(false);
  expect(linkCode(' 65535-'+token+' ')).toEqual({ base:'http://127.0.0.1:65535/studio/', token });
  for (const port of ['1023','65536','03000','127.0.0.1:5011','http://example.org/5001'])
    expect(() => linkCode(port+'-'+token)).toThrow(/one-time/);
  expect(() => linkCode('3021-'+token+'#')).toThrow();
});

it('shares Nightfall sections without exporting recording hits, stem data or unknown fields', async () => {
  const show=festivalNightfall(), map=recordingMap();
  expect(map.hits?.length).toBeGreaterThan(1);
  const {payload}=await sharedScore(show,map,{view:show,position:pos,time:31});
  expect(payload.analysis?.moments).toEqual(map.moments);
  expect(payload.analysis).not.toHaveProperty('hits');
  expect(payload.analysis).not.toHaveProperty('study');
  expect(payload.selection).toEqual({cue:7,layer:1,fixture:null,time:31});
  expect(readLinkAnalysis(payload.analysis,show)?.moments).toEqual(map.moments);
  expect(() => readLinkAnalysis({...payload.analysis,hits:[]},show)).toThrow();
  expect(() => readLinkAnalysis({moments:[{...map.moments[0],secret:5}]},show)).toThrow();
});

it('validates times, energy, profile and musical ordering on the way in and out', () => {
  const show=createShow('strip120');
  const map=envelopeMap(Float32Array.of(0.1,0.5,0.9),show.duration,show.bpm);
  const first=map.moments[0];
  expect(readLinkAnalysis(linkAnalysis(show,map),show)?.moments).toEqual(map.moments);
  for (const moment of [{...first,time:show.duration},{...first,energy:NaN},{...first,motif:-1}])
    expect(() => linkAnalysis(show,{...map,moments:[moment]})).toThrow();
  expect(() => readLinkAnalysis({moments:[first,first]},show)).toThrow();
  expect(() => readLinkAnalysis({moments:[first],profile:{low:0,air:0,tone:0,attacks:0,pitch:12}},show)).toThrow();
});

it('distinguishes alternatives from extensions and rejects stale, cancelled or partially invalid batches', async () => {
  const show=createShow('strip120'), draft=rehearsal('master 68%',pos);
  const frozen=JSON.stringify(show);
  const {source}=await sharedScore(show,undefined,{view:show,position:pos,time:0,draft});
  const packet=(...texts:string[])=>exportVersions(source,texts.map((text,i)=>({
    draft:rehearsal(text,pos),name:'Alt '+i,project:'home',base:source.source,created:0,colors:[],cue:0,time:0,
  })));
  const run=(text:string,signal=new AbortController().signal)=>readOffers(show,undefined,source,text,draft,signal);
  const batch=packet(draft.text+'\nmaster 50%', 'master 22%');
  const rows=await run(batch);
  expect(rows.map(row=>row.kind)).toEqual(['extended','alternative']);
  expect(replayOffer(show,undefined,source,rows[0].draft).show.master).toBe(.5);
  await expect(run(batch,AbortSignal.abort())).rejects.toThrow();
  await expect(run(packet(...Array(13).fill('master 30%')))).rejects.toThrow(/12/);
  await expect(run(batch.replace(source.source,token).replace(source.portable,token))).rejects.toThrow(/Different source/);
  for (const line of [' start theatre', 'cue 1 arc unlock  ', 'not a command'])
    await expect(run(packet('master 45%',line))).rejects.toThrow();
  expect(JSON.stringify(show)).toBe(frozen);
});
