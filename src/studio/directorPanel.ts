import { Director } from './director';
import { isLauncher } from './audio';
import { schemes } from './harmony';
import { byId, icon, btn, esc, field, select, range, clock } from './ui';
import { sceneNames, chapters, styles, grade, type Look } from './score';
import { clamp, groups, effects } from './model';
import type { AudioAnalysisFrame } from '../types';
import type { Scene } from './songScan';
const ink = (look: Look) => look.colors[1];
function stripe(look: Look) {
  return look.effect === 'rainbow'
    ? 'linear-gradient(107deg,#ff566a,#ffca44,#a7ff48,#04f4cd,#718bff,#de4cff)'
    : 'linear-gradient(107deg,' + look.colors.join(',') + ')';
}

export function board(d: Director) {
  byId('left').innerHTML =
    `<div class="bar"><h2>${icon('Sparkles')}Show story</h2>${btn('aiInfo', 'CircleHelp', '', 'How the director works')}</div>
  <div class="song-input">${btn('loadAudio', 'FileMusic', 'Music file', 'Choose a music file', 'box')}${btn('source:system', 'Monitor', 'PC audio', 'Share PC audio or tab audio', 'box')}</div>
  <div id="concept"></div>
  <div class="take">${btn('aiTake', 'Layers', 'Keep these cues', 'Keep these cues', 'box')}</div>
  <div class="take">${btn('refine', 'Sparkles', 'Refine & keep', 'Refine lighting', 'box')}</div>
  <div id="looks"></div>`;
  byId('right').innerHTML =
    `<div class="bar"><h2>${icon('SlidersHorizontal')}Direction</h2>${btn('aiInfo', 'CircleHelp', '', 'About Show Director')}</div>
    <section class="props score-settings">
      ${isLauncher() ? `<div class="dir-mode">${select('ai.quality', { quick: 'Quick · Qwen 2.5', deep: 'Detailed · Inkling', offline: 'Browser · no model' }, d.direction.quality, 'Local design model')}</div>` : ''}
      ${field('Art direction', select('ai.style', styles, d.direction.style, 'Art direction'))}
      ${
        isLauncher()
          ? `<label class="field"><span>Creative brief</span>
      <textarea data-key="ai.brief" rows="3" maxlength="1000" placeholder="Start in deep blue. Save the gold for the last drop." aria-label="Creative brief">${esc(d.brief)}</textarea></label>`
          : ''
      }
      ${btn('aiWrite', 'Sparkles', 'Generate show', 'Generate show', 'primary')}
      <div id="director-state" role="status"></div>
      <div class="grade">
      ${field('Harmony', select('ai.rule', { auto: 'Original', ...schemes }, d.direction.rule, 'Color harmony'))}
      ${field('Spectrum', select('ai.rainbow', { story: 'Follow story', peaks: 'Rainbow peaks', finale: 'Finale only', none: 'Palette only' }, d.direction.rainbow, 'Spectrum'))}</div>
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
  refreshBoard(d);
}
function updateHTML(id: string, data: string) {
  const el = byId(id);
  if (el && el.dataset.content !== data) {
    el.innerHTML = data;
    el.dataset.content = data;
  }
}
export function refreshBoard(d: Director) {
  if (!byId('concept')) return;
  const p = d.concept;
  updateHTML(
    'concept',
    `<small class="source-label">${icon(d.audio.source === 'spotify' ? 'Radio' : 'Music2', 13)}<span title="${esc(d.track)}">${esc(d.track)}</span></small>
    <h2>${esc(p.title)}</h2><p>${esc(p.story)}</p>
    <div class="score-count">${icon('Layers', 13)}${d.count ? `${d.count} cue${d.count === 1 ? '' : 's'} · ${d.live ? 'Live history' : d.scanIssue ? 'Waveform' : Math.round(d.bpm) + ' BPM'}` : d.live ? 'Waiting for music' : 'Analyzing music'}</div>`,
  );
  const graded = d.looks.map((look) => grade(look, d.direction));
  updateHTML(
    'looks',
    graded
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
    .forEach((b, i) => b.classList.toggle('now', p.looks[i].scene === d.active.scene));
  const l = grade(d.look, d.direction);
  updateHTML(
    'onAir',
    `<i style="background:${stripe(l)}"></i><span>${d.held ? 'Held' : sceneNames[l.scene]}</span><b>${esc(l.name)}</b><small id="upNext"></small>`,
  );
  const prompt = byId('right').querySelector<HTMLTextAreaElement>('[data-key="ai.brief"]');
  if (prompt) prompt.disabled = !d.automatic;
  const engine = p.model ? p.model.split('/').pop() : 'Browser analysis · no AI model';
  const job = d.audio.loading ? 'Loading audio' : d.job;
  const explain = d.audio.loading
    ? 'The previous score stays in place until the new input is ready.'
    : !d.hasFixtures
      ? 'Enable a fixture in Patch to generate a show.'
      : !d.live
        ? d.mapped
          ? 'The timeline follows your music. Generate a variation or keep this score to edit it.'
          : 'Measuring tempo, bass returns and section changes.'
        : d.ready
          ? 'Cues are recorded as the music plays. Keep them to edit your performance.'
          : 'Start the music to record your first cues.';
  updateHTML(
    'director-state',
    `<div class="engine ${job ? 'working' : 'ready'}">${icon(job ? 'Activity' : p.model ? 'Cpu' : 'Layers', 14)}${esc(job || engine)}</div><p>${explain}</p>${d.problem || d.scanIssue ? `<p class="warn">${esc(d.problem || d.scanIssue)}</p>` : ''}`,
  );
  for (const action of ['aiWrite', 'aiTake', 'refine']) {
    const button = document.querySelector<HTMLButtonElement>('[data-act="' + action + '"]');
    if (button) button.disabled = d.pending || !d.ready;
  }
  const hit = document.querySelector<HTMLButtonElement>('[data-act="aiHit"]');
  if (hit) hit.disabled = d.audio.loading || (!d.live && !d.mapped);
  const ev = byId('evidence');
  ev.textContent = d.active.reason;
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
          return `<button class="clip ${w < 2 ? 'hit-line' : ''}" data-act="aiSeek:${i}" style="--ink:${ink(l)};width:${w}%" title="${clock(m.time, true)} · ${esc(m.reason)}">${sceneNames[m.scene]}</button>`;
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
export function directorInfo() {
  return `<p>Show Director runs while this workspace is open. Choose Keep these cues to edit your generated show before changing workspaces.</p>
   <h3>Music file</h3><p>Pick a song on this computer. Studio analyzes its rhythm, tone and energy, then generates timed cues. Generate show creates a new variation with the same musical timing. Browser analysis uses no AI model and keeps the audio on this device.</p>
   <h3>PC audio</h3><p>In desktop Chrome or Edge, choose a music tab and enable tab audio. For desktop apps on Windows, choose Entire Screen and enable system audio. Studio discards video immediately. Check the meters and adjust Input gain. Each musical change is detected as it happens. Pause ends sharing.</p>
   <h3>Direct the show</h3><p>Choose a look to hold it. Follow restores automatic changes. Hit drop fires the accent immediately. For timed audio, use the colored blocks to jump to a section.</p>
   ${isLauncher() ? '<h3>Local model</h3><p>The Windows launcher talks to LM Studio on this computer. It sends the local model your brief, track label, musical measurements and fixture groups. Audio stays out of the prompt. While the model writes, the browser score keeps playing. With a Spotify clock, this session remembers detected and marked hits for the next play.</p>' : ''}`;
}
