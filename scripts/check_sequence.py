"""Test Studio's generated read-only sequence component against a Lua 5.4 desk double.
Optional dependency for this offline check only: lupa. No console connection."""
from pathlib import Path
import subprocess

from lupa.lua54 import LuaRuntime

ROOT = Path(__file__).resolve().parents[1]
generator = r"""
import {createJiti} from 'jiti';
const load=createJiti(import.meta.url);
const {sequenceReview}=await load.import('./src/studio/consoleReview.ts');
const {productionNightfall}=await load.import('./src/studio/nightfallRig.ts');
const show=productionNightfall(false,'redrocks');
show.cues[0].name = 'É %d "); Cmd("Go") --';
process.stdout.write(JSON.stringify([sequenceReview(show), show.cues.map(c=>c.name)]));
"""


def main():
    import json
    source, names = json.loads(subprocess.check_output(
        ['node', '--input-type=module', '-e', generator], cwd=ROOT, timeout=30))
    runtime = LuaRuntime(register_eval=False, register_builtins=False)
    run = runtime.execute("""
        return function(code, labels)
          local report, children = {}, {}
          for i,name in ipairs(labels) do
            children[i] = {name=name,GetClass=function() return "Cue" end}
          end
          local env = {string=string,ipairs=ipairs,tostring=tostring,
            SelectedSequence=function()
              if #children==0 then return nil end
              return {Children=function() return children end}
            end,
            Printf=function(...) table.insert(report,string.format(...)) end}
          local plugin = assert(load(code, "sequence", "t", env))()
          plugin()
          return table.concat(report, "\\n")
        end
    """)
    assert len(names) == 32
    assert "32/32, other desk children 0" in run(source, runtime.table_from(names))
    assert "select a sequence" in run(source, runtime.table_from([]))
    missing = run(source, runtime.table_from(["Unrelated", *names[1:]]))
    assert names[0] in missing and "31/32, other desk children 1" in missing
    assert "repeated desk label" in run(source, runtime.table_from([*names, names[0]]))
    assert "out of order" in run(source, runtime.table_from(names[::-1]))
    print("PASS · Lua 5.4 selected sequence double · 32 Nightfall labels, no selection, "
          "missing, extra, duplicate, reordered and escaped label.")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Assertions required")
    main()
