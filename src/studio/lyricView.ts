import { cameraAngles } from './gpu/camera';
import { groups, type Show } from './model';
import { lyricShapes } from './lyrics';
import { clock, esc, icon, opts, type Icon } from './ui';

function button(id: string, glyph: Icon, label: string, title = label, cls = '') {
  return `<button type="button" id="ly-${id}" title="${title}" aria-label="${title}" class="${cls}">${icon(glyph, 16)}${label ? `<span>${label}</span>` : ''}</button>`;
}
export function lyricView(s: Show, local: boolean) {
  return `<div class="ly-top">
  <h2>${icon('ListMusic', 19)}Lyrics</h2><span class="ly-song">${esc(s.name)}</span>
  <div class="ly-group">${button('undo', 'Undo2', '', 'Undo lyric edit')}${button('redo', 'Redo2', '', 'Redo lyric edit')}</div>
  ${button('original', 'Eye', 'Original', 'Compare with the original show')}
  <div class="ly-group"><button type="button" id="ly-close">Cancel</button>${button('apply', 'Check', 'Apply', 'Apply lyrics and accents', 'primary')}</div>
 </div>
 <section class="ly-script" aria-label="Lyric script">
  <div class="ly-tools">${button('import', 'FolderOpen', 'Import', 'Import or paste lyrics')}${button('export', 'Download', 'LRC', 'Export timed lyrics as LRC')}<span id="ly-count"></span>
   ${button('add', 'Plus', 'Line', 'Insert a line after the selection')}</div>
  <label class="ly-filter">${icon('Search', 15)}<input id="ly-search" type="search" autocomplete="off" placeholder="Find a word or phrase" aria-label="Find a word or phrase"><span id="ly-matches"></span></label>
  <div id="ly-lines" aria-label="Lines"></div>
  <div class="ly-tap">${button('stamp', 'Drum', 'Tap line & advance', 'Time the selected line and advance (T)')}<kbd>T</kbd></div>
 </section>
 <div class="ly-stage">
   <select id="ly-camera" aria-label="Preview camera">${cameraAngles.map((a, i) => `<option value="${i}">${esc(a.name)}</option>`).join('')}</select>
   <span id="ly-label">Preview</span><div id="ly-subtitle"></div>
 </div>
 <section class="ly-controls" aria-label="Lyric timing and color">
  <div class="ly-transport">
   ${button('play', 'Play', '', 'Play or pause (Space)', 'primary')}${button('monitor', 'Volume2', '', 'Toggle audio monitor')}
   <div class="ly-clock"><b id="ly-time"></b><small> / ${clock(s.duration)}</small></div>
   <div class="ly-wave"><canvas id="ly-wave"></canvas><i id="ly-playhead"></i>
    <input type="range" min="0" max="${s.duration}" step="0.001" aria-label="Song position" id="ly-seek">
    <button type="button" id="ly-pin" aria-label="Move selected lyric" title="Drag to retime. Shift snaps to the beat. Left and Right nudge by 50 ms."></button>
   </div>
   ${button('zoom', 'Search', '8 s', 'Zoom to eight seconds around the playhead')}
   ${button('audition', 'Repeat2', 'Loop', 'Loop the selected line with a short lead-in')}
  </div>
  <div class="ly-edit" id="ly-edit">
   <div class="ly-text">
    <input type="text" id="ly-text" maxlength="240" aria-label="Selected words">
    <div class="ly-group">${button('earlier', 'ArrowLeft', '', '50 milliseconds earlier')}
    <input type="number" id="ly-start" placeholder="Untimed" min="0" max="${s.duration}" step="0.001" aria-label="Line time in seconds" title="Line time in seconds. Clear to remove timing.">
    ${button('later', 'ArrowRight', '', '50 milliseconds later')}</div>
    ${button('here', 'AudioLines', 'Set here', 'Use the current playhead time')}${button('remove', 'Trash2', '', 'Delete the selected line')}
   </div>
   <div class="ly-grade">
    <label>Apply to<select id="ly-scope" aria-label="Lines to edit">
     <option value="line">This line</option><option value="repeat">Repeats</option>
     <option value="matches">Search results</option><option value="all">All lines</option>
    </select></label>
    <label>Color<input id="ly-color" type="color" aria-label="Accent color"></label>
    <label>Accent<select id="ly-shape" aria-label="Accent shape"><option value="">None</option>${opts(lyricShapes, 'hit')}</select></label>
    <label>Fixtures<select id="ly-target" aria-label="Fixture group">${opts({ all: 'All lit', ...groups }, 'all')}</select></label>
    <label class="ly-level">Strength <output id="ly-percent"></output><input type="range" id="ly-level" min="0" max="100" step="1" aria-label="Strength"></label>
    <label>Seconds<input type="number" id="ly-duration" min=".1" max="12" step=".05" aria-label="Accent duration in seconds"></label>
   </div>
   <div class="ly-direct">${button('score', 'Sparkles', 'Score', 'Score selected lines from words and repetition in this browser')}
     <input id="ly-brief" placeholder="Gold sweep over 2 beats at 80%" maxlength="1600" aria-label="Lighting direction">
     ${button('direct', 'Paintbrush', 'Direct', 'Use a local direction')}
     ${local ? button('ai', 'Cpu', 'Ask AI', 'Send selected lines to the configured model') : ''}
   </div>
   <div class="ly-help"><b id="ly-selection"></b>
    <span id="ly-status" role="status"></span></div>
  </div>
  <div id="ly-blank"><h2>Light the words</h2><p>Import a timed script or paste one line per phrase. Play the song and press T as each line begins.</p>${button('paste', 'FileText', 'Add lyrics', 'Import or paste lyrics', 'primary')}</div>
 </section>
 <div id="ly-importer" hidden>
   <section>
    <h2>Import lyrics ${button('dismiss', 'X', '', 'Close import')}</h2>
    <p>Drop in a timed LRC, SRT or WebVTT file, or paste plain text and tap along. Full show exports include the words.</p>
    <label class="ly-file">${icon('Upload')} Choose text file<input type="file" id="ly-file" accept=".lrc,.vtt,.srt,.txt,text/plain,text/vtt"></label>
    <textarea id="ly-pastebox" maxlength="1048576" aria-label="Paste lyrics" placeholder="[00:39.740] Little green light&#10;[00:50.900] Who else did you tell?"></textarea>
    <p id="ly-check" role="status"></p>
    <div class="ly-group"><button type="button" id="ly-append">Append</button><button type="button" id="ly-replace" class="primary">Replace lines</button></div>
   </section>
 </div>`;
}
