import { dialog, icon, esc, pad, opts, type Icon } from './ui';
import { groups, roles, type Show } from './model';
import { markable, markLanes } from './marks';
import { cameraAngles } from './gpu/camera';
import { lens, projectedName } from './heads';
import type { Frame } from './engine';
import { frameArea } from './framing';

const b = (id: string, text: string, glyph?: Icon, cls = '', hint = text) =>
  `<button type="button" id="${id}" title="${esc(hint)}" aria-label="${esc(hint)}" class="${cls}">${glyph ? icon(glyph, 15) : ''}${esc(text)}</button>`;
const pick = (id: string, label: string, choices: Record<string, string>, initial = '0') =>
  `<select id="${id}" title="${label}" aria-label="${label}">${opts(choices, initial)}</select>`;
export const modes = { early: 'Early', defined: 'From cue', late: 'Late' };
export const laneName = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);
export function markView(s: Show, local: boolean, listen: boolean, title: string) {
  const cameras = {
    ...Object.fromEntries(cameraAngles.map((a, i) => [i, a.name])),
    plot: 'Elevation',
    plan: 'Top plot',
  };
  const banks = Object.fromEntries(
    roles.filter((r) => s.fixtures.some((f) => markable(f) && f.group === r)).map((r) => [r, groups[r]]),
  );
  const cues = Object.fromEntries(s.cues.map((q, i) => [i, pad(i + 1) + '  ' + q.name]));
  const number = (name: string) =>
    `<label>${laneName(name)} (s)<input type="number" id="mk-${name}" min="0" max="120" step="any" required></label>`;
  return `<div class="cm-head">
 <div class="cm-brand">${icon('Spotlight', 20)}<strong>Move in black</strong></div>
 <div class="cm-show">${esc(s.name)}</div><span class="cm-bpm">${s.bpm} BPM</span>
 <div class="cm-flex"></div><small id="cm-tally"></small>
 ${b('cm-undo', '', 'Undo2', '', 'Undo mark edit') + b('cm-redo', '', 'Redo2', '', 'Redo mark edit') + b('cm-download', '', 'Download', '', 'Download draft show') + b('cm-save', 'Apply', 'Check', 'cm-main', 'Apply marks') + b('cm-close', '', 'X', '', 'Close mark editor')}
 </div>
 <div class="cm-bank"><div class="cm-subtitle"><b>Destination cues</b><small>${s.cues.length} cues</small></div><div id="cm-rail"></div></div>
 <div class="cm-stage">
 <div class="cm-stage-bar"><div class="cm-segment">${b('mk-bypass', 'Bypass', undefined, '', 'Rehearse without marks') + b('cm-before', 'Original') + b('cm-after', 'Draft')}</div><div class="cm-flex"></div>${pick('cm-camera', 'Camera', cameras)}</div>
 <div class="mk-probe" id="mk-probe">
  <svg viewBox="0 0 94 52" aria-hidden="true"><path d="M3 26H91M47 4V48" stroke="#787a92" stroke-dasharray="2 3"/><rect x="2" y="3" width="90" height="46" fill="none" stroke="#6d7085" rx="4"/><g id="mk-dot"><circle r="7" fill="#7de5d349"/><circle r="3" fill="#7de5d3"/></g></svg>
  <div><b id="mk-light"></b><span id="mk-angles"></span><small id="mk-lens"></small></div>
 </div>
 <div class="cm-caption"><small id="cm-playing"></small><strong id="cm-name"></strong><span class="cm-flex"></span><b id="mk-phase"></b></div></div>
 <div class="cm-transport">
 ${b('cm-prev', '', 'SkipBack', '', 'Previous destination') + b('cm-play', '', 'Pause', 'cm-play', 'Play or pause') + b('cm-next', '', 'SkipForward', '', 'Next destination')}
 <span id="cm-time"></span><input id="cm-scrub" aria-label="Seek rehearsal" type="range" min="0" max="1" step=".0001">
 ${pick('cm-scope', 'Loop', { context: 'Reveal', move: 'Move only', song: 'Full song' }, 'context')}
 ${listen ? b('cm-listen', '', 'VolumeX', '', 'Monitor ' + title) : ''}
 </div>
 <div class="cm-side">
 <div class="cm-title"><label>Destination cue${pick('mk-current', 'Destination cue', cues)}</label><div id="cm-description"></div></div>
 <div class="cm-tabs">${b('mk-edit', 'Design', 'SlidersHorizontal') + b('mk-auto', 'Auto', 'Spotlight') + b('mk-direct', local ? 'AI' : 'Direct', 'Sparkles')}</div>
 <div class="cm-scroll">
 <div id="mk-selection">
 <div class="mk-inline"><b>Fixtures</b><small id="mk-count"></small></div>
 <div class="mk-inline"><input id="mk-range" placeholder="1–8, 12" aria-label="Fixture numbers" autocomplete="off">${pick('mk-group', 'Select fixtures', { choose: 'Select…', all: 'All heads', eligible: 'With dark time', marked: 'Marked', ...banks }, 'choose')}</div>
 <label class="mk-monitor">Inspect<select id="mk-watch" aria-label="Inspect head"></select></label>
 </div>
 <div id="mk-editor">
 <div class="mk-inline"><b>Start</b><div class="cm-segment">${b('mk-early', 'Early') + b('mk-defined', 'From cue') + b('mk-late', 'Late')}</div></div>
 <label id="mk-from-field" hidden>Dark cue<select id="mk-from" aria-label="Dark source cue"></select></label>
 <p id="mk-tip"></p>
 <div class="mk-numbers">${number('delay') + number('duration') + number('settle')}</div>
 <div class="mk-inline"><b>Attributes</b>${b('mk-all', 'All') + b('mk-position', 'Position') + b('mk-beam', 'Beam')}</div>
 <div class="mk-lanes">${markLanes.map((k) => b('mk-' + k, laneName(k))).join('')}</div>
 <div id="mk-fit" role="status"></div>
 <div class="mk-actions">${b('mk-clear', 'Clear', 'Trash2', 'cm-box', 'Clear marks on selection') + b('mk-set', 'Set mark', 'Check', 'cm-main', 'Set mark on selection')}</div>
 <div class="mk-actions">${b('mk-copy', 'Copy', 'Copy', 'cm-box', 'Copy mark from inspected fixture') + b('mk-paste', 'Paste', 'Layers', 'cm-box', 'Paste mark settings on selection')}</div>
 <details><summary>How marks work</summary><p>Choose the cue where a beam returns. Its focus and beam settings are the destination. Early starts after the fade down. Late reserves time to settle before the reveal. From cue waits for a specific dark cue. Delay sets a minimum wait after darkness or the chosen cue.</p>
 <p>Only marks that fit will play. Short or blocked marks stay editable. Main cues only. Executor snapshots omit marks. Rehearse early calls, motor speed and each patched channel on the rig.</p></details>
 </div>
 <div id="mk-score" hidden>
 <b>Find dark intervals</b>
 <p>Use the song tempo to prepare unmarked heads for their next entrance. Each move spans up to four beats, with time left to settle. Existing marks stay intact.</p>
 ${b('mk-score-cue', 'Auto-mark selection', 'Sparkles', 'cm-main') + b('mk-score-show', 'Auto-mark all cues', 'Layers', 'cm-box', 'Scan all cues for the selected fixtures')}
 <p>Move timing is a suggestion. Actual motor speed and supported optics depend on the fixture mode.</p>
 <div id="mk-review"></div>
 </div>
 <div id="mk-ask" hidden>
 <label>Describe the move<textarea id="mk-brief" maxlength="1600" rows="4" placeholder="Move after 0.2 seconds over 2 seconds with 0.25 to settle using pan and tilt"></textarea></label>
 <div class="mk-actions">${b('mk-example', 'Try a move', undefined, 'cm-box') + b('mk-slower', 'Make slower', undefined, 'cm-box')}</div>
 ${b('mk-write', local ? 'Ask AI' : 'Draft command', 'Sparkles', 'cm-box')}
 <p>${local ? 'Uses your configured model. A built-in parser can handle simple requests if the model fails.' : 'Use plain English or edit the command below. Run the local Studio launcher for model access.'}</p>
 <label>Editable command<textarea id="mk-command" rows="3" maxlength="4096" spellcheck="false"></textarea></label>
 ${b('mk-run', 'Preview on selection', 'Play', 'cm-main')}
 <p id="mk-feedback" role="status"></p>
 <details><summary>Command format</summary><p>Enter fixture numbers, then early, late or from and a cue number. Follow with delay, duration and settle in seconds, then attributes.</p><p>1-6 from 2 0.1 1.5 0.3 pan,tilt</p><p>Use duration 2 or stretch 125 to revise existing marks. The command must match your fixture selection.</p></details>
 </div>
 </div></div>
 <div class="cm-dock mk-dock">
 <div class="mk-inline mk-top"><strong>Move schedule</strong><small id="mk-total"></small><div class="cm-flex"></div><span class="mk-key"><i></i>Travel<i></i>Settle</span>${pick('mk-snap', 'Snap to beat', { free: 'Free', quarter: '¼ beat', beat: 'Beat' }, 'quarter')}</div>
 <div id="mk-chart"><div id="mk-axis"></div><div id="mk-rows"></div></div>
 <div class="mk-inline mk-foot"><b id="mk-tag"></b><span id="mk-span"></span><div class="cm-flex"></div>${b('mk-start', 'Start', 'SkipBack', 'cm-box', 'Seek to move start') + b('mk-end', 'Ready', 'SkipForward', 'cm-box', 'Seek to end of settle') + b('mk-go', 'GO', 'Play', 'cm-box', 'Seek to destination cue')}</div>
 </div>
 <div class="cm-status"><span id="cm-status" role="status"></span><small>${esc(title)} · Preview</small></div>`;
}

export function readMarkProbe(show: Show, i: number, frame: Frame, black: boolean) {
  const out = document.getElementById('mk-probe'),
    f = show.fixtures[i];
  if (!out || !f || !dialog.open) return;
  const aim = frame.aim.get(f.id);
  const rgb = frame.rgb.get(f.id);
  const peak = rgb ? Math.max(rgb[0], rgb[1], rgb[2]) : 0;
  const write = (id: string, value: string) => {
    const e = document.getElementById(id)!;
    if (e.textContent !== value) e.textContent = value;
  };
  write(
    'mk-light',
    '#' +
      (i + 1) +
      ' · ' +
      (black
        ? 'Blackout'
        : !f.enabled
          ? 'Disabled'
          : peak
            ? 'Lit ' + Math.round((100 * peak) / 255) + '%'
            : 'Dark'),
  );
  if (!aim) {
    write('mk-angles', 'No pose');
    write('mk-lens', '');
    return;
  }
  const dot = document.getElementById('mk-dot')!;
  dot.setAttribute('transform', `translate(${47 + (aim.pan * 43) / 180},${26 - (aim.tilt * 21) / 90})`);
  write('mk-angles', 'Pan ' + aim.pan.toFixed(1) + '° · Tilt ' + aim.tilt.toFixed(1) + '°');
  write(
    'mk-lens',
    'Zoom ' + (aim.zoom ?? lens(f)).toFixed(1) + '° · Iris ' + Math.round((aim.iris ?? 1) * 100) + '%',
  );
  out.title =
    f.name +
    ' · ' +
    projectedName(aim.gobo) +
    ' · Frost ' +
    Math.round(100 * (aim.frost ?? 0)) +
    '% · Frame ' +
    Math.round(100 * (aim.framing ? frameArea(aim.framing) : 1)) +
    '% open';
}
