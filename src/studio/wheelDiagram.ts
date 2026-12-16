import type { Fixture } from './model';
import { activeFit, prismOptics, splitSlopes } from './prismPreview';
import type { WheelMenu, WheelSlot, WheelSnapshot } from './wheelEvidence';
import { isPrism } from './goboSlots';

type Mask = { gobo:string; rotation:number };
type Inserts = {prism1?:string; prism2?:string};
const turn = Math.PI * 2;
const clamp = (x: number) => Math.max(0,Math.min(1,x));
const frac = (x: number) => x - Math.floor(x);

// Unit-pupil version of the rehearsal shader, without haze, exposure, blade
// clipping or defocus. This diagram isolates wheel intersections from the rig.
function aperture(gobo: string, x: number, y: number, r: number) {
  if (gobo==='open') return 1;
  let d: number;
  if (gobo==='iris') d = Math.sin(17*r);
  else if (gobo==='bars') d = Math.cos(22*x);
  else if (gobo==='dots') d = .21-Math.hypot(frac(x*2.65+.5)-.5,frac(y*2.65+.5)-.5);
  else if (gobo==='triangles') {
    const q = Math.max(-x, .5*x + Math.sqrt(3)/2*Math.abs(y));
    d = .0375-Math.min(Math.abs(q-.0975),Math.abs(q-.255),Math.abs(q-.4125));
  } else {
    const squares = gobo==='squares', petals = gobo==='petals', sector = turn/(squares?12:petals?8:5);
    const theta = Math.atan2(y,x), angle = theta - sector*Math.round(theta/sector);
    const u = r*Math.cos(angle), v = r*Math.sin(angle);
    d = squares ? .118-Math.max(Math.abs(u-.665),Math.abs(v))
      : Math.max(.345-Math.hypot(u-.53,v*(petals?3.1:1.1)),.10-r);
  }
  const f = clamp(.5+d/(gobo==='bars'||gobo==='iris'?.20:.046));
  return .055+.945*f*f*(3-2*f);
}

function paint(canvas: HTMLCanvasElement, f: Fixture, masks: readonly Mask[], inserts: Inserts,
  time: number, tone: 'cool'|'warm'|'neutral') {
  const w = canvas.width, h = canvas.height, g = canvas.getContext('2d')!;
  g.clearRect(0,0,w,h);
  const slopes = new Float64Array(40);
  const splitter = prismOptics(f);
  const count = splitter ? splitSlopes(slopes,splitter,inserts,time,activeFit(f)) : 1;
  const radius = count===1 ? .4*h : (count<=5?.175:.103)*h;
  const edge = Math.max(36,Math.ceil(2*radius));
  const image = document.createElement('canvas');
  image.width = image.height = edge;
  const ctx = image.getContext('2d')!;
  const data = ctx.createImageData(edge,edge);
  const color = tone==='cool' ? [134,223,246] : tone==='warm' ? [207,186,255] : [227,230,249];
  const patterns = masks.map(m => ({ name:m.gobo, c:Math.cos(m.rotation), s:Math.sin(m.rotation) }));
  for (let j=0;j<edge;j++) for (let i=0;i<edge;i++) {
    const x = (2*i+1)/edge-1, y = 1-(2*j+1)/edge, r = Math.hypot(x,y);
    if (r>=1) continue;
    let light = 1;
    for (const p of patterns) light *= aperture(p.name,x*p.c+y*p.s,y*p.c-x*p.s,r);
    light = Math.sqrt(light)*clamp((1-r)*edge/3)*(1-.22*r*r);
    const offset = (j*edge+i)*4;
    for (let k=0;k<3;k++) data.data[offset+k]=color[k]*light;
    data.data[offset+3]=255;
  }
  ctx.putImageData(data,0,0);
  const m = Math.max(...slopes.map(Math.abs),.0001);
  const scale = (.465*h-radius)/m;
  g.save();
  g.globalCompositeOperation='lighter';
  for (let i=0;i<count;i++) {
    const x = w/2+slopes[2*i]*scale, y = h/2-slopes[2*i+1]*scale;
    g.drawImage(image,x-radius,y-radius,radius*2,radius*2);
  }
  g.restore();
  return count;
}

export function drawSlot(canvas: HTMLCanvasElement, f: Fixture, menu: WheelMenu, slot: WheelSlot) {
  const masks = slot.mask ? [{gobo:slot.mask,rotation:slot.rotation??0}] : [];
  const inserts: Inserts = { prism1:'open',prism2:'open' };
  if (isPrism(menu.key)) Object.assign(inserts, { [menu.key]:slot.value });
  paint(canvas,f,masks,inserts,0,'neutral');
}

export function drawOptics(canvas: HTMLCanvasElement, f: Fixture, snapshot: WheelSnapshot, time: number, draft: boolean) {
  const inserts: Inserts = {};
  for (const w of snapshot.wheels) if (isPrism(w.key)) Object.assign(inserts,{[w.key]:w.resolved});
  const macro = snapshot.wheels.some(w=>w.resolved?.includes(':macro'));
  const masks = snapshot.projectedMasks;
  const count = paint(canvas,f,masks,inserts,time,draft?'warm':'cool');
  return [masks.length ? masks.length+(masks.length===1?' mask':' masks') : 'Open', count>1 ? count+' facets' : '', macro?'Macro omitted':''].filter(Boolean).join(' · ');
}
