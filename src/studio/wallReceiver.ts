import type { Frame as WallFrame } from '../walls/display';
import { MatrixPreview } from './matrixPreview';

// Session only. Never install these pixels as a MediaDeck or write to the
// show engine, recorder, worker, DMX, or a saved project.
export class WallReceiver {
  private child?: Window;
  private port?: MessagePort;
  private timer?: number;
  private bitmap?: ImageBitmap;
  private matrix = new MatrixPreview();

  constructor(private readonly changed: (stateChanged: boolean) => void) {}
  get connected() {
    return !!this.child;
  }
  get live() {
    return !!this.bitmap;
  }
  /** Latest live Wall Studio ImageBitmap for GPU LED-surface texturing. */
  get source(): ImageBitmap | undefined {
    return this.bitmap;
  }

  open() {
    if (this.child && !this.child.closed && this.port) {
      this.child.focus();
      return;
    }
    this.stop();
    const popup = window.open(
      './walls.html?panel=sources&return=studio',
      '_blank',
      'popup,width=1180,height=820',
    );
    if (!popup) throw Error('Allow a window for Wall Studio and try again.');
    this.child = popup;
    window.addEventListener('message', this.accept);
    this.timer = window.setInterval(() => {
      if (popup.closed) this.stop();
    }, 500);
    this.changed(true);
  }

  private accept = (event: MessageEvent) => {
    if (
      event.origin !== location.origin ||
      event.source !== this.child ||
      event.data !== 'open-ambilight:wall-program' ||
      event.ports.length !== 1
    )
      return;
    const port = event.ports[0];
    this.port?.close();
    this.clear();
    this.port = port;
    port.onmessage = ({ data }) => {
      if (port !== this.port) return;
      if (data === 'stop') return this.clear();
      if (!(data?.bitmap instanceof ImageBitmap)) return;
      const first = !this.bitmap;
      this.bitmap?.close();
      this.bitmap = data.bitmap;
      port.postMessage(data.id);
      this.changed(first);
    };
    port.postMessage('ready');
  };

  private clear() {
    this.bitmap?.close();
    this.bitmap = undefined;
    this.matrix.clear();
    this.changed(true);
  }

  stop() {
    if (!this.child) return;
    window.removeEventListener('message', this.accept);
    clearInterval(this.timer);
    this.child = undefined;
    this.port?.postMessage('close');
    this.port?.close();
    this.port = undefined;
    this.clear();
  }

  surface(frame: WallFrame, power: number): WallFrame {
    if (!this.bitmap) return frame;
    return {
      ...frame,
      gain: 100 * power,
      source: this.bitmap,
      mix: 100,
      mask: 0,
      mesh: false,
      fit: 0,
      blend: 0,
      photo: undefined,
      patterns: undefined,
      weights: undefined,
    };
  }

  panels(frame: import('./engine').Frame, show: import('./model').Show) {
    return this.bitmap ? this.matrix.apply(frame, show, this.bitmap) : frame;
  }
}
