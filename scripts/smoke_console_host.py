"""Optional host plug-in contract check. Run at project root with Python lupa and npm dependencies.

No console, filesystem export, OSC socket or MA software is used. The mock Lua
globals implement only the object reads and local-file functions the plug-in needs.
"""

import json
import subprocess

from lupa.lua54 import LuaRuntime

reader = subprocess.check_output(
    [
        "node",
        "-e",
        """
      const j = require('jiti').createJiti(process.cwd()+'/check.cjs');
      process.stdout.write(j('./src/studio/consoleHost.ts').hostReader(17));
    """,
    ],
    encoding="utf8",
)

for variant in ("granted", "unavailable", "partial", "invalid", "occupied", "missingCue", "failed"):
    runtime = LuaRuntime()
    runtime.globals().variant = variant
    runtime.execute("""
      Enums={PathType={Library=10}}
      function HostType() return "onPC" end
      function HostSubType() return "Test" end
      function BuildDetails() return {BigVersion="Test revision"} end
      function GetShowFileStatus() return "ShowLoaded" end
      function DataPool() return {Name="Default"} end
      function CurrentExecPage() return {Name="Stage"} end
      function SelectedSequence() return {Name='Sky "青"'} end
      function GetCurrentCue()
        if variant~="missingCue" then return {Name="Start"} end
      end
      function GetDMXUniverse(u, percent)
        assert(u==17 and percent==false)
        if variant=="unavailable" then return nil end
        local bytes={}
        for i=1,512 do bytes[i]=(i-1)%256 end
        if variant=="partial" then bytes[512]=nil end
        if variant=="invalid" then bytes[12]=128.5 end
        return bytes
      end
      function GetPath(p) assert(p==10) return "mock" end
      function GetPathSeparator() return "/" end
      function FileExists(file)
        return variant=="occupied" or file=="mock/OpenAmbilight_U17_1.json"
      end
      function ExportJson(file, data)
        assert(file=="mock/OpenAmbilight_U17_2.json" and not exported)
        exported=data
        return variant~="failed"
      end
      function Printf(s,...) message=string.format(s,...) end
    """)
    runtime.execute(reader)()
    env = runtime.globals()
    if variant == "occupied":
        assert env.exported is None and "no free" in env.message
        continue
    if variant == "failed":
        assert "failed" in env.message
        continue
    row = dict(env.exported)
    assert "saved" in env.message
    assert row["universe"] == 17
    assert bytes.fromhex(row["sequence"]).decode() == 'Sky "青"'
    assert bytes.fromhex(row["currentCue"]).decode() == ("" if variant == "missingCue" else "Start")
    if variant in ("partial", "invalid", "unavailable"):
        assert row["slots"] == ""
    else:
        assert bytes.fromhex(row["slots"]) == bytes(range(256)) * 2
    subprocess.run(
        [
            "node",
            "-e",
            """
          const j=require('jiti').createJiti(process.cwd()+'/check.cjs');
          const row=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
          const parsed=j('./src/studio/consoleHost.ts').readHostObservation(row);
          if(parsed.universe!==17 || parsed.slots.length!==row.slots.length/2) process.exit(1);
        """,
        ],
        input=json.dumps(row),
        encoding="utf8",
        check=True,
    )

patch_reader = subprocess.check_output(
    ["node","-e","""
    const j=require('jiti').createJiti(process.cwd()+'/check.cjs');
    const show=j('./src/studio/nightfallRig.ts').productionNightfall(false,'redrocks');
    process.stdout.write(j('./src/studio/consoleHost.ts').patchReader(show));
    """], encoding="utf8")
env.variant = "patch"
runtime.execute("""
    exported=nil
    function GetDMXUniverse(u, percent)
        assert(u>=1 and u<=101 and percent==false)
        if u==47 then return nil end
        local bytes={}
        for i=1,512 do bytes[i]=(i+u)%256 end
        return bytes
    end
    function ExportJson(file,data)
        assert(file=="mock/OpenAmbilight_Patch_1.json" and not exported)
        exported=data
        return true
    end
""")
runtime.execute(patch_reader)()
patch=dict(env.exported)
assert patch["u47"] == "" and patch["u101"].startswith("6667")
subprocess.run(["node","-e","""
    const j=require('jiti').createJiti(process.cwd()+'/check.cjs');
    const show=j('./src/studio/nightfallRig.ts').productionNightfall(false,'redrocks');
    const {compareDeskPatch,readDeskFile}=j('./src/studio/consoleHost.ts');
    const file=readDeskFile(JSON.parse(require('node:fs').readFileSync(0,'utf8')));
    const result=compareDeskPatch(show,file,0,0.1);
    if(result.expected!==101 || result.compared!==100 || result.rows[46].status!=='Unavailable' ||
        result.rows[100].differences.length<100) process.exit(1);
    """],input=json.dumps(patch),encoding="utf8",check=True)
print("Passed seven single-universe Lua 5.4 cases and 101-universe capture with one missing grant. Simulated host.")
