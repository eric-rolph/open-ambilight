import { AppSettings, ConnectionStatus, RGB } from '../types';
import { FrameEncodeOptions } from '../driver/protocol';

export interface HardwareTransport {
  getStatus(): ConnectionStatus;
  connect(baudRate: number): Promise<boolean>;
  disconnect(): Promise<void>;
  sendFrame(
    pixels: RGB[],
    brightness: number,
    colorOrder: AppSettings['colorOrder'],
    applyGamma: boolean,
    extra?: Partial<FrameEncodeOptions>
  ): Promise<void>;
}

export interface ConnectionViewState {
  pillClassName: string;
  dotClassName: string;
  statusLabel: string;
  buttonText: string | null;
  buttonClassName: string | null;
  alertMessage: string | null;
}

export function describeConnectionStatus(
  status: ConnectionStatus,
  message?: string
): ConnectionViewState {
  if (status === 'connected') {
    return {
      pillClassName:
        'flex items-center space-x-2 px-3 py-1.5 rounded-full text-xs font-mono bg-emerald-950/50 text-emerald-400 border border-emerald-800/50',
      dotClassName: 'w-2 h-2 rounded-full bg-emerald-400 animate-pulse',
      statusLabel: 'Hardware Live (Streaming)',
      buttonText: 'Disconnect Strip',
      buttonClassName:
        'px-4 py-1.5 rounded-lg text-xs font-semibold bg-red-500 hover:bg-red-400 text-white transition-all shadow-md active:scale-95 cursor-pointer',
      alertMessage: null,
    };
  }

  if (status === 'connecting') {
    return {
      pillClassName:
        'flex items-center space-x-2 px-3 py-1.5 rounded-full text-xs font-mono bg-amber-950/50 text-amber-400 border border-amber-800/50',
      dotClassName: 'w-2 h-2 rounded-full bg-amber-400 animate-spin',
      statusLabel: message || 'Connecting...',
      buttonText: null,
      buttonClassName: null,
      alertMessage: null,
    };
  }

  return {
    pillClassName:
      'flex items-center space-x-2 px-3 py-1.5 rounded-full text-xs font-mono bg-red-950/40 text-red-400 border border-red-800/40',
    dotClassName: 'w-2 h-2 rounded-full bg-red-500',
    statusLabel: 'Disconnected (Simulator Only)',
    buttonText: 'Connect USB Strip',
    buttonClassName:
      'px-4 py-1.5 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-black transition-all shadow-md shadow-cyan-500/20 active:scale-95 cursor-pointer',
    alertMessage: status === 'error' && message ? message : null,
  };
}

export type FrameDispatchSettings = Pick<
  AppSettings,
  'brightness' | 'colorOrder' | 'applyGamma' | 'whiteBalance' | 'reverseStrip' | 'startOffset'
>;

export type TransportErrorOperation = 'connect' | 'disconnect' | 'sendFrame';

export interface TransportControllerOptions {
  onError?: (error: unknown, operation: TransportErrorOperation) => void;
}

export class TransportController {
  private readonly transport: HardwareTransport;
  private onError?: (error: unknown, operation: TransportErrorOperation) => void;
  private isToggling = false;

  constructor(transport: HardwareTransport, options?: TransportControllerOptions) {
    this.transport = transport;
    this.onError = options?.onError;
  }

  public setOnError(onError?: (error: unknown, operation: TransportErrorOperation) => void): void {
    this.onError = onError;
  }

  private handleError(error: unknown, operation: TransportErrorOperation): void {
    if (this.onError) {
      this.onError(error, operation);
    } else {
      console.warn(`Transport ${operation} failed:`, error);
    }
  }

  public getStatus(): ConnectionStatus {
    return this.transport.getStatus();
  }

  public async toggleConnection(baudRate: number): Promise<ConnectionStatus> {
    if (this.isToggling || this.transport.getStatus() === 'connecting') {
      return this.transport.getStatus();
    }

    this.isToggling = true;
    const operation: TransportErrorOperation =
      this.transport.getStatus() === 'connected' ? 'disconnect' : 'connect';
    try {
      if (operation === 'disconnect') {
        await this.transport.disconnect();
      } else {
        await this.transport.connect(baudRate);
      }
      return this.transport.getStatus();
    } catch (error) {
      this.handleError(error, operation);
      return this.transport.getStatus();
    } finally {
      this.isToggling = false;
    }
  }

  public dispatchFrame(pixels: RGB[], settings: FrameDispatchSettings): void {
    if (this.transport.getStatus() !== 'connected') {
      return;
    }
    try {
      void this.transport
        .sendFrame(
          pixels,
          settings.brightness,
          settings.colorOrder,
          settings.applyGamma,
          {
            whiteBalance: settings.whiteBalance,
            reverse: settings.reverseStrip,
            startOffset: settings.startOffset,
          }
        )
        .catch((error: unknown) => {
          this.handleError(error, 'sendFrame');
        });
    } catch (error) {
      this.handleError(error, 'sendFrame');
    }
  }
}
