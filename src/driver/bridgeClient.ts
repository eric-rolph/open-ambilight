import { ConnectionStatus, RGB } from '../types';
import { encodeRawRgbBytes, FrameEncodeOptions } from './protocol';

export interface BridgeStatusInfo {
  backend: string;
  connected: boolean;
  detail: string;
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
      const active = Boolean(data.msi_connected || data.serial_connected);
      if (!active) {
        throw new Error('Bridge is online, but no hardware backend is attached (run bridge.py --msi-jargb 1 or --serial-port COMx).');
      }

      if (data.msi_connected) {
        this.backendDetail = `Bridge → MSI ${data.msi_header || 'JARGB_V2_1'}`;
        this.minIntervalMs = 50; // MSI HID naturally blocks ~93ms
      } else {
        this.backendDetail = `Bridge → Serial ${data.serial_port}`;
        this.minIntervalMs = 30;
      }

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
          headers: { 'Content-Type': 'application/octet-stream' },
          body: new Uint8Array(96 * 3),
        });
      } catch {
        // ignore blackout error
      }
    }
    this.updateStatus('disconnected', 'Disconnected');
  }

  public async sendFrame(
    pixels: RGB[],
    brightness: number,
    colorOrder: 'RGB' | 'GRB' | 'BGR' = 'RGB',
    applyGamma = true,
    extra: Partial<FrameEncodeOptions> = {}
  ): Promise<void> {
    if (this.status !== 'connected' || this.isSending || pixels.length === 0) {
      return;
    }

    const now = performance.now();
    if (now - this.lastSendTime < this.minIntervalMs) {
      return;
    }
    this.lastSendTime = now;

    this.rawBuf = encodeRawRgbBytes(
      pixels,
      {
        brightness,
        colorOrder,
        applyGamma,
        whiteBalance: extra.whiteBalance,
        reverse: extra.reverse,
        startOffset: extra.startOffset,
      },
      this.rawBuf,
      0
    );

    const payload = this.rawBuf.slice(0, pixels.length * 3);

    try {
      this.isSending = true;
      const res = await fetch(`${this.baseUrl}/api/frame`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: payload,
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
    } catch {
      this.consecutiveErrors++;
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
