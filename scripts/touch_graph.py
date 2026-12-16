"""Static inventory of verified, expanded TouchDesigner members.

Only operator paths, field names and numeric layout data are displayed. Never
deserialize storage dictionaries or evaluate scripts or parameter expressions.
"""

import json
import re
from collections import Counter
from dataclasses import dataclass
from decimal import Decimal
from hashlib import sha256


@dataclass
class Graph:
    nodes: dict
    files: dict
    order: list
    summary: dict
    warnings: list
    incomplete_wires: bool


# Restrict writes to observed plain scalar fields on built-in visual operators.
# Never infer that e.g. a numeric menu item, device address or DAT is editable.
VISUAL_FIELDS = {
    "TOP:constant": {"colorr", "colorg", "colorb", "alpha"},
    "TOP:text": {
        "fontcolorr",
        "fontcolorg",
        "fontcolorb",
        "bgcolorr",
        "bgcolorg",
        "bgcolorb",
        "bgalpha",
    },
    "TOP:displace": {"displaceweight1", "displaceweight2"},
    "MAT:phong": {"diffr", "diffg", "diffb", "specr", "specg", "specb"},
}
DECIMAL = re.compile(r"-?(?:0|[1-9][0-9]?)(?:\.[0-9]{1,12})?")


def literal_allowed(node, key, value):
    if key not in VISUAL_FIELDS.get(node["type"], ()) or node["exports"]:
        return False
    if not DECIMAL.fullmatch(value):
        return False
    low = -1 if node["type"] == "TOP:displace" else 0
    return low <= Decimal(value) <= 1


def parameters(lines, custom, warn, literals=None, asset=None):
    # Retain flag words exactly as serialized. Multiline quoted values can
    # contain lines resembling new parameters, so split only outside quotes.
    if len(lines) < 2 or lines[0] != "?" or lines[-1] != "?":
        warn("unrecognized parameter envelope")
        return {}
    pattern = (
        r"(-?\d{1,12})\s+([a-zA-Z_]\w*(?::[a-zA-Z_]\w*)?)(?:\s|$)"
        if custom
        else r"([a-zA-Z_]\w*)\s+(-?\d{1,12})(?:\s|$)"
    )
    result = {}
    pending = []
    quoted = False
    for index, line in enumerate(lines[1:-1], start=1):
        pending.append(line)
        if '"' in line:
            escaped = False
            for ch in line:
                if ch == '"' and not escaped:
                    quoted = not quoted
                escaped = ch == "\\" and not escaped
        if quoted:
            continue
        record = "\n".join(pending)
        pending.clear()
        if custom and record.startswith("pages "):
            continue
        match = re.match(pattern, record)
        if not match:
            warn("unrecognized parameter record")
            continue
        name, flags = match.groups()[::-1] if custom else match.groups()
        if name in result or len(name) > 128:
            warn("repeated or oversized parameter name")
            continue
        result[name] = (int(flags), sha256(record.encode()).hexdigest())
        if not custom and asset and name in ("file", "fontfile", "externaltox"):
            # No evaluation, environment expansion, network access or fallback
            # to another serialized parameter mode. Only simple flag-zero values.
            plain = re.fullmatch(
                r'\w+[ \t]+0[ \t]+(?:"([^"\\\r\n]*)"|([^ \t"\\\r\n]+))[ \t]*', record
            )
            value = (
                next((s for s in plain.groups() if s is not None), None)
                if plain
                else None
            )
            if value != "":
                asset(name, value)
        if literals is not None and not custom and flags == "0":
            scalar = re.fullmatch(r"\w+[ \t]+0[ \t]+([^ \t\r\n]+)[ \t]*", record)
            if scalar and DECIMAL.fullmatch(scalar[1]):
                literals[name] = (index, scalar.start(1), scalar.end(1), scalar[1])
    if pending:
        warn("unterminated parameter value")
    return result


def revise_literal(graph, folder, listing, path, key, value, expected=None):
    """Return the one verified member and revised bytes. Paths come only from the verified manifest."""
    node = graph.nodes.get(path)
    if not node or graph.incomplete_wires or key not in node["literals"]:
        raise ValueError(
            "Choose a supported literal on an unambiguous visual operator."
        )
    index, start, end, prior = node["literals"][key]
    if not literal_allowed(node, key, prior) or not literal_allowed(node, key, value):
        raise ValueError("Choose a visual literal within its supported decimal range.")
    if Decimal(prior) == Decimal(value):
        raise ValueError("Choose a different value.")
    flags, digest = node["parameters"][key]
    if flags or (expected is not None and expected != digest):
        raise ValueError("The selected field has changed. Review a fresh inventory.")
    logical = path[1:] + ".parm"
    matches = [
        name
        for name in listing
        if name.partition(" ")[0].casefold() == logical.casefold()
    ]
    if matches != [logical]:
        raise ValueError("Cannot revise a case-ambiguous parameter file.")
    raw = (folder / logical).read_bytes()
    if sha256(raw).hexdigest() != node["hashes"]["parm"]:
        raise ValueError("Source member changed.")
    lines = raw.split(b"\n")
    row = lines[index]
    if (
        row[start:end] != prior.encode("ascii")
        or sha256(row.removesuffix(b"\r")).hexdigest() != digest
    ):
        raise ValueError("Source parameter changed.")
    lines[index] = row[:start] + value.encode("ascii") + row[end:]
    return logical, b"\n".join(lines)


def source_path(path, ref):
    if len(ref) > 512 or not re.fullmatch(
        r"(?:\.\./)*(?:\./)?[a-zA-Z_]\w*(?:/[a-zA-Z_]\w*)*", ref
    ):
        return None
    parts = path.strip("/").split("/")[:-1]
    for segment in ref.split("/"):
        if segment == "..":
            if not parts:
                return None
            parts.pop()
        elif segment != ".":
            parts.append(segment)
    return "/" + "/".join(parts)


def descriptor(path, lines, warn):
    kind = (
        lines[0]
        if lines and re.fullmatch(r"[A-Z]{2,12}:[\w-]{1,128}", lines[0])
        else "unknown"
    )
    if kind.partition(":")[0] not in {
        "DAT",
        "TOP",
        "CHOP",
        "COMP",
        "SOP",
        "POP",
        "MAT",
    }:
        warn("unrecognized operator family")
    if not lines or lines[-1] != "end":
        warn("unrecognized operator envelope")
    tile, inputs, extras, exports = None, {}, {}, {}
    block = None
    export_quote = False
    for line in lines[1:]:
        text = line.strip()
        if not text:
            continue
        if block:
            if text == "}":
                if export_quote:
                    warn("unterminated export list")
                    export_quote = False
                block = None
            elif text == "{":
                continue
            elif block == "exports":
                # Multiple exports may form a quoted, newline-separated list.
                if text.startswith('"') and not export_quote:
                    export_quote = True
                    text = text[1:]
                if text.endswith('"') and export_quote:
                    export_quote = False
                    text = text[:-1]
                # './foo' can refer to a child. Preserve each reference as written.
                if source_path(path, text) is None:
                    warn("unrecognized export reference")
                else:
                    exports[len(exports)] = text
            elif not (block == "extrainputs" and text == "data"):
                target = extras if block == "extrainputs" else inputs
                match = re.fullmatch(r"(\d{1,6})\s+(\S+)", text)
                source = source_path(path, match[2]) if match else None
                if source is None or int(match[1]) in target:
                    warn("unrecognized input wire")
                else:
                    target[int(match[1])] = source
            continue
        key = text.split(None, 1)[0]
        if text in ("inputs", "exports", "extrainputs"):
            block = text
        elif key == "tile":
            if re.fullmatch(r"tile(?:\s+-?\d{1,10}){4}", text):
                tile = list(map(int, text.split()[1:]))
            else:
                warn("unrecognized tile layout")
        elif key not in {
            "v",
            "view",
            "dock",
            "tags",
            "flags",
            "comment",
            "color",
            "dict",
            "idict",
            "end",
        }:
            warn("unrecognized operator field")
    if block:
        warn("unterminated wire block")
    return {
        "type": kind,
        "tile": tile,
        "inputs": inputs,
        "extraInputs": extras,
        "exports": exports,
    }


def graph_snapshot(folder, listing, files, asset_check=None):
    """Use logical, case-sensitive names even when Windows wrote .n.2 files."""
    nodes, records, opaque = {}, {}, {}
    warnings = Counter()
    dependencies = []
    examples = []

    recognized = set()
    total = 0
    for item in listing:
        member, _, suffix = item.partition(" ")
        physical = member + ("." + suffix if suffix else "")
        if member in records:
            raise ValueError("Duplicate logical member in graph.")
        records[member] = (physical, files[physical])
    for member, (physical, digest) in records.items():
        name, _, ext = member.rpartition(".")
        if ext not in ("n", "parm", "cparm"):
            continue
        path = "/" + name
        if ext != "n" and name and name + ".n" not in records:
            warnings["parameter file without operator"] += 1
            continue
        if path not in nodes:
            nodes[path] = {
                "type": "ROOT" if not name else "unknown",
                "inputs": {},
                "extraInputs": {},
                "exports": {},
                "tile": None,
                "parameters": {},
                "literals": {},
                "customParameters": {},
                "hashes": {},
            }
        node = nodes[path]
        node["hashes"][ext] = digest
        recognized.add(member)
        native = folder / physical
        if native.stat().st_size > 8 * 1024 * 1024:
            warnings["oversized graph member kept opaque"] += 1
            continue
        data = native.read_bytes()
        if sha256(data).hexdigest() != digest:
            raise ValueError("Graph changed while reading.")
        try:
            lines = (
                data.decode("utf-8")
                .replace("\r\n", "\n")
                .removesuffix("\n")
                .split("\n")
            )
        except UnicodeError:
            warnings["non-UTF-8 graph member kept opaque"] += 1
            continue

        def warn(reason):
            warnings[reason] += 1

        if ext == "n":
            node.update(descriptor(path, lines, warn))
            total += sum(
                len(node[field]) for field in ("inputs", "extraInputs", "exports")
            )
        else:
            field = "parameters" if ext == "parm" else "customParameters"
            node[field] = parameters(
                lines,
                ext == "cparm",
                warn,
                node["literals"],
                (
                    lambda name, value, owner=path: dependencies.append(
                        (owner, name, value)
                    )
                )
                if asset_check
                else None,
            )
            total += len(node[field])
        if total > 500000:
            raise ValueError(
                "Over 500,000 wire and parameter records. Split the project."
            )
    for key, (_, digest) in records.items():
        if key not in recognized:
            opaque[key] = digest
    families = Counter(
        n["type"].partition(":")[0] for path, n in nodes.items() if path != "/"
    )
    if not families:
        raise ValueError("No operator descriptors in this project.")
    incomplete = bool(warnings)
    # A missing descriptor below a cloned COMP can be supplied at cook time.
    # An expression is never proof the source exists. Keep all unresolved
    # links in the totals and distinguish their context for operator review.
    missing = 0
    for node in nodes.values():
        for field in ("inputs", "extraInputs"):
            for src in node[field].values():
                if src in nodes:
                    continue
                missing += 1
                parent = src.rpartition("/")[0]
                while parent:
                    ancestor = nodes.get(parent)
                    if ancestor and ancestor["type"].startswith("COMP:"):
                        if "clone" in ancestor["parameters"]:
                            warnings[
                                "unresolved input paths under a COMP with a clone parameter"
                            ] += 1
                            break
                        if "externaltox" in ancestor["parameters"]:
                            warnings[
                                "unresolved input paths under a COMP with externaltox"
                            ] += 1
                            break
                    parent = parent.rpartition("/")[0]
                else:
                    warnings[
                        "unresolved input paths without a clone or externaltox ancestor"
                    ] += 1
    summary = {
        "operators": sum(families.values()),
        "families": dict(sorted(families.items())),
        "members": len(files),
        "opaqueMembers": len(opaque),
        "unresolvedInputs": missing,
        "connections": sum(
            len(n["inputs"]) + len(n["extraInputs"]) for n in nodes.values()
        ),
        "exportReferences": sum(len(n["exports"]) for n in nodes.values()),
        "parameters": sum(len(n["parameters"]) for n in nodes.values()),
        "customParameters": sum(len(n["customParameters"]) for n in nodes.values()),
    }
    if asset_check:
        assets = Counter()
        for path, name, value in dependencies:
            # Output destinations may legitimately be absent before a run.
            # Classify only observed reader fields after parsing all descriptors.
            kind = nodes[path]["type"]
            reader = (
                name == "externaltox"
                and kind.startswith("COMP:")
                or name == "fontfile"
                and kind in ("COMP:text", "TOP:text", "SOP:font")
                or name == "file"
                and kind
                in (
                    "TOP:moviefilein",
                    "TOP:pointfilein",
                    "CHOP:audiofilein",
                    "SOP:filein",
                    "DAT:filein",
                    "SOP:font",
                )
            )
            state = asset_check(value) if reader and value is not None else "unverified"
            assets[state] += 1
            if state == "missing" and len(examples) < 5:
                examples.append(f"{path} · {name} · missing local dependency"[:212])
        summary["localDependencies"] = {
            key: assets[key] for key in ("present", "missing", "unverified")
        }
        if assets["missing"]:
            warnings["missing project-relative file references"] = assets["missing"]
        if assets["unverified"]:
            warnings[
                "dynamic, non-local or unclassified file references require review"
            ] = assets["unverified"]
    return Graph(
        nodes,
        opaque,
        list(records),
        summary,
        [f"{n} {msg}" for msg, n in sorted(warnings.items())] + examples,
        incomplete,
    )


def graph_report(graph, digest):
    # Size the human-readable inventory separately from complete comparison.
    operators, remaining = [], 8 * 1024 * 1024
    warnings = list(graph.warnings)
    for path, node in sorted(graph.nodes.items()):
        if path == "/":
            continue
        row = {
            "path": path,
            "type": node["type"],
            "tile": node["tile"],
            "exports": list(node["exports"].values()),
        }
        if not graph.incomplete_wires:
            names = [
                name
                for name, (_, _, _, value) in node["literals"].items()
                if literal_allowed(node, name, value)
            ]
            if names:
                row["editableLiterals"] = names
        for field in ("inputs", "extraInputs"):
            row[field] = [
                {"index": i, "source": src} for i, src in sorted(node[field].items())
            ]
        for field in ("parameters", "customParameters"):
            row[field] = [
                {"name": name, "flags": flags, "sha256": h}
                for name, (flags, h) in node[field].items()
            ]
        remaining -= len(json.dumps(row)) + 1
        if remaining < 0:
            warnings.append(
                "Inventory display capped at 8 MiB. Summary and comparison include all operators."
            )
            break
        operators.append(row)
    return {
        "schema": "open-ambilight/touch-graph/1",
        "inputSHA256": digest,
        "summary": graph.summary,
        "operators": operators,
        "warnings": warnings,
        "applicationOpened": False,
        "runtimeVerified": False,
    }


def compare_graphs(before, after, original_hash, returned_hash):
    counts, issues = Counter(), []

    def issue(kind, message):
        counts[kind] += 1
        if len(issues) < 100:
            issues.append(message[:240])

    def delta(a, b, category, label):
        for key in sorted(a.keys() | b.keys()):
            if a.get(key) != b.get(key):
                action = (
                    "added"
                    if key not in a
                    else "removed"
                    if key not in b
                    else "changed"
                )
                issue(category, f"{label} {key} · {action}")

    for path in sorted(before.nodes.keys() | after.nodes.keys()):
        a, b = before.nodes.get(path), after.nodes.get(path)
        if not a or not b:
            issue(
                "operators",
                path + (" · added operator" if b else " · removed operator"),
            )
            continue
        if a["hashes"].get("n") != b["hashes"].get("n"):
            prior = sum(counts.values())
            if a["type"] != b["type"]:
                issue("types", f"{path} · {a['type']} → {b['type']}")
            if a["tile"] != b["tile"]:
                issue("layouts", path + " · tile changed")
            for field, label in (
                ("inputs", "input"),
                ("extraInputs", "extra input"),
                ("exports", "export"),
            ):
                delta(a[field], b[field], "inputs", path + " · " + label)
            if prior == sum(counts.values()):
                issue(
                    "metadata", f"{path} · operator metadata or opaque fields changed"
                )
        for key, name, ext in (
            ("parameters", "parameter", "parm"),
            ("customParameters", "custom parameter", "cparm"),
        ):
            if a["hashes"].get(ext) == b["hashes"].get(ext):
                continue
            delta(a[key], b[key], key, path + " · " + name)
            if a[key] == b[key]:
                issue("metadata", f"{path} · {name} metadata or opaque fields changed")
    for name in sorted(before.files.keys() | after.files.keys()):
        if before.files.get(name) != after.files.get(name):
            # Do not expose filenames, media paths or opaque member data.
            action = (
                "added"
                if name not in before.files
                else "removed"
                if name not in after.files
                else "changed"
            )
            owner = "/" + name.rpartition(".")[0]
            label = (
                owner if owner in before.nodes or owner in after.nodes else "Project"
            )
            issue(
                "opaque",
                f"{label} · opaque member {sha256(name.encode()).hexdigest()[:12]} {action}",
            )
    if before.order != after.order:
        shared = set(before.order) & set(after.order)
        if [k for k in before.order if k in shared] != [
            k for k in after.order if k in shared
        ]:
            issue("order", "Shared project members changed order")
    warnings = [
        f"{tag} · {w}"
        for tag, graph in (("Original", before), ("Return", after))
        for w in graph.warnings
    ]
    return {
        "schema": "open-ambilight/touch-graph-comparison/1",
        "inputSHA256": original_hash,
        "returnedSHA256": returned_hash,
        "summary": before.summary,
        "returnedSummary": after.summary,
        "identical": original_hash == returned_hash,
        "differences": sum(counts.values()),
        "counts": dict(counts),
        "issues": issues,
        "warnings": warnings[:50],
        "applicationOpened": False,
        "runtimeVerified": False,
    }
