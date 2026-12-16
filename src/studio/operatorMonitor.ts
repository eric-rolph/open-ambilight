import styles from './operatorMonitor.css?inline';

export type MonitorTransport = {
  playing: boolean;
  output: boolean;
  source: 'timeline' | 'director' | 'console' | 'external' | 'msc';
  locked?: boolean;
  queuedAt?: number;
  liveDirector?: boolean;
};

// Only fixed markup goes into this window. The desk inserts all show content as
// text. No click handlers, remote assets, subscriptions or storage in the popup.
const markup = `
<div id="board" hidden>
  <header>
    <svg id="mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
      <rect x="2" y="3" width="20" height="14" rx="2"/><path d="M12 17v4M8 21h8M6 10h2l2-4 3 8 2-4h3"/>
    </svg>
    <span id="show"></span>
    <strong id="black" hidden role="alert">Blackout</strong>
    <span id="output" class="badge"></span>
  </header>
  <section aria-label="Current cue">
    <div class="row">
      <span class="legend"><span id="transport"></span></span>
      <span id="clock" role="timer" aria-label="Show clock"></span>
    </div>
    <h1 id="cue" aria-live="polite"></h1>
    <p class="notes" id="notes" tabindex="0" aria-label="Current operator notes"></p>
    <div class="row">
      <span id="state"></span>
      <span id="palette" role="img" aria-label="Top enabled layer palette" title="Top enabled layer palette">
        <i id="ink0"></i><i id="ink1"></i><i id="ink2"></i>
      </span>
    </div>
  </section>
  <div id="progress" role="progressbar" aria-label="Cue progress"><div id="fill"></div></div>
  <section aria-label="Standby">
    <div class="row">
      <span class="caps" id="standby"></span>
      <div id="counter"><span id="countLabel"></span><span id="until"></span></div>
    </div>
    <h2 id="next"></h2>
    <p class="notes" id="nextNotes" tabindex="0" aria-label="Standby notes"></p>
  </section>
  <footer>
    <span id="source"></span><span id="sequence"></span><span>Cue monitor · Read only</span>
  </footer>
</div>
<div id="warning" role="alert">
  <span class="caps">Cue monitor</span>
  <strong id="warningTitle">Waiting for Studio</strong>
  <p id="warningText">Keep Studio open and visible on the primary display.</p>
</div>`;

export type MonitorScreen = {
  window: Window;
  document: Document;
  received: () => void;
  dispose: () => void;
};

/** A reloaded or navigated window is no longer ours, even if its origin matches. */
export function attached(screen: MonitorScreen) {
  try {
    return !screen.window.closed && screen.window.document === screen.document;
  } catch {
    return false;
  }
}

export function openMonitor(): MonitorScreen {
  const popup = window.open('', '_blank', 'popup,width=1000,height=700');
  if (!popup) throw Error('Allow a second window for the cue monitor.');
  try {
    popup.opener = null;
    const doc = popup.document;
    doc.title = 'Open Ambilight · Cue monitor';
    doc.documentElement.lang = 'en';
    doc.head.insertAdjacentHTML('beforeend', '<meta name="viewport" content="width=device-width, initial-scale=1"><style>' + styles + '</style>');
    doc.body.innerHTML = markup;
    const board = doc.getElementById('board')!;
    const warning = doc.getElementById('warning')!;
    // The timer can only hide stale readings. It cannot drive the cue clock or infer
    // that a device is either connected or dark. Count paused frames as updates too.
    let lastPacket = performance.now();
    let quality: 'waiting' | 'current' | 'stale' | 'lost' = 'waiting';
    const watch = () => {
      const age = performance.now() - lastPacket;
      if (age < 2000) return;
      const next = age < 6000 ? 'stale' : 'lost';
      if (next === quality) return;
      quality = next;
      board.hidden = true;
      doc.getElementById('warningTitle')!.textContent = next === 'stale' ? 'Cue updates delayed' : 'Studio feed disconnected';
      doc.getElementById('warningText')!.textContent = next === 'stale'
        ? 'Show status is unknown. Check the primary display.'
        : 'No cue data for six seconds. Bring Studio back into view or reopen the monitor.';
      warning.hidden = false;
    };
    const timer = popup.setInterval(watch, 250);
    const dispose = () => {
      if (attached(screen)) {
        popup.clearInterval(timer);
        popup.removeEventListener('pagehide', dispose);
      }
    };
    const screen = {
      window: popup,
      document: doc,
      received() {
        lastPacket = performance.now();
        if (quality === 'current') return;
        quality = 'current';
        warning.hidden = true;
        board.hidden = false;
      },
      dispose,
    };
    popup.addEventListener('pagehide', dispose, { once: true });
    return screen;
  } catch {
    popup.close();
    throw Error('Unable to prepare the cue monitor. Reopen it from Studio.');
  }
}
