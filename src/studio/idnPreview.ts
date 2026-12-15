type Segment = [number,number,number,number,number,number,number];
export type Preview = {
  schema:string; peer:string; port:number|null; channel:number; group:number; received:number; rejected:number;
  gaps:number; discontinuities:number; ackRequests:number; state:string; ageMs:number|null;
  frame:null | {
    kind:'wave'|'frame'; samples:number; clipped:boolean; segments:Segment[]; service:number;
    durationUs:number; timestampUs:number; fragments?:number; flattened?:boolean;
  };
};

const whole=(n:unknown,max:number,min=0)=>typeof n==='number' && Number.isSafeInteger(n) && n>=min && n<=max;
export function checkedPreview(data:unknown):Preview {
  const p=data as Preview;
  if(p?.schema!=='open-ambilight/idn-preview-1'||!whole(p.channel,63)||!whole(p.group,15)||
     typeof p.state!=='string'||p.state.length>100||typeof p.peer!=='string'||p.peer.length>15||
     p.peer.split('.').length!==4||p.peer.split('.').some(x=>!whole(Number(x),255)||String(Number(x))!==x)||
     !(p.port===null||whole(p.port,65535,1))||
     ![p.received,p.rejected,p.gaps,p.discontinuities,p.ackRequests].every(n=>whole(n,Number.MAX_SAFE_INTEGER)))
    throw Error('Invalid IDN stream status.');
  const f=p.frame;
  if (f===null && p.ageMs===null) return p;
  if(!f || p.port===null || !whole(p.ageMs,500)|| !whole(f.service,255) ||
     (f.fragments!==undefined&&!whole(f.fragments,256,1))||
     (f.flattened!==undefined&&typeof f.flattened!=='boolean')||
     !whole(f.timestampUs,0xffffffff)||!whole(f.durationUs,0xffffff)||
     (f.kind!=='wave'&&f.kind!=='frame')||!whole(f.samples,8192)||typeof f.clipped!=='boolean'||
     !Array.isArray(f.segments)||f.segments.length>Math.min(f.samples,1500)||
     f.segments.some(s=>!Array.isArray(s)||s.length!==7||
       s.some((n,i)=>i<4?!whole(n,32767,-32768):!whole(n,255))))
    throw Error('Invalid or expired graphic frame.');
  return p;
}

export function sketch():Preview {
  const segments:Segment[]=[];
  // Keep zero canonical across JSON capture and reload, even at sine crossings.
  const pt=(n:number)=>[Math.round(27400*Math.sin(3*n))||0,Math.round(25800*Math.sin(4*n+.64))||0] as const;
  for(let i=0;i<360;i++){
    const a=i*Math.PI/180;
    const c=(offset:number)=>Math.round(164+90*Math.sin(a+offset));
    segments.push([...pt(a),...pt(a+Math.PI/180),c(0),c(2),c(4)]);
  }
  return {schema:'open-ambilight/idn-preview-1',peer:'127.0.0.1',port:7255,channel:3,group:0,
    received:1,rejected:0,gaps:0,discontinuities:0,ackRequests:0,state:'Illustration',ageMs:0,
    frame:{kind:'frame',samples:361,clipped:false,segments,service:7,durationUs:40000,timestampUs:0}};
}
