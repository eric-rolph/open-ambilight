"""Bounded OSC TCP framing for the Eos monitor. No hardware I/O here."""

if __package__:
    from .show_protocols import OSC_LIMIT
else:
    from show_protocols import OSC_LIMIT


def check_size(size):
    if not 8 <= size <= OSC_LIMIT or size % 4:
        raise ValueError("Invalid OSC frame length")


def framed(packet, framing):
    """OSC 1.0 int32 size, or OSC 1.1 SLIP with leading and trailing END."""
    check_size(len(packet))
    if framing == "length":
        return len(packet).to_bytes(4, "big") + packet
    if framing == "slip":
        escaped = packet.replace(b"\xdb", b"\xdb\xdd").replace(b"\xc0", b"\xdb\xdc")
        return b"\xc0" + escaped + b"\xc0"
    raise ValueError("Select length or slip")


class OscStream:
    """One decoder per connection. Close the stream on invalid framing."""

    def __init__(self, framing):
        if framing not in ("length", "slip"):
            raise ValueError("Select length or slip")
        self.framing = framing
        self.buffer = bytearray()
        self.escaped = False

    def feed(self, data):
        """Yield complete OSC packets and retain a trailing fragment for the next read."""
        if self.framing == "length":
            self.buffer.extend(data)
            offset = 0
            while len(self.buffer) - offset >= 4:
                size = int.from_bytes(self.buffer[offset : offset + 4], "big")
                check_size(size)
                end = offset + 4 + size
                if end > len(self.buffer):
                    break
                yield bytes(self.buffer[offset + 4 : end])
                offset = end
            del self.buffer[:offset]
            return
        for c in data:
            if self.escaped:
                if c not in (0xDC, 0xDD):
                    raise ValueError("Invalid SLIP escape")
                self.escaped = False
                self.buffer.append(0xC0 if c == 0xDC else 0xDB)
            elif c == 0xDB:
                self.escaped = True
            elif c == 0xC0:
                if self.buffer:
                    check_size(len(self.buffer))
                    yield bytes(self.buffer)
                    self.buffer.clear()
            else:
                self.buffer.append(c)
            if len(self.buffer) > OSC_LIMIT:
                raise ValueError("Oversized SLIP frame")
