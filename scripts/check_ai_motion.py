'''Rehearse motion drafts using an installed loopback model and the real Studio planner.'''
import argparse
import json
import re
import time
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
import ai_director
import model_routes

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("site")
parser.add_argument("--model",required=True)
parser.add_argument("--provider",default="lmstudio")
args = parser.parse_args()
if urlsplit(args.site).hostname not in ("127.0.0.1","localhost"):
    parser.error("Use a Studio build on loopback.")
base = args.site.rstrip("/")+"/"
origin = "http://127.0.0.1:5191/"
routes = model_routes.RouteBook()
connection = {"choices":[{"provider":args.provider,"model":args.model}],"allowCloud":False}
if args.model not in routes.configure({"action":"discover",**connection})["models"]:
    parser.error("Select an installed local model.")
selection = routes.configure({"action":"select",**connection})
assert selection["choices"][0]["local"]
results = []


def model(route):
    headers = {"Access-Control-Allow-Origin":origin.rstrip("/"),"Access-Control-Allow-Methods":"POST",
               "Access-Control-Allow-Headers":"content-type,x-studio-input"}
    if route.request.method == "OPTIONS":
        route.fulfill(status=204,headers=headers)
        return
    try:
        data = route.request.post_data_json
        assert data["task"]=="plan" and "Motion cue " in data["context"]
        started = time.perf_counter()
        assert data["context"].count("Motion cue ") == 1
        assert len(data["context"]) <= 1000 and "night-amphitheatre-" not in data["context"]
        reply=routes.request({"route":selection["route"],"input":data},ai_director.direct,ai_director.ModelError)
        assert not reply["fallback"] and reply["used"] == selection["choices"][0]
        results.append((data["brief"],reply["result"]["commands"]))
        print(results[-1],len(data["context"]),"chars",round(time.perf_counter()-started,2),"s",flush=True)
        route.fulfill(json=reply["result"],headers=headers)
    except Exception as exc:
        print("Planner failed",str(exc),flush=True)
        route.fulfill(json={"error":"The local planner rejected this request."},headers=headers,status=400)


def rehearse(page):
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.route_web_socket('**/*',lambda ws:errors.append(ws.url))
    page.set_default_timeout(16000)
    if origin!=base:
        page.route(origin+"**",lambda r:r.fulfill(response=r.fetch(url=base+r.request.url[len(origin):],max_redirects=0)))
    page.route("http://127.0.0.1:5193/api/direct",model)
    page.goto(origin,wait_until="domcontentloaded")
    q=page.locator
    expect(q('#status')).to_contain_text('400 fixtures')
    def export():
        with page.expect_download() as download:
            page.keyboard.press("Control+s")
        return json.loads(download.value.path().read_bytes())

    original = export()
    page.keyboard.press("Control+k")
    q("#sa-motion summary").click()

    def ask(words,pattern):
        q('#sm-prompt').fill(words)
        q('#sm-ai').click()
        page.wait_for_function("""() => {
          const status = document.querySelector('#sm-status')
          return status.classList.contains('sa-failed') || status.textContent.startsWith('Draft ·')
        }""", timeout=68000)
        assert not errors, errors
        expect(q('#sm-status')).to_contain_text("Draft ·",timeout=500)
        expect(q('#sa-lines')).to_have_value(re.compile(pattern,re.S),timeout=2000)

    ask("a little wider",r'^cue 1 layer 2 path widen (5|8|10)%$')
    q('#sa-cue').select_option("6")
    q('#sm-layer').select_option("1")
    q('#sm-key').select_option("2")
    ask("softer",r'.*\ncue 7 layer 2 phrase key 3 level (75|80|85|90|95)%$')
    expect(q('#sm-status')).to_contain_text('Draft · key 3 level')
    expect(q('#sm-field')).to_have_value('level')
    ask("at 0.75",r'.*\ncue 7 layer 2 phrase key 3 at 0\.75$')
    expect(q("#sa-review-area")).to_contain_text("0.75 beats")
    assert not page.evaluate("localStorage.getItem('open-ambilight-studio-6')")
    q('#sa-apply').click()
    expect(q('#dialog')).to_be_hidden()
    show = export()
    old = original["cues"][6]["layers"][1]["choreography"]["keys"]
    new = show["cues"][6]["layers"][1]["choreography"]["keys"]
    assert old[:2]+old[3:] == new[:2]+new[3:]
    assert show["fixtures"] == original["fixtures"]
    key=show["cues"][6]["layers"][1]["choreography"]["keys"][2]
    assert key["level"]<1 and key["at"]==.75 and key["zoom"]==8
    assert show["cues"][6]["layers"][1]["program"]["fields"]["choreography"]=="assistant"
    q('#undo').click()
    assert export() == original
    assert len(results)==3 and not errors, errors
    print("PASS three model decisions, combined review, apply and undo.",args.model)


try:
    with sync_playwright() as pw:
        b=pw.chromium.launch(channel="chrome",headless=True,args=["--mute-audio"])
        page=b.new_page(viewport={"width":1440,"height":920},reduced_motion="reduce",service_workers="block")
        try:
            rehearse(page)
        except Exception:
            print(page.locator('#sa-motion').inner_text()[-500:])
            raise
        finally:
            b.close()
finally:
    routes.clear()
