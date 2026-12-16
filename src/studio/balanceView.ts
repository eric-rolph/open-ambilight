import { type Icon, esc, icon, opts } from './ui';
import { storyboard } from './balanceStory';
import { arcs } from './balanceArc';
import { cameraAngles } from './gpu/camera';
import type { Show } from './model';

export const balanceBtn = (id: string, glyph: Icon | null, caption = '', title = caption, cls = '') =>
  `<button type="button" id="bm-${id}" class="${cls}" aria-label="${esc(title)}" title="${esc(title)}">${glyph ? icon(glyph) : ''}${caption ? '<span>' + esc(caption) + '</span>' : ''}</button>`;
const btn = balanceBtn;
const select = (id: string, list: Record<string, string>, key: string, caption: string) =>
  `<select id="bm-${id}" title="${caption}" aria-label="${caption}">${opts(list, key)}</select>`;
export const controls = {
  gain: { name: 'Gain', min: 0, max: 200, unit: '%' },
  saturation: { name: 'Saturation', min: 0, max: 200, unit: '%' },
  hue: { name: 'Hue', min: -180, max: 180, unit: '°' },
};
const cameras = {
  ...Object.fromEntries(cameraAngles.map((v, i) => [i, v.name])),
  plot: 'Elevation',
  plan: 'Top view',
  pixels: 'Pixels',
};

export function balanceView(
  show: Show,
  ai: boolean,
  nested: boolean,
  soundtrack: string,
  audible: boolean,
  hasReference: boolean,
) {
  const strip = show.fixtures.length === 1 && show.fixtures[0].kind === 'strip';
  const banks = {
    '0': 'Cue stack',
    ...Object.fromEntries((show.executors ?? []).filter((e) => !e.sequenceSource).map((e) => [e.slot, 'P' + e.slot + ' · ' + e.name])),
  };
  return `<div class="bm-top">
  <div class="bm-brand">${icon('Gauge', 21)}<strong>Cue balance</strong></div>
  <div class="bm-name">${esc(show.name)}</div>
  <div class="bm-tools">${btn('undo', 'Undo2', '', 'Undo edit · Ctrl Z')}${btn('redo', 'Redo2', '', 'Redo edit · Ctrl Shift Z')}
  ${btn('download', 'Download', 'Show', 'Download the current draft as a show file', 'bm-wide')}
  ${btn('save', 'Check', nested ? 'Keep edits' : 'Apply edits', nested ? 'Return edits to the rig transfer draft' : 'Apply edits to this show', 'bm-primary')}
  ${btn('close', 'X', '', 'Close cue balance')}</div></div>
 <div class="bm-bank">
  <div class="bm-tabs">${btn('zones', 'Grid2x2', 'Zones')}${btn('fixtures', 'Rows3', 'Fixtures')}</div>
  <div id="bm-filter" hidden><input id="bm-find" type="search" placeholder="Find fixture or number…" aria-label="Find fixture or number"></div>
  <div id="bm-list"></div>
  <div class="bm-extra"><div><strong id="bm-count"></strong>lit across the rig</div>${btn('csv', 'Download', 'CSV', 'Export zone and fixture readings for this look')}</div>
 </div>
 <div class="bm-stage">
  <div class="bm-ab"><div class="bm-tabs">${hasReference ? btn('source', null, 'Source', 'See the reference rig') : ''}${btn('before', null, 'Before', 'See the unedited rig · A')}${btn('after', null, 'After', 'See your changes · A')}</div>
   ${select('camera', cameras, strip ? 'pixels' : '5', 'Camera')}</div>
  <div class="bm-read"><strong id="bm-look"></strong><span id="bm-live">Preview only</span></div>
  <div class="bm-time">
   ${btn('play', 'Pause', '', 'Play or pause this loop · Space')}
   ${btn('flow', 'ListMusic', 'Follow', 'Continue through the song with cue fades')}
   ${audible ? btn('listen', 'VolumeX', '', 'Listen to ' + soundtrack) : ''}
   <input id="bm-scrub" type="range" aria-label="Loop position" min="0" max="1" step="0.001">
   <output id="bm-time"></output>${btn('back', 'SkipBack', '', 'Previous look')}${btn('next', 'SkipForward', '', 'Next look')}
  </div>
 </div>
 <div class="bm-dock">
  <div class="bm-select">${select('bank', banks, '0', 'Cue stack or playback')}<select id="bm-cue" aria-label="Preview look"></select>${btn('story', 'Aperture', 'Color story', 'Score a color progression over this zone')}</div>
  <div id="bm-rail" aria-label="Cue colors"></div>
  <div id="bm-storyboard" hidden>
   <div class="bm-story-controls">${select('arc', { ...arcs, custom: 'Custom' }, 'polar', 'Color story')}<span id="bm-coverage"></span>
   ${btn('score', 'Sparkles', 'Preview story', 'Add this progression to the preview')}</div>
   <div id="bm-samples" aria-label="Estimated colors by chapter"></div>
   <div class="bm-story-controls"><span id="bm-intent"></span><input id="bm-amount" aria-label="Story strength" type="range" min="1" max="100" value="90"><output id="bm-power"></output></div>
  </div>
  <div class="bm-meters" id="bm-meters"></div>
  <div class="bm-foot"><span id="bm-track" title="${esc(soundtrack)}">${icon('Music2', 14)}<span>${esc(soundtrack)}</span></span><span title="Three readings at 3%, 38% and 82% of the look. Pixel mean uses every pixel. Other levels weight fixtures equally.">3 samples · RGB</span>
  ${hasReference ? btn('match', 'Gauge', 'Trim to source', 'Reduce this zone’s gain to approximate the source pixel mean for one look') : ''}</div>
 </div>
 <div class="bm-grade">
  <div class="bm-line"><h2 id="bm-zone"></h2><div>${btn('copy', 'Copy', '', 'Copy zone settings')}${btn('paste', 'Layers', '', 'Paste zone settings')}${btn('reset', 'RotateCcw', '', 'Reset zone')}</div></div>
  <div class="bm-scope">
    ${select('scope', { one: 'This look', range: 'Range', all: 'Entire stack' }, 'one', 'Apply adjustments to')}
    <div id="bm-range" hidden><input type="number" aria-label="First look" id="bm-first" min="1"><span>–</span><input type="number" aria-label="Last look" id="bm-last" min="1"></div>
    <span id="bm-target"></span>
  </div>
  ${storyboard()}
  <div class="bm-inner">
   <div class="bm-color">
    <div id="bm-wheel" title="Drag to rotate hue. Top is 0°. Double-click to center." aria-hidden="true"><div id="bm-swatch"></div><i id="bm-marker"></i></div>
    <div><small>ZONE LEVEL</small><strong id="bm-level"></strong><span id="bm-delta"></span>
    <div class="bm-pair">${btn('cool', null, '−30°', 'Rotate hue by −30°')}${btn('warm', null, '+30°', 'Rotate hue by +30°')}</div></div>
   </div>
   ${Object.entries(controls)
     .map(
       ([k, v]) => `<div class="bm-control"><label for="bm-${k}">${v.name}</label>
   <label class="bm-number"><input aria-label="${v.name} value" type="number" id="bm-n-${k}" min="${v.min}" max="${v.max}">${v.unit}</label>
   <input id="bm-${k}" type="range" min="${v.min}" max="${v.max}" step="1"></div>`,
     )
     .join('')}
   <div class="bm-presets">${btn('half', null, 'Half light', '50% gain')}${btn('mono', null, 'Silver', 'Remove color')}${btn('bold', null, 'Vivid', '140% saturation')}${btn('flip', null, 'Opposite', 'Rotate hue by 180°')}</div>
   <div id="bm-layers"></div>
   <div id="bm-compare" aria-label="Source, before and after fixture means"></div>
  </div>
  <div class="bm-compose">
   <div class="bm-line"><h3>${icon(ai ? 'Sparkles' : 'SlidersHorizontal')}<span id="bm-heading">${ai ? 'Balance assistant' : 'Balance commands'}</span></h3>${btn('sample', null, 'Example')}</div>
   ${ai ? `<div class="bm-request"><input id="bm-brief" aria-label="Request a balance edit" placeholder="Dim the wall, keep the heads…" maxlength="1600">${btn('ask', 'Sparkles', 'Draft', 'Draft with AI')}</div>` : ''}
   ${ai ? '' : '<small class="bm-note">The Windows launcher adds AI drafts.</small>'}
   <textarea rows="2" id="bm-lines" aria-label="Editable balance commands" autocomplete="off" spellcheck="false"></textarea>
   <div class="bm-action"><span id="bm-status" role="status"></span>${btn('try', 'Play', 'Preview', 'Apply commands to the preview only')}</div>
  </div>
 </div>`;
}
