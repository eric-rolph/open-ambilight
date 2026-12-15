type Responder = {
  uid: string; productCategory: number; subDevices: number;
  footprint: number; modelId?: number; softwareVersionId: number; personality: number;
  label: string; startAddress: number;
};
type Row = Responder & { ip: string; universe: number };
type Endpoint = {
  number: number; type: string; responderChange?: number; responders?: Responder[];
  endpointMode?: string; rdmEnabled?: boolean; discoveryState?: string;
  dmxUniverse?: number; deviceCount?: number | null;
};
type Client = {
  cid: string; uid: string; role: string; bindingCid: string;
  endpointChange?: number; endpoints?: Endpoint[];
};
type Broker = {
  cid: string; uid: string; port: number; scope: string; addresses?: string[]; clients?: Client[];
};
export type Discovery = { schema: string; simulated: boolean; fixtures: Row[]; brokers?: Broker[] };
export type Edit = 'label' | 'startAddress';
const valid = (x:number, low:number, high:number) => Number.isInteger(x) && x>=low && x<=high;
const labelOk = (s:string) => typeof s==='string' && /^[ -~]{0,32}$/.test(s) && s===s.trim();
const canonical = (s:string) => typeof s==='string' ? s.replace(':','').toUpperCase() : '';
const ipOk = (ip: string) => typeof ip === 'string' && ip.split('.').length === 4 &&
  ip.split('.').every(n => valid(+n,0,255) && String(+n)===n) && valid(+ip.split('.')[0],1,223);

function identity(data: Discovery, row: Responder) {
  const {uid,modelId,softwareVersionId,personality,footprint,startAddress,label} = row;
  if (data.schema!=='open-ambilight/discovery-1' || typeof data.simulated!=='boolean' ||
      typeof uid!=='string' || !/^[0-7][0-9A-F]{3}:[0-9A-F]{8}$/.test(uid) ||
      uid.startsWith('0000:') || uid.endsWith(':FFFFFFFF')) throw Error('Choose one identified static responder.');
  if (![0x100,0x101,0x102,0x103,0x1ff].includes(row.productCategory) || row.subDevices!==0)
    throw Error('Requires a conventional lighting fixture without sub-devices.');
  if (modelId==null || !valid(modelId,0,65535) || !valid(softwareVersionId,0,0xffffffff) ||
      !valid(personality,0,255) || !valid(footprint,1,512) || !valid(startAddress,1,513-footprint) || !labelOk(label))
    throw Error('Collect a fresh, complete inventory with identity, label and footprint.');
  return {simulated:data.simulated, uid, modelId, softwareVersionId, personality, footprint, startAddress, label};
}

function changedLabel(label: string,value: string) {
  if (!labelOk(value)||!value) throw Error('Use 1–32 printable ASCII characters without outer spaces.');
  if (value===label) throw Error('The current label matches.');
  return value;
}

// This is a draft only. The local commissioning tool has its own identity and live route checks.
export function makeRdmDraft(data:Discovery, uid:string, field:Edit, value:string) {
  if (!Array.isArray(data.fixtures) || data.fixtures.length>4096)
    throw Error('Choose one identified static responder.');
  const matches = data.fixtures.filter(r => canonical(r.uid)===canonical(uid));
  if (matches.length!==1 || matches[0].uid!==uid)
    throw Error('Resolve duplicate or missing fixture identities before commissioning.');
  const row = matches[0];
  const {ip,universe,footprint,label}=row;
  const current=identity(data,row);
  if (!ipOk(ip) || !valid(universe,0,32767)) throw Error('Collect the gateway address and Art-Net port.');
  if (field!=='label'&&field!=='startAddress') throw Error('Unsupported change.');
  const change: {label?:string; startAddress?:number}={};
  if (field==='label') {
    change.label=changedLabel(label,value);
  } else {
    const next=Number(value);
    if (!valid(next,1,513-footprint)||String(next)!==value) throw Error('Start must be 1–'+(513-footprint)+'.');
    if (next===row.startAddress) throw Error('The current start address matches.');
    for (const other of data.fixtures) {
      if (other===row||other.ip!==ip||other.universe!==universe) continue;
      const {footprint:w,startAddress:s}=other;
      if (other.subDevices!==0||!valid(w,0,512)||(w>0&&!valid(s,1,513-w)))
        throw Error('Incomplete responder data on this port. Inspect the full port before moving.');
      if (w>0 && next<s+w && next+footprint>s)
        throw Error('Overlap with '+other.uid+' at slot '+Math.max(s,next)+'.');
    }
    change.startAddress=next;
  }
  return {schema:'open-ambilight/rdm-change-1', ...current, ip, universe, change};
}

const cidOk = (id:string,zero=false) => typeof id==='string' && /^[0-9A-F]{32}$/.test(id) &&
  (zero || !/^0+$/.test(id));
const routeUid = (uid:string) => typeof uid==='string' && /^[0-9A-F]{4}:[0-9A-F]{8}$/.test(uid) &&
  !/^(FFFF:|FFFD:[0-9A-F]{4}FFFF$|[89A-F][0-9A-F]{3}:00000000$|0000:00000000$)/.test(uid) &&
  !uid.endsWith(':FFFFFFFF');

export function rdmnetTargets(data:Discovery) {
  if (data.brokers?.length!==1) return [];
  const broker=data.brokers[0];
  return (broker.clients ?? []).flatMap(client => client.role!=='device' ? [] :
    (client.endpoints ?? []).flatMap(port => port.type!=='physical' ? [] :
      (port.responders ?? []).map(row => ({broker,client,port,row}))));
}

export function addressReady(port: Endpoint) {
  return port.type==='physical' && port.endpointMode==='output' && port.rdmEnabled===true &&
    port.dmxUniverse===0 && port.discoveryState==='idle' && port.deviceCount!=null &&
    valid(port.deviceCount,1,32) && port.responders?.length===port.deviceCount;
}

export function makeRdmnetDraft(
  data:Discovery, deviceCid:string, endpoint:number, uid:string, value:string, field:Edit='label'
) {
  const matches=rdmnetTargets(data).filter(t => t.client.cid===deviceCid && t.port.number===endpoint &&
    canonical(t.row.uid)===canonical(uid));
  if (matches.length!==1 || matches[0].row.uid!==uid)
    throw Error('Select one unique responder on a physical RDMnet endpoint.');
  const {broker,client,port,row}=matches[0];
  const {cid:brokerCid,uid:brokerUid,scope,port:tcpPort,addresses}=broker;
  const {uid:deviceUid,bindingCid,endpointChange}=client;
  const {responderChange}=port;
  if (addresses?.length!==1 || !ipOk(addresses[0]) || !valid(tcpPort,1,65535) ||
      typeof scope!=='string' || !scope || new TextEncoder().encode(scope).length>62 ||
      /[\p{C}\p{Z}]/u.test(scope.replaceAll(' ','')) || !cidOk(brokerCid) || !routeUid(brokerUid))
    throw Error('Inspect a single direct broker with its scope, address and complete identity.');
  if (!cidOk(deviceCid) || !routeUid(deviceUid) || !cidOk(bindingCid,true) || brokerCid===deviceCid ||
      new Set([uid,deviceUid,brokerUid]).size!==3 ||
      broker.clients?.some(other => other!==client &&
        (canonical(other.uid)===canonical(deviceUid) || canonical(other.cid).replaceAll('-','')===deviceCid)))
    throw Error('Resolve ambiguous or missing RDMnet gateway identities.');
  if (!valid(endpoint,1,63999) || endpointChange==null || !valid(endpointChange,0,0xffffffff) ||
      responderChange==null || !valid(responderChange,0,0xffffffff))
    throw Error('Refresh the endpoint and responder lists with change counters.');
  const route={...identity(data,row),
    ip:addresses[0], port:tcpPort, scope, brokerCid, brokerUid, deviceCid, deviceUid, bindingCid,
    endpoint, endpointChange, responderChange};
  if (field==='label') {
    return {schema:'open-ambilight/rdmnet-label-1', ...route, change:{label:changedLabel(row.label,value)}};
  }
  if (field!=='startAddress' || !addressReady(port))
    throw Error('Read endpoint details for a complete, DMX-unpatched RDM output.');
  const next=Number(value);
  if (!valid(next,1,513-row.footprint)||String(next)!==value)
    throw Error('Start must be 1–'+(513-row.footprint)+'.');
  if (next===row.startAddress) throw Error('The current start address matches.');
  const seen=new Set([brokerUid,deviceUid]);
  const occupied=new Set<number>();
  const slots=port.responders!.map(other=>{
    const current=identity(data,other);
    if (seen.has(current.uid)) throw Error('Resolve duplicate responder identities.');
    seen.add(current.uid);
    const first=other===row?next:current.startAddress;
    for (let slot=first;slot<first+current.footprint;slot++) {
      if (occupied.has(slot)) throw Error('Overlapping endpoint ranges at slot '+slot+'.');
      occupied.add(slot);
    }
    return {uid:current.uid,startAddress:current.startAddress,footprint:current.footprint};
  }).sort((a,b)=>a.uid<b.uid?-1:a.uid>b.uid?1:0);
  return {schema:'open-ambilight/rdmnet-address-1', ...route, slots, change:{startAddress:next}};
}
