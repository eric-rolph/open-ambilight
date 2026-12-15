"""Build Open Ambilight's original Max 9 companion using only stock objects."""

import json
from pathlib import Path

DEST = Path(__file__).resolve().parents[1] / "public" / "extras" / "Interaction.maxpat"
LEVEL = "/open-ambilight/preview/level"


def rgba(hex_color):
    return [round(v / 255, 5) for v in bytes.fromhex(hex_color)] + [1.0]


def build():
    boxes, lines = {}, []

    def box(name, kind, rect, ins, outs, face=None, **attributes):
        obj = dict(id=name, maxclass=kind, numinlets=ins, numoutlets=len(outs),
                   patching_rect=rect, **attributes)
        if outs:
            obj.update(outlettype=outs)
        if face:
            obj.update(presentation=1, presentation_rect=face)
        assert name not in boxes
        boxes[name] = obj

    def node(name, text, x, y, ins=1, outs=("",), width=None):
        box(name, "newobj", [x, y, width or max(44, 17 + 7 * len(text)), 23], ins, outs, text=text)

    def wire(source, dest, outlet=0, inlet=0):
        lines.append(dict(source=[source, outlet], destination=[dest, inlet]))

    def chain(*names):
        for a, b in zip(names, names[1:]):
            wire(a, b)

    def label(text, x, y, width, size=13, color="AEBBD3", bold=False):
        # Presentation copy sits outside the signal graph in edit mode.
        face = [x, y, width, size * 1.6 + 6]
        box("label-" + str(len(boxes)), "comment", [x, y+1130, *face[2:]], 1, [], face,
            fontsize=size, text=text, textcolor=rgba(color), fontface=int(bold))

    def switch(name, title, active, x, y, face, accent="6BE7C1"):
        box(name, "textbutton", [x, y, 128, 28], 1, ["", "", "int"], face,
            mode=int(bool(active)), text=title, texton=active or title,
            fontsize=13, fontface=1, rounded=7, bgcolor=rgba("2A354B"),
            bgoncolor=rgba("176752" if active else "434C5C"), textcolor=rgba("F5F7FD"), textoncolor=rgba("F5F7FD"), gradient=0)

    def slider(name, x, y, face, display=False):
        box(name, "slider", [x, y, 130, 20], 1, [""], face, size=1.0,
            floatoutput=1, orientation=1, ignoreclick=int(display),
            bgcolor=rgba("303B52"), elementcolor=rgba("6BE7C1" if display else "C0A3FF"))

    label("OPEN AMBILIGHT     /     INTERACTION", 24, 16, 470, 12, "6BE7C1", True)
    label("Glass keys", 22, 42, 420, 26, "F6F8FF", True)
    label("Play a key or enable MIDI. The latest note leads.", 24, 91, 566)
    switch("release", "Release", "", 830, 65, [584, 40, 138, 42], "FFCA98")
    box("keys", "kslider", [24, 64, 336, 53], 2, ["int", "int"], [26, 131, 696, 109],
        mode=2, range=48, offset=36, whitekeycolor=rgba("E5E9FA"),
        blackkeycolor=rgba("1A2339"), selectioncolor=rgba("6BE7C1"))
    label("Gesture", 24, 258, 100, 14, "E5E9FA", True)
    slider("indicator", 852, 442, [130, 260, 592, 20], display=True)
    switch("midi", "Enable MIDI", "MIDI on", 654, 80, [26, 309, 184, 41])
    label("MIDI notes on all enabled Max ports and channels", 231, 317, 500)
    switch("osc", "Send preview", "Sending preview", 805, 525, [26, 365, 184, 41])
    label("OSC   /   127.0.0.1   /   UDP 9000   /   preview level", 231, 373, 500)
    label("Sound level", 24, 435, 185, 14, "E5E9FA", True)
    slider("volume", 522, 722, [232, 435, 490, 26])
    label("Starts muted. Select your audio output and enable DSP in Max, then raise the level.", 24, 478, 705)
    label("Single voice    /    8 s hold limit    /    Local preview only", 24, 516, 695, 12, "9DABD4")

    # Keep touch keys and each MIDI channel in disjoint ownership ranges.
    node("touch-id", "+ 128", 24, 138, 2, ["int"])
    node("touch-event", "pack i i", 24, 175, 2)
    chain("keys", "touch-id", "touch-event")
    wire("keys", "touch-event", 1, 1)
    node("notes", "notein", 424, 60, 1, ["int", "int", "int"])
    node("midi-id", "expr $i1 + 128 * ($i2 + 1)", 424, 137, 2)
    node("midi-event", "pack i i", 424, 175, 2)
    chain("notes", "midi-id", "midi-event")
    wire("notes", "midi-id", 2, 1)
    wire("notes", "midi-event", 1, 1)
    node("midi-gate", "gate 1 0", 423, 213, 2)
    wire("midi-event", "midi-gate", 0, 1)
    node("input-order", "t i b", 650, 140, 1, ["int", "bang"])
    chain("midi", "input-order", "midi-gate")
    node("event", "unpack i i", 24, 247, 1, ["int", "int"])
    wire("touch-event", "event")
    wire("midi-gate", "event")
    node("store", "t i i", 393, 281, 1, ["int", "int"])
    node("priority", "if $i2 > 0 || $i1 == $i3 then $i1", 24, 316, 3)
    node("velocity", "i 0", 395, 353, 2, ["int"])
    wire("event", "store", 1)
    wire("store", "velocity", 1, 1)
    wire("store", "priority", 0, 1)
    node("owner", "t b i i", 24, 355, 1, ["bang", "int", "int"])
    chain("event", "priority", "owner", "velocity")
    wire("owner", "priority", 2, 2)
    node("pitch", "% 128", 24, 397, 2, ["int"])
    wire("owner", "pitch", 1)
    node("register", "clip 36 84", 24, 435, 3, ["int"])
    node("frequency", "mtof", 24, 472)
    node("glide", "pack 0. 24", 24, 507, 2)
    node("pitch-line", "line~ 220.", 24, 542, 2, ["signal", "bang"])
    chain("pitch", "register", "frequency", "glide", "pitch-line")

    # Maximum held time also covers a disconnected MIDI controller.
    node("timeout", "delay 8000", 690, 218, 2, ["bang"])
    node("reset", "t 0", 816, 251, 1, ["int"])
    node("bounded", "clip 0 127", 395, 392, 3, ["int"])
    node("normalized", "/ 127.", 395, 430, 2, ["float"])
    node("route", "t f f f f", 395, 469, 1, ["float"]*4)
    chain("velocity", "bounded", "normalized", "route")
    wire("input-order", "reset", 1)
    wire("release", "reset")
    chain("timeout", "reset", "bounded")
    wire("route", "indicator", 3)

    # Store the level before starting metro, whose first bang is immediate.
    node("held", "f 0.", 840, 714, 2, ["float"])
    wire("route", "held", 2, 1)
    node("down", "> 0.", 648, 505, 2, ["int"])
    node("edge", "t i i", 648, 543, 1, ["int", "int"])
    node("clock", "metro 100", 725, 651, 2, ["bang"])
    node("key-state", "sel 0 1", 649, 590, 1, ["bang", "bang", ""])
    node("stop", "t b stop", 622, 643, 1, ["bang", ""])
    wire("route", "down", 1)
    chain("down", "edge", "key-state", "stop", "held")
    wire("stop", "timeout", 1)
    wire("edge", "clock", 1)
    wire("clock", "held")
    wire("key-state", "timeout", 1)
    node("open", "t i i", 805, 569, 1, ["int", "int"])
    node("off", "sel 0", 895, 618, 1, ["bang", ""])
    node("zero", "t 0.", 895, 660, 1, ["float"])
    node("closing", "closebang", 1010, 618, 1, ["bang"])
    wire("closing", "zero")
    node("gate", "gate 1 0", 802, 765, 2)
    node("address", "prepend " + LEVEL, 755, 811)
    node("local", "udpsend 127.0.0.1 9000", 755, 854, 1, [])
    chain("osc", "open", "gate", "address", "local")
    wire("open", "off", 1)
    wire("off", "zero")
    wire("zero", "gate", 0, 1)
    wire("held", "gate", 0, 1)

    # A three-partial voice with a velocity-sensitive upper shimmer.
    node("envelope", "pack 0. 60", 397, 562, 2)
    node("amp-line", "line~ 0.", 397, 605, 2, ["signal", "bang"])
    chain("route", "envelope", "amp-line")
    for index, ratio in enumerate((1, 2.007, 3.012)):
        x = 24 + 126 * index
        harmonic, osc = f"ratio-{index}", f"partial-{index}"
        node(harmonic, f"*~ {ratio:.3f}", x, 590, 2, ["signal"])
        node(osc, "cycle~", x, 633, 2, ["signal"])
        chain("pitch-line", harmonic, osc)
    node("bell", "*~ 0.32", 150, 678, 2, ["signal"])
    node("glass", "*~ 0.16", 276, 678, 2, ["signal"])
    node("bright", "*~", 154, 728, 2, ["signal"])
    chain("partial-1", "bell", "bright")
    chain("partial-2", "glass", "bright")
    wire("amp-line", "bright", 0, 1)
    node("voice", "*~", 24, 779, 2, ["signal"])
    wire("bright", "voice")
    wire("partial-0", "voice")
    wire("amp-line", "voice", 0, 1)
    node("limit", "* 0.10", 522, 774, 2, ["float"])
    node("fade", "pack 0. 85", 522, 818, 2)
    node("gain", "line~ 0.", 522, 856, 2, ["signal", "bang"])
    chain("volume", "limit", "fade", "gain")
    node("master", "*~", 24, 903, 2, ["signal"])
    node("speakers", "dac~ 1 2", 24, 954, 2, [])
    chain("voice", "master", "speakers")
    wire("master", "speakers", 0, 1)
    wire("gain", "master", 0, 1)
    node("init", "loadmess 0", 514, 22)
    for dest in ["volume", "midi", "osc"]:
        wire("init", dest)

    return {"patcher": dict(fileversion=1, appversion=dict(major=9, minor=0, revision=8,
                            architecture="x64", modernui=1), classnamespace="box",
                            rect=[105, 92, 754, 570], openinpresentation=1, default_fontsize=12.0,
                            default_fontname="Arial", bgcolor=rgba("131B2C"), autosave=0,
                            boxes=[dict(box=b) for b in boxes.values()],
                            lines=[dict(patchline=conn) for conn in lines])}


def contents():
    return json.dumps(build(), ensure_ascii=False, indent=2) + "\n"


if __name__ == "__main__":
    DEST.parent.mkdir(exist_ok=True, parents=True)
    DEST.write_text(contents(), encoding="utf8", newline="\n")
