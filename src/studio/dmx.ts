import { encodeDmx, type Aim, type Aims, type Colors, type Patch } from './patch';

interface Session {
  endpoint: string;
  token: string;
  maxUniverse: number;
  maxUniverses: number;
  reviewedLayout?: string;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'DMX connection failed.';
}

async function post(url: string, token: string, body?: Uint8Array<ArrayBuffer>) {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Studio-Session': token },
      body,
      signal: AbortSignal.timeout(2000),
      redirect: 'error',
      keepalive: url.endsWith('/stop'),
    });
  } catch {
    throw new Error('DMX bridge unreachable. Check the local address and --studio-dmx option.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.ok !== true) {
    throw new Error(data?.error || 'Start a local bridge with --studio-dmx and --artnet-ip or --sacn-ip.');
  }
  return data;
}

/** One armed page, one outstanding frame. Never queue old looks behind a slow link. */
export class DmxOutput {
  private session?: Session;
  private opening = false;
  private cancelled = false;
  private busy = false;
  private dark = false;
  private pendingBlackout = false;
  private layout = '';
  private buffer?: Uint8Array<ArrayBuffer>;
  private held = new Map<string, Aim>();
  private lastSent = -Infinity;
  private lastSample = 0;
  private count = 0;
  private rate = 0;

  constructor(private readonly onError: (message: string) => void) {}

  get connected(): boolean {
    return !!this.session;
  }
  get fps(): number {
    return this.connected ? this.rate : 0;
  }

  /** reviewedLayout is supplied only after an operator has reviewed this exact
   * set of addresses and assignments. It expires with the session. */
  async connect(address: string, reviewedLayout?: string): Promise<string> {
    if (this.opening || this.session) throw new Error('DMX is already open or connecting.');
    const input = address.trim();
    const url = new URL(/^https?:\/\//i.test(input) ? input : 'http://' + input);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    ) {
      throw new Error('Use a local bridge address such as http://127.0.0.1:8080.');
    }

    this.opening = true;
    this.cancelled = false;
    try {
      const endpoint = url.origin + '/api/studio/dmx';
      const data = await post(endpoint + '/open', 'open');
      if (
        data.version !== 1 ||
        !data.token ||
        !Array.isArray(data.outputs) ||
        !data.outputs.length ||
        !Number.isInteger(data.maxUniverse) ||
        !Number.isInteger(data.maxUniverses)
      ) {
        throw new Error('This bridge does not support Studio DMX.');
      }
      if (this.cancelled) {
        await post(endpoint + '/stop', data.token);
        throw new Error('DMX connection cancelled.');
      }
      if (reviewedLayout && data.holdMask !== true) {
        await post(endpoint + '/stop', data.token);
        throw new Error('Update the local Studio bridge for custom fixture modes.');
      }
      this.session = {
        endpoint,
        token: data.token,
        maxUniverse: data.maxUniverse,
        maxUniverses: data.maxUniverses,
        reviewedLayout,
      };
      this.held.clear();
      this.layout = '';
      this.busy = this.dark = this.pendingBlackout = false;
      this.lastSent = -Infinity;
      this.count = this.rate = 0;
      this.lastSample = performance.now();
      return data.outputs.join(' + ');
    } finally {
      this.opening = false;
    }
  }

  send(patch: Patch, colors: Colors, blackout = false, aims?: Aims): void {
    const session = this.session;
    if (!session) return;
    if ((patch.requiresReview || session.reviewedLayout) && patch.layoutKey !== session.reviewedLayout) {
      this.fail('Review the current channel assignments and reconnect before sending custom modes.');
      return;
    }
    if (
      !patch.valid ||
      (this.layout && this.layout !== patch.layoutKey) ||
      patch.universes.length > session.maxUniverses ||
      patch.universes[patch.universes.length - 1] > session.maxUniverse
    ) {
      const reason = !patch.valid
        ? patch.errors[0]
        : this.layout && this.layout !== patch.layoutKey
          ? 'Patch changed. Reconnect to send the new patch.'
          : `Bridge allows ${session.maxUniverses} occupied universes up to U${session.maxUniverse}.`;
      this.fail(reason);
      return;
    }
    if (this.busy) {
      if (blackout && !this.dark) this.pendingBlackout = true;
      return;
    }
    const now = performance.now();
    if (blackout === this.dark && now - this.lastSent < 25) return;
    this.lastSent = now;
    this.dark = blackout;
    this.layout = patch.layoutKey;
    // Snapshot angles rather than retaining a reference to the renderer's mutable frame.
    if (patch.headCount) {
      for (const { id, fixture, custom } of patch.rows) {
        if (!custom?.hold && fixture.profile !== 'head') continue;
        // An uninitialised mechanical channel at zero could aim a real device at an end stop.
        if (!fixture.enabled && !this.held.has(id)) {
          this.fail(
            'Check the muted fixture “' +
              (fixture.name || id) +
              '” before arming. Verify and enable it or remove it from this patch.',
          );
          return;
        }
        if (!fixture.enabled || (blackout && this.held.has(id))) continue;
        const target = aims?.get(id) ?? fixture;
        const { pan, tilt } = target;
        const zoom = target.zoom ?? fixture.zoom;
        const focusDistance = target.focusDistance ?? fixture.focusDistance;
        // Treat an invalid renderer value as a failed frame. Converting NaN to a byte
        // would command a lens endpoint, even when the dimmer is closed.
        if (
          !Number.isFinite(pan) ||
          !Number.isFinite(tilt) ||
          (zoom !== undefined && !Number.isFinite(zoom)) ||
          (focusDistance !== undefined && !Number.isFinite(focusDistance))
        ) {
          this.fail('Invalid position for “' + (fixture.name || id) + '”. Output stopped.');
          return;
        }
        this.held.set(id, { pan, tilt, zoom, focusDistance });
      }
    }
    this.buffer = encodeDmx(patch, colors, blackout, this.held, this.buffer);
    this.busy = true;
    void post(session.endpoint, session.token, this.buffer)
      .then(() => {
        if (this.session !== session) return;
        this.busy = false;
        this.count++;
        const end = performance.now();
        if (end - this.lastSample >= 1000) {
          this.rate = Math.round((1000 * this.count) / (end - this.lastSample));
          this.count = 0;
          this.lastSample = end;
        }
        if (this.pendingBlackout) {
          this.pendingBlackout = false;
          this.send(patch, colors, true);
        }
      })
      .catch((error) => {
        if (this.session === session) this.fail(message(error));
      });
  }

  private fail(reason: string): void {
    void this.disconnect();
    this.onError(reason);
  }

  async disconnect(): Promise<void> {
    this.cancelled = true;
    const session = this.session;
    this.session = undefined;
    this.buffer = undefined;
    if (!session) return;
    // The bridge invalidates this token before acknowledging the blackout. Any late
    // in-flight request cannot re-light the desk, even when the tab is unloading.
    try {
      await post(session.endpoint + '/stop', session.token);
    } catch (error) {
      this.onError(`Blackout unconfirmed. ${message(error)}`);
    }
  }
}
