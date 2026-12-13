import { connectionLabel } from './modelConnection';
import { filterOptions } from './arcLayers';
import { icon, esc, opts, pad, type Icon } from './ui';
import { cameraAngles } from './gpu/camera';
import { arcStyles, dimensions } from './arcDesign';
import { arcShapes, arcPalettes } from './arcLook';
import { arcScopes } from './arcPlan';
import type { Show } from './model';

const b = (k: string, label: string, ico?: Icon, cls = 'cm-box', title = label) =>
  `<button type="button" class="${cls}" id="${k.startsWith('cm-') ? k : 'arc-' + k}" title="${esc(title)}" aria-label="${esc(title)}">${ico ? icon(ico, 15) : ''}${esc(label)}</button>`;
const list = (k: string, title: string, values: Record<string, string>, v: string) =>
  `<select id="arc-${k}" title="${title}" aria-label="${title}">${opts(values, v)}</select>`;
const num = (k: string, label: string, min = 0, max = 100) =>
  `<input type="number" min="${min}" max="${max}" step="1" id="arc-${k}" aria-label="${label}">`;
export function arcView(
  s: Show,
  i: number,
  local: boolean,
  canListen: boolean,
  source: string,
  recording = false,
) {
  const cameras = {
    ...Object.fromEntries(cameraAngles.map((a, i) => [i, a.name])),
    plot: 'Elevation',
    plan: 'Top plot',
    pixels: 'Pixels',
  };
  const strip = s.fixtures.length === 1 && s.fixtures[0]?.kind === 'strip';
  const item = Object.fromEntries(s.cues.map((c, i) => [i, pad(i + 1) + '   ' + c.name]));
  return `<div class="cm-head">
 <div class="cm-brand">${icon('ChartSpline', 21)}<strong>Song arc</strong></div>
 <div class="cm-show" title="${esc(s.name)}">${esc(recording ? source : s.name)}</div><span class="cm-bpm">${+s.bpm.toFixed(2)} BPM</span>
 <div class="cm-flex"></div><small id="cm-tally"></small>
 ${b('cm-undo', '', 'Undo2', '', 'Undo arc edit') + b('cm-redo', '', 'Redo2', '', 'Redo arc edit') + b('cm-download', '', 'Download', '', 'Download draft show') + b('cm-save', 'Apply', 'Check', 'cm-main', 'Apply song arc') + b('cm-close', '', 'X', '', 'Close Song arc')}
 </div>
 <div class="cm-bank"><div class="cm-subtitle"><b>Cue list</b><small>${s.cues.length} cues</small></div><div id="cm-rail"></div></div>
 <div class="cm-stage"><div class="cm-stage-bar">
 <div class="cm-segment">${b('cm-before', 'Original', undefined, '') + b('cm-after', 'Draft', undefined, '')}</div><div class="cm-flex"></div>
 <select id="cm-camera" aria-label="Camera">${opts(cameras, strip ? 'pixels' : '0')}</select></div>
 <div class="cm-caption"><small id="cm-playing"></small><strong id="cm-name"></strong><span class="cm-flex"></span><small id="arc-now"></small></div></div>
 <div class="cm-transport">
 ${b('cm-prev', '', 'SkipBack', '', 'Previous cue') + b('cm-play', '', 'Play', 'cm-play', 'Play or pause') + b('cm-next', '', 'SkipForward', '', 'Next cue')}
 <span id="cm-time"></span><input id="cm-scrub" type="range" min="0" max="${s.duration}" step="any" value="0" aria-label="Seek song">
 ${list('loop', 'Loop', { song: 'Full song', cue: 'This cue', phrase: 'Around cue' }, 'song')}
 ${canListen ? b('cm-listen', '', 'VolumeX', '', 'Monitor ' + source) : ''}
 </div>
 <div class="cm-side">
 <div class="cm-title">
 <div class="arc-row">${list('event', 'Selected cue', item, String(i)) + b('lock', '', 'LockKeyholeOpen', 'cm-box', 'Lock this cue')}</div>
 <div class="arc-row">${list('scope', 'Editing scope', arcScopes, 'one')}<span id="arc-count"></span></div>
 <div id="arc-range" class="arc-row" hidden><span>From</span>${num('first', 'First cue', 1, s.cues.length)}<span>to</span>${num('last', 'Last cue', 1, s.cues.length)}</div>
 </div>
 <div class="cm-tabs">${b('adjust', 'Edit', 'SlidersHorizontal', '') + b('direct', local ? 'AI' : 'Direct', 'Sparkles', '') + b('layers', 'Layers', 'Layers', '') + b('music', 'Music', 'AudioLines', '')}</div>
 <div class="cm-scroll"><div id="arc-warning" role="alert" hidden></div>
 <div id="arc-adjust-panel">
 <div class="arc-note"><b id="arc-scene"></b><p id="arc-why"></p></div>
 <div class="arc-controls">
 ${Object.entries(dimensions)
   .map(
     ([k, v]) =>
       `<div class="arc-fader"><label for="arc-${k}">${v}</label><input id="arc-${k}" type="range" min="0" max="100" step="1">${num(k + '-num', v + ' percentage')}<span>%</span></div>`,
   )
   .join('')}
 </div>
 <div class="arc-pair"><label>Palette${list('palette', 'Cue palette', arcPalettes, 'source')}</label>
 <label>Envelope${list('shape', 'Cue envelope', arcShapes, 'steady')}</label></div>
 <div id="arc-swatches"></div>
 <canvas id="arc-shape-chart" aria-label="Relative light envelope"></canvas>
 <div class="arc-row arc-meta"><small id="arc-length"></small><small id="arc-beats"></small></div>
 <div class="arc-row">${b('reset', 'Reset', 'RotateCcw') + b('protect', 'Lock selection', 'LockKeyhole')}</div>
 <details id="arc-ramp"><summary>Ramp across cues</summary><p>Set a start and end percentage. Values follow song time. Locked cues stay put.</p>
 <div class="arc-ramp">${list('ramp-key', 'Ramp control', dimensions, 'level') + num('from', 'Start percentage') + num('to', 'End percentage') + b('ramp-go', 'Set')}</div></details>
 <details><summary>How this changes the show</summary><p>These controls shape each cue over time. Light, motion and width are relative to the programmed layers. Set the palette to Source to keep your original colors. Reset removes the arc from unlocked cues. Playback overlays stay separate.</p></details>
 </div>
 <div id="arc-direct-panel" hidden>
 <div class="arc-row"><label>Art direction${list('style', 'Scoring style', arcStyles, 'festival')}</label>${b('compose', 'Score', 'Waves', 'cm-box', 'Score from music with browser rules')}</div>
 <p>Score uses the selected style and musical evidence for each unlocked cue.</p>
 <label>${local ? esc('AI · '+connectionLabel()) : 'Cue directions'}<textarea id="arc-brief" rows="4" maxlength="1600" placeholder="${local ? 'Keep the opening icy and still. Widen each return. Save gold for the final drop.' : 'First drop glacier strike 95%&#10;Finale gold width 100'}"></textarea></label>
 <div class="arc-row arc-prompts">${b('peaks', 'Two drops') + b('build', 'Build') + b('rainbow', 'Rainbow')}</div>
 ${b('ask', local ? 'Draft with AI' : 'Preview directions', 'Sparkles', 'cm-ai-button')}
 <small>${local ? 'The selected model gets cue measurements and settings only, plus your brief. Review its choices before applying.' : 'Browser phrases work offline. For free-form requests use the AI launcher.'}</small>
 <div class="arc-note" id="arc-summary" hidden><b id="arc-title"></b><p id="arc-story"></p></div>
 <details><summary>Examples and controls</summary><p>Choose Whole song for a full draft. Use This cue to change a single entrance. Try “Selected motion 40” or “Strongest hit rainbow strike”. Give a separate direction on each line. Click a cue to edit the result.</p></details>
 </div>
 <div id="arc-layers-panel" hidden>
 <p>Keep a layer’s own colors while Song arc shapes its light and movement. Follow arc restores palette changes.</p>
 <label>Across the selection<select id="arc-layer-target">${filterOptions(s)}</select></label>
 <div class="arc-row">${b('keep', 'Keep colors') + b('follow', 'Follow arc')}</div>
 <small id="arc-layer-count"></small>
 <div id="arc-layer-list"></div>
 </div>
 <div id="arc-music-panel" hidden>
 <div class="arc-note"><b id="arc-evidence"></b><p id="arc-reason"></p></div>
 <div id="arc-meters"></div>
 <div class="arc-row">${b('peak', 'Strongest hit', 'AudioWaveform') + b('return', 'Related cue', 'History')}</div>
 <div id="arc-change"></div>
 <label class="arc-check"><input id="arc-replay" type="checkbox">Preview recorded playbacks</label>
 <div class="arc-row">${b('csv', 'Cue sheet', 'FileText') + b('save', 'Save arc', 'Download') + b('open', 'Open', 'Upload')}</div>
 <input id="arc-json" type="file" accept=".json" hidden>
 <small>Open an arc with the same song length and cue starts. Only selected, unlocked cues change. The top download includes the complete show.</small>
 </div></div>
 </div>
 <div class="cm-dock arc-dock">
 <div class="arc-toolbar">
 <div class="cm-segment">${Object.entries(dimensions)
   .map(([k, v]) => b('tab-' + k, v, undefined, ''))
   .join('')}</div>
 <span id="arc-reading"></span><div class="cm-flex"></div>
 ${b('draw', 'Draw', 'Paintbrush', 'cm-box', 'Draw percentages across unlocked cues') + b('minus', '−', undefined, 'cm-box', 'Zoom out') + b('plus', '+', undefined, 'cm-box', 'Zoom in') + b('fit', 'Fit')}
 </div>
 <div class="arc-chart"><div class="arc-scale"><span>Music</span><span>100%</span><span>50%</span><span>0%</span><b>Color</b></div>
 <div class="arc-plot"><canvas id="arc-graph" aria-label="Song arc. Drag a cue or use the percentage fields."></canvas><i id="arc-head"></i></div></div>
 <div class="arc-chart"><small>Overview</small><canvas id="arc-mini" title="Drag to pan" aria-label="Song overview"></canvas></div>
 </div>
 <div class="cm-status"><span id="cm-status" role="status"></span><small>${esc(source)} · Preview</small></div>`;
}
