import { describe, expect, it, vi } from 'vitest';
import {
  describeConnectionStatus,
  HardwareTransport,
  TransportController,
} from '../transportController';
import { ConnectionStatus, RGB } from '../../types';
import { FrameEncodeOptions } from '../../driver/protocol';

function createMockTransport(initialStatus: ConnectionStatus = 'disconnected') {
  let status: ConnectionStatus = initialStatus;
  const connect = vi.fn(async (_baudRate: number) => {
    status = 'connected';
    return true;
  });
  const disconnect = vi.fn(async () => {
    status = 'disconnected';
  });
  const sendFrame = vi.fn(
    async (
      _pixels: RGB[],
      _brightness: number,
      _colorOrder: 'RGB' | 'GRB' | 'BGR',
      _applyGamma: boolean,
      _extra?: Partial<FrameEncodeOptions>
    ) => {}
  );

  const transport: HardwareTransport = {
    getStatus: () => status,
    connect,
    disconnect,
    sendFrame,
  };

  return {
    transport,
    setStatus: (next: ConnectionStatus) => {
      status = next;
    },
    connect,
    disconnect,
    sendFrame,
  };
}

describe('describeConnectionStatus', () => {
  it('returns live emerald badge and Disconnect button when connected', () => {
    const view = describeConnectionStatus('connected');
    expect(view.statusLabel).toBe('Hardware Live (Streaming)');
    expect(view.buttonText).toBe('Disconnect Strip');
    expect(view.pillClassName).toContain('emerald');
    expect(view.alertMessage).toBeNull();
  });

  it('returns amber connecting badge with custom message and preserves existing button', () => {
    const view = describeConnectionStatus('connecting', 'Synchronizing with controller...');
    expect(view.statusLabel).toBe('Synchronizing with controller...');
    expect(view.pillClassName).toContain('amber');
    expect(view.buttonText).toBeNull();
    expect(view.buttonClassName).toBeNull();
    expect(view.alertMessage).toBeNull();
  });

  it('returns default connecting label when message is omitted', () => {
    expect(describeConnectionStatus('connecting').statusLabel).toBe('Connecting...');
  });

  it('returns red disconnected badge and alerts only on error with message', () => {
    const disconnected = describeConnectionStatus('disconnected', 'USB strip unplugged');
    expect(disconnected.statusLabel).toBe('Disconnected (Simulator Only)');
    expect(disconnected.buttonText).toBe('Connect USB Strip');
    expect(disconnected.alertMessage).toBeNull();

    const errored = describeConnectionStatus('error', 'Web Serial API is not supported');
    expect(errored.statusLabel).toBe('Disconnected (Simulator Only)');
    expect(errored.buttonText).toBe('Connect USB Strip');
    expect(errored.alertMessage).toBe('Web Serial API is not supported');
  });
});

describe('TransportController', () => {
  it('toggles between connecting and disconnecting with the requested baud rate', async () => {
    const mock = createMockTransport('disconnected');
    const controller = new TransportController(mock.transport);

    expect(controller.getStatus()).toBe('disconnected');
    expect(await controller.toggleConnection(230400)).toBe('connected');
    expect(mock.connect).toHaveBeenCalledWith(230400);

    expect(await controller.toggleConnection(230400)).toBe('disconnected');
    expect(mock.disconnect).toHaveBeenCalledTimes(1);
  });

  it('ignores duplicate toggle requests while already connecting', async () => {
    const mock = createMockTransport('connecting');
    const controller = new TransportController(mock.transport);

    expect(await controller.toggleConnection(115200)).toBe('connecting');
    expect(mock.connect).not.toHaveBeenCalled();
    expect(mock.disconnect).not.toHaveBeenCalled();
  });

  it('dispatches frames only when connected and forwards calibration options', () => {
    const mock = createMockTransport('disconnected');
    const controller = new TransportController(mock.transport);
    const pixels: RGB[] = [[1, 0.5, 0.25]];
    const dispatchSettings = {
      brightness: 0.8,
      colorOrder: 'GRB' as const,
      applyGamma: true,
      whiteBalance: [1, 0.9, 0.8] as [number, number, number],
      reverseStrip: true,
      startOffset: 12,
    };

    controller.dispatchFrame(pixels, dispatchSettings);
    expect(mock.sendFrame).not.toHaveBeenCalled();

    mock.setStatus('connected');
    controller.dispatchFrame(pixels, dispatchSettings);
    expect(mock.sendFrame).toHaveBeenCalledTimes(1);
    expect(mock.sendFrame).toHaveBeenCalledWith(pixels, 0.8, 'GRB', true, {
      whiteBalance: [1, 0.9, 0.8],
      reverse: true,
      startOffset: 12,
    });
  });

  it('catches rejected connect() and disconnect() and resets isToggling in finally', async () => {
    const mock = createMockTransport('disconnected');
    const onError = vi.fn();
    const controller = new TransportController(mock.transport, { onError });

    const connectError = new Error('Port busy');
    mock.connect.mockRejectedValueOnce(connectError);

    expect(await controller.toggleConnection(115200)).toBe('disconnected');
    expect(onError).toHaveBeenCalledWith(connectError, 'connect');

    // Subsequent toggle succeeds because isToggling was cleared in finally
    expect(await controller.toggleConnection(115200)).toBe('connected');
    expect(mock.connect).toHaveBeenCalledTimes(2);

    const disconnectError = new Error('Stream locked');
    mock.disconnect.mockRejectedValueOnce(disconnectError);

    expect(await controller.toggleConnection(115200)).toBe('connected');
    expect(onError).toHaveBeenCalledWith(disconnectError, 'disconnect');

    // Subsequent disconnect succeeds because isToggling was cleared in finally
    expect(await controller.toggleConnection(115200)).toBe('disconnected');
    expect(mock.disconnect).toHaveBeenCalledTimes(2);
  });

  it('catches rejected sendFrame() promises without unhandled rejections', async () => {
    const mock = createMockTransport('connected');
    const onError = vi.fn();
    const sendError = new Error('USB write aborted');
    mock.sendFrame.mockRejectedValueOnce(sendError);

    const controller = new TransportController(mock.transport, { onError });
    controller.dispatchFrame([[1, 0, 0]], {
      brightness: 1,
      colorOrder: 'RGB',
      applyGamma: true,
      whiteBalance: [1, 1, 1],
      reverseStrip: false,
      startOffset: 0,
    });

    await Promise.resolve();
    await Promise.resolve();

    expect(onError).toHaveBeenCalledWith(sendError, 'sendFrame');

    // Default fallback uses console.warn when no onError hook is registered
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fallbackError = new Error('Fallback serial write error');
      mock.sendFrame.mockRejectedValueOnce(fallbackError);
      const fallbackController = new TransportController(mock.transport);
      fallbackController.dispatchFrame([[0, 1, 0]], {
        brightness: 1,
        colorOrder: 'RGB',
        applyGamma: false,
        whiteBalance: [1, 1, 1],
        reverseStrip: false,
        startOffset: 0,
      });

      await Promise.resolve();
      await Promise.resolve();

      expect(warnSpy).toHaveBeenCalledWith('Transport sendFrame failed:', fallbackError);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
