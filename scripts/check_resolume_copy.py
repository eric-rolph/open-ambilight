"""Independently verify a Resolume column rename against the original AVC.

python scripts/check_resolume_copy.py original.avc copy.avc --deck 1 --labels "First light" "Glass strings"

Deck numbers start at one. Optional labels specify the first N columns in numeric
order. All remaining columns must then be unchanged. Without --labels, permit
any rename in the chosen deck. This reads XML only and never opens linked files.
"""

import argparse
from collections import Counter
import json
from pathlib import Path
import re
from xml.parsers import expat


MAX_SIZE = 32 * 1024 * 1024
ATTR = re.compile(rb"""\s+([^\s=/>]+)\s*=\s*(["'])(.*?)\2""", re.S)


def _reject(*_):
    raise ValueError("Document types and custom entities are unsupported.")


def _literal(data, start, field):
    """Expat gives the opening tag's byte position, including any BOM."""
    match = re.compile(rb"<[^\s/>]+").match(data, start)
    if match:
        for _ in range(256):
            match = ATTR.match(data, match.end())
            if not match:
                break
            if match[1] == field:
                return match.span(3)
    raise ValueError("Cannot isolate an original column attribute.")


def inspect(data, deck):
    if not 0 < len(data) <= MAX_SIZE or b"\0" in data:
        raise ValueError("Use UTF-8 XML up to 32 MiB.")
    data.decode("utf-8")
    parser = expat.ParserCreate("UTF-8")
    parser.StartDoctypeDeclHandler = parser.EntityDeclHandler = _reject
    path = []
    counts = Counter()
    fields = {}
    active = None
    decks = set()
    current = None
    column = None

    def start(tag, attrs):
        nonlocal active, current, column
        counts[tag] += 1
        counts["attributes"] += len(attrs)
        path.append(tag)
        if len(path) > 256:
            raise ValueError("Excessive XML nesting.")
        if len(path) == 1:
            if tag != "Composition":
                raise ValueError("Expected a Resolume composition.")
            active = int(attrs["currentDeckIndex"]) + 1
        if path == ["Composition", "Deck"]:
            current = int(attrs["deckIndex"]) + 1
            if current in decks:
                raise ValueError("Duplicate deck number.")
            decks.add(current)

        role = None
        if path == ["Composition", "Deck", "ColumnAttributes"]:
            counts["deck_columns"] += 1
            if current == deck:
                column = int(attrs["index"]) + 1
                role = "deck"
        if path in (["Composition", "Deck", "Column"], ["Composition", "Column"]):
            if len(path) == 3:
                counts["deck_columns"] += 1
            column = int(attrs["columnIndex"]) + 1
        if attrs.get("name") == "Name":
            if path == ["Composition", "Deck", "Column", "Params", "Param"] and current == deck:
                role = "deck"
            if path == ["Composition", "Column", "Params", "Param"] and active == deck:
                role = "active"
        if role:
            key = (role, column)
            if key in fields or column < 1:
                raise ValueError("Ambiguous column labels.")
            attr = "name" if tag == "ColumnAttributes" else "value"
            begin, end = _literal(data, parser.CurrentByteIndex, attr.encode())
            fields[key] = (begin, end, attrs[attr])

    parser.StartElementHandler = start
    parser.EndElementHandler = lambda tag: path.pop()
    parser.Parse(data, True)
    if deck not in decks or not fields:
        raise ValueError("No editable columns found on the requested deck.")
    for (role, n), (_, _, label) in fields.items():
        if role == "active" and (("deck", n) not in fields or fields["deck", n][2] != label):
            raise ValueError(f"Active column {n} disagrees with its deck.")
    return fields, counts


def check(original, edited, deck=1, labels=None):
    before, counts = inspect(original, deck)
    after, _ = inspect(edited, deck)
    if list(before) != list(after):
        raise ValueError("Column identities or order changed.")
    numbers = sorted(n for role, n in before if role == "deck")
    if labels is not None:
        if len(labels) > len(numbers):
            raise ValueError("More expected names than columns.")
        expected = dict(zip(numbers, labels))
        for n in numbers:
            if after["deck", n][2] != expected.get(n, before["deck", n][2]):
                raise ValueError(f"Unexpected label on column {n}.")

    # Exact slices, independent of XML serialization. Also covers comments,
    # formatting, thumbnails, media links and any unknown vendor extensions.
    old = new = changed_bytes = 0
    changes = Counter()
    for key, (start, end, name) in before.items():
        left, right, renamed = after[key]
        if original[old:start] != edited[new:left]:
            raise ValueError("Non-label bytes changed before a column field.")
        if name != renamed:
            if not renamed.strip() or len(renamed) > 256 or any(ord(c) < 32 for c in renamed):
                raise ValueError("Invalid edited column name.")
            changes[key[0]] += 1
            changed_bytes += end - start
        elif original[start:end] != edited[left:right]:
            raise ValueError("An unchanged label was re-encoded.")
        old, new = end, right
    if original[old:] != edited[new:]:
        raise ValueError("Non-label bytes changed after the last column.")
    return {
        "decks": counts["Deck"], "layers": counts["Layer"], "columns": counts["deck_columns"],
        "renamed_columns": changes["deck"], "renamed_active_aliases": changes["active"],
        "clips": counts["Clip"], "video_sources": counts["VideoSource"],
        "file_refs": counts["AudioFile"] + counts["VideoFile"], "thumbnails": counts["EmbeddedThumbnail"],
        "unchanged_attributes": counts["attributes"] - sum(changes.values()),
        "unchanged_source_bytes": len(original) - changed_bytes,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("original", type=Path)
    parser.add_argument("copy", type=Path)
    parser.add_argument("--deck", type=int, default=1)
    parser.add_argument("--labels", nargs="+")
    args = parser.parse_args()
    try:
        with args.original.open("rb") as original, args.copy.open("rb") as copy:
            print(json.dumps(check(original.read(MAX_SIZE + 1), copy.read(MAX_SIZE + 1),
                                   args.deck, args.labels)))
    except (ValueError, KeyError, OSError, expat.ExpatError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
