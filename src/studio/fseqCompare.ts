import { runFseqWorker, type FseqRequest, type FseqProgress } from './fseqRender';
import type { FseqComparison } from './fseqFrames';
export { compareFseq, type FseqComparison } from './fseqFrames';

/** The worker reads the source Blob privately. Only the summary returns to the UI. */
export function compareFseqWorker(
  req: FseqRequest,
  file: Blob,
  signal: AbortSignal,
  progress?: FseqProgress,
): Promise<FseqComparison> {
  return runFseqWorker({ kind: 'compare', req, file }, signal, progress);
}
