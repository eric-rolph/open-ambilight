// The wall window owns sources. Only the committed program raster crosses
// this dedicated port, after a second, explicit operator action.
export function mountStudioReturn(video: HTMLCanvasElement, invalidate: () => void, host: HTMLElement) {
  const opener: Window | null = window.opener;
  const enabled = new URLSearchParams(location.search).get('return') === 'studio' && opener;
  let port: MessagePort | undefined;
  let sending = false,
    generation = 0,
    busy = false,
    again = false,
    last = -Infinity;
  let pending: number | undefined;
  const button = document.createElement('button');
  const note = document.createElement('small');
  function stop() {
    if (sending) port?.postMessage('stop');
    sending = busy = again = false;
    generation++;
    clearTimeout(pending);
    pending = undefined;
    button.textContent = 'Send to stage';
    button.setAttribute('aria-pressed', 'false');
    note.textContent = 'Preview only · keep both windows visible. Each has its own clock.';
  }
  function disconnect() {
    stop();
    port?.close();
    port = undefined;
    button.disabled = true;
    note.textContent = 'Disconnected. Reopen from Pixel mapping in the stage window.';
  }
  if (enabled && opener) {
    const channel = new MessageChannel();
    port = channel.port1;
    host.hidden = false;
    host.append(button, note);
    button.type = 'button';
    button.disabled = true;
    stop();
    port.onmessage = ({ data }) => {
      if (data === 'ready') button.disabled = false;
      if (data === 'close') disconnect();
      if (data === generation && sending) {
        busy = false;
        if (again) invalidate();
      }
    };
    button.onclick = () => {
      if (sending || !port) return stop();
      sending = true;
      button.textContent = 'Stop stage preview';
      button.setAttribute('aria-pressed', 'true');
      note.textContent = 'Sending Program to the 3D stage · up to 30 fps · no audio';
      invalidate();
    };
    window.addEventListener('pagehide', disconnect, { once: true });
    opener.postMessage('open-ambilight:wall-program', location.origin, [channel.port2]);
  }
  async function capture() {
    if (!port || !sending) return;
    if (opener?.closed) return disconnect();
    if (busy) {
      again = true;
      return;
    }
    const now = performance.now(),
      remaining = 1000 / 30 - (now - last);
    if (remaining > 0) {
      // Include the final paused frame even when it arrived inside the cap.
      pending ??= window.setTimeout(() => {
        pending = undefined;
        invalidate();
      }, Math.ceil(remaining));
      return;
    }
    clearTimeout(pending);
    pending = undefined;
    again = false;
    busy = true;
    last = now;
    const id = generation;
    try {
      const bitmap = await createImageBitmap(video);
      if (id !== generation) return bitmap.close();
      port.postMessage({ id, bitmap }, [bitmap]);
    } catch {
      if (generation === id) {
        stop();
        note.textContent = 'Frame unavailable. Check the source and retry.';
      }
    }
  }
  return {
    get ready() {
      return sending;
    },
    capture,
    stop,
  };
}
