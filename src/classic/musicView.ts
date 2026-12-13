import { isLauncher } from '../studio/audio';
import { type Cue, effects, signals } from '../studio/model';
import { type Direction, styles, sceneNames } from '../studio/score';
import { schemes } from '../studio/harmony';
import { clock, esc, icon, opts, type Icon } from '../studio/ui';
import { lead } from './musicTimeline';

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

export function cueForm(c: Cue, i: number, layer: number, duration: number) {
  const l = c.layers[layer];
  return `<div class="cm-line"><strong>Edit cue ${i + 1}</strong>
    ${button('add', 'Plus', 'Duplicate this look at the playhead', 'Add here')}
    ${i ? button('remove', 'Trash2', 'Delete cue', '') : ''}
    ${button('undo', 'Undo2', 'Undo edit', '')}
    ${button('done', 'Check', 'Finish editing', 'Done')}</div>
    <div class="cm-editgrid">
      <label>Name<input data-m="name" maxlength="256" value="${esc(c.name)}"></label>
      ${i ? number('time', 'Start (s)', c.time, 0, duration) : '<label>Start (s)<input disabled value="0"></label>'}
      ${number('fade', 'Fade (s)', c.fade, 0, 120)}
      ${menu('layer', 'Layer', Object.fromEntries(c.layers.map((l, i) => [i, l.name])), String(layer))}
      ${menu('effect', 'Effect', effects, l.effect)}
      ${menu('signal', 'Respond to', signals, l.signal)}
      <label>Palette<span class="cm-colors">${l.colors.map((v, i) => `<input aria-label="Color ${i + 1}" data-m="color${i}" type="color" value="${v}">`).join('')}</span></label>
      ${number('level', 'Level (%)', l.level * 100, 0, 100, 1)}
      ${number('speed', 'Speed (×)', l.speed, 0, 4, 0.05)}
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
