import { dialog, download, esc, icon, open } from './ui';
import { ReviewStorageError } from './history';
import { CadPatchError, cadFields, defaultCad, deliveryEvidence, originalRows, type CadField, type CadChange, type CadChoice } from './mvrCad';
import { pairingAvailable, type PairingDecisions } from './cadPairing';
import { pairingPanel } from './cadPairingPanel';
import { maxCadReviewBytes, readCadReview, replacesDrawing, saveCadReview } from './cadReviewFile';
import { productionControls, productionPanel, scoreChoice, productionRows } from './cadProductionPanel';
import type { SongMap } from './songScan';
import type { CadCue } from './mvrCadChoreography';
import { mountCadWall, wallControls } from './cadWallPanel';
import { auditionControls } from './cadAuditionControls';
import { cadAudition } from './cadAudition';
import { cadImpactPanel } from './cadImpactPanel';
import { cadDynamicImpact } from './cadDynamicImpact';
import { callNumber } from './callNumbers';
import type { TraceMusic } from './outputPanel';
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
  apply: (next: Show, mode: MvrMode, bind?: () => void, replacement?: boolean, detach?: boolean, receivers?: number) => void,
  linkOnly: (bind: () => void, count: number) => void,
  music: TraceMusic,
  song: () => SongMap | undefined,
  revisionOnly = false,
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
    const partial = pairingAvailable(show, study);
    const pairing: PairingDecisions | undefined = partial ? {picks:new Map(), retain:false} : undefined;
    const cad = { ...defaultCad, pairing, excluded: new Set<number>(), decisions: new Map<string, CadChoice>() };
    let baseReading = false,
      baseError = '';
    let cadPage = 0;
    let supportRow = -1;
    const canMerge = rig?.cadMatch || rig?.cadBase || !!partial;
    if (revisionOnly && !canMerge) {
      host.innerHTML = `<p role="alert">No compatible Studio profile or fixture match for ${esc(file.name)}.
        The current show is unchanged. Check the drawing and its embedded GDTF files, or use Open file to inspect a separate rig.</p>
        <button id="mi-compare" type="button" class="box">Compare MVR</button>`;
      button('compare').onclick = () => openMvrCompare(show, file);
      return;
    }
    let mode: MvrMode = canMerge && (revisionOnly || !partial || partial.related) ? 'cad' : rig ? (hasSet ? 'both' : 'rig') : 'set';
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
    const unavailable = { cad: !canMerge, both: !rig || !hasSet, rig: !rig, set: !hasSet, xyz: !rig };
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
    <div id="mi-modes" class="${canMerge ? 'mi-with-cad' : ''}" role="group" aria-label="Import options">${(
      Object.keys(modes) as MvrMode[]
    )
      .filter((k) => revisionOnly ? k === 'cad' : k !== 'cad' || canMerge)
      .map(
        (key) =>
          `<button type="button" data-mi="${key}" ${unavailable[key] ? 'disabled' : ''}>${modes[key]}</button>`,
      )
      .join('')}</div>
    <div id="mi-cad" hidden>
       <div class="mi-title"><strong>Keep Studio programming</strong><span>
         <input type="file" accept=".mvr" id="mi-base" hidden>
         <button type="button" id="mi-pick-base" class="box">Compare original MVR…</button>
         <button type="button" id="mi-clear-base" hidden>Remove original</button>
       </span></div>
       <p id="mi-ancestor" role="status">${partial ? 'The incoming rig differs. Choose the original exported MVR to verify the common patch before matching fixtures.' : 'Every fixture UUID, mode and embedded profile matches. Choose the original export to protect local changes made since delivery.'}</p>
       <div>${(Object.keys(cadFields) as CadField[]).map((k) => `<label><input type="checkbox" data-cad="${k}" ${cad[k] ? 'checked' : ''}>${cadFields[k]} <b id="mi-count-${k}"></b></label>`).join('')}</div>
       <div class="mi-title"><label id="mi-focus"><input id="mi-reaim" type="checkbox"> Preserve deck hits of unlocked cue focuses on moved heads</label><button type="button" id="mi-find" class="box" hidden>Find unresolved edit</button><button type="button" id="mi-jump-stage" class="box" hidden>Preview in 3D</button></div>
       <div class="mi-resume">
         <button type="button" id="mi-save-review" class="box">Save CAD review</button>
         <button type="button" id="mi-resume-review" class="box">Resume review…</button>
         <input type="file" id="mi-review-file" accept=".json" hidden>
         <label id="mi-scope" hidden><input type="checkbox" id="mi-include-production" checked> Include equipment and score (including wall framing)</label>
         <small id="mi-review-state" role="status"></small>
         <button type="button" id="mi-jump-review" class="box" hidden>Review production ↓</button>
         <div id="mi-replace" hidden role="group" aria-labelledby="mi-replace-summary">
           <span id="mi-replace-summary"></span>
           <button type="button" id="mi-keep-review" class="box">Keep current draft</button>
           <button type="button" id="mi-replace-review" class="box">Replace current draft</button>
         </div>
       </div>
    </div>
    <div id="mi-pairing" hidden></div>
    <div id="mi-supports" hidden></div>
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
          <label id="mi-inherit" hidden><input type="checkbox" id="mi-links"><span>Link fixtures to enclosing supports <b id="mi-available"></b></span></label>
          <label ${countSet ? '' : 'hidden'}><input type="checkbox" id="mi-append"><span>Keep ${countSet} current set pieces</span></label>
        </div>
        <div id="mi-fixtures" hidden></div>
      </div>
    </div>
    ${wallControls}
    ${productionControls}
    ${auditionControls(scoreChoice)}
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
      button('inspect').onclick = () => {
        audition.open = false;
        preview.close();
        inspectBodies(
          models,
          Math.max(
            0,
            models.findIndex((l) => !!l.body.tilt),
          ),
        );
      };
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
    if (revisionOnly) {
      dialog.querySelector('h2')!.textContent = 'CAD revision';
      dialog.setAttribute('aria-label', 'CAD revision');
      el('modes').hidden = true;
    }
    button('compare').onclick = () => {
      if (!blocked) preview.pause();
      openMvrCompare(show, file);
    };
    if (blocked) return;
    const target = button('apply');
    const append = el<HTMLInputElement>('append');
    const inherit = el<HTMLInputElement>('links');
    let draft: ReturnType<typeof mvrDraft> | undefined;
    const canvas = el<HTMLCanvasElement>('plot');
    const audition = el<HTMLDetailsElement>('audition');
    const cue = el<HTMLSelectElement>('cue');
    const preview = cadAudition(host, show, music, controller.signal);
    const auditionAdded = el<HTMLInputElement>('virtual-add');
    let simulation: { source: Show; show: Show } | undefined;
    let framed: { source: Show; show: Show } | undefined;
    auditionAdded.onchange = compareCue;
    const jumpStage = button('jump-stage');
    jumpStage.onclick = () => {
      if (audition.hidden) return;
      audition.open = true;
      button('view-stage').click();
      cue.focus({ preventScroll: true });
      cue.scrollIntoView({ block: 'center' });
    };
    let rows: CadCue[] = [];
    const dependencies = cadImpactPanel(el('dependencies'), show, cue, compareCue);
    const production = productionPanel(host, show, controller.signal, song, () => refresh(true), (index) => {
      cue.value = 'main/' + index;
      audition.open = true;
      compareCue();
      cue.focus({ preventScroll: true });
      audition.scrollIntoView({ block: 'nearest' });
    });
    function canLeaveLens() {
      const unheld = host.querySelector<HTMLDetailsElement>('#mi-beam[data-lens-draft]');
      if (mode !== 'cad' || !unheld || unheld.hidden) return true;
      unheld.open = true;
      el('beam-status').textContent = 'Hold your lens draft or choose Reset draft before changing this production.';
      el('beam-reset').scrollIntoView({ block: 'center' });
      return false;
    }
    const wall = mountCadWall(host, show, controller.signal, canLeaveLens, () => refresh(true), (index, at) => {
      if (audition.hidden) return;
      cue.value = 'main/' + index;
      audition.open = true;
      preview.wallShot(index, at);
      compareCue();
      cue.focus({ preventScroll: true });
      el('stage-pair').scrollIntoView({ block: 'center' });
    });
    const pairs = pairing && pairingPanel(el('pairing'), show, study, pairing, file.name, cad.excluded, (repaired, changedId) => {
      cadPage = 0;
      if (repaired) {
        for (const row of repaired) {
          for (const field of Object.keys(cadFields)) cad.decisions.delete(row + '/' + field);
          cad.excluded.delete(row);
        }
      } else {
        cad.decisions.clear();
        cad.excluded.clear();
      }
      production.resetPairs(repaired, changedId);
      refresh();
    }, () => refresh(), (id, key) => production.adapt(id, key));
    function compareCue() {
      if (audition.hidden || !audition.open || !draft?.update?.differences) return preview.close();
      const row = rows[cue.selectedIndex];
      production.selected(row?.slot === undefined ? row?.index : undefined);
      if (!row) return preview.close();
      // Keep identity stable when the same worker frame is repainted. A new
      // object would restart rehearsal and clear pending lens edits on resize.
      const rehearsal = production.rehearsal;
      const { wallScore } = draft.next;
      if (!rehearsal || rehearsal.wallScore === wallScore) framed = undefined;
      else if (framed?.source !== rehearsal || framed.show.wallScore !== wallScore)
        framed = { source: rehearsal, show: { ...rehearsal, wallScore } };
      const staged = framed?.show ?? rehearsal ?? draft.next;
      const additions = new Set(draft.update.added.map(f => f.id));
      const virtual = auditionAdded.checked && additions.size > 0;
      if (!virtual) simulation = undefined;
      else if (simulation?.source !== staged) {
        simulation = {
          source: staged,
          show: {
            ...staged,
            fixtures: staged.fixtures.map(f => additions.has(f.id) ? { ...f, enabled: true } : f),
          },
        };
      }
      const next = simulation?.show ?? staged;
      const label = el('proposed-label');
      label.textContent = label.textContent!.replace(/ · new units (simulated|muted)$/, '') +
        (additions.size ? ' · new units ' + (virtual ? 'simulated' : 'muted') : '');
      const changed = new Set(
        draft.update.differences
          .filter((d) => d.selected && d.field !== 'name' && d.field !== 'plotFocus' && d.field !== 'hang')
          .map((d) => show.fixtures[d.row].id),
      );
      for (const id of production.review?.modes ?? []) changed.add(id);
      for (const id of production.review?.receivers ?? []) changed.add(id);
      for (const id of draft.update.membership) changed.add(id);
      el('highlight').textContent = '';
      const highlight = dependencies.highlight() ??
        (draft.update.hangEdits.length && !draft.update.impact.rows.length && !production.review
          ? show.fixtures[supportRow]?.id : undefined);
      if (highlight) {
        changed.clear();
        changed.add(highlight);
        const fixture = next.fixtures.find(f => f.id === highlight);
        const old = show.fixtures.find(f => f.id === highlight);
        el('highlight').textContent = 'Highlight · ' + (fixture?.name ?? old?.name ?? 'Fixture') +
          (fixture ? old ? '' : ' (added)' : ' (removed)');
      }
      preview.show({
        after: next,
        transfer: production.review?.receivers.size ? {
          plans: production.transfers, routed: production.review.routed, edit: production.editAim,
        } : undefined,
        row,
        highlight,
        draw(before, after, owners) {
          const marks = (id?: string) => owners ? new Set(id ? [id] : []) : changed;
          el('highlight').hidden = !!owners;
          drawMvr(el<HTMLCanvasElement>('before'), show.venue, [], show.fixtures, camera, undefined, before, marks(owners?.before));
          drawMvr(el<HTMLCanvasElement>('after'), next.venue, [], next.fixtures, camera, undefined, after, marks(owners?.after));
        },
      });
      el('reference').textContent = [
        row.incomingFade ? 'Fade from previous cue' : '',
        row.effects.join(', '),
        row.paths + ' paths / points',
        row.tracked + (production.review ? ' fixtures with tracking' : ' tracked'),
        row.focuses + ' focuses',
        cad.reaim ? row.adjusted + ' retargeted · ' + row.skipped + ' left for review' : '',
      ]
        .filter(Boolean)
        .join(' · ');
    }
    audition.ontoggle = compareCue;
    cue.onchange = compareCue;
    const draw = () => {
      if (draft)
        drawMvr(
          canvas,
          draft.next.venue,
          draft.next.set ?? [],
          draft.next.fixtures,
          camera,
          draft.update ? show.fixtures : undefined,
          undefined,
          draft.update?.differences ? new Set([
            ...draft.update.differences.filter(d => d.selected).map(d => show.fixtures[d.row].id),
            ...draft.update.membership,
            ...(production.review?.modes ?? []),
            ...(production.review?.receivers ?? []),
          ]) : undefined,
          draft.update?.differences?.find(d => d.row === supportRow && d.support)?.support,
        );
      else canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
      compareCue();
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
            const included = d.selected;
            const detail = esc(d.before) + ' → ' + esc(d.after);
            const text = d.summary ? esc(d.summary) : cadFields[d.field] + ' · ' + detail;
            const key = row + '/' + d.field;
            const choice = cad.decisions.get(key);
            const source =
              d.branch === 'studio' ? 'Studio only' : d.branch === 'returned' ? 'CAD only' : d.branch === 'unknown' ? 'Choose support' : 'Both changed';
            const resolve = d.branch
              ? `<small>${d.branch === 'unknown' ? 'Original support unknown' : 'Original · ' + esc(d.base!)}</small>
              <label class="mi-resolution ${d.unresolved ? 'mi-alert' : ''}">${source}
                <select data-resolve="${key}" aria-label="${esc(d.fixture)} · ${cadFields[d.field]}" ${selected && cad[d.field] ? '' : 'disabled'}>
                  <option value="">${d.branch === 'conflict' || d.branch === 'unknown' ? 'Choose…' : d.branch === 'studio' ? 'Auto · Studio' : 'Auto · CAD'}</option>
                  <option value="studio" ${choice === 'studio' ? 'selected' : ''}>Keep Studio</option>
                  <option value="returned" ${choice === 'returned' ? 'selected' : ''}>Take CAD</option>
                </select>
              </label>`
              : '';
            return `<div class="mi-delta ${included || d.unresolved ? '' : 'mi-skip'}">${
              d.summary
                ? `<details><summary>${text}${included || d.branch ? '' : ' · excluded'}</summary>${detail}</details>`
                : text + (included || d.branch ? '' : ' · excluded')
            }${resolve}</div>`;
          })
          .join('');
        const path = edits[0].path?.join(' / ');
        const oldPath = edits[0].basePath?.join(' / ');
        const ancestry = path && (path !== oldPath || edits[0].path!.length > 1)
          ? '<small class="mi-path">' + (oldPath && oldPath !== path ? esc(oldPath) + ' → ' : '') + esc(path) + ' · world coordinates</small>' : '';
        return `<div class="mi-unit"><label><input type="checkbox" data-row="${row}" ${selected ? 'checked' : ''}><span>#${row + 1} · ${esc(edits[0].fixture)}</span></label>${ancestry}${changes}</div>`;
      };
      list.innerHTML = entries.length
        ? `<div class="mi-title"><b>${entries.length - cad.excluded.size} of ${entries.length} selected</b><button type="button" id="mi-toggle">${cad.excluded.size ? 'Select all' : 'Clear all'}</button></div>
         <div class="mi-scroll">${entries
           .slice(start, start + size)
           .map(one)
           .join('')}</div>
         ${entries.length > size ? `<div class="mi-title"><button type="button" id="mi-prev" ${start ? '' : 'disabled'}>Previous</button>${start + 1}–${Math.min(entries.length, start + size)}<button type="button" id="mi-next" ${start + size >= entries.length ? 'disabled' : ''}>Next</button></div>` : ''}`
        : '<strong>Existing fixture fields</strong><div class="mi-scroll"><p>No field changes on matched fixtures. Check the patch summary for added or removed units.</p></div>';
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
          listEdits(all);
          button('prev').focus();
        };
        button('next').onclick = () => {
          cadPage++;
          listEdits(all);
          button('next').focus();
        };
      }
      for (const box of list.querySelectorAll<HTMLSelectElement>('select[data-resolve]')) {
        box.onchange = () => {
          const key = box.dataset.resolve!;
          if (box.value) cad.decisions.set(key, box.value as CadChoice);
          else cad.decisions.delete(key);
          redraw('select[data-resolve="' + key + '"]');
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
    function showEdits(all: CadChange[]) {
      for (const field of Object.keys(cadFields) as CadField[]) {
        const n = all.filter((d) => d.field === field).length;
        el('count-' + field).textContent = String(n);
        host.querySelector<HTMLInputElement>('[data-cad="' + field + '"]')!.disabled = !n;
      }
      listEdits(all);
    }
    let revision = 0;
    type VerifiedReview = Awaited<ReturnType<typeof readCadReview>>;
    const reviewState = el('review-state');
    const reviewInput = el<HTMLInputElement>('review-file');
    const include = el<HTMLInputElement>('include-production');
    const brief = el<HTMLInputElement>('brief');
    const replaceBox = el('replace');
    let readingReview = false;
    let incoming: VerifiedReview | undefined;
    let canApply = false;
    const hasProposal = () => production.hasManualProposal || !!wall.plan;
    function reviewControls() {
      const busy = readingReview || baseReading || !!baseError || production.busy || !!incoming;
      button('save-review').disabled = button('resume-review').disabled = include.disabled = busy;
      el('scope').hidden = !hasProposal() || production.busy;
      if (!hasProposal()) include.checked = true;
      target.disabled = !canApply || readingReview || !!incoming;
    }
    function reviewHelp() {
      if (production.busy) return 'Wait for the revision or suggestion before saving.';
      if (!hasProposal()) return 'Saves drawing choices. Keep your show and MVR files separately.';
      if (!include.checked) return 'Drawing only. Equipment, wall and score edits will be omitted.';
      return 'Includes fixture and cue IDs. Keep the show and drawings separately. Briefs and approvals stay private.';
    }
    function contents(saved: VerifiedReview['production']) {
      if (!saved) return 'Drawing only';
      const count = (n: number, label: string) => n + ' ' + label + (n === 1 ? '' : 's');
      const parts = saved.sections;
      const score = parts
        ? count(parts.length, 'section') + ' (' + parts.filter(p => p.pinned).length + ' pinned)'
        : saved.style ? 'one lighting score' : 'current lighting';
      return [count(saved.choices.size, 'mode change'), score, count(saved.originalLooks.size, 'original look') + ' kept',
        ...(saved.wall ? ['wall framing (' + saved.wall.mode + ')'] : [])].join(' · ');
    }
    function dismiss() {
      incoming = undefined;
      replaceBox.hidden = true;
    }
    function restore(result: VerifiedReview) {
      dismiss();
      if (pairing && result.pairing) {
        pairing.picks = result.pairing.picks;
        pairing.templates!.clear();
        pairing.supports!.clear();
        pairing.retire!.clear();
        pairing.discard!.clear();
        for (const [i, t] of result.pairing.templates ?? []) pairing.templates!.set(i, t);
        for (const [i, t] of result.pairing.supports ?? []) pairing.supports!.set(i, t);
        for (const i of result.pairing.retire ?? []) pairing.retire!.add(i);
        pairing.retain = result.pairing.retain;
      }
      for (const field of Object.keys(cadFields) as CadField[]) {
        cad[field] = result[field];
        host.querySelector<HTMLInputElement>('[data-cad="' + field + '"]')!.checked = result[field];
      }
      el<HTMLInputElement>('reaim').checked = cad.reaim = result.reaim;
      cad.decisions = result.decisions;
      cad.excluded.clear();
      for (const i of result.excluded) cad.excluded.add(i);
      cadPage = 0;
      include.checked = true;
      wall.restore(result.production?.wall);
      const p = result.production;
      production.restore(p && (p.choices.size || p.style || p.sections || p.originalLooks.size) ? p : undefined);
      pairs?.redraw();
      refresh();
      button('jump-review').hidden = !result.production;
      reviewState.textContent = 'Restored drawing choices. ' + (result.production
        ? contents(result.production) + (production.pending ? '. Prepare the revision again before applying.' : '. Review wall framing before applying.')
        : 'Review the patch before applying.');
    }
    button('jump-review').onclick = () => {
      const panel = el<HTMLDetailsElement>(wall.plan && !production.pending ? 'crops' : 'production');
      panel.open = true;
      panel.querySelector('summary')?.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'start' });
    };
    brief.addEventListener('input', () => {
      if (!incoming && !readingReview) return;
      revision++;
      dismiss();
      reviewControls();
      reviewState.textContent = 'Direction changed. Resume again to replace your draft.';
    });
    button('replace-review').onclick = () => {
      if (!canLeaveLens()) return;
      if (incoming) restore(incoming);
      button('resume-review').focus();
    };
    button('keep-review').onclick = () => {
      dismiss();
      reviewControls();
      reviewState.textContent = 'Kept your current draft.';
      button('resume-review').focus();
    };
    include.onchange = () => {
      reviewState.classList.remove('mi-alert');
      button('jump-review').hidden = true;
      reviewState.textContent = reviewHelp();
    };
    async function transferReview(saved?: File) {
      if (button('save-review').disabled || mode !== 'cad' || (saved && !canLeaveLens())) return;
      const start = revision;
      const current = () => !controller.signal.aborted && host.isConnected && dialog.open && start === revision;
      button('jump-review').hidden = true;
      readingReview = true;
      reviewControls();
      reviewState.textContent = saved ? 'Verifying the show and drawings…' : 'Preparing the review…';
      reviewState.classList.remove('mi-alert');
      try {
        if (!saved) {
          const productionDraft = include.checked ? production.draft() : undefined;
          const proposal = include.checked && wall.plan
            ? { ...(productionDraft ?? { choices: new Map(), originalLooks: new Set<string>(), style: '' }), wall: wall.plan }
            : productionDraft;
          const text = await saveCadReview(show, study, cad, proposal, proposal ? song() : undefined);
          if (!current()) return;
          download((proposal ? 'Production' : 'Drawing') + ' review.cad.json', text, 'application/json');
          reviewState.textContent = 'Exported. ' + contents(proposal) + '. Reopen the same show and drawings to resume.';
          return;
        }
        if (saved.size > maxCadReviewBytes) throw Error('Choose a CAD review up to 8 MiB.');
        const result = await readCadReview(await saved.text(), show, study, cad.base, song());
        if (!current()) return;
        if (!!pairing !== !!result.pairing) throw Error('Invalid CAD review for this fixture matching mode.');
        if (hasProposal() || brief.value.trim() || replacesDrawing(cad, result)) {
          incoming = result;
          reviewState.textContent = 'Verified. Choose a draft to continue.';
          el('replace-summary').textContent = contents(result.production) +
            '. Replacing clears current drawing choices, equipment edits, wall framing, score and brief.';
          replaceBox.hidden = false;
          button('keep-review').focus();
        } else restore(result);
      } catch (error) {
        if (current()) {
          reviewState.textContent = errorText(error);
          reviewState.classList.add('mi-alert');
        }
      } finally {
        readingReview = false;
        if (host.isConnected) reviewControls();
      }
    }
    button('save-review').onclick = () => void transferReview();
    button('resume-review').onclick = () => reviewInput.click();
    reviewInput.onchange = () => {
      const file = reviewInput.files?.[0];
      reviewInput.value = '';
      if (file) void transferReview(file);
    };
    function refresh(preserve = false) {
      revision++;
      dismiss();
      reviewState.classList.remove('mi-alert');
      simulation = undefined;
      if (!preserve) auditionAdded.checked = false;
      el('simulate-add').hidden = true;
      el('supports').hidden = true;
      el('inherit').hidden = true;
      framed = undefined;
      wall.hide();
      if (!preserve) production.invalidate();
      rows = [];
      el('dependencies').hidden = true;
      if (mode !== 'cad') production.update(false);
      if (mode === 'cad' && pairing) {
        for (const field of Object.keys(cadFields) as CadField[]) {
          el('count-' + field).textContent = '';
          host.querySelector<HTMLInputElement>('[data-cad="' + field + '"]')!.disabled = true;
        }
      }
      const geometry = mode === 'both' || mode === 'set';
      el('cad').hidden = mode !== 'cad';
      el('pairing').hidden = mode !== 'cad' || !pairing;
      el('layout').hidden = false;
      if (matchedCount) el('connect').hidden = revisionOnly || (!!pairing && mode === 'cad');
      jumpStage.hidden = audition.hidden = true;
      button('find').hidden = true;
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
        if (mode === 'cad' && baseReading) throw Error('Checking the original drawing…');
        if (mode === 'cad' && baseError) throw Error(baseError);
        draft = mvrDraft(show, study, mode, selected, append.checked, cad, inherit.checked);
        const { update, added, original, drawn, next } = draft;
        const summary: string[] = [];
        if (update?.differences) {
          const all = update.differences;
          showEdits(all);
          const included = (d: CadChange) => d.selected;
          const excluded = all.filter((d) => !included(d) && !d.unresolved).length;
          summary.push(
            `${update.matched} ${pairing ? 'paired' : 'verified'} fixtures · ${update.changed} to update · ${excluded} edits excluded`,
          );
          const { impact, supportNotes, hangEdits } = update;
          const links = all.filter(d => d.support);
          if (!links.some(d => d.row === supportRow)) supportRow = links[0]?.row ?? -1;
          if (links.length || supportNotes.length) {
            const notice = el('supports');
            notice.hidden = false;
            notice.innerHTML = (links.length
              ? `<span><b>${hangEdits.length} of ${links.length} support changes</b> · ${cad.hang
                ? 'Linked lights follow their support. Verified truss and group frames travel in the next MVR. Choose Position separately.'
                : 'Studio keeps existing links. Select Support above to review new links.'}</span>`
              : '') + (supportNotes.length
              ? `<details><summary>${supportNotes.length} unverified · keeping Studio links</summary><div>${supportNotes.map(n =>
                '<p>#' + (n.row+1) + ' · ' + esc(show.fixtures[n.row].name) + ' · ' + esc(n.text) + '</p>').join('')}</div></details>`
              : '');
            if (links.length) {
              const box = document.createElement('select');
              box.id = 'mi-trace';
              box.setAttribute('aria-label', 'Trace fixture between supports');
              box.replaceChildren(...links.map(d => new Option('#' + (d.row + 1) + ' · ' + d.fixture + ' · ' + (d.summary ?? d.before + ' → ' + d.after), String(d.row))));
              box.value = String(supportRow);
              box.onchange = () => {
                supportRow = Number(box.value);
                const order = [...new Set(all.map(d => d.row))];
                cadPage = Math.floor(order.indexOf(supportRow) / 50);
                listEdits(all);
                const item = host.querySelector<HTMLElement>('[data-row="' + supportRow + '"]');
                item?.scrollIntoView({block:'nearest'});
                draw();
              };
              const label = document.createElement('label');
              label.textContent = 'Trace support';
              label.append(box);
              notice.append(label);
            }
          }
          if (update.membership.size) {
            summary.push(update.added.length + ' added muted (+) · ' + update.removed.size + ' removed (×) · ' + next.fixtures.length + ' in revised patch');
            el('simulate-add').hidden = !update.added.length;
            el('targets').hidden = false;
            el('targets').textContent = 'Review all cues and playbacks. Changes to patch order can affect staggered timing, fans and pixel layouts.';
          }
          const resolved = !baseReading && !baseError && !update.unresolved && !update.focusConflict;
          if (update.requiredModes.size) summary.push(update.requiredModes.size === 1 ? '1 mode change from CAD' : update.requiredModes.size + ' mode changes from CAD');
          production.requireModes(update.requiredModes);
          production.update(true, resolved ? draft.next : undefined);
          if (resolved && production.proposed) {
            draft.next = production.proposed;
            target.textContent = 'Apply production';
          }
          if (resolved) {
            draft.next = wall.update(draft.next, production.pending);
            if (wall.plan) target.textContent = 'Apply production';
          }
          // A parent transfer can be checked without claiming it changes cues.
          // Keep the review hidden for empty or unresolved returns.
          const supportOnly = resolved && hangEdits.length > 0 && !impact.rows.length && !production.review;
          rows = production.pending || wall.blocked ? [] : production.review || supportOnly || wall.active
            ? productionRows(draft.next, impact.rows)
            : impact.rows;
          const routing = production.review
            ? cadDynamicImpact(show, draft.next)
            : impact.dynamic;
          dependencies.prepare(routing, draft.next, rows);
          if (rows.length) {
            jumpStage.hidden = audition.hidden = false;
            el('impact').textContent = wall.active && !production.review
              ? 'Compare wall framing and lighting · ' + show.cues.length + ' cues'
              : supportOnly
              ? 'Check support transfer · No affected cues detected · Compare any cue'
              : 'Preview impact · ' +
              (production.review ? show.cues.length : impact.cues) +
              ' cues · ' +
              (production.review ? rows.length - show.cues.length : impact.steps) +
              ' playback steps · ' +
              (routing?.reordered ?? impact.reordered) +
              ' heads change order or spacing' +
              (routing?.remapped ? ' · ' + routing.remapped + ' fixtures remapped on pixel surfaces' : '');
            const previous = cue.value;
            cue.replaceChildren(
              ...rows.map(
                (r) =>
                  new Option(
                    (r.slot === undefined ? 'Cue ' : 'Playback ' + r.slot + ' · ') +
                      (r.slot === undefined ? callNumber(show.cues[r.index], r.index) : r.index + 1) +
                      ' · ' +
                      r.name,
                    (r.slot ?? 'main') + '/' + r.index,
                  ),
              ),
            );
            cue.value = previous;
            if (cue.selectedIndex < 0) cue.selectedIndex = 0;
          }
          if (cad.reaim)
            summary.push(
              impact.adjusted + (impact.adjusted === 1 ? ' focus' : ' focuses') +
                ' retargeted · ' + impact.skipped + ' protected or unsupported',
            );
          if (update.unresolved) {
            summary.push(
              update.unresolved +
                ' conflict' +
                (update.unresolved === 1 ? '' : 's') +
                ' · choose Studio or CAD before applying',
            );
            el('summary').className = 'mi-alert';
            button('find').hidden = false;
            button('find').onclick = () => {
              const first = all.find((d) => d.unresolved)!;
              const rows = [...new Set(all.map((d) => d.row))];
              cadPage = Math.floor(rows.indexOf(first.row) / 50);
              refresh();
              el('fixtures')
                .querySelector<HTMLSelectElement>(
                  'select[data-resolve="' + first.row + '/' + first.field + '"]',
                )
                ?.focus();
            };
          }
          if (update.focusConflict) {
            summary.push(update.focusConflict);
            el('summary').className = 'mi-alert';
          }
          el('limit').textContent = all.some((d) => d.field === 'patch' && included(d))
            ? 'Repatched fixtures will be disabled. Verify the revised patch before enabling them.'
            : 'Recheck attachment points and focus after changing placement. Mount axes are preserved in MVR. Detailed fixture models follow the mount axes.';
          if (all.some(d => d.field === 'plotFocus'))
            el('limit').textContent += ' Plot targets use violet for the original and gold for the revision. Cue focus and lighting roles stay separate.';
          if (pairing && cad.excluded.size)
            el('limit').textContent += ' Excluded rows keep their Studio mode and drawing fields.';
          if (pairing || links.length || supportNotes.length || all.some(d => d.selected && d.field === 'plotFocus'))
            el('limit').textContent += ' Export a new MVR after approval. The returned archive stays separate.';
        } else if (update) {
          summary.push(
            `${update.matched} UUIDs matched · ${update.changed} position${update.changed === 1 ? '' : 's'} changed · ${update.unmatched} local only · ${update.ignored} source only`,
          );
          el('fixtures').innerHTML =
            `<strong>Position revision</strong><p>Only XYZ coordinates change. Keep addresses, orientations, modes, cues, scenery and enabled states.</p>
            <div class="mi-scroll">${positionRows(show, next)}</div>`;
          const warning = update.changed && wall.positionWarning(next);
          if (warning) {
            el('targets').hidden = false;
            el('targets').textContent = warning;
          }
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
          if (draft.motionLinks) summary.push(draft.motionLinks + ' motion or wall supports matched by UUID');
          if (draft.detached) summary.push(draft.detached + ' previous fixture links will be lost. Check moving supports before replacing the patch.');
          if (draft.links) {
            if (rig?.hangRevision && !rig.deliveredHangs)
              summary.push('Original support links could not be verified. Check the returned hierarchy.');
            const { available, restored, missing } = draft.links;
            el('inherit').hidden = !available || !!rig?.deliveredHangs;
            el('available').textContent = '(' + available + ')';
            if (restored) summary.push(restored + (restored === 1 ? ' support link restored' : ' support links restored'));
            if (missing) summary.push(missing + ' unresolved support links · check selected scenery and IDs');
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
          if (canMerge && mode !== 'set' && mode !== 'xyz') {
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
              ? draft.links?.restored
                ? 'Linked fixtures will follow their supports. Check placement in Set designer and export a fresh MVR after editing.'
                : 'Set colors are estimates. Use Update original to return linked scenery transforms.'
              : 'Current scenery is retained.');
        }
        if (study.floor < 0) summary.push('Source deck offset ' + -study.floor + ' mm');
        el('summary').textContent = summary.join('  /  ');
        const wallChanged = mode === 'cad' && wall.plan &&
          JSON.stringify(draft.next.wallScore) !== JSON.stringify(show.wallScore);
        target.disabled = !!update && (
          (!update.changed && !production.hasChanges && !wallChanged) ||
          wall.blocked ||
          !!(update.differences && (update.unresolved || update.focusConflict)) ||
          (mode === 'cad' && (baseReading || production.pending))
        );
      } catch (error) {
        production.update(mode === 'cad');
        if (mode === 'cad' && canMerge) {
          if (error instanceof CadPatchError) {
            showEdits(error.differences);
          } else {
            el('layout').hidden = true;
            el('fixtures').replaceChildren();
          }
        }
        el('summary').textContent = errorText(error);
        el('summary').className = baseReading ? '' : 'mi-alert';
      }
      button('jump-review').hidden = true;
      canApply = !target.disabled;
      reviewControls();
      reviewState.textContent = readingReview ? 'Draft changed. Retry the review file.' : reviewHelp();
      draw();
    }
    const picker = el<HTMLInputElement>('base');
    const initial = el('ancestor').textContent;
    button('pick-base').onclick = () => picker.click();
    button('clear-base').onclick = () => {
      const hadBase = !!cad.base;
      pairs?.original();
      cad.base = undefined;
      baseError = '';
      cadPage = 0;
      cad.decisions.clear();
      el('ancestor').textContent = initial;
      el('ancestor').classList.remove('mi-alert');
      button('clear-base').hidden = true;
      if (pairs && hadBase) pairs.clear();
      else refresh();
    };
    picker.onchange = async () => {
      const original = picker.files?.[0];
      if (!original || baseReading) return;
      picker.value = '';
      const replaceBase = !!cad.base;
      pairs?.original();
      cad.base = undefined;
      cadPage = 0;
      cad.decisions.clear();
      baseError = '';
      baseReading = true;
      button('pick-base').disabled = true;
      button('clear-base').hidden = true;
      el('ancestor').classList.remove('mi-alert');
      el('ancestor').textContent = 'Checking the original rig…';
      if (pairs && replaceBase) pairs.clear();
      else {
        if (pairing) {
          pairing.retain = false;
          pairs?.redraw();
        }
        refresh();
      }
      try {
        const base = await readMvrFile(original, show.venue, controller.signal, show.fixtures);
        if (controller.signal.aborted || !host.isConnected) return;
        const rows = originalRows(show, base, study);
        cad.base = base;
        pairs?.original(rows, !!base.rig?.cadBase);
        el('ancestor').textContent =
          'Original · ' + original.name + ' · ' +
          (deliveryEvidence(study,base) === 'matched'
            ? 'Delivered lighting revision matches. Resolve conflicting edits below.'
            : 'Patch matched. The file history is unconfirmed. Verify the original before applying.');
      } catch (error) {
        baseError = errorText(error);
        if (!controller.signal.aborted && host.isConnected) {
          el('ancestor').classList.add('mi-alert');
          el('ancestor').textContent =
            'Original rejected · ' + original.name + ' · ' + baseError +
            (pairing ? ' Choose the delivered MVR to continue.' : ' Retry or remove it for a two-way comparison.');
        }
      } finally {
        if (!controller.signal.aborted && host.isConnected) {
          baseReading = false;
          button('pick-base').disabled = false;
          button('clear-base').hidden = false;
          refresh();
        }
      }
    };
    el<HTMLInputElement>('reaim').onchange = () => {
      cad.reaim = el<HTMLInputElement>('reaim').checked;
      refresh();
    };
    for (const b of host.querySelectorAll<HTMLButtonElement>('button[data-mi]'))
      b.onclick = () => {
        const next = b.dataset.mi as MvrMode;
        if (mode === next) return;
        mode = next;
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
    inherit.onchange = () => refresh();
    append.onchange = () => { inherit.checked = false; refresh(); };
    target.onclick = () => {
      if (!draft || target.disabled) return;
      if (!canLeaveLens()) return;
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
          mode === 'cad' && !!production.review?.modes.size,
          mode === 'cad' && (!!pairing || (draft.update?.differences && (!!draft.update.supportNotes.length ||
            draft.update.differences.some(d => d.field === 'hang' || (d.selected && d.field === 'plotFocus'))))),
          mode === 'cad' ? production.review?.receivers.size : undefined,
        );
        dialog.close();
      } catch (error) {
        el('summary').className = 'mi-alert';
        el('summary').textContent = errorText(error);
        el('summary').scrollIntoView({ block: 'nearest' });
        // Keep decisions retryable after transient storage loss. A stale
        // review still needs a fresh drawing and all checks run on retry.
        if (!(error instanceof ReviewStorageError)) canApply = false;
        reviewControls();
      }
    };
    refresh();
    observer = new ResizeObserver(draw);
    observer.observe(canvas);
  }
}
