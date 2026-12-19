import { checkRouteHandshake, type RoutePlan } from './dmxRoutes';
import { validFraming } from './framing';
import { nativeLanes, validNative } from './nativeFrame';
import { encodeDmx, type Aim, type Aims, type Colors, type Patch } from './patch';
import { isAtmosphere, ManualAtmosphere } from './atmosphere';
import { openUsbPro } from './usbPro';

interface Session {
  send: (frame: Uint8Array<ArrayBuffer>) => Promise<{ universes?: number }>;
  stop: () => Promise<unknown>;
  directUsb?: true;
  maxUniverse: number;
  maxUniverses: number;
  usbUniverse?: number;
  reviewedLayout?: string;
  manual?: ManualAtmosphere;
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
      keepalive: url.endsWith('/stop') || url.endsWith('/atmosphere/off'),
    });
  } catch {
    throw new Error('DMX bridge unreachable. Check the local address and --studio-dmx option.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.ok !== true) {
    throw new Error(
      data?.error || 'Start a local bridge with --studio-dmx and --studio-routes, --dmx-usb-pro, --artnet-ip or --sacn-ip.',
    );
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

  private stoppingUsb?: Promise<void>;
  private stoppingBridge?: Promise<void>;

  // A clocked worker already submits on absolute deadlines. A second relative
  // throttle would discard good frames after tiny amounts of scheduler jitter.
  constructor(private readonly onError: (message: string) => void, private readonly clocked = false) {}

  get connected(): boolean {
    return !!this.session;
  }
  get atmosphere() {
    return this.session?.manual;
  }
  get directUsb() {
    return !!this.session?.directUsb;
  }
  get fps(): number {
    return this.connected ? this.rate : 0;
  }

  private reset(layout: string) {
    this.held.clear();
    this.layout = layout;
    this.busy = this.dark = this.pendingBlackout = false;
    this.lastSent = -Infinity;
    this.count = this.rate = 0;
    this.lastSample = performance.now();
  }

  /** Invoke in a user gesture after review, including for generic profiles.
   * The selected port never enters the showfile or an unattended player. */
  async connectUsb(patch: Patch, reviewedLayout: string, serial = ''): Promise<string> {
    if (this.clocked) throw Error('Open the direct USB port from the Studio output panel.');
    if (this.opening || this.session || this.stoppingUsb || this.stoppingBridge) throw Error('DMX is already in use.');
    this.opening = true;
    this.cancelled = false;
    let session: Session | undefined;
    try {
      const usb = await openUsbPro(patch, reviewedLayout, serial, () => this.cancelled, (reason) => {
        if (session && this.session === session) this.fail(reason);
      });
      if (this.cancelled || patch.layoutKey !== reviewedLayout || !patch.valid) {
        await usb.stop();
        throw Error('USB connection cancelled. Review the patch again.');
      }
      this.session = session = {
        send: usb.send, stop: usb.stop, directUsb: true,
        maxUniverses: 1, maxUniverse: usb.universe, usbUniverse: usb.universe, reviewedLayout,
      };
      this.reset(reviewedLayout);
      return usb.name;
    } finally {
      this.opening = false;
    }
  }

  /** reviewedLayout is supplied only after an operator has reviewed this exact
   * set of addresses and assignments. It expires with the session. */
  async connect(
    address: string,
    reviewedLayout?: string,
    routing?: { plan: RoutePlan; patch: Patch },
    occupied?: readonly number[],
  ): Promise<string> {
    if (this.opening || this.session || this.stoppingUsb) throw new Error('DMX is already open or connecting.');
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

    // Snapshot before awaiting the bridge. Pin even a generic patch to the route review.
    const review = routing && {
      valid: routing.patch.valid,
      plan: structuredClone(routing.plan),
      universes: [...routing.patch.universes],
      layout: routing.patch.layoutKey,
    };
    if (
      review &&
      (!review.valid || !review.universes.length || (reviewedLayout && reviewedLayout !== review.layout))
    )
      throw Error('Check the route plan against the current patch.');
    const universes = review?.universes ?? [...(occupied ?? [])];
    this.opening = true;
    this.cancelled = false;
    try {
      if (this.stoppingBridge) {
        await this.stoppingBridge;
        if (this.cancelled) throw Error('DMX connection cancelled.');
      }
      const endpoint = url.origin + '/api/studio/dmx';
      const data = await post(endpoint + '/open', 'open');
      if (!data.token || typeof data.token !== 'string')
        throw Error('This bridge does not support Studio DMX.');
      let usbUniverse: number | undefined;
      try {
        if (
          !Number.isInteger(data.maxUniverse) ||
          !Number.isInteger(data.maxUniverses)
        ) {
          throw Error('This bridge does not support Studio DMX.');
        }
        if (this.cancelled) throw Error('DMX connection cancelled.');
        usbUniverse = checkRouteHandshake(data.version, data.routePlan, review?.plan, universes, data);
        if (
          review &&
          (review.universes.length > data.maxUniverses || review.universes.at(-1)! > data.maxUniverse)
        ) {
          throw Error('The route plan exceeds the bridge capacity.');
        }
        if (reviewedLayout && data.holdMask !== true)
          throw Error('Update the local Studio bridge for custom fixture modes.');
        if (
          data.atmosphere !== undefined &&
          (review || data.outputs.length !== 1 || !isAtmosphere(data.atmosphere, data.maxUniverse))
        ) {
          throw Error('Check the dedicated atmosphere configuration on the bridge.');
        }
      } catch (e) {
        await post(endpoint + '/stop', data.token).catch(() => {});
        throw e;
      }
      const session: Session = (this.session = {
        send: (body) => post(endpoint, data.token, body),
        stop: () => post(endpoint + '/stop', data.token),
        maxUniverse: data.maxUniverse,
        maxUniverses: data.maxUniverses,
        usbUniverse,
        reviewedLayout,
      });
      if (data.atmosphere)
        session.manual = new ManualAtmosphere(
          data.atmosphere,
          (route, body) => post(endpoint + route, data.token, body),
          (error) => {
            if (this.session === session) this.fail('Manual release unconfirmed. ' + message(error));
          },
        );
      this.reset(review?.layout ?? '');
      return (
        data.outputs.join(' + ') +
        (review
          ? ' · ' + review.plan.routes.length + (review.plan.routes.length === 1 ? ' route' : ' routes')
          : '')
      );
    } finally {
      this.opening = false;
    }
  }

  send(patch: Patch, colors: Colors, blackout = false, aims?: Aims, manualAllowed = false): void {
    const session = this.session;
    if (!session) return;
    // First write establishes the reviewed heads' actual starting positions
    // in the dark. The next render can light them after the write completes.
    if (session.directUsb && !this.buffer) blackout = true;
    if (session.usbUniverse !== undefined &&
        (patch.universes.length !== 1 || patch.universes[0] !== session.usbUniverse)) {
      this.fail('DMX USB Pro requires a patch occupying only U' + session.usbUniverse + '. Reconnect after review.');
      return;
    }
    if (session.manual) {
      session.manual.observe(!blackout && manualAllowed === true);
      const u = session.manual.config.universe;
      if (patch.universes.includes(u)) {
        this.fail('U' + u + ' is reserved for manual atmosphere. Use a separate universe.');
        return;
      }
    }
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
    if (!this.clocked && (blackout === this.dark || (session.directUsb && !blackout)) && now - this.lastSent < 25)
      return;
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
        const iris = target.iris ?? fixture.iris,
          frost = target.frost ?? fixture.frost;
        const framing = target.framing ?? fixture.framing;
        const native = aims?.get(id)?.native;
        const focusDistance = target.focusDistance ?? fixture.focusDistance;
        // Treat an invalid renderer value as a failed frame. Converting NaN to a byte
        // would command a lens endpoint, even when the dimmer is closed.
        if (
          !Number.isFinite(pan) ||
          !Number.isFinite(tilt) ||
          (zoom !== undefined && !Number.isFinite(zoom)) ||
          (framing !== undefined && !validFraming(framing)) ||
          (native && nativeLanes.some(k => native[k] !== undefined && !validNative(k, native[k]))) ||
          (iris !== undefined && !(iris >= 0 && iris <= 1)) ||
          (frost !== undefined && !(frost >= 0 && frost <= 1)) ||
          (focusDistance !== undefined && !(Number.isFinite(focusDistance) && focusDistance >= 0 && focusDistance <= 1))
        ) {
          this.fail('Invalid position for “' + (fixture.name || id) + '”. Output stopped.');
          return;
        }
        this.held.set(id, {
          pan,
          tilt,
          zoom,
          fixedGobo: aims?.get(id)?.fixedGobo,
          indexedGobo: aims?.get(id)?.indexedGobo,
          secondGobo: aims?.get(id)?.secondGobo,
          prism1: aims?.get(id)?.prism1,
          prism2: aims?.get(id)?.prism2,
          focusDistance,
          iris,
          frost,
          framing: framing && structuredClone(framing),
          native: native && { ...native },
        });
      }
    }
    this.buffer = encodeDmx(patch, colors, blackout, this.held, this.buffer);
    const expectedUniverses = patch.universes.length;
    this.busy = true;
    void (session.manual?.send(this.buffer) ?? session.send(this.buffer))
      .then((reply) => {
        if (this.session !== session) return;
        // Older bridges omit this count. Manual holds have their own reply contract.
        if (!session.manual && reply && 'universes' in reply && reply.universes !== undefined &&
            reply.universes !== expectedUniverses)
          throw Error('DMX bridge acknowledged a partial frame. Check universe routing before reconnecting.');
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
    if (this.stoppingUsb) return this.stoppingUsb;
    if (this.stoppingBridge) return this.stoppingBridge;
    const session = this.session;
    this.session = undefined;
    this.buffer = undefined;
    if (!session) return;
    session.manual?.close();
    if (session.directUsb) {
      this.stoppingUsb = session.stop().then(() => {}, error => {
        this.onError('USB blackout unconfirmed. ' + message(error));
      }).finally(() => { this.stoppingUsb = undefined; });
      return this.stoppingUsb;
    }
    // The bridge invalidates this token before acknowledging the blackout. Any late
    // in-flight request cannot re-light the desk, even when the tab is unloading.
    // The worker must also await stops initiated by asynchronous send failures.
    this.stoppingBridge = session.stop().then(() => {}, error => {
      this.onError(`Blackout unconfirmed. ${message(error)}`);
    }).finally(() => { this.stoppingBridge = undefined; });
    return this.stoppingBridge;
  }
}
