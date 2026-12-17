import { solveBeamKeys, type BeamKey } from './cadBeamFollow';
import type { beamRig } from './cadBeam';
import type { BeamScan } from './cadBeamScan';

type XY = { x: number; depth: number };
export const motionMarkup = `<div id="mi-beam-motion" hidden>
<div class="bm-fields">
<label>Moving focus<select id="mi-beam-key"></select></label>
<label>Seconds after GO<input id="mi-beam-key-time" type="number" min="0" step="any" inputmode="decimal"></label>
<button id="mi-beam-locate" type="button" class="box">Show frame</button></div>
<div class="bm-actions">
<button id="mi-beam-add" type="button" class="box">Insert mark</button>
<button id="mi-beam-delete" type="button" class="box">Delete mark</button>
<button id="mi-beam-single" type="button" class="box">Use single mark</button>
</div><small id="mi-beam-path-status" role="status"></small></div>`;

// Path coordinates remain in deck metres. Only the selected point appears in
// the shared mark editor. Keep the precision of all other samples intact.
export function beamPath(
  root: HTMLElement,
  edit: (p: XY) => void,
  refresh: () => void,
  jump: (tick: number) => void,
) {
  const get = <T extends HTMLElement>(id: string) => root.querySelector<T>('#mi-beam-' + id)!;
  const pick = get<HTMLSelectElement>('key'),
    time = get<HTMLInputElement>('key-time');
  const btn = (id: string) => get<HTMLButtonElement>(id);
  const group = get('motion'),
    status = get('path-status');
  let keys: BeamKey[] | undefined,
    index = 0,
    duration = 0,
    rate = 40;
  // Geometry and motor-limit checks can be expensive on touring scenery.
  // Reuse the same solve while the transport runs or the selection changes.
  let cache:
    | {
        rig: ReturnType<typeof beamRig>;
        id: string;
        signature: string;
        result?: ReturnType<typeof solveBeamKeys>;
        error: string;
      }
    | undefined;
  let error = '',
    canEdit = false;
  function choices() {
    group.hidden = !keys;
    pick.replaceChildren(
      ...(keys ?? []).map(
        (k, i) => new Option(`${i + 1} / ${keys!.length}   ·   ${k.time.toFixed(3)} s`, String(i)),
      ),
    );
    if (!keys) return;
    pick.selectedIndex = index;
    time.value = String(keys[index].time);
  }
  function select(i: number) {
    if (!keys?.[i]) return;
    index = i;
    choices();
    edit(keys[i]);
  }
  function load(path?: BeamKey[]) {
    cache = undefined;
    keys = path?.map((k) => ({ ...k }));
    index = 0;
    choices();
  }
  pick.onchange = () => {
    if (canEdit) select(pick.selectedIndex);
  };
  time.oninput = () => {
    if (!keys || !index || !canEdit) return;
    keys[index].time = time.valueAsNumber;
    pick.options[index].text =
      `${index + 1} / ${keys.length}   ·   ${time.value ? Number(time.value).toFixed(3) + ' s' : 'Set time'}`;
    refresh();
  };
  btn('locate').onclick = () => {
    if (canEdit && keys)
      jump(
        Math.max(0, Math.min(Math.ceil((duration - 1e-9) * rate) - 1, Math.round(keys[index].time * rate))),
      );
  };
  btn('delete').onclick = () => {
    if (!keys || !index || keys.length <= 2 || !canEdit) return;
    keys.splice(index, 1);
    select(index - 1);
  };
  btn('add').onclick = () => {
    if (!keys || keys.length >= 128 || !canEdit) return;
    const i = Math.min(index, keys.length - 2),
      a = keys[i],
      b = keys[i + 1];
    if (b.time - a.time < 0.02) return;
    keys.splice(i + 1, 0, {
      time: (a.time + b.time) / 2,
      x: (a.x + b.x) / 2,
      depth: (a.depth + b.depth) / 2,
    });
    select(i + 1);
  };
  btn('single').onclick = () => {
    if (!keys || !canEdit || btn('single').disabled) return;
    const p = keys[index];
    load();
    edit(p);
  };
  function validate(rig: ReturnType<typeof beamRig>, id: string, candidate: BeamKey[]) {
    if (candidate.at(-1)!.time > duration) throw Error('Keep the last mark within this cue.');
    return solveBeamKeys(rig, id, candidate);
  }
  return {
    load,
    select,
    follow(r: BeamScan) {
      if (!r.motion || !('keys' in r.motion)) return;
      rate = r.rate;
      load(r.motion.keys);
      select(0);
      group.scrollIntoView({ block: 'center' });
      pick.focus({ preventScroll: true });
    },
    get keys() {
      return keys;
    },
    get index() {
      return index;
    },
    get valid() {
      return !error;
    },
    set(p: XY) {
      if (keys) {
        keys[index].x = p.x;
        keys[index].depth = p.depth;
      }
    },
    check(rig: ReturnType<typeof beamRig>, id: string, p: XY) {
      if (keys)
        validate(
          rig,
          id,
          keys.map((k, i) => (i === index ? { ...k, x: p.x, depth: p.depth } : k)),
        );
    },
    update(rig: ReturnType<typeof beamRig>, id: string, length: number, eligible: boolean, widths = false) {
      error = '';
      if (!keys) return;
      duration = length;
      canEdit = eligible;
      time.max = String(duration);
      const signature = JSON.stringify([length, keys]);
      if (!cache || cache.rig !== rig || cache.id !== id || cache.signature !== signature) {
        cache = { rig, id, signature, error: '' };
        try {
          cache.result = validate(rig, id, keys);
        } catch (e) {
          cache.error = e instanceof Error ? e.message : 'Check the marks.';
        }
      }
      error = cache.error;
      time.disabled = !eligible || index === 0;
      pick.disabled = !eligible;
      btn('single').disabled = !eligible || widths;
      btn('locate').disabled = !eligible || !Number.isFinite(keys[index].time);
      const i = Math.min(index, keys.length - 2);
      btn('add').disabled =
        !eligible || keys.length >= 128 || !!error || keys[i + 1].time - keys[i].time < 0.02;
      btn('delete').disabled = !eligible || index === 0 || keys.length <= 2;
      status.textContent =
        error ||
        (widths
          ? 'Move this mark on deck or below. Width marks keep their own times.'
          : 'Edit the selected mark on the deck or below. Width applies at GO.');
      status.classList.toggle('bm-blocked', !!error);
      return cache.result?.[index];
    },
  };
}
