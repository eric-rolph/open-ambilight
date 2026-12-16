import { checkSavedLightingMode } from './fixtureImport';
import { encodeDmx, type Patch } from './patch';

// ENTTEC 70304 API v1.44 pages 1–5. The buffered Pro widget controls
// break timing, start code and refresh. A bare UART cannot use this path.
type PortInfo = { usbVendorId?: number; usbProductId?: number };
interface Port extends EventTarget {
  getInfo(): PortInfo;
  open(options: { baudRate: number }): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  close(): Promise<void>;
}
type WebSerial = { requestPort(options: { filters: PortInfo[] }): Promise<Port> };
const serial = () => (globalThis.navigator as (Navigator & { serial?: WebSerial }) | undefined)?.serial;
export function usbProSupported() {
  return (
    globalThis.isSecureContext === true &&
    typeof document !== 'undefined' &&
    typeof serial()?.requestPort === 'function'
  );
}

const ftdi = { usbVendorId: 0x0403, usbProductId: 0x6001 };
const identityError = 'Expected an ENTTEC DMX USB Pro 70304. Check the selected port and firmware.';
const writeTimeout = 250;
const leaseMs = 1000;

async function timed<T>(work: Promise<T>, ms: number, reason: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error(reason)), ms);
    });
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer!);
  }
}

// Replies may be split across reads. Use the declared length since either
// delimiter can also be a DMX data byte. Ignore unsolicited input packets.
async function reply(reader: ReadableStreamDefaultReader<Uint8Array>, label: number, size: number) {
  const frame = new Uint8Array(605);
  let count = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw Error(identityError);
    for (const byte of value) {
      if (!count && byte !== 0x7e) continue;
      frame[count++] = byte;
      if (count < 4) continue;
      const len = frame[2] + 256 * frame[3];
      if (len > 600) throw Error(identityError);
      if (count < len + 5) continue;
      if (byte !== 0xe7) throw Error(identityError);
      if (frame[1] === label && len === size) return frame.slice(4, 4 + len);
      if (frame[1] !== 5 || len < 2 || len > 514) throw Error(identityError);
      count = 0;
    }
  }
}

type Writer = WritableStreamDefaultWriter<Uint8Array>;
async function identify(port: Port, writer: Writer, expected: string, check: () => void) {
  const reader = port.readable?.getReader();
  if (!reader) throw Error('DMX USB Pro needs a readable serial port for identification.');
  try {
    check();
    await timed(writer.write(Uint8Array.of(0x7e, 3, 2, 0, 0, 0, 0xe7)), writeTimeout, identityError);
    const [minor, major, brk, mark, rate] = await timed(reply(reader, 3, 5), 1000, identityError);
    if ((major !== 1 && major !== 2) || brk < 9 || brk > 127 || !mark || mark > 127 || rate > 40)
      throw Error(identityError);
    check();
    await timed(writer.write(Uint8Array.of(0x7e, 10, 0, 0, 0xe7)), writeTimeout, identityError);
    const bytes = await timed(reply(reader, 10, 4), 1000, identityError);
    const id = Array.from(bytes.reverse(), (b) => b.toString(16).padStart(2, '0')).join('');
    if (!/^\d{8}$/.test(id) || id === '00000000')
      throw Error('DMX USB Pro did not report a valid BCD serial number.');
    if (expected && expected.padStart(8, '0') !== id)
      throw Error('USB Pro serial number mismatch. Check the selected adapter.');
    return { id, major, minor, rate };
  } catch (error) {
    // A timed-out read may still own the stream.
    await timed(reader.cancel(), writeTimeout, identityError).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** Bind the command transport to the exact one-universe lighting layout.
 * Keep even an OAD1 generic head's last position when a stop is requested. */
function reviewedPatch(patch: Patch, reviewedLayout: string) {
  if (!patch.valid || !reviewedLayout || patch.layoutKey !== reviewedLayout)
    throw Error('Review the current lighting patch before opening USB.');
  if (!patch.rows.length || patch.universes.length !== 1)
    throw Error('DMX USB Pro requires a single occupied universe.');
  const hold = patch.holdMask?.slice() ?? new Uint8Array(64);
  for (const { fixture, custom, spans } of patch.rows) {
    if (custom) checkSavedLightingMode(custom.mode);
    if (!custom?.hold && fixture.profile !== 'head') continue;
    if (!fixture.enabled) throw Error('Review muted moving fixtures before opening USB.');
    if (!patch.holdMask) {
      const offset = spans[0].channel - 1;
      for (let i = offset; i < offset + 4; i++) hold[i >> 3] |= 1 << (i & 7);
    }
  }
  const template = encodeDmx(patch, new Map(), true);
  const matches = (frame: Uint8Array) =>
    frame.length === template.length &&
    template.subarray(0, 10).every((b, i) => b === frame[i]) &&
    template.subarray(522).every((b, i) => b === frame[522 + i]);
  return { matches, hold, universe: patch.universes[0] };
}

function packet() {
  const bytes = new Uint8Array(518);
  bytes.set([0x7e, 6, 1, 2, 0]); // Little-endian length 513 and zero DMX start code.
  bytes[517] = 0xe7;
  return bytes;
}

/** Called directly inside the operator's click handler. Never scan or
 * reconnect previously authorized devices. No DMX before both replies. */
export async function openUsbPro(
  patch: Patch,
  reviewedLayout: string,
  expected: string,
  cancelled: () => boolean,
  fail: (reason: string) => void,
) {
  const { matches, hold, universe } = reviewedPatch(patch, reviewedLayout);
  if (!usbProSupported())
    throw Error('Use a secure page in a browser with Web Serial or use the Studio bridge.');
  const pin = expected.trim();
  if (pin && (!/^\d{1,8}$/.test(pin) || !Number(pin)))
    throw Error('Enter the 1–8 digit widget serial number.');
  const check = () => {
    if (
      cancelled() ||
      document.hidden ||
      patch.layoutKey !== reviewedLayout ||
      !patch.valid ||
      patch.universes.length !== 1 ||
      patch.universes[0] !== universe
    )
      throw Error('USB connection cancelled. Review the lighting patch again.');
  };
  check();
  const port = await serial()!.requestPort({ filters: [{ ...ftdi }] });
  check();
  const info = port.getInfo();
  if (info.usbVendorId !== ftdi.usbVendorId || info.usbProductId !== ftdi.usbProductId)
    throw Error(identityError);
  const opening = port.open({ baudRate: 57600 });
  try {
    await timed(opening, 2500, 'USB port failed to open in time.');
  } catch (error) {
    // Web Serial does not expose an abort signal for opening.
    void opening.then(() => port.close()).catch(() => {});
    throw error;
  }
  let writer: Writer | undefined;
  let unit: Awaited<ReturnType<typeof identify>>;
  try {
    writer = port.writable?.getWriter();
    if (!writer) throw Error('DMX USB Pro port is not writable.');
    unit = await identify(port, writer, pin, check);
    check();
  } catch (error) {
    writer?.releaseLock();
    await timed(port.close(), 500, identityError).catch(() => {});
    throw error;
  }
  const stream = writer;
  let stopped = false;
  let started = false;
  let last = performance.now();
  const dark = packet();
  const lost = 'USB port disconnected. Check the adapter and the last lighting state.';
  const stale = 'USB output stopped receiving Studio frames. Check the adapter and reconnect.';
  const unplug = () => fail(lost);
  const hide = () => fail('Studio left the foreground. Direct USB output stopped.');
  const visibility = () => {
    if (document.hidden) hide();
  };
  port.addEventListener('disconnect', unplug);
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', hide);
  const expire = () => fail(stale);
  let watchdog = setTimeout(expire, leaseMs);
  const write = (bytes: Uint8Array) =>
    timed(stream.write(bytes), writeTimeout, 'DMX USB Pro write timeout. Check the output state.');

  return {
    name:
      'DMX USB Pro · U' + universe + ' · #' + unit.id + ' · ' + (unit.rate ? unit.rate + ' Hz' : 'Auto rate'),
    universe,
    async send(frame: Uint8Array) {
      if (stopped || document.hidden) throw Error('Direct USB output stopped.');
      if (!matches(frame)) throw Error('USB patch changed. Review before reconnecting.');
      const now = performance.now();
      // Check synchronously too. Browser suspension can delay the timer.
      if (now - last >= leaseMs) throw Error(stale);
      last = now;
      clearTimeout(watchdog);
      watchdog = setTimeout(expire, leaseMs);
      const out = packet();
      out.set(frame.subarray(10, 522), 5);
      for (let i = 0; i < 512; i++) if (hold[i >> 3] & (1 << (i & 7))) dark[5 + i] = out[5 + i];
      started = true;
      await write(out);
      return { universes: 1 };
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(watchdog);
      port.removeEventListener('disconnect', unplug);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      try {
        // The locked Web Serial writer orders the first dark packet behind
        // at most one pending frame. No subsequent live packet can enqueue.
        if (started) for (let i = 0; i < 3; i++) await write(dark);
        await timed(stream.close(), 500, lost);
      } catch (error) {
        await timed(stream.abort(), writeTimeout, lost).catch(() => {});
        throw error;
      } finally {
        stream.releaseLock();
        await timed(port.close(), 500, 'USB port did not close. Check the adapter.');
      }
    },
  };
}
