import { ColorOrder, ConnectionStatus, RGB } from '../types';
import { encodeAsusAuraDirectPackets, FrameEncodeOptions } from './protocol';

const ASUS_VID = 0x0b05;
const ASUS_AURA_PIDS = [0x18f3, 0x1939, 0x19af, 0x1872, 0x18a3, 0x18a5];

/**
 * Direct Browser WebHID Driver for ASUS Aura USB Motherboards & ROG Aura Terminals
 * (ROG Strix / TUF / Prime / ProArt Z590/Z690/Z790/Z890/X570/X670/X870/B550/B650/B850).
 * Uses verified Report ID 0xEC direct-mode chunked output reports (20 LEDs/packet).
 */
export class WebHidAsusDriver {
  private device: any = null;
  private status: ConnectionStatus = 'disconnected';
  private onStatusChange?: (status: ConnectionStatus, message?: string) => void;
  private isWriting = false;
  private channel = 0;
  private lastLedCount = 96;
  private consecutiveErrors = 0;
  private txCount = 0;
  private lastTxFpsTime = performance.now();
  private txFps = 0;

  private readonly handleDisconnect = (ev: any) => {
    if (this.device && ev?.device === this.device) {
      this.device = null;
      this.isWriting = false;
      this.txFps = 0;
      this.updateStatus('disconnected', 'ASUS Aura USB controller disconnected');
    }
  };

  constructor(onStatusChange?: (status: ConnectionStatus, message?: string) => void) {
    this.onStatusChange = onStatusChange;
  }

  public isSupported(): boolean {
    return typeof navigator !== 'undefined' && 'hid' in navigator;
  }

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public getTxFps(): number {
    return this.txFps;
  }

  public setChannel(channel: number): void {
    this.channel = Math.max(0, Math.min(3, Math.floor(channel)));
  }

  public async connect(channel = 0): Promise<boolean> {
    if (!this.isSupported()) {
      this.updateStatus(
        'error',
        'WebHID API is not supported in this browser. Use Chrome or Edge on Windows/Linux/macOS, or connect via the OpenRGB Bridge.'
      );
      return false;
    }

    try {
      this.channel = Math.max(0, Math.min(3, Math.floor(channel)));
      this.consecutiveErrors = 0;
      this.updateStatus('connecting', 'Select ASUS Aura USB Controller...');

      const hid = (navigator as any).hid;
      const devices = await hid.requestDevice({
        filters: ASUS_AURA_PIDS.map((productId) => ({ vendorId: ASUS_VID, productId })),
      });

      if (!devices || devices.length === 0) {
        this.updateStatus('disconnected', 'No ASUS Aura device selected');
        return false;
      }

      return await this.openDevice(devices[0]);
    } catch (err: any) {
      this.updateStatus(
        'error',
        `${err?.message || 'Failed to open ASUS Aura USB device'}. Close Armoury Crate / OpenRGB before connecting.`
      );
      await this.disconnect();
      return false;
    }
  }

  public async tryAutoReconnect(channel = 0): Promise<boolean> {
    if (!this.isSupported() || this.status === 'connected') return false;
    try {
      const hid = (navigator as any).hid;
      const granted: any[] = (await hid.getDevices?.()) || [];
      const match = granted.find((d) => d.vendorId === ASUS_VID && ASUS_AURA_PIDS.includes(d.productId));
      if (!match) return false;
      this.channel = Math.max(0, Math.min(3, Math.floor(channel)));
      this.consecutiveErrors = 0;
      return await this.openDevice(match);
    } catch {
      return false;
    }
  }

  private async openDevice(dev: any): Promise<boolean> {
    try {
      const hid = (navigator as any).hid;
      if (!dev.opened) {
        await dev.open();
      }
      this.device = dev;
      hid.addEventListener?.('disconnect', this.handleDisconnect);

      this.txCount = 0;
      this.lastTxFpsTime = performance.now();
      this.txFps = 0;

      this.updateStatus('connected', `ASUS Aura Ch${this.channel + 1} (WebHID Live)`);
      return true;
    } catch (err: any) {
      this.updateStatus(
        'error',
        `${err?.message || 'Failed to open ASUS Aura USB device'}. Close Armoury Crate / OpenRGB before connecting.`
      );
      await this.disconnect();
      return false;
    }
  }

  public async disconnect(): Promise<void> {
    this.isWriting = false;
    this.txFps = 0;
    if (this.isSupported()) {
      (navigator as any).hid.removeEventListener?.('disconnect', this.handleDisconnect);
    }
    try {
      if (this.device) {
        try {
          const black = new Array<RGB>(this.lastLedCount).fill([0, 0, 0]);
          const pkts = encodeAsusAuraDirectPackets(black, this.channel, { brightness: 0, applyGamma: false });
          for (const pkt of pkts) {
            await this.device.sendReport(0xec, pkt);
          }
        } catch {
          // ignore blackout error
        }
        try {
          await this.device.close();
        } catch {
          // ignore close error
        }
        this.device = null;
      }
    } finally {
      this.updateStatus('disconnected', 'Disconnected');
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
    if (!this.device || this.status !== 'connected' || this.isWriting || pixels.length === 0) {
      return;
    }

    const clampedPixels = pixels.length > 240 ? pixels.slice(0, 240) : pixels;
    this.lastLedCount = clampedPixels.length;
    const packets = encodeAsusAuraDirectPackets(clampedPixels, this.channel, {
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
    });

    try {
      this.isWriting = true;
      for (const pkt of packets) {
        await this.device.sendReport(0xec, pkt);
      }
      this.consecutiveErrors = 0;
      this.txCount++;
      const now = performance.now();
      if (now - this.lastTxFpsTime >= 1000) {
        this.txFps = Math.round((this.txCount * 1000) / (now - this.lastTxFpsTime));
        this.txCount = 0;
        this.lastTxFpsTime = now;
      }
    } catch (error) {
      this.consecutiveErrors++;
      if (immediate) throw error;
      if (this.consecutiveErrors >= 5) {
        this.isWriting = false;
        await this.disconnect();
        return;
      }
    } finally {
      this.isWriting = false;
    }
  }

  private updateStatus(status: ConnectionStatus, message?: string) {
    this.status = status;
    this.onStatusChange?.(status, message);
  }
}
