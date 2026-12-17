import { describe, expect, it } from 'vitest';
import { artistFile, artistFileLimit, artistFormat, artistName, checkedSample, loadArtists,
  readArtist, writeArtist, type ArtistSample } from '../artistBook';

const example:ArtistSample = {
  role:'impact', energy:74, bass:85, attacks:50, tone:37, air:70, rise:12, target:95,
  contrast:-11, live:false, edits:{palette:'jade',motion:-2},
};
const profile = {name:'Studio A',samples:[example]};
function browser() {
  const store = new Map<string,string>();
  return {
    getItem:(key:string)=>store.get(key)??null,
    setItem:(key:string,value:string)=>{store.set(key,value)},
    removeItem:(key:string)=>{store.delete(key)},
    store,
  };
}

describe('Opt-in artist library',()=>{
  it('round trips 48 distinct anonymous preferences within the portable limit',()=>{
    const samples = Array.from({length:48},(_,i)=>({...example,attacks:i,surface:'matrix' as const,
      edits:{...example.edits,level:20,width:-17,pattern:'chevrons' as const,pixelLevel:5,
        backing:'contrast' as const,shape:'breathe' as const,optic:'texture' as const}}));
    const text=artistFile(samples);
    expect(text.length).toBeLessThan(artistFileLimit);
    expect(readArtist(JSON.parse(text))).toEqual({format:artistFormat,samples});
    expect(()=>artistFile([...samples,example])).toThrow(/48/);
    expect(()=>artistFile([example,{...example,edits:{motion:-2,palette:'jade'}}])).toThrow(/duplicate/);
  });
  it('rejects hidden properties, malformed context and arbitrary commands',()=>{
    for(const bad of [{...example,artist:'private'}, {...example,energy:0}, {...example,bass:3.2},
      {...example,rise:-102}, {...example,role:'chorus'}, {...example,surface:'matrix'}, {...example,edits:{}},
      {...example,edits:{pattern:'silk'}}, {...example,edits:{level:0}}, {...example,edits:{level:21}},
      {...example,edits:{palette:'constructor'}}, {...example,edits:{optic:'move'}},
      {...example,edits:{effect:'laser'}}, {...example,edits:{[Symbol()]:true,palette:'jade'}},
      Object.create(example),Object.defineProperty({...example},'energy',{get:()=>3})])
      expect(()=>checkedSample(bad)).toThrow();
    const data={format:artistFormat,samples:[example]};
    for(const bad of [{...data,name:'private'},{...data,format:'2'},[data],{...data,samples:[]}])
      expect(()=>readArtist(bad)).toThrow();
  });
  it('separates artist names, supports rename and removes the final key',()=>{
    const local=browser();
    const first=writeArtist(local,loadArtists(local),undefined,profile);
    expect(()=>writeArtist(local,first,undefined,{...profile,name:'Ｓtudio a'})).toThrow(/in use/);
    const next=writeArtist(local,first,undefined,{...profile,name:'Studio B'});
    const saved=writeArtist(local,next,'Studio A',{...profile,name:'Evening'});
    expect(loadArtists(local).entries.map(p=>p.name)).toEqual(['Evening','Studio B']);
    expect(artistFile(saved.entries[0].samples)).not.toContain('Evening');
    const remaining=writeArtist(local,saved,'Evening');
    writeArtist(local,remaining,'Studio B');
    expect(local.store.size).toBe(0);
    expect(()=>artistName('night\u200f')).toThrow();
  });
  it('refuses stale changes, inaccessible or corrupt stores without erasing their contents',()=>{
    const local=browser(), snapshot=loadArtists(local);
    const first=writeArtist(local,snapshot,undefined,profile);
    expect(()=>writeArtist(local,snapshot,undefined,{...profile,name:'Two'})).toThrow(/changed/);
    expect(()=>writeArtist({...local,setItem(){throw Error('Quota')}},first,'Studio A',profile)).toThrow('Quota');
    expect(loadArtists(local)).toEqual(first);
    const key=[...local.store.keys()][0];
    local.setItem(key,'{bad');
    expect(()=>loadArtists(local)).toThrow(/untouched/);
    expect(local.getItem(key)).toBe('{bad');
  });
});
