"""Check the operator kit as an extracted distribution with no repository dependencies."""
from http.client import HTTPConnection
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from zipfile import ZipFile

from package_operator import PACKAGE, TOOLS
from operator_view import serve


def verify(root):
    with ZipFile(PACKAGE) as kit:
        assert kit.testzip() is None
        kit.extractall(root)
    practice = json.loads((root / "practice.json").read_text(encoding="utf-8"))
    assert practice["simulated"] and len(practice["fixtures"]) >= 2

    def run(name, *args):
        return subprocess.check_output([sys.executable, "-E", "-s", "-S", "scripts/" + name + ".py", *args],
                                       cwd=root, timeout=15)

    for name in TOOLS.split():
        if name not in ("studio_assets", "console_stream", "show_protocols"):
            run(name, "--help")
    clock = dict(version=1,protocol="artnet",source="127.0.0.2",bind="127.0.0.3",rate="29.97df",
                 stream=7,start="00:01:00;02")
    (root / "test-clock.json").write_text(json.dumps(clock),encoding="utf-8")
    assert b"No network access" in run("clock_send","test-clock.json","--frames","10")
    assert b"No MIDI access" in run("clock_send","test-clock.json","--frames","10",
                                     "--midi-port","Test only","--device","14")
    assert len(json.loads(run("idn_monitor","--check","--services"))["serviceMap"]["services"])==2
    run("rdm_watch", "demo", "--output", "practice.jsonl")
    trace = [json.loads(line) for line in (root / "practice.jsonl").read_text(encoding="utf8").splitlines()]
    assert trace[0]["simulated"] and trace[0]["samples"] == 12 and trace[-1]["finished"] == "complete"
    assert sum("error" in row for row in trace) == 2 and trace[-2]["value"] == 523
    for name, target in [
        ("rdm_manage", ["--uid", "7FF0:00000001"]),
        ("rdmnet_manage", ["--device-cid", "00112233445546778899AABBCCDDEEF1", "--endpoint", "5",
                           "--uid", "7FF0:00000005"]),
    ]:
        path = name + ".json"
        run(name, "draft", "practice.json", *target, "--label", "Front wash", "--output", path)
        draft = json.loads(run(name, "review", path))["draft"]
        assert draft["simulated"] and draft["change"] == {"label": "Front wash"}

    with serve(0, root / "dist") as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()

        def read(path, expected, **headers):
            conn = HTTPConnection(*server.server_address, timeout=3)
            try:
                conn.request("GET", path, headers=headers)
                res = conn.getresponse()
                assert res.status == expected, (path, res.status)
                return res.read()
            finally:
                conn.close()

        try:
            assert b"<html" in read("/?panel=coverage", 200)
            read("/", 403, Host="untrusted.example")
            read("/assets/", 404)
            read("/%2e%2e/practice.json", 404)
            read("/scripts/rdm_manage.py", 404)
            precache = read("/studio-precache.js", 200).decode()
            manifest = json.loads(precache.split("=", 1)[1].strip().removesuffix(";"))
            for asset, record in manifest["assets"].items():
                body = (root / "dist" / asset).read_bytes()
                assert len(body) == record["size"], asset
                assert "sha256-" + b64encode(sha256(body).digest()).decode() == record["integrity"], asset
            song = next((root / "dist/assets").glob("nightfall-extended-*.mp3"))
            assert read("/assets/" + song.name, 206, Range="bytes=0-7") == song.read_bytes()[:8]
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    with TemporaryDirectory() as folder:
        verify(Path(folder))
    print("PASS extracted tools, both practice drafts, restricted viewer, assets and audio seeking")
