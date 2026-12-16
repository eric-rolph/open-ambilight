"""Join Director trials only when the music, rig, baseline and sample times agree."""
import argparse
import json
from pathlib import Path


def join(reports):
    combined = dict(protocol=1, sources=[], cases=[], failed=0)
    fields = ("id", "digest", "wavSha256", "mapHash", "fixtures", "request", "duration", "moments", "brief")
    for index, report in enumerate(reports):
        if report.get("protocol") != 1 or not report["cases"]:
            raise ValueError("Expected a complete revision 1 trial.")
        cases = report["cases"]
        keys = [c["id"] for c in cases]
        if len(keys) != len(set(keys)) or (index and keys != [c["id"] for c in combined["cases"]]):
            raise ValueError("Trial cases differ or repeat.")
        combined["sources"].append(dict(revision=report["revision"], changed=report.get("changed", [])))
        for i, case in enumerate(cases):
            if not index:
                combined["cases"].append(dict(case, candidates=[]))
            target = combined["cases"][i]
            if any(case[k] != target[k] for k in fields):
                raise ValueError(f"Changed input or rig for {case['id']}.")
            baseline = case["candidates"][0]
            if baseline["id"] != "baseline" or "error" in baseline or not baseline.get("frames"):
                raise ValueError("Missing or failed baseline.")
            prior = target["candidates"]
            if index and any(baseline[k] != prior[0][k] for k in ("metrics", "concept", "frames", "adaptation")):
                raise ValueError(f"Baseline drift for {case['id']}.")
            times = [f["time"] for f in baseline["frames"]]
            for result in case["candidates"][int(index > 0):]:
                if any(result["id"] == r["id"] for r in prior):
                    raise ValueError("Duplicate model trial. Keep repetitions separate.")
                if "error" in result:
                    combined["failed"] += 1
                    if result.get("frames"):
                        raise ValueError("Failed draft should not have frames.")
                elif [f["time"] for f in result["frames"]] != times:
                    raise ValueError("Sampling times differ.")
                prior.append(dict(result, source=index))
    if not combined["cases"]:
        raise ValueError("No trials.")
    return combined


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("trials", type=Path, nargs="+")
    args = parser.parse_args()
    merged = join(json.loads(t.read_text(encoding="utf-8")) for t in args.trials)
    with args.output.open("x", encoding="utf-8") as f:
        json.dump(merged, f, separators=(",", ":"), allow_nan=False)
    print(len(merged["cases"]), "cases,", merged["failed"], "failed candidates retained.")
