import './shared.css';

const MAX_BYTES = 4 * 1024 * 1024;
const current = new WeakMap<MediaStream, () => void>();

export function parsePairingCode(input: string) {
  const match = /^([1-9]\d{3,4})\.([A-Za-z0-9_-]{32})$/.exec(input.trim());
  if (!match || +match[1] < 1024 || +match[1] > 65535)
    throw Error('Paste the pairing code printed by the local bridge.');
  return { base: 'http://127.0.0.1:' + match[1] + '/v1/', token: match[2] };
}

export type SharedInput = {
  code: string;
  status: (text: string) => void;
};
export function releaseShared(stream: MediaStream) {
  current.get(stream)?.();
  current.delete(stream);
}

// Check the baseline JPEG dimensions before allocating a browser bitmap.
export function frameSize(bytes: Uint8Array, maxEdge: number) {
  const invalid = Error('The bridge must send a baseline JPEG up to 1920 × 1080.');
  if (bytes.length > MAX_BYTES || bytes[0] !== 255 || bytes[1] !== 216) throw invalid;
  for (let i = 2; i + 9 < bytes.length;) {
    const tag = bytes[i + 1],
      size = bytes[i + 2] * 256 + bytes[i + 3];
    if (bytes[i] !== 255 || size < 2 || i + size + 2 > bytes.length) throw invalid;
    if (tag === 192) {
      const width = bytes[i + 7] * 256 + bytes[i + 8],
        height = bytes[i + 5] * 256 + bytes[i + 6];
      if (
        size < 8 ||
        bytes[i + 4] !== 8 ||
        !width ||
        !height ||
        width > 1920 ||
        height > 1080 ||
        Math.max(width, height) > maxEdge
      )
        throw invalid;
      return { width, height };
    }
    if (tag !== 219 && tag !== 196 && (tag < 224 || tag > 239)) throw invalid;
    i += 2 + size;
  }
  throw invalid;
}

async function body(response: Response, kind: string, limit: number) {
  const n = Number(response.headers.get('Content-Length'));
  if (
    !response.body ||
    !Number.isInteger(n) ||
    n < 1 ||
    n > limit ||
    response.headers.get('Content-Type') !== kind
  )
    throw Error('Unexpected response from the local bridge.');
  const reader = response.body.getReader();
  const result = new Uint8Array(n);
  let at = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (at + value.length > n) {
      await reader.cancel();
      throw Error('Unexpected frame size.');
    }
    result.set(value, at);
    at += value.length;
  }
  if (at !== n) throw Error('Incomplete frame.');
  return result;
}

function bridge(code: string, signal: AbortSignal) {
  const { base, token } = parsePairingCode(code);
  async function request(path: 'frame' | 'info' | 'publish' | 'stop', payload?: Blob) {
    const response = await fetch(base + path, {
      method: path === 'publish' || path === 'stop' ? 'POST' : 'GET',
      body: payload,
      signal:
        path === 'stop' ? AbortSignal.timeout(2000) : AbortSignal.any([signal, AbortSignal.timeout(4000)]),
      headers: { Authorization: 'Bearer ' + token },
      credentials: 'omit',
      mode: 'cors',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    if (response.status === 401) throw Error('Pairing code expired or incorrect.');
    if (response.status === 503) throw Error('Check the selected sender and its format.');
    if (response.status !== 200 && response.status !== 204) throw Error('Bridge unavailable.');
    return response;
  }
  async function info(direction: 'receive' | 'publish') {
    const meta = JSON.parse(
      new TextDecoder().decode(await body(await request('info'), 'application/json', 1024)),
    );
    if (
      meta?.protocol !== 1 ||
      !['Spout', 'Syphon'].includes(meta.system) ||
      ![10, 15, 24, 30].includes(meta.fps)
    )
      throw Error('Unsupported bridge version.');
    if (meta.direction !== direction)
      throw Error('Choose a code for ' + (direction === 'publish' ? 'publishing.' : 'receiving.'));
    return meta;
  }
  return { request, info };
}

function transport(response: Response) {
  const mode = response.headers.get('X-Transfer') ?? '';
  return ['CPU fallback', 'GL/DX', 'Metal'].includes(mode) ? mode : '';
}

export async function openShared(input: SharedInput, maxEdge: number, signal: AbortSignal) {
  const stop = new AbortController();
  const { request, info } = bridge(input.code, stop.signal);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx || !canvas.captureStream) throw Error('This browser cannot make a video stream from a canvas.');
  let timer = 0,
    stream: MediaStream | undefined;
  const close = () => {
    if (stop.signal.aborted) return;
    stop.abort();
    clearTimeout(timer);
    signal.removeEventListener('abort', close);
    input.status('Disconnected');
  };
  signal.throwIfAborted();
  signal.addEventListener('abort', close, { once: true });
  try {
    const meta = await info('receive');
    const name = meta.system + ' · local feed';
    let last = '';
    async function pull() {
      const response = await request('frame');
      if (response.status === 204) return false;
      const data = await body(response, 'image/jpeg', MAX_BYTES);
      const size = frameSize(data, maxEdge);
      const bitmap = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }));
      try {
        stop.signal.throwIfAborted();
        if (bitmap.width !== size.width || bitmap.height !== size.height)
          throw Error('Frame dimensions changed.');
        if (canvas.width !== size.width || canvas.height !== size.height) {
          canvas.width = size.width;
          canvas.height = size.height;
        }
        ctx!.drawImage(bitmap, 0, 0);
        const status = [meta.system, transport(response), size.width + ' × ' + size.height, 'JPEG']
          .filter(Boolean)
          .join(' · ');
        if (status !== last) input.status((last = status));
        return true;
      } finally {
        bitmap.close();
      }
    }
    const deadline = performance.now() + 6500;
    while (!(await pull())) {
      if (performance.now() > deadline) throw Error('No frames. Check the selected sender.');
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    stream = canvas.captureStream(meta.fps);
    ctx.drawImage(canvas, 0, 0);
    current.set(stream, close);
    const track = stream.getVideoTracks()[0];
    // One request at a time. No stale frames accumulate during slow decoding.
    let lastFrame = performance.now();
    const pump = async () => {
      const start = performance.now();
      try {
        if (stop.signal.aborted || track.readyState !== 'live') return close();
        if (await pull()) lastFrame = performance.now();
        else if (performance.now() - lastFrame > 4000) throw Error('No new bridge frames.');
        if (!stop.signal.aborted)
          timer = window.setTimeout(
            pump,
            Math.max(1, Math.ceil(1000 / meta.fps - (performance.now() - start))),
          );
      } catch {
        if (stop.signal.aborted) return;
        track.stop();
        close();
        track.dispatchEvent(new Event('ended'));
      }
    };
    timer = window.setTimeout(pump, Math.ceil(1000 / meta.fps));
    return { stream, name };
  } catch (error) {
    close();
    if (error instanceof Error && error.name === 'Error') throw error;
    throw Error('Check the local bridge, browser permission and selected origin.');
  }
}

export function mountShared(host: HTMLElement, add: (input: SharedInput) => Promise<void>) {
  host.innerHTML =
    '<details id="gpuInput"><summary>Spout / Syphon <span>Local bridge</span></summary>' +
    '<p>Choose one sender in the <a href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/gpu-sharing.md" target="_blank" rel="noopener">local bridge</a>. Paste its code to preview JPEG frames from this computer.</p>' +
    '<form><input type="password" id="gpuCode" required autocomplete="off" maxlength="40" spellcheck="false" placeholder="Pairing code" aria-label="Local bridge pairing code"><button id="gpuPreview" class="solid">Preview</button></form>' +
    '<small id="gpuState" role="status"></small></details>';
  const form = host.querySelector('form')!;
  const field = host.querySelector('input')!;
  const state = host.querySelector('small')!;
  const trigger = host.querySelector('button')!;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (trigger.disabled) return;
    const code = field.value;
    field.value = '';
    trigger.disabled = true;
    state.textContent = 'Opening local feed…';
    let active = false;
    try {
      await add({
        code,
        status(text) {
          active = text !== 'Disconnected';
          trigger.disabled = active;
          state.textContent = text;
        },
      });
    } finally {
      if (!active) {
        trigger.disabled = false;
        state.textContent = 'No feed connected.';
      }
    }
  };
  return () => {
    field.value = '';
  };
}

/** Capture only the freshly rendered clean wall canvas, before WebGL discards it. */
// Capture is synchronous. The same WebGL canvas can be redrawn for private
// audition immediately after this returns. Only the copied frame crosses threads.
function wallEncoder(signal: AbortSignal) {
  const width = 1280,
    height = 640;
  let worker: Worker | undefined;
  let stage: OffscreenCanvas | undefined;
  if (
    typeof OffscreenCanvas !== 'undefined' &&
    typeof OffscreenCanvas.prototype.transferToImageBitmap === 'function' &&
    typeof OffscreenCanvas.prototype.convertToBlob === 'function'
  ) {
    try {
      stage = new OffscreenCanvas(width, height);
      if (stage.getContext('2d', { alpha: false }))
        worker = new Worker(new URL('./wallEncode.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      /* Browser canvas fallback below. */
    }
  }
  if (worker && stage) {
    const encoder = worker,
      surface = stage;
    const ctx = surface.getContext('2d', { alpha: false })!;
    signal.addEventListener('abort', () => encoder.terminate(), { once: true });
    return (video: HTMLCanvasElement) => {
      ctx.drawImage(video, 0, 0, width, height);
      const copy = surface.transferToImageBitmap();
      return new Promise<Blob | null>((resolve) => {
        const done = (value: Blob | null) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', abort);
          encoder.onmessage = encoder.onerror = encoder.onmessageerror = null;
          resolve(value);
        };
        const abort = () => done(null);
        const timer = window.setTimeout(abort, 4000);
        signal.addEventListener('abort', abort, { once: true });
        encoder.onmessage = ({ data }) => done(data instanceof Blob ? data : null);
        encoder.onerror = encoder.onmessageerror = abort;
        try {
          encoder.postMessage(copy, [copy]);
        } catch {
          copy.close();
          abort();
        }
      });
    };
  }
  const target = document.createElement('canvas');
  target.width = width;
  target.height = height;
  const ctx = target.getContext('2d', { alpha: false });
  if (!ctx) throw Error('This browser cannot capture the wall feed.');
  return (video: HTMLCanvasElement) => {
    ctx.drawImage(video, 0, 0, width, height);
    return new Promise<Blob | null>((done) => {
      const timer = window.setTimeout(() => done(null), 4000);
      target.toBlob(
        (image) => {
          clearTimeout(timer);
          done(image);
        },
        'image/jpeg',
        0.9,
      );
    });
  };
}

export function mountPublisher(video: HTMLCanvasElement, invalidate: () => void) {
  const pane = document.createElement('details');
  pane.id = 'gpuOutput';
  pane.innerHTML =
    '<summary>Publish wall <span>Spout / Syphon</span></summary>' +
    '<p>Local apps can see everything on the clean wall, including live cameras and clips. Run the bridge with <code>--publish</code> for a separate code. JPEG · 1280 × 640.</p>' +
    '<form><input type="password" id="gpuPublishCode" required autocomplete="off" maxlength="40" spellcheck="false" placeholder="Publish code" aria-label="Wall publisher pairing code"><button id="gpuStart" class="solid">Start publishing</button></form>' +
    '<small id="gpuPublishState" role="status"></small>';
  document.getElementById('sharedGpu')!.append(pane);
  const form = pane.querySelector('form')!,
    field = pane.querySelector('input')!;
  const state = pane.querySelector('small')!;
  const badge = document.createElement('button');
  badge.hidden = true;
  badge.id = 'gpuStop';
  badge.textContent = 'Stop publishing';
  badge.title = 'Stop publishing the clean wall to local apps';
  document.getElementById('screen')!.append(badge);
  let active: AbortController | undefined,
    ready = false,
    timer = 0;
  let push: (() => Promise<void>) | undefined, disconnect: (() => void) | undefined;
  function stop(message = 'Publishing stopped. Restart the bridge for a new code.') {
    field.value = '';
    if (!active) return;
    active.abort();
    active = undefined;
    disconnect?.();
    disconnect = push = undefined;
    ready = false;
    clearTimeout(timer);
    state.textContent = message;
    badge.hidden = true;
    form.hidden = false;
  }
  badge.onclick = () => stop();
  document.getElementById('stopAll')!.addEventListener('click', () => stop());
  window.addEventListener('pagehide', () => stop());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
  });
  video.addEventListener('webglcontextlost', () => stop());
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (active || document.hidden) return;
    const controller = (active = new AbortController());
    const code = field.value;
    field.value = '';
    form.hidden = true;
    badge.hidden = false;
    state.textContent = 'Checking publisher…';
    try {
      const { request, info } = bridge(code, controller.signal);
      const meta = await info('publish');
      controller.signal.throwIfAborted();
      if (typeof meta.name !== 'string' || !/^OA-wall-[0-9a-f]{12}$/.test(meta.name))
        throw Error('Invalid publisher name.');
      disconnect = () =>
        void request('stop').catch(() => {
          /* offline publishers expire independently */
        });
      const encode = wallEncoder(controller.signal);
      state.textContent = 'Preparing the clean wall…';
      const schedule = () => {
        if (controller.signal.aborted) return;
        ready = true;
        invalidate();
      };
      push = async () => {
        ready = false;
        const start = performance.now();
        try {
          const image = await encode(video);
          if (!image || image.type !== 'image/jpeg' || image.size > MAX_BYTES) throw Error();
          controller.signal.throwIfAborted();
          const response = await request('publish', image);
          if (controller.signal.aborted) return;
          if (response.status === 200) {
            const status = [meta.system, transport(response), meta.name].filter(Boolean).join(' · ');
            if (state.textContent !== status) state.textContent = status;
          }
          timer = window.setTimeout(
            schedule,
            Math.max(1, Math.ceil(1000 / meta.fps - (performance.now() - start))),
          );
        } catch {
          if (!controller.signal.aborted)
            stop('Publishing interrupted. Check the bridge and use a new code.');
        }
      };
      schedule();
    } catch (error) {
      if (!controller.signal.aborted)
        stop(
          error instanceof Error && error.name === 'Error'
            ? error.message
            : 'Check the publisher and browser permission.',
        );
    }
  };
  return {
    get ready() {
      return ready;
    },
    capture() {
      if (ready) void push?.();
    },
    stop,
  };
}
