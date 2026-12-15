import type { Executor } from './executors';
import type { Show } from './model';
import { asserted, priorityNames, type PriorityClass } from './playbackRules';
import { attributeLabel, rowAttributes, trackedSources, type Attribute } from './tracking';
import { byId, esc, opts, pad } from './ui';

/** Edit a detached draft. No ownership changes until the operator saves and recalls the list. */
export function editPlaybackRules(show: Show, source: Executor, index: number, readOnly: boolean) {
  const draft = structuredClone(source);
  const root = byId('pt-rules');
  const input = (key: string) => byId<HTMLInputElement>('pt-' + key);
  const select = (key: string) => byId<HTMLSelectElement>('pt-' + key);
  root.innerHTML = `<fieldset ${readOnly ? 'disabled' : ''}>
    <div class="pt-grid">
      <label>Priority class<select id="pt-class">${opts({ legacy: 'Numeric · existing mix', ...priorityNames }, draft.priorityClass ?? 'legacy')}</select></label>
      <label>Intensity master<select id="pt-fader"><option value="soft">Crossfade · soft LTP</option>
        <option value="hard">Absolute · hard LTP</option><option value="max" disabled>Highest level per cell</option>
        <option value="legacy" disabled>Crossfade all parameters</option></select></label>
    </div><p id="pt-explain"></p>
    <div class="pt-tools"><h3>Stored Assert</h3><label class="pt-inline"><input type="checkbox" id="pt-all"> Every step</label></div>
    <div class="pt-grid">
      <label>Step<select id="pt-step"></select></label>
      <label>Reclaim<select id="pt-scope">${opts({ none: 'New moves only', partial: 'Selected values', all: 'Whole step' }, 'none')}</select></label>
    </div>
    <div id="pt-choice" hidden>
      <div class="pt-grid">
        <label>Fixture<select id="pt-unit"></select></label>
        <label>Parameter<select id="pt-parameter"></select></label>
      </div>
      <div class="pt-tools"><label id="pt-part-label">Cue part<select id="pt-part"></select></label>
      <button type="button" id="pt-add">Add selection</button></div>
      <div id="pt-chosen"></div>
    </div>
    <p id="pt-count" role="status"></p>
  </fieldset>`;
  const list = select('step'),
    mode = select('class'),
    fader = select('fader'),
    scope = select('scope'),
    unit = select('unit'),
    parameter = select('parameter'),
    part = select('part'),
    all = input('all');
  const p = byId<HTMLInputElement>('pt-priority');
  all.checked = !!draft.assertAll;
  function policy() {
    const kind = draft.priorityClass;
    const numeric = !kind || !['htp', 'swap', 'super'].includes(kind);
    p.disabled = readOnly || !numeric;
    p.closest('label')!.hidden = !numeric;
    fader.disabled = !kind || kind === 'htp';
    fader.value = !kind ? 'legacy' : kind === 'htp' ? 'max' : draft.hardLtp ? 'hard' : 'soft';
    const detail =
      kind === 'htp'
        ? 'The brightest HTP intensity wins on each emitter. The latest color and motion win.'
        : kind === 'swap'
          ? 'Swap takes intensity above HTP, even for a dimmer look. Super stays above Swap.'
          : kind === 'super'
            ? 'Highest tracked class. Blackout, output limits and followspot assignment stay in force.'
            : 'Higher classes win first. Within each LTP class a higher numeric priority wins, then the latest move.';
    byId('pt-explain').textContent = detail;
  }
  mode.onchange = () => {
    if (mode.value === 'legacy') delete draft.priorityClass;
    else draft.priorityClass = mode.value as PriorityClass;
    if (!draft.priorityClass || draft.priorityClass === 'htp') delete draft.hardLtp;
    policy();
  };
  fader.onchange = () => {
    if (fader.value === 'hard') draft.hardLtp = true;
    else delete draft.hardLtp;
  };
  const fixtures = new Map(show.fixtures.map((f, i) => [f.id, i + 1 + ' · ' + f.name]));
  let rows = trackedSources(draft.steps, index);
  let picking = false;
  function parameters() {
    const attrs = rowAttributes(rows.get(unit.value)).filter((k) => rows.get(unit.value)![k]!.value !== null);
    parameter.replaceChildren(
      new Option('Whole fixture', 'all'),
      ...attrs.map((k) => new Option(attributeLabel(k), k)),
    );
    parameter.disabled = !unit.value;
    byId<HTMLButtonElement>('pt-add').disabled = !unit.value && !part.value;
  }
  function draw() {
    const q = draft.steps[index],
      a = q.assert;
    list.replaceChildren(
      ...draft.steps.map(
        (v, i) =>
          new Option(
            'S' +
              pad(i + 1) +
              '  ' +
              (all.checked || v.assert === 'all' ? '◆ ' : v.assert ? '◇ ' : '') +
              v.name,
            String(i),
          ),
      ),
    );
    list.value = String(index);
    scope.disabled = all.checked;
    scope.value = all.checked ? 'all' : picking ? 'partial' : a === 'all' ? 'all' : a ? 'partial' : 'none';
    byId('pt-choice').hidden = scope.value !== 'partial';
    const active = a && a !== 'all' ? a : undefined;
    const chosen = byId('pt-chosen');
    chosen.replaceChildren();
    function remove(title: string, clear: () => void) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = title + '  ×';
      b.setAttribute('aria-label', 'Remove ' + title);
      b.onclick = () => {
        clear();
        if (active?.fixtures && !Object.keys(active.fixtures).length) delete active.fixtures;
        if (!active?.parts?.length && active) delete active.parts;
        if (active && !Object.keys(active).length) delete q.assert;
        picking = true;
        draw();
      };
      chosen.append(b);
    }
    for (const n of active?.parts ?? [])
      remove('Part ' + n, () => {
        active!.parts = active!.parts!.filter((k) => k !== n);
      });
    for (const [id, attrs] of Object.entries(active?.fixtures ?? {})) {
      const name = fixtures.get(id) ?? id;
      if (attrs === 'all')
        remove(name, () => {
          delete active!.fixtures![id];
        });
      else
        for (const attr of attrs)
          remove(name + ' · ' + attributeLabel(attr), () => {
            const keep = attrs.filter((k) => k !== attr);
            if (keep.length) active!.fixtures![id] = keep;
            else delete active!.fixtures![id];
          });
    }
    let count = 0,
      total = 0;
    for (const [id, row] of rows)
      for (const k of rowAttributes(row))
        if (row[k]!.value !== null) {
          total++;
          if (all.checked || asserted(q, id, k)) count++;
        }
    byId('pt-count').textContent =
      (picking && !active && !all.checked
        ? 'Add a selection or choose New moves only. '
        : count + ' of ' + total + ' current values marked for Assert. ') +
      'GO reclaims carried values at this step’s timing. Released values stay released.';
  }
  function step() {
    picking = false;
    rows = trackedSources(draft.steps, index);
    const ids = [...rows].filter(([, row]) => rowAttributes(row).some((k) => row[k]!.value !== null));
    unit.replaceChildren(...ids.map(([id]) => new Option(fixtures.get(id) ?? id, id)));
    if (!ids.length) unit.add(new Option('No stored values', ''));
    const parts = draft.steps[index].transition?.parts ?? [];
    byId('pt-part-label').hidden = !parts.length;
    part.replaceChildren(
      new Option('Use fixture selection', ''),
      ...parts.map((p) => new Option(p.number + ' · ' + p.name, String(p.number))),
    );
    unit.disabled = false;
    parameters();
    draw();
  }
  all.onchange = () => {
    if (all.checked) draft.assertAll = true;
    else delete draft.assertAll;
    draw();
  };
  list.onchange = () => {
    index = Number(list.value);
    step();
  };
  scope.onchange = () => {
    const q = draft.steps[index];
    picking = scope.value === 'partial';
    if (scope.value === 'all') q.assert = 'all';
    else if (!picking) delete q.assert;
    draw();
  };
  unit.onchange = parameters;
  part.onchange = () => {
    unit.disabled = !!part.value;
    parameters();
    parameter.disabled = !!part.value || !unit.value;
  };
  byId('pt-add').onclick = () => {
    const q = draft.steps[index];
    if (!q.assert || q.assert === 'all') q.assert = {};
    if (part.value) q.assert.parts = [...new Set([...(q.assert.parts ?? []), Number(part.value)])];
    else {
      const id = unit.value,
        key = parameter.value;
      const row = q.assert.fixtures;
      const old = row && Object.hasOwn(row, id) ? row[id] : [];
      q.assert.fixtures = {
        ...row,
        [id]: key === 'all' || old === 'all' ? 'all' : [...new Set([...old, key as Attribute])],
      };
    }
    picking = false;
    draw();
  };
  policy();
  step();
  return () => {
    if (!p.reportValidity()) return;
    const current = draft.steps[index].assert;
    if (picking && (!current || current === 'all') && !all.checked) {
      scope.focus();
      return;
    }
    draft.trackingPriority = p.disabled ? (source.trackingPriority ?? 50) : p.valueAsNumber;
    return { draft, index };
  };
}
