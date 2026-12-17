import { paceWidth, zoomDemand } from './cadBeamPace';
import type { WidthKey } from './cadBeamWidthFollow';
import type { TrackingKey } from './trackingKeys';

export const paceMarkup = `<section id="mi-beam-limits" class="bm-pace" aria-label="Lens speed" hidden>
<strong>Lens speed</strong>
<div class="bm-fields">
<label>Zoom limit (°/s)<input type="number" id="mi-beam-rate" min="0.01" max="3600" step="any" inputmode="decimal" placeholder="Unknown" aria-describedby="mi-beam-rate-help"></label>
<button type="button" id="mi-beam-peak-rate" class="box">Fastest move</button>
<button type="button" id="mi-beam-pace" hidden>Fit to limit</button>
<button type="button" id="mi-beam-undo-pace" class="box" hidden>Restore widths</button>
</div>
<div id="mi-beam-pace-status" role="status"></div>
<small id="mi-beam-pace-change" role="status"></small>
<small id="mi-beam-rate-help"></small>
</section>`;

export function lensPace(
  root: HTMLElement,
  select: (i: number) => void,
  replace: (values: WidthKey[]) => void,
  refresh: () => void,
) {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#mi-beam-' + id)!;
  const limit = get<HTMLInputElement>('rate'),
    peak = get<HTMLButtonElement>('peak-rate'),
    fit = get<HTMLButtonElement>('pace'),
    undo = get<HTMLButtonElement>('undo-pace');
  const note = get('pace-status'),
    help = get('rate-help'),
    change = get('pace-change');
  let base: number | undefined,
    spare = false,
    enabled = false;
  let original: WidthKey[] | undefined,
    peakIndex = 0,
    blocked = false;
  let run: (() => ReturnType<typeof paceWidth>) | undefined;
  let fast: number[] = [];
  const rate = () => (limit.value || limit.validity.badInput ? limit.valueAsNumber : undefined);
  const clear = () => {
    original = undefined;
    change.textContent = '';
  };
  limit.oninput = () => {
    if (enabled && spare) {
      clear();
      refresh();
    }
  };
  peak.onclick = () => {
    if (enabled) {
      select(peakIndex);
      get('width-curve').scrollIntoView({ block: 'nearest' });
    }
  };
  undo.onclick = () => {
    if (!enabled || !original) return;
    const prior = original;
    clear();
    replace(prior);
  };
  fit.onclick = () => {
    if (!run || !enabled || fit.disabled) return;
    try {
      const { keys, error, changed, endChanged } = run();
      // Never silently discard edits. This changes only the current draft.
      change.textContent = `${changed} width ${changed === 1 ? 'mark' : 'marks'} adjusted · up to ${Math.ceil(error * 1000)} mm at the marks. ${endChanged ? 'The closing width changed. ' : ''}Dashed line shows the previous widths.`;
      replace(keys);
    } catch (e) {
      change.textContent = e instanceof Error ? e.message : 'Check the receiver and width marks.';
    }
  };
  return {
    reset(value: number | undefined, extra: boolean) {
      clear();
      base = value;
      spare = extra;
      limit.value = value === undefined ? '' : String(value);
      limit.readOnly = !extra;
    },
    discard() {
      clear();
      limit.value = base === undefined ? '' : String(base);
    },
    clear,
    get rate() {
      return rate();
    },
    get changed() {
      return spare && rate() !== base;
    },
    get blocked() {
      return blocked;
    },
    get fast() {
      return fast;
    },
    get original() {
      return original;
    },
    update(
      keys: WidthKey[],
      zoom: readonly TrackingKey[] | undefined,
      editable: boolean,
      solve: (rate: number) => ReturnType<typeof paceWidth>,
    ) {
      const cap = rate();
      enabled = editable;
      run = undefined;
      fast = [];
      const invalid =
        limit.validity.badInput || (cap !== undefined && (!Number.isFinite(cap) || cap < 0.01 || cap > 3600));
      limit.disabled = !editable;
      limit.setAttribute('aria-invalid', String(invalid));
      help.textContent = spare
        ? cap !== base
          ? 'Hold to update this spare across all cues. Other held moves will be checked.'
          : 'Optional for this spare. Applies across all cues. Leave blank if unknown.'
        : 'Set the receiver’s limit in Patch → Motor timing.';
      fit.hidden = true;
      undo.hidden = !original;
      peak.disabled = undo.disabled = !editable;
      blocked = true;
      note.classList.toggle('bm-blocked', invalid);
      if (!zoom || invalid) {
        note.textContent = invalid ? 'Enter 0.01–3,600°/s or clear the limit.' : '';
        peak.disabled = true;
        return;
      }
      let d;
      try {
        d = zoomDemand(zoom, cap);
      } catch (e) {
        note.classList.add('bm-blocked');
        note.textContent = e instanceof Error ? e.message : 'Review the lens timing.';
        peak.disabled = true;
        return;
      }
      peakIndex = d.index;
      const start = zoom[d.index - 1].time,
        end = zoom[d.index].time;
      peak.textContent = `Fastest · +${end.toFixed(3)} s`;
      const range = `${start.toFixed(3)}–${end.toFixed(3)} s`;
      const speed = `${+d.peak.toFixed(3)}°/s`;
      blocked = !!d.over;
      note.classList.toggle('bm-blocked', blocked);
      if (!cap) {
        note.textContent = `Peak request ${speed} · ${range} · motor speed unverified.`;
      } else if (!blocked) {
        note.textContent = `Within limit · peak ${speed} · ${range}. Verify on site.`;
      } else {
        note.textContent = `${d.over} ${d.over === 1 ? 'move exceeds' : 'moves exceed'} ${cap}°/s. Peak ${speed} · ${range} needs ${Math.ceil(d.extra * 1000)} ms more.`;
        fast = zoom.flatMap((k, i) =>
          i && Math.abs(k.value - zoom[i - 1].value) > cap * (k.time - zoom[i - 1].time) + 1e-10 ? [i] : [],
        );
        fit.disabled = !editable;
        fit.hidden = false;
        run = () => {
          const result = solve(cap);
          original = keys.map((k) => ({ ...k }));
          return result;
        };
      }
    },
  };
}
