import { icon, esc, opts, type Icon } from './ui';
import { cameraAngles } from './gpu/camera';
import { colorNames, sequences } from './referenceColor';
import { schemes } from './harmony';
import { views } from './referenceTrack';
import { films } from './referenceStudies';
import { curves, directions, styles } from './referenceScore';
import { hasMotor } from './fixtureRates';
import type { Show } from './model';

const b = (id: string, text: string, glyph?: Icon, cls = '', hint = text) =>
  `<button type="button" id="${id}" title="${esc(hint)}" aria-label="${esc(hint)}" class="${cls}">${glyph ? icon(glyph, 15) : ''}${text}</button>`;
const pick = (id: string, label: string, choices: Record<string, string>, initial = '0') =>
  `<select id="${id}" title="${label}" aria-label="${label}">${opts(choices, initial)}</select>`;
const num = (id: string, title: string, min = 0, max = 86400, v = min, step = 'any') =>
  `<label>${title}<input id="rf-${id}" type="number" value="${v}" min="${min}" max="${max}" step="${step}" required></label>`;
const file = (id: string, accept: string) => `<input id="rf-${id}" hidden type="file" accept="${accept}">`;
export function refView(show: Show, ai: boolean) {
  const filmOptions = Object.fromEntries(Object.entries(films).map(([key, d]) => [key, d.name]));
  const fixtureCount = show.fixtures.length + (show.fixtures.length === 1 ? ' fixture' : ' fixtures');
  const suffix = ' · ' + fixtureCount;
  const title = show.name.endsWith(suffix) ? show.name.slice(0, -suffix.length) : show.name;
  const cameras = Object.fromEntries(cameraAngles.map((a, i) => [i, a.name]));
  return `<div class="cm-head">
 <div class="cm-brand">${icon('Layers', 20)}<strong>Reference studio</strong></div>
 <div class="cm-show">${esc(title)}</div><span class="cm-bpm">${fixtureCount}</span>
 <div class="cm-flex"></div>
 ${b('cm-undo', '', 'Undo2', '', 'Undo score edit') + b('cm-redo', '', 'Redo2', '', 'Redo score edit') + b('cm-download', '', 'Download', '', 'Download draft show') + b('cm-save', 'Apply', 'Check', 'cm-main', 'Apply to project') + b('cm-close', '', 'X', '', 'Close Reference studio')}
 </div>
 <div class="cm-bank"><div class="cm-subtitle"><b>Key frames</b><small id="rf-count"></small></div><div id="cm-rail"></div>
 <div class="rf-source">${b('rf-open', 'Open footage', 'FolderOpen', 'cm-box')}<small>Local video or still</small></div></div>
 <div class="cm-stage">
 <div class="cm-stage-bar"><div class="cm-segment">${b('cm-before', 'Original') + b('cm-after', 'Draft') + b('rf-try', 'Proposal', undefined, '', 'See the checked proposals on stage')}</div><div class="cm-flex"></div>${pick('cm-camera', 'Camera', cameras)}</div>
 <div class="cm-caption"><small id="cm-playing"></small><strong id="cm-name"></strong><span class="cm-flex"></span><small id="rf-focus"></small></div>
 </div>
 <div class="cm-transport">
 ${b('cm-prev', '', 'SkipBack', '', 'Previous frame') + b('cm-play', '', 'Play', 'cm-play', 'Play or pause passage') + b('cm-next', '', 'SkipForward', '', 'Next frame')}
 <span id="cm-time"></span><input id="cm-scrub" aria-label="Seek show passage" type="range" min="0" max="1" step=".00001">
 ${b('rf-locate', 'Locate', 'Spotlight', 'cm-box', 'Return to selected sample')}
 </div>
 <div class="cm-side">
 <div class="cm-title"><label>Reference${pick('rf-study', 'Study', { ...filmOptions, local: 'Open local file…' }, 'cabin')}</label><div id="cm-description"></div></div>
 <div class="cm-tabs">${b('rf-look', 'Look') + b('rf-fades', 'Fades') + b('rf-music', 'Music') + b('rf-motors', 'Travel') + b('rf-input', 'Source') + b('rf-ai', ai ? 'AI' : 'Direct', 'Sparkles') + b('rf-file', 'Score')}</div>
 <div class="cm-scroll">
 <div id="rf-visual">
 <div class="rf-pair"><b id="rf-label"></b><a target="_blank" rel="noreferrer" id="rf-link">Watch ↗</a></div>
 <div id="rf-frame"><div id="rf-map" aria-label="Distribution of measured light"></div><div id="rf-movie" hidden></div><i id="rf-crop" hidden></i></div>
 <div class="rf-pair"><small id="rf-stamp"></small><small id="rf-change"></small></div></div>
 <div id="rf-look-view">
 <div class="rf-pair"><b>Lighting cue</b>${b('rf-lock', 'Lock', undefined, 'cm-box', 'Protect this frame from automated changes')}</div>
 <label class="rf-check"><input type="checkbox" id="rf-cut">Camera cut into this frame</label>
 <label>Name<input id="rf-name" maxlength="80" autocomplete="off"></label>
 <label>Gesture${pick('rf-style', 'Gesture', styles, 'hold')}</label>
 <div class="rf-palette">${['Body', 'Contrast', 'Accent'].map((k, i) => `<label>${k}<input type="color" id="rf-color${i}"></label>`).join('')}</div>
 <div class="rf-grid">${num('gain', 'Intensity ×', 0, 2, 1) + num('zoom', 'Zoom °', 2, 60, 15) + num('travel', 'Travel %', 0, 100) + num('fade', 'Fade in (s)', 0, 10) + num('contrast', 'Map contrast', 0, 3, 1)}</div>
 <div class="rf-grid" id="rf-shape">
 <label>Curve${pick('rf-curve', 'Fade curve', curves, 'linear')}</label>
 <label>Direction${pick('rf-wave', 'Fade direction', directions, 'together')}</label>
 ${num('stagger', 'Stagger %', 0, 90, 35)}
 ${b('rf-run-fade', 'Play fade', 'Play', 'cm-box')}
 </div>
 <small id="rf-arrival"></small>
 <p id="rf-reason"></p>
 <div class="rf-grid">${b('rf-reset', 'Reinterpret', 'RotateCcw', 'cm-box') + b('rf-remove', 'Remove', 'Trash2', 'cm-box')}</div>
 </div>
 <div id="rf-fades-view" hidden>
 <div class="rf-pair"><b>Between cues</b><small id="rf-pos"></small></div>
 <div id="rf-graph" aria-hidden="true"></div>
 <div class="rf-pair rf-step">${b('rf-earlier', '', 'SkipBack', 'cm-box', 'Previous sample')}<input id="rf-point" type="range" min="0" step="1" aria-label="Reference sample">${b('rf-later', '', 'SkipForward', 'cm-box', 'Next sample')}</div>
 <b id="rf-sample"></b>
 <div class="rf-pair">${pick('rf-view', 'Camera view', views, 'stage')}${b('rf-add-key', 'Make key frame', undefined, 'cm-box')}</div>
 <label class="rf-check"><input type="checkbox" id="rf-boundary">Camera change into sample</label>
 <small id="rf-event"></small>
 <div class="rf-grid">${b('rf-audit', 'Check fades', 'Gauge', 'cm-box') + b('rf-fit-fades', 'Fit fades', 'SlidersHorizontal', 'cm-main')}</div>
 <div id="rf-comparison" hidden>
 <small id="rf-total"></small><strong id="rf-evolution"></strong>
 <small>Original → draft → fitted</small>
 <p id="rf-updates"></p>
 <div class="rf-pair"><b id="rf-here"></b>${b('rf-worst', 'Largest miss', undefined, 'cm-box')}</div>
 </div>
 <p id="rf-counts"></p>
 <small>White ticks mark key frames. Amber marks camera changes. Check up to 60 samples. Fit tests timing and curves only within a continuous stage view between unlocked looks.</small>
 </div>
 <div id="rf-music-view" hidden>
 <div class="rf-pair"><b id="rf-track-title"></b>${b('rf-listen', 'Listen', 'VolumeX', 'cm-box', 'Monitor the song in Reference studio')}</div>
 <div class="rf-grid">${b('rf-scan-song', 'Scan song', 'Gauge', 'cm-box') + b('rf-auto-song', 'Auto align', 'Sparkles', 'cm-box', 'Match strong musical events to unlocked looks')}</div>
 <div id="rf-song-graph" hidden><canvas id="rf-envelope" aria-hidden="true"></canvas><i id="rf-song-window"></i><div id="rf-song-bars"></div><i id="rf-songhead"></i></div>
 <small id="rf-song-summary"></small>
 <label>Song event${pick('rf-landmark', 'Song event', {})}</label>
 <small id="rf-music-note"></small>
 <div class="rf-grid">${num('event-time', 'Show time (s)', 0, show.duration)}<label>Marker${pick('rf-event-kind', 'Marker type', {})}</label>
 ${b('rf-grid-beat', 'Snap to beat', undefined, 'cm-box') + b('rf-hear-hit', 'Play around', 'Play', 'cm-box', 'Preview two seconds on each side of the marker')}</div>
 <label>Look to land here${pick('rf-land-look', 'Look to align', {})}</label>
 <small id="rf-music-delta"></small>
 ${b('rf-move-pass', 'Move passage here', undefined, 'cm-box')}
 <div class="rf-grid">${b('rf-align', 'Align look', 'Check', 'cm-main') + b('rf-release', 'Remove marker', undefined, 'cm-box')}</div>
 <div id="rf-song-links"></div>
 <small>Unlocked looks stretch between markers. Fades finish on the marker. Theatre cues still wait for GO. Try “Gold on the drop” in ${ai ? 'AI' : 'Direct'} → Color.</small>
 </div>
 <div id="rf-motors-view" hidden>
 <div class="rf-pair"><b>Motor rehearsal</b><span class="cm-flex"></span>${b('rf-speaker', '', 'VolumeX', 'cm-box', 'Listen during Play move') + b('rf-travel-csv', 'CSV', 'Download', 'cm-box', 'Download all fixture checks')}</div>
 <small id="rf-travel-status">Check pan and tilt on the main timeline. The opening look sets the starting pose.</small>
 <div class="rf-grid">${b('rf-check-travel', 'Check travel', 'Gauge', 'cm-box') + b('rf-play-travel', 'Play move', 'Play', 'cm-box')}</div>
 <div id="rf-travel-stat"></div>
 <div class="rf-grid" id="rf-travel-actions"><label>Fit scope${pick('rf-travel-scope', 'Travel scope', { all: 'All looks', here: 'This look', drops: 'Drops' }, 'all')}</label>
 ${b('rf-propose-travel', 'Fit moves', 'SlidersHorizontal', 'cm-main')}</div>
 <div id="rf-travel-choice" hidden>
 <small id="rf-travel-note"></small>
 <div class="rf-grid">${b('rf-keep-travel', 'Keep moves', 'Check', 'cm-main') + b('rf-drop-travel', 'Discard', undefined, 'cm-box')}</div>
 </div>
 <div class="rf-pair"><b id="rf-travel-name"></b><small id="rf-travel-at"></small></div>
 <small id="rf-travel-go"></small>
 <div class="rf-grid" id="rf-manual-move">${num('motor-time', 'Move (s)', 0.01, 120, 1) + num('motor-settle', 'Settle (s)', 0, 60, 0.4)}
 ${b('rf-put-motor', 'Set move', undefined, 'cm-box') + b('rf-free-motor', 'Use fade', undefined, 'cm-box')}</div>
 <small>Pan and tilt can move in view. Color and intensity keep their original timing. Use Move in black for dark changes.</small>
 <div id="rf-travel-list"></div>
 <small>Estimates use entered fixture rates or 155°/s pan and 115°/s tilt. The simulated drive runs separately. Verify on the rig.</small>
 </div>
 <div id="rf-input-view" hidden>
 ${b('rf-upload', 'Open video or image', 'FolderOpen', 'cm-box') + file('media', 'video/*,image/png,image/jpeg,image/webp,image/avif,image/bmp')}
 <p id="rf-detail"></p>
 <div id="rf-room-box" hidden>${num('room', 'Venue ambient light · %', 0, 100, 100)}<small>WebGL preview setting for this device. Set the background once for both renders. Default 100%.</small></div>
 <a id="rf-study-data" target="_blank" rel="noreferrer" href="./reference-review.html">View all 42 comparisons ↗</a>
 <div id="rf-settings" hidden>
 <div class="rf-grid">${num('from', 'Clip in (s)') + num('to', 'Clip out (s)') + num('rate', 'Samples / s', 0.01, 60, 2) + num('max', 'Max looks', 1, 16, 8, '1')}</div>
 <b>Stage crop · %</b>
 <div class="rf-grid">${num('left', 'Left', 0, 99) + num('top', 'Top', 0, 99) + num('width', 'Width', 1, 100, 100) + num('height', 'Height', 1, 100, 100)}</div>
 <label class="rf-check"><input type="checkbox" checked id="rf-cuts">Avoid likely camera cuts</label>
 <div class="rf-grid">${b('rf-scan', 'Scan', 'AudioWaveform', 'cm-main') + b('rf-pin', 'Pin frame', 'Plus', 'cm-box', 'Add the visible frame to the score')}</div>
 </div>
 <p>Frames stay in your browser. A crop can exclude a screen, audience or letterbox. Screen content, camera angle and exposure can change the reading. Review possible cuts before applying.</p>
 </div>
 <div id="rf-ai-view" hidden>
 <div class="rf-modes" role="group" aria-label="Edit controls">
 ${b('rf-motion-mode', 'Light & motion') + b('rf-color-mode', 'Color', 'Paintbrush')}</div>
 <div class="rf-pair"><b>Looks</b><span class="cm-flex"></span>${b('rf-current', 'Current', undefined, 'cm-box') + b('rf-all', 'All', undefined, 'cm-box')}</div>
 <div class="rf-grid"><label>From<select id="rf-first"></select></label><label>Through<select id="rf-last"></select></label></div>
 <small id="rf-scope"></small>
 <div id="rf-motion-tools" class="rf-tools">
 <label ${ai ? '' : 'hidden'}>Direction<textarea id="rf-brief" maxlength="1000" rows="3" placeholder="Use a tighter fan at the peak. Hold the first and last looks."></textarea></label>
 <div class="rf-grid">${b('rf-still', 'Reduce motion', undefined, 'cm-box') + b('rf-wide', 'Tighter beams', undefined, 'cm-box')}</div>
 ${b('rf-score-drops', 'Stage the drop', 'Sparkles', 'cm-box', 'Preview a pickup, bass return and release on existing looks')}
 ${b('rf-direct', ai ? 'Ask AI to revise' : 'Interpret frames', 'Sparkles', 'cm-main')}
 </div>
 <div id="rf-color-tools" class="rf-tools" hidden>
 ${ai ? `<label>Color direction<textarea id="rf-color-brief" maxlength="1000" rows="3" placeholder="Open in midnight blue, build to gold at the brightest look, then return to blue."></textarea></label>${b('rf-color-ai', 'Ask AI for colors', 'Sparkles', 'cm-main')}` : ''}
 <label>${ai ? 'Or choose a palette' : 'Color progression'}<select id="rf-recipe">
 <optgroup label="Sequences">${opts(sequences, 'rise')}</optgroup>
 <optgroup label="Build from a hue">${opts(Object.fromEntries(Object.entries(schemes).map(([k, v]) => ['harmony-' + k, v])), '')}</optgroup>
 <optgroup label="Palettes"><option value="custom">Custom palette</option>${opts(Object.fromEntries(Object.entries(colorNames).filter(([k]) => k !== 'keep' && k !== 'rainbow')), '')}</optgroup></select></label>
 <div class="rf-palette" id="rf-custom" hidden>${['Base', 'Contrast', 'Accent'].map((label, i) => `<label>${label}<input type="color" id="rf-custom-${i}" value="${['#415fff', '#ff684f', '#ffe18e'][i]}"></label>`).join('')}</div>
 <div id="rf-spectrum" aria-hidden="true"></div>
 <small id="rf-recipe-note"></small>
 ${b('rf-color-plan', 'Review colors', 'Paintbrush', ai ? 'cm-box' : 'cm-main')}
 </div>
 <small>${ai ? 'Only your brief, measurements, look numbers, music markers and settings go to the configured model.' : 'Built-in tools work offline. Use the local launcher to direct a model with a written brief.'}</small>
 <div id="rf-audition" hidden><div class="rf-choices">${b('rf-review', 'Audition', 'Gauge', 'cm-box', 'Measure suggestions against reference') + b('rf-accept', 'Keep changes', 'Check', 'cm-main') + b('rf-dismiss', '', 'X', 'cm-box', 'Dismiss suggestions')}</div><small id="rf-verdict"></small><div id="rf-lead-option">${show.fixtures.some((f) => f.enabled && hasMotor(f)) ? '<label class="rf-check"><input type="checkbox" id="rf-check-kept">After Keep, fit motors on these looks</label>' : ''}</div></div>
 <div id="rf-suggestions"></div>
 </div>
 <div id="rf-file-view" hidden>
 <div id="rf-evidence" hidden></div>
 <div id="rf-exceptions" hidden>
 <p id="rf-pair-detail" aria-live="polite"></p>
 ${b('rf-next-edge', 'Next transition to review', 'ArrowRight', 'cm-box')}
 </div>
 <b>Place in show</b>
 <label>Playback${pick('rf-genre', 'Playback', { concert: 'Concert · timed changes', theatre: 'Theatre · manual GO' }, 'concert')}</label>
 <div class="rf-grid">${num('start', 'Start (s)') + num('length', 'Length (s)', 0.05)}</div>
 <p id="rf-impact"></p>
 <p class="rf-warn" id="rf-replace" hidden></p>
 <p id="rf-mode"></p>
 ${b('rf-copy', 'Make a copy', 'Copy', 'cm-box')}
 <label class="rf-check"><input type="checkbox" id="rf-embed" checked>Keep editable score in show</label>
 <div class="rf-grid">${b('rf-export', 'Save score', 'Download', 'cm-box') + b('rf-import', 'Open score', 'FolderOpen', 'cm-box') + file('json', '.json')}</div>
 ${b('rf-report', 'Save comparison', 'FileText', 'cm-box')}
 <p>Scores include measurements, titles and edits. Media stays on this device. Open Reference on a saved cue to keep editing.</p>
 </div>
 </div></div>
 <div class="cm-dock rf-dock">
 <div class="rf-pair rf-head"><b id="rf-dock-title">Visual comparison</b><span id="rf-stat"></span><span class="cm-flex"></span>
 ${b('rf-measure', 'Measure', 'Gauge', 'cm-box', 'Compare all frames with the original and draft') + b('rf-fit', 'Fit draft', 'SlidersHorizontal', 'cm-main', 'Test intensity, zoom and map contrast against the rendered stage') + b('rf-stop', 'Stop', 'X', 'cm-box')}
 </div>
 <div id="rf-tiles"></div>
 <div id="rf-results"></div>
 <div id="rf-travel-data" hidden></div>
 </div>
 <div class="cm-status"><span id="cm-status" role="status"></span><small>Isolated preview · no output</small></div>`;
}
