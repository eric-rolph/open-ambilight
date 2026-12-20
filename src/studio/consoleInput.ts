/** Read-only console preview. Keep this frame isolated from ShowEngine and the output transports. */
import type { StageGroupRole } from '../types';
import type { Frame } from './engine';
import type { Aim } from './heads';
import { framePreset } from './framing';
import { readWheels } from './wheelReadback';
import { readNative } from './nativeFrame';
import { cuts, angles, framePosition, type FrameRole } from './gdtfFrame';
import type { Fixture, Show } from './model';
import type { Patch } from './patch';
import { mergeLayout } from './dmxParameters';
import type { ChannelRole, Personality } from './personalities';
import { beamLevel, beamControls } from './beamControl';
import { touringChart, zoomRange } from './touring';
import { signedTravel } from './gdtfTravel';
import { decodeSpinByte } from './strobe';

const URL = 'http://127.0.0.1:5194/api/console';
const TTL = 2500;
interface Snapshot {
  protocol: 'Art-Net' | 'sACN' | 'DMX USB';
  start: number;
  mergeLayout?: number;
  records: Map<number, { slots: Uint8Array; expires: number }>;
}

export function decodeConsole(bytes: Uint8Array, now: number): Snapshot {
  const invalid = new Error('Invalid console preview data.');
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const merged = bytes.length >= 14 && data.getUint32(0) === 0x4f414332 && bytes[4] < 2;
  if (bytes.length < 10 || (!merged && data.getUint32(0) !== 0x4f414331) || bytes[4] > 2 || bytes[5] !== 0) throw invalid;
  const protocol = (['Art-Net','sACN','DMX USB'] as const)[bytes[4]];
  const start = data.getUint16(6),
    count = data.getUint16(8);
  const max = bytes[4] ? 63999 : 32767;
  if (count > 4096 || (bytes[4] && start < 1) || start > max || (bytes[4] === 2 && (count>1 || start!==1))) throw invalid;
  const records: Snapshot['records'] = new Map();
  let i = merged ? 14 : 10;
  for (let n = 0; n < count; n++) {
    if (i + 6 > bytes.length) throw invalid;
    const universe = data.getUint16(i),
      age = data.getUint16(i + 2),
      length = data.getUint16(i + 4);
    i += 6;
    if (
      universe < 1 ||
      universe > 32768 ||
      universe + start - 1 > max ||
      records.has(universe) ||
      length > 512 ||
      age >= TTL ||
      i + length > bytes.length
    )
      throw invalid;
    records.set(universe, { slots: bytes.subarray(i, i + length), expires: now + TTL - age });
    i += length;
  }
  if (i !== bytes.length) throw invalid;
  return { protocol, start, records, ...(merged ? { mergeLayout: data.getUint32(10) } : {}) };
}

const angle = (coarse: number, fine: number | undefined, travel: number) =>
  ((fine === undefined ? coarse / 255 : (coarse * 256 + fine) / 65535) - 0.5) * travel;
const scale = (value: number, gain: number) => Math.round(Math.min(255, value) * gain);
type Assignment = Partial<Record<ChannelRole, number>>;
type Decoder = {
  channels: Assignment[];
  directRgb: boolean;
  rgbwStart?: number;
  zoom: ReturnType<typeof zoomRange>;
  chart: ReturnType<typeof touringChart>;
  optics: ReturnType<typeof beamControls>;
};
// buildPatch snapshots each reviewed personality. Repatching an editor draft
// gives us a fresh key even if the fixture ID and manufacturer stay the same.
const cache = new WeakMap<Personality, Decoder>();

function decoder(mode: Personality): Decoder {
  const found = cache.get(mode);
  if (found) return found;
  const channels: Assignment[] = Array.from({ length: mode.cells + 1 }, () => ({}));
  mode.channels.forEach((ch, i) => {
    channels[ch.cell ?? 0][ch.role] = i;
  });
  // Prove the inverse map from each cell to its three received bytes.
  // The lab must still detect errors in the encoder's own packedRgb flag.
  let directRgb = !mode.catalog && mode.channels.length === mode.cells * 3;
  for (let cell = 1, i = 0; directRgb && cell <= mode.cells; cell++, i += 3) {
    const c = channels[cell];
    directRgb = c.red === i && c.green === i + 1 && c.blue === i + 2;
  }
  // Look up each assignment independently of the encoder. A per-cell
  // dimmer, fine component or subtractive master needs the full decoder.
  const global = channels[0];
  const rgbwStart = channels[1].red;
  const directRgbw = mode.cells > 1 && rgbwStart !== undefined &&
    global.cyan === undefined && global.magenta === undefined && global.yellow === undefined &&
    channels.every((cell, i) => {
      if (!i) return true;
      const start = rgbwStart + 4 * (i - 1);
      return Object.keys(cell).length === 4 && cell.red === start && cell.green === start + 1 &&
        cell.blue === start + 2 && cell.white === start + 3;
    });
  const plan = {
    rgbwStart: directRgbw ? rgbwStart : undefined,
    channels, directRgb, zoom: zoomRange(mode), chart: touringChart(mode), optics: beamControls(mode),
  };
  cache.set(mode, plan);
  return plan;
}

// Compile the channel assignments and allocate receiver buffers at patch
// load. Leave every byte dark until the first complete record arrives.
export function prepareReceiver(patch: Patch): Frame {
  if (!patch.valid) throw Error(patch.errors[0]);
  const frame: Frame = { rgb: new Map(), aim: new Map() };
  for (const { id, fixture, custom } of patch.rows) {
    if (custom) decoder(custom.mode);
    frame.rgb.set(id, new Uint8Array(fixture.ledCount * 3));
    frame.aim.set(id, { pan: fixture.pan, tilt: fixture.tilt });
  }
  return frame;
}

function customMode(
  mode: Personality,
  fixture: Fixture,
  slots: Uint8Array,
  base: number,
  rgb: Uint8Array,
  aim: Aim,
  gain: number,
  mixWheel?: number,
) {
  // One mode may not span universes. Never invent a missing control byte.
  if (base + mode.channels.length > slots.length) return 'Incomplete channel map';
  const { channels, directRgb, rgbwStart, zoom, chart, optics } = decoder(mode);
  if (directRgb && mixWheel === undefined && rgb.length === mode.channels.length) {
    if (gain === 1) rgb.set(slots.subarray(base, base + rgb.length));
    else {
      // Preserve the same rounding as a cell with both dimmers wide open.
      const brightness = (gain * 255) / 255;
      for (let i = 0; i < rgb.length; i++) rgb[i] = scale(slots[base + i], brightness);
    }
    return;
  }
  const global = channels[0];
  const read = (i: number | undefined, fallback = 0) => (i === undefined ? fallback : slots[base + i]);
  if (global.pan !== undefined)
    aim.pan = angle(
      read(global.pan),
      global.panFine === undefined ? undefined : read(global.panFine),
      signedTravel(mode.channels[global.pan], mode.panRange),
    );
  if (global.tilt !== undefined) {
    const tilt = angle(
      read(global.tilt),
      global.tiltFine === undefined ? undefined : read(global.tiltFine),
      signedTravel(mode.channels[global.tilt], mode.tiltRange),
    );
    const roll = Math.sin((fixture.rotation * Math.PI) / 180);
    if (fixture.optic === 'batten' && global.pan === undefined && Math.abs(roll) > 0.707) {
      // Inverse of the vertical batten transform on outputAim. Never emit this preview to the bridge.
      aim.pan = Math.sign(roll) * tilt;
    } else aim.tilt = tilt;
  }
  const unit = (coarse: number | undefined, fine: number | undefined, fallback = 0) =>
    fine === undefined ? read(coarse, fallback) / 255 : (read(coarse) * 256 + read(fine)) / 65535;
  if (global.zoom !== undefined) {
    const [start, end] = zoom;
    aim.zoom = start + (end - start) * unit(global.zoom, global.zoomFine);
  }
  if (global.focus !== undefined) aim.focusDistance = unit(global.focus, global.focusFine);
  for (const map of optics) {
    const value = map.fine === undefined ? read(map.slot) : read(map.slot) * 256 + read(map.fine);
    const level = beamLevel(map, value);
    if (map.fine !== undefined && level === undefined) {
      delete aim[map.key];
      return 'Iris pulse outside stationary aperture control';
    }
    if (level !== undefined) aim[map.key] = level;
  }
  // Read only complete assignments, even with a closed light shutter.
  if (global.shaperRot !== undefined) {
    const frame = framePreset('open');
    const position = (role: FrameRole) => {
      const i = global[role]!;
      return framePosition(role, mode.channels[i].range!, read(i));
    };
    for (let i = 0; i < 4; i++) {
      frame.cuts[i] = position(cuts[i]);
      frame.angles[i] = position(angles[i]);
    }
    frame.rotation = position('shaperRot');
    aim.framing = frame;
  }
  // A profile provides one verified open byte. Do not infer effects from other values.
  if (
    global.shutterOpen !== undefined &&
    read(global.shutterOpen) !== mode.channels[global.shutterOpen].value
  )
    return 'Unrecognized shutter state';
  if (global.strobe !== undefined) {
    const sv = read(global.strobe);
    const ch = mode.channels[global.strobe];
    const open = ch.value ?? 255;
    if (sv !== open && !(chart?.open && chart.open(sv))) {
      const r = ch.range;
      if (r && sv >= r[0] && sv <= r[1]) {
        const u = (sv - r[0]) / Math.max(1, r[1] - r[0]);
        aim.strobe = {
          mode: 'strobe',
          rate: r[2] + u * (r[3] - r[2]),
          ...(global.strobeDuration !== undefined ? { duty: Math.max(0.04, Math.min(0.95, read(global.strobeDuration) / 255)) } : {}),
        };
      } else return 'Unrecognized shutter state';
    } else if (fixture.strobe) {
      // An unassigned shutter in the stage preview inherits the fixture's
      // saved flash. A received Open must override that local programming.
      aim.strobe = { mode: 'open', rate: 0 };
    }
  }
  if (global.beamDimmer !== undefined) {
    const bv = read(global.beamDimmer);
    if (bv > 0) aim.strobeTube = bv / 255;
  }
  if (global.panSpin !== undefined) {
    const sp = decodeSpinByte(read(global.panSpin));
    if (sp) aim.panSpin = sp;
  }
  if (global.tiltSpin !== undefined) {
    const sp = decodeSpinByte(read(global.tiltSpin));
    if (sp) aim.tiltSpin = sp;
  }
  if (mixWheel !== undefined && read(mixWheel) !== 0) return 'Color wheel outside direct mix';
  if (chart?.open && global.strobe === undefined && !chart.open(read(global.fixed))) return 'Unrecognized control state';
  if (mode.catalog?.startsWith('rogue-r2x-wash-')) {
    // Autonomous programs override RGBW, even with a steady-open shutter.
    // Keep the incoming pose but report an unresolved look instead of a false match.
    for (let i = 0; i < mode.channels.length; i++) {
      const n = mode.channels[i].name, v = read(i);
      if (n === 'Color presets' && !(v < 5 || (v >= 175 && v < 180) || (v >= 230 && v < 235) || v >= 250))
        return 'Wash color preset overrides direct RGBW';
      if (n === 'Zone selection' && !(v < 8 || (v >= 80 && v < 88) || v >= 248))
        return 'Wash zone mask outside direct control';
      if ((n === 'Programs' && v >= 16) || (n === 'Movement macros' && v >= 8) || (n === 'Control' && v >= 10))
        return 'Wash program or control active';
    }
  }
  const master = gain * unit(global.dimmer, global.dimmerFine, 255);
  if (rgbwStart !== undefined) {
    const brightness = (master * 255) / 255;
    for (let cell = 0, src = base + rgbwStart, i = 0; cell < mode.cells; cell++, src += 4) {
      const white = slots[src + 3];
      rgb[i++] = scale(slots[src] + white, brightness);
      rgb[i++] = scale(slots[src + 1] + white, brightness);
      rgb[i++] = scale(slots[src + 2] + white, brightness);
    }
    return;
  }
  const cmy = global.cyan !== undefined || global.magenta !== undefined || global.yellow !== undefined;
  const cyan = unit(global.cyan, global.cyanFine);
  const magenta = unit(global.magenta, global.magentaFine);
  const yellow = unit(global.yellow, global.yellowFine);
  // Retain fractional light levels through white mixing and both dimmers.
  const light = (coarse: number | undefined, fine: number | undefined, fallback = 0) =>
    fine === undefined ? read(coarse, fallback) : (read(coarse) * 256 + read(fine)) / 257;
  for (let cell = 1, i = 0; cell <= mode.cells; cell++, i += 3) {
    const local = channels[cell];
    const brightness = (master * light(local.dimmer, local.dimmerFine, 255)) / 255;
    // Inherit the complete master pair only when the cell has no local control.
    const r = local.red === undefined ? global : local;
    const g = local.green === undefined ? global : local;
    const b = local.blue === undefined ? global : local;
    const w = local.white === undefined ? global : local;
    const white = light(w.white, w.whiteFine);
    const mono =
      r.red === undefined && g.green === undefined && b.blue === undefined && w.white === undefined;
    const fallback = mono ? 255 : 0;
    rgb[i] = scale((cmy ? 255 * (1 - cyan) : light(r.red, r.redFine, fallback)) + white, brightness);
    rgb[i + 1] = scale(
      (cmy ? 255 * (1 - magenta) : light(g.green, g.greenFine, fallback)) + white,
      brightness,
    );
    rgb[i + 2] = scale((cmy ? 255 * (1 - yellow) : light(b.blue, b.blueFine, fallback)) + white, brightness);
  }
}

function generic(
  f: Fixture,
  slots: Uint8Array,
  base: number,
  rgb: Uint8Array,
  aim: Aim,
  gain: number,
  dest: number,
  count: number,
) {
  if (f.profile === 'head') {
    if (base + 8 > slots.length) return;
    aim.pan = angle(slots[base], slots[base + 1], 360);
    aim.tilt = angle(slots[base + 2], slots[base + 3], 180);
    const dim = (gain * slots[base + 4]) / 255;
    for (let k = 0; k < 3; k++) rgb[k] = scale(slots[base + 5 + k], dim);
    return;
  }
  if (f.profile === 'dimmer') {
    if (base < slots.length) rgb.fill(scale(slots[base], gain));
    return;
  }
  const width = f.profile === 'rgbw' ? 4 : 3;
  count = Math.min(count, Math.floor((slots.length - base) / width));
  if (count <= 0) return;
  if (width === 3 && gain === 1) {
    rgb.set(slots.subarray(base, base + count * 3), dest);
    return;
  }
  for (let n = 0; n < count; n++, base += width, dest += 3) {
    const white = width === 4 ? slots[base + 3] : 0;
    rgb[dest] = scale(slots[base] + white, gain);
    rgb[dest + 1] = scale(slots[base + 1] + white, gain);
    rgb[dest + 2] = scale(slots[base + 2] + white, gain);
  }
}

/** Always paint into a separate preview frame. Missing universes and expired streams go dark. */
export function paintConsole(
  frame: Frame,
  snapshot: Snapshot | Pick<Snapshot,'records'> | undefined,
  now: number,
  patch: Patch,
  show: Show,
  blackout = false,
  solo?: StageGroupRole,
  unresolved?: Map<string,string>,
): Frame {
  unresolved?.clear();
  if (!patch.valid) throw Error(patch.errors[0]);
  for (const { id, fixture: f, spans, custom } of patch.rows) {
    let rgb = frame.rgb.get(id);
    if (!rgb || rgb.length !== 3 * f.ledCount) frame.rgb.set(id, (rgb = new Uint8Array(3 * f.ledCount)));
    else rgb.fill(0);
    const aim = frame.aim.get(id) ?? { pan: f.pan, tilt: f.tilt };
    aim.pan = f.pan;
    aim.tilt = f.tilt;
    aim.zoom = f.zoom;
    aim.iris = f.iris;
    aim.frost = f.frost;
    aim.framing = f.framing;
    aim.focusDistance = f.focusDistance;
    aim.gobo = f.gobo;
    // These overrides belong to the current packet. The decoder only writes
    // active values, and short or expired packets can skip decoding entirely.
    if (aim.strobe !== undefined) delete aim.strobe;
    if (aim.strobeTube !== undefined) delete aim.strobeTube;
    if (aim.panSpin !== undefined) delete aim.panSpin;
    if (aim.tiltSpin !== undefined) delete aim.tiltSpin;
    delete aim.fixedGobo;
    delete aim.indexedGobo;
    delete aim.secondGobo;
    delete aim.prism1;
    delete aim.prism2;
    delete aim.native;
    frame.aim.set(id, aim);
    if (!snapshot || blackout || !f.enabled || (solo && solo !== f.group)) continue;
    const gain = show.master * show.levels[f.group];
    let dest = 0;
    for (const span of spans) {
      const record = snapshot.records.get(span.universe);
      if (record && record.expires > now) {
        if (custom) {
          const start = span.channel - 1;
          const reason = customMode(custom.mode, f, record.slots, start, rgb, aim, gain, custom.mixWheel);
          if (reason) unresolved?.set(id, reason);
          if (start + custom.mode.channels.length <= record.slots.length) {
            if (custom.native) aim.native = readNative(record.slots, start, custom.native);
            if (custom.wheels && custom.mode.catalog) {
              const issue = readWheels(aim, record.slots, start, custom.mode.catalog, custom.wheels);
              if (issue && !reason) unresolved?.set(id, issue);
            }
          }
        }
        else generic(f, record.slots, span.channel - 1, rgb, aim, gain, dest, span.count);
      }
      dest += span.count * 3;
    }
  }
  return frame;
}

export class ConsoleInput {
  private running = false;
  private generation = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private snapshot?: Snapshot;
  private frame: Frame = { rgb: new Map(), aim: new Map() };
  private lastPatch?: Patch;
  private staleMerge = false;
  private unresolved = new Map<string, string>();

  constructor(private readonly onError: (message: string) => void) {}

  get active() {
    return this.running;
  }
  get status() {
    if (!this.running) return 'Console preview off';
    if (this.staleMerge) return 'Console merge patch changed · Export a new merge file and restart the receiver.';
    const data = this.snapshot;
    if (!data) return 'Connecting to console preview…';
    let count = 0;
    const now = performance.now();
    for (const record of data.records.values()) if (record.expires > now) count++;
    return (
      (data.protocol === 'DMX USB' ? 'DMX USB · ' : `${data.protocol} ${data.start} → U1 · `) +
      (data.mergeLayout === undefined ? '' : 'Parameter merge · ') +
      (count ? `${count} live universe${count === 1 ? '' : 's'}` : 'Waiting for console') +
      (count && this.unresolved.size ? ' · ' + this.unresolved.size + ' unresolved · ' +
        this.unresolved.values().next().value : '')
    );
  }

  async start(): Promise<void> {
    if (this.running) throw Error('Console preview is already active.');
    this.running = true;
    const generation = ++this.generation;
    try {
      await this.read(generation);
    } catch (error) {
      if (generation === this.generation) {
        this.stop();
        throw error;
      }
    }
  }

  private async read(generation: number): Promise<void> {
    let bytes: ArrayBuffer;
    const start = performance.now();
    try {
      const response = await fetch(URL, {
        method: 'POST',
        headers: { 'X-Studio-Input': 'console' },
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        signal: AbortSignal.timeout(1500),
      });
      if (!response.ok) throw Error();
      bytes = await response.arrayBuffer();
    } catch {
      throw Error('Start the local console receiver on 127.0.0.1:5194 and open Studio on 127.0.0.1:5191.');
    }
    if (generation !== this.generation) return;
    this.snapshot = decodeConsole(new Uint8Array(bytes), start);
    this.timer = setTimeout(() => {
      void this.read(generation).catch((error) => {
        if (generation !== this.generation) return;
        this.stop();
        this.onError(error instanceof Error ? error.message : 'Console preview stopped.');
      });
    }, 33);
  }

  preview(patch: Patch, show: Show, blackout = false, solo?: StageGroupRole): Frame {
    if (this.lastPatch !== patch) {
      this.frame.rgb.clear();
      this.frame.aim.clear();
      this.lastPatch = patch;
    }
    const tag = this.snapshot?.mergeLayout;
    this.staleMerge = tag !== undefined && mergeLayout(patch) !== tag;
    return paintConsole(this.frame, this.staleMerge ? undefined : this.snapshot, performance.now(), patch, show, blackout, solo, this.unresolved);
  }

  stop(): void {
    this.generation++;
    this.running = false;
    clearTimeout(this.timer);
    this.snapshot = undefined;
    this.staleMerge = false;
    this.unresolved.clear();
    this.frame.rgb.clear();
    this.frame.aim.clear();
    this.lastPatch = undefined;
  }
}
