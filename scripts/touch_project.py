"""Inspect trusted TouchDesigner graphs, revise one visual literal or edit a Studio Table DAT.

Windows only. Requires installed toeexpand/toecollapse. Table operations also need npm dependencies.
Never opens TouchDesigner, evaluates a project or writes to an existing output.
Native expansion precedes member inspection. Only use projects you already trust.
"""

import argparse
import json
import os
import re
import stat
import subprocess
import sys
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

if __package__:
    from .touch_graph import (
        DECIMAL,
        compare_graphs,
        graph_report,
        graph_snapshot,
        revise_literal,
    )
else:
    from touch_graph import (
        DECIMAL,
        compare_graphs,
        graph_report,
        graph_snapshot,
        revise_literal,
    )

ROOT = Path(__file__).resolve().parents[1]
BIN = Path(r"C:\Program Files\Derivative\TouchDesigner\bin")
NODE = b"""DAT:table
comment "Open Ambilight cues"
tile -460 -400 360 180
flags =  viewer 1 parlanguage 0
color 0.26 0.47 0.65
end
"""
MIB = 1024 * 1024
MAX_TABLE = 5 * MIB
CODEC = """
const jiti = require('jiti').createJiti(process.cwd() + '/package.json');
const {decodeTouchDat, encodeTouchDat} = jiti('./src/studio/touchDat.ts');
try {
  const data = require('node:fs').readFileSync(0);
  const tsv = decodeTouchDat(data);
  if (!data.equals(encodeTouchDat(tsv))) throw Error('Use a canonical Studio cue table.');
  console.log(JSON.stringify({cues: data.readUInt32BE(7)-1, columns: data.readUInt32BE(11),
    tsvSHA256: require('node:crypto').createHash('sha256').update(tsv).digest('hex')}));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
"""


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def component(part):
    # Conservative subset of portable TouchDesigner member names. In particular
    # reject path separators, traversal, drive letters, NTFS streams and aliases.
    return (
        bool(re.fullmatch(r"[\w. ()-]{1,180}", part))
        and not part.endswith((" ", "."))
        and not re.fullmatch(
            r"CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]",
            part.split(".")[0].rstrip(),
            re.IGNORECASE,
        )
    )


def ordinary(info):
    return not (
        stat.S_ISLNK(info.st_mode)
        or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    )


def local(path, *, new=False):
    path = Path(path).absolute()
    check(
        not path.drive.startswith("\\\\") and ".." not in path.parts,
        "Use a local path without '..'.",
    )
    for parent in [*reversed(path.parents), path]:
        if parent.name:
            check(component(parent.name), "Use a simple local file name.")
        if parent == path and new:
            check(
                not os.path.lexists(path),
                "Output already exists. Choose a new filename.",
            )
        else:
            info = parent.lstat()
            check(
                ordinary(info), "Do not use a symbolic link, junction or reparse point."
            )
            check(
                stat.S_ISREG(info.st_mode)
                if parent == path
                else stat.S_ISDIR(info.st_mode),
                "Expected a regular local file and existing directory.",
            )
    return path


def read(path, limit):
    info = path.lstat()
    check(
        ordinary(info) and stat.S_ISREG(info.st_mode) and 0 < info.st_size <= limit,
        f"Expected a regular nonempty file within {limit} bytes.",
    )
    data = path.read_bytes()
    check(len(data) == info.st_size, "File size changed while reading.")
    return data


def create(path, data):
    with path.open("xb") as stream:
        stream.write(data)


def run_tool(exe, work, name):
    check(
        name in ("input.toe", "rebuilt.toe", "verify.toe"),
        "Unexpected temporary filename.",
    )
    result = subprocess.run(
        [exe, name],
        check=False,
        cwd=work,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        timeout=180,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if exe.name.lower() == "toeexpand.exe":
        # Installed Windows releases return 1 on expansion success. Require
        # both expected products and a complete manifest check regardless.
        check(
            result.returncode in (0, 1)
            and (work / (name + ".toc")).is_file()
            and (work / (name + ".dir")).is_dir(),
            "toeexpand failed to produce a project tree.",
        )
    else:
        check(result.returncode == 0, "toecollapse failed.")
    return result.returncode


def physical_members(listing):
    # On Windows toeexpand records a second case-variant as "snare.n 2"
    # in the TOC and writes it to "snare.n.2". Keep the TOC verbatim.
    counts = {}
    paths = set()
    for entry in listing:
        match = re.fullmatch(r"(.+) ([1-9][0-9]{0,5})", entry)
        if match:
            key = match[1].casefold()
            check(
                key in counts and counts[key] + 1 == int(match[2]),
                "Invalid TOC occurrence number.",
            )
            counts[key] += 1
            path = match[1] + "." + match[2]
        else:
            check(" " not in entry, "Unsupported TOC member name.")
            check(entry.casefold() not in counts, "Duplicate member.")
            counts[entry.casefold()] = 1
            path = entry
        paths.add(path)
    check(len({p.casefold() for p in paths}) == len(listing), "Ambiguous TOC paths.")
    return paths


def parent_name(value):
    check(
        re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]{0,127}", value)
        and component(value)
        and value.casefold() not in {"local", "sys"},
        "Use a top-level project component name.",
    )
    return value


def inspect_tree(work, name, parent="project1"):
    if parent is not None:
        parent_name(parent)
    check(name in ("input.toe", "verify.toe"), "Unexpected expanded project path.")
    folder = work / (name + ".dir")
    listing = (
        read(work / (name + ".toc"), 8 * MIB)
        .decode("utf-8")
        .replace("\r\n", "\n")
        .removesuffix("\n")
        .split("\n")
    )
    check(0 < len(listing) <= 100000, "Expected 1–100,000 expanded members.")
    check(
        len({x.casefold() for x in listing}) == len(listing),
        "Duplicate or ambiguous member names.",
    )
    for member in listing:
        check(
            len(member) <= 512 and all(component(part) for part in member.split("/")),
            "Unsafe or unsupported project member name.",
        )
    files = {}
    total = 0
    todo = [(folder, "")]
    while todo:
        base, prefix = todo.pop()
        info = base.lstat()
        check(
            ordinary(info) and stat.S_ISDIR(info.st_mode),
            "Unexpected link or non-directory.",
        )
        with os.scandir(base) as it:
            for entry in it:
                member = prefix + entry.name
                check(
                    len(member) <= 512 and component(entry.name),
                    "Unexpected expanded path.",
                )
                info = entry.stat(follow_symlinks=False)
                check(ordinary(info), "Unexpected link in project.")
                if stat.S_ISDIR(info.st_mode):
                    todo.append((Path(entry.path), member + "/"))
                    continue
                # DirEntry.stat does not populate link counts on Windows.
                check(
                    stat.S_ISREG(info.st_mode) and os.lstat(entry.path).st_nlink == 1,
                    "Expected a unique regular member.",
                )
                total += info.st_size
                check(
                    total <= 512 * MIB and len(files) < 100000,
                    "Use a smaller expanded project.",
                )
                digest = sha256()
                with open(entry.path, "rb") as stream:
                    for block in iter(lambda: stream.read(256 * 1024), b""):
                        digest.update(block)
                files[member] = digest.hexdigest()
    check(
        physical_members(listing) == set(files) and ".build" in files,
        "Expanded directory differs from its TOC.",
    )
    if parent is None:  # Whole-project inventory has no insertion target.
        return folder, listing, files
    descriptor = parent + ".n"
    check(
        descriptor in files
        and read(folder / descriptor, MIB).splitlines()[0]
        in (b"COMP:container", b"COMP:base"),
        f"Expected a container or base COMP at /{parent}. Choose a project with --parent NAME.",
    )
    return folder, listing, files


def table_info(data):
    check(0 < len(data) <= MAX_TABLE, "Use a cue table up to 5 MiB.")
    result = subprocess.run(
        ["node", "-e", CODEC],
        check=False,
        cwd=ROOT,
        input=data,
        timeout=45,
        capture_output=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    check(
        result.returncode == 0,
        result.stderr.decode("utf-8", "replace")[:500] or "Cannot read Table DAT.",
    )
    return {**json.loads(result.stdout), "tableSHA256": sha256(data).hexdigest()}


def extract_table(folder, members, parent="project1"):
    dat = parent_name(parent) + "/oa_cues"
    check(
        dat + ".n" in members and dat + ".table" in members,
        f"Missing /{dat} Table DAT.",
    )
    check(
        read(folder / (dat + ".n"), MIB).splitlines()[0] == b"DAT:table",
        "Expected a Table DAT node.",
    )
    return read(folder / (dat + ".table"), MAX_TABLE)


def check_work(work):
    for base in ("rebuilt.toe", "verify.toe"):
        for suffix in ("", ".dir", ".toc"):
            check(
                not os.path.lexists(work / (base + suffix)),
                "Unexpected side files in temporary project directory.",
            )


def insert(work, folder, listing, files, data, parent="project1", *, update=False):
    dat = parent_name(parent) + "/oa_cues"
    key = dat.casefold()
    existing = {
        path
        for path in files
        if path.casefold().startswith((key + ".", key + "/")) or path.casefold() == key
    }
    if update:
        check(
            existing == {dat + ".n", dat + ".table"},
            "Expected a Studio cue node without additional sidecars.",
        )
        check(
            read(folder / (dat + ".n"), MIB) == NODE,
            "Only an original Studio descriptor can be updated.",
        )
        table_info(extract_table(folder, files, parent))
        graph = graph_snapshot(folder, listing, files)
        check(
            not graph.incomplete_wires,
            "Cannot verify all Studio cue table dependencies in this project.",
        )
        check(
            not any(
                source.casefold() == "/" + key
                for n in graph.nodes.values()
                for attr in ("inputs", "extraInputs")
                for source in n[attr].values()
            ),
            "Studio cue table already has a downstream wire.",
        )
        check(
            not any(
                ref.rsplit("/", 1)[-1].casefold() == "oa_cues"
                for n in graph.nodes.values()
                for ref in n["exports"].values()
            ),
            "Existing export references the Studio cue table.",
        )
    else:
        check(not existing, f"A node already uses /{dat}. Choose a clean input copy.")
    check(not (folder / dat).exists(), "Node path already exists.")
    check_work(work)
    additions = (
        {dat + ".table": data} if update else {dat + ".n": NODE, dat + ".table": data}
    )
    if update:
        # Only the temporary expanded copy is changed, never the source .toe.
        revised = listing
        (folder / (dat + ".table")).write_bytes(data)
    else:
        at = (
            max(
                i
                for i, path in enumerate(listing)
                if path.startswith((parent + ".", parent + "/"))
            )
            + 1
        )
        revised = listing[:at] + list(additions) + listing[at:]
        (folder / parent).mkdir(exist_ok=True)
        for name, payload in additions.items():
            create(folder / name, payload)
    create(work / "rebuilt.toe.toc", ("\n".join(revised) + "\n").encode())
    folder.rename(work / "rebuilt.toe.dir")
    return revised, {
        **files,
        **{name: sha256(payload).hexdigest() for name, payload in additions.items()},
    }


def local_dependency(folder, value):
    # Only stat regular files under the selected local project. No file reads,
    # absolute paths, remote locations, environment expansion or reparse points.
    parts = value.split("/")
    if parts[0] == ".":
        parts = parts[1:]
    if not parts or len(value) > 512 or not all(component(part) for part in parts):
        return "unverified"
    path = folder
    try:
        for i, part in enumerate(parts):
            path = path / part
            info = path.lstat()
            if not ordinary(info) or (
                i < len(parts) - 1 and not stat.S_ISDIR(info.st_mode)
            ):
                return "unverified"
        return "present" if stat.S_ISREG(info.st_mode) else "unverified"
    except FileNotFoundError:
        return "missing"
    except OSError:
        return "unverified"


def inspect_project(project, tools, asset_folder=None):
    check(os.name == "nt", "Use installed Windows TouchDesigner tools.")
    expand = local(tools / "toeexpand.exe")
    with TemporaryDirectory(prefix="oa-graph-") as temp:
        work = Path(temp)
        create(local(work / "input.toe", new=True), project)
        run_tool(expand, work, "input.toe")
        return graph_snapshot(
            *inspect_tree(work, "input.toe", None),
            asset_check=(lambda value: local_dependency(asset_folder, value))
            if asset_folder
            else None,
        )


def rebuild(work, tools, listing, expected, codes, parent):
    codes.append(run_tool(local(tools / "toecollapse.exe"), work, "rebuilt.toe"))
    rebuilt = read(work / "rebuilt.toe", 128 * MIB)
    for name in ("verify.toe", "verify.toe.toc", "verify.toe.dir"):
        check(not os.path.lexists(work / name), "Unexpected verification path.")
    create(work / "verify.toe", rebuilt)
    codes.append(run_tool(local(tools / "toeexpand.exe"), work, "verify.toe"))
    checked, order, hashes = inspect_tree(work, "verify.toe", parent)
    check(
        listing == order and expected == hashes,
        "Re-expanded project members differ. No output written.",
    )
    return rebuilt, checked, hashes


def edit_visual(project, tools, field, expected_record=None):
    check(os.name == "nt", "Use installed Windows TouchDesigner tools.")
    expand = local(tools / "toeexpand.exe")
    with TemporaryDirectory(prefix="oa-visual-") as temp:
        work = Path(temp)
        create(local(work / "input.toe", new=True), project)
        codes = [run_tool(expand, work, "input.toe")]
        folder, listing, files = inspect_tree(work, "input.toe", None)
        check_work(work)
        before = graph_snapshot(folder, listing, files)
        name, data = revise_literal(before, folder, listing, *field, expected_record)
        (folder / name).write_bytes(data)
        expected = {**files, name: sha256(data).hexdigest()}
        folder.rename(work / "rebuilt.toe.dir")
        (work / "input.toe.toc").rename(work / "rebuilt.toe.toc")
        result, checked, hashes = rebuild(work, tools, listing, expected, codes, None)
        after = graph_snapshot(checked, listing, hashes)
        report = compare_graphs(
            before, after, sha256(project).hexdigest(), sha256(result).hexdigest()
        )
        path, key, value = field
        check(
            report["counts"] == {"parameters": 1}
            and before.summary == after.summary
            and before.warnings == after.warnings
            and after.nodes[path]["literals"].get(key, (None,))[-1] == value,
            "Rebuilt graph did not retain the intended single literal change.",
        )
        report.update(
            operation="set-literal",
            toolExitCodes=codes,
            otherMembersPreserved=True,
            orderVerified=True,
        )
        return report, result


def process(project, table, tools, parent="project1", *, update=False):
    check(not update or table is not None, "Supply a replacement table for --update.")
    dat = parent_name(parent) + "/oa_cues"
    check(os.name == "nt", "Use installed Windows TouchDesigner tools.")
    expand = local(tools / "toeexpand.exe")
    info = table_info(table) if table is not None else None
    with TemporaryDirectory(prefix="oa-toe-") as temp:
        work = Path(temp)
        local(work / "input.toe", new=True)
        create(work / "input.toe", project)
        codes = [run_tool(expand, work, "input.toe")]
        folder, listing, files = inspect_tree(work, "input.toe", parent)
        report = {
            "schema": "open-ambilight/touch-project/1",
            "node": "/" + dat,
            "inputSHA256": sha256(project).hexdigest(),
            "originalMembers": len(files),
            "toolExitCodes": codes,
            "applicationOpened": False,
            "runtimeVerified": False,
        }
        if table is None:
            data = extract_table(folder, files, parent)
            return {**report, "operation": "extract", **table_info(data)}, None, data
        revised, expected = insert(
            work, folder, listing, files, table, parent, update=update
        )
        rebuilt, checked, hashes = rebuild(
            work, tools, revised, expected, codes, parent
        )
        data = extract_table(checked, hashes, parent)
        check(data == table, "Re-expanded Table DAT differs. No output written.")
        report.update(
            operation="update" if update else "rebuild",
            originalMembersPreserved=files == hashes if update else True,
            otherMembersPreserved=True,
            members=len(hashes),
            added=[] if update else [dat + ".n", dat + ".table"],
            replaced=[dat + ".table"] if update else [],
            orderVerified=True,
            outputSHA256=sha256(rebuilt).hexdigest(),
            **info,
        )
        return report, rebuilt, data


def read_plan(filename, project):
    """Bind one Studio edit to the supplied project before running any native tools."""
    check(filename.suffix.lower() == ".json", "Choose a Studio edit plan JSON.")
    raw = read(local(filename), 16 * 1024)

    def unique(pairs):
        item = dict(pairs)
        check(len(item) == len(pairs), "Duplicate edit plan key.")
        return item

    try:
        plan = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    except (RecursionError, json.JSONDecodeError) as exc:
        raise ValueError("Invalid edit plan JSON.") from exc
    keys = {"schema", "inputSHA256", "operator", "parameter", "value", "recordSHA256"}
    check(
        isinstance(plan, dict)
        and plan.keys() == keys
        and all(isinstance(v, str) for v in plan.values())
        and plan["schema"] == "open-ambilight/touch-literal/1",
        "Expected a single Studio visual edit plan.",
    )
    check(
        plan["inputSHA256"] == sha256(project).hexdigest(),
        "Edit plan does not match this project. Choose the original file.",
    )
    path, key, value = plan["operator"], plan["parameter"], plan["value"]
    check(
        path.startswith("/")
        and len(path) <= 513
        and all(component(p) for p in path[1:].split("/"))
        and re.fullmatch("[A-Za-z_][A-Za-z_0-9]{0,127}", key)
        and DECIMAL.fullmatch(value)
        and re.fullmatch("[0-9a-f]{64}", plan["recordSHA256"]),
        "Invalid edit plan target, decimal or record fingerprint.",
    )
    return (path, key, value), plan["recordSHA256"], sha256(raw).hexdigest()


def main(argv=None):
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "--trusted",
        action="store_true",
        required=True,
        help="Confirm trusted local inputs",
    )
    cli.add_argument("project", type=Path)
    cli.add_argument(
        "table",
        type=Path,
        nargs="?",
        help="Studio .table to insert into a fresh project copy",
    )
    cli.add_argument("--out", type=Path, help="New rebuilt .toe")
    cli.add_argument("--plan", type=Path, help="Studio single-field edit plan JSON")
    cli.add_argument(
        "--set-literal",
        nargs=3,
        metavar=("OPERATOR", "FIELD", "VALUE"),
        help="Revise one supported saved visual decimal in a new copy",
    )
    cli.add_argument(
        "--expect-record", help="Require a specific parameter record SHA-256"
    )
    cli.add_argument(
        "--update",
        action="store_true",
        help="Replace only the existing Studio DAT in a new copy",
    )
    cli.add_argument(
        "--inventory",
        action="store_true",
        help="Report operator and connection inventory",
    )
    cli.add_argument(
        "--check-files",
        action="store_true",
        help="Check simple file, fontfile and externaltox references relative to each trusted project",
    )
    cli.add_argument(
        "--compare",
        type=Path,
        help="Check a second trusted .toe for graph and member changes",
    )
    cli.add_argument(
        "--parent",
        default="project1",
        help="Top-level base or container COMP name (default project1)",
    )
    cli.add_argument(
        "--extract", type=Path, help="New .table from the selected component's oa_cues"
    )
    cli.add_argument("--report", type=Path, help="New JSON report (default stdout)")
    cli.add_argument("--bin", type=Path, default=BIN)
    args = cli.parse_args(argv)
    try:
        graph = args.inventory or args.compare is not None
        check(
            graph or not args.check_files,
            "Use --check-files only with --inventory or --compare.",
        )
        check(
            args.set_literal or args.expect_record is None,
            "--expect-record requires --set-literal.",
        )
        if args.set_literal or args.plan:
            check(
                args.out
                and not (args.set_literal and args.plan)
                and not graph
                and not any((args.table, args.update, args.extract))
                and args.parent == "project1",
                "Use --plan or --set-literal with --out and no table operations.",
            )
            check(
                args.expect_record is None
                or re.fullmatch("[0-9a-f]{64}", args.expect_record),
                "Use a SHA-256 from the inventory.",
            )
        elif graph:
            check(
                not (args.inventory and args.compare)
                and not any((args.table, args.out, args.extract, args.update)),
                "Use --inventory or --compare independently of table operations.",
            )
        else:
            check(
                bool(args.table) == bool(args.out)
                and (args.out or args.extract)
                and (not args.update or args.table),
                "Supply a .table with --out or read an existing node with --extract.",
            )
        check(args.project.suffix.lower() == ".toe", "Choose a trusted .toe project.")
        paths = [(args.out, ".toe"), (args.extract, ".table"), (args.report, ".json")]
        for dest, extension in paths:
            if dest:
                check(
                    dest.suffix.lower() == extension,
                    "Expected output extension " + extension,
                )
                local(dest, new=True)
        table = None
        if args.table:
            check(args.table.suffix.lower() == ".table", "Choose a Studio .table.")
            table = read(local(args.table), MAX_TABLE)
        project = read(local(args.project), 128 * MIB)
        if args.set_literal or args.plan:
            field, expected, plan_hash = (
                read_plan(args.plan, project)
                if args.plan
                else (args.set_literal, args.expect_record, None)
            )
            report, output = edit_visual(project, args.bin, field, expected)
            if plan_hash is not None:
                report["planSHA256"] = plan_hash
        elif graph:
            if args.compare:
                check(
                    args.compare.suffix.lower() == ".toe",
                    "Choose a returned .toe project.",
                )
                returned = read(local(args.compare), 128 * MIB)
            before = inspect_project(
                project,
                args.bin,
                args.project.absolute().parent if args.check_files else None,
            )
            if args.compare:
                report = compare_graphs(
                    before,
                    inspect_project(
                        returned,
                        args.bin,
                        args.compare.absolute().parent if args.check_files else None,
                    ),
                    sha256(project).hexdigest(),
                    sha256(returned).hexdigest(),
                )
            else:
                report = graph_report(before, sha256(project).hexdigest())
        else:
            report, output, data = process(
                project, table, args.bin, args.parent, update=args.update
            )
        if args.out:
            create(local(args.out, new=True), output)
        if args.extract:
            create(local(args.extract, new=True), data)
        encoded = json.dumps(report, indent=None if args.inventory else 2) + "\n"
        if args.report:
            create(local(args.report, new=True), encoded.encode())
        else:
            print(encoded, end="")
        if args.check_files and any(
            report[key]["localDependencies"]["missing"]
            for key in ("summary", "returnedSummary")
            if key in report
        ):
            return 1
        return 1 if args.compare and report["differences"] else 0
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        print("TouchDesigner check failed:", exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
