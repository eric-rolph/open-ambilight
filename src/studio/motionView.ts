import { icon, opts, esc, pad, clock, type Icon } from './ui';
import { groups, type Cue, type Layer, type Show } from './model';
import { axes, figures, parameters, type Parameter } from './figures';
import { unit } from './motionEdit';
import { cameraAngles } from './gpu/camera';
import { section } from './revision';

const button = (id: string, label: string, glyph?: Icon, cls = '', title = label) =>
  `<button type="button" id="cm-${id}" title="${esc(title)}" aria-label="${esc(title)}" class="${cls}">${glyph ? icon(glyph, 15) : ''}${label}</button>`;
const select = (id: string, title: string, values: Record<string, string>, v: string) =>
  `<select id="cm-${id}" aria-label="${title}" title="${title}">${opts(values, v)}</select>`;
const num = (id: string, label: string, min: number, max: number, step = 'any') =>
  `<label>${label}<input type="number" aria-label="${label}" min="${min}" max="${max}" step="${step}" id="cm-${id}"></label>`;
export const colorBand = (l: Layer) => `linear-gradient(104deg,${l.colors.join(',')})`;
export const parameterText = (p: Parameter, n: number) =>
  String(Math.round(n * unit(p) * 10) / 10) + (unit(p) === 100 ? '%' : '°');
export const digits = (n: number) => String(+n.toFixed(5));
export const phraseTag = ({ phraseFamily: f }: Cue) =>
  f === undefined
    ? ''
    : 'Phrase ' + String.fromCharCode(65 + (f % 26)) + (f >= 26 ? String(1 + Math.floor(f / 26)) : '');
export const displayBeats = (n: number) => digits(+n.toFixed(3));
export function cueRail(s: Show, idx: number) {
  return s.cues
    .map((c, i) => {
      const shape = c.layers.filter((l) => l.choreography).length;
      const phrase = phraseTag(c);
      return `<button type="button" data-cm-cue="${i}" aria-pressed="${i === idx}" title="${esc(c.notes || c.name)}"><small>${pad(i + 1)}</small><i style="background:${colorBand(c.layers[0])}"></i><span><b>${esc(c.name)}</b><small>${clock(c.time, true)} · ${esc(phrase ? phrase.slice(7) + ' / ' + section(c) : section(c))}</small></span>${shape ? icon('Activity', 14) : ''}</button>`;
    })
    .join('');
}
export function layerOptions(layers: Layer[], index: number) {
  return opts(
    Object.fromEntries(
      layers.map((l, i) => [
        i,
        (l.enabled ? '' : 'Off · ') +
          (l.choreography ? '◆ ' : '') +
          l.name +
          ' / ' +
          (l.mask ? l.mask.length + ' units' : l.target === 'all' ? 'All' : groups[l.target]),
      ]),
    ),
    index,
  );
}
export function motionView(s: Show, local: boolean, listen: boolean, title: string) {
  const cameras = {
    ...Object.fromEntries(cameraAngles.map((v, i) => [i, v.name])),
    plot: 'Elevation',
    plan: 'Top plot',
    pixels: 'Pixels',
  };
  const b = button;
  return `<div class="cm-head">
 <div class="cm-brand">${icon('Activity', 22)}<strong>Choreography</strong></div>
 <div class="cm-show">${esc(s.name)}</div><span class="cm-bpm">${+s.bpm.toFixed(2)} BPM</span>
 <div class="cm-flex"></div><small id="cm-tally"></small>
 ${b('undo', '', 'Undo2', '', 'Undo draft edit') + b('redo', '', 'Redo2', '', 'Redo draft edit') + b('download', '', 'Download', 'cm-savefile', 'Download draft show')}
 ${b('save', 'Apply', 'Check', 'cm-main', 'Apply motion changes') + b('close', '', 'X', '', 'Close choreography')}</div>
 <div class="cm-bank"><div class="cm-subtitle"><b>Cue list</b><small>${s.cues.length} cues</small></div><div id="cm-rail"></div></div>
 <div class="cm-stage">
 <div class="cm-stage-bar"><div class="cm-segment">${b('before', 'Original') + b('after', 'Draft')}</div><div class="cm-flex"></div>${select('camera', 'Camera', cameras, s.fixtures.length === 1 ? 'pixels' : '5')}</div>
 <div class="cm-caption"><small id="cm-playing"></small><strong id="cm-name"></strong></div>
 </div>
 <div class="cm-transport">${b('prev', '', 'SkipBack', '', 'Previous cue') + b('play', '', 'Pause', 'cm-play', 'Play or pause') + b('next', '', 'SkipForward', '', 'Next cue')}
 <span id="cm-time"></span>
 <input type="range" min="0" max="1" step=".0001" value="0" id="cm-scrub" aria-label="Seek preview">
 ${select('scope', 'Playback range', { cue: 'Cue loop', context: 'Transition', song: 'Full song' }, 'cue')}
 ${listen ? b('listen', '', 'VolumeX', '', 'Hear ' + title) : ''}
 </div>
 <div class="cm-side">
 <div class="cm-title"><label>Selected layer<select id="cm-layers"></select></label><div id="cm-description"></div>
 <div class="cm-origin"><span id="cm-credit"></span>${b('protect', 'Protect motion', 'LockKeyholeOpen', 'cm-box', 'Protect this layer’s motion from AI changes')}</div></div>
 <div class="cm-tabs">${b('shape', 'Compose', 'Waves') + b('looks', 'Looks') + b('key', 'Keys', 'PencilRuler') + b('trim', 'Trim', 'SlidersHorizontal') + b('ai', 'AI', 'Sparkles')}</div>
 <div class="cm-scroll">
 <div id="cm-selection">
 <div class="cm-pair"><label>Cues${select('group', 'Cue scope', { current: 'This cue', same: 'Same section', phrase: 'Same phrase', song: 'Whole song', range: 'Range' }, 'current')}</label>
 <label>Layers${select('bank', 'Layer scope', { picked: 'This number', name: 'Same name', position: 'Same target', lead: 'Lead', all: 'All layers' }, 'picked')}</label></div>
 <div id="cm-range" class="cm-pair" hidden>${num('first', 'First cue', 1, s.cues.length, '1') + num('last', 'Last cue', 1, s.cues.length, '1')}</div>
 <small id="cm-affected"></small></div>
 <div id="cm-shape-panel">
 <div class="cm-pair"><label>Duration${select('length', 'Shape duration', { auto: 'By section', fit: 'Fit cue', '2': '2 beats', '4': '4 beats', '8': '8 beats', '16': '16 beats', '32': '32 beats', '64': '64 beats' }, 'auto')}</label>
 <label>Strength <span class="cm-action"><input id="cm-depth" type="range" min="0" max="100" value="90" aria-label="Strength"><output id="cm-depthval">90%</output></span></label></div>
 ${b('compose', 'Score selection', 'Sparkles', 'cm-main')}
 <p>Match each gesture to the section and layer. Or apply a shape below.</p>
 <div id="cm-templates">${Object.entries(figures)
   .map(([id, name]) => `<button data-shape="${id}" type="button"><span></span>${name}</button>`)
   .join('')}</div>
 <div class="cm-action">${b('copy', 'Copy', 'Copy', 'cm-box') + b('paste', 'Paste', undefined, 'cm-box') + b('clear', 'Clear', 'Trash2')}</div>
 <div class="cm-action">${b('export', 'Save shape', 'Download', 'cm-box') + b('import', 'Open shape', 'Upload', 'cm-box')}<input id="cm-file" type="file" accept=".json" hidden></div>
 <small>Copy and paste use the current scope. Save a shape as JSON for another show.</small>
 </div>
 <div id="cm-looks-panel" hidden></div>
 <div id="cm-key-panel" hidden>
 <div class="cm-pair">${num('beats', 'Length · beats', 0.125, 1024)}<label>Playback${select('repeat', 'Phrase playback', { loop: 'Loop', once: 'Play once' }, 'loop')}</label></div>
 <div class="cm-action cm-step">${b('prevkey', '', 'ChevronRight', 'cm-flip', 'Previous key')}<b id="cm-position"></b>${b('nextkey', '', 'ChevronRight', '', 'Next key') + b('remove', '', 'Trash2', '', 'Remove key')}</div>
 <div class="cm-pair">${num('at', 'Key · beat', 0, 1024)}<label>To next key${select('ease', 'Interpolation', { smooth: 'Smooth', linear: 'Linear', hold: 'Hold' }, 'smooth')}</label></div>
 <div id="cm-keyfields" class="cm-pair">${axes
   .map((k) => {
     const [label, min, max, color] = parameters[k];
     return `<div style="--lane:${color}">${num(k, label + (unit(k) === 100 ? ' %' : ' °'), min * unit(k), max * unit(k))}</div>`;
   })
   .join('')}</div>
 <div class="cm-action">${b('insert', 'Add key', 'Plus', 'cm-main') + b('reset', 'Reset lane', 'RotateCcw', 'cm-box')}</div>
 <p>Drag a point to change its beat and value. Double-click the graph to add one. Intensity scales the layer level. Hue rotates its palette. Iris controls the opening, with 100% fully open. Frost softens edges from clear at 0% to full diffusion at 100%.</p>
 <p id="cm-loop-note"></p>${b('join', 'Match last key to first')}
 </div>
 <div id="cm-trim-panel" hidden>
 <p>Scale each layer’s own keys. Timing, easing and unkeyed layers stay intact.</p>
 <div class="cm-trims">${axes
   .map((p) => {
     const [name, , , color] = parameters[p];
     const offset = unit(p) === 1,
       min = p === 'zoom' ? -58 : offset ? -360 : 0,
       max = p === 'zoom' ? 58 : offset ? 360 : 400;
     const start = offset ? 0 : 100;
     return `<div style="--lane:${color}"><label for="cm-trim-${p}">${name}</label>
 <input type="range" id="cm-slider-${p}" aria-label="${name} adjustment" min="${min}" max="${max}" value="${start}">
 <input type="number" id="cm-trim-${p}" min="${min}" max="${max}" value="${start}" aria-label="${name} ${offset ? 'offset' : 'scale'}"><span>${offset ? '°' : '%'}</span></div>`;
   })
   .join('')}</div>
 <div class="cm-action">${b('trim-preview', 'Trim draft', 'SlidersHorizontal', 'cm-main') + b('trim-reset', 'Reset controls', 'RotateCcw', 'cm-box')}</div>
 <small>80% keeps four fifths of each value. Zoom and hue add degrees. Values stop at each lane’s limits.</small>
 <small id="cm-trim-info" role="status"></small>
 </div>
 <div id="cm-ai-panel" hidden>
 ${local ? `<label>Direction<textarea id="cm-brief" rows="4" maxlength="1550" placeholder="Build a rising 16 beat phrase and narrow the zoom toward the drop"></textarea></label>${b('ask', 'Draft with AI', 'Sparkles', 'cm-ai-button')}<small>Selected model · brief, timing, section and selection counts only</small>` : '<p>Use the Windows launcher to draft with AI. You can edit the same commands here.</p>'}
 <label>Motion commands<textarea id="cm-lines" spellcheck="false" rows="6" placeholder="shape release 8 once 90&#10;curve level 100 85 50 75 100"></textarea></label>
 <div class="cm-action">${b('sample1', 'Build', 'Waves', 'cm-box') + b('sample2', 'Drop', 'Bolt', 'cm-box') + b('sample3', 'Strip', 'Sun', 'cm-box')}</div>
 <div class="cm-action">${b('sample4', 'Iris reveal', 'Sun', 'cm-box') + b('sample5', 'Diffusion', 'Waves', 'cm-box')}</div>
 ${b('run', 'Preview on selection', 'Play', 'cm-main')}
 <details><summary>How to edit commands</summary><p>Use shape, name, beats, loop or once, and strength from 0 to 100. Names include ${Object.keys(figures).join(', ')}.</p><p>A curve sets five values from start to finish. Use level, travel, phase, spread, iris or frost in percent, hue from −180 to 180°, or zoom from 2 to 60°. Use key 2 level 65 by itself to change only an existing key.</p><p>Trim existing phrases with scale travel 70 or offset zoom 5. Use one line per lane. Scale takes a percentage, offset takes degrees or percentage points.</p></details>
 </div>
 </div></div>
 <div class="cm-dock">
 <div class="cm-ruler"><strong id="cm-curve-name"></strong><small id="cm-beat"></small><div class="cm-flex"></div>
 <label>Snap${select('snap', 'Snap beats', { '0': 'Free', '.125': '⅛ beat', '.25': '¼ beat', '.5': '½ beat', '1': 'Beat', '4': 'Bar' }, '.25')}</label>
 ${b('add', 'Key', 'Plus', 'cm-box', 'Insert key at playhead') + b('reverse', 'Reverse', 'Repeat2', 'cm-box', 'Reverse this shape')}</div>
 <div class="cm-edit"><div id="cm-lanes">${axes.map((k) => `<button type="button" data-lane="${k}" style="--lane:${parameters[k][3]}"><i></i>${parameters[k][0]}<span id="cm-value-${k}"></span></button>`).join('')}</div>
 <div id="cm-graph"><svg id="cm-chart" role="img" aria-label="Beat automation curve"></svg><i id="cm-playhead"></i></div></div>
 <div id="cm-track" title="Song overview"></div>
 </div>
 <div class="cm-status"><span id="cm-status" role="status"></span><small>${esc(title)} · Preview</small></div>`;
}
