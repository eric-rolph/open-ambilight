import { AlertOverlay, ColorOrder, ConnectionStatus, PcTelemetrySnapshot, RGB } from '../types';
import { encodeRawRgbBytes, FrameEncodeOptions, isRgbwColorOrder } from './protocol';

export interface OpenRgbZoneOption {
  deviceIndex: number;
  deviceName: string;
  zoneIndex: number;
  zoneName: string;
  ledCount: number;
}

export interface BridgeInfo {
  lanUrl: string;
  localUrl: string;
  port: number;
}

export interface RemoteSyncState {
  mode?: string;
  sceneId?: string;
  brightness?: number;
  isPowerOn?: boolean;
  speed?: number;
  solidColor?: string;
  updatedAt?: number;
}

/**
 * HTTP/LAN Companion Bridge Driver — streams binary RGB frames to bridge.py
 * (supports both MSI Motherboard JARGB_V2 and USB Serial Adalight from Android, iOS, or any desktop browser).
 */
export class BridgeClientDriver {
  private baseUrl = 'http://localhost:8080';
  private status: ConnectionStatus = 'disconnected';
  private onStatusChange?: (status: ConnectionStatus, message?: string) => void;
  private isSending = false;
  private rawBuf: Uint8Array | null = null;
  private consecutiveErrors = 0;
  private lastSendTime = 0;
  private minIntervalMs = 33;
  private frameLength = 96 * 3;
  private frameBpp = 3;
  private txCount = 0;
  private lastTxFpsTime = performance.now();
  private txFps = 0;
  private backendDetail = '';

  constructor(onStatusChange?: (status: ConnectionStatus, message?: string) => void) {
    this.onStatusChange = onStatusChange;
  }

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public getTxFps(): number {
    return this.txFps;
  }

  public getBackendDetail(): string {
    return this.backendDetail;
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  private resolveTargetUrl(urlOverride?: string): string {
    return this.normalizeBaseUrl(urlOverride || this.baseUrl);
  }

  public async fetchTelemetry(urlOverride?: string): Promise<PcTelemetrySnapshot | null> {
    try {
      const target = this.resolveTargetUrl(urlOverride);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1200);
      const res = await fetch(`${target}/api/telemetry`, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) return null;
      const data = await res.json();
      return {
        cpuLoad: Number(data.cpuLoad ?? 0),
        gpuLoad: Number(data.gpuLoad ?? 0),
        gpuTemp: Number(data.gpuTemp ?? 0),
        ramLoad: Number(data.ramLoad ?? 0),
        gpuName: typeof data.gpuName === 'string' ? data.gpuName : 'GPU',
        live: Boolean(data.live ?? true),
      };
    } catch {
      return null;
    }
  }

  public async fetchBridgeInfo(urlOverride?: string): Promise<BridgeInfo | null> {
    try {
      const target = this.resolveTargetUrl(urlOverride);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(`${target}/api/info`, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) return null;
      const data = await res.json();
      if (typeof data.lan_url !== 'string') return null;
      return {
        lanUrl: data.lan_url,
        localUrl: data.local_url || target,
        port: Number(data.port ?? 8080),
      };
    } catch {
      return null;
    }
  }

  public async fetchRemoteState(urlOverride?: string): Promise<RemoteSyncState | null> {
    try {
      const target = this.resolveTargetUrl(urlOverride);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1200);
      const res = await fetch(`${target}/api/state`, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) return null;
      return (await res.json()) as RemoteSyncState;
    } catch {
      return null;
    }
  }

  public async pushRemoteState(state: RemoteSyncState, urlOverride?: string): Promise<boolean> {
    try {
      const target = this.resolveTargetUrl(urlOverride);
      const res = await fetch(`${target}/api/state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public async pollAlert(urlOverride?: string): Promise<{ id: number; alert: AlertOverlay } | null> {
    try {
      const target = this.resolveTargetUrl(urlOverride);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1200);
      const res = await fetch(`${target}/api/alert`, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || !data.active) return null;
      return {
        id: Number(data.id ?? 0),
        alert: {
          color: typeof data.color === 'string' ? data.color : '#22d3ee',
          style: data.style === 'flash' || data.style === 'wipe' ? data.style : 'pulse',
          durationMs: Math.max(400, Math.min(30000, Number(data.duration ?? 2500))),
          startedAtMs: performance.now(),
        },
      };
    } catch {
      return null;
    }
  }

  public async fetchNowPlaying(urlOverride?: string): Promise<{ playing: boolean; artist: string; track: string } | null> {
    try {
      const target = this.resolveTargetUrl(urlOverride);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 900);
      const res = await fetch(`${target}/api/now-playing`, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) return null;
      const data = await res.json();
      return {
        playing: Boolean(data.playing),
        artist: typeof data.artist === 'string' ? data.artist : '',
        track: typeof data.track === 'string' ? data.track : '',
      };
    } catch {
      return null;
    }
  }

  public async fetchAudioSpectrum(
    urlOverride?: string
  ): Promise<{ active: boolean; device: string; error?: string; bins: number[] } | null> {
    try {
      const target = this.resolveTargetUrl(urlOverride);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 500);
      const res = await fetch(`${target}/api/audio`, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) return null;
      const data = await res.json();
      return {
        active: Boolean(data.active),
        device: typeof data.device === 'string' ? data.device : 'PC Audio',
        error: typeof data.error === 'string' ? data.error : undefined,
        bins: Array.isArray(data.bins) ? data.bins : [],
      };
    } catch {
      return null;
    }
  }

  public async sendAlert(
    color: string,
    durationMs = 2500,
    style: AlertOverlay['style'] = 'pulse',
    urlOverride?: string
  ): Promise<boolean> {
    try {
      const target = this.resolveTargetUrl(urlOverride);
      const res = await fetch(`${target}/api/alert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ color, duration: durationMs, style }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private normalizeBaseUrl(url: string): string {
    const trimmed = (url || '').trim().replace(/\/+$/, '');
    if (!trimmed) {
      return window.location.origin;
    }
    if (!/^https?:\/\//i.test(trimmed)) {
      return `http://${trimmed}`;
    }
    return trimmed;
  }

  public async connect(url: string): Promise<boolean> {
    this.baseUrl = this.normalizeBaseUrl(url);
    this.consecutiveErrors = 0;
    this.updateStatus('connecting', `Connecting to ${this.baseUrl}...`);

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(`${this.baseUrl}/api/status`, {
        method: 'GET',
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!res.ok) {
        throw new Error(`Bridge responded with HTTP ${res.status}`);
      }
      const data = await res.json();
      const active = Boolean(
        data.msi_connected ||
        data.serial_connected ||
        data.openrgb_connected ||
        data.wled_udp_connected ||
        data.ddp_connected ||
        data.artnet_connected ||
        data.sacn_connected ||
        data.govee_connected ||
        data.lifx_connected ||
        data.ha_connected
      );
      if (!active) {
        throw new Error(
          'Bridge is online, but no hardware output is attached (pass --msi-jargb, --openrgb, --serial-port, --wled-ip, --ddp-ip, --artnet-ip, --sacn-ip, --govee-ip, --lifx-ip, or --ha-url).'
        );
      }

      const tags: string[] = [];
      if (data.msi_connected) tags.push(`MSI ${data.msi_header || 'JARGB_V2_1'}`);
      if (data.openrgb_connected) tags.push(`OpenRGB (${data.openrgb_target || 'All'})`);
      if (data.serial_connected) tags.push(`Serial ${data.serial_port}`);
      if (data.wled_udp_connected) tags.push(`WLED UDP ${data.wled_ip}`);
      if (data.ddp_connected) tags.push(`DDP ${data.ddp_ip}`);
      if (data.artnet_connected) tags.push(`Art-Net ${data.artnet_ip}`);
      if (data.sacn_connected) tags.push(`sACN ${data.sacn_ip}`);
      if (data.govee_connected) tags.push(`Govee ${data.govee_ip}`);
      if (data.lifx_connected) tags.push(`LIFX ${data.lifx_ip}`);
      if (data.ha_connected) tags.push(`Home Assistant (${data.ha_entity})`);

      this.backendDetail = `Bridge → ${tags.join(' + ')}`;
      this.minIntervalMs = data.msi_connected ? 50 : 18; // Up to ~55 FPS for UDP/DDP/Art-Net/sACN/OpenRGB!

      this.txCount = 0;
      this.lastTxFpsTime = performance.now();
      this.txFps = 0;
      this.updateStatus('connected', this.backendDetail);
      return true;
    } catch (err: any) {
      const reason =
        err?.name === 'AbortError'
          ? `Connection timed out to ${this.baseUrl}`
          : err?.message || `Failed to reach bridge at ${this.baseUrl}`;
      this.updateStatus('error', `${reason}. Make sure bridge.py is running on your PC.`);
      return false;
    }
  }

  public async disconnect(): Promise<void> {
    this.isSending = false;
    this.txFps = 0;
    if (this.status === 'connected') {
      try {
        await fetch(`${this.baseUrl}/api/frame`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-Bytes-Per-Pixel': String(this.frameBpp) },
          body: new Uint8Array(this.frameLength),
          keepalive: true,
          signal: AbortSignal.timeout(1800),
        });
      } catch {
        // ignore blackout error
      }
    }
    this.updateStatus('disconnected', 'Disconnected');
  }

  public async fetchOpenRgbDevices(): Promise<OpenRgbZoneOption[]> {
    if (this.status !== 'connected') return [];
    try {
      const res = await fetch(`${this.baseUrl}/api/openrgb/devices`);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data?.zones) ? data.zones : [];
    } catch {
      return [];
    }
  }

  public async selectOpenRgbTarget(deviceIndex: number, zoneIndex: number): Promise<boolean> {
    if (this.status !== 'connected') return false;
    try {
      const res = await fetch(`${this.baseUrl}/api/openrgb/select`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_index: deviceIndex, zone_index: zoneIndex }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public async sendFrame(
    pixels: RGB[],
    brightness: number,
    colorOrder: ColorOrder = 'RGB',
    applyGamma = true,
    extra: Partial<FrameEncodeOptions> = {},
    immediate = false
  ): Promise<void> {
    if (this.status !== 'connected' || this.isSending || pixels.length === 0) {
      return;
    }

    const now = performance.now();
    if (!immediate && now - this.lastSendTime < this.minIntervalMs) {
      return;
    }
    this.lastSendTime = now;

    const bpp = isRgbwColorOrder(colorOrder) ? 4 : 3;
    this.rawBuf = encodeRawRgbBytes(
      pixels,
      {
        brightness,
        colorOrder,
        perPixelColorOrders: extra.perPixelColorOrders,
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

    const payload = this.rawBuf.slice(0, pixels.length * bpp);
    this.frameLength = payload.length;
    this.frameBpp = bpp;

    try {
      this.isSending = true;
      const res = await fetch(`${this.baseUrl}/api/frame`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Bytes-Per-Pixel': String(bpp),
        },
        body: payload,
        signal: AbortSignal.timeout(1800),
        keepalive: immediate && brightness === 0,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      this.consecutiveErrors = 0;
      this.txCount++;
      const tNow = performance.now();
      if (tNow - this.lastTxFpsTime >= 1000) {
        this.txFps = Math.round((this.txCount * 1000) / (tNow - this.lastTxFpsTime));
        this.txCount = 0;
        this.lastTxFpsTime = tNow;
      }
    } catch (error) {
      this.consecutiveErrors++;
      if (immediate) throw error;
      if (this.consecutiveErrors >= 8) {
        this.isSending = false;
        this.updateStatus('disconnected', 'Bridge connection lost');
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
