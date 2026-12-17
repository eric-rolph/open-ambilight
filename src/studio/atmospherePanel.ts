import { SYNTH_STUDY } from './nightfall';
import { units } from './atmosphere';
import type { DmxOutput } from './dmx';

/** Mounted only in an already connected local DMX dialog. Nothing is saved. */
export function attachAtmosphere(dialog: HTMLDialogElement, dmx: DmxOutput) {
  const manual = dmx.atmosphere;
  const section = dialog.querySelector('section');
  if (!manual || !section || !dialog.open) return;
  const { kind, universe, channel } = manual.config;
  const { name, chart } = units[kind];
  const haze = kind === 'haze-2dx';
  const device = haze ? 'haze' : 'fog';
  const panel = document.createElement('div');
  const slider = (
    id: string,
    label: string,
    max: number,
  ) => `<label>${label} <output id="${id}Value">0%</output>
      <input aria-label="${label}" id="${id}" type="range" min="0" max="${max}" value="0" step="1" style="width:100%"></label>`;
  panel.innerHTML = `<h3>Manual atmosphere</h3>
    <p>${name} · U${universe}.${channel}${haze ? '–' + (channel + 1) : ''} · <a href="${chart}" target="_blank" rel="noopener noreferrer">DMX chart ↗</a></p>
    <p>Reserve this entire universe for this unit. Select ${SYNTH_STUDY} as the audio source and pause playback. Set levels and hold for up to one second. Release to stop.</p>
    <div class="pair">${slider('manualAir', 'Output', 25)}${haze ? slider('manualFan', 'Fan', 100) : ''}</div>
    <label class="check"><input type="checkbox" id="manualCheck">I verified the unit, route, address, local shutoff and venue approval.</label>
    <p id="manualState" role="status"></p>
    <button type="button" id="manualHold" class="box" style="touch-action:none;user-select:none;width:100%" disabled>Hold for ${device}</button>`;
  section.append(panel);
  const input = (selector: string) => panel.querySelector<HTMLInputElement>(selector)!;
  const level = input('#manualAir'),
    fan = haze ? input('#manualFan') : undefined;
  const check = input('#manualCheck');
  const status = panel.querySelector<HTMLElement>('#manualState')!;
  const button = panel.querySelector<HTMLButtonElement>('#manualHold')!;
  const controller = new AbortController();
  const opts = { signal: controller.signal };
  let pointer: number | undefined,
    raf = 0;
  const present = () => dialog.open && panel.isConnected && dmx.atmosphere === manual;
  function stop() {
    if (pointer !== undefined) {
      const old = pointer;
      pointer = undefined;
      manual!.release();
      if (button.hasPointerCapture(old)) button.releasePointerCapture(old);
    }
  }
  function clear() {
    stop();
    check.checked = false;
    level.value = '0';
    if (fan) fan.value = '0';
  }
  function dispose() {
    clear();
    cancelAnimationFrame(raf);
    controller.abort();
    panel.remove();
  }
  function refresh() {
    if (!present()) return dispose();
    if (!manual!.active && pointer !== undefined) stop();
    if (!manual!.ready && !manual!.resting) clear();
    for (const el of [level, fan])
      if (el) {
        const text = el.value + '%';
        const out = panel.querySelector<HTMLOutputElement>('#' + el.id + 'Value')!;
        if (out.value !== text) out.value = text;
        el.disabled = manual!.active;
      }
    check.disabled = manual!.active;
    const selected = check.checked && +level.value > 0 && (!fan || +fan.value > 0);
    button.disabled = !(manual!.ready && selected);
    button.classList.toggle('primary', manual!.active);
    const message = manual!.active
      ? 'Manual hold requested · release to stop'
      : manual!.resting
        ? 'Released · cooling down'
        : !manual!.ready
          ? 'Locked · use paused ' + SYNTH_STUDY + ', positive master and no blackout, Director or timecode'
          : !selected
            ? 'Off · select positive levels and complete the check'
            : 'Off · press and hold to request output';
    if (status.textContent !== message) status.textContent = message;
    raf = requestAnimationFrame(refresh);
  }
  button.addEventListener(
    'pointerdown',
    (e) => {
      if (
        pointer !== undefined ||
        button.disabled ||
        !check.checked ||
        !e.isTrusted ||
        !e.isPrimary ||
        e.button !== 0
      )
        return;
      e.preventDefault();
      const value = +level.value,
        blower = fan ? +fan.value : 0;
      button.setPointerCapture(e.pointerId);
      pointer = e.pointerId;
      const valid = () =>
        present() &&
        pointer === e.pointerId &&
        button.hasPointerCapture(e.pointerId) &&
        check.checked &&
        +level.value === value &&
        (!fan || +fan.value === blower);
      if (!manual.press(e, value, blower, valid)) stop();
    },
    opts,
  );
  button.addEventListener(
    'pointermove',
    (e) => {
      if (pointer !== e.pointerId) return;
      const box = button.getBoundingClientRect();
      if (
        !(e.buttons & 1) ||
        e.clientX < box.left ||
        e.clientX > box.right ||
        e.clientY < box.top ||
        e.clientY > box.bottom
      )
        stop();
    },
    opts,
  );
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'contextmenu'])
    button.addEventListener(type, stop, opts);
  document.addEventListener('visibilitychange', clear, opts);
  window.addEventListener('blur', clear, opts);
  window.addEventListener('pagehide', clear, opts);
  dialog.addEventListener('cancel', clear, opts);
  dialog.addEventListener('close', dispose, opts);
  refresh();
}
