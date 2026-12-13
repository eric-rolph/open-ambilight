import type { ColorOrder, ConnectionStatus, HardwareBackend, MsiHeaderId, RGB, SerialProtocol } from '../types';
import { BridgeClientDriver } from '../driver/bridgeClient';
import { WebHidAsusDriver } from '../driver/webHidAsus';
import { WebHidMsiDriver, mergePeakHoldPixels } from '../driver/webHidMsi';
import { WebSerialDriver } from '../driver/webSerial';
import { WledDriver } from '../driver/wledDriver';
import type { FrameEncodeOptions } from '../driver/protocol';
import { toStrip, type Frame } from './engine';
import type { Fixture } from './model';

export interface StripOptions {
  backend: HardwareBackend;
  count: number;
  host: string;
  bridgeUrl: string;
  msiHeader: MsiHeaderId;
  asusChannel: number;
  maxCurrentMa: number;
  baudRate: number;
  serialProtocol: SerialProtocol;
  colorOrder: ColorOrder;
}

const limits: Record<HardwareBackend, number> = {
  'webhid-msi': 240,
  'webhid-asus': 240,
  serial: 1000,
  wled: 256,
  bridge: 1000,
};
const orders: ColorOrder[] = ['RGB', 'GRB', 'BGR', 'BRG', 'RBG', 'GBR', 'RGBW', 'GRBW'];
const headers: MsiHeaderId[] = ['jargb1', 'jargb2', 'jargb3', 'jaf'];

function legacy(): Record<string, unknown> {
  try {
    const saved = JSON.parse(localStorage.getItem('open-ambilight-settings-v2') ?? '{}');
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && min <= value && value <= max;
}

function endpoint(host: unknown): string {
  if (typeof host !== 'string' || !host.trim()) return '';
  try {
    const address = host.trim().replace(/\/+$/, '');
    const url = new URL(/^https?:\/\//i.test(address) ? address : 'http://' + address);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return '';
    return address;
  } catch {
    return '';
  }
}

/** Import only strip defaults. Never persist device permissions or copy profile secrets into a show. */
export function stripOptions(): StripOptions {
  const saved = legacy();
  return {
    backend:
      typeof saved.hardwareBackend === 'string' && Object.hasOwn(limits, saved.hardwareBackend)
        ? (saved.hardwareBackend as HardwareBackend)
        : 'webhid-msi',
    count: integer(saved.ledCount, 1, 1000) ? saved.ledCount : 96,
    host: endpoint(saved.wledHost) || '192.168.1.50',
    bridgeUrl: endpoint(saved.bridgeUrl) || 'http://127.0.0.1:8080',
    msiHeader: headers.includes(saved.msiHeader as MsiHeaderId) ? (saved.msiHeader as MsiHeaderId) : 'jargb1',
    asusChannel: integer(saved.asusChannel, 0, 3) ? saved.asusChannel : 0,
    maxCurrentMa: integer(saved.maxCurrentMa, 1, 100000) ? saved.maxCurrentMa : 3000,
    baudRate: integer(saved.baudRate, 9600, 2000000) ? saved.baudRate : 115200,
    serialProtocol: saved.serialProtocol === 'tpm2' ? 'tpm2' : 'adalight',
    colorOrder: orders.includes(saved.colorOrder as ColorOrder) ? (saved.colorOrder as ColorOrder) : 'RGB',
  };
}

function calibration(options: StripOptions): Partial<FrameEncodeOptions> {
  const s = legacy();
  const curve =
    s.dimmingCurve === 'linear' || s.dimmingCurve === 'gamma' || s.dimmingCurve === 'cie1931'
      ? s.dimmingCurve
      : s.applyGamma === false
        ? 'linear'
        : 'cie1931';
  const white =
    Array.isArray(s.whiteBalance) &&
    s.whiteBalance.length === 3 &&
    s.whiteBalance.every((v) => typeof v === 'number' && v >= 0 && v <= 1)
      ? (s.whiteBalance as RGB)
      : ([1, 1, 1] as RGB);
  const perPixel: ColorOrder[] = [];
  if (Array.isArray(s.chainSegments) && s.chainSegments.length <= options.count) {
    for (const seg of s.chainSegments) {
      if (!integer(seg?.ledCount, 1, options.count - perPixel.length)) {
        perPixel.length = 0;
        break;
      }
      const order = orders.includes(seg.colorOrder) ? seg.colorOrder : options.colorOrder;
      for (let i = 0; i < seg.ledCount; i++) perPixel.push(order);
    }
  }
  return {
    applyGamma: curve !== 'linear',
    dimmingCurve: curve,
    gammaValue: typeof s.gammaValue === 'number' && s.gammaValue >= 1 && s.gammaValue <= 2.8 ? s.gammaValue : 2.2,
    dimToWarm: s.dimToWarm === true,
    spatialDither: s.spatialDither !== false,
    whiteBalance: white,
    reverse: s.reverseStrip === true,
    startOffset: integer(s.startOffset, 0, options.count - 1) ? s.startOffset : 0,
    maxCurrentMa: options.maxCurrentMa,
    perPixelColorOrders: perPixel.length === options.count ? perPixel : undefined,
  };
}

type Driver = WebHidMsiDriver | WebHidAsusDriver | WebSerialDriver | WledDriver | BridgeClientDriver;
interface Link {
  driver: Driver;
  options: StripOptions;
  calibration: Partial<FrameEncodeOptions>;
  black: RGB[];
  inFlight?: Promise<void>;
  peak?: RGB[];
  dark?: boolean;
  pendingBlackout: boolean;
}

function write(link: Link, pixels: RGB[], blackout: boolean, priority: boolean) {
  return link.driver.sendFrame(
    pixels,
    blackout ? 0 : 1,
    link.options.colorOrder,
    link.calibration.applyGamma,
    link.calibration,
    priority,
  );
}

export class StripOutput {
  private link?: Link;
  private opening = false;
  private cancelled = false;
  private closing?: Promise<void>;

  constructor(private readonly onError: (message: string) => void) {}

  get connected() {
    return !!this.link;
  }
  get fps() {
    return this.link?.driver.getTxFps() ?? 0;
  }

  async connect(options: StripOptions): Promise<string> {
    if (this.opening || this.link || this.closing)
      throw new Error('Finish disconnecting the strip before reconnecting.');
    const opts = { ...options };
    const limit = limits[opts.backend];
    if (!Object.hasOwn(limits, opts.backend)) throw new Error('Choose a strip output.');
    if (!integer(opts.count, 1, limit)) throw new Error(`This output accepts 1 to ${limit} pixels.`);
    if (!orders.includes(opts.colorOrder) || !integer(opts.maxCurrentMa, 1, 100000)) {
      throw new Error('Check the strip color order and current limit.');
    }
    if (
      opts.backend === 'serial' &&
      (!integer(opts.baudRate, 9600, 2000000) || !['adalight', 'tpm2'].includes(opts.serialProtocol))
    ) {
      throw new Error('Check the serial protocol and baud rate.');
    }
    if (
      (opts.backend === 'webhid-msi' && !headers.includes(opts.msiHeader)) ||
      (opts.backend === 'webhid-asus' && !integer(opts.asusChannel, 0, 3))
    )
      throw new Error('Choose a valid motherboard header.');
    if (
      (opts.backend === 'wled' && !endpoint(opts.host)) ||
      (opts.backend === 'bridge' && !endpoint(opts.bridgeUrl))
    ) {
      throw new Error('Enter a host or HTTP address without a path or credentials.');
    }

    this.opening = true;
    this.cancelled = false;
    let driver: Driver | undefined;
    let label = '',
      reason = '';
    const status = (state: ConnectionStatus, message?: string) => {
      if (state === 'connected') label = message || '';
      if (state !== 'error' && state !== 'disconnected') return;
      reason ||= message || 'Strip unavailable.';
      if (this.link && driver === this.link.driver) {
        void this.disconnect();
        this.onError(`Strip output stopped. ${reason}`);
      }
    };

    try {
      // The picker must run in the original click, never via auto-reconnect.
      let ok: boolean;
      switch (opts.backend) {
        case 'webhid-msi':
          driver = new WebHidMsiDriver(status);
          ok = await driver.connect(opts.count, opts.msiHeader);
          break;
        case 'webhid-asus':
          driver = new WebHidAsusDriver(status);
          ok = await driver.connect(opts.asusChannel);
          break;
        case 'serial':
          driver = new WebSerialDriver(status);
          ok = await driver.connect(opts.baudRate, opts.serialProtocol);
          break;
        case 'wled':
          driver = new WledDriver(status);
          ok = !!(await driver.connect(opts.host, opts.count));
          break;
        case 'bridge':
          driver = new BridgeClientDriver(status);
          ok = await driver.connect(opts.bridgeUrl);
          break;
      }
      if (this.cancelled) throw new Error('Strip connection cancelled.');
      if (!ok || driver.getStatus() !== 'connected') throw new Error(reason || 'Could not connect to the strip.');
      this.link = {
        driver,
        options: opts,
        calibration: calibration(opts),
        pendingBlackout: false,
        black: new Array<RGB>(opts.count).fill([0, 0, 0]),
      };
      return label || opts.backend;
    } catch (error) {
      await driver?.disconnect().catch(() => {});
      throw error;
    } finally {
      this.opening = false;
    }
  }

  send(frame: Frame, fixtures: Fixture[], blackout: boolean) {
    const link = this.link;
    if (!link) return;
    // One writer, one urgent blackout and no queue of stale frames. MSI's slow HID reports
    // retain the strongest transient between writes, but never carry it across blackout.
    if (link.inFlight) {
      if (blackout) {
        link.peak = undefined;
        if (!link.dark) link.pendingBlackout = true;
      } else if (!link.pendingBlackout && !link.dark && link.options.backend === 'webhid-msi') {
        link.peak = mergePeakHoldPixels(toStrip(frame, fixtures, link.options.count), link.peak ?? null, 1);
      }
      return;
    }
    let pixels = blackout ? link.black : toStrip(frame, fixtures, link.options.count);
    if (!blackout && link.peak) pixels = mergePeakHoldPixels(pixels, link.peak);
    link.peak = undefined;
    const priority = link.dark !== blackout;
    link.dark = blackout;
    link.inFlight = write(link, pixels, blackout, priority)
      .then(() => {
        link.inFlight = undefined;
        if (link === this.link && link.pendingBlackout) {
          link.pendingBlackout = false;
          this.send(frame, fixtures, true);
        }
      })
      .catch((error) => {
        if (link !== this.link) return;
        void this.disconnect();
        this.onError(`Strip output stopped. ${error instanceof Error ? error.message : 'Write failed.'}`);
      });
  }

  async disconnect(): Promise<void> {
    this.cancelled = true;
    if (this.closing) return this.closing;
    const link = this.link;
    this.link = undefined;
    if (!link) return;
    this.closing = this.shutdown(link).finally(() => {
      this.closing = undefined;
    });
    return this.closing;
  }

  private async shutdown(link: Link) {
    try {
      if (link.inFlight) await link.inFlight;
      if (link.driver.getStatus() === 'connected') await write(link, link.black, true, true);
    } catch {
      this.onError('Strip blackout unconfirmed. Check the controller.');
    } finally {
      try {
        await link.driver.disconnect();
      } catch {
        this.onError('The strip did not finish disconnecting.');
      }
    }
  }
}
