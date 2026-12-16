import { customChannels, wireRoles } from './controlPatch';
import { isNative } from './nativeFrame';
import { type Fixture } from './model';
import { buildPatch, type PatchRow } from './patch';
import { type Lane, lanes } from './recipeDesk';
import { attributeLabel, cellAttribute, trackingIssue, validAttribute } from './tracking';

export { lanes };
export type OutputLane = Lane;
type Mapped = ReturnType<typeof customChannels>[number];

export function laneLabel(attr:Lane) {
  return attr==='iris' ? 'Iris' : attr==='frost' ? 'Frost' : attr==='focusDistance' ? 'Focus distance' : attributeLabel(attr);
}

export function cellLane(f:Fixture,attr:Lane,cell:number) {
  if (f.ledCount>1 && (attr==='color' || attr==='level')) return cellAttribute(cell,attr);
  return attr;
}

function linkedLane(ch:Mapped,intensityOnly:boolean) {
  if (ch.state!=='mapped') return;
  const role=ch.control ?? ch.role.replace(/Fine$/,'');
  if (role==='focus') return 'focusDistance';
  if (role==='dimmer' || (intensityOnly && role==='white')) return 'level';
  if (['red','green','blue','white','cyan','magenta','yellow'].includes(role)) return 'color';
  return lanes.find(a=>a===role);
}

export function availableLanes(f:Fixture) {
  return lanes.filter(a=>a==='iris'||a==='frost'||a==='focusDistance'
    ? f.personality?.channels.some(ch=>ch.role===(a==='focusDistance'?'focus':a)||ch.role===a+'Fine')
      || f[a]!==undefined || f.kind==='moving_head'
    : !trackingIssue(f,a));
}

// A fixture-local slot is one-based here, including across universe gaps.
// Point lookups must not allocate a 750,000-entry array for a long LED run.
export function targetForSlot(f:Fixture,slot:number) {
  if (f.personality) {
    const row=buildPatch([f]).rows[0];
    const ch=row.custom && row.spans.length ? customChannels(row)[slot-1] : undefined;
    const attr=ch && linkedLane(ch,row.custom!.intensityOnly);
    return {attr:attr ?? 'level' as Lane,cell:ch?.cell || 1};
  }
  const roles=wireRoles[f.profile],role=roles[(slot-1)%roles.length]?.replace(/Fine$/,'');
  const attr:Lane=role==='pan'||role==='tilt'?role:role==='dimmer'?'level':'color';
  return {attr,cell:Math.floor((slot-1)/roles.length)+1};
}

type ByteSlot = {slot:number;universe:number;channel:number;role:string;name:string;state:string;
  value:number; related:boolean;cell?:number; fineSlot?:number;coarseSlot?:number;word?:number};

export function outputSlots(row:PatchRow,bytes:Uint8Array,attr:Lane,cell:number,slot?:number) {
  const f=row.fixture;
  if (slot!==undefined && (!Number.isInteger(slot)||slot<1||slot>row.channels)) throw Error('Choose a slot inside the fixture.');
  const channels:ByteSlot[]=[];
  if (row.custom && row.spans.length) {
    const start=row.spans[0].offset;
    const mode=customChannels(row);
    const {dimmers,intensityOnly}=row.custom;
    for (const ch of mode) {
      const lane=linkedLane(ch,intensityOnly);
      // A shared master normalizes the whole bank. Each emitter still carries
      // relative intensity in its own RGB(W) unless it has a local dimmer.
      const carriesLevel=lane==='color' && (ch.cell && f.ledCount>1 ? !dimmers[ch.cell] : !dimmers[0] && !dimmers[ch.cell??0]);
      const related=(!ch.cell||ch.cell===cell) && (lane===attr || (attr==='level'&&carriesLevel));
      if (!related && slot!==ch.slot) continue;
      const {name,role,state,channel,universe}=ch;
      // Native motors and banked wheels carry explicit byte-part metadata.
      const coarseSlot=ch.coarseSlot ?? (ch.bits===16 && ch.part==='fine' ? ch.slot-1 : undefined);
      const fineSlot=ch.fineSlot ?? (ch.bits===16 && ch.part==='coarse' ? ch.slot+1 : undefined);
      channels.push({slot:ch.slot,name,role,state,channel,universe,cell:ch.cell??undefined,
        value:bytes[start+ch.slot-1],related,coarseSlot,fineSlot});
    }
  } else if (!f.personality) {
    const roles=wireRoles[f.profile];
    const slots=new Set<number>();
    for (let k=0;k<roles.length;k++) slots.add((cell-1)*roles.length+k+1);
    if (slot!==undefined) slots.add(slot);
    for (const local of slots) {
      const lane=targetForSlot(f,local);
      const related=lane.cell===cell && (lane.attr===attr || (attr==='level' && f.profile!=='head' && lane.attr==='color'));
      if (!related && slot!==local) continue;
      let i=local-1;
      for (const span of row.spans) {
        const length=span.count*roles.length;
        if (i>=length) { i-=length; continue; }
        const role=roles[i%roles.length];
        const fine=role.endsWith('Fine');
        channels.push({slot:local,universe:span.universe,channel:span.channel+i,role,
          cell:lane.cell,name:role[0].toUpperCase()+role.slice(1).replace('Fine',' fine'),
          state:'mapped',value:bytes[span.offset+i],related,
          coarseSlot:fine?local-1:undefined, fineSlot:['pan','tilt'].includes(role)?local+1:undefined});
        break;
      }
    }
  }
  for (const c of channels) {
    const fine=c.fineSlot && channels.find(x=>x.slot===c.fineSlot);
    if (fine) c.word=c.value*256+fine.value;
  }
  return channels;
}

export function correction(showIndex:number,fixture:number,f:Fixture,cell:number,attr:Lane,value:string) {
  if (![showIndex,fixture,cell].every(n=>Number.isSafeInteger(n)&&n>=1) || cell>f.ledCount) return;
  if (attr==='iris'||attr==='frost'||attr==='focusDistance') return;
  const lane=cellLane(f,attr,cell);
  if (!validAttribute(lane)||trackingIssue(f,lane)) return;
  const target=lane!==attr?' cell '+cell:'';
  const unit=attr==='level'||isNative(attr)?'%':'';
  const v=unit?value.trim().replace(/%$/,''):value.trim();
  if (!/^[a-zA-Z0-9@#.+-]+$/.test(v)) return;
  return 'cue '+showIndex+' fixture '+fixture+target+' '+attr.toLowerCase()+' '+v+unit+' only';
}
