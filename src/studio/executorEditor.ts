import { frameSettings, chooseFraming } from './framing';
import { effects, groups, moves, patterns, signals, uid, blends, type Show, type Cue } from './model';
import { makeLayer, palettes } from './presets';
import { byId, dialog, esc, icon, open, opts, pad, type Icon } from './ui';
import { bindSequence, makeExecutor, snapshot, replacePage } from './executorDesign';
import { modes, mixes, resolveSequence, type Executor } from './executors';
import { labelPriority } from './playbackRules';
import { editedColor, keepLayerColor } from './arcColor';
import { colorStatus } from './arcLayers';
import { assignment, encoderModes, onLift, onPress, padNames, type Pad } from './executorControls';

const control = (
  id: string,
  label: string,
  value: string | number,
  map?: Record<string, string>,
  min = 0,
  max = 100,
  step = 0.01,
) =>
  `<label>${esc(label)}${map ? `<select data-p="${id}">${opts(map, value)}</select>` : `<input data-p="${id}" ${typeof value === 'string' ? 'type="text" maxlength="128"' : `type="number" min="${min}" max="${max}" step="${step === 1 ? 1 : 'any'}"`} value="${esc(typeof value === 'number' ? Number(value.toFixed(4)) : value)}" required>`}</label>`;
const action = (id: string, label: string, i: Icon, text = '') =>
  `<button type="button" data-do="${id}" title="${esc(label)}" aria-label="${esc(label)}">${icon(i, 15)}${esc(text)}</button>`;
const check = (id: string, name: string, value: boolean) =>
  `<label class="pe-check"><input data-p="${id}" type="checkbox" ${value ? 'checked' : ''}>${name}</label>`;
const names = (values: { name: string }[]) =>
  Object.fromEntries(values.map((v, i) => [i, pad(i + 1) + ' · ' + v.name]));
export function programSlot(
  s: Show,
  n: number,
  current: Cue,
  save: (next: Show) => void,
  audition: (draft: Show, x: Executor, step: () => number | undefined) => void,
) {
  const stored = s.executors?.find((x) => x.slot === n);
  const x = stored ? structuredClone(stored) : makeExecutor(n, [current]);
  const draft = { ...s, executors: [...(s.executors ?? []).filter((a) => a.slot !== n), x] };
  const followers = draft.executors.filter((a) => a.sequenceSource === x.id);
  const sources = draft.executors.filter((a) => a.id !== x.id && !a.sequenceSource && a.trackingPriority === undefined);
  const describe = (a: Executor) => pad(a.slot) + ' · ' + a.name;
  const sourceOptions = Object.fromEntries(sources.map((a) => [a.slot, describe(a)]));
  let step = 0,
    layer = 0,
    cue = 'now',
    animate = false,
    copy = 0;
  open('Playback ' + pad(n) + ' · Page ' + Math.ceil(n / 8), '<form id="pb-editor"></form>');
  dialog.classList.add('playback-editor');
  const box = byId<HTMLFormElement>('pb-editor');
  const pads = Object.keys(padNames) as Pad[];
  const masterNames = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, 'Master ' + (i + 1)]));
  const bindings = () => `<details class="pe-bindings" ${box.querySelector('.pe-bindings[open]') ? 'open' : ''}>
    <summary>Button assignments &amp; MIDI</summary>
    ${pads.map((pad, i) => {
      const a = assignment(x, pad);
      const name = padNames[pad];
      return `<div class="pe-binding"><strong>${name}<small>Note ${36 + i * 8 + (n - 1) % 8}</small></strong>
        ${control('press.' + pad, name + ' press', a.press, onPress)}
        ${control('release.' + pad, name + ' release', a.release, onLift)}
      </div>`;
    }).join('')}
    <div class="pe-fields">
      ${control('bind.master', 'Learn speed target', x.controls?.master ?? 1, masterNames)}
      ${control('bind.encoder', 'Level · CC ' + (20 + (n - 1) % 8), x.controls?.encoder ?? 'absolute', encoderModes)}
      ${check('bind.protect', 'Protect from Swop', !!x.controls?.protect)}
      ${action('defaults', 'Reset button and MIDI settings', 'RotateCcw', 'Reset controls')}
    </div>
    <p>Flash holds full. Temp follows the fader. Swop holds full and mutes other unprotected playbacks. Lifting ends the hold before the release action. Learn speed taps a master outside recording.</p>
  </details>`;
  const free = Object.fromEntries(
    Array.from({ length: 64 }, (_, i) => i + 1)
      .filter((id) => !draft.executors.some((e) => e.slot === id))
      .map((id) => [id, 'P' + Math.ceil(id / 8) + ' · ' + pad(id)]),
  );
  const showError = (msg: unknown) => {
    byId('pe-error').textContent = msg instanceof Error ? msg.message : String(msg);
  };
  // Leave the native color picker open while reflecting the live preview.
  const refreshColor = () => {
    const c = x.steps[step],
      l = c.layers[layer];
    const row = byId('pe-color');
    row.hidden = !c.arc && !l.keepColor;
    if (row.hidden) return;
    row.querySelector('span')!.innerHTML = colorStatus(c, l);
    const button = row.querySelector('button')!;
    button.textContent = l.keepColor ? 'Follow arc' : 'Keep color';
    button.title = l.keepColor
      ? 'Let Song arc change this layer’s colors'
      : 'Use layer colors through future palette changes';
  };
  const draw = () => {
    const source = sources.find((a) => a.id === x.sequenceSource);
    const steps = resolveSequence(x, draft.executors).steps;
    const c = steps[step],
      l = c.layers[layer];
    const palette = palettes.findIndex((p) => p.colors.every((v, i) => v === l.colors[i]));
    const title = stored ? 'Save playback' : 'Store playback';
    box.innerHTML = `<div class="pe-foot"><button class="primary" type="submit">${icon('Check')}${title}</button>
   <span>Preview only</span>${stored ? action('delete', 'Delete playback', 'Trash2') : ''}</div><div id="pe-error" role="alert"></div>
    <div class="pe-fields">
     ${control('x.name', 'Name', x.name)}${x.trackingPriority === undefined ? control('x.blend', 'Mix with stage', x.blend, mixes) :
       x.priorityClass ? '<p>Tracking · ' + esc(labelPriority(x)) + ' · Edit from the playback badge</p>' :
       control('x.trackingPriority', 'Tracking priority', x.trackingPriority, undefined, 0, 100, 1)}
     ${control('x.mode', 'Step through', x.mode, modes)}${x.mode === 'manual' ? control('x.level', 'Start level (%)', Math.round(x.level * 100)) : control('x.beat', 'Beats per step', x.beat, undefined, 0.125, 64, 0.001)}
    </div>
    <div class="pe-fields pe-three">${control('x.attack', 'Fade in (s)', x.attack, undefined, 0, 30, 0.001)}${control('x.release', 'Fade out (s)', x.release, undefined, 0, 30, 0.001)}
     ${x.mode === 'manual' ? control('x.exclusive', 'Exclusive', x.exclusive, { 0: 'Off', ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, 'Group ' + (i + 1)])) }) : control('x.level', 'Start level (%)', Math.round(x.level * 100))}
    </div>
    <div class="pe-fields">${x.trackingPriority === undefined ? check('x.motion', 'Drive movement', x.motion) : ''}${x.mode === 'manual' ? '' : control('x.exclusive', 'Exclusive group · 0 off', x.exclusive, undefined, 0, 8, 1)}</div>
    ${bindings()}
    ${followers.length ? '<p class="pe-link">Sequence edits also update ' + esc(followers.map(describe).join(', ')) + '.</p>'
      : x.trackingPriority === undefined && sources.length ? `<div class="pe-link">
        ${control('sequence', 'Sequence source', source?.slot ?? 0, { 0: source ? 'Detach as a local copy' : 'Local steps', ...sourceOptions })}
        <p>${source ? 'Edit steps on playback ' + source.slot + ' or detach to edit a copy.' : 'Share another playback’s steps and keep independent controls, timing and level.'}</p>
      </div>` : ''}
    <h3>Stack · ${steps.length} / 32 ${x.mode === 'manual' ? '' : check('animate', 'Run in preview', animate)}</h3>
    ${source ? control('step', 'Preview linked step', step, names(steps)) : `
    <div class="pe-tools">${control('step', 'Selected step', step, names(x.steps))}${action('up', 'Move step earlier', 'ArrowUp')}${action('down', 'Move step later', 'ArrowDown')}${action('drop', 'Remove step', 'Trash2')}</div>
    <div class="pe-tools">${control('cue', 'Capture from', cue, { now: 'Current cue + live looks', ...names(s.cues) })}${action('add', 'Add cue to stack', 'Plus', 'Add')}${action('replace', 'Replace step with this cue', 'Repeat2')}</div>
    <div class="pe-fields">${control('c.name', 'Step name', c.name)}${control('c.fade', 'Step fade (s)', c.fade, undefined, 0, 120, 0.001)}</div>
    ${x.trackingPriority !== undefined ? '<p>Only tracked moves play. Open the priority badge on the playback to program attributes. A captured step starts with no moves.</p>' : `
    <h3>Step ${step + 1} · Layers ${check('l.enabled', 'Enabled', l.enabled)}</h3>
    <div class="pe-tools">${control('layer', 'Edit layer', layer, names(c.layers))}${action('new', 'New layer', 'Plus')}${action('duplicate', 'Duplicate layer', 'Copy')}${action('remove', 'Remove layer', 'Trash2')}</div>
    <div class="pe-fields">
     ${control('l.target', 'Fixture group', l.target, { all: 'All fixtures', ...groups })}${control('l.effect', 'Effect', l.effect, effects)}
     ${control('l.level', 'Level (%)', Math.round(l.level * 100))}${control('l.speed', 'Speed (×)', l.speed, undefined, 0, 4, 0.001)}
     ${control('l.signal', 'Music input', l.signal, signals)}${control('l.amount', 'Response (%)', Math.round(l.amount * 100))}
     ${control('l.blend', 'Layer blend', l.blend, blends)}${control('l.spread', 'Spread (%)', Math.round(l.spread * 100))}
     <div id="pe-color"><span></span><button type="button" class="box" data-do="keepColor"></button></div>
     ${control('palette', 'Layer colors', palette < 0 ? '' : palette, { ...Object.fromEntries(palettes.map((p, i) => [i, p.name])), '': 'Custom' })}
     <div class="pe-swatches">${l.colors.map((v, i) => `<input data-p="ink.${i}" aria-label="Color ${i + 1}" type="color" value="${v}">`).join('')}</div>
     ${x.motion ? control('l.movement', 'Movement', l.movement ?? 'auto', moves) + control('l.travel', 'Travel (%)', Math.round((l.travel ?? 0.6) * 100)) + control('l.zoom', 'Beam angle (°)', l.zoom ?? 12, undefined, 2, 60) + control('l.gobo', 'Gobo', l.gobo ?? 'open', patterns) + control('l.iris', 'Iris diameter (%)', (l.iris ?? 1) * 100) + control('l.frost', 'Frost (%)', (l.frost ?? 0) * 100) + control('l.framing', 'Framing', frameSettings(l.framing).key, frameSettings(l.framing).options) : ''}
    </div>
    <details><summary>Fixture selection · ${l.mask ? l.mask.length + ' selected' : 'Whole group'}</summary>
       <p>Choose any subset of the target group. Group changes clear this selection.</p>
       ${action('unmask', 'Clear the selection filter', 'RotateCcw', 'Use whole group')}
       <div class="pe-mask">${s.fixtures.map((f, i) => (l.target === 'all' || f.group === l.target || l.mask?.includes(f.id) ? check('mask.' + i, esc(f.name), !!l.mask?.includes(f.id)) : '')).join('')}</div></details>
    `}
    `}
    <div class="pe-fields">${control('copy', source ? 'Also store a linked playback' : 'Also store a copy', copy, { 0: 'No copy', ...free })}</div>
    <p>GO advances manual stacks. Launching a playback in an exclusive group fades out the others in that group. Step fades apply within the stack. Saving stops all running playbacks.</p>`;
    if (!source && x.trackingPriority === undefined) refreshColor();
  };
  const validate = () => box.reportValidity();
  box.oninput = (e) => {
    const input = e.target as HTMLInputElement;
    const key = input.dataset.p;
    if (!key || !input.validity.valid) return;
    const [owner, k] = key.split('.');
    if (owner === 'press' || owner === 'release') {
      x.controls ??= {};
      x.controls[k as Pad] = { ...assignment(x, k as Pad), [owner]: input.value };
      return;
    }
    if (owner === 'bind') {
      x.controls ??= {};
      if (k === 'master') x.controls.master = Number(input.value);
      if (k === 'encoder') x.controls.encoder = input.value as keyof typeof encoderModes;
      if (k === 'protect') x.controls.protect = input.checked;
      return;
    }
    if (key === 'sequence') {
      const slot = Number(input.value);
      if (slot && !x.sequenceSource && stored &&
          !confirm('Replace the local steps of ' + x.name + ' with a link? Recorded actions will play the new sequence. Saving can be undone.'))
        return draw();
      try {
        const next = bindSequence(x, draft.executors, slot);
        delete x.sequenceSource;
        Object.assign(x, next);
        step = layer = 0;
        animate = false;
        draw();
      } catch (err) {
        draw();
        showError(err);
      }
      return;
    }
    if (x.sequenceSource && owner !== 'x' && !['step', 'animate', 'copy'].includes(key)) return;
    const c = resolveSequence(x, draft.executors).steps[step],
      l = c.layers[layer];
    if (key === 'step') {
      layer = 0;
      step = Number(input.value);
      animate = false;
      return draw();
    }
    if (key === 'layer') {
      layer = Number(input.value);
      return draw();
    }
    if (key === 'cue') {
      cue = input.value;
      return;
    }
    if (key === 'animate') {
      animate = input.checked;
      return;
    }
    if (key === 'copy') {
      copy = Number(input.value);
      return;
    }
    if (key === 'palette') {
      if (input.value) {
        l.colors = [...palettes[Number(input.value)].colors];
        editedColor(c, l);
        draw();
      }
      return;
    }
    if (owner === 'mask') {
      const id = s.fixtures[Number(k)].id;
      l.mask = input.checked ? [...(l.mask ?? []), id] : l.mask?.filter((item) => item !== id);
      box.querySelector('details:not(.pe-bindings) summary')!.textContent =
        'Fixture selection · ' + (l.mask?.length ?? 0) + ' selected';
      return;
    }
    if (owner === 'ink') {
      l.colors[Number(k)] = input.value;
      editedColor(c, l);
      refreshColor();
      box.querySelector<HTMLSelectElement>('[data-p=palette]')!.value = '';
      return;
    }
    if (key === 'l.framing') {
      chooseFraming(l, input.value);
      draw();
      return;
    }
    const obj = owner === 'x' ? x : owner === 'c' ? c : l;
    const v =
      input.type === 'checkbox'
        ? input.checked
        : input.type === 'number' || k === 'exclusive'
          ? Number(input.value) /
            (['level', 'amount', 'travel', 'spread', 'iris', 'frost'].includes(k) ? 100 : 1)
          : input.value;
    Object.assign(obj, { [k]: v });
    if (k === 'effect' && v === 'rainbow') editedColor(c, l);
    if (key === 'l.effect' || key === 'l.blend') refreshColor();
    if (k === 'target') delete l.mask;
    if (k === 'mode') animate = false;
    if (['mode', 'motion', 'target'].includes(k)) draw();
  };
  box.onclick = (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-do]')?.dataset.do;
    if (!a) return;
    try {
      if (a === 'defaults') {
        delete x.controls;
        return draw();
      }
      if (a === 'delete') {
        if (followers.length) throw Error('Detach the following playbacks first: ' + followers.map(describe).join(', '));
        const count = s.take?.filter((e) => e.executor === x.id).length ?? 0;
        if (!confirm('Remove ' + x.name + (count ? ' and ' + count + ' recorded actions' : '') + '?')) return;
        save({
          ...s,
          executors: s.executors!.filter((v) => v.slot !== n),
          take: s.take?.filter((e) => e.executor !== x.id),
        });
        dialog.close();
        return;
      }
      if (x.sequenceSource) throw Error('Edit the source playback or detach a copy first.');
      const c = x.steps[step],
        l = c.layers[layer];
      if (a === 'keepColor') {
        keepLayerColor(c, l, !l.keepColor);
        return refreshColor();
      }
      if (a === 'unmask') delete l.mask;
      if (a === 'new' || a === 'duplicate') {
        if (c.layers.length >= 24) throw Error('This step has 24 layers already.');
        c.layers.push(a === 'new' ? makeLayer() : { ...structuredClone(l), id: uid() });
        layer = c.layers.length - 1;
      }
      if (a === 'remove') {
        if (c.layers.length <= 1) throw Error('Keep at least one layer.');
        c.layers.splice(layer, 1);
        layer = Math.max(0, layer - 1);
      }
      if (a === 'up' || a === 'down') {
        const dest = step + (a === 'up' ? -1 : 1);
        if (!x.steps[dest]) return;
        x.steps.splice(dest, 0, ...x.steps.splice(step, 1));
        step = dest;
      }
      if (a === 'drop') {
        if (x.steps.length <= 1) throw Error('Keep at least one step.');
        x.steps.splice(step, 1);
        step = Math.max(0, step - 1);
        layer = 0;
      }
      if (a === 'add' || a === 'replace') {
        if (a === 'add' && x.steps.length >= 32) throw Error('Each playback holds up to 32 steps.');
        if (a === 'add') step = x.steps.length;
        x.steps[step] = snapshot(cue === 'now' ? current : s.cues[Number(cue)], step);
        layer = 0;
      }
      x.steps.forEach((v, i) => (v.time = i));
      animate = false;
      draw();
    } catch (e) {
      showError(e);
    }
  };
  box.onsubmit = (e) => {
    e.preventDefault();
    if (!validate()) return;
    try {
      const items = [x];
      if (copy) items.push({ ...x, id: uid(), slot: copy, steps: x.steps.map((cue, i) => ({
        ...snapshot(cue, i), ...(cue.tracking ? { tracking: structuredClone(cue.tracking) } : {}),
      })) });
      save(replacePage(s, items));
      dialog.close();
    } catch (e) {
      showError(e);
    }
  };
  draw();
  audition(draft, x, () => (animate ? undefined : step + 1));
}
