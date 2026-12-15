type Row = {
  uid:string; ip:string; universe:number; productCategory:number; subDevices:number;
  footprint:number; modelId:number; softwareVersionId:number; personality:number;
  label:string; startAddress:number;
};
export type Discovery = { schema:string; simulated:boolean; fixtures:Row[] };
export type Edit = 'label' | 'startAddress';
const valid = (x:number, low:number, high:number) => Number.isInteger(x) && x>=low && x<=high;
const labelOk = (s:string) => typeof s==='string' && /^[ -~]{0,32}$/.test(s) && s===s.trim();
const canonical = (s:string) => s.replace(':','').toUpperCase();

// This is a draft only. The local commissioning tool has its own identity and live route checks.
export function makeRdmDraft(data:Discovery, uid:string, field:Edit, value:string) {
  if (data.schema!=='open-ambilight/discovery-1' || typeof data.simulated!=='boolean' ||
      !Array.isArray(data.fixtures) || data.fixtures.length>4096 || !/^[0-7][0-9A-F]{3}:[0-9A-F]{8}$/.test(uid) ||
      uid.startsWith('0000:') || uid.endsWith(':FFFFFFFF')) throw Error('Choose one identified static responder.');
  const matches = data.fixtures.filter(r=>canonical(r.uid)===canonical(uid));
  if(matches.length!==1) throw Error('Resolve duplicate or missing fixture identities before commissioning.');
  const row = matches[0];
  const {ip,universe,modelId,softwareVersionId,personality,footprint,startAddress,label}=row;
  if(![0x100,0x101,0x102,0x103,0x1ff].includes(row.productCategory) || row.subDevices!==0)
    throw Error('Requires a conventional lighting fixture without sub-devices.');
  if(!valid(modelId,0,65535)||!valid(softwareVersionId,0,0xffffffff)||!valid(personality,0,255)||
     !valid(universe,0,32767)||!valid(footprint,1,512)||!valid(startAddress,1,513-footprint)||!labelOk(label)||
     typeof ip!=='string'||ip.split('.').length!==4||ip.split('.').some(n=>!valid(+n,0,255)||String(+n)!==n)||
     !valid(+ip.split('.')[0],1,223))
    throw Error('Collect a fresh, complete inventory with identity, label and footprint.');
  if(field!=='label'&&field!=='startAddress') throw Error('Unsupported change.');
  const change: {label?:string;startAddress?:number}={};
  if(field==='label') {
    if(!labelOk(value)||!value) throw Error('Use 1–32 printable ASCII characters without outer spaces.');
    if(value===label) throw Error('The current label matches.');
    change.label=value;
  } else {
    const next=Number(value);
    if(!valid(next,1,513-footprint)||String(next)!==value) throw Error('Start must be 1–'+(513-footprint)+'.');
    if(next===startAddress) throw Error('The current start address matches.');
    for(const other of data.fixtures) {
      if(other===row||other.ip!==ip||other.universe!==universe) continue;
      const {footprint:w,startAddress:s}=other;
      if(other.subDevices!==0||!valid(w,0,512)||(w>0&&!valid(s,1,513-w)))
        throw Error('Incomplete responder data on this port. Inspect the full port before moving.');
      if(w>0 && next<s+w && next+footprint>s) throw Error('Overlap with '+other.uid+' at slot '+Math.max(s,next)+'.');
    }
    change.startAddress=next;
  }
  return {schema:'open-ambilight/rdm-change-1',simulated:data.simulated,ip,universe,uid,modelId,
    softwareVersionId,personality,footprint,startAddress,label,change};
}
