import { icon, esc, type Icon } from './ui';
const b = (id: string, name: string, glyph?: Icon, hint = name) =>
  `<button type="button" id="fs-${id}" title="${esc(hint)}" aria-label="${esc(hint)}">${glyph ? icon(glyph, 16) : ''}${name}</button>`;
const slider = (id: string, label: string, min: number, max: number, step: number, value: number) =>
  `<label class="fs-adjust"><span>${label}</span><output id="fs-${id}-value"></output><input aria-label="${label}" type="range" min="${min}" max="${max}" step="${step}" value="${value}" id="fs-${id}"></label>`;
export function followView(name: string, standalone: boolean) {
  return `<div class="fs-bar"><strong>${icon('Scan', 22)} Followspot</strong><span class="fs-name">${esc(name)}</span>
 <div class="fs-space"></div><span id="fs-air" role="status">Preview</span>
 <button type="button" id="fs-cut" hidden>Release</button>
 <button type="button" id="fs-live-link" title="Jump to live output controls">Output</button>
 ${b('save', 'Setup', 'Download', 'Save setup JSON')}${b('load', '', 'FolderOpen', 'Load setup JSON')}<input type="file" accept=".json" id="fs-setup" hidden>
 ${standalone ? '<a href="./" target="_blank" rel="noopener">Studio ↗</a>' : b('close', '', 'X', 'Close and release control')}</div>
 <div class="fs-center">
 <div class="fs-monitor"><div class="fs-row"><div class="fs-tabs">${b('plan', 'Stage plan') + b('feed', 'Video') + (standalone ? '' : b('stage', '3D rig'))}</div>
 <div class="fs-space"></div><span id="fs-metrics"></span>${b('pause', '', 'Pause', 'Pause sample')}</div>
 <div id="fs-screen"><canvas id="fs-canvas" aria-label="Followspot map. Click performers or drag a manual focus."></canvas><video muted playsinline hidden id="fs-video"></video>
 <div id="fs-guide" hidden></div><button type="button" id="fs-record-timer" aria-label="Stop path recording" hidden></button></div>
 <div class="fs-row fs-legend"><span id="fs-dimensions"></span><div class="fs-space"></div><span id="fs-result"></span></div></div>
 <div class="fs-pick">
 <div class="fs-row"><strong>Performers</strong><span id="fs-count"></span><div class="fs-space"></div>${b('all', 'Select all') + b('clear', 'Clear')}</div>
 <div id="fs-tracks"></div>
 <form id="fs-direct"><span>${icon('Sparkles', 17)}</span><input aria-label="Direct the followspots" id="fs-prompt" autocomplete="off" maxlength="180" placeholder="Try “Group 1 and 3”, “Follow 2” or “Beam 2 m”"><button type="submit">Direct</button></form>
 </div></div>
 <div class="fs-side">
 <section><h3>Tracking source</h3>
 <div class="fs-tabs">${b('demo', 'Sample') + b('camera', 'Camera') + b('file', 'Video file')}</div>
 <input id="fs-upload" type="file" accept="video/*" hidden>
 <p id="fs-source">Rehearse three moving performers. Camera and file analysis run on this device.</p>
 <div class="fs-row" id="fs-calibration" hidden>${b('calibrate', 'Mark floor', 'Scan') + b('stop', 'Stop input')}</div>
 <p id="fs-model">First use downloads a 5.8 MB pose model. No audio or video is uploaded.</p>
 </section>
 <section><h3>Coverage</h3>
 <div class="fs-tabs">${b('single', 'Solo') + b('split', 'Split') + b('group', 'Group')}</div>
 <p id="fs-behavior"></p>
 <div class="fs-row" id="fs-operator">${b('hand', 'Take by hand', 'Move') + b('mute', 'Fade out', 'Aperture')}</div>
 <div id="fs-capture">
 <div class="fs-row" id="fs-capture-actions">
 <button type="button" id="fs-record" disabled>Record path</button>
 <button type="button" id="fs-record-cancel" hidden>Cancel</button>
 </div>
 <div id="fs-take-info" hidden><svg viewBox="0 0 94 52" aria-label="Recorded path detail viewed from above" role="img"><path/><circle r="2.5"/><circle r="2.5"/></svg>
 <div><strong id="fs-path-duration"></strong><small id="fs-path-error" title="Largest distance from a saved sample to the smoothed path at the same time"></small></div></div>
 <div id="fs-path-actions" class="fs-row" hidden>
 ${standalone ? '' : b('path-edit', 'Edit path', 'ChartSpline', 'Edit path in Studio')}
 ${b('path-export', standalone ? 'Download path' : 'JSON', 'Download', 'Download path JSON')}
 ${b('path-discard', '', 'Trash2', 'Discard recorded path')}
 </div>
 <p id="fs-path-note" role="status"></p>
 </div>
 ${slider('height', 'Aim height', 0, 5, 0.05, 1.3)}
 ${slider('diameter', 'Beam diameter', 0.5, 8, 0.1, 2.4)}
 ${slider('level', 'Cue level limit', 0, 100, 1, 100)}
 ${slider('inset', 'Edge exclusion', 0, 30, 1, 3)}
 <label class="fs-check"><input id="fs-zoom" type="checkbox" checked> Adjust zoom for distance</label>
 </section>
 <section><h3>Fixture routing</h3><div class="fs-row"><input id="fs-patch" aria-label="Fixture numbers" placeholder="1-4, 7">${b('assign', 'Assign')}</div>
 <details id="fs-details"><summary id="fs-summary"></summary><div id="fs-bank"></div></details>
 ${standalone ? '<div class="fs-row fs-size"><label>Width (m)<input id="fs-width" type="number" min="1" max="120" step=".1"></label><label>Depth (m)<input id="fs-depth" type="number" min="1" max="100" step=".1"></label></div>' : ''}</section>
 <section id="fs-take"><h3>Live output</h3><p id="fs-path"></p><label class="fs-check" id="fs-confirm-wrap" hidden><input type="checkbox" id="fs-confirm"> I verified the stage and routing</label>
 <div class="fs-row">${b('arm', 'Take control', 'Radio') + b('release', 'Release')}</div>
 ${standalone ? '' : b('black', 'Blackout', 'Aperture', 'Toggle Studio blackout')}</section></div>
 <div class="fs-status" id="fs-status" role="status"></div>`;
}
