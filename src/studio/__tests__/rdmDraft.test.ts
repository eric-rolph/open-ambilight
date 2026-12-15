import {expect,it} from 'vitest';
import {makeRdmDraft,makeRdmnetDraft,rdmnetTargets,type Discovery} from '../rdmDraft';
import {inspectInventory} from '../protocolCheck';
import {createShow} from '../presets';

const fixture={uid:'7FF0:00000001',ip:'192.0.2.20',universe:0,productCategory:0x102,subDevices:0,
  modelId:100,softwareVersionId:1,personality:2,footprint:65,startAddress:1,label:'Practice 1'};
const other={...fixture,uid:'7FF0:00000002',startAddress:130};
const report={schema:'open-ambilight/discovery-1',simulated:true,fixtures:[fixture,other]};
const addr=(s:string,data:Discovery=report)=>makeRdmDraft(data,fixture.uid,'startAddress',s);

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

const deviceCid='00112233445546778899AABBCCDDEEF1';
const deviceUid='7FF0:00000004';
const child={...fixture,uid:'7FF0:00000005',label:'Practice wash',footprint:8,startAddress:20,
  modelId:102,productCategory:0x101,personality:1};
const physical={number:5,type:'physical',responderChange:2,responders:[child]};
const gateway={cid:deviceCid,uid:deviceUid,role:'device',bindingCid:'0'.repeat(32),
  endpointChange:3,endpoints:[physical]};
const network={cid:'00112233445546778899AABBCCDDEEFF',uid:'7FF0:00000003',scope:'default',
  addresses:['192.0.2.21'],port:8888,clients:[gateway]};
const inventory={...report,fixtures:[],brokers:[network]};
const edit=(data:Discovery)=>makeRdmnetDraft(data,deviceCid,5,child.uid,'Front wash');

it('preserves the scoped RPT route separately from the physical responder identity',()=>{
  expect(rdmnetTargets(inventory).map(r=>r.row.label)).toEqual(['Practice wash']);
  expect(edit(inventory)).toEqual({
    schema:'open-ambilight/rdmnet-label-1',simulated:true,ip:'192.0.2.21',scope:'default',port:8888,
    brokerCid:network.cid,brokerUid:network.uid,deviceCid,deviceUid,bindingCid:gateway.bindingCid,
    endpoint:5,endpointChange:3,responderChange:2,uid:child.uid,label:'Practice wash',
    footprint:8,personality:1,modelId:102,softwareVersionId:1,startAddress:20,change:{label:'Front wash'},
  });
  expect(child.label).toBe('Practice wash');
});

it('declines virtual, incomplete, duplicated, unsupported or ambiguous RPT identities',()=>{
  const endpoint=(changes:Partial<typeof physical>)=>({...gateway,endpoints:[{...physical,...changes}]});
  for(const clients of [
    [],[gateway,gateway],[gateway,{...gateway,cid:'A'.repeat(32)}],
    [{...gateway,role:'controller'}],[{...gateway,endpointChange:undefined}],
    [{...gateway,bindingCid:'unknown'}],[{...gateway,uid:'FFFD:ABCDFFFF'}],
    [endpoint({type:'virtual'})],[endpoint({responderChange:undefined})],
    [endpoint({responders:[child,{...child,uid:child.uid.toLowerCase()}]})],
    [endpoint({responders:[{...child,productCategory:0x0300}]})],
  ]) expect(()=>edit({...inventory,brokers:[{...network,clients}]})).toThrow();
  expect(()=>edit({...inventory,brokers:[network,network]})).toThrow();
  expect(()=>edit({...inventory,brokers:[{...network,addresses:[]}]})).toThrow();
  expect(()=>makeRdmnetDraft(inventory,deviceCid,5,child.uid,'Practice wash')).toThrow('matches');
  expect(()=>makeRdmnetDraft(inventory,deviceCid,5,child.uid,' Front ')).toThrow('printable');
});

const peer={...child,uid:'7FF0:00000006',startAddress:107};
const ready={...physical,endpointMode:'output',dmxUniverse:0,rdmEnabled:true,discoveryState:'idle',
  deviceCount:2,responders:[peer,child]};
const route=(overrides:object)=>({...inventory,brokers:[{...network,clients:[
  {...gateway,endpoints:[{...ready,...overrides}]}
]}]});
const move=(overrides:object={},start='99')=>makeRdmnetDraft(route(overrides),deviceCid,5,child.uid,start,'startAddress');

it('pins all physical RPT slots and accepts only verified, unpatched, complete output routes',()=>{
  expect(move()).toMatchObject({schema:'open-ambilight/rdmnet-address-1',change:{startAddress:99},
    slots:[{uid:child.uid,startAddress:20,footprint:8},{uid:peer.uid,startAddress:107,footprint:8}]});
  for(const fields of [
    {dmxUniverse:1},{dmxUniverse:65535},{dmxUniverse:undefined},{type:'virtual'},
    {endpointMode:'disabled'},{endpointMode:'input'},{rdmEnabled:false},
    {discoveryState:'incremental'},{discoveryState:'incomplete'},{deviceCount:1},{deviceCount:null},
    {responders:[child,{...peer,subDevices:1}]},{responders:[child,{...peer,productCategory:0x300}]},
    {responders:[child,{...peer,modelId:undefined}]},
  ]) expect(()=>move(fields)).toThrow();
  for (const bad of ['20','100','506','0','7.0']) expect(()=>move({},bad)).toThrow();
  expect(edit(route({dmxUniverse:77})).change).toEqual({label:'Front wash'});
});

it('distinguishes unpatched, standard, composite, incomplete and changing endpoint reports',()=>{
  const inspect=(fields:object)=>inspectInventory(createShow('blank'),
    JSON.stringify({...route(fields),nodes:[],warnings:[]})).lines[2];
  expect(inspect({}).detail).toContain('DMX unpatched');
  expect(inspect({dmxUniverse:111}).detail).toContain('Universe 111');
  expect(inspect({dmxUniverse:65535}).detail).toContain('Composite universe');
  expect(inspect({deviceCount:null}).detail).toContain('count unknown');
  expect(inspect({deviceCount:1}).issue).toBe(true);
  expect(inspect({discoveryState:'incomplete'}).issue).toBe(true);
  for(const fields of [{dmxUniverse:64000},{rdmEnabled:2},{endpointMode:'auto'},{discoveryState:'unknown'}])
    expect(()=>inspect(fields)).toThrow();
});
