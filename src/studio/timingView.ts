import { mtDock, mtSide } from './motorView';
import { canLimitZoom, hasMotor } from './fixtureRates';
import { icon, esc, pad, clock, opts, type Icon } from './ui';
import { roles, groups, type Show } from './model';
import { orders, available, lanes, inks, readRow, nameOf, inkOf, isLane, type Row } from './timingDesk';
import { cueDuration, detailLanes, type Window } from './transition';
import { presets, preset } from './timingPlan';
import { cameraAngles } from './gpu/camera';
import { colorBand, phraseTag } from './motionView';

const b = (id: string, text: string, glyph?: Icon, cls = '', hint = text) =>
  `<button id="${id}" type="button" class="${cls}" title="${esc(hint)}" aria-label="${esc(hint)}">${glyph ? icon(glyph, 15) : ''}${esc(text)}</button>`;
const select = (id: string, hint: string, options: Record<string, string>, value: string) =>
  `<select id="${id}" title="${hint}" aria-label="${hint}">${opts(options, value)}</select>`;
const num = (id: string, title: string, max = 120, min = 0, step = 'any') =>
  `<input id="${id}" aria-label="${title}" title="${title}" type="number" min="${min}" max="${max}" step="${step}">`;
export const fmt = (v: number) => String(+v.toFixed(4));
export const tiny = (v: number) => String(+v.toFixed(2));
export const easeNames = { linear: 'Linear', smooth: 'Smooth', in: 'Ease in', out: 'Ease out', hold: 'Hold' };
const hints = {
  classic: 'Restore a single linear crossfade and clear parts and individual timing',
  drift: 'Glide through color before reaching full intensity',
  sweep: 'Move first, then brighten from left to right',
  split: 'Bring both edges toward the middle',
  bloom: 'Open from the center and delay the sides and backline',
  chase: 'Carry a short accent down the fixture list',
  snap: 'Cut intensity and color at GO while the heads move',
  settle: 'Close in toward the center, dimming gently',
  score: 'Match the incoming musical section and phrase',
};
export function timingChanged(q: Show['cues'][number], other: Show['cues'][number]) {
  return q !== other && (q.fade !== other.fade ||
    JSON.stringify(q.transition) !== JSON.stringify(other.transition) ||
    JSON.stringify(q.marks) !== JSON.stringify(other.marks));
}
export function listRows(s: Show, i: number, source: Show) {
  return s.cues
    .map((q, j) => {
      const duration = cueDuration(q);
      const cut = duration === 0;
      const touched = timingChanged(q, source.cues[j]);
      const long = duration > available(s, j) + 1e-5;
      return `<button data-tcue="${j}" aria-pressed="${i === j}" title="${esc(q.name + ' · ' + q.notes)}" class="${long ? 'tm-long' : ''}">
 <small>${pad(j + 1)}</small><i style="background:${colorBand(q.layers[0])}"></i>
 <span><b>${esc(q.name)}</b><small>${clock(q.time, true)} · ${cut ? 'Cut' : tiny(duration) + ' s'}${q.transition && !cut ? ' · ' + presetLabel(q.transition) : ''}</small></span>${touched ? '<em aria-label="Edited"></em>' : long ? icon('Triangle', 13) : q.transition ? icon('AudioLines', 15) : ''}</button>`;
    })
    .join('');
}
export function timingView(s: Show, local: boolean, listen: boolean, title: string) {
  const cameras = {
    ...Object.fromEntries(cameraAngles.map((a, i) => [i, a.name])),
    plot: 'Elevation',
    plan: 'Top plot',
    pixels: 'Pixels',
  };
  const motors = s.fixtures.some((f) => f.enabled && (hasMotor(f) || canLimitZoom(f)));
  const demos = { ...presets, score: 'Score cue' };
  const phrase = s.cues.map((q, i) => [
    i,
    pad(i + 1) + '  ' + q.name + (phraseTag(q) ? ' · ' + phraseTag(q) : ''),
  ]);
  return `<div class="cm-head">
 <div class="cm-brand">${icon('Rows3', 20)}<strong>Cue timing</strong></div>
 <div class="cm-show">${esc(s.name)}</div><span class="cm-bpm">${tiny(s.bpm)} BPM</span>
 <div class="cm-flex"></div><small id="cm-tally"></small>
 ${b('cm-undo', '', 'Undo2', '', 'Undo timing edit') + b('cm-redo', '', 'Redo2', '', 'Redo timing edit') + b('cm-download', '', 'Download', '', 'Download draft show') + b('cm-save', 'Apply', 'Check', 'cm-main', 'Apply cue timing') + b('cm-close', '', 'X', '', 'Close timing editor')}
 </div>
 <div class="cm-bank"><div class="cm-subtitle"><b>Incoming cues</b><small>${s.cues.length} cues</small></div><div id="cm-rail"></div></div>
 <div class="cm-stage">
 <div class="cm-stage-bar"><div class="cm-segment">${b('cm-before', 'Original') + b('cm-after', 'Draft')}</div><div class="cm-flex"></div>${select('cm-camera', 'Camera', cameras, s.fixtures.length === 1 ? 'pixels' : '0')}</div>
 <div id="it-live" hidden><i></i><span></span><b></b></div>
 <div class="cm-caption"><small id="cm-playing"></small><strong id="cm-name"></strong><span class="cm-flex"></span><small id="tm-stamp"></small></div>
 </div>
 <div class="cm-transport">
 ${b('cm-prev', '', 'SkipBack', '', 'Previous cue') + b('cm-play', '', 'Pause', 'cm-play', 'Play or pause') + b('cm-next', '', 'SkipForward', '', 'Next cue')}
 <span id="cm-time"></span><input id="cm-scrub" aria-label="Seek transition" type="range" min="0" max="1" step=".0001">
 ${select('cm-scope', 'Rehearsal loop', { context: 'Transition', fade: 'Fade only', song: 'Full song' }, 'context')}
 ${listen ? b('cm-listen', '', 'VolumeX', '', 'Monitor ' + title) : ''}
 </div>
 <div class="cm-side">
 <div class="cm-title"><label>Incoming cue${select('tm-current', 'Incoming cue', Object.fromEntries(phrase), '0')}</label><div id="cm-description"></div></div>
 <div class="cm-tabs">${b('tm-look', 'Design', 'SlidersHorizontal') + b('tm-fx', 'Fixtures', 'Spotlight') + b('tm-parts', 'Parts', 'Layers') + b('tm-ai', local ? 'AI' : 'Direct', 'Sparkles') + b('tm-file', 'Share', 'FolderOpen')}</div>
 <div class="cm-scroll">
 ${mtSide}
 <div class="tm-common">
 <div class="tm-targets"><label>Edit${select('tm-batch', 'Which cues to change', { cue: 'This cue', section: 'Same section', phrase: 'Same phrase', range: 'Cue range', song: 'All cues' }, 'cue')}</label><span id="tm-count"></span></div>
 <div class="cm-pair" id="tm-range" hidden><label>First cue${num('tm-first', 'First cue', s.cues.length, 1, '1')}</label><label>Last cue${num('tm-last', 'Last cue', s.cues.length, 1, '1')}</label></div>
 <div class="cm-pair"><label>Base fade${num('tm-length', 'Base fade time', 480)}</label>
 <label>Units${select('tm-unit', 'Fade units', { seconds: 'Seconds', beats: 'Beats' }, 'seconds')}</label></div>
 <div class="tm-lengths">${['Cut', '1 beat', '2 beats', '4 beats', '8 beats'].map((v, n) => `<button type="button" data-beats="${n ? 2 ** (n - 1) : 0}">${v}</button>`).join('')}</div>
 <div role="status" id="tm-notice" hidden></div>
 </div>
 <div id="tm-look-panel">
 <div class="tm-preset-title"><b>Timing presets</b><small>Keep fade time</small></div>
 <div class="tm-presets">${Object.entries(demos)
   .map(
     ([id, title]) =>
       `<button data-preset="${id}" type="button" title="${hints[id as keyof typeof hints]}">${id === 'score' ? icon('Sparkles', 18) : glyph(id as keyof typeof presets)}${title}</button>`,
   )
   .join('')}</div>
 <p id="tm-hint"></p>
 <div class="cm-pair"><label>Wave order${select('tm-order', 'Wave order', orders, 'together')}</label><label>Stagger %${num('tm-amount', 'Stagger percentage', 90)}</label></div>
 <input aria-label="Stagger" id="tm-stagger" type="range" min="0" max="90" step=".5">
 <div id="tm-wave" aria-hidden="true">${Array.from({ length: 31 }, (_, i) => `<i data-col="${i}"></i>`).join('')}</div>
 <small id="tm-wave-label"></small>
 </div>
 <div id="tm-fx-panel" hidden>
 <div class="it-head"><b>Fixture selection</b><span id="it-count"></span></div>
 <div class="it-range"><input id="it-range" type="text" placeholder="1-6, 10" aria-label="Fixture numbers" autocomplete="off" spellcheck="false">${b('it-set', 'Select', undefined, 'cm-box', 'Select fixture numbers')}</div>
 ${select('it-group', 'Select fixtures by group', { manual: 'Choose a group…', timed: 'Timed in this cue', all: 'All fixtures', ...groups }, 'manual')}
 <div id="it-controls"><div class="it-head"><b id="it-lane"></b><small id="it-source"></small></div>
 <div id="it-map"><svg viewBox="0 0 300 92" preserveAspectRatio="none" aria-label="Timing of selected fixtures"></svg><i id="it-clock"></i></div>
 <div class="it-head"><small id="it-low"></small><small id="it-high"></small></div>
 <div class="it-rack">${b('it-back', '', 'SkipBack', 'cm-box', 'Previous selected fixture')}${select('it-focus', 'Show timings for a fixture', {}, '')}${b('it-next', '', 'SkipForward', 'cm-box', 'Next selected fixture')}</div>
 <small id="it-note"></small></div>
 <div class="it-buttons">${b('it-score', 'Score row', 'Sparkles', 'cm-box', 'Score this row from the song section for each selected cue') + b('it-match', 'Match row', undefined, 'cm-box', 'Match this row to the displayed fixture') + b('it-release', 'Clear row', 'RotateCcw', 'cm-box', 'Release individual timing for this row')}</div>
 <div class="it-fan"><div class="it-head"><b id="it-fan-title">Fan delay</b><output id="it-offset"></output></div>
 <input type="range" min="0" max="100" step="1" id="it-spread" value="45" aria-label="Last start percentage">
 <div class="it-range">${select('it-order', 'Fan direction', Object.fromEntries(Object.entries(orders).filter(([key]) => key !== 'together')), 'left') + b('it-fan', 'Fan row', undefined, 'cm-main', 'Fan this row over the full fade')}</div>
 <small id="it-fan-note"></small></div>
 ${b('it-clear', 'Clear selected fixture timing', 'RotateCcw', 'cm-box')}
 </div>
 <div id="tm-parts-panel" hidden>
 <div class="pt-actions">${b('pt-add', 'Add part', 'Plus', 'cm-box') + b('pt-score', 'Score parts', 'Sparkles', 'cm-box', 'Replace parts on the selected cues using the music')}</div>
 <small id="pt-empty">All parts start from one GO. Add one for a delayed color change or score parts from the music.</small>
 <div id="pt-edit" hidden>
 <div class="pt-name"><label>No.${num('pt-no', 'Part number', 99, 1, '1')}</label><label>Part name<input id="pt-name" maxlength="64" autocomplete="off"></label></div>
 <div class="cm-pair"><label><span id="pt-dt">Delay</span>${num('pt-delay', 'Part delay')}</label><label><span id="pt-ft">Fade</span>${num('pt-duration', 'Part duration')}</label></div>
 <div class="pt-time">${select('pt-ease', 'Part curve', easeNames, 'smooth')}<span id="pt-end"></span></div>
 <div class="pt-line"><b>Attributes</b><small id="pt-amount"></small></div>
 <div id="pt-keys">${detailLanes.map((k) => `<button data-pt-key="${k}" style="--tone:${inkOf(k)}" type="button">${nameOf(k)}</button>`).join('')}</div>
 <div class="pt-line"><label for="pt-range">Fixture numbers</label><small id="pt-count"></small></div>
 <input id="pt-range" type="text" autocomplete="off" placeholder="1-6, 10" spellcheck="false">
 <div class="pt-actions">${select('pt-group', 'Assign fixtures by group', { manual: 'Choose group…', all: 'All fixtures', picked: 'Fixture selection', ...groups }, 'manual') + b('pt-open', 'Fine timing', 'Spotlight', 'cm-box', 'Edit this part’s individual fixtures')}</div>
 <small id="pt-help"></small>
 ${b('pt-release', 'Clear fine timing', 'RotateCcw', 'cm-box', 'Remove individual windows only for the fixtures and attributes in this part')}
 <div class="pt-actions">${b('pt-split', 'Split bank', 'Layers', 'cm-box', 'Move the second half of these fixtures into a new part') + b('pt-delete', 'Remove', 'Trash2', 'cm-box', 'Remove this part from the selected cues')}</div>
 </div>
 <small id="pt-score-help">Score parts replaces the parts on each selected cue. Individual edits stay inside their assigned parts.</small>
 </div>
 <div id="tm-ai-panel" hidden>
 <label>Direction<textarea rows="2" id="tm-brief" placeholder="Move first, then bring up intensity over two seconds." maxlength="1550"></textarea></label>
 ${b('tm-ask', local ? 'Draft with AI' : 'Draft commands', 'Sparkles', 'cm-ai-button')}
 ${motors ? '<small>Try “Check motors across the whole show” or “Fit zoom timing in cues 3–5”. Review the simulation before adding changes. These requests run locally.</small>' : ''}
 ${local ? '<small>Model input · direction, section, tempo, cue count, timing, part names and fixture numbers</small>' : '<small>Built-in phrases work offline. Try “Delay color until 60 percent, snap the beam at 75 percent”. Freeform AI runs in the local launcher.</small>'}
 <p id="tm-feedback" role="status" hidden></p>
 <div class="cm-action">${b('tm-move', 'Move first', undefined, 'cm-box') + b('tm-rise', 'Build', undefined, 'cm-box') + b('tm-fan', 'Fan out', undefined, 'cm-box')}</div>
 <div class="it-request"><small id="it-request-label"></small>${b('it-example', 'Use selection', undefined, 'cm-box', 'Draft a fixture command for the selection')}</div>
 ${b('pt-example', 'Retime a part', 'Layers', 'cm-box', 'Prepare a part timing example for the current cue')}
 <label>Timing commands<textarea id="tm-lines" rows="5" spellcheck="false" placeholder="fade 4 beats&#10;wave left 40&#10;lane up 50 100 smooth"></textarea></label>
 ${b('tm-run', 'Preview on selection', 'Play', 'cm-main')}
 ${motors ? b('tm-rehearse', 'Check draft motor timing', 'Gauge', 'cm-box') : ''}
 <details><summary>Command reference</summary><p>Place preset first to replace timing. Use classic, drift, sweep, split, bloom, chase, snap, settle or score. Omit it to keep other lanes.</p><p>fade 4 beats or fade 2 seconds. wave left 40 starts on the left with 40% stagger. Orders include ${Object.keys(orders).join(', ')}.</p>
 <p>fixture 1-6 iris 20 70 smooth runs the iris from 20% to 70% of the entire fade. Enter seconds or beats as 0.1s 0.4s or 0b 1b. Use up, down, color, position, beam, pan, tilt, zoom, iris, frost, framing or gobo. Use fixture 2 pan clear to release pan, or fixture 2 all clear to release every row. Use fixture 1-6 pan score for musical timing. For a wave, fixture 1-6 pan fan left 45 spreads starts across 45% of the fade. Individual windows use the assigned part’s duration when present. Classic clears parts and individual timing.</p>
 <p>part 1 1-6 pan,tilt 0.5s 4s smooth name Cross stage creates or replaces part 1. Use a group or all in place of fixture numbers. Each fixture attribute can belong to only one part. Use part 1 time 1s 3s to change its delay and duration. Use part 1 clear to remove it. Use part score to replace parts using the music.</p>
 <p>lane position 0 60 smooth sets the start and end percentages. Lanes are up, down, color, position and beam. Use linear, smooth, in, out or hold. group wings 20 90 sets the span for a group. Groups include ${roles.join(', ')}.</p></details>
 </div>
 <div id="tm-file-panel" hidden>
 <h3>Reuse a transition</h3>
 <p>Copy the current cue’s fade, stagger, groups, parts, lanes and individual windows. Parts and individual windows require the same fixture IDs. Paste onto the selected cues. Pasting keeps the duration in seconds.</p>
 <div class="cm-action">${b('tm-copy', 'Copy', 'Copy', 'cm-box') + b('tm-paste', 'Paste', 'Layers', 'cm-box')}</div>
 ${b('tm-export', 'Save timing file', 'Download', 'cm-box') + b('tm-import', 'Open timing file', 'FolderOpen', 'cm-box')}<input hidden id="tm-upload" type="file" accept=".json">
 <p id="tm-clipboard"></p>
 <h3>Crew paperwork</h3><p>Export the full draft with the top download button. The timing sheet lists delay bounds in seconds for each active group with separate rows for individual overrides.</p>
 ${b('tm-csv', 'Timing sheet · CSV', 'FileText', 'cm-box')}
 </div></div></div>
 <div class="cm-dock tm-dock">
 <div class="tm-modes"><div class="cm-segment">${b('tm-attributes', 'Attributes') + b('tm-groups', 'Groups') + b('tm-individual', 'Fixtures') + b('tm-parallel', 'Parts') + b('tm-trace', 'Inspect') + b('tm-travel', 'Motors', undefined, '', 'Check motor arrivals across the draft')}</div><div id="it-bank-wrap" hidden>${select('it-bank', 'Fixture timing lanes', { levels: 'Main', position: 'Position', optics: 'Beam' }, 'levels')}<span id="it-id"></span></div><span id="tm-elapsed"></span><span class="cm-flex"></span>
 <span id="tm-reading" hidden></span><label hidden>Units${select('tm-measure', 'Inspect units', { seconds: 'Sec', beats: 'Beats', percent: '%' }, 'seconds')}</label>
 <label>Snap${select('tm-snap', 'Snap when dragging', { '0': 'Free', '.01': '1%', '.05': '5%', '.1': '10%', quarter: '¼ beat', beat: '1 beat' }, '.05')}</label>
 </div>
 ${mtDock}
 <div id="pt-chart" hidden><div id="pt-axis"><div id="pt-scale"></div><i id="pt-hand"></i><i id="pt-limit" hidden></i></div><div id="pt-rows"></div></div>
 <div id="pt-foot" hidden><b id="pt-tag"></b><span id="pt-summary"></span><span class="cm-flex"></span>${b('pt-seek', 'Start', 'SkipBack', 'cm-box', 'Seek to part start') + b('pt-finish', 'End', 'SkipForward', 'cm-box', 'Seek to part end')}</div>
 <div class="tm-schedule" id="tm-schedule"><div id="tm-axis"><div id="tm-scale"></div><i id="tm-hand"></i></div><div id="tm-rows"></div></div>
 <div class="tm-exact" id="tm-fields"><b id="tm-label"></b>
 <label>Start${num('tm-start', 'Start', 480)}</label><label>End${num('tm-end', 'End', 480)}</label>
 ${select('tm-display', 'Lane units', { percent: '%', seconds: 'Sec', beats: 'Beats' }, 'percent') + select('tm-ease', 'Timing curve', easeNames, 'linear') + b('tm-reset', '', 'RotateCcw', 'cm-box', 'Reset this row')}
 <span id="tm-span"></span>
 </div>
 <div class="tm-exact" id="tm-inspect" hidden><label id="tm-focus">Fixture<select id="tm-fixture" aria-label="Inspect fixture"></select></label>
 <label id="tm-cell">Pixel${num('tm-pixel', 'Pixel number', 250000, 1, '1')}</label><span id="tm-path"></span>${b('it-edit', 'Edit', undefined, 'cm-box', 'Edit this fixture')}</div>
 </div>
 <div class="cm-status"><span id="cm-status" role="status"></span><small>${esc(title)} · Preview</small></div>`;
}
function glyph(id: keyof typeof presets) {
  const t = preset(id);
  return `<svg width="54" height="17" viewBox="0 0 54 17" aria-hidden="true">${(
    ['position', 'color', 'up'] as const
  )
    .map((k, n) => {
      const w = readRow(t, k);
      return `<rect x="${2 + 48 * w.start}" y="${1 + 6 * n}" width="${Math.max(2, 48 * (w.end - w.start))}" height="3" rx="1.5" fill="${inks[k]}"/>`;
    })
    .join('')}</svg>`;
}
type Plan = Show['cues'][number]['transition'];
const signature = (t: Plan) =>
  JSON.stringify([
    t?.order ?? 'together',
    t?.stagger ?? 0,
    ...[...lanes, ...roles].map((k) => readRow(t, k)),
  ]);
const matches = new Map(
  (Object.keys(presets) as (keyof typeof presets)[]).map((k) => [signature(preset(k)), k]),
);
export const identify = (t: Plan) => matches.get(signature(t));
function presetLabel(t: Plan) {
  const id = identify(t);
  if (t?.parts) return t.parts.length + (t.parts.length === 1 ? ' part' : ' parts');
  if (t?.individual) return Object.keys(t.individual).length + ' timed';
  return id ? presets[id] : 'Custom';
}
export const helpFor = (id: keyof typeof hints | undefined) =>
  id ? hints[id] + '.' : 'Custom timing. Edit individual bars or choose a preset to replace the windows.';
export function drawSpan(el: HTMLElement, w: Window) {
  const m = (w.start + w.end) * 50;
  const tone = w.ease === 'hold' || w.end === w.start;
  const left = 100 * w.start,
    right = 100 * w.end;
  el.style.setProperty('--a', String(left) + '%');
  el.style.setProperty('--b', String(right) + '%');
  el.style.setProperty('--mid', m + '%');
  el.classList.toggle('tm-short', right - left < 4);
  el.classList.toggle('tm-zero', left === right);
  const svg = el.querySelector('path')!;
  const path = tone
    ? 'M0 14H100V2'
    : w.ease === 'linear'
      ? 'M0 14L100 2'
      : w.ease === 'smooth'
        ? 'M0 14C33.3 14 66.7 2 100 2'
        : w.ease === 'in'
          ? 'M0 14Q50 14 100 2'
          : 'M0 14Q50 2 100 2';
  svg.setAttribute('d', path);
}
export function rowView(k: Row, count: number) {
  return `<div class="tm-row" data-row="${k}" style="--tone:${inkOf(k)}">
 <button type="button" class="tm-name" data-choose="${k}" title="${nameOf(k)}"><i></i>${nameOf(k)}${!isLane(k) ? '<small>' + count + '</small>' : ''}</button>
 <div class="tm-track"><div class="tm-bar" data-side="move"><svg viewBox="0 0 100 16" preserveAspectRatio="none" aria-hidden="true"><path fill="none" vector-effect="non-scaling-stroke" stroke-width="1.4" stroke="currentColor"/></svg></div>
 <i data-side="start"></i><i data-side="end"></i></div>
 <small class="tm-value"></small></div>`;
}
