import type { Detection } from './followMath';

export function startVision(
  video: HTMLVideoElement,
  ready: () => void,
  receive: (feet: Detection[], latency: number, mediaTime: number) => void,
  fail: (message: string) => void,
) {
  const worker = new Worker(new URL('./followVision.worker.ts', import.meta.url));
  let active = true,
    busy = true,
    mediaTime = 0,
    raf = 0;
  let watchdog = setTimeout(() => error('Vision startup timed out. Check the model connection.'), 45000);
  function stop() {
    active = false;
    clearTimeout(watchdog);
    video.cancelVideoFrameCallback(raf);
    worker.terminate();
  }
  function error(reason: string) {
    if (active) {
      stop();
      fail(reason);
    }
  }
  worker.onerror = (e) => error(e.message || 'Vision worker unavailable.');
  worker.onmessage = ({ data }) => {
    if (!active) return;
    clearTimeout(watchdog);
    busy = false;
    if (data.error) return error(data.error);
    if (data.ready) ready();
    else if (data.feet) {
      const age = Math.max(0, performance.now() - data.time);
      receive(age > 350 ? [] : data.feet, age, mediaTime);
    }
  };
  worker.postMessage({ start: true });
  // At most one in-flight capture. Never queue stale pictures behind inference.
  async function pump(t: number, frame: VideoFrameCallbackMetadata) {
    if (!active) return;
    raf = video.requestVideoFrameCallback(pump);
    if (busy || document.hidden || video.readyState < 2 || video.paused) return;
    busy = true;
    // Associate the result with its source frame, even when inference
    // takes longer than the next frame interval.
    mediaTime = frame.mediaTime;
    watchdog = setTimeout(() => error('Camera analysis stalled. Restart the source.'), 6000);
    try {
      const scale = Math.min(1, 960 / video.videoWidth);
      const image = await createImageBitmap(video, {
        resizeWidth: Math.max(1, Math.round(video.videoWidth * scale)),
        resizeHeight: Math.max(1, Math.round(video.videoHeight * scale)),
      });
      if (!active) {
        image.close();
        return;
      }
      worker.postMessage({ image, time: t }, [image]);
    } catch {
      error('Cannot read this video frame. Try another source.');
    }
  }
  if (!video.requestVideoFrameCallback) {
    worker.terminate();
    clearTimeout(watchdog);
    throw Error('Use a browser with video frame callbacks.');
  }
  raf = video.requestVideoFrameCallback(pump);
  return stop;
}
