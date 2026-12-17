import { Worker } from 'node:worker_threads';

// Sessions issue immutable shows and audio buffers. Retain only one trace
// per session, never a draft, spectrum, or reference back to the session.
const traces = new WeakMap();
function matches(saved, q) {
  return saved && saved.before.deref() === q.before && saved.after.deref() === q.after &&
    saved.scope === q.scope && saved.at === q.at && saved.audio === q.music?.audio &&
    saved.sensitivity === q.music?.sensitivity && saved.hasBins === !!q.music?.bins &&
    saved.bins?.deref() === q.music?.bins;
}
function remember(key, q, trace) {
  const { audio, sensitivity, bins } = q.music;
  traces.set(key, { before: new WeakRef(q.before), after: new WeakRef(q.after),
    scope: q.scope, at: q.at, audio, sensitivity, hasBins: !!bins, bins: bins && new WeakRef(bins), trace });
}

let busy = false;
export async function runRehearsal(job, signal, onProgress) {
  const cancelled = () => new DOMException('Output rehearsal cancelled.', 'AbortError');
  if (signal?.aborted) throw cancelled();
  if (busy) throw Error('An output rehearsal is already running. Cancel it or wait for it to finish.');
  if (job?.kind !== 'modeSearch' && job?.kind !== 'mode' && job?.kind !== 'compare' && job?.kind !== 'explain') throw Error('Choose an output comparison or explanation.');
  const { cacheKey, ...request } = job;
  const save = request.kind === 'compare' && cacheKey !== null && typeof cacheKey === 'object';
  const previous = save && traces.get(cacheKey);
  const cached = matches(previous, request) ? previous.trace : undefined;
  const failure = () => Error('Output rehearsal could not run within its resource limits. Check the show or shorten the window.');
  let worker, timer, abort;
  busy = true;
  try {
    try {
      worker = new Worker(new URL('./rehearsalWorker.mjs', import.meta.url), {
        workerData: { request, cached, save },
        resourceLimits: { maxOldGenerationSizeMb: 512 },
        stdout: true, stderr: true,
      });
    } catch { throw failure(); }
    // Never let engine diagnostics enter the stdio MCP framing channel.
    worker.stdout.resume();
    worker.stderr.resume();
    const { result, trace } = await new Promise((resolve, reject) => {
      abort = () => reject(cancelled());
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) return abort();
      timer = setTimeout(() => reject(Error('Output rehearsal exceeded four minutes. Try a cue or frame.')), 240000);
      worker.once('error', () => reject(failure()));
      worker.once('exit', () => reject(failure()));
      worker.on('message', message => {
        switch (message.type) {
          case 'progress':
            try { onProgress?.({ done: message.done, total: message.total }); }
            catch { reject(cancelled()); }
            break;
          case 'error': reject(Error(message.message)); break;
          case 'result': resolve(message); break;
        }
      });
    });
    if (signal?.aborted) throw cancelled();
    if (save && trace) remember(cacheKey, request, trace);
    return result;
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
    try { await worker?.terminate(); } finally { busy = false; }
  }
}
