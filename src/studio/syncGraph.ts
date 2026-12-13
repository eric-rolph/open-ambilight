import { cueDuration } from './transition';
import {syncTakeIndices} from './syncEdit';
import {clamp,type Show} from './model';
import {fps} from './timecode';
import {atCode,getClock} from './syncClock';
import {events,type Kind,type Strip,type Edit} from './syncDesk';
import type {BeatGrid} from './songTiming';

type Area={x:number;y:number;w:number;h:number;e:Strip};
export type Zoom={left:number;size:number};
export function viewport(duration:number,seconds:number,left:number):Zoom{
 const size=clamp(seconds,Math.min(duration,.35),duration);
 return {size,left:clamp(left,0,duration-size)};
}
export function centered(duration:number,z:Zoom,anchor:number,amount:number){
 const seconds=clamp(z.size/amount,Math.min(duration,.35),duration);
 return viewport(duration,seconds,anchor-seconds*clamp((anchor-z.left)/z.size));
}
function surface(canvas:HTMLCanvasElement){
 const w=canvas.clientWidth,h=canvas.clientHeight,d=Math.min(2,window.devicePixelRatio||1);
 if(!w||!h)return;
 const ctx=canvas.getContext('2d')!;
 canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);ctx.scale(d,d);
 ctx.textBaseline='middle';ctx.font='11px Inter, sans-serif';
 return {w,h,ctx};
}
function textWithin(c:CanvasRenderingContext2D,text:string,x:number,y:number,w:number){
 if(w<14)return;
 if(c.measureText(text).width>w){
   let a=0,b=text.length;
   while(b-a>1){const i=(b+a)>>1;if(c.measureText(text.slice(0,i)+'…').width<w)a=i;else b=i;}
   text=text.slice(0,a)+'…';
 }
 c.fillText(text,x,y);
}
function markerBrightness(color: string) {
  const rgb = parseInt(color.slice(1), 16);
  return 0.299 * (rgb >> 16) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255);
}
// Share one label among nearby markers. Timestamp ticks stay at their true
// positions even when a label must shift left to fit the end of the view.
function paintMarkers(
  c: CanvasRenderingContext2D,
  marks: Strip[],
  x: (at: number) => number,
  active: (e: Strip) => boolean,
  areas: Area[],
  w: number,
  h: number,
  top: number,
  height: number,
) {
  const groups: { left: number; mark: Strip; count: number }[] = [];
  const ticks = new Map<number, Strip>();
  c.font = '600 11px Inter,sans-serif';
  const slot = Math.min(w, 112);
  for (const mark of marks) {
    const px = clamp(Math.round(x(mark.at)), 0, w - 1);
    if (!ticks.has(px) || active(mark)) ticks.set(px, mark);
    const left = Math.min(px, w - slot);
    const prev = groups.at(-1);
    // Two short labels can fit side by side. A group needs room for its
    // count and the marker name, which may change with the selection.
    const reserve =
      prev?.count === 1 ? Math.min(slot, Math.ceil(c.measureText(prev.mark.label).width) + 20) : slot;
    if (!prev || left - prev.left >= reserve) groups.push({ left, mark, count: 1 });
    else {
      prev.count++;
      if (active(mark)) prev.mark = mark;
    }
  }

  const points = [...ticks.entries()];
  const tickHeight = Math.min(5, height * 0.23);
  // Don't paint a dense curtain of guides over the music and event lanes.
  // Duplicate positions share a tick, with the current selection on top.
  for (let i = 0; i < points.length; i++) {
    const [px, e] = points[i];
    const near = Math.min(px - (points[i - 1]?.[0] ?? -Infinity), (points[i + 1]?.[0] ?? Infinity) - px);
    const ink = markerBrightness(e.color) < 60 ? '#aeb5d8' : e.color;
    if (near < 9 && !active(e)) {
      c.fillStyle = ink + '99';
      c.fillRect(px, top + height - tickHeight, 1, tickHeight);
    } else {
      c.fillStyle = ink;
      c.fillRect(px, top + 1, 1, height - 1);
      c.fillStyle = ink + (active(e) ? 'a8' : '6c');
      c.fillRect(px, top + height, 1, h - top - height);
    }
  }

  const labelHeight = Math.max(1, height - tickHeight - 1);
  for (let i = 0; i < groups.length; i++) {
    const { left, mark: e, count } = groups[i];
    const selected = active(e);
    const badge = count > 1 ? '+' + (count - 1) : '';
    const extra = badge ? Math.ceil(c.measureText(badge).width) + 8 : 0;
    const limit = (groups[i + 1]?.left ?? w) - left - 2;
    const width = Math.min(limit, 148 + extra, Math.ceil(c.measureText(e.label).width) + 16 + extra);
    if (width < 12) continue;
    const start = clamp(Math.round(x(e.at)), left, left + limit - width);
    const center = top + 1 + labelHeight / 2;
    // Marker colors are user-editable. Keep black and dark markers legible.
    const light = markerBrightness(e.color) > 132;
    c.fillStyle = selected ? e.color : '#272634';
    c.fillRect(start + 1, top + 1, width - 1, labelHeight);
    c.fillStyle = selected ? (light ? '#11131b' : '#fff') : light ? e.color : '#e7e8fa';
    textWithin(c, e.label, start + 7, center, width - 12 - extra);
    if (badge) c.fillText(badge, start + width - extra + 2, center);
    const hit = badge ? { ...e, hint: e.hint + ' · ' + badge + ' nearby, zoom or choose from Markers' } : e;
    areas.push({ x: start, w: width, y: top, h: height, e: hit });
  }

  // Keep merged labels draggable and give each visible tick a separate
  // target on the lower edge, bounded by the adjacent ticks' midpoints.
  for (let i = 0; i < points.length; i++) {
    const [px, e] = points[i];
    const left = Math.max(px - 5, ((points[i - 1]?.[0] ?? -Infinity) + px) / 2);
    const right = Math.min(px + 5, ((points[i + 1]?.[0] ?? Infinity) + px) / 2);
    areas.push({ x: left, w: right - left, y: top + height - tickHeight, h: tickHeight, e });
  }
}
function paintWave(c:CanvasRenderingContext2D,peaks:Float32Array,w:number,y:number,h:number,offset:number,portion:number){
 c.fillStyle='#263f49';c.fillRect(0,y+h*.5,w,1);
 if(!peaks.length)return;
 const step=portion*peaks.length/w;
 for(let x=0;x<w;x++){
  const a=offset*peaks.length+x*step;
  let power=0;
  for(let i=Math.floor(a);i<Math.ceil(a+step);i++)power=Math.max(power,peaks[i]||0);
  const extent=Math.max(1,Math.min(1,power**.72)*h*.91);
  c.fillStyle=power>.73?'#86e1d4':'#55a8b5';
  c.fillRect(x,y+(h-extent)/2,1,extent);
 }
}
export class SyncGraph{
 areas:Area[]=[];
 constructor(readonly canvas:HTMLCanvasElement,readonly mini:HTMLCanvasElement,readonly peaks:Float32Array,readonly grid:BeatGrid,readonly buffer?:AudioBuffer){}
 private cachedWave?:{key:string;peaks:Float32Array};
 private samples(w:number,z:Zoom,duration:number){
 const b=this.buffer;
 if(!b||this.peaks.length*z.size/duration>=w||z.size*b.length/duration>3e6)return;
 const key=w+'-'+z.left+'-'+z.size;
 if(this.cachedWave?.key===key)return this.cachedWave.peaks;
 const peaks=new Float32Array(w);
 const a=z.left*b.length/duration,step=z.size*b.length/duration/w;
 for(let channel=0;channel<Math.min(8,b.numberOfChannels);channel++){
 const samples=b.getChannelData(channel);
 for(let i=0;i<w;i++){
 let peak=peaks[i];
 const end=Math.min(samples.length,Math.ceil(a+(i+1)*step));
 for(let k=Math.floor(a+i*step);k<end;k++)peak=Math.max(peak,Math.abs(samples[k]));
 peaks[i]=peak;
 }
 }
 this.cachedWave={key,peaks};
 return peaks;
 }
 hit(e:PointerEvent){
 const r=this.canvas.getBoundingClientRect(),x=e.clientX-r.x,y=e.clientY-r.y;
 return this.areas.findLast(a=>x>=a.x&&x<=a.x+a.w&&y>=a.y&&y<=a.y+a.h)?.e;
 }
 miniDraw(s:Show,z:Zoom){
 const surfaceInfo=surface(this.mini);if(!surfaceInfo)return;
 const {w,h,ctx:c}=surfaceInfo;
 const pixel=(at:number)=>w*at/s.duration;
 c.fillStyle='#0b0c13';c.fillRect(0,0,w,h);
 events(s,'cue').forEach((q,i)=>{
 c.fillStyle=q.color+'bc';c.fillRect(pixel(q.at),3,Math.max(1,pixel((s.cues[i+1]?.time??s.duration)-q.at)-1),h-6);
 });
 const x=pixel(z.left),right=pixel(z.left+z.size);
 c.fillStyle='#080914b0';c.fillRect(0,0,x,h);c.fillRect(right,0,w-right,h);
 c.strokeStyle='#d7e2ed';c.strokeRect(x+.5,.5,Math.max(1,right-x-1),h-1);
 }
 draw(s:Show,z:Zoom,pick:Edit,base:Show){
 const surf=surface(this.canvas);if(!surf)return;
 const {w,h,ctx:c}=surf;
 this.areas=[];
 const right=z.left+z.size,px=w/z.size, clock=getClock(s),frameRate=fps(clock.rate);
 const x=(t:number)=>(t-z.left)*px;
 const y=(fraction:number)=>fraction*h;
 const lane={ruler:0,mark:.12,audio:.245,cue:.482,fx:.69,take:.85,bottom:1};
 c.fillStyle='#10111b';c.fillRect(0,0,w,h);
 c.fillStyle='#191b27';c.fillRect(0,0,w,y(lane.mark));
 const step=Math.max(1,2**Math.ceil(Math.log2(6/(px*this.grid.step))));
 const per=this.grid.step*step;
 for(let k=Math.max(-1024,Math.ceil((z.left-this.grid.offset)/per));k*per+this.grid.offset<=right;k++){
 const at=x(k*per+this.grid.offset);c.fillStyle=k*step%4===0?'#323446':'#1f2030';c.fillRect(Math.floor(at),y(.12),1,h);
 }
 if(px/frameRate>=6)for(let k=Math.ceil(z.left*frameRate);k<=right*frameRate;k++){
 c.fillStyle='#333449';c.fillRect(Math.floor(x(k/frameRate)),y(.12)-4,1,4);
 }
 const ticks=[1/frameRate,2/frameRate,5/frameRate,10/frameRate,15/frameRate,1,2,5,10,15,30,60,120,300,600,900,1800,3600,7200,14400,28800,57600,86400];
 const chosen=ticks.find(t=>t*px>=108)??86400;
 c.font='11px ui-monospace, Consolas, monospace';
 for(let k=Math.ceil(z.left/chosen-1e-8);k<=right/chosen+1e-6;k++){
 const t=k*chosen,at=Math.round(x(t));
 c.fillStyle='#55576f';c.fillRect(at,0,1,y(.12));c.fillStyle='#c6c8df';
 if(at+82<w)c.fillText(atCode(clock,t),at+6,y(.06));
 }
 for(const a of Object.values(lane)){c.fillStyle='#343547';c.fillRect(0,Math.round(y(a)),w,1);}
 const samples=this.samples(w,z,s.duration);
 paintWave(c,samples??this.peaks,w,y(lane.audio),y(lane.cue-lane.audio),samples?0:z.left/s.duration,samples?1:z.size/s.duration);
 if(!this.peaks.length){c.fillStyle='#acb1ce';c.fillText('No linked recording',10,y(.34));}
 const color=(e:Strip)=>e.color;
 const row=(kind:Kind,top:number,bottom:number)=>{
 const all=events(s,kind);
 const selected=(e:Strip)=>pick.kind===kind&&(kind==='cue'?pick.ids.includes(e.index):pick.index===e.index);
 const visible=all.filter(e=>e.at<=right&&e.end>=z.left);
 const height=y(bottom-top),ty=y(top);
 if(!all.length){
 c.font='11px Inter, sans-serif'; c.fillStyle='#838ba8';c.fillText(kind==='mark'?'Add a marker at the playhead':kind==='take'?'No recorded playback actions':'No visual effects',8,ty+height/2);return;
 }
 if(kind==='mark'){
 visible.sort((a,b)=>a.at-b.at);
 paintMarkers(c,visible,x,selected,this.areas,w,h,ty,height);
 return;
 }
 visible.sort((a,b)=>Number(selected(a))-Number(selected(b))||a.at-b.at);
 const prior=s===base?undefined:events(base,kind);
 const indices=prior&&kind==='take'?syncTakeIndices(base,s):undefined;
 const ends=[-Infinity,-Infinity,-Infinity];
 for(const e of visible){
 const active=selected(e),ink=color(e),xx=x(e.at);
 const prev=prior?.[indices?.[e.index]??e.index];
 if(prev&&prev.at!==e.at){
 c.fillStyle='#fff3ce8c';c.fillRect(x(prev.at),ty+3,1,height-6);
 }
 c.globalAlpha=e.enabled?1:.35;
 if(kind==='cue'){
 const left=Math.max(0,xx),size=Math.min(w,x(e.end))-left;
 const a=ty+3,d=height-6;
 c.fillStyle=active?'#374557':'#252838';
 c.fillRect(left,a,Math.max(1,size-1),d);
 c.fillStyle=ink+'35';c.fillRect(left,a,Math.max(1,size-1),d);
 c.fillStyle=ink;c.fillRect(left,a,Math.max(1,size-1),3);
 const f=cueDuration(s.cues[e.index]);
 if(f&&x(e.at+f)>left){c.fillStyle='#ffffff39';c.fillRect(left,a+d-3,Math.min(size-1,x(e.at+f)-left),3);}
 if(active){c.strokeStyle='#a4f6e6';c.lineWidth=1.5;c.strokeRect(left+.75,a+.75,Math.max(1,size-2),d-1.5);c.lineWidth=1;}
 c.font='600 12px Inter, sans-serif';c.fillStyle=active?'#e9fffb':'#f1f1f7';
 const number=String(e.index+1).padStart(2,'0');
 if(size>25)textWithin(c,size>74?number+'   '+e.label:number,left+(size<40?4:7),a+d/2+1,size-9);
 this.areas.push({x:left,w:size,y:a,h:d,e});
 }else if(kind==='fx'){
 const slot=height<35?0:(ends[0]>e.at?1:0);ends[slot]=e.end;
 const unit=height/(height<35?1:2),a=ty+slot*unit+2,ww=Math.max(4,x(e.end)-xx-1);
 c.fillStyle=ink+(active?'af':'66');c.fillRect(xx,a,ww,unit-4);c.fillStyle=ink;c.fillRect(xx,a,2,unit-4);
 if(active){c.strokeStyle='#fbf5ff';c.strokeRect(xx+.5,a+.5,ww-1,unit-5);}
 if(unit>=16&&ww>=48){c.fillStyle='#fff';c.font='10.5px Inter,sans-serif';textWithin(c,e.label,Math.max(0,xx)+5,a+(unit-4)/2,Math.min(ww,ww+xx)-9);}
 this.areas.push({x:xx-1,w:ww+2,y:a-1,h:unit-2,e});
 }else if(kind==='take'){
 const k=e.index;
 const slot=(s.executors?.find(m=>m.id===s.take![k].executor)?.slot??0)%3;
 const mid=ty+height*(.24+.26*slot),r=active?6:height<28?2.8:3.8;
 c.beginPath();c.moveTo(xx,mid-r);c.lineTo(xx+r,mid);c.lineTo(xx,mid+r);c.lineTo(xx-r,mid);c.closePath();
 c.fillStyle=ink;c.fill();if(active){c.strokeStyle='#fff';c.stroke();}
 this.areas.push({x:xx-6,w:12,y:mid-6,h:12,e});
 }
 c.globalAlpha=1;
 }
 };
 row('cue',lane.cue,lane.fx);row('fx',lane.fx,lane.take);row('take',lane.take,1);row('mark',lane.mark,lane.audio);
 this.miniDraw(s,z);
 }
}
