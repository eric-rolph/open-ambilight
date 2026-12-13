const url =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const digest = '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a';
let detector: import('@mediapipe/tasks-vision').PoseLandmarker;
async function model() {
  const cache = await self.caches?.open('follow-model-1').catch(() => undefined);
  const cached = await cache?.match(url).catch(() => undefined);
  const response = cached ?? (await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }));
  if (!response.ok) throw Error('Pose model unavailable. Check the connection and try again.');
  const bytes = await response.arrayBuffer();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  if (hash !== digest) {
    await cache?.delete(url);
    throw Error('Pose model verification failed. Retry the source.');
  }
  if (!cached) await cache?.put(url, new Response(bytes)).catch(() => {});
  return new Uint8Array(bytes);
}
self.onmessage = async ({ data }: { data: { start?: boolean; image?: ImageBitmap; time: number } }) => {
  try {
    if (data.start) {
      // MediaPipe loads its Wasm factory into the classic worker global
      // with importScripts. Dynamic imports keep the unbundled Vite worker
      // valid as a classic script while preserving that factory.
      const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
      const simd = await FilesetResolver.isSimdSupported();
      const [js, wasm] = simd
        ? await Promise.all([
            import('../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url'),
            import('../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url'),
          ])
        : await Promise.all([
            import('../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.js?url'),
            import('../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm?url'),
          ]);
      detector = await PoseLandmarker.createFromOptions(
        { wasmLoaderPath: js.default, wasmBinaryPath: wasm.default },
        {
          runningMode: 'VIDEO',
          numPoses: 6,
          baseOptions: { modelAssetBuffer: await model(), delegate: 'CPU' },
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
          minTrackingConfidence: 0.5,
        },
      );
      self.postMessage({ ready: true });
      return;
    }
    if (!data.image) return;
    const result = detector.detectForVideo(data.image, data.time);
    // Only ankle/deck contacts cross the worker boundary. No imagery or
    // body landmarks go to a model provider, identity service or file.
    const feet = result.landmarks.flatMap((pose) => {
      const ankles = [pose[27], pose[28]].filter(
        (p) => p && p.visibility >= 0.35 && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1,
      );
      if (!ankles.length) return [];
      const x = ankles.reduce((a, p) => a + p.x, 0) / ankles.length;
      const y = Math.max(...ankles.map((p) => p.y));
      const confidence = ankles.reduce((a, p) => a + p.visibility, 0) / ankles.length;
      return [{ x, y, confidence }];
    });
    self.postMessage({ feet, time: data.time });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) });
  } finally {
    data.image?.close();
  }
};
