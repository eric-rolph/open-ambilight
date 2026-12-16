import { parentPort, workerData } from 'node:worker_threads';
import { PlayerRenderer } from './playerRuntime.mjs';
const { plan, bins } = workerData;

// V8's first ArrayBuffer detachment can invalidate optimized rendering code.
// Transfer the disposable dark packet locally, before warming the GO path.
// Nothing from rehearsal is sent to the supervisor.
function prepareTransfer(packet) {
  const bytes = packet.byteLength;
  const moved = structuredClone(packet, { transfer: [packet.buffer] });
  if (!bytes || packet.byteLength !== 0 || moved.byteLength !== bytes)
    throw Error('Renderer packet transfer failed during preparation.');
}

const renderer = workerData.paired
  ? PlayerRenderer.preparedChase(plan, bins, prepareTransfer)
  : new PlayerRenderer(plan, bins);
parentPort.on('message', ({ seq, t, command, external }) => {
  const start = performance.now();
  // Keep receive counters, jitter and label age on the supervisor. The
  // renderer needs precisely the same clock fields as the authority.
  const result = renderer.sample(t, command, external && {
    locked: external.locked, generation: external.generation, position: external.position,
  });
  parentPort.postMessage({ ...result, seq, elapsed: performance.now() - start }, [result.packet.buffer]);
});
parentPort.postMessage({ ready: true });
