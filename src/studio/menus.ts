import { configureStudy, studyModes } from './rockPatch';
import { buildPatch } from './patch';
import { isStudy } from './rockPlots';
import { isVenueStudy, roomOf, venueNotes } from './venueStudies';
import { type Show, type Layer, type Fixture, summarize, groups, effects, kinds } from './model';
import { schemes, harmony, hue, type Rule } from './harmony';
import { createShow, palettes, templates } from './presets';
import { dialog, btn, esc, field, icon, input, open, select, range, type Icon } from './ui';
import { type StudioAudio, isLauncher } from './audio';
import type { RoutePlan } from './dmxRoutes';
import type { StripOptions } from './strip';
import { usbProSupported } from './usbPro';
const item = (act: string, i: Icon, title: string, sub = '') =>
  `<button type="button" class="menuitem" data-act="${esc(act)}">${icon(i, 19)}<span>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${icon('ChevronRight', 14)}</button>`;
const submit = (act: string, label: string, i: Icon = 'Check') =>
  `<div class="end">${btn(act, i, label, label, 'primary')}</div>`;
export { project, resetTaskGuides } from './showMenu';
export function files() {
  open(
    'Show paperwork',
    `<h3>Fixture exchange</h3><p>Preview an MVR before importing. Check fixture modes, transforms and addresses before enabling imported profiles. CSV replaces the rig.</p>
    ${item('exchange', 'FolderOpen', 'File exchange', 'MVR with GDTF and scenery, Eos, QLC+, SVG, xLights and Ableton Live')}
    ${item('packages', 'FolderOpen', 'Production exchange', 'Modules, ZIP, CSV, MIDI markers and WebVTT')}
    ${item('buildSet', 'Box', 'Set designer', 'Import or export OBJ, DXF and GLB')}
    ${item('profiles', 'Settings2', 'Fixture profiles', 'Import GDTF, Open Fixture Library JSON or a custom channel map')}
    ${item('importMvr', 'Upload', 'Import MVR', 'Choose fixtures, scenery, both or a position update')}
    ${item('reviseMvr', 'FileText', 'Update MVR plot', 'Save changes only or return a revised copy with its original assets')}
    ${item('compareMvr', 'Grid3x3', 'Compare a returned MVR', 'Check profiles, IDs, addresses and moves without importing')}
    ${item('exportMvr', 'Box', 'Export MVR', 'Portable plot with GDTF patch profiles and scenic meshes')}
    ${item('importCsv', 'Table2', 'Import patch CSV', 'Use the columns in the exported sheet')}
    ${item('exportCsv', 'Download', 'Export patch CSV')}
    ${item('cueCsv', 'ListMusic', 'Export cues & focus CSV')}
    ${item('report', 'Printer', 'Print production packet', 'Plot, fixture list, circuits, cue list and focus notes')}`,
  );
}
export function mediaMenu(deck: import('./media').MediaDeck, s: Show) {
  const targetOptions = Object.fromEntries(
    Object.entries(groups).filter(([g]) => s.fixtures.some((f) => f.group === g)),
  );
  open(
    'Pixel mapping',
    `<h3>${icon('Clapperboard')} ${esc(deck.title || 'Local image or video')}</h3>
    <p>Map colors to the physical pixel positions in the plot. The image fills the venue. Videos loop silently with the show clock.</p>
    ${field('Map to', select('media.target', { all: 'All fixtures', ...targetOptions }, deck.target, 'Media target'))}
    ${range('media.opacity', deck.opacity, 'Opacity')}
    <p>The source stays in this tab. Reload your file after opening the show again.</p>
    <p><a href="./walls.html" target="_blank" rel="noopener">Wall Studio · AI video director ↗</a> · Edit cues, rehearse live takes and export EDLs. Preview only.</p>
    <div class="row wrap">${btn('mediaLoad', 'FolderOpen', deck.active ? 'Replace file' : 'Choose file', 'Open local image or video', 'primary')}
    ${deck.video ? btn('mediaRestart', 'RotateCcw', 'Restart', 'Restart video from here', 'box') : ''}
    ${deck.active ? btn('mediaStop', 'X', 'Clear', 'Remove mapping', 'box') : ''}</div>`,
  );
}
export function guide() {
  open(
    'Quick guide',
    `<h3>Find your way around</h3><p>Open Tools or press / to search. Try “cue 7”, “fixture 12”, “DMX 1.001” for a fixture start, “U1.035” for an individual channel or an app name. Use the pin beside a tool to keep it within reach. In Preview, opening a cue from search holds it for editing. Follow resumes the timeline.</p>
    <h3>Arrange your workspace</h3><p>On desktop, drag the edges of the side panels or the divider above playback. Double-click to reset a size. Choose Layout to swap panels and save arrangements for this view. Open Cue monitor from Tools for a read-only second screen.</p>
    <h3>Rehearse a song</h3><p>The demo starts muted. Click the speaker to listen, or click the song title to choose a recording or change shows. Drag across its waveform to scrub. Each colored block holds a separate look. Drag its left edge to retime it. Hold Shift to snap to beats.</p>
    <h3>Shape a look</h3><p>Choose a layer to edit its palette and response to music. The top layer draws last. Drag layers to reorder. Use Target to pick a group or a range of fixture numbers. Hold keeps your current cue active while the music plays. Follow restores time-based changes.</p>
    <h3>Refine generated cues</h3><p>Choose Refine in Design or Director. Choose a section and layers. Describe a palette, speed or movement, then review each change. Switch between Original and Proposed on stage, uncheck any changes to leave out and apply. Follow resumes the timeline.</p>
    <h3>Choreograph a phrase</h3><p>Click Motion in Layers to loop a cue, shape each beat and compare a draft on stage. Choose Same phrase to adjust returning hooks. Trim preserves your key times. Apply commits the complete draft as one change.</p>
    <h3>Build a rig</h3><p>Choose a template from the show menu. Drag on the 3D view to orbit. Drag a fixture in Plot to move it, or hold Shift to snap. Use the view menu below the plot to edit depth from above. In Patch, resolve red rows before connecting a DMX bridge.</p>
    <h3>Build a set and score effects</h3><p>Set adds editable objects or imports CAD meshes. FX opens the effects timeline. Score FX follows your cue structure. Drag clips to move, trim the edges, and choose Place to move a row in 3D. These effects stay in the visualizer. Production exchange shares modules and crew paperwork.</p>
    <h3>Work through a task</h3><p>In Preview, open Tools and choose a task. Check off any steps you finish. Reopen Tools and select First unchecked to highlight the next tool. For a changed drawing, compare the returned MVR and continue to CAD revision. Back to review keeps your choices. Save CAD review before closing an unfinished revision.</p>
    <h3>Run the show</h3><p>Live has manual cue pads and group faders. Open Show check and rehearse offline before connecting any outputs. Blackout pauses the Live cue stack. A song timeline keeps running. Disconnect before closing this tab.</p>
    <div class="keys">${[
      ['/', 'Find tools, cues, fixtures or files'],
      ['Space', 'Play or pause'],
      ['← / →', 'Previous or next cue'],
      ['B', 'Blackout / restore'],
      ['T', 'Tap tempo'],
      ['F', 'Expand / restore stage'],
      ['Shift + W', 'Workspace layout'],
      ['Ctrl / ⌘ + K', 'Show assistant'],
      ['J', 'Choreography'],
      ['I', 'Cue timing'],
      ['Y', 'Timecode Studio'],
      ['A', 'Song arc'],
      ['G / H', 'Live stack · GO / Hold'],
      ['M', 'Cue balance'],
      ['U', 'Patch studio'],
      ['E', 'Effects timeline'],
      ['L', 'Set list'],
      ['P', 'Shared palettes'],
      ['1–8', 'Live playback GO · Shift to hold full · Esc to release'],
      ['Ctrl + Z / Y', 'Undo / redo'],
      ['Ctrl + S', 'Export show'],
      ['?', 'Quick guide'],
    ]
      .map(([k, v]) => `<span>${v}</span><kbd>${k}</kbd>`)
      .join('')}</div>
    <h3>About Studio</h3><p>This is an independent project. Product names identify external equipment and workflows. No vendor affiliation, certification or endorsement is claimed.</p>
    <p><a href="./third-party-notices.txt" target="_blank" rel="noopener">Software licenses and notices</a> · <a href="https://www.etcconnect.com/IP/" target="_blank" rel="noopener noreferrer">ETC trademark and patent information</a></p>`,
  );
}
export function music(a: StudioAudio) {
  open(
    'Audio source',
    `<p>${esc(a.inputStatus)} · ${a.playing ? 'Running' : 'Paused'}</p>
    <h3>Audio for this show</h3>
    ${item('loadAudio', 'FileMusic', 'Music file', 'Scan an entire song for builds, changes and drops')}
    ${item('source:system', 'Monitor', 'Listen to PC or tab audio', 'Choose a playing tab or your entire screen and enable Share audio.')}
    ${isLauncher() ? item('source:spotify', 'AudioLines', 'Spotify Desktop', 'Only Spotify on this Windows PC') : ''}
    ${item('source:mic', 'Mic', 'Microphone or line input', 'Follow live instruments or an audio interface')}
    ${isLauncher() ? item('bridgeAudio', 'Radio', 'Bridge input', 'Spectrum from a local companion bridge') : ''}
    <p>In Preview, choosing a file or live input opens the Director. Keep the cues to edit them. Local files stay on this device.</p>
    ${range('sensitivity', a.sensitivity, 'Input gain', 3, '×', 0.2, 0.05)}
    ${item('lyrics', 'ListMusic', 'Lyrics', 'Time the words and score color accents · V')}
    <h3>Demo shows</h3>
    <div class="concert-choices">
    ${item('concert:showcase', 'Disc3', 'Nightfall · Showcase', 'Full festival show · Play from start · 3:02')}
    ${item('concert:touring', 'Disc3', 'Nightfall · Touring', 'Original festival lighting · 400 profiled units')}
    ${item('concert:nightfall', 'Disc3', 'Nightfall', 'Extended mix and saved edits · 3:02')}
    ${item('concert:who-else', 'Disc3', 'Who Else Did You Tell', 'Eric Rolph · 3:27')}
    </div>
    ${a.recordingHash ? `<h3>Compare Nightfall lighting</h3>
    <div class="concert-mixes">
    ${item('concert:voices', 'Layers', 'Three Voices', 'Wall, backline and ambient strips · 32 cues')}
    ${item('concert:redrocks', 'Eye', 'Red Rocks', 'Editable touring plot · 70 audience rows')}
    ${item('concert:generic', 'Cable', 'Generic rig', 'Original Red Rocks patch · 58 universes')}
    ${item('concert:counterpoint', 'Grid3x3', 'Counterpoint', 'Festival rig · 32 editable LED wall cues')}
    ${item('concert:stems', 'Sparkles', 'Stem mix', 'Separated instruments and eight-bar lookahead')}
    ${item('concert:concert', 'AudioLines', 'Encore', 'Trading beams and bass accents')}
    ${item('concert:base', 'Layers', 'Previous lighting', 'Same recording and 400-light rig')}
    </div>
    <p>Showcase starts at the beginning. Compare other mixes at the current song time. Edits save separately.</p>` : ''}
    <h3>Demo audio on this rig</h3>
    ${item('source:nightfall', 'Music2', 'Use Nightfall on this rig', 'Fit existing cues to the extended mix · 3:02')}
    ${item('source:demo', 'Music2', 'Use the original synth', 'Fit existing cues to the two-minute study')}
    <p>Demo shows have separate autosaves.</p>
    ${item('concert:nightfall-original', 'History', 'Nightfall · Original show', 'Open your two-minute demo and saved edits')}`,
  );
}
export function venue(s: Show) {
  open(
    'Venue settings',
    `<div class="trio">${(['width', 'height', 'depth'] as const).map((k) => field(k[0].toUpperCase() + k.slice(1) + ' (m)', input('venue.' + k, s.venue[k], k, 1, 1000))).join('')}</div>
    ${field('Background', select('venue.backdrop', { stage: 'Stage', rock: 'Canyon walls', black: 'Black box' }, s.venue.backdrop ?? 'stage', 'Background'))}
    <label class="check"><input type="checkbox" data-key="scenic" ${s.scenic ? 'checked' : ''}> Show arena scenery and audience</label>
    <p>These dimensions set the coordinate scale for the stage, plot and MVR exchange. Scenery only appears in the 3D preview.</p>
    ${submit('close', 'Done')}`,
  );
}
export function circuits(fs: Fixture[]) {
  const map = summarize(fs);
  open(
    'Circuit schedule',
    `<p>Totals use the entered ratings for all patched fixtures, including muted units. Template ratings and cable lengths are examples. Verify them against your equipment.</p>
    <table><thead><tr><th>Circuit</th><th>Qty</th><th>Watts</th><th>Cable (m)</th></tr></thead><tbody>
    ${[...map.circuits].map(([name, c]) => `<tr><td>${esc(name)}</td><td>${c.count}</td><td>${+c.watts.toFixed(1)}</td><td>${+c.cable.toFixed(1)}</td></tr>`).join('')}
    </tbody></table>`,
  );
}
export function editLayer(l: Layer) {
  open(
    l.name,
    `${field('Layer name', input('layer.name', l.name, 'Layer name'))}
    ${item('moveUp', 'ArrowUp', 'Move up')}${item('moveDown', 'ArrowDown', 'Move down')}
    ${item('duplicateLayer', 'Copy', 'Duplicate layer')}${item('removeLayer', 'Trash2', 'Delete layer')}`,
  );
}
export function choosePalette(seed = '#7733ff') {
  open(
    'Color palette',
    `<section class="harmony-box">
    <div class="labelrow"><h3>Color harmonies</h3><small>Choose a starting hue</small></div>
    <div class="hue-row"><span class="wheel"></span><input type="range" min="0" max="359" step="1" value="${Math.round(hue(seed))}" id="hue" aria-label="Starting hue"></div>
    <div class="chords" id="chords"></div>
    <div class="labelrow"><h3>Palette library</h3>${select('library', { curated: 'Curated', ...schemes, all: 'All · ' + palettes.length }, 'curated', 'Filter palette library')}</div>
    <div class="chords" id="library"></div></section>`,
    true,
  );
  const slider = dialog.querySelector<HTMLInputElement>('#hue')!;
  const menu = dialog.querySelector<HTMLSelectElement>('[data-key="library"]')!;
  const tile = (id: string, name: string, c: string[]) =>
    `<button data-act="${id}" title="${esc(name)}"><i style="background:linear-gradient(110deg,${c.join(',')})"></i>${esc(name)}</button>`;
  function refresh() {
    dialog.querySelector('#chords')!.innerHTML = (Object.keys(schemes) as Rule[])
      .map((k) => tile('harmony:' + k, schemes[k], harmony(Number(slider.value), k)))
      .join('');
  }
  function list() {
    const choice = menu.value;
    dialog.querySelector('#library')!.innerHTML = palettes
      .map((p, i) => {
        const rule = 'rule' in p ? p.rule : 'curated';
        return choice === 'all' || rule === choice ? tile('palette:' + i, p.name, p.colors) : '';
      })
      .join('');
  }
  slider.oninput = refresh;
  menu.onchange = list;
  refresh();
  list();
}
export function newShow() {
  const choices: [string, Icon, string, string][] = [
    ['strip120', 'Waves', 'LED strip', '120 pixels'],
    ['winter', 'House', 'Holiday house', '9 zones'],
    ['theatre', 'Spotlight', 'Theatre', '36 fixtures'],
    ['arena', 'Music2', 'Arena', '48 fixtures'],
    ['amphitheatre', 'Triangle', 'Outdoor festival', '400 fixtures'],
    ['blank', 'Plus', 'Empty venue', 'Build your plot'],
    ['redrocks', 'Triangle', 'Red Rocks', 'Canyon · 400 lights'],
    ['sydney', 'Music2', 'Sydney Opera House', 'Concert Hall · 16 pods'],
    ['orlando', 'Box', 'Kia Center', 'Orlando · End stage'],
    ['waves', 'Waves', 'Linear waves', '120 bars + 12 hybrids'],
    ['sandstone', 'Triangle', 'Sandstone', '88 profiles · no wall'],
    ['breakup', 'Spotlight', 'Profile texture', '32 profiles'],
  ];
  open(
    'Create a show',
    `<div class="rig-grid">${choices.map(([key, glyph, title, n]) => `<button data-template="${key}" type="button">${icon(glyph, 21)}<span>${title}<small>${n}</small></span></button>`).join('')}</div>
  <div id="study-modes" hidden></div>
  <div class="pair">${field('All templates', select('template', templates, 'arena', 'Stage template'))}${field('Show name', input('showName', '', 'Show name').replace('type="text"', 'placeholder="Use template name" type="text"'))}</div>
  ${field('Start with', select('starting', { edit: 'Editable cues · Design', file: 'Generate from a music file', system: 'Listen to PC or tab audio', ...(isLauncher() ? { spotify: 'Listen to Spotify Desktop' } : {}), director: 'Direct the current music', live: 'Live playback · manual GO' }, 'edit', 'Start with'))}
  <p>Replaces the current show. Undo restores it. Export first to keep a separate copy.</p>
  <div class="end">${btn('save', 'Download', 'Export current', 'Export current show', 'box')}${btn('create', 'Plus', 'Create show', 'Create show', 'primary')}</div>`,
    true,
  );
  const list = dialog.querySelector<HTMLSelectElement>('[data-key="template"]')!;
  function light() {
    const slot = dialog.querySelector<HTMLElement>('#study-modes')!;
    const key = list.value;
    slot.hidden = !isStudy(key) && !isVenueStudy(key);
    slot.innerHTML = isStudy(key)
      ? field(
          'Fixture package',
          select(
            'studyMode',
            { generic: 'Generic preview', ...studyModes[key] },
            'generic',
            'Fixture package',
          ),
        ) +
        `<p aria-live="polite" id="package-summary"></p>
        <p>House paths are visual only. DMX holds focus. <a href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/red-rocks.md" target="_blank" rel="noopener">Study notes & sources ↗</a></p>`
      : '';
    if (isVenueStudy(key)) {
      const room = roomOf(key);
      const house = room + '-house';
      slot.innerHTML = field('Production', select('venuePackage', {
        [room]: 'House + visiting production', [house]: 'House only',
      }, key, 'Production package')) +
        `<p aria-live="polite" id="package-summary"></p>
        <p>${venueNotes[room]} Open <b>Set</b> to move a position with its lights.
        <a href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/venue-studies.md" target="_blank" rel="noopener">Study notes &amp; sources ↗</a></p>`;
      const picker = slot.querySelector<HTMLSelectElement>('[data-key=venuePackage]')!;
      const summary = slot.querySelector<HTMLElement>('#package-summary')!;
      function describe() {
        list.value = picker.value;
        const show = createShow(picker.value);
        const patch = buildPatch(show.fixtures);
        const houseCount = show.fixtures.filter(f => f.name.startsWith('House · ')).length;
        const tour = show.fixtures.length - houseCount;
        const n = patch.universes.length;
        summary.textContent = `Study plot · ${houseCount} house fixtures${tour ? ' + ' + tour + ' tour' : ''} · ${show.set!.length} set pieces · ${n} ${n === 1 ? 'universe' : 'universes'}`;
      }
      picker.onchange = describe;
      describe();
    } else if (isStudy(key)) {
      const picker = slot.querySelector<HTMLSelectElement>('[data-key=studyMode]')!;
      const summary = slot.querySelector<HTMLElement>('#package-summary')!;
      const study = key;
      const generic = createShow(study);
      function describe() {
        const id = picker.value;
        const rig = id === 'generic' ? generic : configureStudy(generic, study, id);
        const patch = buildPatch(rig.fixtures);
        const detail =
          id === 'generic'
            ? {
                waves: 'Black Coffee · 2024',
                sandstone: 'Brandi Carlile · 2025',
                breakup: 'Lainey Wilson · 2023',
              }[study] + ' study'
            : id.includes('+jdc1-')
              ? 'JDC1 grouped plates · beam off'
              : id.startsWith('x4-')
                ? 'STRIKE white cells replace JDC1 panels'
                : id.startsWith('lucius-')
                  ? 'Lucius replaces VL3600'
                  : 'Review fixture mode before output';
        summary.textContent = `${patch.universes.length} ${patch.universes.length === 1 ? 'universe' : 'universes'} · ${patch.channels.toLocaleString()} channels · ${detail}`;
      }
      picker.onchange = describe;
      describe();
    }
    dialog.querySelectorAll<HTMLButtonElement>('[data-template]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.template === (isVenueStudy(key) ? roomOf(key) : key)));
      b.onclick = () => {
        list.value = b.dataset.template!;
        light();
      };
    });
  }
  list.onchange = light;
  light();
}
export function addFixture() {
  open(
    'Add fixtures',
    `<div class="pair">${field('Fixture', select('kind', kinds, 'moving_head', 'Kind'))}${field('Group', select('group', groups, 'truss', 'Group'))}</div>
    <div class="pair">${field('Quantity', input('quantity', 1, 'Quantity', 1, 8192, 1))}${field('Pixels each', input('pixels', 1, 'Pixels per fixture', 1, 250000, 1))}</div>
    <p>A row is placed across the plot with addresses after your last occupied channel. Moving heads have one color source.</p>
    ${submit('createFixtures', 'Add to rig', 'Plus')}`,
  );
}
export function addLayer() {
  open(
    'Add layer',
    field('Effect', select('newEffect', effects, 'wash', 'New effect')) +
      field('Target', select('target', { all: 'All fixtures', ...groups }, 'all', 'Layer target')) +
      submit('createLayer', 'Add layer', 'Plus'),
  );
}
export function consoleOptions() {
  open(
    'Preview an external console',
    `<p>Run <code>python scripts/console_input.py --help</code> on the local Studio PC to choose the protocol, receiving interface, desk address and first universe.</p>
    <p>Choose Art-Net, sACN or a dedicated DMX USB Pro. The receiver can join sACN groups, merge sources and wait for sync. Match the patch before starting. Unseen or expired universes go dark.</p>
    <p>Preview disables outputs and editing. Blackout dims this screen only. The music clock continues in the background. Exit with Esc.</p>
    ${submit('startConsole', 'Start preview', 'Radio')}`,
  );
}
export const localOutputs = () => ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
export function output(o: StripOptions, dmx: boolean, connected: string, busy: boolean, err: string, plan?: RoutePlan) {
  if (connected) {
    open(
      'Live output',
      `<p>Streaming to ${esc(connected)}. Disconnect sends a dark frame.</p>${submit('disconnect', 'Disconnect', 'Power')}`,
    );
    return;
  }
  const isHid = o.backend.startsWith('webhid');
  const unavailable = dmx && !localOutputs();
  const routing = plan
    ? item('routes', 'Cable', 'Review universe routes', plan.routes.length + (plan.routes.length === 1 ? ' route' : ' routes') + ' · Selected for this tab')
    : item('routes', 'Cable', 'Universe routing', 'Split, mirror or remap universes across controllers');
  const settings = unavailable
    ? `<p>Network DMX requires local Studio. Export this show and any route file separately. Open both in local Studio to use the DMX bridge. The web edition can edit, patch and preview the same show.</p><p><a href="https://github.com/eric-rolph/open-ambilight/blob/main/STUDIO.md#output-paths" target="_blank" rel="noopener">Local setup guide ↗</a></p>`
    : dmx
      ? `${field('Local DMX bridge', input('out.bridgeUrl', o.bridgeUrl, 'Local bridge URL'))}
    ${plan
      ? '<p>Start the local bridge with <code>--studio-dmx --studio-routes routes.json</code>. Both copies must match. The plan carries lighting only.</p>'
      : `<p>Start the local bridge with <code>--studio-dmx</code> and a configured <code>--artnet-ip</code> or <code>--sacn-ip</code>. U1 maps to the starting network universe. ENTTEC DMX USB Pro 70304 uses <code>--dmx-usb-pro</code> with one selected universe.</p>
    <p>Manual fog or haze is optional on the local bridge. It needs a separate reserved universe. Reopen Live output for the operator panel. <a href="https://github.com/eric-rolph/open-ambilight/blob/main/STUDIO.md#output-paths" target="_blank" rel="noopener">Setup & limits ↗</a></p>`}
    <p>Generic head channels are pan coarse/fine, tilt coarse/fine, dimmer, red, green and blue. Verify personality, movement and addresses before sending.</p>
    ${err ? `<p class="warn">${esc(err)}</p>` : ''}`
      : `<div class="pair">${field('Physical LEDs', input('out.count', o.count, 'Physical LED count', 1, isHid ? 240 : o.backend === 'wled' ? 256 : 1000, 1))}
    ${field('Limit (mA)', input('out.maxCurrentMa', o.maxCurrentMa, 'Strip current limit', 1, 100000, 1))}</div>
    ${o.backend === 'webhid-msi' ? field('Header', select('out.msiHeader', { jargb1: 'JARGB 1', jargb2: 'JARGB 2', jargb3: 'JARGB 3', jaf: 'JAF' }, o.msiHeader, 'MSI header')) : ''}
    ${o.backend === 'webhid-asus' ? field('Channel', input('out.asusChannel', o.asusChannel, 'ASUS channel', 0, 3, 1)) : ''}
    ${o.backend === 'serial' ? `<div class="pair">${field('Baud rate', input('out.baudRate', o.baudRate, 'Baud rate', 9600, 2000000, 1))}${field('Protocol', select('out.serialProtocol', { adalight: 'Adalight', tpm2: 'TPM2' }, o.serialProtocol, 'Protocol'))}</div>` : ''}
    ${o.backend === 'bridge' ? field('Bridge URL', input('out.bridgeUrl', o.bridgeUrl, 'Bridge URL')) : ''}
    ${o.backend === 'wled' ? field('WLED address', input('out.host', o.host, 'WLED host')) : ''}
    ${!isHid && o.backend !== 'wled' ? field('Color order', select('out.colorOrder', Object.fromEntries(['RGB', 'GRB', 'BGR', 'BRG', 'RBG', 'GBR', 'GRBW', 'RGBW'].map((s) => [s, s])), o.colorOrder, 'Color order')) : ''}
    <p>The rig is sampled in fixture order across your physical strip. Choose a matching desktop template for one-to-one pixel control.</p>`;
  open(
    'Output routing',
    `${field('Destination', select('device', { 'webhid-msi': 'MSI ARGB · WebHID', 'webhid-asus': 'ASUS Aura · WebHID', serial: 'USB strip · Serial', wled: 'WLED · Wi-Fi', bridge: 'Strip bridge · RGB stream', dmx: 'Patched DMX · Art-Net / sACN / USB Pro' }, dmx ? 'dmx' : o.backend, 'Destination'))}
    ${dmx ? routing : ''}${settings}${unavailable ? '' : `<div class="end">${btn('connect', 'Power', busy ? 'Connecting…' : 'Connect & send', 'Connect & send', 'primary', busy || (dmx && err) ? 'disabled' : '')}</div>`}
    ${!dmx ? routing : ''}
    ${item('usbReview', 'Cable', 'Direct DMX USB Pro', plan ? 'Clear the selected network routes first' : usbProSupported() ? 'One universe · ENTTEC 70304 via Web Serial' : 'Requires Web Serial on HTTPS or localhost')}
    ${item('workerDesk', 'Activity', 'Playback monitor', 'Worker clock · Stage preview and 512-channel tester')}
    ${isLauncher() ? item('consoleOptions', 'Radio', 'Preview an external console', 'Read-only · Art-Net, sACN or DMX USB') : ''}`,
  );
}
