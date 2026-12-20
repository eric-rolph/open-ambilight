import {
  defaultRecords,
  protections,
  audienceRevision,
  validateRecords,
  type AudienceRecords,
  type OccupiedArea,
} from './audienceRecords';
import {
  audienceStudy,
  uphillExample,
  reviewLimits,
  handoff,
  runs,
  specialistBrief,
  reviewSummary,
  summarize,
  evidenceState,
  type CueStudy,
} from './audienceReview';
import { elevation } from './audienceElevation';
import { laserPreviewLimit } from './fx';
import type { Show } from './model';
import { clock, esc, icon, download } from './ui';
import './audiencePanel.css';

type Actions = {
  save?: (r: AudienceRecords) => void;
  view?: (row: number, time: number, mix: boolean) => void;
  edit?: (index: number, time: number) => void;
  clipId?: string;
};
const tabs = ['Sightlines', 'Occupied areas', 'Specialist handoff'];
const button = (key: string, label: string, extra = '') =>
  `<button type="button" data-ar="${key}" ${extra}>${label}</button>`;
const field = (name: string, key: string, value: string | number, attrs = '') =>
  `<label>${name}<input data-record="${key}" value="${esc(value)}" ${attrs}></label>`;
const mark = (v: string) => `<span class="ar-flag">${v}</span>`;
const dimensions = {
  x: 'Centre X',
  distance: 'Distance',
  rise: 'Base',
  width: 'Width',
  depth: 'Depth',
  height: 'Height',
};

export function openAudience(show: Show, actions: Actions = {}) {
  show = structuredClone(show);
  const records = structuredClone(show.audienceRecords ?? defaultRecords());
  let study = audienceStudy(show, records),
    cues: CueStudy[] = [];
  let tab = 0,
    selected = Math.max(0, study.demand.rows.findIndex((c) =>
      actions.clipId ? c.clip.id === actions.clipId : c.status === 'Scored')),
    source = -1,
    focus = 28,
    example = false;
  let dirty = false,
    revision = '',
    hashVersion = 0,
    queued = 0,
    geometryChanged = false;
  const canSave = !!actions.save;
  const modal = document.createElement('dialog');
  modal.className = 'aud-review';
  modal.setAttribute('aria-labelledby', 'ar-heading');
  modal.innerHTML = `<div class="ar-top"><div class="ar-row"><span class="ar-icon">${icon('Scan', 22)}</span>
 <div><h2 id="ar-heading">Audience review</h2><small>${esc(show.name)}${canSave ? '' : ' · Editor draft'}</small></div></div>
 <div class="ar-row">${button('export', icon('Download') + ' Export JSON', 'disabled') + button('close', icon('X'), 'aria-label="Close audience review"')}</div></div>
 <div class="ar-tabs">${tabs.map((t, i) => button('tab' + i, t)).join('')}<span class="ar-version"></span></div>
 <form class="ar-body"></form>
 <div class="ar-error" role="alert" hidden></div>
 <div class="ar-end"><div><strong>Simulation only · No clearance</strong> <span>No exposure measurement or hardware checks. Studio cannot stop laser emission.</span></div>
 <div class="ar-row">${button('cancel', canSave ? 'Close' : 'Return to editor') + (canSave ? button('save', 'Save review', 'class="primary" disabled') : '')}</div></div>`;
  const get = <T extends HTMLElement = HTMLElement>(sel: string) => modal.querySelector<T>(sel)!;
  const btn = (key: string) => get<HTMLButtonElement>(`[data-ar="${key}"]`);
  const body = get<HTMLFormElement>('form'),
    error = get('.ar-error');
  function fail(e?: unknown) {
    error.hidden = !e;
    error.textContent = e instanceof Error ? e.message : String(e ?? '');
  }
  function status() {
    get('.ar-version').textContent =
      (dirty ? 'Unsaved · ' : '') + (revision ? 'Rev ' + revision.slice(0, 10) : 'Revision pending');
    if (canSave) {
      btn('save').disabled = !dirty;
      btn('cancel').textContent = dirty ? 'Discard' : 'Close';
    }
    btn('export').disabled = !revision || geometryChanged || cues.length !== study.demand.rows.length;
    if (tab === 2) {
      const complete = cues.length === study.demand.rows.length && !geometryChanged;
      btn('brief').disabled = btn('export').disabled;
      get('.ar-overview').textContent = complete
        ? reviewSummary(study, cues)
        : 'Reviewing ' + cues.length + ' of ' + study.demand.rows.length + ' intervals…';
    }
    if (tab === 2)
      for (const p of protections) {
        const e = records.entries[p.id],
          state = evidenceState(records, p.id, revision);
        const label = get(`[data-state="${p.id}"]`);
        label.textContent = state;
        label.classList.toggle('ar-old', state === 'Earlier revision');
        btn('link-' + p.id).disabled =
          !canSave || !(revision && e?.owner.trim() && e.reference.trim()) || e.revision === revision;
      }
  }
  async function rehash() {
    const version = ++hashVersion;
    revision = '';
    status();
    try {
      const id = await audienceRevision(show, records);
      if (version === hashVersion) {
        revision = id;
        status();
      }
    } catch (e) {
      if (version === hashVersion) fail(e);
    }
  }
  function batch() {
    const start = performance.now();
    while (cues.length < study.demand.rows.length) {
      cues.push(study.study(study.demand.rows[cues.length]));
      if (performance.now() - start >= 14) break;
    }
    if (tab === 0 && !example && cues[selected] && !get('.ar-plot-head')) plot();
    status();
    if (cues.length < study.demand.rows.length) queued = requestAnimationFrame(batch);
  }
  function recompute() {
    cancelAnimationFrame(queued);
    study = audienceStudy(show, records);
    cues = [];
    geometryChanged = false;
    batch();
  }
  function clipList() {
    const { rows, peak } = study.demand;
    const total = new Set(rows.map(c => c.index)).size;
    const label = (c: (typeof rows)[number]) =>
      `${clock(c.clip.start)} · ${esc(c.clip.name)}${c.status === 'Scored' ? '' : ' · ' + c.status}`;
    return `<div class="ar-rail">
 <div class="ar-tally">${total} laser clip${total === 1 ? '' : 's'} <small>${rows.length !== total ? rows.length + ' intervals · ' : ''}${peak} peak sources</small></div>
 ${peak > laserPreviewLimit ? mark('Preview exceeds ' + laserPreviewLimit + ' sources. Review includes all.') : ''}
 <select aria-label="Laser clip" class="ar-pick"><option value="-1" disabled>Choose a clip</option>${rows.map((c, i) => `<option value="${i}" ${selected === i ? 'selected' : ''}>${label(c)}</option>`).join('')}</select>
 <div class="ar-clips">${rows.map((c, i) => button('clip' + i, `<small>${clock(c.clip.start)} – ${clock(c.clip.start + c.clip.duration)}</small><b>${esc(c.clip.name)}</b><small>${c.vector ? 'Vector' : esc(c.clip.pattern)} · ${c.clip.count} sources${c.status === 'Scored' ? '' : ' · ' + c.status}</small>`)).join('')}</div>
 ${button('example', 'Uphill example', 'aria-pressed="false"')}</div><div class="ar-view"></div>`;
  }
  function plot(sliding = false) {
    const root = get('.ar-view');
    if (!root) return;
    const cue = cues[selected];
    const s = example ? uphillExample(show) : cue?.sweep;
    const areaList = example ? [] : study.areas;
    const h = example ? 2 : records.height;
    const rock = example || study.rock;
    const missing =
      !example && study.missing.length
        ? `<div class="ar-note">Missing occupied areas · ${study.missing.join(', ')} ${button('tab1', canSave ? 'Define areas' : 'View areas')}</div>`
        : '';
    const pick = get<HTMLSelectElement>('.ar-pick');
    pick.value = String(example || !study.demand.rows.length ? -1 : selected);
    get('.ar-clips [aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
    if (!example) btn('clip' + selected)?.setAttribute('aria-pressed', 'true');
    btn('example').setAttribute('aria-pressed', String(example));
    if (!s) {
      root.innerHTML = `<div class="ar-title">${study.demand.rows.length ? 'Reviewing clips…' : 'No authored laser clips'}</div>${missing}<p>External signals and live overrides are outside this review. Use the uphill example to explore the estimated venue.</p>`;
      return;
    }
    if (!example && cue?.status === 'Cue off') {
      root.innerHTML = `<div class="ar-plot-head"><div><div class="ar-title">${esc(cue.clip.name)}</div>
        <small>${clock(cue.clip.start,true)} – ${clock(cue.clip.start + cue.clip.duration,true)} · Cue off</small></div>
        ${actions.edit ? button('edit','Edit clip') : ''}</div>
        <p>Projection is off for this interval. No simulated beams. Hardware state is unknown.</p>${missing}`;
      return;
    }
    const result = summarize(s, source);
    const chosen = s.rows[focus - 1];
    const match = (ids: number[]) => ids.filter((i) => source < 0 || i === source).map((i) => i + 1);
    const positions = chosen ? match(chosen.projectors) : [];
    const src = (i: number) =>
      esc(!example && cue?.design ? cue.design.projectors[i].name : 'Source ' + (i + 1));
    const editable = !example && actions.edit;
    const flagText = (nums: number[]) => (nums.length ? mark(runs(nums)) : runs(nums));
    const html = `<div class="ar-plot-head"><div><div class="ar-title">${example ? 'Above the mix position' : esc(cue.clip.name)}</div>
 <small>${esc(s.method)}${example ? '' : ` · ${clock(cue.clip.start, true)} – ${clock(cue.clip.start + cue.clip.duration, true)} · ${cue.status}`}</small></div>
 <div class="ar-row"><select class="ar-source" aria-label="Projector filter"><option value="-1">${s.sources.length === 1 ? '1 source' : 'All ' + s.sources.length + ' sources'}</option>${s.sources.map((_, i) => `<option value="${i}" ${i === source ? 'selected' : ''}>${i + 1} · ${src(i)}</option>`).join('')}</select>
 ${editable ? button('edit', 'Edit clip') : ''}</div></div>
 ${example ? '<div class="ar-note">Example only · A level virtual line misses the mix area and reaches the uphill seating. Uses 2 m occupancy. Excluded from the show and export.</div>' : ''}
 ${missing}${result.unresolved.length ? `<div class="ar-note">Unresolved sources ${runs(result.unresolved.map((i) => i + 1))} · No reliable forward envelope.</div>` : ''}
 ${!rock ? '<p>No built-in seating for this venue. Only the listed volumes can be evaluated.</p>' : ''}
 ${
   !rock && !areaList.length
     ? ''
     : `<div class="ar-chart"><div class="ar-key"><span>Motion envelope</span>${rock ? '<span>Possible audience overlap</span><span>Possible mix overlap</span>' : ''}${areaList.length ? '<span class="ar-outline">Area outline</span>' : ''}</div>
 ${elevation(s, source, h, focus, areaList, modal.clientWidth < 780)}
 <div class="ar-caption">${rock ? 'Estimated Red Rocks seating · ' + h + ' m occupancy · ' : ''}Side elevation · Lateral position checked in 3D</div></div>`
 }
 ${
   chosen
     ? `<div class="ar-report"><div>Audience rows<b>${flagText(result.audience)}</b></div><div>Mix rows<b>${result.crew.length ? '<span class="ar-mix">' + runs(result.crew) + '</span>' : 'None flagged'}</b></div>
 <div>Row ${focus} audience<b>${positions.length ? (positions.length === 1 ? 'Source ' : 'Sources ') + flagText(positions) : 'None flagged'}</b></div></div>
 <div class="ar-scrub"><b>Row ${focus}</b><input type="range" class="ar-slider" style="--pct:${(100 * (focus - 1)) / 69}%" aria-label="Inspect row" min="1" max="70" value="${focus}"><span>${Math.abs(chosen.rise).toFixed(1)} m ${chosen.rise < 0 ? 'below' : 'above'} deck · ${chosen.distance.toFixed(1)} m from apron</span>
 ${actions.view && !example ? button('view', 'Row view') + button('mix', 'Mix view') : ''}</div>`
     : ''
 }
 ${areaList.length ? `<div class="ar-areas">${areaList.map((a, i) => `<div>${esc(a.name)} · ${a.kind}<b>${s.areas[i].length && match(s.areas[i]).length ? (match(s.areas[i]).length === 1 ? 'Source ' : 'Sources ') + flagText(match(s.areas[i])) : 'None flagged'}</b></div>`).join('')}</div>` : ''}
 <p>Flags show possible intersections over the entire motion range. They can overstate overlap. ${actions.view && !example && rock ? 'Camera views show a representative seat at mid-clip. ' : ''}Physical termination is never assumed.</p>
 <details><summary>Review limits and missing geometry</summary>${reviewLimits.map((l) => ' <p>' + l + '</p>').join('')}</details>`;
    if (!sliding) {
      root.innerHTML = html;
      return;
    }
    const next = document.createElement('template');
    next.innerHTML = html;
    for (const sel of ['.ar-profile', '.ar-report', '.ar-scrub b', '.ar-scrub span'])
      get(sel).replaceWith(next.content.querySelector(sel)!);
    get('.ar-slider').style.setProperty('--pct', (100 * (focus - 1)) / 69 + '%');
  }

  function occupied() {
    return `<div class="ar-page">
 <div class="ar-title">Occupancy assumptions</div>
 <p>Enter metres relative to the stage. X is measured from centre. Positive distance runs from the apron towards the audience. Base is measured above deck. Use plan centres for X and distance.</p>
 ${study.rock ? `<div class="ar-row">${field('Occupied height · m', 'height', records.height, 'type="number" step="any" min="1" max="10" required')}<span>Estimated 70 rows, side stairs and mix position. This height is a study assumption.</span></div>` : '<div class="ar-note">No built-in seating for this venue. Add occupied volumes below.</div>'}
 <p>Include the pit, upper concourse, accessible platforms, crew stations and performer routes as applicable. Verify geometry with the venue.</p>
 ${study.areas
   .filter((a) => a.origin === 'Laser design')
   .map(
     (a) =>
       `<div class="ar-fixed">${esc(a.name)} · ${a.kind} · ${a.width.toFixed(1)} × ${a.depth.toFixed(1)} × ${a.height.toFixed(1)} m <small>Edit in Laser design</small></div>`,
   )
   .join('')}
 ${records.areas
   .map(
     (
       a,
       i,
     ) => `<div class="ar-volume">${field('Area name', 'a.' + i + '.name', a.name, 'required maxlength="128"')}
 <label>Occupants<select data-record="a.${i}.kind">${['audience', 'crew', 'performer'].map((k) => `<option ${k === a.kind ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
 ${Object.entries(dimensions)
   .map(([k, name]) =>
     field(
       name,
       `a.${i}.${k}`,
       a[k as keyof OccupiedArea],
       `type="number" step="any" min="${['x', 'distance', 'rise'].includes(k) ? -1000 : 0.1}" max="1000" required`,
     ),
   )
   .join('')}
 ${button('remove' + i, 'Remove')}</div>`,
   )
   .join('')}
 ${button('add', '+ Add occupied area', records.areas.length >= 32 ? 'disabled' : '')}
 </div>`;
  }
  function evidence() {
    return `<div class="ar-page"><div class="ar-row"><div class="ar-title">Specialist handoff</div>${button('brief', icon('Download') + ' Save brief', 'disabled')}</div>
 <div class="ar-note ar-overview"></div>
 <p>Keep documents with the production. Names, notes and references go into the show and both exports. Links record the current revision only. No evidence is independently verified.</p>
 <div class="ar-event">${field('Event', 'event', records.event, 'maxlength="128"') + field('Venue / site', 'site', records.site, 'maxlength="128"') + field('Show date', 'date', records.date, 'type="date"')}</div>
 <label>Site assumptions and unresolved items<textarea data-record="notes" maxlength="2000" rows="2">${esc(records.notes)}</textarea></label>
 ${protections
   .map((p, i) => {
     const e = records.entries[p.id];
     return `<div class="ar-item"><div><strong>${i + 1} · ${p.name}</strong><p>${p.detail} ${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">Guidance ↗</a>` : ''}</p></div>
 ${field('Responsible person', `e.${p.id}.owner`, e?.owner ?? '', 'maxlength="128"')}
 ${field('Evidence reference', `e.${p.id}.reference`, e?.reference ?? '', 'maxlength="500"')}
 <div class="ar-state"><small data-state="${p.id}"></small>${button('link-' + p.id, 'Link revision', 'disabled')}</div></div>`;
   })
   .join('')}</div>`;
  }
  function render() {
    tabs.forEach((_, i) => btn('tab' + i).setAttribute('aria-pressed', String(tab === i)));
    body.classList.toggle('ar-sight', tab === 0);
    body.innerHTML = tab === 0 ? clipList() : tab === 1 ? occupied() : evidence();
    if (!canSave && tab !== 0)
      body
        .querySelectorAll<HTMLInputElement>('input,textarea,select,button')
        .forEach((el) => (el.disabled = true));
    if (!canSave && tab !== 0)
      get('.ar-page').insertAdjacentHTML(
        'afterbegin',
        '<div class="ar-note">Read-only draft. Edit review records in Live prep → Audience review.</div>',
      );
    body.scrollTop = 0;
    if (!tab) {
      plot();
      btn('clip' + selected)?.scrollIntoView({ block: 'nearest' });
    }
    status();
  }
  function valid() {
    if (!body.reportValidity()) return false;
    validateRecords(records);
    return true;
  }
  function change(geometry = false) {
    dirty = true;
    geometryChanged ||= geometry;
    void rehash();
  }
  body.oninput = (e) => {
    const el = e.target as HTMLInputElement;
    fail();
    if (el.matches('.ar-slider')) {
      focus = +el.value;
      // Preserve the native drag and keyboard focus while refreshing results.
      plot(true);
      return;
    }
    if (!canSave || !el.dataset.record) return;
    dirty = true;
    const key = el.dataset.record,
      [group, id, k] = key.split('.');
    if (group === 'e') {
      const entry = (records.entries[id] ??= { owner: '', reference: '', revision: '' });
      entry[k as 'owner' | 'reference'] = el.value;
      entry.revision = '';
      status();
    } else if (group === 'a') {
      Object.assign(records.areas[+id], { [k]: el.type === 'number' ? el.valueAsNumber : el.value });
      change(true);
    } else if (key === 'notes') {
      records.notes = el.value;
      status();
    } else {
      Object.assign(records, { [key]: key === 'height' ? el.valueAsNumber : el.value });
      change(key === 'height');
    }
  };
  body.onchange = (e) => {
    const el = e.target as HTMLSelectElement;
    if (el.matches('.ar-source')) {
      source = +el.value;
      plot();
      get('.ar-source').focus({ preventScroll: true });
    }
    if (el.matches('.ar-pick')) {
      selected = +el.value;
      source = -1;
      example = false;
      plot();
    }
    if (geometryChanged && body.checkValidity())
      try {
        recompute();
      } catch (e) {
        fail(e);
      }
  };
  function close() {
    if (dirty) {
      fail('Unsaved changes. Choose Save review or Discard.');
      return;
    }
    modal.close();
  }
  modal.onclick = (e) => {
    e.stopPropagation();
    const el = (e.target as Element).closest<HTMLElement>('[data-ar],[data-row]');
    if (!el) return;
    const k = el.dataset.ar ?? '';
    fail();
    try {
      if (el.dataset.row) {
        focus = +el.dataset.row;
        plot();
        return;
      }
      if (k === 'cancel') return modal.close();
      if (k === 'close') return close();
      if (k.startsWith('remove') && canSave) {
        records.areas.splice(+k.slice(6), 1);
        change(true);
        render();
        if (body.checkValidity()) recompute();
        return;
      }
      if (!valid()) return;
      if (geometryChanged) recompute();
      if (k === 'save' && canSave) {
        actions.save!(structuredClone(records));
        modal.close();
        return;
      }
      if (k === 'export' || k === 'brief') {
        const packet = handoff(show, records, revision, study, cues, !canSave || dirty);
        const path = 'audience-review-' + revision.slice(0, 10);
        if (k === 'brief') download(path + '.txt', specialistBrief(packet), 'text/plain;charset=utf-8');
        else download(path + '.json', JSON.stringify(packet, null, 2));
        return;
      }
      if (k === 'view' || k === 'mix' || k === 'edit') {
        if (dirty) throw Error('Save or discard the review before leaving.');
        const c = cues[selected];
        const at = c.clip.start + c.clip.duration / 2;
        if (k === 'edit') actions.edit!(c.index, at);
        else actions.view!(focus, at, k === 'mix');
        modal.close();
        return;
      }
      if (k.startsWith('tab')) {
        tab = +k.slice(3);
        render();
        return;
      }
      if (k === 'example' || k.startsWith('clip')) {
        example = k === 'example' && !example;
        if (k.startsWith('clip')) selected = +k.slice(4);
        source = -1;
        focus = 28;
        plot();
        get('.ar-view').scrollTop = 0;
        return;
      }
      if (k === 'add' && canSave) {
        records.areas.push({
          name: 'Area ' + (records.areas.length + 1),
          kind: 'audience',
          x: 0,
          distance: 3,
          rise: 0,
          width: 4,
          depth: 2,
          height: records.height,
        });
        change(true);
        recompute();
        render();
        get<HTMLInputElement>(`[data-record="a.${records.areas.length - 1}.name"]`).select();
      }
      if (k.startsWith('link-') && revision && canSave) {
        const entry = records.entries[k.slice(5)];
        if (entry?.owner.trim() && entry.reference.trim()) {
          entry.revision = revision;
          dirty = true;
          status();
        }
      }
    } catch (e) {
      fail(e);
    }
  };
  body.onsubmit = (e) => e.preventDefault();
  for (const type of ['keydown', 'keyup', 'input', 'change', 'pointerdown', 'pointerup', 'wheel'])
    modal.addEventListener(type, (e) => e.stopPropagation());
  modal.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  let compact = false;
  const observer = new ResizeObserver(() => {
    const next = modal.clientWidth < 780;
    if (compact !== next) {
      compact = next;
      if (!tab) plot();
    }
  });
  modal.onclose = () => {
    cancelAnimationFrame(queued);
    hashVersion++;
    observer.disconnect();
    modal.remove();
  };
  document.body.append(modal);
  modal.showModal();
  observer.observe(modal);
  render();
  batch();
  void rehash();
}
