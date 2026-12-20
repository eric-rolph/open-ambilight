import { guideCommand, performances } from './demoLibrary';
import { dialog, open, btn, icon, esc, input, showcaseLink, type Icon } from './ui';
import type { Show } from './model';
import { buildPatch, type Patch } from './patch';
import { clock } from './ui';
import { mountOffline } from './offlineStudio';
import { findTargets } from './showTargets';
import { slotAddress } from './outputReview';
import { isNightfallRig } from './nightfallRig';
import { findExchange, isNativeProjectQuery } from './exchangeFinder';
import { projectKindFor } from './nativeFormats';
import { directLookup, exactTool, rankTools, type Command } from './toolSearch';
import { taskGuides } from './taskGuides';
import { guideMatch } from './guideSearch';
import './showMenu.css';

const musicExamples: Command[] = [
  [
    'arcDemo',
    'ChartSpline',
    'Song arc',
    'Score every entrance',
    '',
    'demo story analysis music lighting',
  ],
  ['syncDemo', 'AudioWaveform', 'Timecode', 'Line up the drop', '', 'ltc clock'],
  ['clockDemo', 'Radio', 'Follow a show clock', 'Rehearse ArtTimeCode sync', '', 'demo external player clock source chase rehearsal'],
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
];
const cueExamples: Command[] = [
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
  ['paletteDemo', 'Aperture', 'Palettes', 'Edit shared colors', '', 'demo palette'],
  ['effectsExample', 'Play', 'Sky bloom', 'FX and set', '', 'demo effect 400'],
];
const headlineExamples: Command[] = [
  ['headline:rr_transparent', 'Sparkles', 'Red Rocks · Transparent V8T + Beams', 'ROE Vanish V8T · 0.6° Cobras · FOH lasers', '', 'red rocks transparent v8t martin garrix of the trees cobra jdc1 imag'],
  ['headline:rr_bass_arch', 'Zap', 'Red Rocks · Curved Bass Arch + Pyro', 'Curved arch · Diamond pods · Pyro + Cryo', '', 'red rocks subtronics excision zeds dead curved arch pyro flame co2 strike m'],
  ['headline:rr_sandstone_jam', 'Sun', 'Red Rocks · Sandstone Jam & Blinders', 'Golden hour sky · Zero LED wall · Tungsten', '', 'red rocks goose billy strings griz golden hour sunset sandstone molefay portman'],
  ['headline:arena_kinetic', 'Layers', 'Arena · Kinetic Robotic Pods', '6 motorized truss pods · LED faces · Atomic', '', 'arena justice hyperdrama phish kuroda kinetic hoist motorized pods megapointers'],
  ['headline:festival_halo_holo', 'CircleDot', 'Festival · Halo Ring + HOLO Mesh', 'Orbiting Halo · 80% HOLO gauze · 360° lasers', '', 'festival tame impala halo eric prydz holo anyma transparent gauze ring lasers'],
];
const liveExamples: Command[] = [
  ['routesDemo', 'Radio', 'Festival network', 'Trace five controller routes', '', 'demo ports split mirror dmx nodes'],
  ['tourDemo', 'ArrowRight', 'Rig tour', '88 to 400 fixtures', '', 'demo clone'],
  ['stackDemo', 'ListVideo', 'Call a show', 'Curtain call', '', 'demo cue stack live go'],
  ['setDemo', 'ListMusic', 'Full set', '3 numbers', '', 'demo setlist standby'],
  ['deskExample', 'SlidersHorizontal', 'Live desk', '5 playback pages', '', 'demo playback busk 400'],
  ['example', 'Play', 'Storm Prism', 'Release · 11 cues', '', 'demo'],
];

const groups: { name: string; items: Command[] }[] = [
  {
    name: 'Music & design',
    items: [
      ['source', 'AudioLines', 'Audio source', 'Load a song or listen to PC audio', '', 'spotify input system microphone tab loopback wav mp3 song music file import sound listen capture'],
      [
        'conduct',
        'Sparkles',
        'Show Director',
        'Create lighting for the current music',
        '',
        'ai director create a show from music song generate drops score automate',
      ],
      ['refine', 'Paintbrush', 'Refine cues', 'Compare AI edits with the original', '', 'revise prompt ai changes keep color preview'],
      ['addFixture', 'Plus', 'Add fixtures', 'Choose a light type and placement', '', 'add light lights strip stage create insert moving head bar pixels'],
      ['tracking', 'Rows3', 'Cue tracking', 'Trace and edit values across cues', '', 'tracking intensity pan tilt zoom gobo emitters rgb block assert'],
      ['programSources:cue', 'History', 'Programming sources', 'Trace authorship and protect edits', '', 'ai ownership human locks regeneration tracking history'],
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
        'explainOutput', 'Activity', 'Explain output', 'Trace a fixture from cue to DMX and try a correction', '', 'inspect emitter owner playback mixer signal why channel tracking',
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
      ['equipment:review', 'Activity', 'Check rig fit', 'Trace cue requests to fixtures and DMX channels', '', 'equipment limits capability gaps constraints review score channels patch slots'],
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
      ['wallTrack', 'Clapperboard', 'Video wall', 'Cut and direct wall shots against the lighting cues', '', 'video wall studio vj cut shot edl otio projections footage generator timeline'],
      [
        'media',
        'Clapperboard',
        'Pixel mapping',
        'Mix live video or map a local file to lights',
        '',
        'media led matrix strip wall studio vj video mapping image projector stream mixer sources camera hls live',
      ],
    ],
  },
  {
    name: 'Run & exchange',
    items: [
      ['workerDesk', 'Activity', 'Playback monitor', 'Rehearse on an independent clock and inspect DMX', '', 'tester grid 512 channels 44hz 40hz worker bridge clock timing history skipped ticks missed deadlines gap interruptions'],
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
      ['motorAudit', 'Gauge', 'Motor rehearsal', 'Check pan, tilt and zoom at each cue', '', 'lens zoom timing travel late arrival movers rehearsal lag speed settle'],
      ['rigLab', 'Gauge', 'Touring rig lab', 'Compare cues, fixtures and equipment failures offline', '', 'virtual timing capture testing rehearsal fault simulation pcap meter slow frames missed dropped deadline cycle latency 25 ms p99 cpu budget'],
      [
        'packages',
        'FolderOpen',
        'Production exchange',
        'Swap shows, rigs, scenes and effects',
        '',
        'packages zip electrics recovery modules import export',
      ],
      ['exchange', 'FolderOpen', 'File exchange', 'Open a file or find a supported format', '', 'import export open save files app compare revision'],
      ['exchange:native', 'Repeat2', 'Native projects', 'Pair originals and exports, verify returns', '', 'round trip handoff return compare projects revisions native.zip'],
      ['workspace', 'LayoutGrid', 'Workspace layout', 'Resize, swap and save panels on this desktop', 'Shift+W', 'workspace arrangement resize sidebar timeline dock panels inspector'],
      ['monitor', 'Monitor', 'Cue monitor', 'Send cue notes and timing to a second window', '', 'second screen operator dual display projector next standby countdown'],
      ['compareMvr', 'Grid3x3', 'Compare a returned MVR', 'Read-only checks and a difference report', '', 'mvr cad drawing exchange return mounts profiles addresses'],
      ['importMvr:cad', 'Box', 'CAD revision', 'Compare a returned MVR in 3D and keep your cues', '', 'match fixtures resume review reconcile drawing changes merge plot patch spare substitution stages sightlines split view before after mount offsets supports'],
      ['cadPractice', 'Box', 'Stage comparison practice', 'Try a 400-light CAD revision without changing your show', '', 'try example drawing rehearsal learn sample split mvr tour nightfall'],
      ['reviseMvr', 'FileText', 'Update an MVR plot', 'Return a revised copy with original assets', '', 'mvr cad drawing exchange revision'],
      ['rigModes', 'SlidersHorizontal', 'Touring fixture modes', 'Review manufacturers and channel counts', '', 'personality rivale extended compact generic rig dmx'],
      ['outputs', 'Radio', 'Output settings', 'Review connections and devices', '', 'preview connect network controllers usb wled dmx adalight serial hardware'],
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
      ...headlineExamples,
      ...performances,
      guideCommand,
      ...musicExamples,
      ...cueExamples,
      ...liveExamples,
    ],
  },
];

const tools = groups.slice(0, -1).flatMap(g => g.items);
const practice = groups.at(-1)!.items;
const registry = new Map(tools.map(item => [item[0], item]));
const fileActions: Command[] = [
  ['new', 'Plus', 'New show', 'Pick a venue, home or LED strip'],
  ['open', 'FolderOpen', 'Open file', 'Choose music, a show, a drawing or an exchange file'],
  ['save', 'Download', 'Export show', 'Download a Studio JSON copy'],
  ['help', 'CircleHelp', 'Quick guide & shortcuts', 'Learn the controls', '?'],
  ['undo', 'Undo2', 'Undo', 'Revert the last show edit'],
  ['redo', 'Redo2', 'Redo', 'Restore the last undone edit'],
];
const workflow = {
  all: ['All tools', 'LayoutGrid'],
  draft: ['Stage & rig', 'Box'],
  program: ['Programming', 'SlidersHorizontal'],
  prep: ['Live prep', 'Radio'],
  exchange: ['Files & exchange', 'Repeat2'],
  practice: ['Practice shows', 'Disc3'],
} satisfies Record<string, [string, Icon]>;
type Phase = keyof typeof workflow;
const shelves: Record<Exclude<Phase, 'practice'>, string[][]> = {
  all: [
    ['Create a show', 'source', 'conduct', 'buildSet', 'refine'],
    ['Prepare the production', 'patchStudio', 'preflight', 'exchange', 'exchange:native'],
    ['Shape the music', 'arc', 'motion', 'balance', 'lyrics', 'wallTrack', 'media', 'fx', 'projection', 'reference'],
    ['Program cues', 'programmer', 'tracking', 'programSources:cue', 'timing', 'palettes', 'paths', 'marks', 'stackEdit'],
    ['Direct with AI', 'assist', 'equipment', 'equipment:review', 'models'],
    ['Stage & rig', 'addFixture', 'venue', 'profiles', 'rigModes', 'tour', 'circuits', 'motorAudit'],
    ['Workspace', 'workspace', 'monitor'],
    ['Rehearse & run', 'explainOutput', 'workerDesk', 'rigLab', 'sync', 'setlist', 'signals', 'followSpot', 'coverage', 'audience', 'routes', 'outputs'],
    ['Save & share', 'showFiles', 'packages', 'compareMvr', 'importMvr:cad', 'cadPractice', 'reviseMvr', 'changes', 'rehearsalRoom', 'independent', 'files', 'legacy'],
  ],
  draft: [
    ['Build the space', 'workspace', 'venue', 'buildSet', 'exchange', 'compareMvr', 'importMvr:cad', 'tour', 'media'],
    ['Add lights', 'addFixture', 'profiles', 'patchStudio', 'rigModes', 'equipment', 'circuits', 'routes'],
    ['Check the plot', 'preflight', 'equipment:review', 'coverage', 'motorAudit', 'rigLab', 'audience'],
  ],
  program: [
    ['Score the music', 'source', 'conduct', 'arc', 'lyrics', 'reference', 'equipment'],
    ['Edit cues', 'workspace', 'programmer', 'explainOutput', 'tracking', 'programSources:cue', 'palettes', 'timing', 'stackEdit'],
    ['Design the look', 'motion', 'balance', 'paths', 'marks', 'fx', 'projection', 'wallTrack', 'media'],
    ['Work with AI', 'refine', 'assist', 'models'],
  ],
  prep: [
    ['Check the rig', 'preflight', 'equipment:review', 'rigLab', 'motorAudit', 'audience', 'coverage', 'circuits', 'patchStudio', 'routes', 'tour'],
    ['Rehearse', 'explainOutput', 'monitor', 'workerDesk', 'signals', 'stackEdit', 'timing', 'followSpot', 'marks', 'sync', 'setlist'],
    ['Hand off & run', 'independent', 'rehearsalRoom', 'changes', 'exchange', 'files', 'packages', 'outputs'],
  ],
  exchange: [
    ['Work with other apps', 'exchange', 'exchange:native', 'wallTrack', 'profiles', 'legacy'],
    ['Revise a drawing', 'compareMvr', 'importMvr:cad', 'reviseMvr', 'cadPractice'],
    ['Save & collaborate', 'showFiles', 'packages', 'files', 'changes', 'rehearsalRoom', 'independent'],
  ],
};
// A voluntary tool filter for this tab. Never infer that opening a tool
// finished the work, and never store a workflow in the production.
let activeGuide = '';
let lastStep = '';
// Personal notes live for the editing session only. Membership is per
// guide *and* action, so swapping a rig's available tools doesn't move a mark.
const marks = new Map<string, Set<string>>();
export function resetTaskGuides() {
  marks.clear();
  activeGuide = lastStep = '';
}
const pinKey = 'open-ambilight-tool-pins-v1';
const pinnable = (id: string) => registry.has(id) && id !== 'legacy';
function readPins(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(pinKey) || '[]');
    return Array.isArray(list) ? [...new Set(list.filter(pinnable))] : [];
  } catch {
    return [];
  }
}

function entry([id, glyph, title, detail, key]: Command, pinned: boolean, extra = '', checked?: boolean) {
  const label = (pinned ? 'Unpin ' : 'Pin ') + title;
  return `<div class="sm-row">
    ${checked === undefined ? '' : `<label class="sm-mark" title="Mark as done for this session">
      <input type="checkbox" data-mark="${esc(id)}" aria-label="${esc(title)} done" ${checked ? 'checked' : ''}></label>`}
    <button type="button" data-act="${esc(id)}" class="sm-entry" title="${esc(title + ' · ' + detail)}" ${extra}>
      ${icon(glyph, 17)}<span><b>${esc(title)}</b><small>${esc(detail)}</small></span>${key ? '<kbd>' + esc(key) + '</kbd>' : ''}
    </button>
    ${pinnable(id) ? `<button type="button" class="sm-pin" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="${pinned}" data-pin="${esc(id)}">${icon('Pin', 14)}</button>` : ''}
  </div>`;
}

function overview(s: Show, patch: Patch, phase: Phase) {
  if (phase === 'draft') {
    const missing = s.fixtures.filter(f => !f.circuit.trim() || !f.watts).length;
    return patch.universes.length + ' universes · ' + (missing ? missing + ' missing circuit or load' : 'All loads assigned');
  }
  if (phase === 'program') return s.cues.filter(c => c.arc).length + ' of ' + s.cues.length +
    ' cues scored · ' + s.cues.filter(c => c.arc?.locked).length + ' locked · ' + clock(s.duration);
  if (phase === 'prep') return s.cues.filter(c => !c.trigger).length + ' GO cues · ' +
    (s.executors?.length ?? 0) + ' playbacks · ' + (s.take?.length ?? 0) + ' recorded actions';
  if (phase === 'exchange') return 'Keep a Studio copy and your media before transferring files.';
  if (phase === 'practice') return 'Compare designs in place. Opening a show switches workspaces.';
  return s.fixtures.length + (s.fixtures.length === 1 ? ' fixture · ' : ' fixtures · ') +
    patch.pixels.toLocaleString() + (patch.pixels === 1 ? ' pixel · ' : ' pixels · ') +
    s.cues.length + (s.cues.length === 1 ? ' cue' : ' cues');
}

function formatResult(text: string): Command | undefined {
  const term = text.replace(/^(?:open|import|export|save|compare)\s+/i, '').trim();
  if (term.length < 2 || !/[a-z]/i.test(term)) return;
  const path = findExchange(term)[0];
  if (!path) return;
  if (path.target === 'native' && isNativeProjectQuery(term)) {
    const kind = projectKindFor(term);
    if (!kind) return registry.get('exchange:native');
    return ['exchange:native:' + kind, 'Repeat2', path.title + ' · Native projects', path.via + ' · ' + path.open];
  }
  const ext = /(?:^|\.)(mvr|gdtf|xml|csv|json|mid|zip|svg|dxf|tsv)$/i.exec(term)?.[1];
  const title = ext ? ext.toUpperCase() : path.title;
  const detail = ext ? 'Review supported apps, formats and import options' : path.via + ' · ' + path.open;
  return ['exchange:search:' + encodeURIComponent(term.replace(/\p{Surrogate}/gu, '')), 'Repeat2', title + ' · File exchange', detail];
}

export function project(
  s: Show, saved: boolean, patch: Patch = buildPatch(s.fixtures), switchLabel = '', olderWorkspace = false,
  context = { find: false, olderExtended: false, canInspect: true, director: false, undo: false, redo: false, guided: true, editionLabel: '' },
) {
  let phase: Phase = 'all';
  let pins = readPins();
  const touring = isNightfallRig(s);
  const available = (id: string) => id !== 'rigModes' || touring;
  const guides = taskGuides(s);
  const sample = patch.rows.find(row => row.spans.length && !row.errors.length);
  const channelExample = sample ? 'U' + slotAddress(sample.endUniverse, sample.endChannel) : 'U1.035';
  const initialGuide = context.guided && guides.some(g => g.id === activeGuide) ? activeGuide : '';
  open(
    'Show file & tools',
    `<div class="sm-file">
      <label>${icon('PencilRuler', 15)}${input('name', s.name, 'Project name')}</label>
      ${btn('new', 'Plus', 'New show', 'New show', 'box') + btn('open', 'FolderOpen', 'Open file', 'Open file · Shows, songs, plots, fixtures, sequences and timing files', 'box') + btn('save', 'Download', 'Export show', 'Export show · Studio JSON', 'primary')}
    </div>
    <div class="sm-search">${icon('Search', 18)}<input type="search" autocomplete="off" aria-label="Find a tool, cue, fixture, app or practice show" placeholder="Search tasks, tools, cues or apps" spellcheck="false" maxlength="120"><small role="status"></small><kbd title="Press / to open Tools">/</kbd></div>
    <div class="sm-body">
      <div class="sm-phase" role="group" aria-label="Show tools by workflow">${Object.entries(workflow)
        .map(([key, [name, glyph]]) => `<button type="button" data-phase="${key}" aria-pressed="${key === phase}">${icon(glyph, 16)}${name}</button>`).join('')}
        <div class="sm-hints"><strong>Try a search</strong>${['Cue 1', 'Fixture 1', channelExample, 'REAPER'].map(example =>
          `<button type="button" data-query="${example}">${example}${icon('ArrowRight', 13)}</button>`).join('')}</div>
      </div>
      <div class="sm-main">
        <div class="sm-context"><span id="sm-overview"></span>${!patch.valid ? btn('preflight', 'Triangle', 'Patch issues', 'Review patch issues', 'sm-patch-alert') : ''}
          <select id="sm-task" aria-label="Find tools by task" ${context.guided ? '' : 'hidden'}>
            <option value="">Choose a task…</option>${guides.map(g =>
              `<option value="${g.id}">${esc(g.name)}</option>`).join('')}
          </select>
        </div>
        <div class="sm-results"></div>
      </div>
    </div>
    <div class="sm-foot">${context.olderExtended ? btn('switchHome:extended', 'History', 'Earlier Nightfall') : ''}${olderWorkspace ? btn('switchHome:older', 'History', 'Earlier workspace') : ''}${switchLabel ? btn('switchHome', 'History', switchLabel) : ''}${context.editionLabel ? btn('switchHome:edition', 'History', context.editionLabel) : ''}${showcaseLink(true)}<a class="sm-classic" href="https://eric-rolph.github.io/open-ambilight-classic/" target="_blank" rel="noopener noreferrer">${icon('House', 15)}Classic</a>${btn('help', 'CircleHelp', 'Quick guide & shortcuts')}
      <small class="${saved ? '' : 'sm-warning'}">${saved ? 'Local autosave · Keep audio and media separately.' : 'Local save failed. Export before closing.'}</small>
    </div>`,
  );
  dialog.className = 'show-menu';
  mountOffline(dialog);
  const search = dialog.querySelector<HTMLInputElement>('.sm-search input')!;
  const result = dialog.querySelector<HTMLElement>('.sm-results')!;
  const count = dialog.querySelector<HTMLElement>('.sm-search small')!;
  const info = dialog.querySelector<HTMLElement>('#sm-overview')!;
  const task = dialog.querySelector<HTMLSelectElement>('#sm-task')!;
  task.value = initialGuide;
  const selectors = dialog.querySelectorAll<HTMLButtonElement>('[data-phase]');
  const buttons = () => Array.from(result.querySelectorAll<HTMLButtonElement>('.sm-entry:not(:disabled)'));

  const jump = (guide: (typeof guides)[number], full = false) => {
    const [, glyph] = registry.get(guide.id === 'direct' ? 'assist' : guide.steps[0][0])!;
    return `<button type="button" data-guide="${guide.id}" class="sm-start${full ? ' sm-entry' : ''}">${icon(glyph, 16)}
      <span><b>${esc(guide.name)}</b>${full ? '<small>' + esc(guide.note) + '</small>' : ''}</span>${icon('ArrowRight', 14)}</button>`;
  };

  function draw() {
    const raw = search.value.trim();
    const guide = !raw && context.guided && guides.find(g => g.id === task.value);
    task.hidden = !!raw || !context.guided;
    for (const control of selectors) control.setAttribute('aria-pressed', String(!raw && !guide && control.dataset.phase === phase));
    const sections: string[] = [];
    function section(name: string, items: Command[], extra = '', cls = '') {
      items = items.filter(([id]) => available(id));
      if (!items.length) return;
      sections.push(`<div class="sm-group ${cls}"><h3>${esc(name)}</h3>${items.map(item => entry(item, pins.includes(item[0]), extra)).join('')}</div>`);
    }
    result.classList.toggle('sm-filter', !!raw);
    if (raw) {
      const direct = directLookup(raw);
      const exact = exactTool(raw);
      const suggested = context.guided && !exact && !direct && guideMatch(guides, raw);
      if (suggested) sections.push(`<div class="sm-group"><h3>Task guide · ${suggested.steps.length} steps</h3><div class="sm-row">${jump(suggested, true)}</div></div>`);
      const targets = exact ? [] : findTargets(s, raw, patch);
      const toolsFound = direct ? [] : exact ? [...tools, ...fileActions].filter(row => row[0] === exact) : rankTools(tools.filter(([id]) => available(id)), raw);
      const format = direct || exact ? undefined : formatResult(raw);
      const demos = direct || exact ? [] : rankTools(practice, raw);
      const match = format && !toolsFound.some(item => item[0] === format[0]) ? [format] : [];
      const filesFirst = match.length && (!toolsFound.length || /[.]/.test(raw) ||
        /^(open|import|export|save)\s/i.test(raw) || format![2].split(' · ')[0].toLowerCase() === raw.toLowerCase());
      if (filesFirst) section('Files & exchange', match);
      const targetSection = () => section('In this show', targets.map(t => [
        (t.kind === 'cue' ? 'inspectCue:' : 'inspectFixture:') + t.index,
        t.kind === 'cue' ? 'ListVideo' : 'Spotlight', t.title, t.detail,
      ]), context.canInspect ? '' : 'disabled');
      const scoped = /^(cue|dmx|fixture|mvr)[\s:@#]/i.test(raw);
      if (scoped) targetSection();
      const unavailable = (exact === 'undo' || exact === 'redo') && !context[exact];
      section('Tools', toolsFound, unavailable ? 'disabled' : '');
      if (!scoped) targetSection();
      if (!filesFirst) section('Files & exchange', match);
      section('Practice shows & comparisons', demos, 'data-practice');
      const n = targets.length + toolsFound.length + demos.length + match.length + (suggested ? 1 : 0);
      count.textContent = n === 1 ? '1 match' : n + ' matches';
      info.textContent = unavailable ? 'No ' + exact + ' available right now.' : targets.length
        ? context.canInspect ? 'Select a cue to pause and edit, or a fixture to inspect.' : 'Return to Design in Preview and stop live inputs to inspect cues or fixtures.'
        : 'Search across all tools · Use ↑ ↓ to select and Enter to open.';
      if (!sections.length) sections.push('<p class="sm-empty">' + (direct
        ? 'No match in this show. Try Cue 1, Fixture 1, DMX 1.001 for a fixture start or ' + channelExample + ' for a patched channel.'
        : 'No matches. Try a tool name, a cue number or a file extension.') + '</p>');
    } else if (guide) {
      count.textContent = '';
      info.textContent = context.director ? 'Director preview · Review your draft before leaving.' : overview(s, patch, 'all');
      const done = marks.get(guide.id) ?? new Set<string>();
      const steps = guide.steps.map(([id, hint]) => {
        const [action, glyph, title, , key] = registry.get(id)!;
        const detail = context.director && id === 'compareMvr'
          ? 'Read-only in Director. Keep your draft first to continue directly into CAD revision.'
          : hint;
        return (action === lastStep ? '<li data-last>' : '<li>') +
          entry([action, glyph, title, detail, key], pins.includes(id), '', done.has(id)) + '</li>';
      });
      sections.push(`<div class="sm-guide"><div><h3>${esc(guide.name)}</h3>
        <button type="button" data-end-guide>${icon('X', 15)} All tools</button></div>
        <p>${esc(guide.note)}</p>
        ${guide.id === 'return' ? '<button type="button" class="box" data-act="cadPractice">Try a 3D comparison with sample files</button>' : ''}
        <div class="sm-progress">
          <progress aria-label="Steps marked done"></progress><output aria-live="polite"></output>
          <button type="button" data-resume>First unchecked ${icon('ArrowDown',14)}</button>
          <button type="button" data-reset-marks>Clear marks</button>
        </div>
        <ol>${steps.join('')}</ol>
        <small>Check off steps yourself. Marks stay in this tab until you reload or open another show. They never approve changes.</small></div>`);
    } else {
      count.textContent = '';
      info.textContent = context.director ? 'Director preview · Project counts refer to the saved cues.' : overview(s, patch, phase);
      if (phase === 'practice') {
        section('Full shows', performances, 'data-practice');
        section('Compare designs', [guideCommand], 'data-practice');
        section('Music, timecode & references', musicExamples, 'data-practice');
        section('Cue programming & optics', cueExamples, 'data-practice');
        section('Rigs & live playback', liveExamples, 'data-practice');
      }
      else {
        if (phase === 'all') section('Pinned tools', pins.map(id => registry.get(id)!), '', 'sm-pinned');
        if (context.guided) {
          const tasks: Record<Phase, string[]> = { all: [], practice: [], draft: ['rig', 'return'], exchange: ['handoff', 'return'],
            prep: ['check', 'theatre'], program: ['direct', 'theatre', 'song'] };
          const quick = phase === 'all' ? guides.slice(0, 3) : guides.filter(g => tasks[phase].includes(g.id));
          if (quick.length) sections.push(`<div class="sm-starts" role="group" aria-label="Task guides">
            ${quick.map(g => jump(g)).join('')}
          </div>`);
        }
        for (const [name, ...ids] of shelves[phase]) {
          section(name, ids.filter(id => phase !== 'all' || !pins.includes(id)).map(id => registry.get(id)!));
        }
      }
    }
    result.innerHTML = sections.join('');
    result.scrollTop = 0;
    if (guide) progress();
    const last = result.querySelector<HTMLElement>('li[data-last]');
    if (last && last.getBoundingClientRect().bottom > result.getBoundingClientRect().bottom)
      last.scrollIntoView({ block: 'center' });
  }
  function progress() {
    const boxes = Array.from(result.querySelectorAll<HTMLInputElement>('[data-mark]'));
    if (!boxes.length) return;
    const done = boxes.filter(box => box.checked).length;
    const meter = result.querySelector('progress')!;
    meter.max = boxes.length;
    meter.value = done;
    result.querySelector('output')!.textContent = done + ' of ' + boxes.length + ' marked';
    result.querySelector<HTMLButtonElement>('[data-resume]')!.disabled = done === boxes.length;
    result.querySelector<HTMLButtonElement>('[data-reset-marks]')!.disabled = !done;
  }
  function resume() {
    const row = result.querySelector<HTMLInputElement>('[data-mark]:not(:checked)')?.closest('li');
    row?.querySelector<HTMLButtonElement>('.sm-entry')?.focus();
  }
  result.onchange = e => {
    const box = e.target;
    if (!(box instanceof HTMLInputElement) || !box.dataset.mark || !task.value) return;
    const done = marks.get(task.value) ?? new Set<string>();
    if (box.checked) done.add(box.dataset.mark);
    else done.delete(box.dataset.mark);
    marks.set(task.value, done);
    progress();
  };
  task.onchange = () => {
    lastStep = '';
    activeGuide = task.value;
    phase = 'all';
    draw();
  };
  for (const control of selectors) control.onclick = () => {
    phase = control.dataset.phase as Phase;
    if (task.value) lastStep = activeGuide = task.value = '';
    search.value = '';
    draw();
    control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  for (const hint of dialog.querySelectorAll<HTMLButtonElement>('[data-query]')) hint.onclick = () => {
    search.value = hint.dataset.query!;
    draw();
    search.focus();
    search.select();
  };
  result.onclick = e => {
    const target = e.target as HTMLElement;
    if (target.closest('[data-resume]')) return resume();
    if (target.closest('[data-reset-marks]')) {
      marks.delete(task.value);
      for (const box of result.querySelectorAll<HTMLInputElement>('[data-mark]')) box.checked = false;
      progress();
      result.querySelector<HTMLButtonElement>('[data-resume]')?.focus();
      return;
    }
    const jump = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-guide]');
    if (jump) {
      if (task.value !== jump.dataset.guide) lastStep = '';
      activeGuide = task.value = jump.dataset.guide!;
      search.value = '';
      draw();
      (result.querySelector<HTMLButtonElement>('li[data-last] .sm-entry') ?? buttons()[0])?.focus({preventScroll:true});
      return;
    }
    if ((e.target as HTMLElement).closest('[data-end-guide]')) {
      lastStep = activeGuide = task.value = '';
      phase = 'all';
      draw();
      task.focus();
      return;
    }
    const step = (e.target as HTMLElement).closest<HTMLButtonElement>('.sm-guide .sm-entry');
    if (step) lastStep = step.dataset.act!;
    const pin = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-pin]');
    if (!pin) return;
    const id = pin.dataset.pin!;
    if (!pinnable(id)) return;
    pins = pins.includes(id) ? pins.filter(x => x !== id) : [...pins, id];
    draw();
    try { localStorage.setItem(pinKey, JSON.stringify(pins)); }
    catch { count.textContent = 'Pins unavailable on this device'; }
    result.querySelector<HTMLButtonElement>(`[data-pin="${id}"]`)?.focus();
  };
  search.oninput = draw;
  search.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'Escape' && search.value) {
      e.preventDefault();
      search.value = '';
      draw();
      return;
    }
    const matches = buttons();
    if (e.key === 'Enter' && search.value.trim() && !e.repeat) {
      e.preventDefault();
      if (matches.length === 1 && !matches[0].hasAttribute('data-practice') &&
        !['legacy', 'undo', 'redo', 'save'].includes(matches[0].dataset.act!)) matches[0].click();
      else matches[0]?.focus();
    } else if (e.key === 'ArrowDown' && matches.length) {
      e.preventDefault();
      if (!search.value.trim() && result.querySelector('[data-mark]:checked') && result.querySelector('[data-mark]:not(:checked)')) resume();
      else matches[0].focus();
    }
  };
  result.onkeydown = e => {
    if (e.key === 'Escape' && search.value) {
      e.preventDefault();
      search.value = '';
      draw();
      search.focus();
      return;
    }
    if (!(e.target instanceof HTMLButtonElement) || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const row = e.target.closest('.sm-row')?.querySelector<HTMLButtonElement>('.sm-entry');
    if (!row) return;
    e.preventDefault();
    const matches = buttons();
    const i = matches.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1);
    if (i < 0) search.focus();
    else matches[i]?.focus();
  };
  draw();
  if (context.find || matchMedia('(pointer:fine)').matches) search.focus({ preventScroll: true });
}
