import { ColorOrder, ConnectionStatus, RGB, SerialProtocol } from '../types';
import {
  bytesPerPixel,
  computeMinFrameIntervalMs,
  encodeAdalightFrame,
  encodeTpm2Frame,
  FrameEncodeOptions,
} from './protocol';

export class WebSerialDriver {
  private port: any = null;
  private writer: any = null;
  private status: ConnectionStatus = 'disconnected';
  private onStatusChange?: (status: ConnectionStatus, message?: string) => void;
  private isWriting = false;
  private isReady = false;
  private lastSendTime = 0;
  private baudRate = 115200;
  private protocol: SerialProtocol = 'adalight';
  private lastNumLeds = 150;
  private lastColorOrder: ColorOrder = 'RGB';
  private frameBuf: Uint8Array | null = null;
  private consecutiveErrors = 0;
  private txCount = 0;
  private lastTxFpsTime = performance.now();
  private txFps = 0;
  private readonly handlePortDisconnect = (ev: any) => {
    if (this.port && (!ev?.target || ev.target === this.port)) {
      this.port = null;
      this.writer = null;
      this.isReady = false;
      this.isWriting = false;
      this.updateStatus('disconnected', 'USB strip unplugged');
    }
  };

  constructor(onStatusChange?: (status: ConnectionStatus, message?: string) => void) {
    this.onStatusChange = onStatusChange;
  }

  public isSupported(): boolean {
    return 'serial' in navigator;
  }

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public getTxFps(): number {
    return this.txFps;
  }

  public setProtocol(protocol: SerialProtocol): void {
    this.protocol = protocol;
  }

  public async connect(baudRate = 115200, protocol: SerialProtocol = 'adalight'): Promise<boolean> {
    if (!this.isSupported()) {
      this.updateStatus('error', 'Web Serial API is not supported in this browser. Please use Chrome, Edge, or Opera on Windows, Linux, Mac, or Android with OTG.');
      return false;
    }

    try {
      this.baudRate = baudRate;
      this.protocol = protocol;
      this.consecutiveErrors = 0;
      this.updateStatus('connecting', 'Waiting for port selection...');
      const port = await (navigator as any).serial.requestPort();
      return await this.openPort(port, baudRate);
    } catch (err: any) {
      this.updateStatus('error', err?.message || 'Failed to open serial port');
      await this.disconnect();
      return false;
    }
  }

  public async tryAutoReconnect(baudRate = 115200, protocol: SerialProtocol = 'adalight'): Promise<boolean> {
    if (!this.isSupported() || this.status === 'connected') return false;
    try {
      const ports: any[] = (await (navigator as any).serial.getPorts?.()) || [];
      if (ports.length === 0) return false;
      this.baudRate = baudRate;
      this.protocol = protocol;
      this.consecutiveErrors = 0;
      return await this.openPort(ports[0], baudRate);
    } catch {
      return false;
    }
  }

  private async openPort(port: any, baudRate: number): Promise<boolean> {
    try {
      this.port = port;
      await this.port.open({ baudRate });
      this.writer = this.port.writable.getWriter();
      (navigator as any).serial.addEventListener?.('disconnect', this.handlePortDisconnect);

      // Wait 1.8s for the Arduino / microcontroller bootloader reset to settle
      this.updateStatus('connecting', 'Synchronizing with controller...');
      await new Promise((r) => setTimeout(r, 1800));
      if (!this.port || !this.writer) {
        return false;
      }
      this.isReady = true;

      this.updateStatus('connected', `Connected @ ${baudRate} baud`);
      return true;
    } catch (err: any) {
      this.updateStatus('error', err?.message || 'Failed to open serial port');
      await this.disconnect();
      return false;
    }
  }

  public async disconnect(): Promise<void> {
    this.isReady = false;
    this.isWriting = false;
    if (this.isSupported()) {
      (navigator as any).serial.removeEventListener?.('disconnect', this.handlePortDisconnect);
    }
    try {
      if (this.writer) {
        const writer = this.writer;
        try {
          // A TPM2 or RGBW receiver cannot decode a fixed 3-byte Adalight blackout.
          const dark = new Array<RGB>(this.lastNumLeds).fill([0, 0, 0]);
          const encode = this.protocol === 'tpm2' ? encodeTpm2Frame : encodeAdalightFrame;
          await writer.write(encode(dark, { brightness: 0, colorOrder: this.lastColorOrder }));
          await writer.close();
        } catch {
          // ignore stream close errors
        } finally {
          writer.releaseLock?.();
        }
        this.writer = null;
      }
      if (this.port) {
        try {
          await this.port.close();
        } catch {
          // ignore port close errors
        }
        this.port = null;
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
    if (!this.writer || this.status !== 'connected' || !this.isReady || this.isWriting) {
      return;
    }

    const numLeds = pixels.length;
    if (numLeds <= 0) {
      return;
    }
    this.lastNumLeds = numLeds;
    this.lastColorOrder = colorOrder;

    // Dynamically pace frames to the serial link capacity (10 bits/byte in 8N1)
    const minIntervalMs = computeMinFrameIntervalMs(numLeds, this.baudRate, bytesPerPixel(colorOrder));
    const now = performance.now();
    if (!immediate && now - this.lastSendTime < minIntervalMs) {
      return;
    }
    this.lastSendTime = now;

    const encOpts: FrameEncodeOptions = {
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
    };

    this.frameBuf =
      this.protocol === 'tpm2'
        ? encodeTpm2Frame(pixels, encOpts, this.frameBuf)
        : encodeAdalightFrame(pixels, encOpts, this.frameBuf);
    const buffer = this.frameBuf;

    try {
      this.isWriting = true;
      await this.writer.write(buffer);
      this.consecutiveErrors = 0;
      this.txCount++;
      const tNow = performance.now();
      if (tNow - this.lastTxFpsTime >= 1000) {
        this.txFps = Math.round((this.txCount * 1000) / (tNow - this.lastTxFpsTime));
        this.txCount = 0;
        this.lastTxFpsTime = tNow;
      }
    } catch (err: any) {
      this.consecutiveErrors++;
      if (immediate) throw err;
      console.warn('Serial write dropped frame:', err);
      const isFatal =
        err?.name === 'NetworkError' ||
        err?.name === 'InvalidStateError' ||
        this.consecutiveErrors >= 5;
      if (isFatal) {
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
    if (this.onStatusChange) {
      this.onStatusChange(status, message);
    }
  }
}
