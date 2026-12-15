import { icon, esc, opts, type Icon } from './ui';
import { factory } from './patchCommands';
import { groups, type Show } from './model';
import { touringChart } from './touring';
import type { Personality } from './personalities';

export function psButton(id: string, label: string, glyph?: Icon, cls = '', title = label) {
  return `<button type="button" data-ps="${id}" class="${cls}" title="${esc(title)}" aria-label="${esc(title)}">${glyph ? icon(glyph, 15) : ''}${esc(label)}</button>`;
}
const field = (k: string, label: string, html: string) => `<label for="ps-${k}">${label}${html}</label>`;
const num = (k: string, label: string, init: string, min = 0, max = 100000, step = '1', placeholder = '') =>
  field(
    k,
    label,
    `<input id="ps-${k}" type="number" min="${min}" max="${max}" step="${step}" value="${init}" placeholder="${placeholder}">`,
  );
const input = (k: string, label: string, desc: string) =>
  field(k, label, `<input id="ps-${k}" maxlength="240" placeholder="${esc(desc)}">`);
const select = (k: string, label: string, options: Record<string, string>, selected: string) =>
  field(k, label, `<select id="ps-${k}">${opts(options, selected)}</select>`);
const check = (k: string, label: string, checked = false) =>
  `<label class="ps-check"><input type="checkbox" id="ps-${k}" ${checked ? 'checked' : ''}>${label}</label>`;
export const psTabs = { map: 'Universe map', sheet: 'Equipment', changes: 'Changes' };
export const psTools = { route: 'Route', mode: 'Modes', details: 'Details', ai: 'AI' };
export const policies = { pack: 'Pack in sequence', preserve: 'Keep valid starts', holes: 'Fill gaps first' };
export const ordering = {
  number: 'Fixture number',
  reverse: 'Reverse number',
  address: 'DMX address',
  left: 'Left to right',
  snake: 'Serpentine',
};
export const descriptions = {
  pack: 'Continue from the previous end. Skip reserved channels and roll over when the next unit won’t fit.',
  preserve: 'Keep valid starts from the chosen address onward. Find space for the rest.',
  holes: 'Search again from the start for each unit. Smaller fixtures can fill gaps left by larger ones.',
};
const b = psButton;
export function psView(show: Show, songs: number | undefined, local: boolean) {
  const tabs: Record<keyof typeof psTabs, Icon> = { map: 'Grid2x2', sheet: 'Table2', changes: 'History' };
  return `<div class="ps-shell">
 <div class="ps-head"><span class="ps-mark">${icon('Cable', 21)}</span>
 <div class="ps-brand"><strong>Patch studio</strong><small>${songs ? songs + (songs === 1 ? ' song · ' : ' songs · ') : ''}${esc(show.name)}</small></div>
 <div id="ps-summary"></div><div class="ps-actions">
 ${b('undo', '', 'Undo2', '', 'Undo draft edit') + b('redo', '', 'Redo2', '', 'Redo draft edit')}
 <div class="ps-file">${b('files', 'Files', 'FolderOpen', 'ps-box')}
 <div id="ps-files" hidden>${b('upload', 'Import worksheet', 'Upload') + b('export', 'Worksheet · all', 'Download') + b('subset', 'Worksheet · selection', 'Download') + b('csv', 'Full patch CSV', 'Table2') + b('json', 'Show with draft', 'Save')}</div></div>
 ${b('review', 'Review', 'Check', 'ps-main') + b('close', '', 'X', '', 'Close patch studio')}</div></div>
 <div class="ps-desk">
 <div class="ps-left"><div class="ps-eyebrow">Fixture browser</div>
 <div id="ps-filters"></div>
 <div class="ps-range">${input('range', 'Select by number', '1, 4-8, 12')}${b('range', '', 'ArrowRight', 'ps-box', 'Select fixture numbers')}</div>
 </div>
 <div class="ps-center"><div class="ps-tabs">${Object.entries(psTabs)
   .map(([k, v]) => b(k, v, tabs[k as keyof typeof psTabs]))
   .join('')}<div id="ps-badge"></div></div>
 <div id="ps-map">
 <div class="ps-mapbar">${b('prevU', '', 'ChevronRight', 'ps-back', 'Previous occupied universe')}<label>Universe <input type="number" id="ps-u" min="1" max="32768" value="1"></label>${b('nextU', '', 'ChevronRight', '', 'Next occupied universe')}<small id="ps-used"></small>
 <div class="ps-spacer"></div>${b('sample', 'DMX', 'Gauge', '', 'Sample cue values') + b('findU', 'Locate', 'Scan', '', 'Go to first selected fixture') + b('inU', 'Select U', 'MousePointer2', '', 'Select this universe')}</div>
 <div id="ps-strip"></div>
 <div id="ps-sampling" hidden>
 <select id="ps-cue" aria-label="Sample cue">${show.cues.map((c, i) => `<option value="${i}">${i + 1} · ${esc(c.name)}</option>`).join('')}</select>
 <input id="ps-fraction" type="range" min="0" max="100" value="45" aria-label="Percent through cue">
 <span id="ps-percent"></span>
 ${check('blackout', 'Blackout') + b('bytes', '', 'Download', '', 'Export sampled values as CSV')}</div>
 <div id="ps-grid" role="group" aria-label="512 DMX channels"></div>
 <div id="ps-slot"></div>
 </div>
 <div id="ps-toolbar" class="ps-toolbar"><label class="ps-search">${icon('Search', 14)}<input id="ps-query" type="search" placeholder="Find by name, address or circuit" aria-label="Search fixtures"></label>
 ${b('select', 'Select all') + b('clear', 'Clear')}<div id="ps-count"></div></div>
 <div id="ps-review" hidden></div>
 <div id="ps-table"></div>
 <div class="ps-foot"><span id="ps-total"></span><div class="ps-spacer"></div>${b('prev', '', 'ChevronRight', 'ps-back', 'Previous page')}<span id="ps-pages"></span>${b('next', '', 'ChevronRight', '', 'Next page')}</div>
 </div>
 <div class="ps-right"><div class="ps-selected"><div class="ps-eyebrow">Selection</div><strong id="ps-selected"></strong><small id="ps-meta"></small></div>
 <div class="ps-tabs">${Object.entries(psTools)
   .map(([k, v]) => b(k, v, k === 'ai' ? 'Sparkles' : undefined))
   .join('')}</div>
 <div class="ps-tools"><div id="ps-route">
 <div class="ps-pair">${num('universe', 'Start universe', '1', 1, 32768) + num('channel', 'Channel', '1', 1, 512)}</div>
 ${select('policy', 'Placement', policies, 'pack')}<p id="ps-desc"></p>
 ${select('order', 'Order', ordering, 'number')}
 <div class="ps-pair">${num('gap', 'Gap · channels', '0', 0, 511) + num('limit', 'Starts per U', '', 0, 512, '1', 'No limit')}</div>
 ${check('separate', 'New universe for each group')}
 <details><summary>Universe boundary</summary>${num('last', 'Last universe', '', 1, 32768, '1', '32,768')}</details>
 ${b('compare', 'Compare placements', 'Table2', 'ps-box')}<div id="ps-choices" hidden></div>
 ${b('place', 'Route selection', 'Cable', 'ps-main')}
 <p>Unselected fixtures keep their addresses, including muted units.</p>
 </div>
 <div id="ps-mode" hidden>
 ${field('profile', 'Fixture & mode', '<select id="ps-profile"></select>')}
 <div id="ps-model"></div>
 ${b('importMode', 'Import GDTF, JSON or OFL ZIP', 'Upload', 'ps-box')}
 ${check('retain', 'Keep current enabled states')}
 ${check('repatch', 'Repatch with Route settings', true)}
 <small id="ps-placement"></small>
 ${b('compareMode', 'Compare with new modes', 'Table2', 'ps-box')}<div id="ps-newChoices" hidden></div>
 ${b('swap', 'Replace modes', 'Settings2', 'ps-main')}
 <p>New modes start muted unless you keep their states. Verify the fixture chart, power and focus before connecting.</p>
 </div>
 <div id="ps-details" hidden>
 ${input('label', 'Name prefix', 'Side wash → Side wash 01')}
 <div class="ps-pair">${input('circuit', 'Circuit', 'LX') + num('every', 'Units / circuit', '', 1, 8192, '1', 'One circuit')}</div>
 <div class="ps-pair">${num('watts', 'Watts / unit', '', 0, 100000, 'any', 'Unchanged') + num('cable', 'Cable / unit (m)', '', 0, 100000, 'any', 'Unchanged')}</div>
 ${input('focus', 'Focus notes', 'Downstage edge')}
 ${select('state', 'Fixture state', { keep: 'Keep current', mute: 'Mute', enable: 'Enable' }, 'keep')}
 ${b('write', 'Update selection', 'PencilRuler', 'ps-main')}
 <p>Blank fields stay unchanged. Edit cells individually in Equipment. Numbering follows fixture order.</p>
 </div>
 <div id="ps-ai" hidden>
 ${local ? `<label>Describe your edits<textarea id="ps-brief" rows="4" maxlength="1000" placeholder="Label Stage left and assign circuits LX every 8"></textarea></label>${b('ask', 'Draft with AI', 'Sparkles', 'ps-ai-button')}<p>Selected model · receives your prompt, counts, groups, types and starting address.</p>` : '<p>Use the Windows launcher for AI. Edit or run the same commands here.</p>'}
 <label>Editable commands<textarea id="ps-lines" rows="6" spellcheck="false" placeholder="label Stage left&#10;circuits LX every 8"></textarea></label>
 <div class="ps-examples">${b('sampleRoute', 'Space units') + b('sampleNotes', 'Label & circuit') + b('sampleMode', 'Rivale 42')}</div>
 ${b('run', 'Stage commands', 'Check', 'ps-main')}
 <details><summary>Command reference</summary><p>One line per action. A mode swap mutes the fixture. Addressing runs last. Use Route for custom universe boundaries.</p>
 <pre>label Stage left
 circuit LX
 circuits LX every 6
 focus Downstage
 watts 225
 cable 5.5
 mode rivale-42
 patch 3.001 pack snake gap 0 limit 0 together</pre><p>Choose circuit or circuits. Placement accepts pack, preserve or holes. Order accepts number, reverse, address, left or snake. Use separate to split groups. Limit 0 removes the cap on starts.</p><p>${factory.map((p) => esc(p.catalog)).join(' · ')}</p></details>
 </div></div></div></div>
 <div class="ps-status"><span id="ps-message" role="status"></span><small>${songs ? 'Enabled songs only' : 'Draft'} · No device output</small></div>
 <input id="ps-worksheet" type="file" accept=".csv,text/csv" hidden><input id="ps-modeFile" type="file" accept=".gdtf,.json,.zip" hidden>
 </div>`;
}
export function psModel(p: Personality | 'package') {
  if (p === 'package')
    return `<div class="ps-model"><b>Touring package</b><p>Generic moving heads only</p>${[
      ['Overhead', 'Ayrton Rivale · 42'],
      ['Side towers', 'VL3600 · 49'],
      ['Footlights', 'Rogue R2X Wash · 15'],
    ]
      .map(([group, m]) => `<span>${group}<b>${m}</b></span>`)
      .join('')}</div>`;
  const chart = touringChart(p);
  return `<div class="ps-model"><small>${esc(p.manufacturer)}</small><b>${esc(p.name)}</b><p>${esc(p.mode)} · ${p.channels.length} channels · ${p.cells} cell${p.cells === 1 ? '' : 's'}</p>
 ${chart ? `<a href="${esc(chart.url)}" target="_blank" rel="noopener noreferrer">Manufacturer chart ↗</a>` : 'Review imported channel mapping'}
 <details><summary>Channels</summary>${p.channels.map((ch, i) => `<span>${i + 1} · ${esc(ch.name)}<b>${esc(ch.role)}${ch.range ? ' ' + ch.range[0] + '–' + ch.range[1] + ' (' + (ch.role.endsWith('Rot') || ['pan','tilt','zoom'].includes(ch.role) ? ch.range[2] + '→' + ch.range[3] + '°)' : Math.round(ch.range[2] * 100) + '→' + Math.round(ch.range[3] * 100) + '%)') : ch.value === undefined ? '' : ' ' + ch.value}</b></span>`).join('')}</details></div>`;
}
export function psCell(i: number, key: string, label: string, value: string | number) {
  const attr = `data-ps-cell="${i}:${key}" aria-label="${esc(label)} · ${i + 1}"`;
  return key === 'group'
    ? `<select ${attr}>${opts(groups, value)}</select>`
    : `<input ${attr} value="${esc(value)}" ${typeof value === 'number' ? 'type="number" step="any"' : ''}>`;
}
