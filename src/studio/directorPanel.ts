import { accentStyles } from './accentScore';
import { horizons } from './songDynamics';
import { sectionAt } from './stemStudy';
import { beamStyles, framingStyles } from './beamScore';
import { usesCloud, modelName, session, connectionLabel } from './modelConnection';
import { arcColors, arcPalettes, arcShapes } from './arcLook';
import { Director } from './director';
import type { DirectorHandoff } from './directorHandoff';
import { directionReview } from './directionReview';
import { inventory, layerLimits } from './equipment';
import { programPreviewReason, reviewProgram } from './programming';
import { isLauncher } from './audio';
import { schemes } from './harmony';
import { byId, icon, btn, esc, field, select, range, clock, open } from './ui';
import { sceneNames, chapters, styles, grade, colorRoot, hueCount, type Look } from './score';
import { clamp, groups, effects } from './model';
import type { AudioAnalysisFrame } from '../types';
import type { Scene } from './songScan';
const ink = (look: Look) => look.colors[1];
function stripe(look: Look) {
  return look.effect === 'rainbow'
    ? 'linear-gradient(107deg,#ff566a,#ffca44,#a7ff48,#04f4cd,#718bff,#de4cff)'
    : 'linear-gradient(107deg,' + look.colors.join(',') + ')';
}

const harmonies = { auto: 'Original', arc: 'Color arc', ...schemes };

function compareHarmony(d: Director, root: number, current: Look[]) {
  if (!d.mapped || d.live) return '';
  const choices = (['auto', 'arc'] as const).map((rule) => {
    const active = d.direction.rule === rule;
    const direction = { ...d.direction, rule };
    const looks = active ? current : d.looks.map((look) => grade(look, direction, root));
    const n = hueCount(looks);
    const label = n + ' lead hue' + (n === 1 ? '' : 's');
    return `<button type="button" data-harmony="${rule}" aria-pressed="${active}"
      aria-label="Preview ${harmonies[rule]} · ${label}" title="Preview ${harmonies[rule]} across the draft">
      <b>${harmonies[rule]}</b>
      <span aria-hidden="true">${looks.map(look => `<i style="background:${stripe(look)}"></i>`).join('')}</span>
      <small>${label}</small></button>`;
  });
  return `<div class="dir-compare" role="group" aria-label="Compare section palettes">${choices.join('')}</div>`;
}

export function board(d: Director) {
  const preview = programPreviewReason(d.originalCues) ?? (d.freshWheels
    ? 'New music · This draft omits Nightfall’s demo gobo moves. Keep cues or apply an edit to replace the score. Undo restores it.'
    : undefined);
  byId('left').innerHTML =
    `<div class="bar"><h2>${icon('Sparkles')}Show story</h2>${btn('aiInfo', 'CircleHelp', '', 'How the director works')}</div>
  <div class="song-input${isLauncher() ? ' local-input' : ''}">
    ${btn('loadAudio', 'FileMusic', 'Music file', 'Choose a music file', 'box', `aria-pressed="${d.audio.source === 'file'}"`)}
    ${btn('source:system', 'Monitor', 'PC audio', 'Share PC audio or tab audio', 'box', `aria-pressed="${d.audio.source === 'system'}"`)}
    ${isLauncher() ? btn('source:spotify', 'AudioLines', 'Spotify', 'Listen to Spotify Desktop on this PC', 'box', `aria-pressed="${d.audio.source === 'spotify'}"`) : ''}
  </div>
  ${preview ? `<p id="director-preview" role="status">${esc(preview)}</p>` : ''}
  <div id="concept"></div>
  <details id="director-review"><summary><span role="status"></span></summary><div></div></details>
  <div class="take director-actions">
  <button id="director-rig" type="button" class="box" data-act="equipment:review" aria-haspopup="dialog"
    title="Inspect the current draft’s layer limits and affected fixtures" disabled>
    ${icon('Scan')}<span>Check rig fit</span><small id="director-rig-count" role="status"></small>
  </button>
  ${btn('aiTake', 'Layers', 'Keep cues & edit', 'Keep cues & edit in the cue list', 'primary')}
  ${btn('arc', 'ChartSpline', 'Song arc', 'Edit Song arc · A', 'box') + btn('refine', 'Sparkles', 'Refine', 'Refine lighting and keep cues', 'box')}
  ${btn('equipment:score','SlidersHorizontal','Production score','Coordinate light, pixels and virtual effects','box')}</div>
  <div id="dir-view"></div>
  <div id="looks"></div>`;
  byId('right').innerHTML =
    `<div class="bar"><h2>${icon('SlidersHorizontal')}Direction</h2>${btn('aiInfo', 'CircleHelp', '', 'About Show Director')}</div>
    <section class="props score-settings">
      <button data-act="models" class="mp-launch box ${usesCloud() ? 'mp-cloud' : ''}" title="${esc(isLauncher() ? connectionLabel() : 'Set up local and cloud models')}">${icon('Cpu', 15)}AI connections<span>${esc(isLauncher() ? (usesCloud() ? 'Cloud on' : modelName()) : 'Setup')}</span></button>
      ${isLauncher() ? `<div class="dir-mode">${select('ai.quality', session() ? { quick: 'Quick · Selected model', deep: 'Detailed · Selected model', offline: 'Browser · no text model' } : { quick: 'Quick · Qwen 2.5', deep: 'Detailed · Inkling', offline: 'Browser · no model' }, d.direction.quality, 'Design model')}</div>` : ''}
      ${field('Art direction', select('ai.style', styles, d.direction.style, 'Art direction'))}
      ${
        isLauncher()
          ? `<label class="field"><span>Creative brief</span>
      <textarea data-key="ai.brief" rows="3" maxlength="1000" placeholder="Start in deep blue. Save the gold for the last drop." aria-label="Creative brief">${esc(d.brief)}</textarea></label>`
          : ''
      }
      ${isLauncher() && d.audio.source === 'file' ? field('Model scope', select('ai.articulation', { song: 'Sections + individual cues', sections: 'Sections only' }, d.direction.articulation ?? 'song', 'Model scope')) : ''}
      ${btn('aiWrite', 'Sparkles', 'Generate show', 'Generate show', 'primary')}
      <button data-act="aiStop" class="box" hidden>Stop scoring</button>
      <div id="director-state" role="status"></div>
      ${!d.live && (d.audio.source === 'file' || d.map?.hits?.length) ? `
      <div class="labelrow"><h3>Musical structure</h3></div>
      <p id="study-summary"></p>
      ${d.audio.pickedFile ? `<div class="row" style="flex-wrap:wrap">
      ${isLauncher() ? btn('stemRun', 'AudioLines', 'Separate instruments', 'Process this file on this PC', 'box') : ''}
      ${btn('stemRead', 'FolderOpen', 'Open analysis', 'Import matching .music.json from local Studio', 'box')}
      <button class="box" data-act="stemSave" hidden>Save analysis</button></div>` : ''}
      ${field('Look ahead', select('ai.horizon', horizons, d.direction.horizon ?? 'long', 'Look ahead'))}` : ''}
      <div class="grade">
      ${field('Harmony', select('ai.rule', harmonies, d.direction.rule, 'Color harmony'))}
      ${field('Spectrum', select('ai.rainbow', { story: 'Follow story', peaks: 'Rainbow peaks', finale: 'Finale only', none: 'Palette only' }, d.direction.rainbow, 'Spectrum'))}</div>
      <div id="dir-colors"></div>
      ${!d.live && (d.audio.source === 'file' || d.audio.recordingHash || d.map?.hits?.length)
        ? field('Musical accents', select('ai.accents', accentStyles, d.direction.accents ?? 'concert', 'Musical accents'))
        : ''}
      ${field('Framing', select('ai.framing', framingStyles, d.direction.framing ?? 'rig', 'Framing'))}
      ${field('Iris and frost', select('ai.beams', beamStyles, d.direction.beams ?? 'rig', 'Iris and frost'))}
      ${range('ai.contrast', d.direction.contrast, 'Contrast')}
      ${range('ai.motion', d.direction.motion, 'Motion', 2, '×', 0.2, 0.05)}
    </section>
    <section class="props analysis">
      <div class="labelrow"><h3>${icon('AudioLines')}Listening</h3><div id="vu" aria-label="Audio spectrum">${'<i></i>'.repeat(15)}</div></div>
      ${d.live ? `<p id="input-state" role="status"></p>${range('sensitivity', d.audio.sensitivity, 'Input gain', 3, '×', 0.2, 0.05)}` : ''}
      <div class="an-bars">${['Bass', 'Energy', 'Tension'].map((label, i) => `<div><span>${label}</span><i><b id="listen${i}"></b></i></div>`).join('')}</div>
      <p id="evidence"></p>
      <div id="leading"></div>

    </section>`;
  if (!byId('onAir')) byId('stage').insertAdjacentHTML('beforeend', '<div id="onAir"></div>');
  byId('timeline').innerHTML = `<div class="tracks">
   <div class="row">${btn('aiHit', 'Zap', 'Hit drop', 'Hit drop now')}</div>
   <div class="row">${btn('source', 'AudioWaveform', 'Music', 'Select audio source')}${btn('loadAudio', 'FileMusic', '', 'Load audio file')}</div>
   </div>
   <div id="lanes" class="score-lanes"><div id="ruler"></div><div class="clips" id="score-clips"></div>
   <canvas id="wave" aria-label="Song energy and musical events"></canvas><div id="head"></div></div>`;
  // Use the regular harmony edit path, including desk ownership and protected cues.
  byId('dir-colors').onclick = (event) => {
    const rule = (event.target as Element).closest<HTMLButtonElement>('button[data-harmony]')?.dataset.harmony;
    if (!rule || rule === d.direction.rule) return;
    const field = byId('right').querySelector<HTMLSelectElement>('select[data-key="ai.rule"]')!;
    field.value = rule;
    field.dispatchEvent(new Event('change', { bubbles: true }));
    field.value = d.direction.rule;
    byId('dir-colors').querySelector<HTMLButtonElement>(`[data-harmony="${rule}"]`)?.focus({ preventScroll: true });
  };
  refreshBoard(d);
}
function updateHTML(id: string, data: string) {
  const el = byId(id);
  if (el && el.dataset.content !== data) {
    el.innerHTML = data;
    el.dataset.content = data;
  }
}
function landmarks(d: Director) {
  if (!d.arcStory || d.cues.length < 2) return '';
  const hits = d.moments.flatMap((m, i) => (m.scene === 'drop' || m.scene === 'finale' ? [i] : []));
  const selected = new Set([0, hits[0] ?? Math.floor(d.cues.length / 2), hits.at(-1) ?? d.cues.length - 1]);
  if (selected.size < 3) selected.add(d.cues.length - 1);
  return (
    '<div class="dir-landmarks">' +
    [...selected]
      .map((i) => {
        const c = d.cues[i],
          a = c.arc,
          colors = a && arcColors(a.palette);
        const name = sceneNames[d.moments[i].scene];
        const paint = colors
          ? 'linear-gradient(100deg,' + colors.join(',') + ')'
          : stripe(grade(d.looks[chapters.indexOf(d.moments[i].scene)], d.direction, colorRoot(d.looks)));
        const tip =
          'Jump to ' +
          name +
          ' · ' +
          clock(c.time, true) +
          (a ? ' · ' + arcPalettes[a.palette] + ' / ' + arcShapes[a.shape] : '');
        return `<button type="button" data-act="aiSeek:${i}" aria-label="${esc(tip)}" title="${esc(tip)}"><i style="background:${paint}"></i>${name}</button>`;
      })
      .join('') +
    '</div>'
  );
}
// Rebuilds replace the draft array. A clock tick, seek or held look does not.
const reviews = new WeakMap<HTMLElement, {
  saved: Director['cues']; draft: Director['cues']; duration: number; next?: number;
  fixtures: Director['show']['fixtures']; limited: Set<number>;
}>();
function refreshReview(d: Director) {
  const panel = byId('director-review');
  if (!panel) return;
  const saved = d.show.cues, draft = d.cues, duration = d.show.duration, next = d.map && d.duration;
  const fixtures = d.show.fixtures;
  const prior = reviews.get(panel);
  if (prior && prior.saved === saved && prior.draft === draft && prior.duration === duration &&
      prior.next === next && prior.fixtures === fixtures) return prior.limited;
  const limited = new Set<number>();
  reviews.set(panel, { saved, draft, duration, next, fixtures, limited });
  const title = panel.querySelector('summary span')!;
  const body = panel.querySelector('div')!;
  if (next === undefined || !draft.length) {
    panel.classList.remove('issues');
    title.textContent = d.live ? 'Live take · Check on keep' : 'Waiting for the score';
    body.textContent = 'Keep cues checks timing, tracked moves and protected edits before replacing your cues.';
    return limited;
  }
  // One flag per cue, including protected layers restored by the Director.
  // The equipment panel resolves the full list of affected fixtures on demand.
  const rig = inventory(fixtures);
  draft.forEach((cue, i) => {
    if (cue.layers.some(layer => layer.enabled && layerLimits(rig, layer).length)) limited.add(i);
  });
  const before = d.originalCues;
  const { tracking, conflicts, retained, ok } = reviewProgram(before, draft, duration, next, fixtures);
  const issues = [...tracking.conflicts, ...conflicts];
  const blocked = new Set(issues.map(c => 'index' in c ? c.index : c.beforeIndex));
  const kept = retained.filter(r => !blocked.has(r.index));
  const count = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's');
  panel.classList.toggle('issues', !ok);
  title.textContent = ok ? 'Review · ' + (kept.length ? 'Edits kept in ' + count(kept.length, 'cue')
    : tracking.total ? count(tracking.carried, 'move') + ' carried' : 'No protected edits')
    : 'Review · ' + count(issues.length, 'conflict');
  const rows = kept.map(r => {
    const old = before[r.index];
    const result = r.locked ? 'Locked cue' : count(r.fields, 'field') + ' · ' + count(r.layers, 'layer');
    return `<li>Q${r.index+1}${r.next === r.index ? '' : ' → Q' + (r.next+1)} · ${esc(old.name)}<br>${result}</li>`;
  });
  body.innerHTML = `<p>Tracking · ${tracking.carried} of ${tracking.total} carried · ${tracking.locked} protected</p>
    ${ok ? '' : `<p>Resolve conflicts before keeping this score. To preserve original timing, try <b>rescore prism</b> in Assistant on the existing cues.</p>
    <ul>${issues.slice(0, 5).map(i => '<li>' + esc(i.message) + '</li>').join('')}</ul>
    ${issues.length > 5 ? '<p>Showing the first 5 of ' + issues.length + ' conflicts.</p>' : ''}`}
    ${rows.length ? '<b>Preserved edits</b><ul>' + rows.join('') + '</ul>' : ''}
    ${ok ? '<p>Keep cues checks the saved show again.</p>' : ''}`;
  return limited;
}

export function refreshBoard(d: Director) {
  if (!byId('concept')) return;
  const limited = refreshReview(d);
  const fit = byId<HTMLButtonElement>('director-rig');
  const blocked = byId('director-review').classList.contains('issues');
  fit.hidden = d.live;
  fit.disabled = d.pending || !d.ready || !d.mapped || blocked;
  fit.classList.toggle('has-limits', !!limited?.size);
  const caption = d.pending || !d.mapped ? 'Waiting for score'
    : !d.hasFixtures ? 'Enable a fixture'
    : blocked ? 'Resolve conflicts first'
    : limited?.size ? 'Limits in ' + limited.size + (limited.size === 1 ? ' cue' : ' cues')
    : 'No layer limits found';
  const badge = byId('director-rig-count');
  if (badge.textContent !== caption) badge.textContent = caption;
  const p = d.concept;
  updateHTML(
    'concept',
    `<small class="source-label">${icon(d.audio.source === 'spotify' ? 'Radio' : 'Music2', 13)}<span title="${esc(d.track)}">${esc(d.track)}</span></small>
    <h2>${esc(p.title)}</h2><p>${esc(d.arcStory || p.story)}</p>${landmarks(d)}
    <div class="score-count">${icon('Layers', 13)}${d.count ? `Draft · ${d.count} cue${d.count === 1 ? '' : 's'}${d.arcStory ? ' · AI arc' : ''} · ${d.live ? 'Live history' : d.scanIssue ? 'Waveform' : Math.round(d.bpm) + ' BPM'}` : d.live ? 'Waiting for music' : 'Analyzing music'}</div>`,
  );
  const root = colorRoot(d.looks);
  const graded = d.looks.map((look) => grade(look, d.direction, root));
  const count = hueCount(graded);
  const [first, ...more] = directionReview(graded, d.groupCount, d.brief);
  const note = (text: string) => `<p>${esc(text)}</p>`;
  const review = first ? note(first) : '';
  const additional = more.length
    ? `<details><summary>${more.length} more design suggestion${more.length === 1 ? '' : 's'}</summary>
       ${more.map(note).join('')}</details>`
    : '';
  const advice =
    d.direction.rule === 'arc'
      ? count
        ? 'The drop inverts the opening hue. The finale brings it back in a triad. Choose Original to restore.'
        : 'Neutral swatches stay neutral. Choose Original to restore.'
      : '';
  updateHTML(
    'dir-colors',
    `${compareHarmony(d, root, graded)}
      <div class="dir-hold"><b>Hold a look</b><span>${harmonies[d.direction.rule]} · ${count} lead hue${count === 1 ? '' : 's'}</span></div>
      <div class="dir-swatches" role="group" aria-label="Section palettes">${graded
      .map(
        (look, i) =>
          `<button type="button" data-act="aiScene:${i}" style="background:${stripe(look)}"
        title="Hold ${sceneNames[look.scene]} · ${look.colors.join(' ')}" aria-label="Hold ${sceneNames[look.scene]}"></button>`,
      )
      .join('')}</div>
      ${d.arcStory && d.direction.rule !== 'auto' ? note('Harmony overrides AI cue colors. Original restores them with the current Spectrum setting.') : ''}
      ${advice ? note(advice) : ''}${review}${additional}`,
  );
  byId('dir-colors')
    .querySelectorAll('.dir-swatches button')
    .forEach((button, i) =>
      button.setAttribute('aria-pressed', String(d.held && graded[i].scene === d.active.scene)),
    );
  const cuelist = d.mapped && d.listMode === 'cues';
  updateHTML(
    'dir-view',
    d.mapped
      ? `<button type="button" data-act="aiCueView" aria-pressed="${cuelist}">Cue list</button><button type="button" data-act="aiLookView" aria-pressed="${!cuelist}">Hold a look</button>`
      : '',
  );
  updateHTML(
    'looks',
    cuelist
      ? d.cues
          .map((c, i) => {
            const look = graded[chapters.indexOf(d.moments[i].scene)];
            const a = c.arc,
              inks = a && arcColors(a.palette);
            const color = inks?.[1] ?? ink(look),
              swatch = inks ? 'linear-gradient(118deg,' + inks.join(',') + ')' : stripe(look);
            const paint = a && a.palette !== 'source' ? arcPalettes[a.palette] : c.name;
            return `<button type="button" class="look dir-cue" data-act="aiSeek:${i}" title="${esc(a?.reason ?? d.moments[i].reason)}" style="--glow:${color}"><i style="background:${swatch}"></i>
      <span><small>${clock(c.time, true)} · ${sceneNames[d.moments[i].scene]}</small><strong>${esc(paint)}${a ? ' · ' + arcShapes[a.shape] : ''}</strong></span><small>${a ? a.level + '%' : ''}${limited?.has(i) ? '<span class="dir-rig-flag">Limits</span>' : ''}</small></button>`;
          })
          .join('')
      : graded
          .map(
            (
              look,
              i,
            ) => `<button class="look" data-act="aiScene:${i}" title="Hold ${esc(look.name)} · ${effects[look.effect]}" style="--glow:${ink(look)}">
     <i style="background:${stripe(look)}"></i><span><small>${sceneNames[look.scene]}</small><strong>${esc(look.name)}</strong></span>
     ${look.scene === d.active.scene ? icon(d.held ? 'Pause' : 'AudioLines', 16) : ''}
    </button>`,
          )
          .join(''),
  );
  byId('looks')
    .querySelectorAll('button')
    .forEach((b, i) =>
      b.classList.toggle('now', cuelist ? !d.held && i === d.pointer : p.looks[i].scene === d.active.scene),
    );
  const l = grade(d.look, d.direction, root);
  const colors = d.cue.arc && arcColors(d.cue.arc.palette);
  const stop = document.querySelector<HTMLButtonElement>('[data-act=aiStop]');
  const summary = document.getElementById('study-summary');
  if (summary) {
    const study = d.map?.study;
    const pickup = d.cue?.layers.find(l => l.name.startsWith('Pickup ·'));
    summary.textContent = (study
      ? 'HTDemucs · 4 stems · ' + study.sections.length + ' sections · ' + sectionAt(study, d.seconds + 0.12).replace(/^inst$/, 'instrumental')
      : !d.map ? 'Scanning the file…' : isLauncher()
        ? 'Browser scan. Separate on this PC for drums, bass, vocals and accompaniment.'
        : 'Browser scan. Import a matching .music.json from local Studio for four separated instruments.') +
      (pickup ? ' · ' + pickup.name : '');
    const horizon = document.querySelector<HTMLSelectElement>('[data-key="ai.horizon"]');
    if (horizon) horizon.disabled = d.direction.accents !== 'concert';
    for (const id of ['stemRun', 'stemRead', 'stemSave']) {
      const action = document.querySelector<HTMLButtonElement>('[data-act="' + id + '"]');
      if (action) {
        if (id === 'stemSave') action.hidden = !d.analysisFile;
        action.disabled = d.pending || !d.map;
      }
    }
  }
  if (stop) stop.hidden = !d.canStop;
  const scope = document.querySelector<HTMLSelectElement>('[data-key="ai.articulation"]');
  if (scope) scope.disabled = !d.automatic;
  updateHTML(
    'onAir',
    `<i style="background:${colors ? 'linear-gradient(110deg,' + colors.join(',') + ')' : stripe(l)}"></i><span>${d.held ? 'Held' : sceneNames[l.scene]}</span><b>${esc(colors && d.cue.arc ? arcPalettes[d.cue.arc.palette] + ' · ' + arcShapes[d.cue.arc.shape] : l.name)}</b><small id="upNext"></small>`,
  );
  const prompt = byId('right').querySelector<HTMLTextAreaElement>('[data-key="ai.brief"]');
  if (prompt) prompt.disabled = !d.automatic;
  const engine = p.model
    ? p.model.split('/').pop()
    : d.live && d.automatic && !d.ready
      ? 'AI · waiting for music'
      : d.map?.study ? 'Neural stems · browser score' : 'Browser analysis · no AI model';
  const job = d.audio.loading ? 'Loading audio' : d.job;
  const explain = d.audio.loading
    ? 'The previous score stays in place until the new input is ready.'
    : !d.hasFixtures
      ? 'Enable a fixture in Patch to generate a show.'
      : !d.live
        ? d.mapped
          ? d.arcStory
            ? 'Open Song arc to adjust individual cues, lock your favorites or draw a new light curve.'
            : 'The timeline follows your music. Generate a variation or keep this score to edit it.'
          : 'Measuring tempo, bass returns and section changes.'
        : d.ready
          ? 'Cues are recorded as the music plays. Keep them to edit your performance.'
          : 'Start the music to record your first cues.';
  updateHTML(
    'director-state',
    `<div class="engine ${job ? 'working' : 'ready'}">${icon(job ? 'Activity' : p.model ? 'Cpu' : 'Layers', 14)}${esc(job || engine)}</div><p>${explain}</p>${d.problem || d.scanIssue ? `<p class="warn">${esc(d.problem || d.scanIssue)}</p>` : ''}`,
  );
  for (const action of ['aiWrite', 'aiTake', 'refine', 'arc']) {
    const button = document.querySelector<HTMLButtonElement>('[data-act="' + action + '"]');
    if (button) button.disabled = d.pending || !d.ready;
  }
  const hit = document.querySelector<HTMLButtonElement>('[data-act="aiHit"]');
  if (hit) hit.disabled = d.audio.loading || (!d.live && !d.mapped);
  const ev = byId('evidence');
  ev.textContent = d.active.reason + (d.arcStory && d.cue.arc?.reason ? ' ' + d.cue.arc.reason : '');
  const lead = d.layers.find((x) => x.name.includes('·') || x.name === 'Hold the line');
  updateHTML(
    'leading',
    `<small>${lead ? (lead.target === 'all' ? 'Full rig' : groups[lead.target]) + ' · ' + effects[lead.effect] : ''}</small>`,
  );
  const timeline = d.live ? d.rows : d.moments;
  const tail = timeline.slice(-12);
  if (d.live) {
    updateHTML(
      'ruler',
      `<span>Live history ${d.synced ? '· Spotify clock' : '· input clock'}${d.replayCount ? ' · ' + d.replayCount + ' remembered hits' : ''}</span>`,
    );
    updateHTML(
      'score-clips',
      tail
        .map((m) => {
          const i = chapters.indexOf(m.scene);
          return `<button class="clip" data-act="aiScene:${i}" style="--ink:${ink(graded[i])}" title="${esc(m.reason)}"><span>${clock(m.time)}</span>${sceneNames[m.scene]}</button>`;
        })
        .join(''),
    );
    byId('score-clips').scrollLeft = byId('score-clips').scrollWidth;
    byId('head').hidden = true;
  } else {
    const step =
      [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 1200, 3600, 7200].find((x) => d.duration / x <= 9) ?? 7200;
    byId('ruler').style.setProperty('--step', (25 * step) / d.duration + '%');
    updateHTML(
      'ruler',
      Array.from(
        { length: Math.ceil(d.duration / step) },
        (_, i) => `<span style="left:${(i * step * 100) / d.duration}%">${clock(i * step)}</span>`,
      ).join(''),
    );
    updateHTML(
      'score-clips',
      timeline
        .map((m, i) => {
          const l = graded[chapters.indexOf(m.scene)];
          const w = (((timeline[i + 1]?.time ?? d.duration) - m.time) / d.duration) * 100;
          return `<button class="clip ${w < 2 ? 'hit-line' : ''}" data-act="aiSeek:${i}" style="--ink:${(d.cues[i]?.arc && arcColors(d.cues[i].arc!.palette)?.[1]) || ink(l)};width:${w}%" title="${clock(m.time, true)} · ${esc(m.reason)}">${sceneNames[m.scene]}</button>`;
        })
        .join(''),
    );
  }
  byId('score-clips')
    .querySelectorAll('button')
    .forEach((b, i) => b.classList.toggle('selected', i === (d.live ? tail.length - 1 : d.pointer)));
}
export function updateMeter(d: Director, a: AudioAnalysisFrame) {
  const status = byId('input-state');
  if (status && d.live) {
    let text = d.audio.inputStatus;
    if (!d.audio.playing) text += '. Press Play to reconnect.';
    else if (d.audio.source === 'system' && /Waiting|muted/.test(text))
      text += '. Play a song. If the meter stays flat, share again with audio enabled.';
    else if (d.audio.source === 'spotify' && /Waiting/.test(text))
      text +=
        '. Play music in Spotify Desktop on this PC. For the web player, choose PC audio and share the tab with audio.';
    if (status.textContent !== text) status.textContent = text;
  }
  const up = byId('upNext');
  if (up) {
    const next = d.map?.moments[d.pointer + 1];
    const beats = next ? Math.ceil(((next.time - d.seconds) * d.bpm) / 60) : 0;
    const label =
      next && !d.held && beats > 0 && beats <= 16
        ? sceneNames[next.scene] + ' in ' + beats + (beats === 1 ? ' beat' : ' beats')
        : '';
    if (up.textContent !== label) up.textContent = label;
  }
  const levels = d.live
    ? [d.listener.bass, d.listener.energy, a.buildTension]
    : [a.bass, a.overall, a.buildTension];
  levels.forEach((v, i) => {
    const b = byId('listen' + i);
    if (b) b.style.width = clamp(v) * 100 + '%';
  });
}
export function offerDirectorHandoff(
  d: Director, { kind, destination }: DirectorHandoff, connected: boolean,
  choose: (useDraft: boolean) => void,
) {
  const exporting = kind === 'export';
  const continuing = kind === 'continue';
  const unavailable = d.pending || !d.ready || (!exporting && connected);
  const reason = d.pending ? 'Scoring is still in progress. Stay in Director to finish.'
    : !d.ready ? 'Wait for the first cue to finish recording.'
    : connected && !exporting ? 'Disconnect output before keeping cues.' : '';
  const action = exporting ? 'Export draft copy' : continuing ? 'Keep cues & continue' : 'Keep cues & edit';
  const alternative = exporting ? 'Export current show' :
    kind === 'input' ? 'Replace draft with new music' : 'Discard draft & continue';
  const note = exporting
    ? 'Both copies leave the show unchanged. Audio stays on this device.'
    : continuing
      ? 'Keeping the draft replaces the current cues and opens ' + destination + '. You can undo the change.'
      : 'Keep the draft to edit it in Cues, or discard it to continue to ' + destination + '.';
  const count = (n: number) => n + (n === 1 ? ' cue' : ' cues');
  open(exporting ? 'Export show' : 'Keep the Director draft?',
    `<div id="director-handoff">
      <h3>${esc(d.track || d.audio.title)}</h3>
      <p>Draft · ${esc(d.concept.title)} · ${count(d.count)}${d.live ? ' so far' : ''}<br>Current show · ${esc(d.show.name)} · ${count(d.show.cues.length)}</p>
      <p>${esc(note)}${d.live ? ' Live recording continues while you decide.' : ''}</p>
      ${reason ? '<p role="status">' + reason + '</p>' : ''}
      ${btn('draftPrimary', exporting ? 'Download' : 'Layers', action, action, 'primary', unavailable ? 'disabled' : '')}
      ${btn('draftAlternative', exporting ? 'Download' : 'ArrowRight', alternative, alternative, 'box')}
      ${btn('close', 'ArrowLeft', 'Stay in Director')}
    </div>`);
  const panel = byId('director-handoff');
  for (const name of ['draftPrimary', 'draftAlternative']) {
    panel.querySelector<HTMLButtonElement>('[data-act=' + name + ']')!.onclick = (e) => {
      e.stopPropagation();
      choose(name === 'draftPrimary');
    };
  }
}
export function directorInfo() {
  return `<p>Choose Song arc to compare cues or Refine to review changes. Keep cues &amp; edit replaces your cue list. Select Edit look on a cue to change its layers. Undo restores the previous list. Export show lets you download a draft copy first.</p>
   <h3>Check rig fit</h3><p>For a timed score, choose a cue marked Limits and open Check rig fit. Inspect which fixtures can reproduce its layer controls before keeping the draft. This checks fixture mappings. Tracking, live overrides, equipment and venue clearance require separate review.</p>
   <h3>Music file</h3><p>Pick a song on this computer. Studio analyzes its rhythm, tone and energy, then generates timed cues. Generate show creates a new variation with the same musical timing. For a four-stem score, select Separate instruments in the local launcher or open a matching .music.json analysis. Audio stays on this device. Concert uses the lookahead setting. Stop scoring discards a pending result while local inference may finish in the background.</p>
   <h3>PC audio</h3><p>In desktop Chrome or Edge, choose a music tab and enable tab audio. For desktop apps on Windows, choose Entire Screen and enable system audio. Studio discards video immediately. Check the meters and adjust Input gain. Each musical change is detected as it happens. Pause ends sharing.</p>
   <h3>Direct the show</h3><p>Choose Hold a look to override the current cue. Follow restores automatic changes. Hit drop fires the accent immediately. For timed audio, use the colored blocks to jump to a section.</p>
   ${isLauncher() ? '<h3>Spotify Desktop</h3><p>Choose Spotify and play music in the Windows desktop app on this computer. Studio reads the frequency levels from Spotify. It does not start or stop Spotify playback. Keep cues and edit takes the performance into Song arc.</p><h3>AI connections</h3><p>Music files use a section design followed by individual cue scoring. Choose Sections only to skip that pass. The launcher defaults to LM Studio. AI connections can select a primary and fallback provider. Studio sends the selected model your brief, track label, musical measurements and fixture groups. Audio stays out of the prompt. While the model writes, the browser score keeps playing. With a Spotify clock, this session remembers detected and marked hits for the next play.</p>' : ''}`;
}
