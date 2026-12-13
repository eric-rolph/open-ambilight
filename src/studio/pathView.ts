import { opts, esc, icon, pad, type Icon } from './ui';
import type { Show } from './model';
import { cameraAngles } from './gpu/camera';
import { pathPresets } from './pathDirector';

const button = (id: string, text: string, glyph?: Icon, title = text) =>
  `<button type="button" id="fp-${id}" title="${esc(title)}" aria-label="${esc(title)}">${glyph ? icon(glyph, 15) : ''}${text}</button>`;
const field = (id: string, name: string, unit = 'm') =>
  `<label>${name}<span><input id="fp-${id}" aria-label="${name}" type="number" min="0" step="any"><i>${unit}</i></span></label>`;
const select = (id: string, name: string, values: Record<string, string>, v: string) =>
  `<select id="fp-${id}" aria-label="${name}" title="${name}">${opts(values, v)}</select>`;

export function pathView(s: Show, ai: boolean, listen: boolean) {
  const angle = Object.fromEntries(cameraAngles.map((c, i) => [i, c.name]));
  const cues = Object.fromEntries(s.cues.map((c, i) => [i, pad(i + 1) + '  ·  ' + c.name]));
  return `<header class="fp-header"><b>${icon('ChartSpline', 20)} Focus paths</b>
  <div class="fp-scope">${select('cue', 'Cue', cues, '0')}<select id="fp-layer" aria-label="Layer"></select></div>
  <div class="fp-space"></div>${button('undo', '', 'Undo2', 'Undo path edit') + button('redo', '', 'Redo2', 'Redo path edit')}
  ${button('cancel', 'Cancel') + button('apply', 'Apply', 'Check', 'Apply path edits to show')}</header>
  <div class="fp-stage"><div class="fp-line"><div class="fp-tabs">${button('original', 'Original') + button('draft', 'Draft')}</div>
  <div class="fp-space"></div>${button('guides', '', 'Eye', 'Show or hide focus path on the 3D rig')}${select('camera', 'Stage camera', angle, '4')}</div>
  <svg id="fp-overlay" xmlns="http://www.w3.org/2000/svg" aria-label="3D path. Drag a point for width and height. Shift-drag to move along the deck."></svg>
  <div class="fp-caption"><strong id="fp-rig"></strong><span id="fp-miss" title="Average distance from simulated beam to target at the target throw. Samples up to 24 assigned heads."></span></div></div>
  <div class="fp-chart"><div class="fp-line"><div class="fp-tabs">${button('plan', 'Plan') + button('front', 'Front')}</div><div class="fp-space"></div><small id="fp-measure"></small></div>
  <svg id="fp-map" xmlns="http://www.w3.org/2000/svg" aria-label="Drag a key on the stage. Double-click empty space to add at the playhead."></svg>
  <div class="fp-caption"><span id="fp-target"></span><strong id="fp-pos"></strong></div></div>
  <div class="fp-transport"><div class="fp-line">
  ${button('play', '', 'Pause', 'Play or pause · Space') + button('start', '', 'SkipBack', 'Return to start') + (listen ? button('listen', '', 'VolumeX', 'Monitor audio') : '')}
  <strong id="fp-time"></strong><small id="fp-beat"></small>
  <div class="fp-space"></div>
  <span id="fp-speed" title="Fastest sampled target speed between keys. Instant cuts are excluded."></span>
  ${select('snap', 'Key timing grid', { off: 'Free timing', '0.25': '¼ beat', '0.5': '½ beat', '1': '1 beat' }, 'off')}
  ${button('insert', 'Add key', 'Plus', 'Add a key at the playhead or between keys')}</div>
  <svg id="fp-strip" xmlns="http://www.w3.org/2000/svg" aria-label="Cue seconds and target speed. Drag a diamond to retime a key."></svg></div>
  <div class="fp-side">
  <section><div class="fp-line"><h3>Movement</h3><div class="fp-space"></div>
  <label class="fp-check"><input id="fp-enabled" type="checkbox">Active</label></div>
  <div class="fp-line">${select('preset', 'Path preset', { choose: 'Choose a path…', ...pathPresets }, 'choose')}${button('fit', 'Fit cue', 'Expand', 'Scale this path to the cue duration')}</div>
  <p id="fp-details"></p>
  <div class="fp-pace">
    <div class="fp-line"><label for="fp-pace">Pace · m/s</label><input id="fp-pace" type="number" min="0.01" step="0.01" value="1.8">
      <span class="fp-space"></span><small id="fp-deck-peak" title="Peak horizontal speed, excluding changes in height"></small></div>
    <div class="fp-line">${button('pace-route', 'Shorten route', undefined, 'Limit peak deck speed by bringing marks closer together. Keep all key times.') + button('pace-time', 'Stretch time', undefined, 'Keep the positions and slow down the route. Check the cue duration.')}</div>
  </div></section>
  <section><div class="fp-line"><h3>Key</h3>
  <div class="fp-space"></div>${button('prev', '', 'ChevronDown', 'Previous key')}<select id="fp-pick" aria-label="Selected key"></select>
  ${button('next', '', 'ChevronRight', 'Next key') + button('remove', '', 'Trash2', 'Delete selected key')}</div>
  <div class="fp-numbers">${field('at', 'From GO', 's') + field('x', 'Across') + field('z', 'Upstage') + field('h', 'Height')}</div>
  <label class="fp-line">To next key <div class="fp-space"></div>${select('curve', 'Curve to next key', { smooth: 'Smooth', linear: 'Linear', hold: 'Hold & cut' }, 'smooth')}</label>
  <p>Drag a point to move it. Drag its diamond to change timing.</p></section>
  <section><div class="fp-line"><h3>Routing</h3><div class="fp-space"></div>${button('isolate', 'Isolate', 'Spotlight', 'Preview assigned heads only')}</div><p id="fp-routing"></p>
  <p id="fp-check" class="fp-warn"></p>
  <div class="fp-line">${button('copy', 'Copy', 'Copy', 'Copy the current path') + button('paste', 'Paste', 'Layers', 'Paste onto this layer') + button('clear', '', 'CircleOff', 'Remove the path from this layer')}</div>
  <div class="fp-line">${button('import', 'Import', 'FolderOpen', 'Import a Followspot or focus path JSON file') + button('export', 'Export', 'Download', 'Download this path as JSON')}</div>
  <div class="fp-line">${button('sheet', 'Cue sheet', 'Table2', 'Download paths for the full draft as CSV')}</div>
  <input type="file" id="fp-file" hidden accept=".json"></section>
  </div>
  <div class="fp-direct"><form class="fp-line" id="fp-form">${icon('Sparkles', 19)}<input id="fp-brief" maxlength="320" autocomplete="off" aria-label="Direct the focus path" placeholder="Move key 2 upstage 1 m"><button type="submit" id="fp-send">${ai ? 'Direct with AI' : 'Direct'}</button></form>
  <div class="fp-examples">${['Mirror', 'Over 8 beats', 'Raise 0.5 m', 'Smooth', 'Reverse'].map((s) => `<button type="button" data-fp-edit="${s}">${s}</button>`).join('')}</div></div>
  <div class="fp-status"><span role="status" id="fp-status"></span><strong id="fp-changes"></strong></div>`;
}
