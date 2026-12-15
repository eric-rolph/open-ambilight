/** Offline inspection. No sockets, raw packet retention in reports or replay. */
export const CAPTURE_BYTES = 16 * 1024 * 1024;
export const DATA_LOSS_MS = 2500;
const bytesText = new TextDecoder();
const ip = (p: Uint8Array, off: number) => p.subarray(off, off + 4).join('.');
function word(p: Uint8Array, start: number, count: number) {
  const part = p.subarray(start, start + count),
    end = part.indexOf(0);
  return bytesText
    .decode(end < 0 ? part : part.subarray(0, end))
    .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim();
}
type PortStatus = { address: number; sacn: boolean; transmitting: boolean; merging: boolean; short: boolean };
type NodeReply = {
  ip: string;
  from: string;
  name: string;
  report: string;
  bind: number;
  ports: PortStatus[];
  at: number;
};
type Listing = {
  from: string;
  cid: string;
  name: string;
  page: number;
  lastPage: number;
  universes: number[];
  at: number;
};
type Data = {
  protocol: 'artnet' | 'sacn';
  id: string;
  from: string;
  to: string;
  universe: number;
  name: string;
  sequence: number;
  sync: number;
  priority?: number;
  terminated: boolean;
  forced: boolean;
  slots: number;
};
export type Stream = Data & {
  first: number;
  last: number;
  packets: number;
  shortest: number;
  discontinuities: number;
  maxGap: number;
  syncRequests: number;
  unresolved: number;
  syncAfterLast?: boolean;
  syncLast?: number;
  syncMaxDelay: number;
  stale: boolean;
};
export type LightingCapture = {
  duration: number;
  packets: number;
  ignored: number;
  invalid: number;
  preview: number;
  unsupported: number;
  streams: Stream[];
  nodes: NodeReply[];
  discovery: Listing[];
  artSync: number;
  sacnSync: number;
  outOfOrder: number;
};

/** Classic PCAP or PCAPNG enhanced packets. Interpret link layer before touching transport data. */
function readRecords(file: ArrayBuffer, visit: (frame: Uint8Array, ms: number, link: number) => void) {
  const view = new DataView(file),
    n = file.byteLength;
  if (n > CAPTURE_BYTES) throw Error('Use a capture of 16 MiB or less.');
  if (n < 24) throw Error('The capture is too short. Choose PCAP or PCAPNG.');
  const magic = view.getUint32(0);
  let le = magic === 0xd4c3b2a1 || magic === 0x4d3cb2a1;
  const u32 = (i: number) => view.getUint32(i, le),
    u16 = (i: number) => view.getUint16(i, le);
  function check(ok: boolean) {
    if (!ok) throw Error('Invalid or truncated capture. Export a complete PCAP or PCAPNG file.');
  }
  function link(type: number) {
    if (type !== 1 && type !== 101) throw Error('Use an Ethernet or raw IP capture.');
    return type;
  }
  if (magic === 0x0a0d0d0a) {
    const devices: { link: number; ms: number }[] = [];
    for (let at = 0; at < n;) {
      check(at + 12 <= n);
      if (view.getUint32(at) === magic) {
        le = view.getUint32(at + 8) === 0x4d3c2b1a;
        check(u32(at + 8) === 0x1a2b3c4d);
        devices.length = 0;
      }
      const type = u32(at),
        size = u32(at + 4),
        end = at + size - 4;
      check(size >= 12 && size % 4 === 0 && end + 4 <= n && u32(end) === size);
      if (type === magic) check(size >= 28 && u16(at + 12) === 1);
      if (type === 1) {
        check(size >= 20 && devices.length < 256);
        const device = { link: link(u16(at + 8)), ms: 0.001 };
        for (let ptr = at + 16; ptr < end;) {
          check(ptr + 4 <= end);
          const key = u16(ptr),
            len = u16(ptr + 2);
          check(ptr + 4 + len <= end);
          if (!key) break;
          if (key === 9) {
            check(len === 1);
            const res = view.getUint8(ptr + 4);
            device.ms = 1000 / (res & 128 ? 2 : 10) ** (res & 127);
          }
          ptr += 4 + Math.ceil(len / 4) * 4;
        }
        devices.push(device);
      } else if (type === 6) {
        check(size >= 32);
        const device = devices[u32(at + 8)],
          len = u32(at + 20);
        check(!!device && at + 28 + len <= end && u32(at + 24) >= len);
        visit(
          new Uint8Array(file, at + 28, len),
          (u32(at + 12) * 2 ** 32 + u32(at + 16)) * device.ms,
          device.link,
        );
      } else if (type === 2 || type === 3)
        throw Error('Export PCAPNG with enhanced packets or choose classic PCAP.');
      at = end + 4;
    }
    return;
  }
  const nano = u32(0) === 0xa1b23c4d;
  if (u32(0) !== 0xa1b2c3d4 && !nano) throw Error('Choose an uncompressed PCAP or PCAPNG file.');
  const type = link(u32(20) & 65535);
  for (let at = 24; at < n;) {
    check(at + 16 <= n);
    const len = u32(at + 8),
      fraction = u32(at + 4);
    check(at + 16 + len <= n && len <= u32(at + 12) && fraction < (nano ? 1e9 : 1e6));
    visit(new Uint8Array(file, at + 16, len), u32(at) * 1000 + fraction / (nano ? 1e6 : 1e3), type);
    at += 16 + len;
  }
}

/** The optional lab observer borrows only validated data slots from the local file. */
export type CaptureObserver = (event: Readonly<Data>, ms: number, slots: Uint8Array) => void;
export function readLightingCapture(file: ArrayBuffer, observe?: CaptureObserver): LightingCapture {
  const streams = new Map<string, Stream>(),
    nodes = new Map<string, NodeReply>(),
    discovery = new Map<string, Listing>();
  const waiting = new Map<string, Set<Stream>>();
  const report: LightingCapture = {
    duration: 0,
    packets: 0,
    ignored: 0,
    invalid: 0,
    preview: 0,
    unsupported: 0,
    streams: [],
    nodes: [],
    discovery: [],
    artSync: 0,
    sacnSync: 0,
    outOfOrder: 0,
  };
  let start: number | undefined;
  // Art-Net 4, ArtSync. A node starts asynchronous and returns to that
  // state four seconds after its last ArtSync. Keep this per source/route.
  const artClocks = new Map<string, number>();
  // No subnet mask in a capture. Recognize only byte-aligned directed
  // broadcasts covering this receiver and the limited broadcast address.
  function broadcastKeys(to: string) {
    const [a, b, c] = to.split('.');
    return ['255.255.255.255', a + '.255.255.255', a + '.' + b + '.255.255', a + '.' + b + '.' + c + '.255'];
  }
  const requiresSync = new WeakSet<Stream>();
  const keySync = (s: Data) =>
    s.protocol === 'artnet' ? 'a' + s.from : 's' + s.from + '/' + s.id + '/' + s.sync;
  function sync(key: string, t: number, to: string) {
    const pending = waiting.get(key);
    if (!pending) return;
    for (const stream of pending) {
      // The data and sync groups differ for multicast sACN. An unrelated
      // unicast recipient cannot release the stream waiting on this one.
      if (
        to !== stream.to &&
        (stream.protocol === 'artnet'
          ? !broadcastKeys(stream.to).includes(to)
          : to !== '239.255.' + (stream.sync >> 8) + '.' + (stream.sync & 255))
      )
        continue;
      stream.syncLast = t;
      stream.syncAfterLast = true;
      stream.syncMaxDelay = Math.max(stream.syncMaxDelay, t - stream.last);
      pending.delete(stream);
    }
    if (!pending.size) waiting.delete(key);
  }
  function data(event: Data, t: number, slots: Uint8Array) {
    if (!event.terminated) observe?.(event, t, slots);
    const key = [event.protocol, event.to, event.universe, event.id].join('/');
    const prev = streams.get(key),
      art = event.protocol === 'artnet';
    const stream: Stream = prev ?? {
      ...event,
      first: t,
      last: t,
      packets: 0,
      shortest: event.slots,
      discontinuities: 0,
      maxGap: 0,
      syncRequests: 0,
      unresolved: 0,
      syncMaxDelay: 0,
      stale: false,
    };
    if (prev) {
      const oldSync = keySync(prev);
      const pending = waiting.get(oldSync);
      pending?.delete(prev);
      if (pending && !pending.size) waiting.delete(oldSync);
      const elapsed = t - prev.last;
      stream.maxGap = Math.max(elapsed, prev.maxGap);
      if (
        !prev.terminated &&
        (!art || (prev.sequence && event.sequence)) &&
        event.sequence !== ((prev.sequence + 1) % 256 || (art ? 1 : 0))
      )
        stream.discontinuities++;
      if (requiresSync.has(prev) && !prev.syncAfterLast) stream.unresolved++;
      Object.assign(stream, event, { last: t });
    }
    stream.packets++;
    if (!event.terminated) stream.shortest = Math.min(stream.shortest || event.slots, event.slots);
    stream.syncAfterLast = undefined;
    requiresSync.delete(stream);
    if (!event.terminated && (art || event.sync)) {
      if (
        event.sync ||
        (art &&
          t -
            Math.max(
              artClocks.get(event.from + '/' + event.to) ?? -Infinity,
              ...broadcastKeys(event.to).map((to) => artClocks.get(event.from + '/' + to) ?? -Infinity),
            ) <
            4000)
      ) {
        stream.syncRequests++;
        requiresSync.add(stream);
      }
      const syncKey = keySync(event);
      if (!waiting.has(syncKey)) waiting.set(syncKey, new Set());
      waiting.get(syncKey)!.add(stream);
    }
    streams.set(key, stream);
  }
  function read(frame: Uint8Array, t: number, link: number) {
    const view = new DataView(frame.buffer, frame.byteOffset, frame.length);
    let offset = 0;
    if (link === 1) {
      if (frame.length < 14) return 'ignored';
      offset = 14;
      let type = view.getUint16(12);
      while (type === 0x8100 || type === 0x88a8) {
        if (offset + 4 > frame.length) return 'ignored';
        type = view.getUint16(offset + 2);
        offset += 4;
      }
      if (type !== 0x800) return 'ignored';
    }
    if (offset + 20 > frame.length || frame[offset] >> 4 !== 4 || frame[offset + 9] !== 17) return 'ignored';
    const header = (frame[offset] & 15) * 4,
      udp = offset + header;
    if (header < 20 || udp + 8 > frame.length || view.getUint16(offset + 6) & 0x3fff) return 'ignored';
    const port = view.getUint16(udp + 2);
    if (port !== 6454 && port !== 5568) return 'ignored';
    const size = view.getUint16(udp + 4);
    if (size < 8 || udp + size > frame.length || header + size !== view.getUint16(offset + 2))
      return 'invalid';
    const from = ip(frame, offset + 12),
      to = ip(frame, offset + 16),
      raw = frame.subarray(udp + 8, udp + size);
    const n = raw.length,
      d = new DataView(raw.buffer, raw.byteOffset, n);
    if (port === 6454) {
      if (n < 10 || word(raw, 0, 8) !== 'Art-Net' || raw[7]) return 'invalid';
      const op = d.getUint16(8, true);
      if (op === 0x2100) {
        if (n < 194 || d.getUint16(172) > 4) return 'invalid';
        const ports: PortStatus[] = [];
        for (let i = 0; i < d.getUint16(172); i++) {
          if (!(raw[174 + i] & 128)) continue;
          const status = raw[182 + i];
          ports.push({
            address: ((raw[18] & 127) << 8) | ((raw[19] & 15) << 4) | (raw[190 + i] & 15),
            sacn: !!(status & 1),
            transmitting: !!(status & 128),
            merging: !!(status & 8),
            short: !!(status & 4),
          });
        }
        const node = {
          ip: ip(raw, 10),
          from,
          name: word(raw, 44, 64) || word(raw, 26, 18),
          report: word(raw, 108, 64),
          bind: raw[211] || 1,
          ports,
          at: t,
        };
        nodes.set(node.ip + '/' + node.bind, node);
        return;
      }
      if (n < 12 || d.getUint16(10) < 14) return 'invalid';
      if (op === 0x5200) {
        if (n !== 14) return 'invalid';
        report.artSync++;
        artClocks.set(from + '/' + to, t);
        sync('a' + from, t, to);
        return;
      }
      if (op !== 0x5000) return 'unsupported';
      if (n < 20 || n > 530 || n % 2 || d.getUint16(16) !== n - 18 || raw[15] > 127) return 'invalid';
      data(
        {
          protocol: 'artnet',
          from,
          to,
          id: from,
          name: from,
          universe: d.getUint16(14, true),
          sequence: raw[12],
          sync: 0,
          forced: false,
          slots: n - 18,
          terminated: false,
        },
        t,
        raw.subarray(18),
      );
      return;
    }
    const pdu = (i: number) => d.getUint16(i) === (0x7000 | (n - i));
    if (
      n < 49 ||
      n > 1144 ||
      d.getUint32(0) !== 0x00100000 ||
      word(raw, 4, 12) !== 'ASC-E1.17' ||
      raw[13] ||
      raw[14] ||
      raw[15] ||
      !pdu(16) ||
      !pdu(38)
    )
      return 'invalid';
    const cid = Array.from(raw.subarray(22, 38), (v) => v.toString(16).padStart(2, '0')).join('');
    const type = d.getUint32(18),
      frameType = d.getUint32(40),
      name = word(raw, 44, 64);
    if (type === 8 && frameType === 1) {
      const address = d.getUint16(45);
      if (n !== 49 || !address || address > 63999) return 'invalid';
      report.sacnSync++;
      sync('s' + from + '/' + cid + '/' + address, t, to);
      return;
    }
    if (type === 8 && frameType === 2) {
      if (n < 120 || n % 2 || !pdu(112) || d.getUint32(114) !== 1 || raw[118] > raw[119]) return 'invalid';
      const universes: number[] = [];
      for (let i = 120; i < n; i += 2) {
        const u = d.getUint16(i);
        if (!u || u > 63999 || (universes.at(-1) ?? 0) >= u) return 'invalid';
        universes.push(u);
      }
      discovery.set(cid + '/' + raw[118], {
        cid,
        from,
        name,
        page: raw[118],
        lastPage: raw[119],
        universes,
        at: t,
      });
      return;
    }
    if (type !== 4 || frameType !== 2) return 'unsupported';
    if (
      n < 126 ||
      n > 638 ||
      !pdu(115) ||
      d.getUint32(117) !== 0x02a10000 ||
      d.getUint16(121) !== 1 ||
      d.getUint16(123) !== n - 125
    )
      return 'invalid';
    if (raw[125] !== 0) return 'unsupported';
    const priority = raw[108],
      address = d.getUint16(109),
      universe = d.getUint16(113),
      options = raw[112];
    if (priority > 200 || address > 63999 || !universe || universe > 63999) return 'invalid';
    if (options & 128) return 'preview';
    if (options & 32 && !address) return 'invalid';
    data(
      {
        protocol: 'sacn',
        from,
        to,
        id: cid,
        name: name || from,
        universe,
        sequence: raw[111],
        sync: address,
        priority,
        terminated: !!(options & 64),
        forced: !!(options & 32),
        slots: n - 126,
      },
      t,
      raw.subarray(126),
    );
  }
  readRecords(file, (frame, t, link) => {
    if (++report.packets > 100000) throw Error('Use a shorter capture of up to 100,000 packets.');
    start ??= t;
    if (t - start < report.duration) report.outOfOrder++;
    report.duration = Math.max(report.duration, t - start);
    const skip = read(frame, report.duration, link);
    if (skip) report[skip]++;
    if (streams.size + nodes.size + discovery.size + waiting.size + artClocks.size > 16384)
      throw Error('Filter the capture to fewer devices and streams.');
  });
  for (const stream of streams.values()) {
    if (requiresSync.has(stream) && !stream.syncAfterLast) stream.unresolved++;
    stream.stale =
      stream.terminated || (stream.protocol === 'sacn' && report.duration - stream.last >= DATA_LOSS_MS);
    report.streams.push(stream);
  }
  report.nodes = [...nodes.values()];
  report.discovery = [...discovery.values()];
  return report;
}
