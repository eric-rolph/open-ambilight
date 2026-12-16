import { prepareTimeline } from './prepareTimeline';
import { DmxOutput } from './dmx';
import { encodeDmx } from './patch';
import {
  PlaybackClock,
  playbackCore,
  packPreview,
  checkPlaybackOutput,
  type PlaybackRequest,
  type PlaybackResponse,
} from './playbackClock';
import type { PlayerCore } from './playerCore';

const host = self as unknown as {
  postMessage: (value: PlaybackResponse, transfer?: Transferable[]) => void;
  onmessage: (event: MessageEvent<PlaybackRequest>) => void;
};
const info = (kind: Exclude<PlaybackResponse['kind'], 'frame'>, message = '') =>
  host.postMessage({ kind, message });
const problem = (e: unknown) => (e instanceof Error ? e.message : String(e));
let core: PlayerCore,
  clock: PlaybackClock,
  timer: ReturnType<typeof setTimeout>,
  wire: Uint8Array<ArrayBuffer> | undefined;
let previousWorkMs: number | null = null;
let credit = true,
  returned: ArrayBuffer | undefined,
  index = 0,
  closed = false;
let opening: Promise<string> | undefined,
  active = false,
  pulse = -Infinity,
  stopError = '';
const dmx = new DmxOutput((message) => {
  if (closed) stopError = message;
  else void shutdown(message);
}, true);
function expired() {
  const age = performance.timeOrigin + performance.now() - pulse;
  return !Number.isFinite(age) || age > 950 || age < -50;
}
async function shutdown(reason = '') {
  if (closed) return;
  closed = true;
  clearTimeout(timer);
  info('stopping', reason);
  const stop = dmx.disconnect();
  const [handshake] = await Promise.allSettled([opening, stop]);
  if (handshake.status === 'rejected' && problem(handshake.reason) !== 'DMX connection cancelled.')
    stopError = problem(handshake.reason);
  await dmx.disconnect();
  info(reason || stopError ? 'fatal' : 'closed', [reason, stopError].filter(Boolean).join(' '));
}
async function arm(req: Extract<PlaybackRequest, { kind: 'arm' }>) {
  try {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname))
      throw Error('Use local Studio for network output.');
    checkPlaybackOutput(core, clock.rate, req.layout);
    pulse = req.pulse;
    if (expired()) throw Error('Review expired.');
    const patch = core.patch;
    opening = dmx.connect(
      req.address,
      req.layout,
      req.routes ? { plan: req.routes, patch } : undefined,
      patch.universes,
    );
    const label = await opening;
    if (closed) return;
    if (expired() || dmx.atmosphere) throw Error('Use a supervised, lighting-only bridge.');
    const frame = core.tick(performance.now());
    dmx.send(patch, frame.rgb, true, frame.aim);
    if (closed) return;
    active = true;
    info('connected', label);
  } catch (error) {
    void shutdown(problem(error));
  } finally {
    opening = undefined;
  }
}
function run() {
  if (closed) return;
  try {
    const now = performance.now();
    if ((active || opening) && expired())
      return void shutdown('Operator heartbeat lost. Review the output again.');
    if (clock.sample(now)) {
      const output = core.tick(now);
      const status = core.status();
      clock.record(status, previousWorkMs);
      if (!active || credit) wire = encodeDmx(core.patch, output.rgb, status.blackout, output.aim, wire);
      if (active) {
        if (expired()) return void shutdown('Rendering stalled. Review the output again.');
        dmx.send(core.patch, output.rgb, status.blackout, output.aim);
        if (closed) return;
      }
      if (credit) {
        const frame = core.preview;
        const data = packPreview(core.patch, frame, wire!, index, returned);
        returned = undefined;
        credit = false;
        const { ticks, hz, missed, peakGap } = clock;
        host.postMessage(
          {
            kind: 'frame',
            data,
            index,
            aim: frame.aim,
            fxTime: frame.fxTime,
            matrixImage: frame.matrixImage,
            status,
            handles: core.handles(),
            ticks,
            hz,
            missed,
            peakGap,
            history: clock.takeHistory(),
            cost: performance.now() - now,
            fps: dmx.fps,
          },
          [data.buffer],
        );
      }
      previousWorkMs = performance.now() - now;
    }
    timer = setTimeout(run, Math.max(0, Math.ceil(clock.due - performance.now())));
  } catch (error) {
    void shutdown(problem(error));
  }
}
host.onmessage = ({ data: m }) => {
  if (closed) return;
  try {
    if (m.kind === 'close') return void shutdown();
    if (m.kind === 'init') {
      if (core) throw Error('Already running.');
      const { setup } = m;
      if (setup.mode === 'timeline') prepareTimeline(setup.show, setup.rate, () => playbackCore(setup));
      core = playbackCore(setup);
      if (m.locate) {
        if (!Number.isInteger(m.locate.index) || !core.patch.universes[m.locate.index])
          throw Error('Select an available universe.');
        core.command('seek', performance.now(), m.locate.time);
        index = m.locate.index;
      }
      clock = new PlaybackClock(m.setup.rate, performance.now());
      return run();
    }
    if (!core) return;
    if ((active || opening) && expired())
      return void shutdown('Operator heartbeat lost. Review the output again.');
    switch (m.kind) {
      case 'credit':
        credit = true;
        returned = m.buffer;
        return;
      case 'pulse':
        pulse = m.pulse;
        return;
      case 'universe':
        index = m.index;
        return;
      case 'arm':
        if (!active && !opening) void arm(m);
        return;
    }
    if (opening) throw Error('Wait for the bridge.');
    switch (m.kind) {
      case 'master':
        core.setMaster(m.value);
        break;
      case 'tempo':
        core.tempo(m.master, m.bpm);
        break;
      case 'executor':
        core.operate(m.slot, m.action, m.value);
        break;
      case 'command':
        core.command(m.action, performance.now(), m.value);
        break;
    }
  } catch (error) {
    if (m.kind === 'init') void shutdown(problem(error));
    else info('error', problem(error));
  }
};
