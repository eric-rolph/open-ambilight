"""Render isolated looks through Studio's complete WebGL pipeline in a muted, offline browser."""
from pathlib import Path
import subprocess

from playwright.sync_api import sync_playwright


bundle = """
import { build } from 'vite';
const code = `
import { Renderer } from '/src/studio/gpu/renderer';
import { makeFx, fxKinds } from '/src/studio/fx';
import { defaults } from '/src/studio/gpu/quality';
import { touringModes } from '/src/studio/touring';
window.stageTest = {Renderer, makeFx, fxKinds, defaults, touringModes};
`;
const result = await build({
    configFile:false, logLevel:'error',
    plugins:[{name:'stage-test', resolveId:k=>k==='stage-test'?k:null,
              load:k=>k==='stage-test'?code:null}],
    build:{write:false, rollupOptions:{input:'stage-test',output:{format:'iife'}}}
});
process.stdout.write(result.output[0].code);
"""

check = """forceLdr => {
    const {Renderer, makeFx, fxKinds, defaults} = window.stageTest;
    const gl = document.createElement('canvas').getContext('webgl2', {alpha:false,antialias:false});
    if (forceLdr) {
        const extension = gl.getExtension.bind(gl);
        gl.getExtension = key => key.includes('color_buffer') ? null : extension(key);
    }
    const renderer = new Renderer(gl);
    const w=432,h=288, pose={yaw:0,elevation:7,zoom:1};
    const venue={width:14,height:8,depth:12,backdrop:'black'};
    const head={id:'key',group:'truss',kind:'moving_head',x:.5,y:.12,depth:.78,
                width:.04,height:.04,enabled:true,pan:0,tilt:28,zoom:22};
    const show={venue,fixtures:[head],master:1,scenic:false,bpm:120};
    const frame={aim:new Map(),rgb:new Map(),fxTime:2};
    renderer.prepare(show.fixtures,new Map(),new Map());
    const pixels=new Uint8Array(w*h*4);
    function shot({level=0,quality='high',fx=[],black=false,wall=false,
                   time=2,now=1000,gate=1,haze=.64,gobo='open',optics={}}={}) {
        show.effects=fx;
        frame.rgb.set(head.id,Uint8Array.of(level,level,level));
        frame.aim.set(head.id,{...head,gobo,...optics});
        head.accessory={name:'Test filter',transmission:gate};
        frame.fxTime=time;
        renderer.draw(show,frame,black,pose,{...defaults,quality,haze,room:0},w,h,1,true,now,
            wall ? gl => {
                // Uniform emissive wall behind the entire volume.
                gl.clearBufferfv(gl.COLOR,0,[.36,.36,.36,1]);
                gl.clearBufferfv(gl.COLOR,1,[.5,.5,0,10/255]);
                gl.clear(gl.DEPTH_BUFFER_BIT);
            } : undefined);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        if(gl.getError()) throw Error('WebGL error during '+renderer.details);
        let energy=0,hash=0;
        for(let i=0;i<pixels.length;i+=4){
            for(let k=0;k<3;k++){
                const v=pixels[i+k];
                energy+=v;
                hash=Math.imul(hash^v,16777619);
            }
        }
        return {energy,hash};
    }
    const dark=shot();
    const clip=kind=>({...makeFx(kind,0,8,120,8),seed:42});
    for(const kind of Object.keys(fxKinds)){
        const fx=[clip(kind)];
        const a=shot({fx,time:.7}), b=shot({fx,time:1.3});
        if(a.energy<=dark.energy||a.hash===b.hash)throw Error(kind+' missing or frozen');
        if(shot({fx,time:.7,now:9500}).hash!==a.hash)throw Error(kind+' changes on replay');
        if(shot({fx,black:true}).hash!==dark.hash || shot({fx,time:9}).hash!==dark.hash)
            throw Error(kind+' ghosts past blackout or cue end');
    }
    const cloud={...clip('haze'),color:'#000000',intensity:1,volume:1,depth:.4,y:.6};
    const wall=shot({wall:true}), mist=shot({wall:true,fx:[cloud]});
    if(mist.energy>=.97*wall.energy) throw Error('Fog did not attenuate the wall');
    const masks=['open','bars','dots','iris','petals','prism'].map(gobo=>shot({level:170,haze:0,gobo}).hash);
    if(new Set(masks).size!==masks.length)throw Error('Missing gobo projection');
    const open=shot({level:150});
    if(shot({level:150,now:65535}).hash!==open.hash)throw Error('Paused atmosphere drifted');
    if(shot({level:150,gate:0}).hash!==dark.hash)throw Error('Opaque accessory leaked light');
    const partial=shot({level:150,gate:.25});
    if(!(dark.energy<partial.energy && partial.energy<open.energy))throw Error('Accessory transmission');
    const low=shot({quality:'low',level:150}), cinema=shot({quality:'cinema',level:150});
    const ratio=low.energy/cinema.energy;
    if(!(ratio>.83&&ratio<1.17))throw Error('Shaft brightness jumps across quality tiers: '+ratio);
    Object.assign(head,{rotation:0,profile:'head',ledCount:1,zoom:5,personality:window.stageTest.touringModes().find(m=>m.catalog==='rivale-65')});
    renderer.prepare(show.fixtures,new Map(),new Map());
    const ring={prism1:'rivale-65:1@forward25'}, line={prism2:'rivale-65:1@reverse50'};
    const both={...ring,...line}, look=optics=>shot({level:150,haze:0,optics});
    const views=[{},ring,line,both].map(look);
    if(new Set(views.map(r=>r.hash)).size!==4)throw Error('Missing prism images');
    if(views[3].hash!==look(both).hash)throw Error('Prism preview drifts on pause');
    if(views[3].hash===shot({level:150,haze:0,optics:both,time:2.15}).hash)throw Error('Frozen prism drives');
    head.prismFit={catalog:'rivale-65',circular:12,linear:8,travel:270,rpm:73};
    if(views[3].hash===look(both).hash)throw Error('Prism calibration not applied');
    if(shot({level:150,optics:both,black:true}).hash!==shot({black:true}).hash)throw Error('Prism blackout leaked light');
    const details=renderer.details;
    renderer.destroy();
    return {details,kinds:Object.keys(fxKinds).length,ratio};
}"""

root = Path(__file__).resolve().parents[1]
script = subprocess.check_output(['node', '--input-type=module', '-e', bundle], cwd=root, text=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    try:
        page = browser.new_page()
        page.add_script_tag(content=script)
        for force_ldr in (False, True):
            result = page.evaluate(check, force_ldr)
            if force_ldr:
                assert 'LDR' in result['details'], result
            print(result['details'], result['kinds'], 'FX, filters, gobos, stacked prisms, calibration, fog, replay and blackout passed.',
                  'Performance/Cinema brightness ratio', round(result['ratio'], 3))
    finally:
        browser.close()
