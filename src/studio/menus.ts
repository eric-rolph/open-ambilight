import { configureStudy, studyModes } from './rockPatch';
import { buildPatch } from './patch';
import { isStudy } from './rockPlots';
import { type Show, type Layer, type Fixture, summarize, groups, effects, kinds } from './model';
import { schemes, harmony, hue, type Rule } from './harmony';
import { createShow, palettes, templates } from './presets';
import { dialog, btn, esc, field, icon, input, open, select, range, type Icon } from './ui';
import { type StudioAudio, isLauncher } from './audio';
import type { StripOptions } from './strip';
const item = (act: string, i: Icon, title: string, sub = '') =>
  `<button type="button" class="menuitem" data-act="${esc(act)}">${icon(i, 19)}<span>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${icon('ChevronRight', 14)}</button>`;
const submit = (act: string, label: string, i: Icon = 'Check') =>
  `<div class="end">${btn(act, i, label, label, 'primary')}</div>`;
export function project(s: Show, saved: boolean) {
  open(
    'Show file',
    `${field('Project name', input('name', s.name, 'Project name'))}
    <p>${saved ? 'Edits save in this browser. Export a show to keep a separate copy.' : 'Browser storage is full. Export a copy before closing.'} Audio files and device access stay out of show files.</p>
    ${item('new', 'Plus', 'New show', 'LED strip, home, theatre or festival')}
    ${item('assist', 'SquarePen', 'Show assistant', 'Plan cue, layer and rig edits · Ctrl / ⌘ + K')}
    ${item('conduct', 'Sparkles', 'Create a show from music', 'Load a song or listen to your PC')}
    ${item('stackEdit', 'ListVideo', 'Cue stack', 'Program GO, follows, beat counts and audio hits')}
    ${item('balance', 'Gauge', 'Cue balance', 'Compare levels and adjust color by zone · M')}
    ${item('setlist', 'ListMusic', 'Set list', 'Score songs, prepare the running order and rehearse · L')}
    ${item('palettes', 'Layers', 'Shared palettes', 'Link color, movement, beam, intensity, groups and focus · P')}
    ${item('fx', 'Waves', 'Effects timeline', 'Score music, place effects and trim clips · E')}
    ${item('buildSet', 'Box', 'Set designer', 'Primitives, attached models, OBJ, DXF and glTF')}
    ${item('patchStudio', 'Grid2x2', 'Patch studio', 'U · Map universes, swap modes and review a worksheet')}
    ${item('tour', 'Cable', 'Rig transfer', 'Clone your show to a new rig and check the changes')}
    ${item('packages', 'FolderOpen', 'Production exchange', 'Show ZIP, rigs, scenes, FX, geometry and electrics')}
    ${item('tourDemo', 'ArrowRight', 'Try a touring rig', 'Adapt an 88-fixture show to a festival stage')}
    ${item('stackDemo', 'Play', 'Call a show', 'Curtain call · GO, timed follows and kick returns')}
    ${item('setDemo', 'ListVideo', 'Rehearse a full set', 'Nightfall · three numbers, standby and GO')}
    ${item('paletteDemo', 'Aperture', 'Explore linked palettes', 'Nightfall · shared cue and playback settings')}
    ${item('deskExample', 'SlidersHorizontal', 'Rehearse live desk', '400 fixtures · five playback pages and a song take')}
    ${item('effectsExample', 'Play', 'Watch Sky bloom', '400 fixtures · FX and set demo with separate autosave')}
    ${item('example', 'Play', 'Watch Storm Prism Release', '11-cue demo with separate autosave')}
    ${item('open', 'FolderOpen', 'Open show', 'Studio JSON or a Classic profile backup')}
    ${item('save', 'Download', 'Export show', 'Rig, cues, set, effects, music mappings and levels')}
    ${item('preflight', 'Check', 'Show check', 'Review cue, fixture and patch issues before rehearsal')}
    ${item('files', 'FileText', 'Import & paperwork', 'MVR, patch CSV, cue sheet and print')}
    ${item('media', 'Clapperboard', 'Pixel mapping', 'Use a local image or video on the rig')}
    ${item('venue', 'PencilRuler', 'Venue settings')}
    ${item('legacy', 'History', 'Bring in Classic stage', 'Load the saved stage and add a concert layer')}
    ${item('classic', 'House', 'Open Classic', 'Strip painter, screen capture, AI director and device settings')}
    ${item('help', 'CircleHelp', 'Quick guide & shortcuts')}`,
  );
}
export function files() {
  open(
    'Show paperwork',
    `<h3>Fixture exchange</h3><p>Import replaces the rig. You can undo it. MVR reads fixture positions and first addresses. Review imported profiles before use. Meshes and GDTF files are excluded.</p>
    ${item('packages', 'FolderOpen', 'Production exchange', 'Modules, ZIP, CSV, MIDI markers and WebVTT')}
    ${item('buildSet', 'Box', 'Set designer', 'Import or export OBJ, DXF and GLB')}
    ${item('profiles', 'Settings2', 'Fixture profiles', 'Import GDTF, Open Fixture Library JSON or a custom channel map')}
    ${item('importMvr', 'Upload', 'Import MVR')}
    ${item('exportMvr', 'Box', 'Export MVR')}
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
    <div class="row wrap">${btn('mediaLoad', 'FolderOpen', deck.active ? 'Replace file' : 'Choose file', 'Open local image or video', 'primary')}
    ${deck.video ? btn('mediaRestart', 'RotateCcw', 'Restart', 'Restart video from here', 'box') : ''}
    ${deck.active ? btn('mediaStop', 'X', 'Clear', 'Remove mapping', 'box') : ''}</div>`,
  );
}
export function guide() {
  open(
    'Quick guide',
    `<h3>Rehearse a song</h3><p>The demo starts muted. Click the speaker to listen, or choose your own track under Demo track. Drag across its waveform to scrub. Each colored block holds a separate look. Drag its left edge to retime it. Hold Shift to snap to beats.</p>
    <h3>Shape a look</h3><p>Choose a layer to edit its palette and response to music. The top layer draws last. Drag layers to reorder. Use Target to pick a group or a range of fixture numbers. Hold keeps your current cue active while the music plays. Follow restores time-based changes.</p>
    <h3>Refine generated cues</h3><p>Choose Refine in Design or Refine &amp; keep in the Director. Choose a section and layers. Describe a palette, speed or movement, then review each change. Switch between Original and Proposed on stage, uncheck any changes to leave out and apply. Follow resumes the timeline.</p>
    <h3>Build a rig</h3><p>Choose a template from the show menu. Drag on the 3D view to orbit. Drag a fixture in Plot to move it, or hold Shift to snap. Use the view menu below the plot to edit depth from above. In Patch, resolve red rows before connecting a DMX bridge.</p>
    <h3>Build a set and score effects</h3><p>Set adds editable objects or imports CAD meshes. FX opens the effects timeline. Score FX follows your cue structure. Drag clips to move, trim the edges, and choose Place to move a row in 3D. These effects stay in the visualizer. Production exchange shares modules and crew paperwork.</p>
    <h3>Run the show</h3><p>Live has manual cue pads and group faders. Preview opens physical outputs. Open Show check and rehearse offline before sending. Blackout leaves the clock running. Disconnect before closing this tab.</p>
    <div class="keys">${[
      ['Space', 'Play or pause'],
      ['← / →', 'Previous or next cue'],
      ['B', 'Blackout / restore'],
      ['T', 'Tap tempo'],
      ['F', 'Expand / restore stage'],
      ['E', 'Effects timeline'],
      ['L', 'Set list'],
      ['P', 'Shared palettes'],
      ['1–8', 'Live playback GO · Shift to hold full · Esc to release'],
      ['Ctrl + Z / Y', 'Undo / redo'],
      ['Ctrl + S', 'Export show'],
      ['?', 'Quick guide'],
    ]
      .map(([k, v]) => `<span>${v}</span><kbd>${k}</kbd>`)
      .join('')}</div>`,
  );
}
export function music(a: StudioAudio) {
  open(
    'Audio source',
    `<p>${esc(a.inputStatus)} · ${a.playing ? 'Running' : 'Paused'}</p>
    ${item('source:system', 'Monitor', 'Listen to PC or tab audio', 'Choose a playing tab or your entire screen and enable Share audio.')}
    ${item('loadAudio', 'FileMusic', 'Music file', 'Scan an entire song for builds, changes and drops')}
    ${isLauncher() ? item('source:spotify', 'AudioLines', 'Spotify Desktop', 'Only Spotify on this Windows PC') : ''}
    ${item('source:mic', 'Mic', 'Microphone or line input', 'Follow live instruments or an audio interface')}
    ${item('source:demo', 'Disc3', 'Nightfall', 'Built-in two-minute rehearsal track')}
    ${isLauncher() ? item('bridgeAudio', 'Radio', 'Bridge input', 'Spectrum from a local companion bridge') : ''}
    ${range('sensitivity', a.sensitivity, 'Input gain', 3, '×', 0.2, 0.05)}
    <p>Music opens the Director in Preview. Choose Keep cues to edit the result. On a device without audio sharing, use a file or line input. Your audio stays on this device.</p>`,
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
    slot.hidden = !isStudy(key);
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
    if (isStudy(key)) {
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
      b.setAttribute('aria-pressed', String(b.dataset.template === list.value));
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
    <p>Send unicast from your desk to the receiver. Match the patch before starting. Unseen or expired universes go dark. Enabled fixtures, master, group levels and solo still apply.</p>
    <p>Preview disables outputs and editing. Blackout dims this screen only. The music clock continues in the background. Exit with Esc.</p>
    ${submit('startConsole', 'Start preview', 'Radio')}`,
  );
}
export const localOutputs = () => ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
export function output(o: StripOptions, dmx: boolean, connected: string, busy: boolean, err: string) {
  if (connected) {
    open(
      'Live output',
      `<p>Streaming to ${esc(connected)}. Disconnect sends a dark frame.</p>${submit('disconnect', 'Disconnect', 'Power')}`,
    );
    return;
  }
  const isHid = o.backend.startsWith('webhid');
  const unavailable = dmx && !localOutputs();
  const settings = unavailable
    ? `<p>Patched DMX requires local Studio. Export this show, open it locally and connect the updated DMX bridge. The web edition can edit, patch and preview the same show.</p><p><a href="https://github.com/eric-rolph/open-ambilight/blob/main/STUDIO.md#output-paths" target="_blank" rel="noopener">Local setup guide ↗</a></p>`
    : dmx
      ? `${field('Local DMX bridge', input('out.bridgeUrl', o.bridgeUrl, 'Local bridge URL'))}
    <p>Start the updated bridge with <code>--studio-dmx</code> and a configured <code>--artnet-ip</code> or <code>--sacn-ip</code>. U1 maps to the starting universe on that output.</p>
    <p>Manual fog or haze is optional on the local bridge. It needs a separate reserved universe. Reopen Live output for the operator panel. <a href="https://github.com/eric-rolph/open-ambilight/blob/main/STUDIO.md#output-paths" target="_blank" rel="noopener">Setup & limits ↗</a></p>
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
    `${field('Destination', select('device', { 'webhid-msi': 'MSI ARGB · WebHID', 'webhid-asus': 'ASUS Aura · WebHID', serial: 'USB strip · Serial', wled: 'WLED · Wi-Fi', bridge: 'Strip bridge · RGB stream', dmx: 'Patched DMX · Art-Net / sACN' }, dmx ? 'dmx' : o.backend, 'Destination'))}
    ${settings}${unavailable ? '' : `<div class="end">${btn('connect', 'Power', busy ? 'Connecting…' : 'Connect & send', 'Connect & send', 'primary', busy || (dmx && err) ? 'disabled' : '')}</div>`}
    ${isLauncher() ? item('consoleOptions', 'Radio', 'Preview an external console', 'Read-only · Art-Net or sACN unicast') : ''}`,
  );
}
