"""Check the actual WebGL pixels in the generator and 3D surface against npm run dev."""

import base64
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright


def verify(url, output=None):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        page = browser.new_page(service_workers='block')
        shell = url.rstrip('/') + '/wall-palette-check'
        page.route(shell, lambda route: route.fulfill(content_type='text/html', body='<!doctype html>'))
        page.goto(shell)
        result = page.evaluate("""async () => {
          const {Display} = await import('/src/walls/display.ts');
          const {Target} = await import('/src/studio/gpu/gl.ts');
          const {cameraFor} = await import('/src/studio/gpu/camera.ts');
          const {study} = await import('/src/walls/rig.ts');
          const {lookPresets, looks, wallFrame} = await import('/src/walls/score.ts');
          const canvas = document.createElement('canvas');
          const w = canvas.width = 640, h = canvas.height = 320;
          const gl = canvas.getContext('webgl2', {alpha:false,antialias:false,preserveDrawingBuffer:true});
          const pixels = new Uint8Array(w*h*4);
          const result = {};
          for (const stage of [false,true]) {
            const mode = stage ? 'stage' : 'feed';
            const display = new Display(gl,stage);
            const camera = stage && cameraFor(study, {yaw:0,elevation:0,zoom:2.45}, w, h);
            if (stage) gl.enable(gl.DEPTH_TEST);
            const target = stage && new Target(gl,w,h,'geometry');
            const samples = result[mode] = {};
            try {
              for (const preset of lookPresets()) {
                const name = looks[preset.look];
                const data = samples[name] = {};
                const original = {...wallFrame([{...preset,time:0}], 3.125, []),
                  mix:0,mask:0,mesh:false};
                const read = frame => {
                  gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
                  display.draw(frame,camera,w,h);
                  gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
                  if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL failure ' + mode + ' ' + name);
                  let magenta=0, amber=0, teal=0, wrong=0, colored=0, lit=0;
                  for (let i=0;i<pixels.length;i+=4) {
                    const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
                    if (Math.max(r,g,b)<32) continue;
                    lit++;
                    if (r>g+12 && b>g+12) magenta++;
                    if (g>r+20 && b>r+20) teal++;
                    if (r>g+15 && g>b+15) amber++;
                    if (r>g+1 || g>b+1) wrong++;
                    if (Math.max(r,g,b)-Math.min(r,g,b)>1) colored++;
                  }
                  return {magenta,teal,amber,wrong,colored,lit};
                };
                data.original = read(original);
                const stock = pixels.slice();
                data.gray = read({...original,ink:'#505050',flare:'#ffffff'});
                if (['Prism','Crown'].includes(name)) {
                  data.silver=read({...original,ink:'#465b87',flare:'#f4f9ff'});
                  if (!stage) data.silver.png=canvas.toDataURL();
                  data.pair=read({...original,ink:'#02d2bc',flare:'#ff970f'});
                  if (!stage) data.pair.png=canvas.toDataURL();
                }
                read(original);
                if (stock.some((v,i)=>pixels[i]!==v)) throw Error('Altered stock ' + name);
                data.sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',stock)),
                  b=>b.toString(16).padStart(2,'0')).join('');
              }
            } finally {
              if (target) target.destroy();
              display.destroy();
            }
          }
          return result;
        }""")
        browser.close()
    if output:
        output.mkdir(exist_ok=True, parents=True)
    for mode, samples in result.items():
        for name, data in samples.items():
            for key in ['silver', 'pair']:
                png = data.get(key, {}).pop('png', None)
                if output and png:
                    (output / f'{name}-{key}.png').write_bytes(base64.b64decode(png.split(',')[1]))
            assert data['gray']['lit'] > 100 and not data['gray']['colored'], (mode, name, data)
            if name not in ('Prism', 'Crown'):
                continue
            # The original spectrum includes magenta. Silver has B >= G >= R.
            # Every tint in the teal/amber ramp, including white glints,
            # has at least one of red or blue below green.
            original, silver, pair = data['original'], data['silver'], data['pair']
            assert original['magenta'] > .05 * original['lit'], (mode, name, data)
            assert silver['colored'] > 1000 and not silver['wrong'], (mode, name, data)
            assert min(pair['teal'], pair['amber']) > .15 * pair['lit'] and not pair['magenta'], (mode, name, data)
        print(f'{mode}: {len(samples)} monochrome and stock recalls passed, Crown and Prism followed both palettes.')
    if output:
        (output / 'measurements.json').write_text(json.dumps(result, indent=2), encoding='utf-8')


if __name__ == '__main__':
    verify(sys.argv[1], Path(sys.argv[2]) if len(sys.argv) > 2 else None)
