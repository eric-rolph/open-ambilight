import { dialog, open, btn, icon, esc, input, type Icon } from './ui';
import type { Show } from './model';
import { buildPatch, type Patch } from './patch';
import { clock } from './ui';
import { mountOffline } from './offlineStudio';
import './showMenu.css';

type Command = [
  action: string,
  glyph: Icon,
  title: string,
  description: string,
  shortcut?: string,
  keywords?: string,
];
const groups: { name: string; items: Command[] }[] = [
  {
    name: 'Music & design',
    items: [
      [
        'conduct',
        'Sparkles',
        'Create a show from music',
        'Play a file or listen to your PC',
        '',
        'spotify sound ai director system audio loopback microphone song',
      ],
      [
        'models',
        'Cpu',
        'AI connections',
        'Choose models and fallback',
        '',
        'cloud local endpoint API providers tokens OpenAI Anthropic OpenRouter Gemini Ollama LM Studio',
      ],
      [
        'assist',
        'SquarePen',
        'Show assistant',
        'Revise cues, layers and rigs',
        globalThis.navigator?.platform?.startsWith('Mac') ? '⌘ K' : 'Ctrl K',
        'prompt ai command',
      ],
      [
        'programmer', 'Grid2x2', 'Cue programmer', 'Select fixtures, shape steps and link presets', '', 'selection grid cells programmer recipes phaser steps speed masters presets worlds filters command line',
      ],
      [
        'reference',
        'Clapperboard',
        'Reference studio',
        'Turn video lighting into editable cues',
        '',
        'ai film clip study compare match concert red rocks broadway theatre',
      ],
      [
        'paths',
        'ChartSpline',
        'Focus paths',
        'Draw a crossing or edit a Followspot take',
        '',
        'blocking trajectory pan tilt marks performer path tracking position ai',
      ],
      [
        'motion',
        'Activity',
        'Choreography',
        'Draw or direct movement to the beat',
        'J',
        'motion animate automation phrases keyframes key curves trim ai',
      ],
      [
        'balance',
        'Gauge',
        'Cue balance',
        'Grade color and level by zone',
        'M',
        'colour palettes intensity brightness',
      ],
      [
        'palettes',
        'Layers',
        'Shared palettes',
        'Link color, focus and movement',
        'P',
        'aim beam intensity group',
      ],
      ['lyrics', 'ListMusic', 'Lyrics', 'Time words and direct color accents', 'V', 'lrc srt vtt captions script vocal markers ai lighting'],
      ['fx', 'Waves', 'Effects timeline', 'Score and trim simulated effects', 'E', 'fx fog haze lasers pyro'],
      ['projection', 'Scan', 'Laser design', 'Virtual projectors, artwork, paths and review zones', '', 'laser formations audience performer crew simulation'],
      ['equipment', 'SlidersHorizontal', 'Equipment & score', 'Review fixture capabilities and direct the production', '', 'equipment modes manufacturer fixture fidelity production AI cues video effects'],
    ],
  },
  {
    name: 'Stage & patch',
    items: [
      [
        'circuits',
        'Bolt',
        'Circuit schedule',
        'Group loads and cable by circuit',
        '',
        'watts cabling power planning budget assignments electrics',
      ],
      [
        'buildSet',
        'Box',
        'Set designer',
        'Build in 3D or import geometry',
        '',
        'obj glb gltf dxf cad venue set pieces',
      ],
      [
        'venue',
        'PencilRuler',
        'Venue settings',
        'Size the space and review loads',
        '',
        'power dimensions electrics cable',
      ],
      [
        'profiles',
        'Settings2',
        'Fixture profiles',
        'Import GDTF, OFL or custom modes',
        '',
        'open fixture library personality lights',
      ],
      [
        'patchStudio',
        'Grid2x2',
        'Patch studio',
        'Address fixtures and edit modes',
        'U',
        'dmx universe routing worksheet',
      ],
      ['routes', 'Radio', 'Universe routing', 'Split or mirror Art-Net and sACN', '', 'dmx bridge network node ports remap address outputs ipv4 controllers'],
      ['signals', 'AudioWaveform', 'Signals', 'Preview touch, MIDI and music routes', '', 'interactive osc touchdesigner max vj learn'],
      ['coverage', 'Scan', 'Control coverage', 'Check laser cues, fixture modes and protocols', '', 'lasers simulation safety dmx output hardware profiles protocols fb4 ilda idn osc rdm art-net sacn'],
      ['audience', 'Eye', 'Audience review', 'Inspect laser paths and record specialist evidence', '', 'lasers audience seats crew performer occupied areas safety review handoff elevation'],
      ['tour', 'Cable', 'Rig transfer', 'Fit this show to another rig', '', 'remap clone adapt'],
      [
        'media',
        'Clapperboard',
        'Pixel mapping',
        'Map an image or video to lights',
        '',
        'media led matrix strip',
      ],
    ],
  },
  {
    name: 'Run & exchange',
    items: [
      ['workerDesk', 'Activity', 'Playback monitor', 'Rehearse on an independent clock and inspect DMX', '', 'tester grid 512 channels 44hz worker bridge clock'],
      ['showFiles', 'Save', 'Show files & recovery', 'Save to disk or restore a local revision', '', 'disk local snapshot backup indexeddb open save as recover autosave'],
      [
        'independent',
        'Cpu',
        'Independent player',
        'Run lighting outside the editor',
        '',
        'standalone headless output offline snapshot export open oap control server rehearsal backup arttimecode lock',
      ],
      [
        'rehearsalRoom',
        'Radio',
        'Rehearsal room',
        'Share show revisions between stations',
        '',
        'multi-user sync collaboration host programmer peer backup clock revision network LAN',
      ],
      [
        'changes',
        'History',
        'Rehearsal changes',
        'Compare against a show or ZIP',
        '',
        'rehearsal diff baseline revision snapshot changes audit compare handoff',
      ],
      [
        'arc',
        'ChartSpline',
        'Song arc',
        'Shape every entrance to the music',
        'A',
        'energy lighting music detector structure palette lock ai drawing',
      ],
      [
        'sync',
        'AudioWaveform',
        'Timecode Studio',
        'Align cues, effects and playback actions',
        'Y',
        'timecode ltc smpte audio shift markers frames sync',
      ],
      [
        'timing',
        'Rows3',
        'Cue timing',
        'Split fades and delay fixture groups',
        'I',
        'stagger wave transitions fade delay ai',
      ],
      ['marks', 'Spotlight', 'Move in black', 'Prepare heads while dark', '', 'auto mark mib cue position beam focus move dark preset ai'],
      [
        'stackEdit',
        'ListVideo',
        'Cue stack',
        'Program triggers and rehearse GO',
        '',
        'live follow timing audio hits',
      ],
      [
        'setlist',
        'ListMusic',
        'Set list',
        'Score songs and plan changeovers',
        'L',
        'setlist playlists rehearsal music',
      ],
      [
        'preflight',
        'Check',
        'Show check',
        'Review cue and patch issues',
        '',
        'preflight verify errors warnings virtual rig rehearsal offline receiver DMX',
      ],
      ['followSpot', 'Scan', 'Followspot', 'Track performers or take by hand', '', 'tracking camera follow spot group performer operator hand real time'],
      ['motorAudit', 'Gauge', 'Motor rehearsal', 'Check pan and tilt at each cue', '', 'timing travel late arrival movers rehearsal lag speed settle'],
      ['rigLab', 'Gauge', 'Touring rig lab', 'Compare cues, fixtures and equipment failures offline', '', 'virtual timing capture testing rehearsal fault simulation pcap meter'],
      [
        'packages',
        'FolderOpen',
        'Production exchange',
        'Swap shows, rigs, scenes and effects',
        '',
        'packages zip electrics recovery modules import export',
      ],
      ['exchange', 'FolderOpen', 'File exchange', 'Compare patches, plans and cue timing', '', 'import export open save files vectorworks grandMA3 Eos Augment3d QLC+ Ableton Live xLights GDTF MVR SVG ALS QXW CSV ESF3D XSQ USITT ASCII ASC grandMA2 XML Max maxpat Resolume AVC video columns compare revision'],
      [
        'files',
        'FileText',
        'Import & paperwork',
        'MVR, patch CSV and cue sheets',
        '',
        'print paperwork export update MVR plot original GDTF geometry',
      ],
      ['legacy', 'History', 'Bring in Classic stage', 'Import your saved concert layout', '', 'migrate'],
    ],
  },
  {
    name: 'Practice shows',
    items: [
      ['concert:touring', 'Cable', 'Nightfall · Touring', '400 profiled units · 3:02', '', 'music rehearsal track production manufacturer patch'],
      ['concert:nightfall', 'Disc3', 'Nightfall', 'Extended mix and saved edits · 3:02', '', 'music rehearsal track'],
      ['concert:generic', 'Cable', 'Nightfall · Generic rig', 'Original Red Rocks patch · 58 universes', '', 'music rehearsal legacy comparison'],
      ['concert:counterpoint', 'Grid3x3', 'Nightfall · Counterpoint', '32 LED wall cues · 3:02', '', 'music ai pixel design festival matrix pattern'],
      ['concert:voices', 'Layers', 'Nightfall · Three Voices', 'Three pixel tracks · 3:02', '', 'music ai pixel design festival strips wall backline ambient'],
      ['concert:redrocks', 'Eye', 'Nightfall · Red Rocks', 'Editable touring plot and seat views · 3:02', '', 'venue audience seats crowd rig truss touring house stage'],
      ['concert:who-else', 'Disc3', 'Who Else Did You Tell', 'Eric Rolph · 3:27', '', 'demo concert music song laser strobe'],
      ['concert:nightfall-original', 'History', 'Nightfall · Original show', 'Synth study · 2:00', '', 'demo previous saved edits'],
      [
        'arcDemo',
        'ChartSpline',
        'Song arc',
        'Score every entrance',
        '',
        'demo story analysis music lighting',
      ],
      ['syncDemo', 'AudioWaveform', 'Timecode', 'Line up the drop', '', 'ltc clock'],
      ['clockDemo', 'Radio', 'Follow a show clock', 'Rehearse ArtTimeCode with Nightfall', '', 'demo external player clock source chase rehearsal'],
      [
        'referenceDemo',
        'Clapperboard',
        'Red Rocks lighting',
        'Study video on a 400-fixture rig',
        '',
        'demo reference studio ai concert of the trees lszee bob moses',
      ],
      [
        'referenceDemo:play',
        'Clapperboard',
        'Broadway lighting',
        'Study video on a theatre rig',
        '',
        'demo reference studio ai theater the outsiders',
      ],
      ['travelDemo', 'Gauge', 'Motor rehearsal', 'Land 192 motors on a drop', '', 'demo travel pan tilt music arrival lead'],
      ['marksDemo', 'Spotlight', 'A change of focus', 'Rehearse moves in black', '', 'demo auto mark mib cue position beam'],
      ['partsDemo','Rows3','After the downbeat','Multipart cues','','demo music cue part delay follow fade independent timing'],
      ['individualDemo','Spotlight','Crossing beams','Fixture timing','','demo individual discreet discrete timing fade fixture pan tilt'],
      ['timingDemo', 'Rows3', 'Fades', 'Festival cue timing', '', 'demo fade timing'],
      [
        'beamDemo',
        'Spotlight',
        'Open sky',
        'Iris and frost',
        '',
        'demo touring beam aperture diffusion curve',
      ],
      ['frameDemo', 'Maximize', 'Cut light', 'Beam framing', '', 'demo blade framing shutter shape'],
      ['motionDemo', 'Activity', 'Festival drop', '400 fixtures', '', 'demo choreography stage'],
      ['stripMotionDemo', 'Waves', '120 LEDs', 'Ribbon', '', 'demo led strip home'],
      ['routesDemo', 'Radio', 'Festival network', 'Trace five controller routes', '', 'demo ports split mirror dmx nodes'],
      ['tourDemo', 'ArrowRight', 'Rig tour', '88 to 400 fixtures', '', 'demo clone'],
      ['stackDemo', 'ListVideo', 'Call a show', 'Curtain call', '', 'demo cue stack live go'],
      ['setDemo', 'ListMusic', 'Full set', '3 numbers', '', 'demo setlist nightfall standby'],
      ['paletteDemo', 'Aperture', 'Palettes', 'Nightfall', '', 'demo palette'],
      ['deskExample', 'SlidersHorizontal', 'Live desk', '5 playback pages', '', 'demo playback busk 400'],
      ['effectsExample', 'Play', 'Sky bloom', 'FX and set', '', 'demo effect 400'],
      ['example', 'Play', 'Storm Prism', 'Release · 11 cues', '', 'demo'],
    ],
  },
];

function action([id, glyph, title, detail, key, terms]: Command) {
  return `<button type="button" data-act="${id}" data-terms="${esc([title, detail, terms ?? '', key ?? ''].join(' ').toLowerCase())}" class="sm-entry" title="${esc(title + ' · ' + detail)}">
 ${icon(glyph, 17)}<span><b>${esc(title)}</b><small>${esc(detail)}</small></span>${key ? '<kbd>' + esc(key) + '</kbd>' : ''}</button>`;
}
const workflow = {
  all: 'All tools',
  draft: 'Design',
  program: 'Program',
  prep: 'Live prep',
};
type Phase = keyof typeof workflow;
function overview(s: Show, patch: Patch, key: Phase) {
  const missing = s.fixtures.filter((f) => !f.circuit.trim() || !f.watts).length;
  const manual = s.cues.filter((c) => !c.trigger).length;
  const locked = s.cues.filter((c) => c.arc?.locked).length;
  const scored = s.cues.filter((c) => c.arc).length;
  const context: Record<Phase, string> = {
    all:
      s.fixtures.length +
      ' fixtures · ' +
      patch.pixels.toLocaleString() +
      ' pixels · ' +
      s.cues.length +
      ' cues',
    draft:
      patch.universes.length +
      ' universes · ' +
      (missing ? missing + ' missing circuit or load' : 'All loads assigned'),
    program: scored + ' of ' + s.cues.length + ' cues scored · ' + locked + ' locked · ' + clock(s.duration),
    prep:
      manual +
      ' GO cues · ' +
      (s.executors?.length ?? 0) +
      ' playbacks · ' +
      (s.take?.length ?? 0) +
      ' recorded actions',
  };
  return context[key];
}
function phaseGroups(key: Phase) {
  if (key === 'all') return groups;
  const sets: Record<Exclude<Phase, 'all'>, string[][]> = {
    draft: [
      ['01 · Layout', 'showFiles', 'venue', 'buildSet', 'exchange', 'files', 'legacy'],
      ['02 · Lighting', 'profiles', 'equipment', 'patchStudio', 'circuits', 'tour'],
      ['03 · Review', 'preflight', 'rigLab', 'motorAudit', 'changes', 'packages'],
    ],
    program: [
      ['01 · Create', 'models', 'conduct', 'equipment', 'assist', 'arc', 'lyrics', 'reference'],
      ['02 · Refine', 'programmer', 'palettes', 'motion', 'paths', 'balance', 'fx', 'projection', 'media'],
      ['03 · Rehearse', 'workerDesk', 'rigLab', 'sync', 'timing', 'motorAudit', 'followSpot', 'marks', 'stackEdit', 'setlist', 'changes'],
    ],
    prep: [
      ['01 · Check the rig', 'preflight', 'audience', 'coverage', 'circuits', 'patchStudio', 'routes', 'tour'],
      ['02 · Rehearse', 'workerDesk', 'rigLab', 'signals', 'stackEdit', 'timing', 'motorAudit', 'followSpot', 'marks', 'sync', 'setlist'],
      ['03 · Handoff', 'independent', 'rehearsalRoom', 'changes', 'exchange', 'files', 'packages'],
    ],
  };
  const commands = new Map(groups.flatMap((g) => g.items.map((cmd) => [cmd[0], cmd] as const)));
  return sets[key].map(([name, ...items]) => ({ name, items: items.map((id) => commands.get(id)!) }));
}
export function project(s: Show, saved: boolean, patch: Patch = buildPatch(s.fixtures), switchLabel = '', olderWorkspace = false) {
  let phase: Phase = 'all';
  const entries = (p: Phase) =>
    phaseGroups(p)
      .map(
        (g, i) =>
          `<div class="sm-group sm-group-${i}"><h3>${esc(g.name)}</h3>${g.items.map(action).join('')}</div>`,
      )
      .join('');
  open(
    'Show file',
    `<div class="sm-file">
 <label>${icon('PencilRuler', 15)}${input('name', s.name, 'Project name')}</label>
 ${btn('new', 'Plus', 'New show', 'New show', 'box') + btn('open', 'FolderOpen', 'Open show', 'Open a show, plot, fixture, sequence, timing file or player snapshot', 'box') + btn('save', 'Download', 'Export show', 'Export show', 'primary')}
 </div>
 <div class="sm-search">${icon('Search', 17)}<input type="search" autocomplete="off" aria-label="Find a tool or practice show" placeholder="Find a tool or practice show" spellcheck="false" maxlength="120"><small role="status"></small></div>
 <div class="sm-phase">
  <div role="group" aria-label="Show tools by workflow">${Object.entries(workflow)
    .map(
      ([key, name]) =>
        `<button type="button" data-phase="${key}" aria-pressed="${key === phase}">${name}</button>`,
    )
    .join('')}</div>
  <small id="sm-overview">${esc(overview(s, patch, phase))}</small>
  ${!patch.valid ? btn('preflight', 'Triangle', 'Patch issues', 'Review patch issues', 'sm-patch-alert') : ''}
 </div>
 <div class="sm-results">
 ${entries(phase)}
 <p class="sm-empty" hidden>No matches. Try “music”, “patch” or “strip”.</p>
 </div>
 <div class="sm-foot">${olderWorkspace ? btn('switchHome:older', 'History', 'Earlier workspace') : ''}${switchLabel ? btn('switchHome', 'History', switchLabel) : ''}<a class="sm-classic" href="https://eric-rolph.github.io/open-ambilight-classic/" target="_blank" rel="noopener noreferrer" title="Open Ambilight Classic (standalone repo)">${icon('House', 15)}Open Classic</a>${btn('help', 'CircleHelp', 'Quick guide & shortcuts')}
 <small class="${saved ? '' : 'sm-warning'}">${saved ? 'Autosaved locally. Exports exclude audio and device access.' : 'Storage full. Export before closing.'}</small></div>`,
  );
  dialog.className = 'show-menu';
  mountOffline(dialog);
  const search = dialog.querySelector<HTMLInputElement>('.sm-search input')!;
  const result = dialog.querySelector<HTMLElement>('.sm-results')!;
  const count = dialog.querySelector<HTMLElement>('.sm-search small')!;
  const buttons = () => Array.from(result.querySelectorAll<HTMLButtonElement>('.sm-entry'));
  const selectors = dialog.querySelectorAll<HTMLButtonElement>('[data-phase]');
  const updatePhase = (p: Phase) => {
    phase = p;
    for (const control of selectors)
      control.setAttribute('aria-pressed', String(control.dataset.phase === phase));
    const display = dialog.querySelector('#sm-overview')!;
    display.textContent = overview(s, patch, p);
    for (const part of result.querySelectorAll('.sm-group')) part.remove();
    result.insertAdjacentHTML('afterbegin', entries(p));
  };
  for (const control of selectors)
    control.onclick = () => {
      search.value = '';
      updatePhase(control.dataset.phase as Phase);
      filter();
    };
  const empty = result.querySelector<HTMLElement>('.sm-empty')!;
  function filter() {
    const text = search.value.trim().toLowerCase(),
      words = text.split(/\s+/);
    if (text && !result.style.minHeight)
      result.style.minHeight = 'min(' + result.clientHeight + 'px,max(90px,93dvh - 261px))';
    if (!text) result.style.minHeight = '';
    if (text && phase !== 'all') updatePhase('all');
    for (const b of buttons())
      b.hidden = !words.every((w) =>
        w.length === 2
          ? b.dataset.terms!.split(/\s+/).some((t) => t.startsWith(w))
          : b.dataset.terms!.includes(w),
      );
    for (const g of result.querySelectorAll<HTMLElement>('.sm-group'))
      g.hidden = !g.querySelector('button:not([hidden])');
    const n = buttons().filter((b) => !b.hidden).length;
    empty.hidden = n !== 0;
    count.textContent = !text ? '' : n === 1 ? '1 match' : n + ' matches';
    result.classList.toggle('sm-filter', !!text);
    result.scrollTop = 0;
  }
  search.oninput = filter;
  search.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape' && search.value) {
      e.preventDefault();
      search.value = '';
      filter();
      return;
    }
    const matches = buttons().filter((b) => !b.hidden);
    if (e.key === 'Enter' && search.value.trim() && matches.length === 1) {
      e.preventDefault();
      matches[0].click();
    } else if (e.key === 'ArrowDown' && matches.length) {
      e.preventDefault();
      matches[0].focus();
    }
  };
  result.onkeydown = (e) => {
    if (!(e.target instanceof HTMLButtonElement) || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const matches = buttons().filter((b) => !b.hidden);
    const i = matches.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1);
    if (i < 0) search.focus();
    else matches[i]?.focus();
  };
  if (matchMedia('(pointer:fine)').matches) search.focus({ preventScroll: true });
}
