import { ColorOrder, ConnectionStatus, RGB } from '../types';
import { encodeRawRgbBytes, FrameEncodeOptions, isRgbwColorOrder } from './protocol';

export interface WledDeviceInfo {
  name: string;
  ledCount: number;
  isRgbw: boolean;
  version: string;
}

/**
 * Direct Browser Wi-Fi Driver for WLED Controllers (ESP32, ESP8266, Athom, QuinLED Dig-Uno/Quad, Gledopto).
 * Connects directly via WLED HTTP JSON API (GET /json/info, POST /json/state).
 * Note: For 60 FPS ultra-low-latency UDP DRGB/DDP streaming (or when using HTTPS Pages), use bridge.py --wled-ip <IP>.
 */
export class WledDriver {
  private baseUrl = 'http://192.168.1.50';
  private status: ConnectionStatus = 'disconnected';
  private onStatusChange?: (status: ConnectionStatus, message?: string) => void;
  private isSending = false;
  private lastSendTime = 0;
  private minIntervalMs = 65; // ~15 FPS safe HTTP pacing for ESP8266/ESP32 JSON API
  private consecutiveErrors = 0;
  private txCount = 0;
  private lastTxFpsTime = performance.now();
  private txFps = 0;
  private deviceInfo: WledDeviceInfo | null = null;
  private rawBuf: Uint8Array | null = null;

  constructor(onStatusChange?: (status: ConnectionStatus, message?: string) => void) {
    this.onStatusChange = onStatusChange;
  }

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public getTxFps(): number {
    return this.txFps;
  }

  public getDeviceInfo(): WledDeviceInfo | null {
    return this.deviceInfo;
  }

  private normalizeHost(host: string): string {
    const trimmed = (host || '').trim().replace(/\/+$/, '');
    if (!trimmed) return 'http://wled.local';
    if (!/^https?:\/\//i.test(trimmed)) return `http://${trimmed}`;
    return trimmed;
  }

  public async connect(host: string): Promise<WledDeviceInfo | null> {
    this.baseUrl = this.normalizeHost(host);
    this.consecutiveErrors = 0;
    this.updateStatus('connecting', `Connecting to WLED at ${this.baseUrl}...`);

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(`${this.baseUrl}/json/info`, { method: 'GET', signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const info = await res.json();

      const ledCount = Number(info?.leds?.count) || 60;
      const isRgbw = Boolean(info?.leds?.rgbw);
      const name = String(info?.name || 'WLED');
      const version = String(info?.ver || '');
      this.deviceInfo = { name, ledCount, isRgbw, version };

      // Turn WLED on at full brightness (we apply brightness/gamma in pixel payload)
      await fetch(`${this.baseUrl}/json/state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: true, bri: 255, transition: 0 }),
      });

      this.txCount = 0;
      this.lastTxFpsTime = performance.now();
      this.txFps = 0;
      this.updateStatus('connected', `WLED: ${name} (${ledCount} LEDs)`);
      return this.deviceInfo;
    } catch (err: any) {
      const httpsHint =
        window.location.protocol === 'https:'
          ? ' (Browsers block HTTPS → local HTTP requests; run local `python bridge.py --wled-ip <IP>` for 60 FPS UDP!)'
          : '';
      this.updateStatus(
        'error',
        `Could not reach WLED at ${this.baseUrl}: ${err?.message || 'Network error'}${httpsHint}`
      );
      return null;
    }
  }

  public async disconnect(): Promise<void> {
    this.isSending = false;
    this.txFps = 0;
    if (this.status === 'connected') {
      try {
        await fetch(`${this.baseUrl}/json/state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ on: false }),
        });
      } catch {
        // ignore
      }
    }
    this.deviceInfo = null;
    this.updateStatus('disconnected', 'Disconnected');
  }

  public async sendFrame(
    pixels: RGB[],
    brightness: number,
    colorOrder: ColorOrder = 'RGB',
    applyGamma = true,
    extra: Partial<FrameEncodeOptions> = {}
  ): Promise<void> {
    if (this.status !== 'connected' || this.isSending || pixels.length === 0) {
      return;
    }

    const now = performance.now();
    if (now - this.lastSendTime < this.minIntervalMs) return;
    this.lastSendTime = now;

    // WLED JSON API always accepts RGB (or RGBW) hex strings and handles physical pin order internally
    const useRgbw = this.deviceInfo?.isRgbw || isRgbwColorOrder(colorOrder);
    const encOrder: ColorOrder = useRgbw ? 'RGBW' : 'RGB';
    const bpp = useRgbw ? 4 : 3;
    const maxLeds = Math.min(256, pixels.length);
    const slice = pixels.length > maxLeds ? pixels.slice(0, maxLeds) : pixels;

    this.rawBuf = encodeRawRgbBytes(
      slice,
      {
        brightness,
        colorOrder: encOrder,
        applyGamma,
        dimmingCurve: extra.dimmingCurve,
        gammaValue: extra.gammaValue,
        dimToWarm: extra.dimToWarm,
        spatialDither: extra.spatialDither,
        maxCurrentMa: extra.maxCurrentMa,
        whiteBalance: extra.whiteBalance,
        reverse: extra.reverse,
        startOffset: extra.startOffset,
      },
      this.rawBuf,
      0
    );

    const hexArray: string[] = new Array(maxLeds);
    for (let i = 0; i < maxLeds; i++) {
      const off = i * bpp;
      const r = this.rawBuf[off].toString(16).padStart(2, '0');
      const g = this.rawBuf[off + 1].toString(16).padStart(2, '0');
      const b = this.rawBuf[off + 2].toString(16).padStart(2, '0');
      if (useRgbw) {
        const w = this.rawBuf[off + 3].toString(16).padStart(2, '0');
        hexArray[i] = `${r}${g}${b}${w}`;
      } else {
        hexArray[i] = `${r}${g}${b}`;
      }
    }

    try {
      this.isSending = true;
      const res = await fetch(`${this.baseUrl}/json/state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seg: [{ id: 0, i: hexArray }] }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.consecutiveErrors = 0;
      this.txCount++;
      const tNow = performance.now();
      if (tNow - this.lastTxFpsTime >= 1000) {
        this.txFps = Math.round((this.txCount * 1000) / (tNow - this.lastTxFpsTime));
        this.txCount = 0;
        this.lastTxFpsTime = tNow;
      }
    } catch {
      this.consecutiveErrors++;
      if (this.consecutiveErrors >= 8) {
        this.isSending = false;
        this.updateStatus('disconnected', 'WLED connection lost');
        return;
      }
    } finally {
      this.isSending = false;
    }
  }

  private updateStatus(status: ConnectionStatus, message?: string) {
    this.status = status;
    this.onStatusChange?.(status, message);
  }
}
