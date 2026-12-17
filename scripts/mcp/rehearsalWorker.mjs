// A fresh, disposable engine for each request. No plug-ins, paths, transport,
// device handles or host session are accepted from a project or MCP client.
import { parentPort, workerData } from 'node:worker_threads';
import { createJiti } from 'jiti';

const studio = createJiti(import.meta.url);
const { compareEvidence, explainEvidence } = studio('../../src/studio/takeEvidence.ts');
const { EvidenceError } = studio('../../src/studio/replayInput.ts');
const { request, cached, save } = workerData;
const progress = ({ done, total }) => parentPort.postMessage({ type: 'progress', done, total });
try {
  if (request.kind === 'mode' || request.kind === 'modeSearch') {
    const { runMode, searchModes } = studio('../../src/studio/modeJob.ts');
    const result = (request.kind === 'mode' ? runMode : searchModes)(request, (done,total) => progress({done,total}));
    parentPort.postMessage({ type: 'result', result });
  } else if (request.kind === 'compare') {
    const { result, trace } = compareEvidence(request, progress, cached);
    // The private trace holds only a bounded summary, never rendered packets.
    parentPort.postMessage({ type: 'result', result, trace: save && !cached ? trace : undefined });
  } else {
    parentPort.postMessage({ type: 'result', result: explainEvidence(request, progress) });
  }
} catch (error) {
  parentPort.postMessage({ type: 'error', message: error instanceof EvidenceError
    ? error.message : 'Cannot rehearse this output. Check fixture patch conflicts, slot numbers and timeline data.' });
}
