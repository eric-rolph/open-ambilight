"""Pixel checks for the WebGL laser pass. Requires Node, npm ci, Python Playwright and Chrome."""
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

# Bundle the same shader sources and uniforms as Studio. No dev server or desktop
# output process is needed, and no browser access to files or the network.
bundle = """
import { build } from 'vite';
const code = `
import { FxRenderer } from '/src/studio/gpu/fx';
import { cameraFor } from '/src/studio/gpu/camera';
import { Target, randomTexture } from '/src/studio/gpu/gl';
import { makeFx, laserPatterns } from '/src/studio/fx';
window.fx = { FxRenderer, cameraFor, Target, randomTexture, makeFx, laserPatterns };
`;
const result = await build({
  configFile: false, logLevel: 'error',
  plugins: [{ name: 'laser-test', resolveId: i => i === 'laser-test' ? i : null,
    load: i => i === 'laser-test' ? code : null }],
  build: { write: false, rollupOptions: {input:'laser-test',output:{format:'iife'}} },
});
process.stdout.write(result.output[0].code);
"""

check = """() => {
    const {FxRenderer, cameraFor, Target, randomTexture, makeFx, laserPatterns} = window.fx;
    const gl = document.createElement('canvas').getContext('webgl2');
    const w=512, h=300, scene=new Target(gl,w,h,'geometry'), out=new Target(gl,w,h,'rgba');
    const noise=randomTexture(gl), renderer=new FxRenderer(gl);
    const venue={width:24,height:12,depth:20,backdrop:'black'};
    const camera=cameraFor(venue,{yaw:-18,elevation:9,zoom:.9},w,h);
    const laser={...makeFx('laser',0,10,120,10), seed:427, count:1, y:.5, color:'#00ffda'};
    const cloud={...makeFx('haze',0,10,120,10), seed:552, count:1, y:.5, depth:.65,
        intensity:1, volume:1, spread:1, pattern:'fan'};
    const show={venue,master:1,bpm:120,scenic:false};
    function frame({pattern='fan', mist, haze=.7, black=false, depth=1, color=laser.color, time=2, controls={}}={}) {
        show.effects=[{...laser,pattern,color,...controls}];
        if(mist) show.effects.push(mist);
        scene.bind();
        gl.clearDepth(depth);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        renderer.prepare(show,time,black);
        out.bind();
        gl.clear(gl.COLOR_BUFFER_BIT);
        renderer.draw(true,show,camera,scene,noise,2,.5,haze,[0,0,0],new Float32Array());
        const p=new Uint8Array(w*h*4);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,p);
        if(gl.getError()) throw new Error('WebGL error in laser pass');
        let sum=0, lit=0, hash=0;
        for(let i=1;i<p.length;i+=4) {
            sum+=p[i];
            if(p[i]>5) lit++;
            hash=Math.imul(hash^p[i],16777619);
        }
        return {sum,lit,hash};
    }
    const patterns=laserPatterns.map(pattern=>frame({pattern}));
    const dry=frame({haze:0}), cloudOnly=frame({mist:cloud,haze:0});
    const remote=frame({mist:{...cloud,kind:'fog',y:.99,volume:0,depth:.99,spread:0},haze:0});
    const unlit=[frame({black:true}),frame({depth:0}),frame({color:'#000000'}),frame({time:11})];
    const variations=[frame({controls:{rays:3}}),frame({controls:{incline:.32}}),
        frame({controls:{opening:.3}}),frame({controls:{spectrum:.7}})];
    for (const pattern of laserPatterns) {
        const controls={spectrum:1,rays:24};
        unlit.push(frame({pattern,controls,color:'#000000'}),frame({pattern,controls,depth:0}));
        if (frame({pattern,controls,haze:0}).hash!==dry.hash) throw Error('Dry room emitted light');
    }
    const gestures=['flow','fold','chase','trade'].map(phrasing=>frame({time:2.25,controls:{phrasing}}));
    const replay=frame();
    renderer.destroy();out.destroy();scene.destroy();gl.deleteTexture(noise);
    return {patterns,gestures,variations,dry,cloudOnly,remote,unlit,replay};
}"""

root = Path(__file__).resolve().parents[1]
script = subprocess.check_output(['node', '--input-type=module', '-e', bundle], cwd=root, text=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page()
    page.add_script_tag(content=script)
    result = page.evaluate(check)
    patterns, dry = result['patterns'], result['dry']
    assert len({p['hash'] for p in result['gestures']}) == 4, result
    assert len({p['hash'] for p in patterns}) == 8, result
    assert len({p['hash'] for p in [patterns[0], *result['variations']]}) == 5, result
    assert all(p['lit'] > dry['lit'] > 0 for p in patterns), result
    assert all(p['sum'] == 0 for p in result['unlit']), result
    assert result['cloudOnly']['lit'] > dry['lit'], result
    assert result['remote'] == dry, result
    assert result['replay'] == patterns[0], result
    print('Eight distinct patterns, editable laser controls, dry aperture, local and remote mist, depth, blackout, black tint and seek passed.')
    browser.close()
