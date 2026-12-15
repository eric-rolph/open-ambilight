import {expect,it} from 'vitest';
import {makeRdmDraft} from '../rdmDraft';
import {inspectInventory} from '../protocolCheck';
import {createShow} from '../presets';

const fixture={uid:'7FF0:00000001',ip:'192.0.2.20',universe:0,productCategory:0x102,subDevices:0,
  modelId:100,softwareVersionId:1,personality:2,footprint:65,startAddress:1,label:'Practice 1'};
const other={...fixture,uid:'7FF0:00000002',startAddress:130};
const report={schema:'open-ambilight/discovery-1',simulated:true,fixtures:[fixture,other]};
const addr=(s:string,data=report)=>makeRdmDraft(data,fixture.uid,'startAddress',s);

it('creates only a single reviewed field, including the current identity and simulation origin',()=>{
  const draft=makeRdmDraft(report,fixture.uid,'label','Front 1');
  const {productCategory,subDevices,...wanted}=fixture;
  expect(draft).toEqual({schema:'open-ambilight/rdm-change-1',simulated:true,...wanted,change:{label:'Front 1'}});
  expect(addr('65').change).toEqual({startAddress:65});
  expect(addr('448').change).toEqual({startAddress:448});
  expect(fixture.startAddress).toBe(1);
  expect(()=>addr('66')).toThrow('Overlap');
  expect(()=>addr('449')).toThrow('Start');
  for (const s of ['','Practice 1','Long'.repeat(9),' Front','abc\n','☁']) {
    expect(()=>makeRdmDraft(report,fixture.uid,'label',s)).toThrow();
  }
});

it('does not infer safety or identity from incomplete, duplicate or specialist records',()=>{
  for (const fields of [{subDevices:1},{productCategory:0x0600},{modelId:undefined},{softwareVersionId:-1}])
    expect(()=>addr('65',{...report,fixtures:[{...fixture,...fields}]})).toThrow();
  expect(()=>addr('65',{...report,fixtures:[fixture,{...fixture,uid:fixture.uid.toLowerCase()}]})).toThrow();
  expect(()=>addr('65',{...report,fixtures:[fixture,{...other,subDevices:2}]})).toThrow();
  expect(addr('66',{...report,fixtures:[fixture,{...other,universe:1}]}).change.startAddress).toBe(66);
});

it('retains list provenance and flags scoped identity and address conflicts',()=>{
  const show=createShow('blank');
  const port={type:'physical',number:5,responderChange:11,responders:[fixture,{...fixture,startAddress:65}]};
  const client={role:'device',cid:'AABB',bindingCid:'CCDD',endpointChange:9,endpoints:[port]};
  const broker={port:8888,cid:'1234',clients:[client,{...client,cid:'aabb',endpoints:[]}]};
  const read=(second:object)=>inspectInventory(show,JSON.stringify({...report,fixtures:[],nodes:[],warnings:[],
    brokers:[broker,{port:8888,cid:'4321', ...second}]})).lines;
  const lines=read({});
  expect(lines.filter(l=>l.issue)).toHaveLength(6);
  expect(lines[1].detail).toContain('Binding CCDD');
  expect(lines[1].detail).toContain('Revision 9');
  expect(lines[2].detail).toContain('Revision 11');
  expect(lines[3].detail).toContain('Duplicate responder UID');
  expect(lines[4].detail).toContain('Address conflict');
  expect(lines.at(-1)?.detail).toContain('Client list unavailable');
  expect(read({scope:'other',clients:[]}).at(-1)).toMatchObject({issue:false,detail:expect.stringContaining('0 clients')});
});
