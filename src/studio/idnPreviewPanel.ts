import { isLauncher } from './audio';
import { checkedPreview, sketch, type Preview } from './idnPreview';
import { download } from './ui';

export function previewTools() {
  return `<section class="cv-work idn-scope">
    <div class="cv-heading"><h3>IDN laser monitor</h3><span>Receive only</span></div>
    <small>Inspect a specialist’s copied graphic stream. This preview cannot confirm emission, exposure or interlocks.</small>
    <div class="cv-actions">
      ${isLauncher()?'<button id="idn-watch" class="box">Watch local feed</button>':''}
      <button id="idn-example" class="box">View sample</button>
      <button id="idn-open" class="box">Open capture</button>
      <a href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/idn-preview.md" rel="noopener" target="_blank">Local setup ↗</a>
    </div>
    <input type="file" hidden accept=".json" id="idn-file">
    <div id="idn-screen" hidden>
      <canvas width="560" height="560" aria-label="Two-dimensional preview of received graphic samples"></canvas>
      <div class="idn-data">
        <strong id="idn-source"></strong>
        <div id="idn-link" role="status"></div>
        <div id="idn-info"></div>
        <div id="idn-totals"></div>
        <small>Approximate colors · Latest chunk only</small>
        <div class="cv-actions"><button class="box" id="idn-save">Save capture</button><button class="box" id="idn-close">Close</button></div>
      </div>
    </div>
  </section>`;
}

export function wirePreview(parent:HTMLElement) {
  const area=parent.querySelector<HTMLElement>('.idn-scope')!;
  const el=(name:string)=>area.querySelector<HTMLButtonElement>('#idn-'+name)!;
  const file=area.querySelector<HTMLInputElement>('#idn-file')!;
  const screen=el('screen'), save=el('save'), watch=el('watch');
  const canvas=screen.querySelector('canvas')!;
  const context=canvas.getContext('2d')!;
  let generation=0, active:AbortController|undefined, timer:number, expiry:number;
  const reset=()=>{
    generation++;
    active?.abort();
    active=undefined;
    window.clearTimeout(timer);
    window.clearTimeout(expiry);
    screen.hidden=true;
    context.clearRect(0,0,560,560);
    save.disabled=true;
    save.onclick=null;
    if(watch) watch.disabled=false;
    for(const key of ['info','source','totals','link']) el(key).textContent='';
  };
  const notice=(message:string)=>{
    reset();
    screen.hidden=false;
    el('link').textContent=message;
    el('close').textContent='Close';
  };
  const render=(raw:unknown,source:string,live=false,capturedAt?:string)=>{
    const p:Preview=checkedPreview(raw), f=p.frame;
    screen.hidden=false;
    el('source').textContent=source+' · Channel '+p.channel+' · Group '+p.group;
    const link=capturedAt?'Captured '+new Date(capturedAt).toLocaleString():p.state+(p.ackRequests?' · No replies sent':'');
    if(el('link').textContent!==link) el('link').textContent=link;
    el('info').textContent=f?[p.peer+' / service '+f.service,
      f.kind+' · '+f.samples+' samples · '+(f.durationUs/1000).toFixed(2)+' ms',
      f.fragments && f.fragments>1 ? f.fragments+' fragments reassembled' : '',
      f.flattened?'Depth present · XY preview':'',
      'Timestamp '+f.timestampUs+' µs'+(live?' · '+p.ageMs+' ms old':''),
      f.clipped?'Drawing limited to 1,500 segments':''].filter(Boolean).join('\n'):p.peer;
    el('totals').textContent=p.received+(p.received===1?' chunk':' chunks')+' · '+p.gaps+' missing · '+p.rejected+' rejected · '+p.discontinuities+' wave timing gaps';
    context.clearRect(0,0,560,560);
    context.lineWidth=2.6;
    context.lineCap='round';
    for(const [x,y,u,v,r,g,b] of f?.segments??[]) {
      context.strokeStyle='rgb('+r+','+g+','+b+')';
      context.beginPath();
      context.moveTo(280+x/121,280-y/121);
      context.lineTo(280+u/121,280-v/121);
      context.stroke();
    }
    el('close').textContent=live?'Stop watching':'Close';
    save.disabled=!f;
    save.onclick=f?()=>download('Laser monitor.json',JSON.stringify({schema:'open-ambilight/idn-capture-1',
      simulation:source==='Example',capturedAt:capturedAt??new Date().toISOString(),preview:p})):null;
  };
  reset();
  el('close').onclick=reset;
  el('example').onclick=()=>{reset(); render(sketch(),'Example');};
  el('open').onclick=()=>{reset(); file.click();};
  file.onchange=async()=>{
    const selected=file.files?.[0];
    file.value='';
    if(!selected) return;
    const version=generation;
    try {
      if(selected.size>262144) throw Error();
      const capture=JSON.parse(await selected.text());
      if(version!==generation||!area.isConnected) return;
      if(capture?.schema!=='open-ambilight/idn-capture-1'||typeof capture.simulation!=='boolean'||
        typeof capture.capturedAt!=='string'||new Date(capture.capturedAt).toISOString()!==capture.capturedAt) throw Error();
      render(capture.preview,capture.simulation?'Example':'Saved capture',false,capture.capturedAt);
    } catch {
      if(version===generation) notice('Choose a valid IDN monitor capture up to 256 KiB.');
    }
  };
  if(!watch) return;
  watch.onclick=()=>{
    reset();
    const controller=active=new AbortController();
    const signal=controller.signal;
    watch.disabled=true;
    const dialog=screen.closest('dialog');
    const current=()=>!signal.aborted&&screen.isConnected&&dialog?.open&&!document.hidden;
    document.addEventListener('visibilitychange',reset,{signal});
    window.addEventListener('pagehide',reset,{signal});
    dialog?.addEventListener('close',reset,{signal});
    const tick=async()=>{
      if(!current()){ if(!signal.aborted)reset(); return; }
      const start=performance.now();
      const alarm=window.setTimeout(()=>notice('Local monitor timed out.'),1000);
      try {
        const result=await fetch('http://127.0.0.1:5210/api/idn-preview',{signal,redirect:'error',cache:'no-store'});
        if(!result.ok || Number(result.headers.get('content-length'))>262144) throw Error();
        const text=await result.text();
        if(text.length>262144) throw Error();
        const p=checkedPreview(JSON.parse(text));
        if(!current()){if(!signal.aborted)reset();return;}
        window.clearTimeout(expiry);
        if(p.frame){
          const remaining=500-(performance.now()-start)-p.ageMs!;
          if(remaining<=0) {
            p.frame=null;p.ageMs=null;p.state='Stream expired';
          } else expiry=window.setTimeout(()=>{
            context.clearRect(0,0,560,560);
            save.disabled=true;
            save.onclick=null;
            el('link').textContent='Waiting for a fresh sample';
            el('info').textContent='';
          },remaining);
        }
        render(p,'Local monitor',true);
        timer=window.setTimeout(tick,80);
      } catch {
        if(!signal.aborted) notice('Start the local IDN preview helper and check the selected channel.');
      } finally { window.clearTimeout(alarm); }
    };
    void tick();
  };
}
