"""Paste into an Execute DAT. Enable Frame Start and Exit only.
Create sibling operators oa_source (CHOP, channel level) and oa_out (OSC Out DAT).
Set oa_out to Messaging (UDP), 127.0.0.1, port 9000, Shared Connection off.
Start the local Show monitor listener and enable Preview OSC in Signals first.
"""
import math
from time import monotonic

SOURCE = "oa_source"
CHANNEL = "level"
OUTPUT = "oa_out"
PATH = "/open-ambilight/preview/level"
_last = None
_sent_at = 0.0


def _sender():
    dest = op(OUTPUT)
    if dest is None:
        return None
    p = dest.par
    if not p.active.eval() or p.shared.eval():
        return None
    if p.address.eval() != "127.0.0.1" or p.port.eval() not in (9000, "9000"):
        return None
    menu, index = p.protocol.menuNames, p.protocol.menuIndex
    if not 0 <= index < len(menu) or menu[index] != "msging":
        return None
    return dest


def _level():
    try:
        source = op(SOURCE)
        channel = source[CHANNEL] if source is not None else None
        if channel is None:
            return None
        value = float(channel.eval())
    except (AttributeError, IndexError, KeyError, TypeError, ValueError, OverflowError, RuntimeError):
        return None
    return min(1.0, max(0.0, value)) if math.isfinite(value) else None


def _send(dest, value):
    dest.sendOSC(PATH, [float(value)], asBundle=False, use64BitPrecision=False)


def onFrameStart(frame):
    global _last, _sent_at
    dest = _sender()
    if dest is None:
        _last = None
        return
    level = _level()
    if level is None:
        # Release once, then let the preview input expire until the source returns.
        if _last is not None:
            _send(dest, 0.0)
        _last = None
        return
    now = monotonic()
    if level != _last or now - _sent_at >= 0.1:
        _send(dest, level)
        _last, _sent_at = level, now


def onExit():
    global _last
    if _last is not None:
        dest = _sender()
        if dest is not None:
            _send(dest, 0.0)
        _last = None
