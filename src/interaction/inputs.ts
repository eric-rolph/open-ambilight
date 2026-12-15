import { isLauncher } from '../studio/audio';

type Binding = { channel: number; number: number; kind: 'note' | 'cc' };
type Listener = (binding: Binding) => void;
type Sample = { value: number; at: number; peak: number; until: number };

const endpoint = 'http://127.0.0.1:5199/api/status';
const levelPath = '/open-ambilight/preview/level';
const expiry = 500;
const hidden = () => !!globalThis.document?.hidden;

// Give sub-frame taps a chance to reach every route. Reading one binding
// must not consume a tap that a second mapping or a meter also needs.
function sample(previous: Sample | undefined, value: number, at: number, taps = true): Sample {
  if (taps && !value && previous?.value && at - previous.at < 40)
    return { value, at, peak: previous.value, until: performance.now() + 32 };
  return { value, at, peak: value, until: at };
}

function readLevel(input?: Sample) {
  if (input) return performance.now() < input.until ? input.peak : input.value;
}

/** Session-only inputs. No access requests, polling, output, or stored permissions on construction. */
export class InteractionInputs {
  private access?: MIDIAccess;
  private input?: MIDIInput;
  private request = 0;
  private pending = false;
  private since = 0;
  private binding?: Listener;
  private values = new Map<number, Sample>();
  private disposed = false;
  private poll?: AbortController;
  private next?: ReturnType<typeof setTimeout>;
  private messages = 0;
  private oscSince = 0;
  private level?: Sample;

  midiStatus = 'MIDI off';
  oscStatus = 'OSC off';
  oscEnabled = false;

  constructor(private changed: () => void) {
    globalThis.document?.addEventListener('visibilitychange', this.visibility);
    globalThis.window?.addEventListener('blur', this.blur);
  }

  private visibility = () => {
    if (hidden()) {
      this.stopOSC();
      this.release();
    }
  };

  private blur = () => this.release();

  get port() {
    return this.input?.id ?? '';
  }
  get learning() {
    return !!this.binding;
  }
  get oscAvailable() {
    return isLauncher();
  }

  ports() {
    return Array.from(this.access?.inputs.values() ?? [])
      .filter((device) => device.state === 'connected')
      .map(({ id, name }, i) => ({ id, name: name || 'MIDI input ' + (i + 1) }));
  }

  async midi(): Promise<void> {
    if (this.disposed || hidden()) return;
    const request = ++this.request;
    this.pending = true;
    this.midiStatus = 'Requesting MIDI…';
    this.changed();
    try {
      if (!globalThis.navigator?.requestMIDIAccess) throw Error();
      const access = await navigator.requestMIDIAccess();
      if (request !== this.request) return;
      this.pending = false;
      this.detach();
      this.access = access;
      access.addEventListener('statechange', this.portsChanged);
      this.select(this.ports()[0]?.id ?? '');
    } catch {
      if (request !== this.request) return;
      this.pending = false;
      this.midiStatus = this.input ? 'Listening' : 'MIDI unavailable · Check browser permissions';
      this.changed();
    }
  }

  private portsChanged = () => {
    if (
      this.input &&
      (this.input.state !== 'connected' || this.access?.inputs.get(this.port) !== this.input)
    ) {
      this.select('');
    } else {
      if (!this.input) this.midiStatus = this.ports().length ? 'Choose an input' : 'No MIDI inputs';
      this.changed();
    }
  };

  select(id: string) {
    if (this.disposed) return;
    const device = this.access?.inputs.get(id);
    this.request++;
    this.pending = false;
    this.input?.removeEventListener('midimessage', this.receive);
    this.input = device?.state === 'connected' ? device : undefined;
    this.values.clear();
    this.since = performance.now();
    this.binding = undefined;
    this.input?.addEventListener('midimessage', this.receive);
    this.midiStatus = this.input ? 'Listening' : this.ports().length ? 'Choose an input' : 'No MIDI inputs';
    this.changed();
  }

  private receive = (e: MIDIMessageEvent) => {
    if (hidden() || !this.input || e.target !== this.input || e.data?.length !== 3) return;
    const [status, number, value] = e.data;
    const op = status & 240;
    if (![128, 144, 176].includes(op) || number > 127 || value > 127) return;
    const channel = (status & 15) + 1;
    const kind = op === 176 ? 'cc' : 'note';
    const key = (channel << 8) + (kind === 'cc' ? 128 : 0) + number;
    const now = performance.now();
    const at = e.timeStamp || now;
    if (at < this.since || at > now + 1) return;
    if (kind === 'cc' && (number === 120 || number === 123)) {
      for (const id of this.values.keys()) if (id >> 8 === channel) this.values.delete(id);
      return;
    }
    const level = op === 128 ? 0 : value / 127;
    if (now - at > 250) {
      if (!level) this.values.delete(key);
      return;
    }
    this.values.set(key, sample(this.values.get(key), level, at, kind === 'note'));
    if (this.binding && (kind === 'cc' || level > 0)) {
      const assign = this.binding;
      this.binding = undefined;
      assign({ channel, kind, number });
      this.changed();
    }
  };

  learn(callback: Listener) {
    if (this.input && !hidden()) {
      this.binding = callback;
      this.changed();
    }
  }

  cancelLearn() {
    if (!this.binding) return;
    this.binding = undefined;
    this.changed();
  }

  private detach() {
    this.values.clear();
    this.binding = undefined;
    this.input?.removeEventListener('midimessage', this.receive);
    this.access?.removeEventListener('statechange', this.portsChanged);
    this.input = undefined;
    this.access = undefined;
  }

  stopMidi() {
    this.request++;
    this.pending = false;
    this.detach();
    this.midiStatus = 'MIDI off';
    if (!this.disposed) this.changed();
  }

  startOSC() {
    if (this.disposed || this.oscEnabled || !this.oscAvailable || hidden()) return;
    this.oscEnabled = true;
    this.oscSince = performance.now();
    this.messages = 0;
    this.oscStatus = 'Reading monitor…';
    this.changed();
    void this.refresh();
  }

  private async refresh() {
    if (!this.oscEnabled || this.disposed || hidden()) return;
    const request = (this.poll = new AbortController());
    const start = performance.now();
    const timeout = setTimeout(() => request.abort(), expiry);
    let status = 'Monitor unavailable';
    try {
      const response = await fetch(endpoint, {
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: request.signal,
      });
      if (!response.ok) throw Error();
      const { osc } = await response.json();
      if (request !== this.poll || start < this.oscSince) return;
      if (request.signal.aborted) throw Error();
      if (osc?.listening !== true) {
        this.level = undefined;
        this.messages = 0;
        status = 'Start OSC in Show monitor';
      } else {
        if (
          !Number.isSafeInteger(osc.messages) ||
          osc.messages < 0 ||
          !Array.isArray(osc.events) ||
          osc.events.length > 24
        )
          throw Error();
        const count = osc.messages < this.messages ? osc.messages : osc.messages - this.messages;
        if (osc.messages < this.messages) this.level = undefined;
        this.messages = osc.messages;
        // Events are newest first. Process only new entries in temporal order.
        // Account for the complete request delay in the age budget.
        for (const e of osc.events.slice(0, count).reverse()) {
          if (
            e?.path !== levelPath ||
            e.tags !== 'f' ||
            (e.timeTag !== null && e.timeTag !== '1') ||
            !Number.isSafeInteger(e.ageMs) ||
            e.ageMs < 0 ||
            !Array.isArray(e.args) ||
            e.args.length !== 1
          )
            continue;
          const value = e.args[0];
          const at = start - e.ageMs;
          if (
            !Number.isFinite(value) ||
            value < 0 ||
            value > 1 ||
            at < this.oscSince ||
            performance.now() - at >= expiry
          )
            continue;
          this.level = sample(this.level, value, at);
        }
        status = this.read('osc', 0, 0) === undefined ? 'Waiting for OSC level' : 'Receiving OSC';
      }
    } catch {
      if (request === this.poll) this.level = undefined;
    } finally {
      clearTimeout(timeout);
      if (request === this.poll) {
        this.poll = undefined;
        this.next = setTimeout(() => void this.refresh(), status === 'Monitor unavailable' ? 750 : 50);
        if (status !== this.oscStatus) {
          this.oscStatus = status;
          this.changed();
        }
      }
    }
  }

  stopOSC() {
    this.oscEnabled = false;
    clearTimeout(this.next);
    this.poll?.abort();
    this.poll = undefined;
    this.level = undefined;
    this.oscStatus = 'OSC off';
    if (!this.disposed) this.changed();
  }

  read(source: string, channel: number, number: number): number | undefined {
    if (this.disposed || hidden()) return;
    if (source === 'osc') {
      if (this.oscEnabled && this.level && performance.now() - this.level.at < expiry)
        return readLevel(this.level);
      return;
    }
    if (
      (source !== 'note' && source !== 'cc') ||
      !Number.isInteger(channel) ||
      channel < 1 ||
      channel > 16 ||
      !Number.isInteger(number) ||
      number < 0 ||
      number > 127
    )
      return;
    return readLevel(this.values.get((channel << 8) + (source === 'cc' ? 128 : 0) + number));
  }

  release() {
    this.values.clear();
    this.since = this.oscSince = performance.now();
    this.level = undefined;
    if (this.poll) {
      this.poll.abort();
      this.poll = undefined;
      this.next = setTimeout(() => void this.refresh(), 50);
    }
    if (this.pending) {
      this.request++;
      this.pending = false;
      this.midiStatus = this.input ? 'Listening' : 'MIDI off';
      if (!this.disposed) this.changed();
    }
    this.cancelLearn();
  }

  dispose() {
    this.disposed = true;
    globalThis.document?.removeEventListener('visibilitychange', this.visibility);
    globalThis.window?.removeEventListener('blur', this.blur);
    this.stopOSC();
    this.stopMidi();
  }
}
