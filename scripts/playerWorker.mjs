import { parentPort, workerData } from 'node:worker_threads';
import { PlayerRenderer } from './playerRuntime.mjs';
const { plan, bins } = workerData;
const renderer = new PlayerRenderer(plan, bins);
parentPort.on('message', ({ seq, t, command, external }) => {
  const start = performance.now();
  const result = renderer.sample(t, command, external);
  parentPort.postMessage({ ...result, seq, elapsed: performance.now() - start }, [result.packet.buffer]);
});
parentPort.postMessage({ ready: true });
