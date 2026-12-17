import { arcPalettes, arcShapes, type ArcPalette, type ArcShape } from './arcLook';
import { patterns, type PixelKind, type PixelPattern } from './pixelLook';
import type { OpticalIntent } from './productionOptics';
import type { Proposal } from './productionScore';
import type { StoryRole } from './productionStory';

type Edits = Partial<{
  level:number; motion:number; width:number; pixelLevel:number;
  palette:ArcPalette; shape:ArcShape; optic:OpticalIntent;
  pattern:PixelPattern; backing:NonNullable<Proposal['backing']>;
}>;
export type ArtistField = keyof Edits;
export type ArtistSample = {
  role:StoryRole; energy:number; bass:number; attacks:number; tone:number;
  air:number; rise:number; target:number; contrast:number; live:boolean;
  surface?:PixelKind; edits:Edits;
};
export type ArtistChange = {
  cue:number; field:ArtistField; before:string|number; after:string|number;
  examples:number[]; strength:number;
};
export const artistFormat = 'open-ambilight/artist/1';
export const artistLimit = 48;
export const artistFileLimit = 65536;
type Entry = {name:string; samples:ArtistSample[]};
type Shelf = {snapshot:string|null; entries:Entry[]};
type Local = Pick<Storage,'getItem'|'setItem'|'removeItem'>;
const storageKey='open-ambilight-artist-library-v1';
const roles=['introduce','develop','withhold','impact','return','release'];
const choices = {
  palette:Object.keys(arcPalettes), shape:Object.keys(arcShapes), pattern:Object.keys(patterns),
  optic:['inherit','texture','fan','halo','clear'], backing:['contrast','follow',...Object.keys(arcPalettes)],
};
const deltas=['level','width','motion','pixelLevel'];
const metrics=['energy','bass','attacks','tone','air','rise','target','contrast'];
function check(ok:unknown, why='Unsupported artist profile. Use an exported artist JSON file.'):asserts ok {
  if (!ok) throw Error(why);
}
function fields(raw:unknown, allowed:string[]):Record<string,unknown> {
  check(raw && typeof raw==='object' && !Array.isArray(raw) &&
    [Object.prototype,null].includes(Object.getPrototypeOf(raw)));
  for (const key of Reflect.ownKeys(raw)) {
    const p=Object.getOwnPropertyDescriptor(raw,key);
    check(typeof key==='string' && allowed.includes(key) && p?.enumerable && 'value' in p);
  }
  return raw as Record<string,unknown>;
}
export function checkedSample(raw:unknown):ArtistSample {
  const s=fields(raw,['role','edits','surface','live',...metrics]);
  check(typeof s.role==='string' && roles.includes(s.role) && typeof s.live==='boolean');
  for (const key of metrics) {
    const value=s[key];
    const lo=key==='rise'||key==='contrast'?-100:key==='energy'||key==='target'?1:0;
    check(typeof value==='number' && Number.isInteger(value) && value>=lo && value<=100);
  }
  const edits=fields(s.edits,[...deltas,...Object.keys(choices)]);
  check(Object.keys(edits).length,'Keep at least one preference or remove the example.');
  for (const [key,value] of Object.entries(edits)) {
    if (deltas.includes(key)) check(typeof value==='number' && Number.isInteger(value) &&
      value!==0 && Math.abs(value)<=20,'Choose a whole adjustment from −20 to +20. Clear the field to remove it.');
    else check(typeof value==='string' && choices[key as keyof typeof choices].includes(value));
  }
  const pixels=['pattern','pixelLevel','backing'].some(key=>Object.hasOwn(edits,key));
  check(pixels?s.surface==='strip'||s.surface==='matrix':s.surface===undefined);
  // Canonicalize source and edit order. Repeated imports cannot multiply
  // the weight of the same example just by rearranging JSON keys.
  return Object.fromEntries([...Object.keys(s).filter(k=>k!=='edits' && s[k]!==undefined).sort().map(k=>[k,s[k]]),
    ['edits',Object.fromEntries(Object.keys(edits).sort().map(k=>[k,edits[k]]))]]) as ArtistSample;
}

export function checkedSamples(raw:unknown):ArtistSample[] {
  check(Array.isArray(raw) && raw.length>0 && raw.length<=artistLimit,'Use 1–48 examples per artist.');
  const samples=Array.from(raw,checkedSample);
  check(new Set(samples.map(x=>JSON.stringify(x))).size===samples.length,'Remove the duplicate example first.');
  return samples;
}

// A portable file is always anonymous. Free text, artist names, timestamps,
// equipment identities, raw recordings and generated FX have no schema here.
export function readArtist(raw:unknown) {
  const data=fields(raw,['format','samples']);
  check(data.format===artistFormat);
  return {format:artistFormat,samples:checkedSamples(data.samples)};
}
export function artistFile(samples:readonly ArtistSample[]) {
  return JSON.stringify(readArtist({format:artistFormat,samples}),null,2)+'\n';
}

export function artistName(input:unknown) {
  check(typeof input==='string','Enter a profile name.');
  const name=input.trim().normalize('NFC');
  check(name.length>0 && name.length<=48 && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(name),'Use a name of 1–48 visible characters.');
  return name;
}
const keyOf=(name:string)=>artistName(name).normalize('NFKC').toLowerCase();
function validateLibrary(raw:unknown):Entry[] {
  check(Array.isArray(raw) && raw.length<=16,'Keep up to 16 profiles in this browser.');
  const entries=raw.map(row=>{
    const {name,samples}=fields(row,['name','samples']);
    return {name:artistName(name),samples:checkedSamples(samples)};
  });
  check(new Set(entries.map(p=>keyOf(p.name))).size===entries.length,'That name is in use. Choose another name.');
  return entries;
}
export function loadArtists(store:Local):Shelf {
  const snapshot=store.getItem(storageKey);
  if (snapshot===null) return {snapshot,entries:[]};
  try {
    check(snapshot.length<=artistFileLimit*16);
    return {snapshot,entries:validateLibrary(JSON.parse(snapshot))};
  } catch {
    throw Error('The browser library could not be read. Saved data was left untouched.');
  }
}

// A single storage operation per explicit Save or Delete. Do not merge artist
// identities implicitly by name, including when restoring portable files.
export function writeArtist(store:Local, shelf:Shelf, original:string|undefined, next?:Entry):Shelf {
  check(next||original,'Choose an artist to remove.');
  const index=shelf.entries.findIndex(x=>x.name===original);
  check(original===undefined||index!==-1,'Choose a saved artist.');
  const rows=shelf.entries.slice();
  if (!next) rows.splice(index,1);
  else if (index<0) rows.push(next);
  else rows[index]=next;
  const entries=validateLibrary(rows),snapshot=entries.length?JSON.stringify(entries):null;
  check(store.getItem(storageKey)===shelf.snapshot,'Profiles changed elsewhere. Reopen Artist profiles to review the latest version.');
  if (snapshot===null) store.removeItem(storageKey);
  else store.setItem(storageKey,snapshot);
  return {snapshot,entries};
}
