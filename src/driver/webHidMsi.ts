import { ColorOrder, ConnectionStatus, MsiHeaderId, RGB } from '../types';
import {
  encodeMsi761ConfigReport,
  encodeMsi761FrameReport,
  FrameEncodeOptions,
} from './protocol';

const MSI_VID = 0x0db0;
const MSI_PID_761 = 0x0076;

/**
 * Pure Peak-Hold Transient Latching helper for lower-FPS hardware (e.g. 10 FPS MSI WebHID):
 * blends live pixels with peak transient spikes latched while the previous HID packet was in flight,
 * ensuring sharp kicks, snares, and camera-pop strobes are never dropped between USB reports!
 */
export function mergePeakHoldPixels(live: readonly RGB[], latchedPeak: readonly RGB[] | null, boostWeight = 0.72): RGB[] {
  if (!latchedPeak || latchedPeak.length !== live.length) {
    return live.map((p) => [p[0], p[1], p[2]]);
  }
  const w = Math.max(0, Math.min(1, boostWeight));
  return live.map((p, i) => {
    const pk = latchedPeak[i];
    return [
      Math.max(p[0], p[0] * (1 - w) + pk[0] * w),
      Math.max(p[1], p[1] * (1 - w) + pk[1] * w),
      Math.max(p[2], p[2] * (1 - w) + pk[2] * w),
    ];
  });
}

/**
 * Direct Browser WebHID Driver for MSI Mystic Light 761-byte Motherboards
 * (AMD X870 / B850 & Intel Z890 series — e.g. MSI MAG X870 TOMAHAWK WIFI).
 * Requires zero companion software in Chrome / Edge on Windows 11.
 */
export class WebHidMsiDriver {
  private device: any = null;
  private status: ConnectionStatus = 'disconnected';
  private onStatusChange?: (status: ConnectionStatus, message?: string) => void;
  private isWriting = false;
  private headerId: MsiHeaderId = 'jargb1';
  private configuredLedCount = 96;
  private frameBuf: Uint8Array | null = null;
  private latchedPeakPixels: RGB[] | null = null;
  private consecutiveErrors = 0;
  private txCount = 0;
  private lastTxFpsTime = performance.now();
  private txFps = 0;

  private readonly handleDisconnect = (ev: any) => {
    if (this.device && ev?.device === this.device) {
      this.device = null;
      this.isWriting = false;
      this.txFps = 0;
      this.updateStatus('disconnected', 'MSI Mystic Light device disconnected');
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

  public setHeader(headerId: MsiHeaderId): void {
    this.headerId = headerId;
  }

  public async connect(ledCount = 96, headerId: MsiHeaderId = 'jargb1'): Promise<boolean> {
    if (!this.isSupported()) {
      this.updateStatus(
        'error',
        'WebHID API is not supported in this browser. Use Chrome or Edge on Windows 11, or connect via the Wi-Fi Companion Bridge.'
      );
      return false;
    }

    try {
      this.headerId = headerId;
      this.configuredLedCount = Math.max(1, Math.min(240, ledCount));
      this.consecutiveErrors = 0;
      this.updateStatus('connecting', 'Select MSI Mystic Light (0DB0:0076)...');

      const hid = (navigator as any).hid;
      const devices = await hid.requestDevice({
        filters: [{ vendorId: MSI_VID, productId: MSI_PID_761 }],
      });

      if (!devices || devices.length === 0) {
        this.updateStatus('disconnected', 'No device selected');
        return false;
      }

      return await this.openDevice(devices[0], headerId, this.configuredLedCount);
    } catch (err: any) {
      const msg = err?.message || 'Failed to open MSI Mystic Light WebHID device';
      this.updateStatus('error', `${msg}. Make sure no other app (OpenRGB / MSI Center / Python script) is holding the controller.`);
      await this.disconnect();
      return false;
    }
  }

  /**
   * Zero-click reconnect using previously granted WebHID device permissions.
   * Requires no user gesture and never opens a browser permission dialog.
   */
  public async tryAutoReconnect(ledCount = 96, headerId: MsiHeaderId = 'jargb1'): Promise<boolean> {
    if (!this.isSupported() || this.status === 'connected') return false;
    try {
      const hid = (navigator as any).hid;
      const granted: any[] = (await hid.getDevices?.()) || [];
      const match = granted.find((d) => d.vendorId === MSI_VID && d.productId === MSI_PID_761);
      if (!match) return false;
      this.headerId = headerId;
      this.configuredLedCount = Math.max(1, Math.min(240, ledCount));
      this.consecutiveErrors = 0;
      return await this.openDevice(match, headerId, this.configuredLedCount);
    } catch {
      return false;
    }
  }

  private async openDevice(dev: any, headerId: MsiHeaderId, ledCount: number): Promise<boolean> {
    try {
      const hid = (navigator as any).hid;
      if (!dev.opened) {
        await dev.open();
      }
      this.device = dev;
      hid.addEventListener?.('disconnect', this.handleDisconnect);

      // Read-enable feature reports (matches OpenRGB MSIMotherboard761Controller init)
      this.updateStatus('connecting', 'Initializing MSI 761-byte ARGB controller...');
      try {
        await dev.receiveFeatureReport(0x50);
      } catch {
        // Some firmware revisions ignore initial read; safe to proceed
      }
      try {
        await dev.receiveFeatureReport(0x51);
      } catch {
        // ignore
      }

      const configPayload = encodeMsi761ConfigReport(ledCount);
      await dev.sendFeatureReport(0x50, configPayload);

      this.txCount = 0;
      this.lastTxFpsTime = performance.now();
      this.txFps = 0;

      const labelMap: Record<MsiHeaderId, string> = {
        jargb1: 'JARGB_V2_1',
        jargb2: 'JARGB_V2_2',
        jargb3: 'JARGB_V2_3',
        jaf: 'JAF_1',
      };
      this.updateStatus('connected', `MSI ${labelMap[headerId]} (WebHID Live)`);
      return true;
    } catch (err: any) {
      const msg = err?.message || 'Failed to open MSI Mystic Light WebHID device';
      this.updateStatus('error', `${msg}. Make sure no other app (OpenRGB / MSI Center / Python script) is holding the controller.`);
      await this.disconnect();
      return false;
    }
  }

  public async updateLedCount(ledCount: number): Promise<void> {
    const clamped = Math.max(1, Math.min(240, ledCount));
    if (!this.device || this.status !== 'connected' || clamped === this.configuredLedCount) {
      return;
    }
    this.configuredLedCount = clamped;
    try {
      const configPayload = encodeMsi761ConfigReport(clamped);
      await this.device.sendFeatureReport(0x50, configPayload);
    } catch {
      // ignore transient resize error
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
          const black = new Array<RGB>(this.configuredLedCount).fill([0, 0, 0]);
          const payload = encodeMsi761FrameReport(black, this.headerId, { brightness: 0, applyGamma: false });
          await this.device.sendFeatureReport(0x51, payload);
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
    if (!this.device || this.status !== 'connected') {
      return;
    }

    const numLeds = Math.min(240, pixels.length);
    if (numLeds <= 0) return;

    // While a 100ms HID packet is in flight, peak-latch sharp transient spikes so beat punches aren't skipped!
    if (this.isWriting) {
      if (!this.latchedPeakPixels || this.latchedPeakPixels.length !== numLeds) {
        this.latchedPeakPixels = pixels.slice(0, numLeds).map((p) => [p[0], p[1], p[2]]);
      } else {
        for (let i = 0; i < numLeds; i++) {
          const p = pixels[i];
          const lp = this.latchedPeakPixels[i];
          if (p[0] > lp[0]) lp[0] = p[0];
          if (p[1] > lp[1]) lp[1] = p[1];
          if (p[2] > lp[2]) lp[2] = p[2];
        }
      }
      return;
    }

    const txPixels = this.latchedPeakPixels
      ? mergePeakHoldPixels(pixels.slice(0, numLeds), this.latchedPeakPixels, 0.72)
      : pixels;
    this.latchedPeakPixels = null;

    if (numLeds !== this.configuredLedCount) {
      this.configuredLedCount = numLeds;
      try {
        await this.device.sendFeatureReport(0x50, encodeMsi761ConfigReport(numLeds));
      } catch {
        // ignore
      }
    }

    this.frameBuf = encodeMsi761FrameReport(
      txPixels,
      this.headerId,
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
      this.frameBuf
    );

    try {
      this.isWriting = true;
      await this.device.sendFeatureReport(0x51, this.frameBuf);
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
