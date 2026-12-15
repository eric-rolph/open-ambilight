import { clock, dialog, esc, icon } from './ui';
import { LtcInput, type LtcSettings } from './ltcInput';
import { defaultClock } from './syncClock';
import { formatCode, parseCode, rates, type Rate } from './timecode';
import './ltcInput.css';

interface Host {
  input?: LtcInput;
  initial?: { rate: Rate; origin: number };
  position(): number;
  duration(): number;
  follow(input: LtcInput): void;
  stop(): void;
}

const rateName = (rate: Rate) => (rate === '29.97df' ? '29.97 DF' : rate === '29.97' ? '29.97 NDF' : rate);
const states = {
  waiting: 'Waiting',
  locking: 'Syncing',
  locked: 'Locked',
  reverse: 'Reverse',
  'pre-roll': 'Pre-roll',
  end: 'End',
  held: 'Holding',
  stopped: 'Stopped',
};

/** This panel only owns pending requests. A followed input belongs to Live
 * until the operator stops it or leaves Live. */
export function openLtcPanel(host: Host) {
  let active = host.input;
  const saved = active?.settings;
  const rate = saved?.rate ?? host.initial?.rate ?? '30';
  const origin = saved?.origin ?? host.initial?.origin ?? defaultClock().origin;
  dialog.className = 'ltc-input';
  dialog.setAttribute('aria-label', 'LTC input');
  dialog.innerHTML = `<div class="bar"><h2>${icon('AudioWaveform', 18)} LTC input</h2>
    <button type="button" aria-label="Close LTC input panel" title="Close panel" id="ltc-close">${icon('X')}</button></div>
    <section>
      <div class="ltc-reader">
        <div class="ltc-top"><span class="ltc-badge" role="status" id="ltc-status">Offline</span><span id="ltc-source"></span></div>
        <div id="ltc-code" aria-label="Last confirmed timecode">--:--:--:--</div>
        <small id="ltc-groups"></small>
        <div class="ltc-bottom"><span>Show <b id="ltc-time"></b></span><span id="ltc-format"></span></div>
        <div class="ltc-meter" role="meter" aria-label="Audio peak level" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i id="ltc-meter"></i></div>
      </div>
      <fieldset>
        <div class="ltc-pair">
          <label>Audio input<select id="ltc-device"><option value="">System default</option></select></label>
          <label>Channel<select id="ltc-channel">${Array.from({ length: 32 }, (_, i) => `<option value="${i + 1}">${i === 0 ? '1 · Left' : i === 1 ? '2 · Right' : i + 1}</option>`).join('')}</select></label>
        </div>
        <div class="ltc-settings">
          <label>Frame rate<select id="ltc-rate">${rates.map((r) => `<option value="${r}">${rateName(r)}</option>`).join('')}</select></label>
          <label>Show starts at<input id="ltc-origin" type="text" maxlength="11" autocomplete="off" spellcheck="false"></label>
          <label>Trim (ms)<input id="ltc-trim" type="number" step="any" min="-5000" max="5000"></label>
        </div>
        <p>Match the source frame rate. Positive trim advances the show.</p>
      </fieldset>
      <div id="ltc-note"></div>
      <div class="ltc-actions">
        <button class="box" type="button" id="ltc-devices">${icon('Mic')}List inputs</button>
        <button class="primary" type="button" id="ltc-start">${icon('Radio')}Follow LTC</button>
        <button class="box" type="button" id="ltc-stop" hidden></button>
      </div>
    </section>`;
  const panel = dialog.querySelector('section')!;
  const el = (key: string) => dialog.querySelector<HTMLElement>('#ltc-' + key)!;
  const field = (key: string) => el(key) as HTMLInputElement;
  const current = () => dialog.open && panel.isConnected;
  const rateValue = () => field('rate').value as Rate;
  const note = (s: string, warning = false) => {
    if (el('note').textContent !== s) el('note').textContent = s;
    el('note').classList.toggle('ltc-warn', warning);
  };
  field('channel').value = String(saved?.channel ?? 1);
  field('rate').value = rate;
  field('origin').value = formatCode(origin, rate);
  field('trim').value = String(saved?.trim ?? 0);
  field('rate').onchange = () => {
    field('origin').value = field('origin').value.replace(
      /[:;](?=\d\d$)/,
      rateValue() === '29.97df' ? ';' : ':',
    );
    render();
  };
  let request: AbortController | undefined;
  let listing = 0;
  const devices = navigator.mediaDevices;
  const supported = !!devices?.getUserMedia && typeof AudioWorkletNode !== 'undefined';
  let reveal = true;
  async function list(selected = field('device').value) {
    const seq = ++listing;
    if (!devices?.enumerateDevices) return;
    const rows = (await devices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId);
    if (!current() || seq !== listing) return;
    reveal = !rows.some((d) => d.label);
    field('device').innerHTML =
      '<option value="">System default</option>' +
      rows
        .map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Input ' + (i + 1))}</option>`)
        .join('');
    if (selected && !rows.some((d) => d.deviceId === selected))
      field('device').appendChild(new Option('Selected input unavailable', selected));
    field('device').value = selected;
    field('devices').innerHTML = reveal ? icon('Mic') + 'List inputs' : icon('RotateCcw') + 'Refresh';
    render();
  }
  function controls() {
    panel.querySelector('fieldset')!.disabled = !!active || !!request;
    field('start').disabled = !supported;
    field('devices').disabled = !supported || !devices?.enumerateDevices;
    field('devices').hidden = field('start').hidden = !!active || !!request;
    field('stop').hidden = !active && !request;
    field('stop').innerHTML = icon('CircleStop') + (request ? 'Cancel' : 'Stop LTC');
    if (!active && !request) {
      if (!supported)
        note('Audio input requires a secure page and a browser with AudioWorklet support.', true);
      else
        note(
          'Use a dedicated LTC line. Listing inputs may request audio access briefly. Follow LTC listens locally until you stop it.',
        );
    }
    render();
  }
  function render() {
    if (!current()) return;
    const status = active?.status(performance.now(), host.duration());
    const state = status?.state;
    panel.dataset.state = state ?? 'offline';
    const write = (id: string, text: string) => {
      const elem = el(id);
      if (elem.textContent !== text) elem.textContent = text;
    };
    write('status', state ? states[state] : request ? 'Connecting' : 'Offline');
    write('source', 'CH ' + field('channel').value + (status?.channels ? ' / ' + status.channels : ''));
    write('code', status?.code || (rateValue() === '29.97df' ? '--:--:--;--' : '--:--:--:--'));
    write('format', rateName(rateValue()) + ' fps');
    write('groups', status?.groups ? 'User bits · ' + status.groups : '');
    write('time', clock(status?.position ?? host.position(), true));
    const peak = Math.round(Math.min(1, status?.level ?? 0) * 100);
    el('meter').style.width = peak + '%';
    el('meter').parentElement!.setAttribute('aria-valuenow', String(peak));
    if (status) {
      const hint =
        status.state === 'waiting'
          ? 'Waiting for two consecutive LTC frames. Check the input channel, level and frame rate.'
          : 'Following LTC. Closing this panel keeps the input live. On signal loss, the last position holds.';
      note(status.reason || hint, status.state === 'held');
    }
  }
  field('channel').onchange = render;

  async function start(listOnly: boolean) {
    if (active || request) return;
    const job = (request = new AbortController());
    controls();
    let draft: LtcInput | undefined;
    let temporary: MediaStream | undefined;
    const release = () => {
      temporary?.getTracks().forEach((t) => t.stop());
      temporary = undefined;
    };
    job.signal.addEventListener('abort', release, { once: true });
    let error = '';
    try {
      if (listOnly) {
        if (reveal) {
          note('Allow brief audio access to read input names. No clock will be followed.');
          temporary = await devices.getUserMedia({ audio: true, video: false });
        }
        if (!job.signal.aborted && current()) await list();
        return;
      }
      const settings: LtcSettings = {
        deviceId: field('device').value,
        channel: +field('channel').value,
        rate: rateValue(),
        origin: parseCode(field('origin').value.trim(), rateValue()),
        trim: field('trim').valueAsNumber,
      };
      note('Waiting for audio access. Cancel to stay on the current clock.');
      draft = await LtcInput.open(settings, () => host.position(), job.signal);
      if (job.signal.aborted || !current()) return;
      host.follow(draft);
      active = draft;
      draft = undefined;
      void list(active.settings.deviceId).catch(() => {});
    } catch (e) {
      error = e instanceof Error ? e.message : 'Could not open the audio input.';
    } finally {
      draft?.close();
      job.signal.removeEventListener('abort', release);
      release();
      if (job === request && current()) {
        request = undefined;
        controls();
        if (error) note(error, true);
      }
    }
  }
  function cancel() {
    listing++;
    request?.abort();
    request = undefined;
  }
  field('start').onclick = () => void start(false);
  field('devices').onclick = () => void start(true);
  field('stop').onclick = () => {
    if (active) {
      host.stop();
      active.close();
      active = undefined;
    } else cancel();
    controls();
  };
  field('close').onclick = () => dialog.close();
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  controls();
  void list(saved?.deviceId).catch(() => {});
  const timer = window.setInterval(() => (current() ? render() : cleanup()), 100);
  function cleanup() {
    cancel();
    window.clearInterval(timer);
    window.removeEventListener('pagehide', cleanup);
    dialog.removeEventListener('close', cleanup);
  }
  window.addEventListener('pagehide', cleanup, { once: true });
  dialog.addEventListener('close', cleanup, { once: true });
}
