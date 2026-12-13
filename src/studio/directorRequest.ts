import { session, routeResult } from './modelConnection';
import { isLauncher } from './audio';
export async function localRequest(route: 'track' | 'direct', body: object, abort: AbortSignal) {
  if (!isLauncher()) throw Error('Open Studio with the Windows launcher for the local model.');
  const signal = AbortSignal.any([abort, AbortSignal.timeout(route === 'direct' ? 150000 : 3300)]);
  const current = route === 'direct' ? session() : undefined;
  const request = {
    credentials: 'omit' as const,
    redirect: 'error' as const,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Input': 'director' },
    body: JSON.stringify(current ? { route: current.route, input: body } : body),
    signal,
    cache: 'no-store' as const,
  };
  for (let attempt = 0; ; attempt++) {
    const r = await fetch('http://127.0.0.1:5193/api/' + (current ? 'routed' : route), request);
    const data = await r.json();
    // A canceled score may still be finishing on the GPU. Only the current
    // request may wait for the slot. A new source cancels this timer too.
    if (route === 'direct' && r.status === 429 && attempt < 45) {
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const cancel = () => {
          clearTimeout(timer);
          reject(signal.reason);
        };
        const timer = setTimeout(
          () => {
            signal.removeEventListener('abort', cancel);
            resolve();
          },
          Math.min(1750, 350 + attempt * 200),
        );
        signal.addEventListener('abort', cancel, { once: true });
      });
      continue;
    }
    if (!r.ok || data?.error) throw Error(data?.error || 'The selected model is unavailable.');
    return current ? routeResult(current, data) : data;
  }
}
