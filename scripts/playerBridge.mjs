import { checkRouteHandshake } from './playerRuntime.mjs';

// Only the supervisor can own the existing Studio DMX lease. Rehearsal
// never constructs this class. A lost session is never reacquired on a timer.
export class PlayerBridge {
  constructor(address, patch, routePlan) {
    const url = new URL(address);
    if (
      url.protocol !== 'http:' ||
      url.hostname !== '127.0.0.1' ||
      !url.port ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      url.username ||
      url.password
    )
      throw Error('Use a loopback Studio DMX bridge such as http://127.0.0.1:8091.');
    this.endpoint = url.origin + '/api/studio/dmx';
    this.patch = patch;
    this.routePlan = routePlan;
    this.sent = 0;
    this.skipped = 0;
    if (!patch.valid || !patch.universes.length || patch.rows.some((r) => !r.fixture.enabled))
      throw Error('Check the patch and enable or remove every muted fixture before connecting.');
  }

  async post(route, token, body) {
    const res = await fetch(this.endpoint + route, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(900),
      headers: { 'Content-Type': 'application/octet-stream', 'X-Studio-Session': token },
      body,
    });
    const data = await res.json();
    if (!res.ok || data.ok !== true) throw Error(data?.error || 'Bridge rejected the player.');
    return data;
  }

  async open() {
    if (this.token || this.inFlight) throw Error('Bridge already open.');
    const data = await this.post('/open', 'open');
    if (typeof data.token !== 'string' || !data.token) throw Error('Missing bridge lease.');
    this.token = data.token;
    try {
      checkRouteHandshake(data.version, data.routePlan, this.routePlan, this.patch.universes);
      if (
        !Array.isArray(data.outputs) ||
        !data.outputs.length ||
        data.outputs.some((v) => !['Art-Net', 'sACN'].includes(v)) ||
        (this.patch.requiresReview && data.holdMask !== true) ||
        data.atmosphere !== undefined ||
        !Number.isInteger(data.maxUniverse) ||
        !Number.isInteger(data.maxUniverses) ||
        data.maxUniverses < this.patch.universes.length ||
        data.maxUniverse < this.patch.universes.at(-1)
      )
        throw Error('Use a compatible, lighting-only Studio bridge with enough universes.');
    } catch (error) {
      await this.close();
      throw error;
    }
    this.outputs = data.outputs.join(' + ');
  }

  send(packet, dark, failed, expiresAt) {
    if (!this.token) return;
    if (performance.now() >= expiresAt) return failed(Error('Queued lighting frame expired.'));
    if (this.inFlight) {
      // Keep exactly one latest frame and do not let a pending blackout be overtaken.
      if (this.pending) this.skipped++;
      if (!this.pending?.dark || dark) this.pending = { packet, dark, expiresAt };
      return;
    }
    const token = this.token;
    this.inFlight = true;
    void this.post('', token, packet)
      .then((data) => {
        if (this.token !== token) return;
        if (data.universes !== this.patch.universes.length)
          throw Error('Bridge acknowledged a partial frame.');
        this.sent++;
        this.inFlight = false;
        const next = this.pending;
        this.pending = undefined;
        if (next) this.send(next.packet, next.dark, failed, next.expiresAt);
      })
      .catch((e) => {
        if (this.token === token) failed(e);
      });
  }

  async close() {
    const token = this.token;
    this.token = this.pending = undefined;
    this.inFlight = false;
    // The server revokes the token before returning, including late requests.
    if (token) await this.post('/stop', token);
  }
}
