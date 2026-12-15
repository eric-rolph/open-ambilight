import { dialog, download, esc, icon, open } from './ui';
import { cadFields, defaultCad, type CadField, type CadChange } from './mvrCad';
import { openMvrCompare } from './mvrComparePanel';
import { inspectBodies } from './bodyInspector';
import { readyBody, bindBodies, rematchBodies } from './bodyLibrary';
import { drawMvr } from './mvrDrawing';
import { mvrDraft, sceneGroups, type MvrMode } from './mvrDraft';
import type { MvrStudy } from './mvrScene';
import { readMvrFile } from './mvrReader';
import type { Show } from './model';
import './mvrImport.css';

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unable to prepare this selection.');
const number = (n: number) => n.toLocaleString('en-US');
const modes = {
  cad: 'CAD revision',
  both: 'Rig + scenery',
  rig: 'Fixtures only',
  set: 'Scenery only',
  xyz: 'Update XYZ',
};
const el = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#mi-' + id)!;
const button = (id: string) => el<HTMLButtonElement>(id);

function positionRows(before: Show, next: Show) {
  const { width, depth, height } = before.venue;
  return next.fixtures
    .flatMap((f, i) => {
      const old = before.fixtures[i];
      if (old === f) return [];
      // Present MVR axes (Z up) rather than the normalized Studio fields.
      const delta = [(f.x - old.x) * width, (f.depth - old.depth) * depth, (old.y - f.y) * height];
      const shifts = delta.flatMap((m, j) => {
        if (!m) return [];
        const mm = +(m * 1000).toFixed(3);
        return ['XYZ'[j] + ' ' + (mm > 0 ? '+' : '') + (mm === 0 ? '≈0' : mm) + ' mm'];
      });
      return [`<p class="mi-move">${esc(f.name)}<small>${shifts.join(' · ')}</small></p>`];
    })
    .join('');
}

export function openMvrImport(
  file: File,
  show: Show,
  apply: (next: Show, mode: MvrMode, bind?: () => void) => void,
  linkOnly: (bind: () => void, count: number) => void,
) {
  open(
    'Review MVR',
    `<div id="mi-body"><p role="status">Reading ${esc(file.name)} and checking its fixture modes and 3D models…</p></div>`,
  );
  dialog.classList.add('mi-panel');
  const host = el('body');
  const controller = new AbortController();
  let observer: ResizeObserver | undefined;
  dialog.addEventListener(
    'close',
    () => {
      controller.abort();
      observer?.disconnect();
      host.replaceChildren();
    },
    { once: true },
  );
  readMvrFile(file, show.venue, controller.signal, show.fixtures)
    .then((study) => {
      if (dialog.open && host.isConnected) review(study);
    })
    .catch((error) => {
      if (!controller.signal.aborted)
        host.innerHTML = `<p role="alert">${esc(errorText(error))} The current show is unchanged.</p>`;
    });

  function review(study: MvrStudy) {
    const rig = study.rig,
      groups = Array.from(sceneGroups(study)),
      hasSet = groups.length > 0;
    const selected = new Set(groups.map(([key]) => key));
    const cad = { ...defaultCad, excluded: new Set<number>() };
    let cadPage = 0;
    let mode: MvrMode = rig?.cadMatch ? 'cad' : rig ? (hasSet ? 'both' : 'rig') : 'set';
    let camera: 'iso' | 'plan' | 'front' = 'iso';
    const geometryFile = hasSet && study.geometryOnly;
    const models = study.equipment?.profiles ?? [];
    const matched = rig ? rematchBodies(show.fixtures, rig, models) : [];
    const matchedCount = matched.reduce((n, l) => n + l.rows.length, 0);
    const ready = rig
      ? models.reduce((n, l) => n + l.rows.filter((i) => readyBody(rig.fixtures[i], l.body)).length, 0)
      : 0;
    const notes = [
      ...(study.equipment?.warnings ?? []),
      ...(geometryFile ? [] : study.fixtureErrors.map((n) => 'Fixture import unavailable · ' + n)),
      ...study.sceneryErrors.map((n) => 'Scenery · ' + n),
      ...(rig?.warnings ?? []),
    ];
    const blocked = !rig && !hasSet;
    const muted = rig?.fixtures.filter((f) => !f.enabled).length ?? 0;
    const unavailable = { cad: !rig?.cadMatch, both: !rig || !hasSet, rig: !rig, set: !hasSet, xyz: !rig };
    const countSet = show.set?.length ?? 0;
    const layerCount = new Set(groups.map(([, g]) => g.layer)).size;
    const classLabel = (layer: string, category: string) => {
      if (category === 'None') return esc(layer);
      return (
        esc(category) + (layerCount > 1 && category !== layer ? '<small>' + esc(layer) + '</small>' : '')
      );
    };
    const units = rig?.fixtureCount ?? rig?.fixtures.length;
    const split = rig && units !== rig.fixtures.length;
    const rigLabel = rig
      ? units +
        (units === 1 ? ' fixture' : ' fixtures') +
        (split ? ' · ' + rig.fixtures.length + ' patch rows' : '')
      : geometryFile
        ? 'Scenery file'
        : 'Patch needs review';
    host.innerHTML = `<div class="mi-title"><strong>${esc(file.name)}</strong><span>${rigLabel} · ${study.items.length} objects · ${study.files} models</span></div>
    <div id="mi-modes" class="${rig?.cadMatch ? 'mi-with-cad' : ''}" role="group" aria-label="Import options">${(
      Object.keys(modes) as MvrMode[]
    )
      .filter((k) => k !== 'cad' || rig?.cadMatch)
      .map(
        (key) =>
          `<button type="button" data-mi="${key}" ${unavailable[key] ? 'disabled' : ''}>${modes[key]}</button>`,
      )
      .join('')}</div>
    <div id="mi-cad" hidden>
       <strong>Keep Studio programming</strong>
       <p>Every fixture UUID, mode and embedded profile matches this show. Choose which changes to bring back. Studio keeps groups, cues, optics and scenery.</p>
       <div>${(Object.keys(cadFields) as CadField[]).map((k) => `<label><input type="checkbox" data-cad="${k}" ${cad[k] ? 'checked' : ''}>${cadFields[k]} <b id="mi-count-${k}"></b></label>`).join('')}</div>
    </div>
    <div id="mi-layout" ${blocked ? 'hidden' : ''}>
      <div id="mi-drawing">
        <canvas id="mi-plot" aria-label="Preview of resulting plot"></canvas>
        <div class="mi-angles"><span>${icon('CircleDot', 13)} Fixture centers</span>${(
          ['iso', 'plan', 'front'] as const
        )
          .map(
            (k, i) =>
              `<button type="button" data-angle="${k}" aria-pressed="${i === 0}">${['3D', 'Plan', 'Front'][i]}</button>`,
          )
          .join('')}</div>
      </div>
      <div id="mi-list">
        <div id="mi-select"><div class="mi-title"><b>${layerCount === 1 && groups[0][1].layer ? esc(groups[0][1].layer) : 'Scenery'}</b><button type="button" id="mi-all">Clear all</button></div>
          <div class="mi-scroll">${groups.map(([, g], i) => `<label><input type="checkbox" data-group="${i}" checked><span>${classLabel(g.layer, g.category)}</span><b>${g.count}</b></label>`).join('')}</div>
          <label ${countSet ? '' : 'hidden'}><input type="checkbox" id="mi-append"><span>Keep ${countSet} current set pieces</span></label>
        </div>
        <div id="mi-fixtures" hidden></div>
      </div>
    </div>
    ${
      models.length
        ? `<div id="mi-gear"><button id="mi-inspect" class="box">${icon('Box', 14)} Inspect ${models.length} fixture models</button>
    <label id="mi-detail" ${!ready ? 'hidden' : ''}><input id="mi-use" type="checkbox" checked> Use source models on stage · ${ready} eligible <small>This session</small></label></div>
    ${matchedCount ? `<div id="mi-connect"><div><b>Keep current show</b><p>Replace session models only. Patch, positions, cues and scenery stay unchanged.</p></div><button type="button" id="mi-link" class="box">Link ${matchedCount} models only</button></div>` : ''}`
        : ''
    }
    <div id="mi-summary" role="status"></div>
    <p class="mi-alert" id="mi-targets" hidden></p>
    <p class="mi-alert" ${study.sceneryErrors.length ? '' : 'hidden'}>Some scenery could not be read. Check the report for omissions.</p>
    <p id="mi-limit"></p>
    ${
      notes.length
        ? `<details ${blocked ? 'open' : ''}><summary>Import notes (${notes.length})</summary>
      <button type="button" id="mi-notes">${icon('Download', 14)}Save full report</button>
      <ul>${notes
        .slice(0, 50)
        .map((n) => `<li>${esc(n)}</li>`)
        .join('')}</ul></details>`
        : ''
    }
    <footer><span>${blocked ? 'Show unchanged' : 'One undo step · Original file unchanged'}</span>
      <button type="button" id="mi-compare">Compare MVR</button>
      <button type="button" data-act="close">Cancel</button>
      <button type="button" id="mi-apply" class="primary" disabled>Import selection</button></footer>`;
    if (models.length)
      button('inspect').onclick = () =>
        inspectBodies(
          models,
          Math.max(
            0,
            models.findIndex((l) => !!l.body.tilt),
          ),
        );
    if (matchedCount)
      button('link').onclick = () => {
        try {
          linkOnly(() => bindBodies(show.fixtures, matched), matchedCount);
          dialog.close();
        } catch (e) {
          el('summary').className = 'mi-alert';
          el('summary').textContent = errorText(e);
          button('link').disabled = true;
        }
      };
    if (notes.length)
      button('notes').onclick = () => download('MVR import notes.txt', notes.join('\r\n'), 'text/plain');
    button('compare').onclick = () => {
      dialog.addEventListener(
        'close',
        () => {
          if (!dialog.open) openMvrCompare(show, file);
        },
        { once: true },
      );
      dialog.close();
    };
    if (blocked) return;
    const target = button('apply');
    const append = el<HTMLInputElement>('append');
    let draft: ReturnType<typeof mvrDraft> | undefined;
    const canvas = el<HTMLCanvasElement>('plot');
    const draw = () => {
      if (draft)
        drawMvr(
          canvas,
          draft.next.venue,
          draft.next.set ?? [],
          draft.next.fixtures,
          camera,
          draft.update ? show.fixtures : undefined,
        );
      else canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    };
    function listEdits(all: CadChange[]) {
      const groups = new Map<number, CadChange[]>();
      for (const d of all) {
        if (!groups.has(d.row)) groups.set(d.row, []);
        groups.get(d.row)!.push(d);
      }
      const entries = [...groups];
      const size = 50;
      const start = cadPage * size;
      const list = el('fixtures');
      const one = ([row, edits]: [number, CadChange[]]) => {
        const selected = !cad.excluded.has(row);
        const changes = edits
          .map((d) => {
            const included = selected && cad[d.field];
            const detail = esc(d.before) + ' → ' + esc(d.after);
            const text = d.summary ? esc(d.summary) : cadFields[d.field] + ' · ' + detail;
            return `<div class="mi-delta ${included ? '' : 'mi-skip'}">${
              d.summary
                ? `<details><summary>${text}${included ? '' : ' · excluded'}</summary>${detail}</details>`
                : text + (included ? '' : ' · excluded')
            }</div>`;
          })
          .join('');
        return `<div class="mi-unit"><label><input type="checkbox" data-row="${row}" ${selected ? 'checked' : ''}><span>#${row + 1} · ${esc(edits[0].fixture)}</span></label>${changes}</div>`;
      };
      list.innerHTML = entries.length
        ? `<div class="mi-title"><b>${entries.length - cad.excluded.size} of ${entries.length} selected</b><button type="button" id="mi-toggle">${cad.excluded.size ? 'Select all' : 'Clear all'}</button></div>
         <div class="mi-scroll">${entries
           .slice(start, start + size)
           .map(one)
           .join('')}</div>
         ${entries.length > size ? `<div class="mi-title"><button type="button" id="mi-prev" ${start ? '' : 'disabled'}>Previous</button>${start + 1}–${Math.min(entries.length, start + size)}<button type="button" id="mi-next" ${start + size >= entries.length ? 'disabled' : ''}>Next</button></div>` : ''}`
        : '<strong>Matches this show</strong><div class="mi-scroll"><p>No position, orientation, name or patch changes. Use Compare MVR to review labels and profile filenames.</p></div>';
      if (!entries.length) return;
      const redraw = (selector: string) => {
        const top = list.querySelector('.mi-scroll')!.scrollTop;
        refresh();
        list.querySelector('.mi-scroll')!.scrollTop = top;
        list.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
      };
      button('toggle').onclick = () => {
        if (cad.excluded.size) cad.excluded.clear();
        else for (const [row] of entries) cad.excluded.add(row);
        redraw('#mi-toggle');
      };
      if (entries.length > size) {
        button('prev').onclick = () => {
          cadPage--;
          refresh();
        };
        button('next').onclick = () => {
          cadPage++;
          refresh();
        };
      }
      for (const box of list.querySelectorAll<HTMLInputElement>('input[data-row]')) {
        box.onchange = () => {
          const row = Number(box.dataset.row);
          if (box.checked) cad.excluded.delete(row);
          else cad.excluded.add(row);
          redraw(`input[data-row="${row}"]`);
        };
      }
    }
    function refresh() {
      const geometry = mode === 'both' || mode === 'set';
      el('cad').hidden = mode !== 'cad';
      if (models.length) el('detail').hidden = !ready || (mode !== 'both' && mode !== 'rig');
      target.textContent = mode === 'cad' ? 'Apply revision' : 'Import selection';
      el('select').hidden = !geometry;
      el('fixtures').hidden = geometry;
      el('summary').className = '';
      el('limit').textContent = '';
      el('targets').hidden = true;
      if (mode !== 'cad') el('fixtures').replaceChildren();
      target.disabled = true;
      draft = undefined;
      for (const b of host.querySelectorAll<HTMLButtonElement>('button[data-mi]'))
        b.setAttribute('aria-pressed', String(b.dataset.mi === mode));
      button('all').textContent = selected.size === groups.length ? 'Clear all' : 'Select all';
      try {
        draft = mvrDraft(show, study, mode, selected, append.checked, cad);
        const { update, added, original, drawn, next } = draft;
        const summary: string[] = [];
        if (update?.differences) {
          const all = update.differences;
          for (const field of Object.keys(cadFields) as CadField[]) {
            const n = all.filter((d) => d.field === field).length;
            el('count-' + field).textContent = String(n);
            host.querySelector<HTMLInputElement>('[data-cad="' + field + '"]')!.disabled = !n;
          }
          const included = (d: CadChange) => cad[d.field] && !cad.excluded.has(d.row);
          const excluded = all.filter((d) => !included(d)).length;
          summary.push(
            `${update.matched} verified fixtures · ${update.changed} to update · ${excluded} edits excluded`,
          );
          listEdits(all);
          el('limit').textContent = all.some((d) => d.field === 'patch' && included(d))
            ? 'Repatched fixtures will be disabled. Verify the revised patch before enabling them.'
            : 'Recheck attachment points and focus after changing placement. Mount axes are preserved in MVR. Detailed fixture models follow the mount axes.';
        } else if (update) {
          summary.push(
            `${update.matched} UUIDs matched · ${update.changed} position${update.changed === 1 ? '' : 's'} changed · ${update.unmatched} local only · ${update.ignored} source only`,
          );
          el('fixtures').innerHTML =
            `<strong>Position revision</strong><p>Only XYZ coordinates change. Keep addresses, orientations, modes, cues, scenery and enabled states.</p>
            <div class="mi-scroll">${positionRows(show, next)}</div>`;
          el('limit').textContent = update.changed
            ? 'Verify the source and current deck origins agree.'
            : 'No matching position changes to apply.';
        } else {
          if (mode !== 'set') {
            summary.push(
              `Replaces ${show.fixtures.length} ${split ? 'patch rows' : 'fixtures'} with ${next.fixtures.length} · ${muted} disabled`,
            );
            const counts = new Map<string, number>();
            for (const f of next.fixtures) {
              const key = f.personality ? f.personality.name + ' · ' + f.personality.mode : f.profile;
              counts.set(key, (counts.get(key) ?? 0) + 1);
            }
            el('fixtures').innerHTML =
              `<strong>Source modes</strong><div class="mi-scroll">${Array.from(counts, ([name, count]) => `<p>${count} × ${esc(name)}</p>`).join('')}</div>`;
          } else summary.push('Keeps the current patch and cues');
          if (geometry) {
            summary.push(
              `${append.checked ? 'Adds' : 'Loads'} ${added} objects${countSet && !append.checked ? ' replacing ' + countSet : ''} · ${number(drawn)}${drawn !== original ? ' of ' + number(original) + ' triangles after preview reduction' : ' triangles'}`,
            );
          }
          const emptyMasks =
            mode === 'set'
              ? 0
              : next.cues.reduce(
                  (n, c, i) =>
                    n +
                    c.layers.filter((l, j) => l.mask?.length === 0 && show.cues[i].layers[j].mask?.length)
                      .length,
                  0,
                );
          if (rig?.cadMatch && mode !== 'set') {
            el('targets').textContent =
              'Replacing the patch removes Studio groups and can break cue targets. Use CAD revision to keep programming.';
            el('targets').hidden = false;
          } else if (emptyMasks) {
            el('targets').textContent =
              `${emptyMasks} cue ${emptyMasks === 1 ? 'layer loses' : 'layers lose'} all fixture targets. ` +
              'To adapt these cues to a different rig, cancel and use Patch → Transfer rig.';
            el('targets').hidden = false;
          }
          el('limit').textContent =
            (mode !== 'set' ? 'Unmatched links are removed. Verify modes before enabling. ' : '') +
            (geometry
              ? 'Set colors are estimates. Use Update original to return linked scenery transforms.'
              : 'Current scenery is retained.');
        }
        if (study.floor < 0) summary.push('Source deck offset ' + -study.floor + ' mm');
        el('summary').textContent = summary.join('  /  ');
        target.disabled = !!update && !update.changed;
      } catch (error) {
        if (mode === 'cad' && rig?.cadMatch) {
          // A partial address swap can overlap another fixture. Keep the full
          // selector available to finish the swap or deselect the patch.
          try {
            const plan = mvrDraft(show, study, mode, selected, false, { ...cad, patch: false });
            if (plan.update?.differences) listEdits(plan.update.differences);
          } catch {
            el('fixtures').replaceChildren();
          }
        }
        el('summary').textContent = errorText(error);
        el('summary').className = 'mi-alert';
      }
      draw();
    }
    for (const b of host.querySelectorAll<HTMLButtonElement>('button[data-mi]'))
      b.onclick = () => {
        mode = b.dataset.mi as MvrMode;
        refresh();
      };
    for (const box of host.querySelectorAll<HTMLInputElement>('[data-cad]')) {
      box.onchange = () => {
        cad[box.dataset.cad as CadField] = box.checked;
        refresh();
      };
    }
    const angles = host.querySelectorAll<HTMLButtonElement>('button[data-angle]');
    for (const b of angles)
      b.onclick = () => {
        camera = b.dataset.angle as typeof camera;
        for (const item of angles) item.setAttribute('aria-pressed', String(b === item));
        draw();
      };
    const checks = host.querySelectorAll<HTMLInputElement>('[data-group]');
    for (const box of checks)
      box.onchange = () => {
        const key = groups[Number(box.dataset.group)][0];
        if (box.checked) selected.add(key);
        else selected.delete(key);
        refresh();
      };
    button('all').onclick = () => {
      const all = selected.size !== groups.length;
      selected.clear();
      if (all) for (const [key] of groups) selected.add(key);
      for (const box of checks) box.checked = all;
      refresh();
    };
    append.onchange = refresh;
    target.onclick = () => {
      if (!draft || target.disabled) return;
      try {
        apply(
          draft.next,
          mode,
          mode === 'rig' || mode === 'both'
            ? () => {
                bindBodies(
                  draft!.next.fixtures,
                  models.length && el<HTMLInputElement>('use').checked ? models : [],
                );
              }
            : undefined,
        );
        dialog.close();
      } catch (error) {
        el('summary').className = 'mi-alert';
        el('summary').textContent = errorText(error);
        target.disabled = true;
      }
    };
    refresh();
    observer = new ResizeObserver(draw);
    observer.observe(canvas);
  }
}
