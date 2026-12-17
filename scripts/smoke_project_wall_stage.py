"""Compare saved cuts on a real GPU. Run against npm run dev (source modules)."""

import base64
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright


def verify(url, output=None):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        page = browser.new_page(service_workers='block')
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', lambda msg: errors.append(msg.text) if 'GL_INVALID' in msg.text else None)
        shell = url.rstrip('/') + '/stage-wall-check'
        page.route(shell, lambda route: route.fulfill(content_type='text/html', body='<!doctype html>'))
        page.goto(shell)
        result = page.evaluate("""async () => {
          const {RehearsalRenderer} = await import('/src/studio/rehearsalRender.ts');
          const {productionNightfall} = await import('/src/studio/nightfallRig.ts');
          const {createShow, fixture} = await import('/src/studio/presets.ts');
          const {bindWall} = await import('/src/studio/projectWall.ts');
          const {arrange} = await import('/src/walls/score.ts');
          const {pixelDefaults} = await import('/src/studio/pixelLook.ts');
          const {cueAt} = await import('/src/studio/model.ts');
          const renderer = new RehearsalRenderer(960, 540);
          const evidence = {};
          try {
            const custom = createShow('blank');
            custom.fixtures = [-2, -1, 0, 1, 2].map(i =>
              fixture('matrix', i < 0 ? 'wings' : 'truss', .5 + .164*i, .5, .8-.05*Math.abs(i),
                { rotation: 4*i, width: .12, height: .48, ledCount: 512 }));
            custom.beatSha256 = 'a'.repeat(64);
            custom.beatOffset = 0;
            custom.levels.center = 0;
            const cases = {custom, nightfall: productionNightfall(false, 'redrocks')};
            const now = 31.125;
            for (const [name, show] of Object.entries(cases)) {
              const after = structuredClone(show);
              after.wallScore = bindWall(show, {
                format: 'open-ambilight/walls-1', mix: 0, mask: 0, mesh: false,
                scenes: [{...arrange()[0], look: 14, ink:'#ff0c44', flare:'#ff8d00', gain:100}]
              });
              const ref = JSON.stringify([show,after]);
              const compare = (a,b,mode='show') => renderer.pair(a,b,now,'front',true,undefined,mode);
              const image = c => c.toDataURL();
              const first = compare(show,after);
              if (first.source !== (name === 'nightfall' ? 'project + demo' : 'project + fixtures'))
                throw Error(name + ' wrong source ' + first.source);
              const read = c => c.getContext('2d').getImageData(0,0,c.width,c.height).data;
              const a = read(first.before), b = read(first.after);
              let changed = 0;
              for (let i = 0; i < a.length; i+=4)
                if (Math.max(...[0,1,2].map(k=>Math.abs(a[i+k]-b[i+k])))>10) changed++;
              if (changed < 5000) throw Error(name+' only '+changed+' pixels changed');
              const raw = compare(show, after, 'patch');
              if (image(raw.before) !== image(raw.after)) throw Error(name+' changed patch');
              const reverse = compare(after,show);
              if (image(reverse.before) !== image(first.after) || image(reverse.after) !== image(first.before))
                throw Error(name+' retained an earlier frame, preset or camera');
              if (JSON.stringify([show,after]) !== ref) throw Error('show mutation');
              const program = structuredClone(after);
              program.cues[cueAt(program.cues,now)].pixels = {...pixelDefaults};
              const withWall = renderer.render(program,now,'front',true);
              delete program.wallScore;
              if (image(withWall) !== image(renderer.render(program,now,'front',true)))
                throw Error('saved cut covered a programmed matrix');
              evidence[name] = { changed, before: image(first.before), after: image(first.after) };
            }
          } finally { renderer.dispose(); }
          return evidence;
        }""")
        browser.close()
        assert not errors, errors
        for rig, row in result.items():
            if output:
                output.mkdir(exist_ok=True, parents=True)
                for side in ['before', 'after']:
                    (output / f'{rig}-{side}.png').write_bytes(base64.b64decode(row[side].split(',')[1]))
            print(f"{rig} · {row['changed']} pixels changed · patch, program, reverse and immutability passed")


if __name__ == '__main__':
    verify(sys.argv[1], Path(sys.argv[2]) if len(sys.argv) > 2 else None)
