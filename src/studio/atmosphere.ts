/** Manual utility only. There is no fixture, cue, audio or show serialization path. */
export const units = {
  'haze-2dx': {
    name: 'CHAUVET DJ Hurricane Haze 2DX',
    chart: 'https://www.chauvetdj.com/wp-content/uploads/2025/12/Hurricane_Haze_2DX_UM_Rev2.pdf#page=11',
  },
  'fog-1600': {
    name: 'CHAUVET DJ Hurricane 1600',
    chart: 'https://www.chauvetdj.com/wp-content/uploads/2015/12/Hurricane_1600_UM_Rev2.pdf#page=11',
  },
};
export interface AtmosphereConfig {
  version: 1;
  kind: keyof typeof units;
  universe: number;
  channel: number;
}

export function isAtmosphere(value: unknown, maxUniverse: number): value is AtmosphereConfig {
  const v = value as AtmosphereConfig;
  return (
    !!v &&
    v.version === 1 &&
    typeof v.kind === 'string' &&
    Object.hasOwn(units, v.kind) &&
    Number.isInteger(v.universe) &&
    v.universe >= 1 &&
    v.universe <= maxUniverse &&
    Number.isInteger(v.channel) &&
    v.channel >= 1 &&
    v.channel <= (v.kind === 'haze-2dx' ? 511 : 512)
  );
}

type Post = (route: string, body?: Uint8Array<ArrayBuffer>) => Promise<{ lease?: string }>;
type Hold = { level: number; fan: number; valid: () => boolean; deadline: number; nonce?: string };

const foreground = () =>
  typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus();
const percent = (x: number, cap: number) => Number.isInteger(x) && x >= 1 && x <= cap;

export class ManualAtmosphere {
  private current?: Hold;
  private permittedUntil = 0;
  private cooldown = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private buffer?: Uint8Array<ArrayBuffer>;
  private closed = false;

  constructor(
    readonly config: AtmosphereConfig,
    private post: Post,
    private fail: (e: unknown) => void,
  ) {}

  get active() {
    return !!this.current;
  }
  get ready() {
    const now = performance.now();
    return !this.closed && now < this.permittedUntil && now >= this.cooldown && foreground();
  }
  get resting() {
    return performance.now() < this.cooldown;
  }

  observe(permitted: boolean) {
    const now = performance.now();
    if (this.current && (!permitted || !this.valid(this.current))) this.release();
    this.permittedUntil = permitted ? now + 165 : 0;
  }

  press(e: PointerEvent, level: number, fan: number, valid: () => boolean) {
    if (
      e.type !== 'pointerdown' ||
      !e.isTrusted ||
      !e.isPrimary ||
      e.button !== 0 ||
      this.active ||
      !this.ready ||
      !percent(level, 25) ||
      !(this.config.kind === 'haze-2dx' ? percent(fan, 100) : fan === 0) ||
      !valid()
    )
      return false;
    this.current = { level, fan, valid, deadline: performance.now() + 1000 };
    this.timer = setTimeout(() => this.release(), 1000);
    return true;
  }
  release() {
    if (!this.current) return;
    clearTimeout(this.timer);
    this.current = undefined;
    this.cooldown = performance.now() + 1100;
    if (!this.closed) void this.post('/atmosphere/off').catch(this.fail);
  }
  close() {
    this.closed = true;
    this.release();
    this.buffer = undefined;
  }
  private valid(h: Hold) {
    return h === this.current && this.ready && performance.now() < h.deadline && h.valid();
  }

  /** Called in the lighting transport's single-flight loop. No autonomous
   * renewal. Every accepted hold consumes a new, short-lived server nonce. */
  async send(frame: Uint8Array<ArrayBuffer>) {
    const h = this.current;
    if (!h || !this.valid(h)) {
      this.release();
      return this.post('', frame);
    }
    let reply;
    if (!h.nonce) {
      // Always establish a current, collision-free lighting frame first.
      await this.post('', frame);
      if (!this.valid(h)) return;
      reply = await this.post('/atmosphere/lease');
    } else {
      if (this.buffer?.length !== frame.length + 18) this.buffer = new Uint8Array(frame.length + 18);
      for (let i = 0; i < 16; i++) this.buffer[i] = parseInt(h.nonce.slice(i * 2, i * 2 + 2), 16);
      this.buffer[16] = h.level;
      this.buffer[17] = h.fan;
      this.buffer.set(frame, 18);
      h.nonce = undefined;
      try {
        reply = await this.post('/atmosphere/hold', this.buffer);
      } catch (error) {
        // An explicit release can reach the bridge before an in-flight
        // heartbeat. The bridge discarded that heartbeat without sending it.
        if (error instanceof Error && error.message.startsWith('Manual control expired.')) {
          this.release();
          return;
        }
        throw error;
      }
    }
    if (!this.valid(h)) {
      if (this.current === h) this.release();
      return;
    }
    if (typeof reply.lease !== 'string' || !/^[0-9a-f]{32}$/.test(reply.lease)) {
      this.release();
      return;
    }
    h.nonce = reply.lease;
  }
}
