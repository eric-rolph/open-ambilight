import { isLauncher } from './audio';

export type Provider = {
  id: string;
  name: string;
  local: boolean;
  env: string;
  configured: boolean;
  base: string;
};
export type Choice = { provider: string; model: string; local: boolean };
export type Pick = { provider: string; model?: string; key?: string; reuse?: number };
type Session = { route: string; choices: Choice[] };
type ModelReply<T> = { result: T; used: Choice; fallback: boolean };
let active: Session | undefined;
let last: { used: Choice; fallback: boolean; at: Date } | undefined;

export const session = () => active;
export const recentModel = () => last;
export const usesCloud = () => active?.choices.some((c) => !c.local) ?? false;
export function modelName() {
  if (!active) return 'LM Studio';
  return active.choices[0].model;
}
export const connectionLabel = () => (usesCloud() ? 'Cloud enabled' : 'Loopback') + ' · ' + modelName();
export function routeResult<T>(current: Session, reply: ModelReply<T>) {
  if (current !== active) throw Error('AI connections changed. Try the edit again.');
  const selected = current.choices[reply.fallback ? 1 : 0];
  if (!selected || selected.provider !== reply.used?.provider || selected.model !== reply.used?.model)
    throw Error('The reply did not match the selected model. Reopen AI connections.');
  last = { used: selected, fallback: reply.fallback, at: new Date() };
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('studio-model-response'));
  return reply.result;
}
async function configure<T>(data: object, abort?: AbortSignal) {
  if (!isLauncher()) throw Error('Open the local Studio launcher to manage AI connections.');
  const timeout = AbortSignal.timeout(14000);
  const response = await fetch('http://127.0.0.1:5193/api/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Input': 'director' },
    body: JSON.stringify(data),
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
    signal: abort ? AbortSignal.any([timeout, abort]) : timeout,
  });
  const reply = await response.json();
  if (!response.ok || reply?.error)
    throw Error(reply?.error || 'The launcher could not complete your request.');
  return reply as T;
}
export async function providers(signal: AbortSignal) {
  const result = await configure<{ providers: Provider[] }>({ action: 'catalog' }, signal);
  if (!Array.isArray(result.providers) || !result.providers.length)
    throw Error('Update and restart the Studio launcher.');
  return result.providers;
}
export async function discover(choice: Pick, allowCloud: boolean, signal: AbortSignal) {
  const result = await configure<{ models: string[] }>(
    {
      action: 'discover',
      choices: [choice],
      allowCloud,
      route: choice.reuse === undefined ? undefined : active?.route,
    },
    signal,
  );
  if (!Array.isArray(result.models) || result.models.some((v) => typeof v !== 'string'))
    throw Error('Invalid model catalog.');
  return result.models;
}
export async function connect(choices: Pick[], allowCloud: boolean) {
  const next = await configure<Session>({ action: 'select', choices, allowCloud, route: active?.route });
  if (!next?.route || !Array.isArray(next.choices)) throw Error('Restart the updated Studio launcher.');
  active = next;
  last = undefined;
}
export async function disconnect() {
  const route = active?.route;
  active = undefined;
  last = undefined;
  if (route) await configure({ action: 'forget', route });
}
if (typeof window !== 'undefined')
  window.addEventListener('pagehide', (event) => {
    if (event.persisted || !active || !isLauncher()) return;
    const route = active.route;
    active = undefined;
    void fetch('http://127.0.0.1:5193/api/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Studio-Input': 'director' },
      body: JSON.stringify({ action: 'forget', route }),
      keepalive: true,
      credentials: 'omit',
      redirect: 'error',
    }).catch(() => {});
  });
