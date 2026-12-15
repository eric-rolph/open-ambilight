import { bowlPoint, bowlSegments, endSeat, houseLabel, housePoint, mixRows, seatAt, seatInRow, seatU, type HouseView } from './redBowl';
import { icon } from './ui';
import './housePanel.css';

type Host = {
  root: HTMLElement; change(v?: HouseView): void; current(): HouseView|undefined;
  time(): number; refresh():void; fov():number;
};
const max = 70;
const mapPosition = (row:number,u:number) => {
  const p = bowlPoint(row,u);
  return [150+2.92*p.x,21-2.48*p.z];
};

function fan() {
  const lines:string[]=[];
  for (let row=1; row<=max; row++) {
    const path = bowlSegments(row).map(([a,b]) => 'M'+Array.from({length:21},(_,i)=>
      mapPosition(row,a+(b-a)*i/20).map(n=>n.toFixed(1)).join(' ')).join('L')).join('');
    lines.push(`<path d="${path}" data-row="${row}" class="${row%10===0?'decade':''}"/>`);
    if (row===1 || row%10===0) {
      const [x,y]=mapPosition(row,1);
      lines.push(`<text x="${x+9}" y="${y+3}">${row}</text>`);
    }
  }
  return `<svg id="hv-map" viewBox="0 0 300 266" role="group" tabindex="0"
    aria-label="Red Rocks seat map. Select a position or use arrow keys to move between rows and seats.">
    <g class="hv-stone">
      <path d="M58 31L36 62 17 134 30 194 52 222 34 221 8 192 2 132 18 78 39 40Z"/>
      <path d="M244 22L269 60 288 118 296 182 284 222 272 227 280 160 263 85Z"/>
    </g>
    <path d="M103 3H197L195 24Q150 31 105 24Z" fill="#3d414e"/>
    <text x="150" y="17" text-anchor="middle" class="hv-stage">Stage</text>
    <text x="8" y="15">Creation Rock</text><text x="292" y="15" text-anchor="end">Ship Rock</text>
    <g class="hv-rows">${lines.join('')}</g>
    <path d="M141 56H159V80H141Z" fill="#474f66"/>
    <text x="150" y="71" text-anchor="middle" class="hv-mix">Mix</text>
    <path id="hv-cone" fill="#55ffe638" stroke="#5debd67a" stroke-width=".8"/>
    <g id="hv-pin"><circle r="9" fill="#35ecd33a"/><circle r="4.8" fill="#5ff5e0" stroke="#152122" stroke-width="2"/></g>
  </svg>`;
}

const control = (k:'row'|'seat', label:string) => `<div class="hv-field">
  <label for="hv-${k}">${label}<span id="hv-${k}-end"></span></label>
  <div><button type="button" data-step="${k}-" aria-label="Previous ${k}">−</button>
    <input id="hv-${k}" type="number" min="1" inputmode="numeric" step="1">
    <button type="button" data-step="${k}+" aria-label="Next ${k}">+</button></div>
</div>`;

export function housePanel(host: Host) {
  const node = document.createElement('section');
  node.id = 'house-view';
  node.hidden = true;
  node.setAttribute('aria-label','Red Rocks seating study');
  host.root.querySelector('main')!.append(node);
  let current = seatAt(32), stored: HouseView|undefined;
  let active = false;
  const el = <T extends Element = HTMLElement>(key: string) => node.querySelector<T>('#hv-'+key)!;
  const input = (key:string) => el<HTMLInputElement>(key);
  const btn = (key:string) => el<HTMLButtonElement>(key);
  const map = () => el<SVGSVGElement>('map');
  function syncLens() {
    if (!active) return;
    el('angle').textContent = Math.round(host.fov())+'°';
    btn('copy').innerHTML=icon('Copy',14)+' Link';
  }
  new ResizeObserver(syncLens).observe(host.root.querySelector('#stage')!);
  function refresh() {
    const {row,seat,view,standing,fit}=current;
    const u = seatU(row,seat);
    const [x,y] = view==='mix' ? [150,68] : mapPosition(row,u);
    el('pin').setAttribute('transform',`translate(${x},${y})`);
    el('cone').setAttribute('d',view==='bowl' ? '' : `M${x} ${y}L108 23H192Z`);
    el('pin').style.display = view==='bowl'?'none':'';
    node.querySelector('.hv-selected')?.classList.remove('hv-selected');
    if (view==='seat') node.querySelector('[data-row="'+row+'"]')?.classList.add('hv-selected');
    input('row').value=String(row);
    input('row').max=String(max);
    input('seat').value=String(seat);
    input('seat').max=String(endSeat(row));
    el('seat-end').textContent=' / ~'+endSeat(row);
    const exclusion = el('gap');
    exclusion.hidden=view!=='seat' || !mixRows(row);
    if (!exclusion.hidden) {
      const middle=endSeat(row)/2;
      const left=seatInRow(row,middle,-1),right=seatInRow(row,middle,1);
      exclusion.textContent=`Mix area · skips ${left+1}–${right-1}`;
    }
    el('row-end').textContent=' / '+max;
    for (const k of ['seat','row']) {
      const n=+input(k).value;
      for (const dir of ['-','+']) node.querySelector<HTMLButtonElement>('[data-step="'+k+dir+'"]')!.disabled =
        dir==='-' ? n===1 : n===+input(k).max;
    }
    for (const k of ['seat','bowl','mix']) btn('at-'+k).setAttribute('aria-pressed',String(view===k));
    btn('stand').setAttribute('aria-pressed',String(standing));
    btn('sit').setAttribute('aria-pressed',String(!standing));
    btn('fit').setAttribute('aria-pressed',String(fit));
    btn('natural').setAttribute('aria-pressed',String(!fit));
    el<HTMLSelectElement>('crowd').value=current.crowd??'empty';
    for (const k of ['stand','sit','natural','fit']) btn(k).disabled=view==='bowl';
    const place = housePoint(current);
    const range = Math.hypot(place.x,place.z,place.rise);
    el('desc').textContent = view==='bowl' ? 'Overhead · 70 rows' :
      range.toFixed(1)+' m to apron · eye '+(place.rise>=0?'+':'')+place.rise.toFixed(1)+' m';
    el('pinlabel').textContent=stored?houseLabel(stored):'Pin to compare';
    btn('recall').title=stored?'Swap with pinned viewpoint':'Pin current view';
    btn('keep').title=stored?'Replace pinned view':'Pin current view';
    btn('keep').setAttribute('aria-label',btn('keep').title);
  }
  function choose(v:HouseView) {
    current=v;
    refresh();
    host.change(v);
    syncLens();
  }
  function go(row:number,u:number) {
    const p=seatAt(row,u);
    choose({...current,row:p.row,seat:p.seat,view:'seat',offset:undefined});
  }
  function edit(key:string, n:number, step=0) {
    if (!Number.isFinite(n)) return refresh();
    if (key==='row') go(n,seatU(current.row,current.seat));
    else choose({...current,seat:seatInRow(current.row,n,step),view:'seat',offset:undefined});
  }
  function hide() {
    active=false;
    node.hidden=true;
    host.root.classList.remove('house-open');
  }
  function init() {
    node.innerHTML=`<div class="hv-top"><div><h2>Red Rocks</h2><small>Audience study · estimated</small></div>
      <button id="hv-hide" type="button" aria-label="Hide seat picker" title="Keep this view">${icon('X',17)}</button></div>
      <div class="hv-segment"><button id="hv-at-seat">Seats</button><button id="hv-at-mix">Mix</button><button id="hv-at-bowl">Bowl</button></div>
      <div class="hv-map-area">${fan()}</div>
      <div class="hv-controls">
        <div class="hv-pair">${control('row','Row')}${control('seat','Seat')}</div>
        <span id="hv-gap" hidden></span>
        <div class="hv-meters"><output id="hv-desc" aria-live="polite"></output><span id="hv-angle" title="Horizontal field of view"></span></div>
        <div class="hv-pair">
          <div class="hv-segment"><button id="hv-sit">Seated</button><button id="hv-stand">Stand</button></div>
          <div class="hv-segment"><button id="hv-natural">Wide</button><button id="hv-fit">Frame</button></div>
        </div>
        <p class="hv-fallback">Canvas preview only. Enable WebGL 2 in GPU settings to see the bowl and crowd.</p>
        <label class="hv-people">Crowd<select id="hv-crowd">
          <option value="empty">Empty benches</option><option value="seated">Seated audience</option>
          <option value="standing">Standing audience</option>
        </select></label>
        <div class="hv-save">
          <button id="hv-keep" type="button">${icon('Plus',15)}</button><button id="hv-recall" title="Swap with pinned viewpoint"><span id="hv-pinlabel"></span>${icon('Repeat2',14)}</button>
          <button id="hv-copy" title="Copy this camera position and show time. Local edits stay in this browser."></button>
        </div>
        <div class="hv-end"><button id="hv-front" title="Leave seats and restore the standard camera">${icon('RotateCcw',13)} Front view</button>
          <a href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/venue-studies.md" target="_blank" rel="noopener">Model notes ↗</a></div>
        <p id="hv-note">Seat 1 is on the right. Drag the map or use the arrow keys to move.</p>
      </div>`;
    btn('hide').onclick=()=>{hide();host.refresh();host.root.querySelector<HTMLButtonElement>('[data-act=seats]')?.focus();};
    const crowd=el<HTMLSelectElement>('crowd');
    crowd.onchange=()=>choose({...current,offset:host.current()?.offset,crowd:crowd.value as HouseView['crowd']});
    btn('front').onclick=()=>{hide();host.change(undefined);};
    for (const view of ['seat','mix','bowl'] as const) btn('at-'+view).onclick=()=>choose({...current,view,offset:undefined});
    btn('stand').onclick=()=>choose({...current,offset:host.current()?.offset,standing:true});
    btn('sit').onclick=()=>choose({...current,offset:host.current()?.offset,standing:false});
    btn('natural').onclick=()=>choose({...current,fit:false,offset:undefined});
    btn('fit').onclick=()=>choose({...current,fit:true,offset:undefined});
    btn('keep').onclick=()=>{stored=host.current();refresh();};
    btn('recall').onclick=()=>{
      if(!stored) return btn('keep').click();
      const v=stored;
      stored=host.current();
      choose(v);
    };
    btn('copy').onclick=async()=>{
      const url = new URL(location.href);
      // Camera bookmarks should never carry a local access token or a pairing hash.
      const old = new URLSearchParams(url.search);
      url.search='';url.hash='';
      const q=url.searchParams;
      for(const k of ['show','mix','rig']) if (old.has(k)) q.set(k,old.get(k)!);
      q.set('panel','seats');
      q.set('row',String(current.row));
      q.set('seat',String(current.seat));
      if (current.view!=='seat') q.set('house',current.view);
      if (current.standing) q.set('eye','standing');
      if (current.fit) q.set('lens','fit');
      if (current.crowd && current.crowd!=='empty') q.set('crowd',current.crowd);
      const offset=host.current()?.offset;
      if (offset && (offset.yaw || offset.elevation || offset.zoom!==1)) {
        q.set('yaw',offset.yaw.toFixed(2));q.set('pitch',offset.elevation.toFixed(2));q.set('zoom',offset.zoom.toFixed(3));
      }
      q.set('at',String(Math.round(host.time()*1000)/1000));
      try {await navigator.clipboard.writeText(url.toString());btn('copy').textContent='Copied';}
      catch { window.prompt('Copy seat and time. Local show edits stay on this device.',url.toString()); }
    };
    for(const k of ['row','seat']) {
      input(k).onchange=()=>edit(k,input(k).valueAsNumber);
      input(k).onkeydown=e=>{
        if (e.key==='Enter') { e.preventDefault();input(k).blur(); }
        if (e.key==='ArrowUp'||e.key==='ArrowDown') {
          e.preventDefault();
          const step=e.key==='ArrowUp'?1:-1;
          edit(k,input(k).valueAsNumber+step,step);
        }
      };
    }
    node.querySelectorAll<HTMLButtonElement>('[data-step]').forEach(b=>b.onclick=()=>{
      const step=b.dataset.step!.endsWith('+')?1:-1;
      const key=b.dataset.step!.slice(0,-1);
      edit(key,Number(input(key).value)+step,step);
    });
    map().onkeydown=e=>{
      const step=e.key==='ArrowDown'||e.key==='ArrowLeft'?1:-1;
      if (e.key==='ArrowDown'||e.key==='ArrowUp') edit('row',current.row+step);
      else if (e.key==='ArrowLeft'||e.key==='ArrowRight') edit('seat',current.seat+step,step);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    function pick(e:PointerEvent) {
      const inverse = map().getScreenCTM()?.inverse();
      if (!inverse) return;
      const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(inverse);
      if (Math.abs(p.x-150)<10 && p.y>55 && p.y<81) return choose({...current,view:'mix',offset:undefined});
      let row=1, u=.5, distance=Infinity;
      for (let i=1;i<=max;i++) {
        const half = mapPosition(i,1)[0]-150;
        const f = Math.max(0,Math.min(1,.5+(p.x-150)/(2*half)));
        const [x,y]=mapPosition(i,f);
        const d=(x-p.x)**2+(y-p.y)**2;
        if (d<distance){row=i;u=f;distance=d;}
      }
      go(row,u);
    }
    map().onpointerdown=e=>{map().setPointerCapture(e.pointerId);map().focus({preventScroll:true});pick(e);};
    map().onpointermove=e=>{if(map().hasPointerCapture(e.pointerId))pick(e);};
  }
  return {
    hide,syncLens,
    get active(){ return active; },
    open(initial?:HouseView) {
      if(!node.childElementCount) init();
      active=true;
      node.hidden=false;
      host.root.classList.add('house-open');
      delete host.root.dataset.drawer;
      choose(initial??host.current()??current);
      node.scrollTop=0;
    },
  };
}
