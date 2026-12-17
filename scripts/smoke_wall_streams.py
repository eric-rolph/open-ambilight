"""Local Chrome check for HLS, source replacement and camera release. Requires ffmpeg."""
import sys,threading,tempfile,subprocess,functools
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright,expect
class Media(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin","*")
        return super().end_headers()
    def log_message(self,*args): pass
with tempfile.TemporaryDirectory() as d,sync_playwright() as pw:
    subprocess.run(['ffmpeg','-loglevel','error','-f','lavfi','-i','testsrc2=size=800x400:rate=30','-t','9','-c:v','libx264','-g','30','-preset','ultrafast','-hls_time','1','-hls_list_size','0','-f','hls','test.m3u8'],cwd=d,check=True)
    server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Media,directory=d))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    b=pw.chromium.launch(channel='chrome',headless=True,args=['--mute-audio','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    p=b.new_page(viewport={'width':1360,'height':880})
    errors = []
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.on('console',lambda e:print(e.type,e.text[:300]) if e.type in ['warning','error'] else None)
    p.set_default_timeout(5000)
    base = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5191/'
    p.goto(base.rstrip('/') + '/walls.html?panel=sources')
    p.click('#camera')
    expect(p.locator('#take')).to_be_visible(timeout=22000)
    p.click('#take')
    expect(p.locator('#onair')).to_contain_text('Camera')
    p.evaluate("window.track=document.querySelector('#monitor video').srcObject.getVideoTracks()[0]")
    p.fill('#address','http://127.0.0.1:'+str(server.server_address[1])+'/test.m3u8')
    p.click('#connect button')
    expect(p.locator('#clips button')).to_have_count(2,timeout=22000)
    p.click('#take')
    p.wait_for_function("document.querySelector('#monitor video').currentTime > .5")
    expect(p.locator('#onair')).to_contain_text('hls')
    p.select_option('#layout', 'split')
    p.click('#take')
    expect(p.locator('#onair')).to_contain_text('Side by side')
    expect(p.locator('#clips [data-state=PGM]')).to_have_count(2)
    p.locator('#clips button').last.click()
    p.click('#clear')
    expect(p.locator('#onair')).to_have_text('Generator on wall')
    p.click('#clear')
    assert p.evaluate("window.track.readyState")=="ended"
    assert not errors, errors
    print("HLS, synthetic camera, track teardown passed")
    server.shutdown()
    b.close()
