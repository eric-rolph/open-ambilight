// A paused preview may stop scheduling frames. Encode independently of
// Chrome's main-thread canvas idle tasks, one transferable bitmap at a time.
let buffer: OffscreenCanvas | undefined;
self.onmessage = async (event: MessageEvent<ImageBitmap>) => {
  const image = event.data;
  try {
    buffer ??= new OffscreenCanvas(image.width, image.height);
    const ctx = buffer.getContext('2d', { alpha: false });
    if (!ctx) throw Error();
    ctx.drawImage(image, 0, 0);
    self.postMessage(await buffer.convertToBlob({ type: 'image/jpeg', quality: 0.9 }));
  } catch {
    self.postMessage(null);
  } finally {
    image.close();
  }
};
export {};
