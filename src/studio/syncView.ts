import { syncTakeIndices } from './syncEdit';
import { icon, esc, pad, opts, type Icon } from './ui';
import { atCode, getClock, rateName } from './syncClock';
import { events, markerBase, names, type Edit, type Kind } from './syncDesk';
import { rates } from './timecode';
import type { Show } from './model';
import { cameraAngles } from './gpu/camera';
const b = (id: string, text: string, glyph?: Icon, cls = 'cm-box', hint = text) =>
  `<button type="button" id="${id}" title="${esc(hint)}" aria-label="${esc(hint)}" class="${cls}">${glyph ? icon(glyph, 15) : ''}${esc(text)}</button>`;
const sel = (id: string, title: string, options: Record<string, string>, value = '') =>
  `<select id="tc-${id}" title="${title}" aria-label="${title}">${opts(options, value)}</select>`;
export const tracks = ['cue', 'fx', 'take', 'mark'] as const;
export function eventList(s: Show, p: Edit, original: Show) {
  const clock = getClock(s),
    prior = events(original, p.kind),
    indices = p.kind === 'take' ? syncTakeIndices(original, s) : undefined;
  return (
    events(s, p.kind)
      .map((e) => {
        const active = p.kind === 'cue' ? p.ids.includes(e.index) : e.index === p.index;
        const changed =
          e.kind === 'mark'
            ? markerBase(original, clock.markers[e.index])?.at !== e.at
            : prior[indices?.[e.index] ?? e.index]?.at !== e.at;
        return `<button type="button" data-tc-item="${e.index}" title="${esc(e.hint + ' · ' + e.label)}" aria-pressed="${active}">
 <small>${pad(e.index + 1)}</small><i style="background:${e.color}"></i><span><b>${esc(e.label)}</b>
 <small>${atCode(clock, e.at)}${p.kind === 'take' ? ' · ' + e.hint.split(' ')[0] : ''}</small></span>${changed ? '<em aria-label="Changed"></em>' : active ? icon('AudioLines', 14) : ''}</button>`;
      })
      .join('') || '<p>No events in this track.</p>'
  );
}
const check = (id: string, label: string, checked = true) =>
  `<label class="tc-switch"><input id="tc-${id}" type="checkbox" ${checked ? 'checked' : ''}>${label}</label>`;
const field = (id: string, label: string, type = 'text', attrs = '') =>
  `<label>${label}<input id="tc-${id}" type="${type}" ${attrs} autocomplete="off" spellcheck="false"></label>`;
export function syncView(s: Show, title: string, local: boolean, monitor: boolean, file: boolean) {
  const cameras = {
    ...Object.fromEntries(cameraAngles.map((a, i) => [i, a.name])),
    plot: 'Elevation',
    plan: 'Top plot',
    pixels: 'Pixels',
  };
  const ratesList = Object.fromEntries(rates.map((r) => [r, rateName(r)]));
  return `<div class="cm-head">
 <div class="cm-brand">${icon('AudioWaveform', 21)}<strong>Timecode Studio</strong></div>
 <div class="cm-show">${esc(s.name)}</div><span class="cm-bpm">${+s.bpm.toFixed(2)} BPM</span>
 <div class="cm-flex"></div><small id="cm-tally"></small>
 ${b('cm-undo', '', 'Undo2', '', 'Undo timecode edit') + b('cm-redo', '', 'Redo2', '', 'Redo timecode edit') + b('cm-download', '', 'Download', '', 'Download draft show') + b('cm-save', 'Apply', 'Check', 'cm-main', 'Apply timecode edits') + b('cm-close', '', 'X', '', 'Close Timecode Studio')}
 </div>
 <div class="cm-bank"><div class="cm-subtitle">${sel('rail', 'Event list', names, 'cue')}<small id="tc-total"></small></div><div id="cm-rail"></div></div>
 <div class="cm-stage">
 <div class="cm-stage-bar"><div class="cm-segment">${b('cm-before', 'Original', undefined, '') + b('cm-after', 'Draft', undefined, '')}</div><div class="cm-flex"></div>
 <select id="cm-camera" aria-label="Camera">${opts(cameras, s.fixtures.length === 1 ? 'pixels' : '0')}</select></div>
 <div class="cm-caption"><small id="cm-playing"></small><strong id="cm-name"></strong><span class="cm-flex"></span><small id="tc-preview-fps" title="Stage renders per second"></small><small id="tc-rate-tag" title="Timecode frame rate"></small></div>
 </div>
 <div class="cm-transport">
 ${b('cm-prev', '', 'SkipBack', '', 'Previous cue') + b('cm-play', '', 'Play', 'cm-play', 'Play or pause') + b('cm-next', '', 'SkipForward', '', 'Next cue')}
 <button id="tc-head-code" title="Locate timecode" aria-label="Locate timecode"></button>
 <span id="cm-time"></span><input id="cm-scrub" type="range" min="0" max="${s.duration}" step="any" value="0" aria-label="Seek show">
 ${sel('loop', 'Rehearsal loop', { song: 'Full song', window: 'In view', hit: 'Around hit' }, 'hit')}
 ${monitor ? b('cm-listen', '', 'VolumeX', '', 'Monitor ' + title) : ''}
 </div>
 <div class="cm-side">
 <div class="cm-title"><div id="tc-filter">${sel('kind', 'Track', names, 'cue')}<select id="tc-event" aria-label="Selected event"></select></div>
 <div id="cm-description"></div></div>
 <div class="cm-tabs">
 ${b('tc-edit', 'Edit', 'SlidersHorizontal', '') + b('tc-ai', local ? 'AI' : 'Direct', 'Sparkles', '') + b('tc-file', 'Clock', 'Radio', '')}
 </div>
 <div class="cm-scroll">
 <div id="tc-edit-panel">
 <div id="tc-cue-tools">
 <div class="tc-line"><label>Edit cues${sel('scope', 'Which cues', { one: 'One cue', range: 'Cue range', peaks: 'Drops & finales', drop: 'Drops', build: 'Builds', breakdown: 'Breakdowns', all: 'All after first' }, 'one')}</label><b id="tc-count"></b></div>
 <div class="cm-pair" hidden id="tc-range">${field('first', 'First cue', 'number', 'min="2" step="1"') + field('last', 'Last cue', 'number', 'min="2" step="1"')}</div>
 </div>
 <div class="cm-pair">
 ${field('position', 'Event timecode', 'text', 'maxlength="11"') + field('second', 'Show seconds', 'number', 'min="0" step="any"')}
 </div>
 <div class="tc-nudge"><small>Nudge</small>${b('tc-back', '', 'ArrowLeft', 'cm-box', 'Nudge earlier') + sel('step', 'Nudge interval', { '1f': '1 frame', '5f': '5 frames', '.01': '10 ms', '.1': '100 ms', '1b': '1 beat', '.25b': '¼ beat' }, '1f') + b('tc-forward', '', 'ArrowRight', 'cm-box', 'Nudge later')}</div>
 <div class="tc-shift"><div id="tc-delta"></div><div class="tc-line">${b('tc-cursor', 'To playhead', undefined, 'cm-box', 'Move selected events to the playhead') + b('tc-align', 'Snap to beat')}</div>
 <div class="tc-line">${b('tc-near', 'To marker', undefined, 'cm-box', 'Move to the nearest marker')}
 ${file ? b('tc-hit', 'Find attack', 'AudioWaveform', 'cm-box', 'Match a nearby transient in the linked recording') : ''}</div>
 </div>
 <div id="tc-marker" hidden>${field('title', 'Marker name', 'text', 'maxlength="100"') + field('color', 'Marker color', 'color') + b('tc-remove', 'Delete marker', 'Trash2')}</div>
 <div class="tc-block"><strong>Rehearsal</strong><label class="tc-mobile">Loop ${sel('mobile-loop', 'Preview loop', { song: 'Full song', window: 'In view', hit: 'Around hit' }, 'hit')}</label>${check('replay', 'Preview recorded playbacks', false)}
 <div class="tc-line">${field('locate', 'Go to timecode', 'text', 'maxlength="11"') + b('tc-go', 'Go')}</div></div>
 </div>
 <div id="tc-ai-panel" hidden>
 <label>Direction<textarea id="tc-brief" rows="3" maxlength="1400" placeholder="Move the drop two frames earlier"></textarea></label>
 ${b('tc-ask', local ? 'Draft with AI' : 'Draft commands', 'Sparkles', 'cm-ai-button')}
 <small>${local ? 'Selected model · selection, sections, tempo, frame rate, origin and links.' : 'Built-in English phrases run in your browser. The local launcher adds model suggestions.'}</small>
 <div class="tc-line">${b('tc-early', 'Early drop') + b('tc-delay', 'Late build') + b('tc-lock', 'On beat')}</div>
 <label>Cue commands<textarea id="tc-lines" rows="3" placeholder="shift selected -2 frames" spellcheck="false"></textarea></label>
 ${b('tc-run', 'Preview edits', 'Play', 'cm-main')}
 <details><summary>Command reference</summary><p>Use shift selected -2 frames, shift 4-6 50 ms, snap peaks beat, snap peaks attack, snap selected marker, or move 3 01:00:07:12. Choose selected, all, a cue number, range, section or peaks for drops and finales. Attack needs a linked audio file. Each targeted cue finds its own nearest reference.</p></details>
 </div>
 <div id="tc-links" class="tc-block"><strong>When cues move</strong>
 ${check('fx', 'Move visual FX') + check('take', 'Move playback actions') + check('ripple', 'Ripple later cues', false)}
 <small>Linked events move with the cue where they start. Markers stay with the song.</small></div>
 <div id="tc-file-panel" hidden>
 <div class="cm-pair">${field('origin', 'Show starts at', 'text', 'maxlength="11"')}<label>Frames / sec${sel('rate', 'Frame rate', ratesList, '30')}</label></div>
 <div class="tc-line">${b('tc-zero', 'Start at zero') + b('tc-hour', 'Start at 1 hour')}</div>
 <div class="tc-block"><strong>Song references</strong>
 ${b('tc-sections', 'Mark sections', 'AudioWaveform')}
 <small>Create markers from each section change in the cue list. Existing markers stay in place.</small></div>
 <div class="tc-block"><strong>Linear timecode</strong>
 <small>Use the same frame rate as the source. Keep the timecode channel out of the audio mix. Studio never plays the LTC file.</small>
 <label>Read channel${sel('channel', 'LTC file channel', { '0': '1 · Left / mono', '1': '2 · Right', ...Object.fromEntries(Array.from({ length: 62 }, (_, i) => [String(i + 2), String(i + 3)])) }, '0')}</label>
 ${b('tc-inspect', 'Inspect LTC WAV', 'Upload')}
 <input id="tc-wav" type="file" accept=".wav" hidden>
 <div id="tc-report" hidden></div>
 ${b('tc-use', 'Use clock at file start')}
 <div class="tc-block"><strong>Clock export</strong>
 <div class="cm-pair"><label>Export range${sel('portion', 'Clock export range', { song: 'Full song', window: 'In view', test: 'First 10 s' }, 'song')}</label>
 ${field('preroll', 'Pre-roll (s)', 'number', 'min="0" max="120" step="any" value="0"')}</div>
 <div class="cm-pair"><label>Sample rate${sel('hz', 'LTC sample rate', {'44100':'44.1 kHz','48000':'48 kHz','96000':'96 kHz'},'48000')}</label>
 ${field('groups','User bits · hex','text','maxlength="8" pattern="[0-9a-fA-F]{8}" value="00000000"')}</div>
 <small id="tc-export-info"></small>
 ${b('tc-render', 'Save LTC WAV', 'Download')}
 </div>
 <small id="tc-wire-note"></small>
 <div id="tc-wire-panel" class="tc-block">
 <strong>MIDI timecode</strong>
 ${field('mtc-id','Full Frame device · 127 broadcasts','number','min="0" max="127" step="1" value="127"')}
 ${check('mtc-groups','Include LTC user bits in MIDI',false)}
 ${b('tc-mtc','Save MTC track · MIDI','Download')}
 <small>Uses the export range. Choose a sequencer that passes F7 escapes. Quarter frames reach every device on the chosen port.</small>
 <strong>ArtTimeCode</strong>
 <div class="cm-pair">
 ${field('source','Sender IPv4','text','value="127.0.0.2" maxlength="15"')}
 ${field('receiver','Player IPv4','text','value="127.0.0.3" maxlength="15"')}</div>
 ${field('stream','Stream · 0 is master','number','min="0" max="255" step="1" value="0"')}
 ${b('tc-art','Save player clock · JSON','Download')}
 <small>Uses the full show origin. The operator kit’s clock_send.py reads this config. Files alone never transmit.</small>
 </div>
 </div>
 <div class="tc-block"><strong>Handoff</strong>
 ${b('tc-csv', 'Event sheet · CSV', 'FileText')}
 <div class="tc-line">${b('tc-export', 'Save map') + b('tc-import', 'Open map')}</div>
 <input id="tc-json" type="file" accept=".json" hidden><small>A map replaces the draft clock and markers. Use the top download button for the complete show.</small></div>
 </div>
 <p id="tc-note" role="status" hidden></p>
 </div></div>
 <div class="cm-dock tc-dock">
 <div class="tc-toolbar">
 ${b('tc-add', 'Marker', 'Plus', 'cm-box', 'Add marker at playhead (M)')}
 <label>Snap ${sel('grid', 'Drag snap', { free: 'Free', frame: 'Frame', beat: 'Beat', quarter: '¼ beat' }, 'frame')}</label>
 <span id="tc-span"></span><div class="cm-flex"></div>
 ${b('tc-minus', '−', undefined, 'cm-box', 'Zoom out') + b('tc-zoom', '+', undefined, 'cm-box', 'Zoom in') + b('tc-fit', 'Fit') + b('tc-focus', 'Focus', undefined, 'cm-box', 'Zoom to selected event')}
 </div>
 <div class="tc-body">
 <div class="tc-headings"><small>Timecode</small>${b('tc-row-mark', 'Markers', undefined, '', 'Select markers')}<span>Audio</span>${b('tc-row-cue', 'Cues', undefined, '', 'Select lighting cues') + b('tc-row-fx', 'FX', undefined, '', 'Select visual effects') + b('tc-row-take', 'Take', undefined, '', 'Select playback actions')}</div>
 <div class="tc-map"><canvas id="tc-graph" aria-label="Event timeline. Select an event in the list for keyboard editing."></canvas><i id="tc-playhead"></i></div></div>
 <div class="tc-overview"><small>Overview</small><canvas id="tc-mini" aria-label="Drag to scroll the timeline" title="Drag to scroll"></canvas></div>
 </div>
 <div class="cm-status"><span id="cm-status" role="status"></span><small>${esc(title)} · Preview</small></div>`;
}
