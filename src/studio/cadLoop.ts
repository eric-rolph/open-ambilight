import { PLAYER_RATE } from './playerPackage';

const frame = 1 / PLAYER_RATE;
// Match the timeline's end-of-cue test after subtracting absolute show times.
const epsilon = 1e-9;

export type CueLoop = {
  index: number;
  duration: number;
  start: number;
  end: number;
  enabled: boolean;
};

export function cueLoop(index: number, duration: number, previous?: CueLoop): CueLoop {
  if (!Number.isInteger(index) || index < 0 || !Number.isFinite(duration) || duration <= 0)
    throw Error('Choose a timed cue to loop.');
  if (previous?.index === index && previous.duration === duration) return previous;
  return { index, duration, start: 0, end: duration, enabled: false };
}

/** Marks use elapsed cue seconds, independent of the scrubber's rounded thumb.
 * Keep the other endpoint fixed. A crossed or too-short edit cannot move it. */
export function markLoop(loop: CueLoop, mark: 'start' | 'end', age: number): CueLoop {
  if (!Number.isFinite(age) || age < -epsilon || age > loop.duration + epsilon) return loop;
  const at = Math.max(0, Math.min(loop.duration, age));
  const start = mark === 'start' ? at : loop.start;
  const end = mark === 'end' ? at : loop.end;
  if (end <= start || (end - start < frame - epsilon && (start !== 0 || end !== loop.duration)))
    return loop;
  return { ...loop, start, end, enabled: true };
}

/** Undefined means keep the current transport. Otherwise return the exact
 * normalized seek position. Out is exclusive, including on a fractional beat. */
export function loopSeek(loop: CueLoop, age: number, stepping: boolean): number | undefined {
  if (!loop.enabled || !Number.isFinite(age)) return;
  if (age < loop.start - epsilon || age + (stepping ? frame : 0) >= loop.end - epsilon)
    return loop.start / loop.duration;
}

/** Local review controls. No state enters the show, CAD review file or live player. */
export function cadLoop(host: HTMLElement) {
  host.hidden = true;
  host.setAttribute('role', 'group');
  host.setAttribute('aria-label', 'Cue loop');
  host.innerHTML = `
    <button type="button" class="box" id="mi-loop-enable" aria-pressed="false" title="Repeat the cue or marked range during playback">Loop</button>
    <button type="button" class="box" id="mi-loop-in" title="Start repeating at the current frame">Set in</button>
    <button type="button" class="box" id="mi-loop-out" title="Repeat up to but excluding the current frame">Set out</button>
    <button type="button" class="box" id="mi-loop-reset" title="Clear both marks and stop repeating">Reset loop</button>
    <output id="mi-loop-range" aria-live="polite"></output>`;
  const button = (name: string) => host.querySelector<HTMLButtonElement>('#mi-loop-' + name)!;
  const toggle = button('enable');
  const enter = button('in');
  const leave = button('out');
  const reset = button('reset');
  const label = host.querySelector('output')!;
  let loop: CueLoop | undefined;
  let current: number | undefined;

  function pending() {
    current = undefined;
    enter.disabled = leave.disabled = true;
  }

  function render(warning = '') {
    host.hidden = !loop;
    if (!loop) return;
    const whole = !loop.start && loop.end === loop.duration;
    toggle.setAttribute('aria-pressed', String(loop.enabled));
    reset.disabled = !loop.enabled && whole;
    const range = whole ? 'Whole cue' : loop.start.toFixed(3) + ' – ' + loop.end.toFixed(3) + ' s';
    label.textContent = (loop.enabled ? 'Loop on · ' : 'Loop off · ') + range + warning;
  }

  function mark(which: 'start' | 'end') {
    if (!loop || current === undefined) return;
    const next = markLoop(loop, which, current);
    const changed = next !== loop;
    loop = next;
    render(changed ? '' : ' · Set out at least ' + frame * 1000 + ' ms after in.');
  }
  toggle.onclick = () => {
    if (!loop) return;
    loop = { ...loop, enabled: !loop.enabled };
    render();
  };
  enter.onclick = () => mark('start');
  leave.onclick = () => mark('end');
  reset.onclick = () => {
    if (!loop) return;
    loop = cueLoop(loop.index, loop.duration);
    render();
  };

  return {
    get enabled() {
      return !!loop?.enabled;
    },
    cue(index: number, duration: number) {
      pending();
      loop = cueLoop(index, duration, loop);
      render();
    },
    clear() {
      pending();
      loop = undefined;
      render();
    },
    pending,
    sample(age: number) {
      if (!loop || !Number.isFinite(age)) return pending();
      if (current === undefined && loop.duration > frame + epsilon)
        enter.disabled = leave.disabled = false;
      current = age;
    },
    start(age?: number) {
      return loop && age !== undefined ? loopSeek(loop, age, false) : undefined;
    },
    next(age: number) {
      return loop && loopSeek(loop, age, true);
    },
  };
}
