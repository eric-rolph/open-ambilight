import { isLauncher } from '../studio/audio';
import { type Cue, type Layer, effects, moves, signals, groups, blends, patterns } from '../studio/model';
import { type Direction, styles, sceneNames } from '../studio/score';
import { schemes } from '../studio/harmony';
import { clock, esc, icon, opts, type Icon } from '../studio/ui';
import { lead, section, type Review } from './musicTimeline';

export const button = (key: string, glyph: Icon, title: string, label = title, cls = '') =>
  `<button type="button" data-m="${key}" class="${cls}" aria-label="${esc(title)}" title="${esc(title)}">${icon(glyph)}${esc(label)}</button>`;
function menu(id: string, title: string, options: Record<string, string>, current: string) {
  return `<label>${title}<select data-m="${id}">${opts(options, current)}</select></label>`;
}
function number(id: string, title: string, value: number, min: number, max: number, step = 0.01) {
  return `<label>${title}<input type="number" data-m="${id}" value="${+value.toFixed(3)}" min="${min}" max="${max}" step="${step}"></label>`;
}
const slider = (id: string, title: string, value: number, min: number, max: number) =>
  `<label>${title}<output data-m="${id}Label">${Math.round(value * 100)}%</output><input data-m="${id}" type="range" value="${value}" min="${min}" max="${max}" step=".01"></label>`;

export function musicPanel(dir: Direction) {
  return `<div class="cm-shell">
    <div class="cm-line cm-top"><h3>${icon('AudioWaveform', 19)} Music Director</h3>
      <span class="cm-model" data-m="engine">On device</span>
      <select data-m="target" aria-label="Light destination"><option value="strip">LED strip</option><option value="stage">Designer</option></select>
    </div>
    <div class="cm-line cm-inputs">
      ${button('file', 'FileMusic', 'Open a song from this device', 'Open song', 'cm-primary')}
      ${button('system', 'Monitor', 'Listen to a tab or computer audio', 'PC / tab audio')}
      ${button('mic', 'Mic', 'Listen to microphone', 'Mic')}
      ${isLauncher() ? button('spotify', 'Headphones', 'Listen to Spotify Desktop', 'Spotify') : ''}
      ${button('demo', 'Disc3', 'Use the Nightfall demo', 'Demo')}
    </div>
    <input data-m="song" type="file" hidden accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg,.opus">
    <input data-m="project" type="file" hidden accept=".json,application/json">
    <p class="cm-note">Share a music tab with audio enabled, or choose Entire Screen with system audio. Audio stays on this device.</p>
    <div class="cm-deck">
      <div class="cm-line cm-meta"><strong data-m="track"></strong><span data-m="tempo"></span><span data-m="clock"></span></div>
      <div class="cm-wave">
        <canvas data-m="wave" width="1344" height="132" aria-hidden="true"></canvas>
        <div data-m="head" class="cm-head"></div>
        <input type="range" data-m="seek" min="0" max="1" step="any" value="0" aria-label="Seek in song">
      </div>
      <div class="cm-line cm-transport">
        ${button('prev', 'SkipBack', 'Previous cue', '')}
        ${button('play', 'Play', 'Play', '', 'cm-primary')}
        ${button('next', 'SkipForward', 'Next cue', '')}
        ${button('mute', 'VolumeX', 'Unmute', '')}
        ${button('loop', 'Repeat2', 'Loop song', '')}
        <select aria-label="Jump to cue" data-m="cue"></select>
        ${button('edit', 'SquarePen', 'Edit current cue', 'Edit')}
      </div>
      <p class="cm-note" data-m="reason"></p>
      <div data-m="live" hidden>
        <div class="cm-line">${button('hold', 'Pause', 'Hold the current lighting look', 'Hold look')}
        <select data-m="scene" aria-label="Choose live scene">${opts(sceneNames, 'drop')}</select>
        ${button('mark', 'Plus', 'Mark scene now')}</div>
      </div>
    </div>
    <div data-m="editor" hidden></div>
    <div class="cm-score">
      <div class="cm-grid">
        ${menu('style', 'Style', styles, dir.style)}
        ${menu('rule', 'Color harmony', { auto: 'Follow the song', ...schemes }, dir.rule)}
      </div>
      <details>
        <summary>${icon('SlidersHorizontal', 14)}Fine-tune music &amp; motion</summary>
        <div class="cm-grid">
          ${slider('gain', 'Input gain', 1, 0.1, 4)}${slider('contrast', 'Contrast', dir.contrast, 0, 1)}
          ${slider('motion', 'Motion', dir.motion, 0.1, 2)}
          ${menu('rainbow', 'Rainbow', { story: 'Follow the story', peaks: 'At drops', finale: 'Finale only', none: 'Never' }, dir.rainbow)}
          <div class="cm-line cm-tap">${button('tap', 'Drum', 'Tap tempo')}${button('reset', 'RotateCcw', 'Reset tempo', 'Auto')}</div>
          <div class="cm-meter" aria-label="Music input level">${Array.from({ length: 5 }, () => '<i></i>').join('')}</div>
          ${
            isLauncher()
              ? menu(
                  'quality',
                  'Composer',
                  { offline: 'Browser · no model', quick: 'Local AI · quick', deep: 'Local AI · detailed' },
                  dir.quality,
                ) +
                '<label>Local AI direction<input data-m="brief" type="text" placeholder="Warm intro, icy drops" maxlength="900"></label>'
              : ''
          }
        </div>
      </details>
      <p data-m="status" class="cm-note" role="status"></p>
      <div class="cm-line cm-actions">
        ${button('generate', 'Sparkles', 'Generate show', 'Generate show', 'cm-primary')}
        ${button('save', 'Download', 'Save lighting as a Studio show', 'Save show')}
        ${button('open', 'FolderOpen', 'Import Studio show JSON', 'Import')}
        ${button('attach', 'FileMusic', 'Play a song with these cues', 'Attach song')}
      </div>
    </div>
    <p class="cm-alert" data-m="message" role="alert" hidden></p>
  </div>`;
}

function swatches(colors: string[]) {
  return `<span class="cm-swatch" aria-label="${esc(colors.join(' · '))}">${colors.map((v) => `<i title="${esc(v)}" style="background:${/^#[\da-f]{6}$/i.test(v) ? v : '#000000'}"></i>`).join('')}</span>`;
}

export function reviewView(draft: Review, row: number, source: string) {
  const { before, after, index } = draft.changes[row];
  const a = draft.source[index],
    b = draft.cues[index];
  const changes: string[] = [];
  const line = (key: string, x: string, y: string) => {
    if (x !== y) changes.push(`<li><span>${esc(key)}</span><s>${esc(x)}</s><strong>${esc(y)}</strong></li>`);
  };
  const format = (v: number | undefined) => (v === undefined ? 'Auto' : String(+v.toFixed(3)));
  if (before.colors.join() !== after.colors.join())
    changes.push(`<li><span>Palette</span>${swatches(before.colors)}${swatches(after.colors)}</li>`);
  line('Level', format(before.level * 100) + '%', format(after.level * 100) + '%');
  line('Effect', effects[before.effect], effects[after.effect]);
  line('Speed', format(before.speed) + '×', format(after.speed) + '×');
  line('Fade', format(a.fade) + ' s', format(b.fade) + ' s');
  line('Motion', moves[before.movement ?? 'auto'], moves[after.movement ?? 'auto']);
  line('Signal', signals[before.signal], signals[after.signal]);
  line('Blend', blends[before.blend], blends[after.blend]);
  line('Pattern', before.gobo ? patterns[before.gobo] : 'Auto', after.gobo ? patterns[after.gobo] : 'Auto');
  for (const key of ['travel', 'phase', 'zoom', 'spread', 'amount'] as const)
    line(key[0].toUpperCase() + key.slice(1), format(before[key]), format(after[key]));
  return `<div class="cm-line"><strong>${esc(source)} · ${draft.summary}</strong>
    ${draft.changes.length > 1 ? `${button('reviewBack', 'SkipBack', 'Previous change', '')}${row + 1} / ${draft.changes.length}${button('reviewNext', 'SkipForward', 'Next change', '')}` : ''}</div>
    <p class="cm-note">${index + 1}. ${esc(a.name)} · ${esc(before.name)}</p>
    <ul><li><span>Setting</span><span>Before</span><span>After</span></li>${changes.join('')}</ul>
    <div class="cm-line">${button('accept', 'Check', 'Apply all reviewed changes', 'Apply changes', 'cm-primary')}
    ${button('discard', 'RotateCcw', 'Discard this proposal', 'Discard')}</div>`;
}

function refine(c: Cue, i: number, l: Layer, cues: Cue[]) {
  const label = section(c).split('/').slice(1).join('/');
  const last = Math.min(cues.length, i + 4);
  return `<details class="cm-refine" data-m="refine">
    <summary>${icon('Sparkles', 14)}Refine this look or a section</summary>
    <div class="cm-grid">
      ${menu('scope', 'Cues', { cue: 'Current cue', section: 'All returns · ' + label, through: 'Through cue…', show: 'Whole show' }, 'cue')}
      ${menu('match', 'Layers', { named: 'Named · ' + l.name, lead: 'Lead in each cue', all: 'All layers', ...groups }, 'named')}
      <div data-m="untilRow" hidden>${number('until', 'Through cue number', last, i + 1, cues.length, 1)}</div>
      ${menu('harmony', 'Palette', { keep: 'From direction', copy: 'Use selected palette', ...schemes }, 'keep')}
      <label>Base hue<input data-m="seed" type="color" value="${esc(l.colors[0])}"></label>
    </div>
    <label>Direction<input data-m="adjustment" type="text" maxlength="400" placeholder="20% dimmer, half speed"></label>
    <div class="cm-line cm-shortcuts">
      ${button('less', 'SlidersHorizontal', 'Reduce levels by 20%', '−20% level')}
      ${button('still', 'Pause', 'Hold moving heads at their focus', 'Hold focus')}
      ${button('smooth', 'Repeat2', 'Use a two-second cue fade', '2 s fade')}
    </div>
    <div class="cm-line">${button('review', 'Eye', 'Review a browser adjustment', 'Review')}
      ${isLauncher() ? button('suggest', 'Sparkles', 'Ask the local model for a revision', 'Ask local AI') : ''}
    </div>
    <p class="cm-note">Review before applying. Fades affect the whole cue. A chosen palette overrides colors in the direction.</p>
    <div data-m="reviewPanel" class="cm-review" role="status" hidden></div>
  </details>`;
}

export function cueForm(
  c: Cue,
  i: number,
  layer: number,
  duration: number,
  cues: Cue[] = [c],
  roles: Layer['target'][] = [],
) {
  const l = c.layers[layer];
  const choices: Record<string, string> = { all: 'All fixtures' };
  for (const role of roles) if (role !== 'all') choices[role] = groups[role];
  if (l.target !== 'all' && !choices[l.target]) choices[l.target] = groups[l.target] + ' · unavailable';
  const length = (cues[i + 1]?.time ?? duration) - c.time;
  return `<div class="cm-line"><strong>Edit cue ${i + 1}</strong>
    ${button('add', 'Plus', 'Duplicate this look at the playhead', 'Add here')}
    ${i ? button('remove', 'Trash2', 'Delete cue', '') : ''}
    ${button('undo', 'Undo2', 'Undo edit', '')}
    ${button('redo', 'Redo2', 'Redo edit', '')}
    ${button('done', 'Check', 'Finish editing', 'Done')}</div>
    ${refine(c, i, l, cues)}
    <div class="cm-editgrid">
      <label>Name<input data-m="name" maxlength="256" value="${esc(c.name)}"></label>
      ${i ? number('time', 'Start (s)', c.time, 0, duration) : '<label>Start (s)<input disabled value="0"></label>'}
      ${number('fade', 'Fade (s)', c.fade, 0, 120)}
      ${cues[i + 1] ? number('length', 'Duration (s)', length, 0.001, duration, 0.001) : `<label>Duration (s)<input disabled value="${+length.toFixed(3)}"></label>`}
      ${menu('layer', 'Layer', Object.fromEntries(c.layers.map((l, i) => [i, l.name + ' · ' + (l.mask ? l.mask.length + ' fixtures' : l.target === 'all' ? 'All' : groups[l.target])])), String(layer))}
      <label>Layer name<input data-m="layerName" maxlength="256" value="${esc(l.name)}"></label>
      ${l.mask ? `<label>Named selection<input disabled value="${l.mask.length} fixtures"></label>` : menu('lights', 'Fixture group', choices, l.target)}
      ${menu('state', 'Layer output', { on: 'Enabled', off: 'Muted' }, l.enabled ? 'on' : 'off')}
      ${menu('effect', 'Effect', effects, l.effect)}
      ${menu('movement', 'Moving heads', moves, l.movement ?? 'auto')}
      ${number('travel', 'Travel (%)', Math.round((l.travel ?? 0.65) * 100), 0, 100, 1)}
      ${number('phase', 'Phase (%)', Math.round((l.phase ?? 0.55) * 100), 0, 100, 1)}
      ${number('zoom', 'Lens (°)', l.zoom ?? 7, 2, 60, 0.5)}
      ${menu('signal', 'Respond to', signals, l.signal)}
      ${number('amount', 'Response (%)', l.amount * 100, 0, 100, 1)}
      ${menu('mix', 'Blend', blends, l.blend)}
      <label>Palette<span class="cm-colors">${l.colors.map((v, i) => `<input aria-label="Color ${i + 1}" data-m="color${i}" type="color" value="${v}">`).join('')}</span></label>
      ${number('level', 'Level (%)', l.level * 100, 0, 100, 1)}
      ${number('speed', 'Speed (×)', l.speed, 0, 4, 0.05)}
      ${menu('optic', 'Studio pattern', { inherit: 'Fixture default', ...patterns }, l.gobo ?? 'inherit')}
    </div>`;
}

export function cueList(cues: Cue[]) {
  return cues.map((c, i) => `<option value="${i}">${clock(c.time)} · ${esc(c.name)}</option>`).join('');
}

// All static geometry stays on this canvas. Seeking only moves one DOM line.
export function drawTape(canvas: HTMLCanvasElement, peaks: Float32Array, cues: Cue[], duration: number) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i],
      a = (w * c.time) / duration,
      b = (w * (cues[i + 1]?.time ?? duration)) / duration;
    const [one, two, three] = c.layers[lead(c)].colors;
    const grad = ctx.createLinearGradient(a, 0, b, 0);
    grad.addColorStop(0, one);
    grad.addColorStop(0.6, two);
    grad.addColorStop(1, three);
    ctx.fillStyle = grad;
    ctx.globalAlpha = 0.24;
    ctx.fillRect(a, 0, b - a, h);
    ctx.globalAlpha = 1;
    ctx.fillRect(a, h - 15, Math.max(2, b - a - 2), 15);
    ctx.fillStyle = '#d3ece555';
    ctx.fillRect(a, 0, 2, h - 16);
  }
  ctx.fillStyle = '#abf6e5';
  for (let x = 0; x < w; x += 5) {
    let peak = 0;
    for (let i = Math.floor((x / w) * peaks.length); i < Math.ceil(((x + 5) / w) * peaks.length); i++)
      peak = Math.max(peak, peaks[i] ?? 0);
    const bar = Math.max(3, (h - 26) * peak);
    ctx.fillRect(x, (h - 16 - bar) / 2, 3, bar);
  }
}
