import './offlineStudio.css';

type Inventory = {
  revision: string;
  count: number;
  bytes: number;
  missing: number;
  restored: number;
};

let registration: ServiceWorkerRegistration | undefined;
let unavailable = false;
let pending = false;
let busy = false;
let failed = false;
let summary: Inventory | undefined;
let verified = false;
let currentPanel: HTMLElement | undefined;

function describe(waiting: boolean): [string, string] {
  if (unavailable)
    return ['Online only', 'Use a production build on HTTPS or localhost with service workers enabled.'];
  if (busy) return ['Checking files…', 'Checking the local app cache.'];
  if (pending)
    return ['Saving app…', 'Preparing the app, Nightfall and supporting files. Keep this tab open.'];
  if (waiting)
    return ['Update ready', 'An update is staged. Save your work, then close all Studio windows and reopen.'];
  if (failed || !summary)
    return ['Check offline files', 'Could not confirm all files. Check storage and reconnect to try again.'];
  if (summary.missing)
    return ['Check offline files', summary.missing + ' files missing. Reconnect to repair.'];
  const size = summary.count + ' files · ' + (summary.bytes / 1048576).toFixed(1) + ' MiB';
  const result = summary.restored ? ' · Repaired ' + summary.restored : ' · Verified';
  return ['Offline ready', size + (verified ? result : '')];
}

function render() {
  const panel = currentPanel;
  if (!panel?.isConnected) return;
  const title = panel.querySelector('summary')!;
  const action = panel.querySelector('button')!;
  const body = panel.querySelector('output')!;
  const waiting = registration?.waiting?.state === 'installed';
  const [label, message] = describe(waiting);
  title.textContent = label;
  body.textContent = message;
  panel.dataset.ready = String(label === 'Offline ready');
  action.disabled = unavailable || busy || pending || waiting;
  action.textContent = registration?.active ? 'Verify and repair' : 'Retry installation';
}

async function inspect(repair = false) {
  const worker = registration?.active;
  if (!worker || busy) return;
  busy = true;
  render();
  const channel = new MessageChannel();
  let timer: number | undefined;
  try {
    const result = await new Promise<Inventory>((resolve, reject) => {
      timer = window.setTimeout(reject, repair ? 90000 : 8000);
      channel.port1.onmessage = ({ data }) =>
        data?.revision && Number.isInteger(data.missing) ? resolve(data) : reject();
      worker.postMessage({ type: repair ? 'STUDIO_VERIFY' : 'STUDIO_INVENTORY' }, [channel.port2]);
    });
    verified = repair;
    failed = false;
    summary = result;
  } catch {
    failed = true;
  } finally {
    channel.port1.close();
    clearTimeout(timer);
    busy = false;
    render();
  }
}

function observe(worker: ServiceWorker) {
  const update = () => {
    pending = worker.state === 'installing' || worker.state === 'activating';
    if (worker.state === 'redundant' && !registration?.active) failed = true;
    if (worker.state === 'activated') void inspect();
    render();
  };
  worker.addEventListener('statechange', update);
  update();
}

async function register() {
  pending = true;
  render();
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    if (registration !== reg) {
      registration = reg;
      reg.addEventListener('updatefound', () => {
        if (reg.installing) observe(reg.installing);
      });
    }
    pending = false;
    if (reg.installing) observe(reg.installing);
    else if (reg.active?.state === 'activating') observe(reg.active);
    if (reg.active) await inspect();
    else if (!pending) failed = true;
  } catch {
    // An offline page can still be controlled when an update request fails.
    pending = false;
    registration = await navigator.serviceWorker.getRegistration().catch(() => undefined);
    if (registration?.active) await inspect();
    else failed = true;
  }
  render();
}

export function installOffline() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
    unavailable = true;
    render();
    return;
  }
  void register();
}

export function mountOffline(dialog: HTMLDialogElement) {
  const title = dialog.querySelector('.bar h2');
  if (!title) return;
  const panel = document.createElement('details');
  panel.className = 'offline-check';
  panel.innerHTML = `<summary></summary><div>
    <b>Offline app files</b><output aria-live="polite"></output>
    <p>Includes Studio tools and Nightfall. Export your show and keep local copies of media. Online services and the first pose model download need a connection.</p>
    <button type="button" class="box"></button></div>`;
  currentPanel = panel;
  title.after(panel);
  panel.ontoggle = () => {
    if (!panel.open) return;
    const events = new AbortController();
    const done = () => {
      panel.open = false;
      events.abort();
    };
    dialog.addEventListener(
      'click',
      (event) => {
        if (!panel.contains(event.target as Node)) done();
      },
      { signal: events.signal },
    );
    dialog.addEventListener('close', done, { signal: events.signal });
    panel.addEventListener('toggle', done, { signal: events.signal });
  };
  render();
  if (registration?.active && !busy) void inspect();
  panel.querySelector('button')!.onclick = () => {
    if (registration?.active) void inspect(true);
    else void register();
  };
}
