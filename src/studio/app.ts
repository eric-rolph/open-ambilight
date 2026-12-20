import { clearBodies } from './bodyLibrary';
import { callIndex, callLabel, reconcileCalls } from './callNumbers';
import { serializeTourShow } from './tourShow';
import { checkMeasuredMode, motorTargets, rateKeys, setMotorRates, type MotorRates } from './fixtureRates';
import { checkAccentPatch } from './cadAccents';
import { openReferenceStudio } from './referencePanel';
import { readReferencePreview } from './referenceProbe';
import { filmKey } from './referenceStudies';
import { travelStudy } from './travelExample';
import { openMarks, readMarkProbe } from './markPanel';
import { assertTrackingKept, carryTracking } from './trackingRebuild';
import { assertProgramKept, guardProgram, programPreviewReason, rebuildProgram } from './programming';
import { recordEdits, templateSources, type Author } from './programFields';
import { trackingStudy } from './trackingStudy';
import { markStudy } from './markStudy';
import { partStudy } from './partStudy';
import { cueDuration } from './transition';
import { readTimingProbe } from './timingProbe';
import { individualStudy } from './individualTime';
import { copyFixtureTiming } from './fixtureTimingRefs';
import { openFraming } from './framePanel';
import { refreshBeam, refreshBeamCurve } from './beamInspector';
import { openCircuitBook } from './circuitBookPanel';
import { openModels } from './modelPanel';
import { recentModel } from './modelConnection';
import { openChangeBook } from './changeBookPanel';
import { editedColor, keepLayerColor } from './arcColor';
import '@fontsource-variable/inter';
import './studio.css';
import { Signals } from '../interaction/panel';
import { LightPreview, preset as signalPreset, wallPreview } from '../interaction/routes';
import { roles as signalGroups } from './stageGroups';
import './director.css';
import { StackCapture } from './stackCapture';
import { CueStack, nextRecall, type Recall } from './cueStack';
import { createStackDemo } from './stackRecipes';
import { openStackEditor, stackPanel, stackMini, syncStack } from './stackPanel';
import { cameraAngles, cameraFor } from './gpu/camera';
import { cameraTrack } from './cameraTrack';
import nightfallShots from '../../scripts/nightfall-extended.cameras.json';
import { configureStudy } from './rockPatch';
import { isStudy } from './rockPlots';
import { isVenueStudy } from './venueStudies';
import { headlineTemplates, isHeadlineRig } from './headlineRigs';
import { housePanel } from './housePanel';
import { houseFromQuery, houseLabel, seatAt } from './redBowl';
import { harmony, type Rule } from './harmony';
import { Director } from './director';
import { board, refreshBoard, directorInfo, updateMeter, offerDirectorHandoff } from './directorPanel';
import { directorHandoff, type DirectorHandoff } from './directorHandoff';
import { maxStudyBytes } from './stemStudy';
import { chapters, activeRoles, demoMap, initialDirection, musicScore, stageMap } from './score';
import storm from './storm.show.json?raw';
import type { StageGroupRole, StageFixtureKind, AudioAnalysisFrame } from '../types';
import { buildOfflineCueSheet } from '../engine/aiShowDirector';
import {
  type Fixture,
  type Show,
  type Venue,
  fixtureNumbers,
  resolveMask,
  mergeRig,
  fitToTrack,
  type Cue,
  type Layer,
  roles,
  effects,
  kinds,
  clamp,
  cueAt,
  uid,
  validateShow,
} from './model';
import { createShow, templates, migrateClassic, fixture, makeLayer, palettes, fromSheet } from './presets';
import { History, homeProject, showcaseWorkspace, storeKey } from './history';
import { workspaceJSON } from './workspaceStorage';
import { ShowFileStore } from './showFiles';
import { installOffline } from './offlineStudio';
import { usbProSupported } from './usbPro';
import { readMSCCommand, validMSCList } from './msc';
import { attachAtmosphere } from './atmospherePanel';
import { MidiChase } from './chase';
import { LtcInput } from './ltcInput';
import { openLtcPanel } from './ltcPanel';
import { openArc } from './arcPanel';
import { composeArc } from './arcPlan';
import { arcFallback } from './arcMusic';
import { openSync } from './syncPanel';
import { syncStudy } from './syncDesk';
import { fps as codeFps } from './timecode';
import { atCode, scaleClock } from './syncClock';
import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { ShowEngine } from './engine';
import { PreviewPanel } from './gpu/panel';
import { Stage, type View } from './stage';
import { StudioAudio, isLauncher, type StudioSource } from './audio';
import { aimAtPoint, isLamp } from './heads';
import { Nightfall, NIGHTFALL_LENGTH, SYNTH_STUDY } from './nightfall';
import recordingUrl from './nightfall-extended.mp3?url';
import {
  nightfallAtRedRocks, recordingAnalysis, recordingGrid, recordingHash, recordingLength, recordingPeaks, recordingMap,
} from './nightfallRecording';
import { whoElseShow } from './whoElse';
import { concertPreview } from './concertPreview';
import { openFxPanel } from './fxPanel';
import { openControlPanel } from './controlPanel';
import { openLyrics } from './lyricPanel';
import { scaleLyrics } from './lyrics';
import { scoreFx } from './fxScore';
import { PlaybackDesk } from './executorPanel';
import { detachEdits, unlinkLayer, selection as layerSelection } from './library';
import { SetRun, filesForSet, reference, fileKey } from './setRun';
import { openSetlist } from './setlistPanel';
import { type SetList, createSetItem, emptySet } from './setlist';
import { readSet } from './setlistStore';
import { nightfallStudies } from './nightfallStudies';
import { buildPlan } from './showPlan';
import { seedLibrary, lead as leadIndex } from './paletteDesk';
import { openLibrary } from './libraryPanel';
import { designSongPage } from './songPlaybacks';
import { generatePage } from './executorDesign';
import { scaleTake, resolveSequence } from './executors';
import { PlaybackRack, auditionExecutor, isolatedBackground, isolatedExecutor } from './executorRuntime';
import { scaleEffects } from './fx';
import { rehearsalMusic } from './rehearsalMusic';
import { assistantRecording } from './rehearsalInput';
import { recordedWall } from './replayMusic';
import { songGrid, snapBeat, restoreSongGrid, savedTiming, matchesRecording } from './songTiming';
import { openTiming } from './timingPanel';
import { timingStudy } from './timingDesk';
import { openChoreography } from './motionPanel';
import { openPaths, readPathProbe } from './pathPanel';
import { festivalPaths, type PathCapture } from './pathEdit';
import { motionExample } from './motionEdit';
import { openPatchStudio } from './patchPanel';
import { packageDemo } from './patchDesk';
import { openBalance } from './balancePanel';
import { balanceDemo, balanceReference } from './balanceTools';
import { openTour } from './tourPanel';
import { openPackages } from './packagePanel';
import { openSetEditor } from './scenicEditor';
import { positionStudy } from './positionStudy';
import { createPiece } from './scenic';
import { openAssistant } from './assistantPanel';
import { openFollow } from './followPanel';
import { openPreflight } from './preflightPanel';
import { openAudience } from './audiencePanel';
import { reviewEdits } from './revisionPanel';
import { ProfileDesk, reviewOutput } from './profileDesk';
import './production.css';
import { LiveLooks } from './playbacks';
import { LiveProgrammer } from './liveProgrammer';
import { WallReceiver } from './wallReceiver';
import { MediaDeck } from './media';
const looks = new LiveLooks();
const manualDesk = new LiveProgrammer();
const media = new MediaDeck(
  (msg) => toast(msg, 6000),
  () => {
    dirty = true;
  },
);
const wallReceiver = new WallReceiver((stateChanged) => {
  dirty = true;
  if (stateChanged) status();
});
const profileDesk = new ProfileDesk();
let editNumber = 0;
let mvrSource: File | undefined;
let workerDeskOpen = false;
let pendingLayout = '', pendingUsbLayout = '';
import { ConsoleInput } from './consoleInput';
import { DmxOutput } from './dmx';
import type { RoutePlan } from './dmxRoutes';
import { editRoutes } from './routeEditor';
import { StripOutput, stripOptions } from './strip';
import { autoPatch, buildPatch } from './patch';
import {
  importCsv,
  exportCsv,
  exportCueCsv,
} from './exchange';
import { exportPortablePlot } from './portablePlot';
import { printPlan } from './paper';
import {
  byId,
  showcaseLink,
  esc,
  btn,
  input,
  field,
  select,
  icon,
  clock,
  pad,
  toast,
  dialog,
  open,
  download,
  type Icon,
} from './ui';
import { controls, timeline, Wave } from './timeline';
import * as panel from './panels';
import { arrangeToMusic } from './phrases';
import { type Launch, launchDelay, CueMonitor } from './desk';
import * as menus from './menus';
import { showcaseMoments } from './nightfallShowcase';
import { productionNightfall, releaseSampleWheels } from './nightfallRig';
import { concertLink, demoSlot, isMix, mixes } from './demoLibrary';
import { nightfallGuide } from './nightfallGuide';
import { hasMatrix, isPixelBank, physicalBank } from './pixelLook';
import { DemoWall, demoTrack } from '../walls/demo';
import { projectWall as linkedWall } from './projectWall';
import { preparePlayerAudio } from './playerAudio';
import { WorkspaceLayout } from './workspace';

const root = byId('studio');
const workspace = new WorkspaceLayout(root);
const scene = new Stage(byId<HTMLCanvasElement>('scene'), () => {
  dirty = true;
});
scene.gpu.wallMedia = () => media.source ?? wallReceiver.source;
const graphics = new PreviewPanel(scene, () => {
  dirty = true;
});
const demoWall = new DemoWall(scene);
let audio = new StudioAudio((m) => toast(m, 6000));
const engine = new ShowEngine();
const wave = new Wave();
const monitor = new CueMonitor();
const deskInput = new ConsoleInput((msg) => {
  closeConsole();
  toast(msg, 7000);
});
let launch: Launch = 'now';
let queued: { index: number; at: number } | undefined;
let analysis = audio.tick();
const strip = new StripOutput(outputError);
const dmx = new DmxOutput(outputError);
let reviewedRoutes: { plan: RoutePlan; layout: string } | undefined;
const outputOptions = stripOptions();
let addressed = false,
  connecting = false,
  connection = '';
function outputError(m: string) {
  if (!strip.connected && !dmx.connected) connection = '';
  toast(m, 7000);
  header();
}
// The worked example gets an independent autosave, including subsequent edits.
const options = new URLSearchParams(location.search);
const exampleType = options.get('show');
const concertExample = exampleType === 'who-else';
const nightfallExample = exampleType === 'nightfall';
const originalExample = exampleType === 'nightfall-original';
const variation =
  exampleType === 'copper' || exampleType === 'glacial' ? nightfallStudies[exampleType] : undefined;
const arcExample = exampleType === 'arc';
const syncExample = exampleType === 'sync' || exampleType === 'clock';
const individualExample = exampleType === 'individual';
const markExample = exampleType === 'marks';
const trackingExample = exampleType === 'tracking';
const productionExample = exampleType === 'equipment' || exampleType === 'projection';
let followSpot: ReturnType<typeof openFollow> | undefined;
const followExample = exampleType === 'followspot';
const pathExample = exampleType === 'paths';
const positionExample = exampleType === 'positions';
const motorExample = exampleType === 'travel';
const refExample = exampleType === 'reference' || motorExample;
const film = filmKey(options.get('study'));
const partExample = exampleType === 'parts';
const motorsExample = exampleType === 'motors';
const timingExample = exampleType === 'timing' || individualExample || partExample || motorsExample;
const motionStudy = exampleType === 'motion';
const frameExample = exampleType === 'framing';
const beamExample = exampleType === 'beams' || frameExample;
const patchExample = exampleType === 'patch';
const balanceExample = exampleType === 'balance';
const tourExample = exampleType === 'tour';
const stackExample = exampleType === 'stack';
const stackRig =
  (stackExample || balanceExample || motionStudy || timingExample || syncExample || arcExample) &&
  options.get('rig') === 'strip'
    ? 'strip120'
    : (stackExample || pathExample) && options.get('rig') === 'festival'
      ? 'amphitheatre'
      : 'sandstone';
const setExample = exampleType === 'setlist';
const paletteDemo = exampleType === 'palettes' || !!variation || setExample;
const deskExample = exampleType === 'desk';
const festival =
  nightfallExample ||
  originalExample ||
  concertExample ||
  followExample ||
  positionExample ||
  pathExample ||
  beamExample ||
  arcExample ||
  motionStudy ||
  syncExample ||
  timingExample ||
  markExample ||
  trackingExample ||
  productionExample ||
  refExample ||
  patchExample ||
  balanceExample ||
  tourExample ||
  stackExample ||
  paletteDemo ||
  deskExample ||
  exampleType === 'routes' ||
  exampleType === 'festival' ||
  exampleType === 'effects';
const example = isStudy(exampleType) || isVenueStudy(exampleType) || isHeadlineRig(exampleType) || festival || exampleType === 'strip' || exampleType === 'storm';
const autoBenchmark = festival && !concertExample && options.get('bench') === '1';
// Give the new arrangement its own save. The original link in the menu
// still opens any edits made under the former Nightfall storage key.
const requestedMix = options.get('mix');
const mix = nightfallExample && isMix(requestedMix) ? requestedMix : undefined;
const festivalMix = mix === 'showcase' || mix === 'counterpoint' || mix === 'voices' || mix === 'redrocks' || mix === 'touring' || (nightfallExample && !mix);
const transferStudy = festivalMix && options.get('panel') === 'transfer';
const outputStudy = mix === 'voices' && options.get('panel') === 'output';
// Keep rigs applied in the guided transfer separate from the song editor.
const saveName = nightfallExample ? demoSlot(mix ?? 'nightfall') +
    (transferStudy ? '-transfer' : outputStudy ? '-output' : '')
  : originalExample ? 'nightfall' : exampleType;
const earlierNightfall = (saved: Show) =>
  saved.beatSha256 === recordingHash && saved.fixtures.length === 400 &&
    saved.cues.some(c => c.id === 'night-q1') &&
    (!showcaseMoments(saved).length || !saved.cues[0]?.wallMix || !saved.cues[6]?.projection ||
      !!saved.set?.some(p => p.id === 'showcase-halo' || p.id === 'showcase-portal') ||
      !saved.set?.some(p => p.id === 'showcase-imag-header-l'));
const resume = options.has('reopen') || location.hash === '#director';
const home = example ? undefined : homeProject(exampleType, resume, earlierNightfall);
const slot = autoBenchmark
  ? storeKey + '-benchmark-' + exampleType
  : example
    ? storeKey +
      '-' +
      saveName +
      (refExample ? '-' + film : '') +
      ((markExample || positionExample) && options.get('rig') === 'theatre'
        ? '-theatre'
        : stackRig === 'sandstone'
          ? ''
          : '-' + stackRig)
    : home!.key;
// A link to the original extended song or a transfer rehearsal always reopens
// its own project. Only the two featured entry points have a new edition.
const edition = !autoBenchmark && ((!exampleType && home && !home.saved) || (mix === 'showcase' && !transferStudy))
  ? showcaseWorkspace(slot, earlierNightfall, options.get('edition') === 'saved', resume)
  : undefined;
const projectKey = edition?.key ?? slot;
let restoredPathExample = false;
let loadedProject = false;
let loadedAutosave: string | null | undefined;
function boot(study = false) {
  try {
    const saved = localStorage.getItem(projectKey);
    if (!study && saved === null) loadedAutosave = null;
    if (saved && !study) {
      const loaded = validateShow(JSON.parse(workspaceJSON(saved)));
      // Preserve edits in older copies of this demo. An explicit empty
      // script records a user's choice to clear all of its landmarks.
      if (concertExample && !loaded.lyrics && loaded.duration === 207.16 &&
          loaded.name === 'Who Else Did You Tell' && loaded.cues[0].id === 'tell-q1')
        loaded.lyrics = whoElseShow().lyrics;
      if (pathExample) restoredPathExample = true;
      loadedProject = true;
      loadedAutosave = saved;
      return loaded;
    }
  } catch {
    toast('The previous show could not be loaded. Starting in preview.', 6000);
  }
  if (concertExample) return whoElseShow();
  if (trackingExample) return trackingStudy(nightfallAtRedRocks());
  if (productionExample) return productionNightfall(false, 'redrocks');
  if (home || nightfallExample) return mixes[mix ?? 'showcase'].create();
  if (arcExample) {
    const study = syncStudy(
      stackRig === 'strip120' ? createStackDemo('strip120') : packageDemo(balanceDemo().show),
    );
    study.name = stackRig === 'strip120' ? 'Nightfall · Ribbon' : 'Nightfall · Electric sky';
    return composeArc(
      study,
      arcFallback(study),
      study.cues.map((_, i) => i),
      'festival',
    );
  }
  if (syncExample)
    return syncStudy(stackRig === 'strip120' ? createStackDemo('strip120') : packageDemo(balanceDemo().show));
  if (positionExample) return positionStudy(options.get('rig') === 'theatre');
  if (pathExample && options.get('rig') !== 'festival') return createShow('arena');
  if (followExample) {
    const rig = createShow('arena');
    rig.fixtures.forEach((f,i) => (f.id = 'follow-demo-' + (i+1)));
    return rig;
  }
  if (motorsExample) return packageDemo(balanceDemo().show);
  if (motorExample) return travelStudy(packageDemo(balanceDemo().show));
  if (refExample) return film === 'play' ? createShow('theatre') : packageDemo(balanceDemo().show);
  if (markExample)
    return markStudy(options.get('rig') === 'theatre' ? createStackDemo() : packageDemo(balanceDemo().show));
  if (timingExample)
    return (partExample ? partStudy : individualExample ? individualStudy : timingStudy)(
      stackRig === 'strip120' ? createStackDemo('strip120') : packageDemo(balanceDemo().show),
    );
  if (motionStudy)
    return motionExample(
      stackRig === 'strip120' ? createStackDemo('strip120') : packageDemo(balanceDemo().show),
    );
  if (patchExample) return packageDemo(balanceDemo().show);
  if (balanceExample) return stackRig === 'strip120' ? createStackDemo('strip120') : balanceDemo().show;
  if (tourExample) return createStackDemo();
  if (stackExample) return createStackDemo(stackRig);
  if (isStudy(exampleType) || isVenueStudy(exampleType) || isHeadlineRig(exampleType)) return validateShow(createShow(exampleType));
  if (festival || exampleType === 'strip') {
    const rig = createShow(exampleType === 'strip' ? 'strip120' : 'amphitheatre');
    if (originalExample) rig.name = 'Nightfall';
    // This built-in tour has a fixed patch. Independent copies of the demo
    // and music scored on its clean Studio project must share its identities.
    if (setExample) rig.fixtures.forEach((f, i) => (f.id = 'nightfall-v1-' + (i + 1)));
    const groups = activeRoles(rig.fixtures);
    const map = demoMap(rig.duration, rig.bpm);
    const score = musicScore('prism', 0, rig.bpm, map.moments, groups);
    rig.cues = stageMap(
      map,
      score,
      {
        ...initialDirection,
        rainbow: 'finale',
        beams: beamExample ? 'phrases' : initialDirection.beams,
        framing: frameExample ? 'facets' : 'rig',
      },
      groups,
    );
    if (originalExample) rig.effects = scoreFx(rig, 'festival', map).filter(f => f.kind === 'laser');
    if (pathExample) return validateShow(festivalPaths(rig));
    if (beamExample) {
      const demo = packageDemo(rig);
      demo.name = frameExample ? 'Nightfall · Cut light' : 'Nightfall · Open sky';
      return validateShow(demo);
    }
    if (paletteDemo || exampleType === 'effects' || deskExample) {
      rig.name = 'Nightfall · Sky bloom';
      rig.effects = scoreFx(rig, 'festival', map);
      const v = rig.venue;
      rig.set = [0.23, 0.77].flatMap((at, i) => {
        const x = at * v.width,
          side = i ? 'Right' : 'Left';
        return [
          {
            ...createPiece('box', v),
            name: side + ' riser',
            x,
            y: 0.42,
            z: v.depth * 0.63,
            width: v.width * 0.16,
            height: 0.84,
            depth: v.depth * 0.24,
            color: '#3c4255',
          },
          {
            ...createPiece('stairs', v),
            name: side + ' steps',
            x,
            y: 0.42,
            z: v.depth * 0.45,
            width: v.width * 0.08,
            height: 0.84,
            depth: v.depth * 0.12,
            color: '#606578',
          },
        ];
      });
    }
    if (deskExample || paletteDemo) {
      rig.name = 'Nightfall · Live desk';
      rig.executors = (['festival', 'club', 'theatre', 'winter'] as const).flatMap((style, i) =>
        generatePage(rig, style, i + 1),
      );
      const page = designSongPage(rig, 5);
      rig.executors.push(...page.executors);
      rig.take = page.take;
      if (paletteDemo) {
        rig.name = 'Nightfall · Color study';
        seedLibrary(rig);
        if (variation)
          return buildPlan(rig, { cue: 5, layer: leadIndex(rig.cues[5]), fixture: -1 }, variation.steps, map)
            .show;
      }
    }
    return validateShow(rig);
  }
  return validateShow(JSON.parse(storm));
}
const initialShow = boot();
if (!loadedProject) templateSources(initialShow);
const showFiles = new ShowFileStore(projectKey, (message) => toast(message, 6000));
const history = new History(initialShow, projectKey, showFiles.snapshot, { autosave: loadedAutosave });
loadedAutosave = undefined;
let rehearsalRoom: import('./rehearsalRoom').RehearsalRoom | undefined;
let s = history.show;
graphics.hasWall = () => !!linkedWall(s) || (!!(nightfallExample || originalExample || concertExample || home) && !!demoTrack(s));
graphics.savedCuts = () => linkedWall(s)?.scenes.length ?? 0;
graphics.canEditWall = () => graphics.hasWall() && demoTrack(s) === 'recording';
graphics.pixelCues = () => s.cues.filter(hasMatrix).length;
const festivalDemo = () => (home && !home.saved) || festivalMix;
const nightfallCamera = cameraTrack(recordingLength, nightfallShots);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const cameraAvailable = () => graphics.canEditWall() && s.fixtures.length === 400 &&
  audio.recordingHash === recordingHash && mode === 'design' && !deskInput.active;
let concertCamera = false;
let showDirectorCaption = true;
let lastCaptionKey = '';
const directorCaptionEl = document.createElement('div');
directorCaptionEl.id = 'director-caption';
directorCaptionEl.setAttribute('aria-live', 'polite');
directorCaptionEl.hidden = true;
byId('stage').append(directorCaptionEl);

function cueStoryText(c: Cue) {
  const raw = c.notes?.trim();
  if (!raw) return undefined;
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const actLine = lines.find((l) => /^(Act [IVX]+|Coda)\s*·/.test(l));
  if (actLine) {
    const [head, ...rest] = actLine.split('—');
    return { title: head.trim(), body: rest.join('—').trim(), ai: false };
  }
  // An operator's other notes can include private instructions for the crew.
  // Display only the explicitly marked line, once, even after a fresh draft.
  const marker = /^AI Stage Direction\s*·\s*/;
  const body = lines.findLast((line) => marker.test(line))?.replace(marker, '').trim();
  return body ? { title: c.name, body, ai: true } : undefined;
}

function syncDirectorCaption(c: Cue | undefined) {
  const eligible =
    showDirectorCaption &&
    scene.view === 'stage' &&
    !deskInput.active &&
    !blackout &&
    !comparison &&
    !!c;
  const story = eligible && c ? cueStoryText(c) : undefined;
  if (!story || !c) {
    lastCaptionKey = '';
    if (!directorCaptionEl.hidden) directorCaptionEl.hidden = true;
    return;
  }
  const tags: string[] = [];
  if (c.twilight !== undefined && c.twilight >= 0.1) tags.push(`Twilight ${Math.round(c.twilight * 100)}%`);
  if (c.wallMix?.imag !== undefined && s.wallSurfaces?.some(w => w.role === 'imag'))
    tags.push(`IMAG ${Math.round(c.wallMix.imag * 100)}%`);
  else if (c.wallMix?.program !== undefined && s.wallSurfaces?.some(w => w.role === 'program'))
    tags.push(`Main wall ${Math.round(c.wallMix.program * 100)}%`);
  if (c.projection?.enabled && c.projection.formation) {
    const motif = c.projection.motif === 'tunnelRing' ? 'tunnel ring' : c.projection.motif;
    tags.push([c.projection.formation.toUpperCase(), motif, 'lasers'].filter(Boolean).join(' '));
  }
  if (c.kinetic && Object.keys(c.kinetic).length) {
    const deepest = Math.min(...Object.values(c.kinetic).map((p) => p.liftY ?? 0));
    tags.push(deepest <= -2.8 ? 'Lowered kinetic canopy' : 'Kinetic hoists');
  }
  if (c.layers.some(l => l.enabled && l.level > 0 && (l.panSpin || l.tiltSpin))) tags.push('Beam spin');
  else if (c.layers.some(l => l.enabled && l.level > 0 && l.strobe && l.strobe.mode !== 'open')) tags.push('Strobe');

  const key = JSON.stringify([c.id, story, tags.slice(0, 2)]);
  if (key === lastCaptionKey) return;
  lastCaptionKey = key;
  directorCaptionEl.innerHTML = `<div class="dc-row">
    ${story.ai ? `<span class="dc-eyebrow">${icon('Sparkles', 11)}AI</span>` : ''}
    <b class="dc-title">${esc(story.title)}</b>
    ${story.body ? `<span class="dc-sep">·</span><span class="dc-body">${esc(story.body)}</span>` : ''}
    <div class="dc-tags">${tags.slice(0, 2).map((tag) => `<i>${esc(tag)}</i>`).join('')}</div>
    <button type="button" class="dc-close" data-act="toggleCaption" title="Hide direction notes" aria-label="Hide direction notes">×</button>
  </div>`;
  directorCaptionEl.title = [story.title, story.body].filter(Boolean).join(' — ');
  directorCaptionEl.hidden = false;
}
const seats = housePanel({
  root, time: () => trackTime(), refresh:stageViews,
  current: () => scene.house && {...scene.house,offset:{yaw:scene.yaw,elevation:scene.elevation,zoom:scene.zoom}},
  fov() {
    const {clientWidth:w,clientHeight:h}=scene.canvas;
    if (!w || !h) return 0;
    return Math.atan(w/(2*cameraFor(s.venue,scene,w,h).focal))*360/Math.PI;
  },
  change(view) {
    concertCamera = false;
    scene.reset();
    if (view) Object.assign(scene,{house:view,yaw:0,elevation:0},view.offset);
    stageViews();
  },
});
reducedMotion.addEventListener('change', event => {
  if (event.matches && concertCamera) {
    concertCamera = false;
    stageViews();
  }
});
function attachNightfall(playing: boolean) {
  const scale = recordingLength / s.duration;
  const grid = s.beatSha256 === recordingHash
    ? { bpm: s.bpm / scale, offset: (s.beatOffset ?? 0) * scale }
    : recordingGrid;
  const deck = audio;
  void deck.startRecording({
    url: recordingUrl, title: 'Nightfall',
    duration: recordingLength,
    ...grid, sha256: recordingHash,
    playing, peaks: recordingPeaks(), analysis: recordingAnalysis,
  }).then(ready => {
    if (audio !== deck || audio.recordingHash !== recordingHash) return;
    dirty = true;
    if (!ready) transport();
    else if (festivalDemo()) stageViews();
  });
}
if (s.fixtures.length === 1 && s.fixtures[0].kind === 'strip' && s.fixtures[0].ledCount === 120)
  outputOptions.count = 120;
let patch = buildPatch(s.fixtures);
let mode: 'design' | 'conduct' | 'patch' | 'cues' | 'live' = 'design';
let director: Director | undefined;
let prefs: Pick<Director, 'direction' | 'automatic' | 'brief' | 'variation'> | undefined;
function endDirection() {
  if (!director) return;
  const { direction, brief, automatic, variation } = director;
  prefs = { direction, brief, automatic, variation };
  director.dispose();
  director = undefined;
  byId('onAir')?.remove();
}
function beginDirection() {
  endDirection();
  director = new Director(
    audio,
    s,
    () => {
      if (!director || mode !== 'conduct') return;
      dirty = true;
      refreshBoard(director);
      const label = director.held ? 'Held' : 'Follow';
      const button = document.querySelector<HTMLButtonElement>('[data-act="follow"]');
      if (button && button.textContent?.trim() !== label) transport();
    },
    prefs,
  );
}
let selected = '',
  layerIndex = 0,
  current = 0,
  follow = true,
  blackout = false,
  solo: StageGroupRole | undefined;
let manualRecall: Recall | undefined;
let previous: Cue | undefined,
  fadeStart = 0,
  calledAge = 0,
  calledCue = '',
  expanded = false;
let query = '',
  page = 0,
  rigQuery = '';
// Patch and Cues share a DOM container. Keep their view positions separate.
const sheetPositions = new Map<'patch' | 'cues', [number, number]>();
let displayedSheet: 'patch' | 'cues' | undefined;
let lastPlay = true,
  dirty = true;
const opened = new Set<string>();
const cue = () => s.cues[current]!;
const active = () => cue().layers[layerIndex]!;
const selectedFixture = () => s.fixtures.find((f) => f.id === selected);
const locked = () => Boolean(workerDeskOpen || connection || connecting || deskInput.active);
let stack: CueStack | undefined;
let run: SetRun | undefined;
const calls = new StackCapture();
let chase: MidiChase | LtcInput | undefined;
let msc: { device: number; list: string; since: number; pausedAt?: number } | undefined;
const trackTime = () => (chase ? chase.position(s.duration) : (audio.time / audio.duration) * s.duration);
const playAt = (t: number) => audio.seek((t / s.duration) * audio.duration);
const val = (key: string) => dialog.querySelector<HTMLInputElement>(`[data-key="${key}"]`)!.value;
const playbacks = new PlaybackDesk({
  learnSpeed: (master) => {
    const bpm = engine.speedMasters.tap(master, performance.now());
    toast('Speed master ' + master + (bpm ? ' · ' + bpm + ' BPM' : ' · tap again'));
    dirty = true;
  },
  setTakes: () => run?.replayTakes ?? false,
  stopSetTakes: () => run?.stopTakes(),
  show: () => s,
  cue: () => looks.overlay(cue()),
  time: trackTime,
  live: () => mode === 'live' && !deskInput.active,
  available: () => !deskInput.active && !auditionPlan,
  followable: () => !stack && audio.seekable && !chase && !audio.loading,
  stackControls: () => (stack ? calls.controls(s, audio.seekable, !run && !locked()) : ''),
  editable: () => {
    notLive();
    if (stack) throw Error('Exit the stack before programming playbacks.');
    if (run) throw Error('Exit the set before programming playbacks.');
    if (chase || auditionPlan) throw Error('Close the preview and stop timecode before editing.');
  },
  seek: (t) => {
    if (audio.seekable) {
      playAt(t);
      dirty = true;
    }
  },
  start: async () => {
    cancelLaunch();
    follow = true;
    previous = undefined;
    looks.release(true);
    solo = undefined;
    await audio.play();
    if (!audio.playing) throw Error('Start audio playback and try again.');
    inspectors();
    transport();
  },
  delay: () => (audio.playing ? launchDelay(launch, analysis, audio.bpm) : 0),
  dirty: () => {
    dirty = true;
  },
  save: (next) => {
    notLive();
    if (stack) throw Error('Exit the stack before saving playbacks.');
    if (run) throw Error('Exit the set before saving playback changes.');
    detachEdits(next);
    s = history.show = validateShow(next);
    commit();
  },
  previewPage: (fn) => previewDesk(() => ({ ...fn(), fixture: -1, camera: 'current' })),
  audition: (draft, x, step) =>
    previewDesk(() => ({
      show: draft,
      index: current,
      at: trackTime(),
      fixture: -1,
      running: true,
      camera: 'current',
      executor: x.slot,
      executorStep: step(),
    })),
});
window.addEventListener('studio-model-response', () => {
  const result = recentModel();
  if (!result?.fallback) return;
  const message = 'Fallback in use · ' + result.used.provider + ' / ' + result.used.model;
  const modal = Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]')).at(-1);
  if (!modal) return toast(message, 6500);
  modal.querySelector('.mp-notice')?.remove();
  const notice = document.createElement('div');
  notice.className = 'mp-notice';
  notice.setAttribute('role', 'status');
  notice.textContent = message;
  modal.append(notice);
  setTimeout(() => notice.remove(), 6500);
});
function previewDesk(fn: ReturnType<typeof openAssistant>) {
  graphics.close();
  delete root.dataset.drawer;
  const { view, yaw, elevation, zoom, plan } = scene;
  originalCamera = { view, yaw, elevation, zoom, plan, house:scene.house };
  auditionPlan = fn;
  dialog.addEventListener(
    'close',
    () => {
      auditionPlan = undefined;
      lastSecond = performance.now();
      frames = 0;
      rehearsal = undefined;
      scene.prepare(s.fixtures);
      Object.assign(scene, originalCamera);
      stageViews();
      transport();
      dirty = true;
    },
    { once: true },
  );
}
function safe(action: () => unknown) {
  try {
    Promise.resolve(action()).catch(failed);
  } catch (e) {
    failed(e);
  }
}
function failed(e: unknown) {
  toast(e, 6200);
  if (dialog.open) {
    const p = document.createElement('p');
    p.className = 'warn';
    p.textContent = e instanceof Error ? e.message : String(e);
    dialog.querySelector('.warn')?.remove();
    dialog.querySelector('section')?.append(p);
  }
}
function notLive() {
  if (locked()) throw Error('Disconnect the output before changing the rig or replacing the show.');
}
let signals: Signals | undefined;
let signalSession: ReturnType<Signals['snapshot']> | undefined;
let signalsBypassed = false;
let signalRoutes = signalPreset(0, 'stage');
let lightPreview = new LightPreview();
function leaveSignals() {
  if (!signals) return;
  signalSession = signals.snapshot();
  signalRoutes = signals.lanes();
  signalsBypassed = signals.bypassed;
  signals.dispose();
  signals = undefined;
  lightPreview = new LightPreview();
  dirty = true;
}
function openSignals() {
  if (locked() || playbacks.rehearsing || run || calls.recording || auditionPlan || midiDevices.size || chase || msc)
    throw Error('Stop the output, other inputs and rehearsals before opening Signals.');
  if (mode !== 'live') switchMode('live');
  leaveSignals();
  const side = byId('right');
  signals = new Signals('stage', () => { dirty = true; }, () => {
    leaveSignals();
    side.scrollTop = 0;
  }, signalRoutes, ['all', ...signalGroups.filter(role => s.fixtures.some(f => f.group === role))], signalsBypassed, {
    session: signalSession,
    transport: audio.seekable && !stack ? {
      seek: t => {
        if (stack || !audio.seekable) return;
        playAt(t);
        follow = true;
        previous = undefined;
        dirty = true;
      },
      play: start => safe(async () => {
        if (stack || !audio.seekable) return;
        if (start) await audio.play();
        else audio.pause();
        transport();
        dirty = true;
      }),
    } : {},
  });
  signals.mount(side);
  side.scrollTop = 0;
  if (innerWidth <= 860) root.dataset.drawer = 'right';
}
function resetScene() {
  graphics.clearPreview();
  wallReceiver.stop();
  releaseManual();
  leaveSignals();
  signalsBypassed = false;
  signalSession = undefined;
  signalRoutes = signalPreset(0, 'stage');
  concertCamera = false;
  seats.hide();
  if (scene.house) scene.reset();
  exitStack();
  playbacks.leave();
  endDirection();
  stopMidi();
  looks.release(true);
  media.clear();
  media.target = 'all';
  media.opacity = 0.8;
  queued = undefined;
  selected = '';
  layerIndex = 0;
  previous = undefined;
  solo = undefined;
  page = 0;
  query = '';
  rigQuery = '';
  sheetPositions.clear();
  displayedSheet = undefined;
  opened.clear();
}
function refreshPatch(keepDrives = false) {
  releaseManual();
  const previousKey = patch.layoutKey;
  patch = buildPatch(s.fixtures);
  // Same-rig handoffs retain both visual and output poses, including dark groups.
  if (!keepDrives || previousKey !== patch.layoutKey) engine.prepare(s.fixtures);
  scene.prepare(s.fixtures);
  dirty = true;
}
function historyButtons() {
  const u = byId<HTMLButtonElement>('undo'),
    r = byId<HTMLButtonElement>('redo');
  if (u) u.disabled = !history.undoable || locked();
  if (r) r.disabled = !history.redoable || locked();
}
function commit(redraw = true, rig = false, author: Author | 'saved' = 'operator') {
  engine.invalidateMarks();
  if (run) {
    dirty = true;
    if (redraw) render();
    return;
  }
  try {
    const detached = detachEdits(s);
    history.commit(author === 'saved' ? undefined : author);
    rehearsalRoom?.committed(s);
    if (detached && !redraw && mode === 'design') inspectors();
    if (detached)
      toast(
        'Edited locally · ' +
          detached +
          ' palette ' +
          (detached === 1 ? 'link' : 'links') +
          ' removed. Undo to restore.',
      );
    if (!history.saved) toast('Browser save failed. Export your show before closing.', 6000);
  } catch (e) {
    s = history.show;
    current = clamp(current, 0, s.cues.length - 1);
    refreshPatch();
    render();
    throw e;
  }
  finishCommit(redraw, rig);
}
// A reviewed proposal must be saved before it can change playback, models,
// selection or the active design. Do not call commit() a second time.
function acceptReview(next: Show, author?: Author) {
  notLive();
  if (run) throw Error('Exit the set before applying a revision.');
  s = history.applyReviewed(next, author);
  engine.invalidateMarks();
  rehearsalRoom?.committed(s);
  return s;
}
function finishCommit(redraw: boolean, rig: boolean) {
  audio.setLiveDuration(s.duration);
  if (rig) refreshPatch();
  dirty = true;
  if (redraw) render();
  else historyButtons();
}
function replace(next: Show, player?: Awaited<ReturnType<typeof import('./playerPackage').unpackPlayer>>) {
  notLive();
  s = history.show = validateShow(next);
  loadScene(player);
  commit(true, true, 'saved');
}
function replaceReviewed(next: Show) {
  acceptReview(next);
  loadScene();
  finishCommit(true, true);
}
function loadScene(player?: Awaited<ReturnType<typeof import('./playerPackage').unpackPlayer>>) {
  menus.resetTaskGuides();
  showFiles.detach();
  clearBodies();
  resetScene();
  mvrSource = undefined;
  if (player) audio.usePlayerTrack(player.plan, player.bins);
  else if (s.beatSha256 === recordingHash && !audio.recordingHash && audio.seekable)
    attachNightfall(audio.playing);
  else audio.clearPlayerTrack();
  follow = true;
  current = 0;
  if (audio.seekable) audio.seek(0);
  if (!restoreSongGrid(s, audio) && !(s.beatSha256 && s.beatSha256 === audio.recordingHash))
    audio.setBpm(audio.source === 'file' && s.beatSha256 ? 0 : s.bpm);
  mode = 'design';
  scene.reset();
  scene.view = 'stage';
}
function replaceRig(list: Fixture[], venue: Venue = s.venue) {
  notLive();
  s = history.show = mergeRig(s, list, venue);
  clearBodies();
  mvrSource = undefined;
  resetScene();
  mode = 'patch';
  commit(true, true);
}
function lockRig() {
  const inputs =
    'input[data-key$=".dmxUniverse"], input[data-key$=".dmxChannel"], input[data-key$=".ledCount"], select[data-key$=".profile"], select[data-key="fixture.kind"], select[data-key="fixture.pixelFeed"]';
  document.querySelectorAll<HTMLInputElement>(inputs).forEach((el) => (el.disabled = locked()));
}
function header() {
  root.classList.toggle('running-stack', !!stack);
  root.classList.toggle('running-set', !!run);
  if (run) {
    byId('top').innerHTML = run.header(blackout, connection, connecting, !!(chase || msc));
    byId<HTMLSelectElement>('sr-queue').onchange = (ev) =>
      safe(() => run?.queue(+(ev.target as HTMLSelectElement).value));
    return;
  }
  if (deskInput.active) {
    byId('top').innerHTML =
      `<div class="consoleTitle"><strong>Console preview</strong><span id="consoleSignal">${esc(deskInput.status)}</span></div>
    <div class="row">${btn('black', 'Power', blackout ? 'Restore' : 'Blackout', 'Dim preview only', 'black ' + (blackout ? 'on' : ''))}
    ${btn('stopConsole', 'X', 'Exit', 'Exit console preview (Esc)', 'box')}</div>`;
    return;
  }
  const tabs: [typeof mode, Icon, string][] = [
    ['design', 'PencilRuler', 'Design'],
    ['conduct', 'Sparkles', isLauncher() ? 'AI Director' : 'Show Director'],
    ['patch', 'Grid2x2', 'Patch'],
    ['cues', 'ListVideo', 'Cues'],
    ['live', 'Radio', 'Live'],
  ];
  byId('top').innerHTML =
    `<div class="identity"><button data-act="project" class="logo" aria-label="Open Ambilight · Show file and tools" title="Show file and tools"><img src="./studio.svg" alt=""><strong>Open Ambilight</strong></button>
    <button class="project" data-act="project" title="Show file · ${esc(s.name)}" aria-haspopup="dialog"><span>${esc(s.name)}</span>${icon('ChevronDown', 14)}</button>
    <button class="find-tools" data-act="project:find" title="Find tools, cues, fixtures and files (/)" aria-label="Find tools" aria-haspopup="dialog" aria-keyshortcuts="/">${icon('Search', 15)}<span>Tools</span><kbd>/</kbd></button>
    <div class="row history">${btn('setlist', 'ListMusic', '', 'Set list (L)', 'sl-open-list')}${btn('undo', 'Undo2', '', 'Undo (Ctrl+Z)', '', 'id="undo"')}${btn('redo', 'Redo2', '', 'Redo (Ctrl+Y)', '', 'id="redo"')}</div></div>
    <nav aria-label="Studio workspaces">${tabs.map(([act, i, label]) => btn(act, i, label, label, mode === act ? 'selected' : '', mode === act ? 'aria-current="page"' : '')).join('')}</nav>
    <div class="righttools">${btn('assist', 'SquarePen', 'Assistant', 'Show assistant (Ctrl / ⌘ + K)', 'sa-trigger')}${btn('new', 'Plus', 'New show', 'Create a show', 'box quick-new')}${btn('help', 'CircleHelp', '', 'Quick guide (?)', 'help')}
    <button class="output ${connection ? 'armed' : ''}" data-act="outputs" title="Output routing"><i></i>${connection ? 'Live output' : connecting ? 'Connecting' : 'Preview'}${icon('ChevronDown', 14)}</button>
    ${btn('black', 'Power', blackout ? 'Restore' : 'Blackout', 'Blackout / restore (B)', 'black ' + (blackout ? 'on' : ''))}</div>`;
  historyButtons();
  lockRig();
}
function canPreviewSong() {
  return festivalDemo() && cameraAvailable() && scene.view === 'stage' &&
    !!audio.fileBuffer && !run && !stack && !chase && !msc &&
    !locked() && !playbacks.running && !blackout && !selected;
}
function offerFullSong() {
  return audio.muted && canPreviewSong();
}
function stageViews() {
  const highlights = canPreviewSong() && !!showcaseMoments(s).length;
  const olderHome = !highlights && canPreviewSong() && home && !home.saved && loadedProject;
  const hasSeats = s.venue.backdrop === 'rock' && scene.view === 'stage' && !deskInput.active;
  if (!hasSeats || mode==='patch' || mode==='cues') seats.hide();
  if (s.venue.backdrop !== 'rock' && scene.house) scene.reset();
  const cameraName = scene.house ? houseLabel(scene.house) : concertCamera && cameraAvailable()
    ? 'Concert camera' : cameraAngles.find(a => a.yaw === scene.yaw && a.elevation === scene.elevation)?.name ?? 'Orbit view';
  byId('views').innerHTML = `<div class="segment">${(
    [
      ['stage', 'Box', '3D stage'],
      ['plot', 'PencilRuler', 'Plot'],
      ['pixels', 'Grid3x3', 'Pixels'],
    ] as const
  )
    .map(([v, i, name]) => btn('view:' + v, i, name, name, scene.view === v ? 'selected' : ''))
    .join('')}</div>
    <div class="row tools">${deskInput.active ? '' : btn('fx', 'Waves', 'FX', 'Effects timeline (E)', 'fx-launch') + btn('buildSet', 'PencilRuler', 'Set', 'Set designer', 'fx-launch') + btn('packages', 'FolderOpen', '', 'Production exchange')}${scene.view === 'stage' ? btn('fog', 'Wind', '', 'Toggle haze', scene.fog ? 'active' : '') + btn('resetCamera', 'Scan', '', 'Reset camera') : ''}${deskInput.active ? '' : btn('expand', 'Expand', '', 'Expand stage (F)')}</div>`;
  byId('camera').innerHTML =
    `<div class="row">${scene.view === 'stage' ? btn('camera', 'Orbit', cameraName, 'Choose camera') : scene.view === 'plot' ? btn('plan', 'PencilRuler', scene.plan ? 'Top plan' : 'Front elevation', 'Switch between front and top plots') : '<small>Patch order</small>'}
    ${hasSeats ? btn('seats','Eye','Seats','Red Rocks audience views',seats.active?'active':'',`aria-expanded="${seats.active}" aria-controls="house-view"`) : ''}</div>
    ${audio.streaming ? '<button type="button" popovertarget="concert-player">SoundCloud</button>' : ''}
    ${offerFullSong() || highlights || olderHome ? `<div class="show-transport">
      ${offerFullSong() ? btn('fullSong', 'Volume2', 'Play from start', 'Play Nightfall from the beginning with sound', 'full-song') : ''}
      ${highlights ? btn('highlights', 'ListVideo', 'Highlights', 'Nightfall · Showcase highlights', '', 'aria-haspopup="dialog"') : ''}
      ${highlights ? showcaseLink() : ''}
      ${olderHome ? btn('concert:showcase', 'Disc3', 'Showcase', 'Open Nightfall · Showcase separately', 'show-link') : ''}
    </div>` : ''}
    ${(edition?.switchLabel || home?.switchLabel) && mode === 'design' && !expanded && !run && !deskInput.active
      ? edition?.switchLabel ? btn('switchHome:edition', 'History', edition.switchLabel, edition.switchLabel, 'home-switch')
        : btn('switchHome', 'History', home!.switchLabel, home!.switchLabel, 'home-switch') : ''}
    ${scene.view === 'stage' && !deskInput.active ? graphics.button() : '<span id="fps"></span>'}`;
  if (scene.view !== 'stage' || deskInput.active) graphics.close();
  byId('stage').classList.toggle('dark', blackout);
  dirty = true;
}
function canHoldManual() {
  return mode === 'live' && !locked() && !dmx.connected && !strip.connected && !run && !chase &&
    !blackout && !msc && !signals && !calls.recording && !playbacks.rehearsing && !media.active &&
    !followSpot && !director && !auditionPlan && !audio.loading;
}
function releaseManual() {
  if (!manualDesk.active) return;
  manualDesk.release();
  dirty = true;
}
function inspectors() {
  if (mode === 'conduct' && director) board(director);
  else if (mode === 'design') {
    const f = selectedFixture();
    const left = byId('left'),
      right = byId('right');
    const top = left.scrollTop;
    left.innerHTML = panel.layers(cue(), f ? -1 : layerIndex) + panel.rigPanel(s, selected, opened, rigQuery);
    left.scrollTop = top;
    right.innerHTML = f
      ? panel.fixturePanel(f, cue(), s)
      : panel.layerPanel(active(), layerIndex, cue(), s.library, s.fixtures);
  } else if (mode === 'live') {
    const { left, right } = panel.live(s, current, solo, launch, looks);
    byId('left').innerHTML = stack ? stackPanel(s, stack, !run && !locked()) : left;
    if (stack) {
      if (!byId('cs-mini')) byId('stage').insertAdjacentHTML('beforeend', stackMini());
      byId<HTMLInputElement>('cs-rate').oninput = (e) => {
        stack?.setRate(+(e.target as HTMLInputElement).value / 100);
        stackView();
      };
      stackView();
    }
    byId('right').innerHTML = right;
    if (!run && !locked()) manualDesk.mount(
      byId('right'), () => ({ show: s, index: current, engine, allowed: canHoldManual() }),
      () => { dirty = true; }, () => safe(() => act('programmer')),
    );
    signals?.mount(byId('right'));
    playbacks.updateToggle();
    liveText();
  }
  lockRig();
}
function liveText() {
  if (mode === 'live') {
    byId('liveCue').textContent = callLabel(cue(), current) + '  ' + cue().name;
    byId('liveNotes').textContent =
      [run?.item.notes, cue().notes].filter(Boolean).join('\n') || 'No operator notes.';
  }
}
function rememberSheet() {
  const table = byId('sheet').querySelector('.table');
  if (displayedSheet && table) sheetPositions.set(displayedSheet, [table.scrollLeft, table.scrollTop]);
}
function sheet(resetPosition = false) {
  const el = byId('sheet');
  displayedSheet = mode === 'patch' || mode === 'cues' ? mode : undefined;
  if (displayedSheet && resetPosition) sheetPositions.delete(displayedSheet);
  el.innerHTML =
    mode === 'patch'
      ? panel.patchSheet(s, patch, query, page)
      : mode === 'cues'
        ? panel.cueSheet(s, current)
        : '';
  const next = el.querySelector<HTMLElement>('.table');
  if (next && displayedSheet) {
    if (displayedSheet === 'patch') page = Number(next.dataset.page);
    const position = sheetPositions.get(displayedSheet);
    if (position) next.scroll(...position);
    else if (displayedSheet === 'cues') next.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  }
  lockRig();
}
// A mix belongs to the demo project. Fitting the recording to a new rig
// must not carry the previous project's label into the transport or export.
function songTitle() {
  if (audio.recordingHash !== recordingHash) return audio.title;
  if (showcaseMoments(s).length) return 'Nightfall · Showcase';
  return mix && mix !== 'showcase' && demoTrack(s) === 'recording'
    ? 'Nightfall · ' + mixes[mix].name : audio.title;
}
function transport() {
  lastPlay = audio.playing;
  byId('transport').innerHTML = controls(
    audio,
    s,
    director ? !director.held : follow,
    chase?.label(performance.now(), s.duration),
    songTitle(),
  );
  if (stack) {
    const b = byId('transport').querySelector<HTMLButtonElement>('[data-act="follow"]');
    if (b) {
      b.title = 'Exit the cue stack and follow the music timeline';
      b.setAttribute('aria-label', b.title);
      b.innerHTML = icon('Music2') + 'Track';
    }
  }
  if (run)
    for (const el of byId('transport').querySelectorAll<HTMLButtonElement>(
      '[data-act="tempo"],[data-act="source"]',
    )) {
      el.disabled = true;
      el.title = 'Set in the song editor';
    }
  if (director) {
    const btn = byId('transport').querySelector<HTMLButtonElement>('[data-act="follow"]')!;
    btn.title = director.held ? 'Resume automatic direction' : 'Hold this look';
    btn.setAttribute('aria-label', btn.title);
    btn.innerHTML = icon(director.held ? 'Pause' : 'Sparkles') + (director.held ? 'Held' : 'Follow');
    const total = byId('transport').querySelector<HTMLElement>('.time small')!;
    total.textContent = director.live ? ' · Live' : ' / ' + clock(director.duration);
    if (director.live) byId('transport').querySelector('[data-act="loop"]')?.remove();
  }
}
function status() {
  byId('status').innerHTML =
    `<div class="row">${btn('patch', 'Box', s.fixtures.length + (s.fixtures.length === 1 ? ' fixture' : ' fixtures'), 'Open patch')}<span>${patch.pixels.toLocaleString()} ${patch.pixels === 1 ? 'pixel' : 'pixels'}</span>
    <span>${patch.universes.length} ${patch.universes.length === 1 ? 'universe' : 'universes'}</span>${!patch.valid ? btn('patch', 'CircleHelp', 'Check patch', patch.errors[0], 'warn') : ''}</div>
    <div class="row">${wallReceiver.connected ? btn('media', 'Clapperboard', wallReceiver.live ? 'Wall preview' : 'Wall Studio', 'Pixel mapping · disconnect or reopen Wall Studio', 'active') : media.active ? btn('media', 'Clapperboard', 'Media', 'Pixel mapping', 'active') : ''}${btn('workspace', 'LayoutGrid', 'Layout', 'Workspace layout (Shift+W)', 'ws-open', 'aria-keyshortcuts="Shift+W"')}<span id="sync"></span><span id="saving">${run ? 'Temporary set controls' : !history.saved ? 'Save failed' : director ? 'Director draft · unsaved' : example ? 'Example autosave' : 'Local autosave'}</span>${btn('files', 'FileText', 'Paperwork', 'Import, export and print')}</div>`;
}
function render() {
  if (signals && mode !== 'live') leaveSignals();
  layerIndex = clamp(layerIndex, 0, cue().layers.length - 1);
  // Switching to Design hides the sheet. A hidden table reports both offsets as zero.
  rememberSheet();
  root.dataset.mode = mode;
  workspace.sync();
  root.classList.toggle('expanded', expanded);
  header();
  stageViews();
  inspectors();
  sheet();
  transport();
  status();
  byId('mobile').innerHTML =
    btn('left', 'PanelLeft', mode === 'conduct' ? 'Story' : mode === 'live' ? 'Playback' : 'Layers & rig') +
    btn('closePanels', 'Box', 'Stage') +
    btn('right', 'PanelRight', mode === 'conduct' ? 'Direction' : mode === 'live' ? 'Faders' : 'Inspector');
  if (!director) byId('timeline').innerHTML = timeline(s, current, audio);
  playbacks.render();
  dirty = true;
}
function switchMode(next: typeof mode) {
  if (next === 'conduct' && (connection || connecting)) {
    const reason = programPreviewReason(s.cues);
    if (reason) throw Error('Disconnect output first. ' + reason);
  }
  graphics.close();
  if (next !== mode) {
    if (mode === 'live') {
      releaseManual();
      leaveSignals();
      exitStack();
      playbacks.leave();
      stopMidi();
      looks.release(true);
    }
    if (mode === 'conduct') {
      endDirection();
      previous = undefined;
    }
    if (next === 'conduct') {
      previous = undefined;
      selected = '';
      scene.view = 'stage';
      beginDirection();
    }
    solo = undefined;
    cancelLaunch();
  }
  mode = next;
  expanded = false;
  delete root.dataset.drawer;
  render();
}
function updateCurrent(index: number) {
  current = clamp(index, 0, s.cues.length - 1);
  const label = byId('cue-now');
  if (label) label.textContent = callLabel(cue(), current) + ' · ' + cue().name;
  layerIndex = clamp(layerIndex, 0, cue().layers.length - 1);
  if (mode === 'design') inspectors();
  document
    .querySelectorAll<HTMLElement>('[data-cue]')
    .forEach((el) => el.classList.toggle('selected', Number(el.dataset.cue) === current));
  liveText();
  dirty = true;
}
function cancelLaunch() {
  queued = undefined;
  document.querySelectorAll('.queued').forEach((el) => el.classList.remove('queued'));
}
let stackMidiSince = 0;
let pendingStart: CueStack | undefined;
function stackBlocked() {
  return !!(
    (stack && pendingStart === stack) ||
    blackout ||
    document.hidden ||
    dialog.open ||
    connecting ||
    audio.loading ||
    deskInput.active
  );
}
function withMusic() {
  return !!(
    stack &&
    ((stackExample && audio.source === 'demo') ||
      !!audio.playerTrack?.bins ||
      (calls.recording && audio.seekable)) &&
    !run &&
    !stack.started &&
    !audio.playing &&
    stack.next >= 0
  );
}
function stackView() {
  if (stack) {
    syncStack(s, stack, stackBlocked(), withMusic());
    calls.sync();
  }
}
function startStack(start = current) {
  if (chase || msc || playbacks.rehearsing || audio.loading || deskInput.active || connecting || auditionPlan)
    throw Error('Stop timecode, Show Control or rehearsal and wait for the input to finish loading.');
  if (mode !== 'live') switchMode('live');
  cancelLaunch();
  follow = false;
  previous = undefined;
  trim = undefined;
  updateCurrent(start);
  stack = new CueStack(s.cues, current);
  stackMidiSince = performance.now();
  scene.view = s.fixtures.length === 1 && s.fixtures[0].kind === 'strip' ? 'pixels' : 'stage';
  expanded = false;
  render();
}
function exitStack() {
  if (stack && stack === pendingStart) audio.pause();
  calls.stop();
  stack = undefined;
  byId('cs-mini')?.remove();
  root.classList.remove('running-stack');
  dirty = true;
}
function reviewCalls() {
  notLive();
  const source = s;
  if (audio.seekable) audio.pause();
  stack?.pause();
  calls.review(
    s,
    (next) =>
      safe(() => {
        notLive();
        if (source !== s || !stack) throw Error('The project changed. Review the log again.');
        exitStack();
        s.cues = next.cues;
        switchMode('cues');
        commit();
        toast('Called times applied to the track. Undo restores the previous cue starts.');
      }),
    audio.seekable
      ? () => {
          if (s === source && stack && !locked()) {
            audio.pause();
            playAt(0);
            startStack(0);
            calls.arm(s);
          }
        }
      : undefined,
  );
}
async function callStack(a: string, i?: number) {
  const x = stack;
  if (!x) return;
  let at = performance.now();
  if (a === 'stackLocate') {
    const input = byId<HTMLInputElement>('cs-jump');
    if (!x.load(callIndex(s.cues, input.valueAsNumber))) throw Error('Reload the cue stack.');
    input.value = '';
    input.blur();
  } else if (a === 'stackRecord' || a === 'stackReview') {
    notLive();
    if (a === 'stackReview' || calls.recording || calls.hasTake) return reviewCalls();
    if (!audio.seekable || stackBlocked()) throw Error('Start with a file or demo track in Preview.');
    if (!audio.playing && x.started) startStack(x.next < 0 ? 0 : x.next);
    calls.arm(s);
  } else if (a === 'stackHold') x.hold();
  else if (a === 'stackLoad') x.load(i!);
  else if (a === 'stackRate') x.setRate(1);
  else if (a === 'stackLooks') {
    const el = byId('busk');
    el.hidden = !el.hidden;
    byId('cs-list').hidden = !el.hidden;
    byId('cs-looks').classList.toggle('active', !el.hidden);
    byId('cs-looks').textContent = el.hidden ? 'Looks' : 'Cue list';
    if (!el.hidden) refreshLiveLooks();
  } else if (a === 'stackExit') {
    exitStack();
    render();
    return;
  } else if (stackBlocked()) return;
  else if (a === 'stackFinish') x.finish();
  else if (a === 'stackPause') {
    if (!x.started && !x.paused) return;
    if (x.paused) {
      stackMidiSince = at;
      x.resume(at);
    } else x.pause();
  } else {
    if (a === 'next' && withMusic()) {
      const player = audio,
        standby = x.next,
        paused = x.paused;
      playAt(s.cues[standby].time);
      pendingStart = x;
      try {
        await player.play();
      } finally {
        if (pendingStart === x) pendingStart = undefined;
      }
      if (stack !== x || audio !== player) return;
      if (standby !== x.next || stackBlocked() || x.paused !== paused) {
        player.pause();
        transport();
        return;
      }
      if (!player.playing) throw Error('Audio did not start. Check playback and call GO again.');
      at = performance.now();
      transport();
    }
    stackMidiSince = at;
    const taken = a === 'back' ? x.back(at) : x.go(at, i);
    if (taken) {
      updateCurrent(x.current);
      calls.log(x.current, trackTime(), a === 'back' ? 'back' : a === 'midiGo' ? 'midi' : 'go');
    }
  }
  dirty = true;
  stackView();
}
function editStack(index = current) {
  notLive();
  if (run || chase || msc || playbacks.rehearsing || deskInput.active || audio.loading || auditionPlan)
    throw Error('Finish the current playback or input before editing the stack.');
  const editingStack = stack;
  if (stack) {
    stack.pause();
    exitStack();
    render();
  }
  if (audio.seekable) audio.pause();
  if (mode === 'conduct') switchMode('cues');
  cancelLaunch();
  const original = s;
  let launchAt = -1,
    saved = false;
  previewDesk(
    openStackEditor(original, index, (draft, selected, rehearse) => {
      notLive();
      if (original !== s || history.changedElsewhere) throw Error('Show changed. Reopen the cue editor.');
      if (JSON.stringify(draft.cues) !== JSON.stringify(s.cues)) {
        acceptReview({ ...s, cues: draft.cues });
        finishCommit(true, false);
      }
      saved = true;
      if (rehearse) launchAt = selected;
    }),
  );
  dialog.addEventListener(
    'close',
    () => {
      if (launchAt >= 0) safe(() => startStack(launchAt));
      else if (editingStack && !saved && mode === 'live' && original === s) {
        stack = editingStack;
        if (!stack.started) stack.resume(performance.now());
        render();
      }
    },
    { once: true },
  );
}
function trigger(index: number) {
  if (stack) return callStack('midiGo', index);
  const delay = launchDelay(launch, analysis, audio.bpm);
  if (mode !== 'live' || delay === 0 || !audio.playing) return fire(index, true);
  const cancel = queued?.index === index;
  cancelLaunch();
  if (cancel) return;
  hold();
  queued = { index, at: performance.now() + delay };
  document.querySelector(`.pad[data-cue="${index}"]`)?.classList.add('queued');
}
function fire(index: number, manual = false) {
  cancelLaunch();
  const target = clamp(index, 0, s.cues.length - 1);
  if (chase) manual = true;
  previous = manual ? cue() : undefined;
  const timestamp = performance.now();
  if (msc?.pausedAt !== undefined) {
    fadeStart += timestamp - msc.pausedAt;
    delete msc.pausedAt;
  }
  const recalled = !follow && calledCue === cue().id;
  calledAge = recalled ? (timestamp - fadeStart) / 1000 : Math.max(0, trackTime() - cue().time);
  manualRecall = manual
    ? nextRecall(recalled && calledAge < cueDuration(cue()) ? manualRecall : undefined, current, calledAge)
    : undefined;
  fadeStart = timestamp;
  calledCue = manual ? s.cues[target].id : '';
  // Keep round trips through the track duration on the selected side of a cue boundary.
  if (!manual && audio.seekable) playAt(Math.min(s.duration, s.cues[target].time + 1e-7));
  follow = !manual && audio.seekable;
  updateCurrent(target);
  transport();
}
function hold() {
  if (follow) {
    follow = false;
    previous = undefined;
    transport();
  }
}
function addCue() {
  const t = Math.round(trackTime() * 100) / 100;
  if (t >= s.duration || s.cues.some((c) => Math.abs(t - c.time) < 0.08))
    throw Error('Move the playhead to an empty time first.');
  const next = structuredClone(cue());
  // A captured look has a different run-up. Never inherit its source cue or mark timings.
  delete next.marks;
  delete next.tracking;
  next.id = uid();
  next.name = 'Cue ' + pad(s.cues.length + 1);
  next.time = t;
  delete next.callNumber;
  s.cues = reconcileCalls(s.cues, [...s.cues, next].sort((a, b) => a.time - b.time));
  current = s.cues.findIndex(c => c.id === next.id);
  previous = undefined;
  commit();
  toast('Look captured at ' + clock(t, true));
}
function removeCue(i: number) {
  if (s.cues.length < 2) return;
  const removed = s.cues[i];
  s.cues = reconcileCalls(s.cues, s.cues.filter((_, j) => j !== i));
  s.cues[0].time = 0;
  current = cueAt(s.cues, trackTime());
  previous = undefined;
  commit();
  if (removed && s.cues.some((q) => Object.values(q.marks ?? {}).some((m) => m.from === removed.id)))
    toast('Source cue removed · Review blocked moves in Move in black.', 6000);
}
function order(from: number, to: number) {
  if (to < 0 || to >= cue().layers.length || to === from) return;
  hold();
  cue().layers.splice(to, 0, ...cue().layers.splice(from, 1));
  layerIndex = to;
  selected = '';
  commit();
}
function selectFixture(f: Fixture) {
  selected = f.id;
  opened.add(f.group);
  if (mode !== 'design') switchMode('design');
  else inspectors();
  workspace.reveal('right');
  dirty = true;
}
function addFixtures(list: Fixture[], copyTimingFrom?: string) {
  notLive();
  const last = patch.rows.reduce((end, r) => Math.max(end, (r.endUniverse - 1) * 512 + r.endChannel), 0);
  const added = autoPatch(list, Math.floor(last / 512) + 1, (last % 512) + 1);
  s.fixtures.push(...added);
  if (copyTimingFrom) {
    for (const c of [...s.cues, ...(s.executors ?? []).flatMap((x) => x.steps)])
      for (const f of added) copyFixtureTiming(c, copyTimingFrom, f.id);
  }
  if (mode !== 'patch') {
    scene.view = 'plot';
    selected = added[0].id;
    workspace.reveal('right');
    opened.add(added[0].group);
  }
  commit(true, true);
}
function load(type: string, accept: string, supplied?: File, revisionOnly = false): void {
  const file = byId<HTMLInputElement>('importFile');
  file.value = '';
  file.accept = accept;
  const read = (f?: File) =>
    safe(async () => {
      if (!f) return;
      if (type === 'auto') {
        if (/\.(wav|mp3|flac|m4a|ogg|opus|aac|aiff?)$/i.test(f.name)) return load('audio', '', f);
        if (/\.oap$/i.test(f.name)) return load('show', '', f);
        if (/\.json$/i.test(f.name) && f.size <= 16 * 1024 * 1024) {
          const data = JSON.parse(await f.text());
          if (data?.format === 'open-ambilight/6' || (data?.version === 2 && data.settings))
            return load('show', '', f);
        }
        // Cancelling Open file must leave the draft intact. Only leave Director
        // after the user chose a companion file for the stored production.
        if (director) switchMode('design');
        return exchangeFiles(f);
      }
      if (type === 'stemStudy') {
        if (f.size > maxStudyBytes) throw Error('Choose an analysis smaller than 1 MiB.');
        const active = director;
        const raw = JSON.parse(await f.text());
        if (active && active === director && !active.pending) active.attachStudy(raw);
        return;
      }
      if (type === 'media') {
        await media.open(f);
        wallReceiver.stop();
        dirty = true;
        status();
        toast('Mapping ' + media.title + ' · session only');
        return;
      }
      if (type === 'profile') {
        notLive();
        const modes = await profileDesk.parse(f);
        notLive();
        if (!modes.length) throw Error('No usable modes were found in this fixture file.');
        profileDesk.start(s, editNumber, modes);
        return;
      }
      if (type === 'audio') {
        await changeSource('file', f);
        return;
      }
      notLive();
      if (type === 'show' && /\.oap$/i.test(f.name)) {
        const start = JSON.stringify(s);
        const { unpackPlayer, PLAYER_LIMIT } = await import('./playerPackage');
        if (f.size > PLAYER_LIMIT) throw Error('This file exceeds the player import limit.');
        const player = await unpackPlayer(new Uint8Array(await f.arrayBuffer()));
        if (
          JSON.stringify(s) !== start ||
          run ||
          chase ||
          auditionPlan ||
          calls.recording ||
          playbacks.rehearsing
        )
          throw Error('The session changed. Finish playback or editing before opening the snapshot.');
        replace(player.plan.show, player);
        toast(
          player.plan.audio === 'recording'
            ? 'Editable show and music analysis loaded. Relink the original track to hear audio.'
            : 'Editable player snapshot loaded. Save another player file after editing.',
          5500,
        );
        return;
      }
      if (f.size > (type === 'mvr' ? 128 : 16) * 1024 * 1024)
        throw Error('This file exceeds the import limit.');
      if (type === 'show') {
        const data = JSON.parse(await f.text());
        if (data?.version === 2 && data.settings) {
          replace(migrateClassic(data.settings));
          toast('Classic stage loaded. Review the new sequential patch.');
        } else replace(data);
      }
      if (type === 'csv') replaceRig(importCsv(await f.text()));
      if (type === 'mvr') {
        if (director) switchMode('design');
        const start = JSON.stringify(s);
        const { openMvrImport } = await import('./mvrImportPanel');
        function unchanged() {
          notLive();
          if (run || director || playbacks.running || calls.recording || stack || chase || msc || auditionPlan ||
              audio.loading || queued || rehearsalRoom?.active || manualDesk.values || looks.count || followSpot || signals ||
              media.active || midiDevices.size)
            throw Error('Finish recording and release active playback, live inputs and programmer changes before reviewing the rig.');
          if (history.changedElsewhere || JSON.stringify(s) !== start)
            throw Error('The show changed during review. Import the MVR again to refresh the preview.');
        }
        unchanged();
        if (dialog.open) throw Error('Finish the current edit before importing the MVR.');
        openMvrImport(f, s, (next, action, bind, replacement, detach, receivers) => {
          unchanged();
          // Retargeting existing focus must preserve ownership and release
          // policy so the next drawing can keep the same deck hit.
          acceptReview(next, action === 'cad' ? undefined : 'operator');
          bind?.();
          resetScene();
          mode = action === 'rig' ? 'patch' : 'design';
          scene.reset();
          scene.view = 'stage';
          finishCommit(true, true);
          if (action === 'both' || action === 'rig' || action === 'cad') mvrSource = replacement || detach ? undefined : f;
          if (history.saved) toast(receivers ? 'Applied revision · replacements and receiving fixtures muted · review in Patch' :
            replacement ? 'Applied revision · replacements muted for review in Patch' :
            action === 'xyz' ? 'Updated matching fixture positions' :
            action === 'cad' ? 'Applied reviewed revision · undo available' : 'Imported MVR selection');
        }, (bind, count) => {
          unchanged();
          bind();
          scene.prepare(s.fixtures);
          dirty = true;
          toast('Linked models for ' + count + ' fixtures this session · show unchanged');
        }, exchangeMusic(s), () => s.beatSha256 === recordingHash ? recordingMap() : undefined, revisionOnly);
      }
    });
  if (supplied) return read(supplied);
  file.onchange = () => read(file.files?.[0]);
  file.click();
}
function exchangeMusic(show: Show, live=false): import('./outputPanel').TraceMusic {
  let cached: { file: AudioBuffer; bins: Uint8Array } | undefined;
  const deck = audio;
  const music: import('./outputPanel').TraceMusic = async (signal, progress) => {
    const sensitivity = audio.sensitivity;
    const source = rehearsalMusic(show, audio, live);
    if (source.audio !== 'recording') return { audio: source.audio, sensitivity };
    if (source.bins) return { audio: 'recording', bins: source.bins, sensitivity };
    const file = source.file;
    if (cached?.file !== file) cached = { file, bins: await preparePlayerAudio(file, signal, progress) };
    return { audio: 'recording', bins: cached.bins, sensitivity };
  };
  music.monitor = () => {
    if (deck !== audio || live || (deck.playing && !deck.muted)) return;
    const match = rehearsalMusic(show, deck);
    if (match.audio === 'measured' && deck.recordingHash === recordingHash) return deck.fileBuffer;
    if (match.audio === 'recording' && match.file && match.file === cached?.file) return match.file;
  };
  return music;
}

async function exchangeFiles(initial?: Parameters<typeof import('./fileExchangePanel').openFileExchange>[3]) {
  const check = () => {
    notLive();
    if (run || auditionPlan || stack || chase || msc || director || calls.recording || playbacks.rehearsing || audio.loading)
      throw Error('Finish the current rehearsal, live inputs, audio load or Director edit before exchanging files.');
  };
  check();
  const stamp = JSON.stringify(s);
  const { openFileExchange } = await import('./fileExchangePanel');
  const unchanged = () => {
    check();
    if (history.changedElsewhere || JSON.stringify(s) !== stamp)
      throw Error('Show changed during file review. Reopen File exchange.');
  };
  unchanged();
  if (dialog.open) throw Error('Finish the current edit before exchanging files.');
  openFileExchange(s, (next, whole, holdCue) => {
    unchanged();
    if (whole) {
      replaceReviewed(next);
      if(whole === 'stack') {
        switchMode('cues');
        if(history.saved) toast('Rehearsal stack · disabled dimmers. Undo restores the previous show.', 5500);
        return;
      }
      scene.view = 'plot';
      scene.plan = true;
      stageViews();
      dirty = true;
      if (history.saved) toast('Position reference · disabled fixtures and temporary addresses. Undo restores the previous show.', 5500);
      return;
    }
    acceptReview(next, 'operator');
    leaveSignals();
    stopMidi();
    looks.release(true);
    selected = '';
    solo = undefined;
    previous = undefined;
    current = holdCue ?? cueAt(s.cues, trackTime());
    follow = holdCue === undefined;
    layerIndex = 0;
    switchMode('design');
    finishCommit(true, true);
    if (history.saved) toast(holdCue===undefined?'File changes applied · Undo restores the previous show.':'Holding cue '+(holdCue+1)+' · Levels applied. Undo restores the previous show.');
  }, (target, f) => safe(() => {
    unchanged();
    if (target === 'wallTrack') return wallEditor(undefined, f);
    if (target === 'signals') {
      openSignals();
      return signals?.openFile(f);
    }
    if (target === 'packages' || target === 'buildSet') {
      editProduction(target);
      const picker = dialog.querySelector<HTMLInputElement>(target === 'packages' ? '#pkg-file' : '[data-sc="file"]');
      if (!dialog.open || !picker) throw Error('Open the editor again to review the file.');
      const drop = new DataTransfer();
      drop.items.add(f);
      picker.files = drop.files;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    load(target, '', f);
  }), initial, {
    cue: current,
    music: exchangeMusic(s),
    at: trackTime(),
    unlink: () => {
      unchanged();
      clearBodies();
      scene.prepare(s.fixtures);
      dirty = true;
    },
    send: (command) => {
      dialog.addEventListener('close', () => safe(() => {
        unchanged();
        assist(false, command);
      }), { once: true });
      dialog.close();
    },
  });
}
async function changeSource(source: StudioSource | 'nightfall', v?: File | string) {
  if (stack && (calls.recording || locked()))
    throw Error('Stop recording and disconnect output before changing the stack audio.');
  if (chase) throw Error('Stop timecode before changing the audio source.');
  if (source === 'file') toast('Decoding music and building waveform…');
  if (source === 'nightfall') {
    attachNightfall(true);
  } else {
    const opening = audio.select(source, v);
    // Source selection can wait on decoding or a browser permission prompt.
    // Do not let the outgoing score present itself as the incoming song.
    if (director) refreshBoard(director);
    if (!(await opening)) {
      if (director) refreshBoard(director);
      transport();
      return;
    }
  }
  calls.detach();
  const restartStack = !!stack;
  if (stack) exitStack();
  if (source === 'demo') audio.setBpm(s.bpm);
  const reattached = source === 'nightfall' ? s.beatSha256 === recordingHash : matchesRecording(s, audio);
  if (reattached) {
    restoreSongGrid(s, audio);
  } else {
    delete s.beatOffset;
    delete s.beatSha256;
    if (
      s.lyrics?.length &&
      confirm('Remove the existing words and lighting accents for this audio source? Choose Cancel to keep them and fit their timing to the new track.')
    ) s.lyrics = [];
    if (audio.seekable) {
      const protectedTime = Math.abs(s.duration - audio.duration) > .01 && programPreviewReason(s.cues);
      if (!protectedTime || confirm('This changes the time of protected cues. Scale their positions to the new track? Cancel keeps the existing cue times.'))
        fitToTrack(s, audio.duration);
    }
    else audio.setLiveDuration(s.duration);
    if (source === 'nightfall') {
      s.bpm = recordingGrid.bpm;
      s.beatOffset = recordingGrid.offset;
      s.beatSha256 = recordingHash;
    }
  }
  current = 0;
  previous = undefined;
  follow = true;
  if (director) beginDirection();
  else if (!reattached && !locked() && source !== 'demo' && source !== 'nightfall' && mode !== 'live')
    switchMode('conduct');
  commit(true, false, 'saved');
  if (restartStack) startStack(0);
  toast((reattached ? 'Recording matched · Kept the saved timing for ' : 'Using ') + audio.title);
}
function route() {
  const problem = reviewedRoutes && reviewedRoutes.layout !== patch.layoutKey
    ? 'Patch changed. Review the universe routes before connecting.'
    : '';
  menus.output(outputOptions, addressed, connection, connecting, patch.errors[0] || problem, reviewedRoutes?.plan);
  if (dmx.connected && !run && !stack) attachAtmosphere(dialog, dmx);
}
function closeConsole() {
  deskInput.stop();
  root.classList.remove('monitoring');
  previous = undefined;
  render();
}
async function previewConsole() {
  if (playbacks.rehearsing) throw Error('Finish the rehearsal first.');
  notLive();
  if (!isLauncher()) throw Error('Open local Studio to preview a desk.');
  if (!patch.valid || !s.fixtures.length) throw Error(patch.errors[0] || 'Patch some fixtures first.');
  if (audio.loading) throw Error('Wait for the audio source to finish loading.');
  dialog.close();
  try {
    playbacks.reset();
    const starting = deskInput.start();
    root.classList.add('monitoring');
    render();
    await starting;
    if (!deskInput.active) return;
    scene.view = 'stage';
    stageViews();
    toast('Monitoring only. Output disabled. Press Esc to return.');
  } catch (e) {
    closeConsole();
    throw Error(
      'Console input unavailable. Check the local receiver. ' + (e instanceof Error ? e.message : String(e)),
    );
  }
}
async function connect(verified = false, direct = false) {
  if (manualDesk.values) throw Error('Release programmer values before connecting an output.');
  if (rehearsalRoom?.active) throw Error('Leave the Rehearsal room before connecting output.');
  if (signals) throw Error('Close the Signals preview before connecting lighting output.');
  if (director) {
    const reason = programPreviewReason(s.cues);
    if (reason) throw Error(reason);
  }
  if (calls.recording) throw Error('Stop recording cue calls before connecting an output.');
  if (run?.issue) throw Error(run.issue + ' Disconnect or correct the set before connecting.');
  if (playbacks.running) throw Error('Stop recording or replay and release all playbacks before connecting.');
  if (auditionPlan) throw Error('Finish the preview before connecting.');
  if (msc) throw Error('Stop the MSC preview in MIDI input before connecting an output.');
  if (locked()) return;
  if (!s.fixtures.length) throw Error('Add fixtures before connecting.');
  let serial = '';
  if (direct) {
    if (reviewedRoutes) throw Error('Clear the selected network routes before using direct USB.');
    if (document.hidden || !usbProSupported()) throw Error('Use a visible tab with Web Serial on HTTPS or localhost.');
    if (!patch.valid || patch.universes.length !== 1) throw Error(patch.errors[0] || 'Direct USB requires one occupied DMX universe.');
    if (!verified || pendingUsbLayout !== patch.layoutKey) {
      pendingUsbLayout = patch.layoutKey;
      return reviewOutput(s, true);
    }
    if (!dialog.querySelector<HTMLInputElement>('#verifiedModes')?.checked ||
        !dialog.querySelector<HTMLInputElement>('#verifiedUsb')?.checked)
      throw Error('Confirm the USB adapter and the reviewed lighting patch before selecting a port.');
    serial = dialog.querySelector<HTMLInputElement>('#usb-widget')!.value.trim();
    if (serial && !/^\d{1,8}$/.test(serial)) throw Error('Use the 1–8 digit serial on the USB Pro.');
    pendingUsbLayout = '';
  }
  if (!direct && addressed && !menus.localOutputs()) throw Error('Open local Studio to send DMX.');
  if (addressed && !patch.valid) throw Error(patch.errors[0]);
  if (addressed && reviewedRoutes && reviewedRoutes.layout !== patch.layoutKey)
    throw Error('Patch changed. Review the universe routes before connecting.');
  if (!direct && addressed && patch.requiresReview) {
    if (!verified || patch.layoutKey !== pendingLayout) {
      pendingLayout = patch.layoutKey;
      return reviewOutput(s);
    }
    if (!dialog.querySelector<HTMLInputElement>('#verifiedModes')?.checked)
      throw Error('Review the fixture modes and check the confirmation box first.');
    pendingLayout = '';
  }
  connecting = true;
  dialog.close();
  header();
  try {
    connection = direct
      ? await dmx.connectUsb(patch, patch.layoutKey, serial)
      : addressed ? await dmx.connect(
          outputOptions.bridgeUrl,
          patch.requiresReview ? patch.layoutKey : undefined,
          reviewedRoutes && { plan: reviewedRoutes.plan, patch },
          patch.universes,
        )
      : await strip.connect({ ...outputOptions });
    toast('Output connected · ' + connection);
  } finally {
    connecting = false;
    header();
    if (stack) {
      inspectors();
      playbacks.render();
    }
  }
}
async function disconnect() {
  connecting = true;
  try {
    await Promise.all([dmx.disconnect(), strip.disconnect()]);
  } finally {
    connection = '';
    connecting = false;
    header();
    if (stack) {
      inspectors();
      playbacks.render();
    }
  }
}
function performBlackout() {
  blackout = !blackout;
  dirty = true;
  header();
  stageViews();
  if (blackout) {
    if (stack && stack === pendingStart) audio.pause();
    if (stack?.started) stack.pause();
    releaseManual();
    playbacks.blackout();
    cancelLaunch();
    send();
  }
}
function send() {
  if (deskInput.active) return;
  if (strip.connected) strip.send(engine.frame, s.fixtures, blackout);
  if (dmx.connected) {
    const manualAllowed =
      !run &&
      !stack &&
      !audio.silentClock &&
      !blackout &&
      !director &&
      !chase &&
      !audio.playing &&
      audio.source === 'demo' &&
      !deskInput.active &&
      !auditionPlan &&
      !playbacks.running &&
      s.master > 0 &&
      !midiDevices.size &&
      !media.active &&
      !document.hidden;
    dmx.send(patch, engine.frame.rgb, blackout, engine.outputAim, manualAllowed);
  }
}

function fixtureChange(f: Fixture, k: string, v: unknown) {
  if (k === 'rotation' && f.optic === 'batten') notLive();
  if (['profile', 'kind', 'ledCount', 'dmxUniverse', 'dmxChannel', 'optic', 'pixelFeed'].includes(k)) notLive();
  if (k === 'pixelFeed' && v !== 'auto' && v !== 'layers' && !isPixelBank(v))
    throw Error('Choose a pixel feed from this show.');
  if (f.personality && ['kind', 'profile', 'ledCount', 'optic'].includes(k))
    throw Error('Edit the fixture mode or revert to a generic profile first.');
  const next = { ...f, [k]: v };
  if (k === 'profile' && v === 'head') next.kind = 'moving_head';
  if (k === 'kind' && v === 'moving_head') next.profile = 'head';
  else if (k === 'kind' && f.profile === 'head') next.profile = 'rgb';
  if (next.kind !== 'strip' || (k === 'optic' && v === 'none')) delete next.optic;
  if (['head', 'dimmer'].includes(next.profile)) next.ledCount = 1;
  try {
    checkMeasuredMode(f, next);
  } catch (error) {
    render();
    throw error;
  }
  Object.assign(f, next);
  if (!next.optic) delete f.optic;
  if (!physicalBank(f) || (k === 'pixelFeed' && v === 'auto')) delete f.pixelFeed;
}
function update(el: HTMLInputElement, final: boolean) {
  if (deskInput.active) return;
  const key = el.dataset.key!;
  const [part, k, col] = key.split('.');
  const slider = el.type === 'range';
  if (!final && !slider && el.type !== 'color' && key !== 'search' && key !== 'ai.brief') return;
  let value: any = el.value;
  if (el.type === 'number' || slider) {
    if (!el.value || !Number.isFinite(+el.value)) {
      render();
      throw Error('Enter a number.');
    }
    value = clamp(+el.value, +el.min, +el.max);
    if (el.step === '1') value = Math.round(value);
    if (slider) {
      el.style.setProperty(
        '--pct',
        ((value - Number(el.min)) * 100) / (Number(el.max) - Number(el.min)) + '%',
      );
      if (k === 'iris' || k === 'frost' || k === 'focusDistance') refreshBeam(el, k, value);
      const unit = el.dataset.unit;
      el.parentElement!.querySelector('output')!.textContent =
        String(unit === '%' ? Math.round(value * 100) : +value.toFixed(2)) + unit;
    } else el.value = String(value);
  }
  if (el.type === 'checkbox') value = el.checked;
  const f = selectedFixture();
  let rig = false;
  switch (part) {
    case 'ai':
      if (!director) return;
      if (k === 'brief') {
        director.brief = String(value).slice(0, 1000);
        return;
      }
      Object.assign(director.direction, { [k]: value });
      if (k === 'style' || k === 'quality' || k === 'articulation') director.styleChanged();
      else director.rebuild();
      return;
    case 'layer':
      if (k === 'target') {
        if (value === 'mask') {
          el.value = active().target;
          return maskDialog();
        }
        delete active().mask;
      }
      if (k === 'zoom' || k === 'gobo') {
        if (value === 'inherit') delete active()[k];
        else if (k === 'zoom') active().zoom = +value;
        else active().gobo = value;
      } else if (k === 'panSpin' || k === 'tiltSpin') {
        panel.setSpin(active(), k, +value);
      } else Object.assign(active(), { [k]: value });
      if (k === 'effect' && value === 'rainbow') editedColor(cue(), active());
      break;
    case 'strobe': {
      const l = active();
      if (k === 'mode') {
        panel.setShutter(l, value);
      } else if (l.strobe) {
        (l.strobe as unknown as Record<string, number>)[k] = +value;
      }
      break;
    }
    case 'color':
      active().colors[+k] = value;
      editedColor(cue(), active());
      break;
    case 'preview':
      graphics.change(k, value, final);
      if (final && k === 'haze') stageViews();
      return;
    case 'media':
      if (k === 'opacity') media.opacity = +value;
      if (k === 'target') media.target = value;
      dirty = true;
      return;
    case 'busk':
      if (k === 'target') looks.setTarget(value);
      else looks.edit({ [k]: value });
      dirty = true;
      if (final) refreshLiveLooks();
      return;
    case 'master':
      s.master = value;
      break;
    case 'levels':
      s.levels[k as StageGroupRole] = value;
      break;
    case 'aim': {
      if (!f) return;
      const target = Object.hasOwn(cue().focus, f.id) ? cue().focus[f.id] : f;
      Object.assign(target, { [k]: value });
      break;
    }
    case 'fixture':
      if (!f) return;
      fixtureChange(f, k, value);
      rig = true;
      break;
    case 'patch':
      fixtureChange(s.fixtures[+k], col, value);
      rig = true;
      break;
    case 'cue': {
      const currentId = cue().id;
      Object.assign(s.cues[+k], { [col]: value });
      if (col === 'time') s.cues = reconcileCalls(s.cues, s.cues.slice().sort((a, b) => a.time - b.time));
      current = s.cues.findIndex((c) => c.id === currentId);
      break;
    }
    case 'search': {
      page = 0;
      query = value;
      const pos = el.selectionStart;
      sheet(true);
      const next = document.querySelector<HTMLInputElement>('[data-key="search"]')!;
      next.focus();
      next.setSelectionRange(pos, pos);
      return;
    }
    case 'name':
      s.name = value;
      break;
    case 'venue':
      if (k === 'sky') {
        s.venue.sky = value;
        const preset = value === 'golden' ? 1 : value === 'sunset' ? 0.68 : value === 'dusk' ? 0.35 : 0;
        s.venue.twilight = preset;
        const tw = dialog.querySelector<HTMLInputElement>('[data-key="venue.twilight"]');
        if (tw) {
          tw.value = String(preset);
          tw.style.setProperty('--pct', preset * 100 + '%');
          const out = tw.parentElement?.querySelector('output');
          if (out) out.textContent = Math.round(preset * 100) + '%';
        }
      } else Object.assign(s.venue, { [k]: value });
      break;
    case 'scenic':
      s.scenic = value;
      break;
    case 'launch':
      launch = value;
      cancelLaunch();
      return;
    case 'sensitivity':
      audio.sensitivity = value;
      dirty = true;
      return;
    case 'kind':
      dialog.querySelector<HTMLInputElement>('[data-key="pixels"]')!.value = ['spot', 'moving_head'].includes(
        value,
      )
        ? '1'
        : value === 'matrix'
          ? '256'
          : '24';
      return;
    case 'device':
      addressed = value === 'dmx';
      if (!addressed) outputOptions.backend = value;
      route();
      return;
    case 'out':
      Object.assign(outputOptions, { [k]: value });
      return;
    default:
      return;
  }
  dirty = true;
  if (final) {
    commit(!slider, rig);
  }
}
const midiDevices = new Map<string, MIDIInput>();
let access: MIDIAccess | undefined;
let availableMidi: MIDIInput[] = [];
let playbackChannel = 0;
function midiEvent(e: MIDIMessageEvent) {
  if (!e.data || mode !== 'live') return;
  if (playbackChannel) {
    playbacks.midi(e.data, playbackChannel);
    return;
  }
  if (msc) {
    if (
      locked() ||
      dialog.open ||
      document.hidden ||
      !e.timeStamp ||
      e.timeStamp < msc.since ||
      performance.now() - e.timeStamp > 250
    )
      return;
    const hit = readMSCCommand(e.data, msc.device, s.cues, msc.list);
    if (hit?.command === 'go') fire(hit.cue, true);
    else if (hit && hit.cue === current && !follow && calledCue === cue().id) {
      if (hit.command === 'stop') msc.pausedAt ??= performance.now();
      else if (msc.pausedAt !== undefined) {
        fadeStart += performance.now() - msc.pausedAt;
        delete msc.pausedAt;
      }
      dirty = true;
    }
    return;
  }
  if (chase) {
    const now = performance.now();
    const stamp = e.timeStamp || now;
    if (chase instanceof MidiChase && now - stamp <= 250 && chase.receive(e.data, stamp)) dirty = true;
    return;
  }
  if (dialog.open) return;
  if (
    stack &&
    (stackBlocked() ||
      stack.paused ||
      !e.timeStamp ||
      e.timeStamp < stackMidiSince ||
      performance.now() - e.timeStamp > 250)
  )
    return;
  const [status, n, v] = e.data;
  if ((status & 240) === 144 && v > 0 && n >= 36 && n - 36 < s.cues.length) trigger(n - 36);
  if ((status & 240) === 176) {
    if (n === 7) s.master = v / 127;
    else if (n >= 20 && n <= 25) s.levels[roles[n - 20]] = v / 127;
    else return;
    dirty = true;
    transport();
    inspectors();
  }
}
function stopMidi() {
  const external = chase || msc;
  if (playbackChannel) playbacks.releaseHeld();
  playbackChannel = 0;
  midiDevices.forEach((input) => {
    input.onmidimessage = null;
    input.onstatechange = null;
  });
  midiDevices.clear();
  if (msc?.pausedAt !== undefined) fadeStart += performance.now() - msc.pausedAt;
  msc = undefined;
  if (chase) {
    try {
      if (audio.seekable) playAt(trackTime());
      else follow = false;
    } finally {
      if (chase instanceof LtcInput) chase.close();
      chase = undefined;
      dirty = true;
    }
  }
  if (run && external) header();
}
function ltc() {
  const check = () => {
    if (
      mode !== 'live' ||
      deskInput.active ||
      stack ||
      audio.loading ||
      playbacks.rehearsing ||
      connecting ||
      auditionPlan
    )
      throw Error('Open Live and finish the current operation before using LTC input.');
  };
  check();
  const show = s;
  openLtcPanel({
    input: chase instanceof LtcInput ? chase : undefined,
    initial: s.timecode,
    position: trackTime,
    duration: () => s.duration,
    follow: (source: LtcInput) => {
      check();
      if (show !== s) throw Error('Show changed. Reopen LTC input.');
      stopMidi();
      cancelLaunch();
      if (audio.seekable) audio.pause();
      chase = source;
      follow = true;
      previous = undefined;
      dirty = true;
      transport();
      if (run) header();
    },
    stop: () => {
      if (chase instanceof LtcInput) {
        stopMidi();
        transport();
      }
    },
  });
}
async function midi() {
  if (!navigator.requestMIDIAccess) throw Error('Web MIDI is unavailable in this browser.');
  access ??= await navigator.requestMIDIAccess();
  if (mode !== 'live') return;
  const list = Array.from(access.inputs.values());
  availableMidi = list;
  open(
    'MIDI input',
    `<p>While in Live, notes 36 and up recall cues. CC 7 sets master and CC 20–25 control group levels in fixture tree order.</p>
    ${
      list.length
        ? `
      ${field(
        'Device',
        select(
          'midiPort',
          Object.fromEntries(list.map((device, i) => [i, device.name || 'Input ' + (i + 1)])),
          Math.max(
            0,
            list.findIndex((d) => midiDevices.has(d.id)),
          ),
          'MIDI device',
        ),
      )}
      ${btn('listen', 'Keyboard', 'Use notes and faders', 'Use notes and faders', 'box')}
      <h3>Playback page</h3>
      <p>Notes 36–43, 44–51 and 52–59 press the left, middle and right playback buttons. CC 20–27 control levels. Configure actions and encoder mode in each playback. Choose a dedicated MIDI channel.</p>
      ${field('Channel', input('playbackChannel', playbackChannel || 1, 'Playback MIDI channel', 1, 16, 1))}
      ${btn('playbackMidi', 'SlidersHorizontal', 'Use playback controls', 'Use playback controls', 'box')}
      <h3>MIDI timecode</h3>
      ${chase instanceof MidiChase && chase.userBits ? '<p>Last received user bits · ' + esc(chase.userBits) + '</p>' : ''}
      <p>Follow forward or reverse quarter frames for cues and motion. Select a live audio input first for music response. Local playback pauses. A stopped sender holds the last time. Leaving Live stops MIDI.</p>
      ${field('Show starts at (seconds)', input('mtcStart', chase?.offset ?? (s.timecode ? Math.round((s.timecode.origin / codeFps(s.timecode.rate)) * 1000) / 1000 : 0), 'Timecode start in seconds', 0, 86399.999, 0.001))}
      ${btn('chase', 'Radio', 'Follow timecode', 'Follow external MIDI timecode', 'box')}
      <details ${chase?.locateId !== undefined || msc ? 'open' : ''}><summary>Full Frame &amp; Show Control</summary>
       <p>These options request MIDI SysEx access. Use one input mode at a time.</p>
       ${field('MTC device · 127 for broadcast only', input('locateId', chase?.locateId ?? 127, 'MTC device number', 0, 127, 1))}
       ${btn('locate', 'Radio', 'Timecode + Full Frame locate', 'Follow MTC with Full Frame locate', 'box')}
       <h3>MSC · preview only</h3>
       <p>Recall numbered lighting GO cues by device and list. STOP and RESUME hold and continue the called cue fade. Music keeps running. Disconnect output first.</p>
       <div class="pair">${field('Device', input('mscId', msc?.device ?? 0, 'MSC device number', 0, 111, 1))}${field('List', input('mscList', msc?.list ?? '', 'MSC list'))}</div>
       ${btn('msc', 'Eye', 'Preview MSC GO', 'Listen for numbered lighting GO cues', 'box')}
      </details>
    `
        : '<p>No MIDI inputs detected.</p>'
    }
    ${btn('ltc', 'AudioWaveform', 'LTC input', 'Follow an audio timecode source', 'box')}
    ${btn('stopMidi', 'CircleOff', 'Stop listening', 'Stop MIDI or LTC', 'box')}`,
  );
}
function maskDialog() {
  hold();
  if (!s.fixtures.length) throw Error('Add fixtures before making a selection.');
  const text = active().mask ? fixtureNumbers(active().mask!, s.fixtures) : '';
  open(
    'Layer selection',
    `<p>Enter numbers from the patch sheet. Combine single fixtures and ranges, such as 1, 4-8. Your selection follows fixture IDs through patch edits.</p>
    <input type="text" aria-label="Fixture numbers" data-key="maskInput" value="${text}" placeholder="1, 4-8">
    ${btn('applyMask', 'Check', 'Apply selection', 'Apply selection', 'primary')}`,
  );
}
function refreshLiveLooks() {
  if (mode === 'live') byId('busk').innerHTML = panel.busk(s, looks);
  dirty = true;
}
const mediaTime = () => director?.timebase ?? (chase ? trackTime() : audio.time);
let auditionPlan: ReturnType<typeof openAssistant> | undefined;
let rehearsal:
  | {
      engine: ShowEngine;
      show: Show;
      camera: string;
      started?: number;
      slot?: number;
      recording?: PlaybackRack;
      demo?: Nightfall;
      frozen?: AudioAnalysisFrame;
    }
  | undefined;
let originalCamera: Pick<Stage, 'view' | 'yaw' | 'elevation' | 'zoom' | 'plan' | 'house'>;
function assistantStage(now: number, t: number) {
  const relative = director ? director.seconds / Math.max(1, director.duration) : t / s.duration;
  const {
    show,
    at,
    index,
    fixture,
    inspectedCell,
    inspectedFrame,
    camera,
    running,
    executor,
    executorStep,
    isolatedStep,
    balancedPreview,
    followMusic,
    replayTake,
    music: previewMusic,
    previewHeads,
    demo: demoPreview,
  } = auditionPlan!(now, relative);
  // Wall and balance drafts share the patch. Keep the scene buffers and
  // the motors' positions between adjacent fader events and A/B changes.
  const wallDesk = dialog.classList.contains('wall-desk');
  if ((balancedPreview || wallDesk) && rehearsal?.show.fixtures === show.fixtures) rehearsal.show = show;
  if (!rehearsal || rehearsal.show !== show) {
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    scene.prepare(show.fixtures);
    rehearsal = {
      show,
      engine,
      camera: '',
      demo:
        (demoPreview ?? (audio.source === 'demo' && !audio.silentClock))
          ? new Nightfall(Math.round(show.bpm))
          : undefined,
    };
  }
  if (camera !== rehearsal.camera) {
    rehearsal.camera = camera;
    if (camera === 'current') Object.assign(scene, originalCamera);
    else if (camera === 'plan' || camera === 'plot' || camera === 'pixels') {
      scene.view = camera === 'pixels' ? 'pixels' : 'plot';
      scene.plan = camera === 'plan';
    } else {
      const { yaw, elevation, zoom } = cameraAngles[Number(camera)];
      Object.assign(scene, { view: 'stage', yaw, elevation, zoom, house:undefined });
    }
  }
  const target = show.cues[index];
  const age = at - target.time;
  const fade = cueDuration(target);
  if (running) rehearsal.frozen = undefined;
  else rehearsal.frozen ??= structuredClone(analysis);
  const assistant = dialog.classList.contains('show-assistant');
  const nightfallPreview = (assistant || wallDesk) && show.beatSha256 === recordingHash &&
    show.duration === recordingLength && (wallDesk || audio.recordingHash === recordingHash);
  const music =
    previewMusic ??
    (nightfallPreview ? recordingAnalysis(at, audio.sensitivity) : undefined) ??
    rehearsal.demo?.analysis(
      (at * NIGHTFALL_LENGTH) / show.duration,
      balancedPreview ? 1 : audio.sensitivity,
    ) ??
    rehearsal.frozen ??
    analysis;
  const bus = executor && show.executors?.find((x) => x.slot === executor);
  if (rehearsal.slot !== executor) {
    rehearsal.slot = executor;
    rehearsal.started = now;
  }
  // While parked on an inspected sample, use the worker's actual stage
  // projection with its recorded music, take and full motor history.
  const f = inspectedFrame ?? rehearsal.engine.render({
    executors: replayTake
      ? (rehearsal.recording ??= new PlaybackRack()).read(show, at)
      : bus
        ? [
            (isolatedStep ? isolatedExecutor : auditionExecutor)(
              resolveSequence(bus, show.executors!),
              show.bpm,
              isolatedStep ? at : running ? (now - (rehearsal.started ?? now)) / 1000 : at,
              executorStep,
            ),
          ]
        : undefined,
    show,
    cue: isolatedStep ? isolatedBackground(target) : target,
    previous: isolatedStep || (balancedPreview && !followMusic) ? undefined : show.cues[index - 1],
    fxTime: isolatedStep ? -1 : at,
    mix: !isolatedStep && (!balancedPreview || followMusic) && fade ? clamp(age / fade) : 1,
    time: at,
    cueAge: age,
    motionTime: running ? now / 1000 : undefined,
    audio: music,
    blackout,
  });
  // Isolation is a display filter on the private rehearsal frame.
  if (previewHeads) {
    for (const [id, color] of f.rgb) if (!previewHeads.has(id)) color.fill(0);
    // Simulated stage effects are a separate pass and have no DMX address.
    f.fxTime = undefined;
  }
  // Drafts can add or remove the first wall. Resolve each side against
  // its own snapshot, independent of any temporary GPU preset on the desk.
  const previewWall = (wallDesk || (assistant && (nightfallPreview || linkedWall(show)))) &&
    !executor && (!replayTake || !!inspectedFrame) && !director && fixture < 0;
  if ((previewWall || (dialog.classList.contains('fx-editor') && graphics.hasWall())) &&
    graphics.wall !== 'off' && !isolatedStep && !blackout && !previewHeads && !media.active &&
    !dmx.connected && !strip.connected)
    demoWall.attach(show, inspectedFrame?.fxTime ?? at, !wallDesk && graphics.wall === 'full', undefined, f, undefined,
      wallDesk || assistant ? previewMusic : undefined);
  try {
    scene.render(demoWall.renderShow(show), f, show.fixtures[fixture]?.id ?? '', blackout, running ? now : 0, inspectedCell);
  } finally {
    demoWall.detach();
  }
  if (dialog.classList.contains('rf-dialog')) readReferencePreview(show, at, blackout);
  if (dialog.classList.contains('fp-dialog')) readPathProbe(f, blackout, scene.gpu.active);
  if (fixture >= 0 && dialog.classList.contains('mk-dialog')) readMarkProbe(show, fixture, f, blackout);
  if (fixture >= 0 && dialog.classList.contains('tm-dialog')) readTimingProbe(show, fixture, f, blackout);
  if (balancedPreview && running) {
    rendered(now);
    if (now - lastSecond >= 750) {
      const rate = Math.round((frames * 1000) / (now - lastSecond)) + ' fps';
      graphics.rate(rate);
      const tag = document.getElementById('tc-preview-fps');
      if (tag) tag.textContent = 'Preview ' + rate;
      lastSecond = now;
      frames = 0;
    }
  } else {
    lastSecond = now;
    frames = 0;
  }
}
function checkDirectorDraft(cues: Cue[], duration: number) {
  // Recheck the current score at handoff. Never bypass a later operator edit.
  if (history.changedElsewhere) throw Error('Another tab changed the saved show. Reopen it before keeping this score.');
  const original = director?.freshWheels ? releaseSampleWheels(s) ?? s.cues : s.cues;
  assertProgramKept(original, cues, s.duration, duration, s.fixtures);
}
// Export and Keep must use the same snapshot, timing and ownership checks.
// Only Keep adopts the new clock, exits Director and writes to history.
function directorShow(source: Director) {
  if (source !== director || source.pending || !source.ready)
    throw Error('Wait for the score to finish and review the draft again.');
  const { cues, duration } = source.snapshot;
  checkDirectorDraft(cues, duration);
  return validateShow({
    ...s,
    cues,
    duration,
    ...savedTiming(audio, source.map?.offset),
    bpm: clamp(source.bpm, 40, 240),
    ...(s.timecode ? { timecode: scaleClock(s.timecode, duration / s.duration, duration) } : {}),
    lyrics: scaleLyrics(s.lyrics, duration / s.duration),
    effects: scaleEffects(s.effects, duration / s.duration),
    take: scaleTake(s.take, duration / s.duration, duration),
  });
}
function keepDirector(source: Director) {
  notLive();
  const next = acceptReview(directorShow(source));
  const position = source.seconds;
  if (source.map && !source.scanIssue) audio.adoptGrid(next.bpm, source.map.offset);
  endDirection();
  audio.setLiveDuration(next.duration, position);
  follow = true;
  current = cueAt(s.cues, trackTime());
  previous = undefined;
  layerIndex = 0;
  switchMode('cues');
  finishCommit(true, false);
  if (history.saved) toast(next.cues.length + ' editable cues saved. Choose Edit look to change one. Undo restores the previous score.');
}
function reviewDirectorExit(source: Director, action: string, route: DirectorHandoff) {
  const track = source.track;
  const cues = source.cues;
  offerDirectorHandoff(source, route, locked(), (useDraft) => safe(() => {
    if (director !== source || track !== source.track || (!source.live && source.cues !== cues))
      throw Error('The score changed. Stay in Director and review the new draft first.');
    if (route.kind === 'export') {
      const copy = useDraft ? directorShow(source) : s;
      download(copy.name + (useDraft ? ' · Director draft' : '') + '.show.json', serializeTourShow(copy));
      dialog.close();
      return;
    }
    if (useDraft) {
      keepDirector(source);
      // Replacing a show immediately after keeping it could erase the only saved copy.
      if (route.kind !== 'continue' || !history.saved) return dialog.close();
    }
    if (['stackEdit', 'wallTrack'].includes(action.split(':')[0])) {
      // These editors own preview players. Finish the handoff dialog's
      // close event before registering the editor's playback cleanup.
      const original = s;
      dialog.addEventListener('close', () => {
        if (!dialog.open && s === original && (useDraft ? !director : director === source))
          safe(() => act(action, source));
      }, { once: true });
      dialog.close();
      return;
    }
    dialog.close();
    return act(action, source);
  }));
}
function reviewAudience() {
  const offline = () => {
    if (locked() || run || stack || chase || msc || midiDevices.size || director || playbacks.running ||
        auditionPlan || queued || media.active || audio.loading || !audio.seekable)
      throw Error('Audience review needs an idle offline show. Stop outputs, live inputs and playback, then choose a demo or file.');
  };
  offline();
  if (audio.playing) audio.pause();
  let source = s;
  let stamp = JSON.stringify(s);
  const check = () => {
    offline();
    if (audio.playing || s !== source || stamp !== JSON.stringify(s))
      throw Error('The show or playback changed. Reopen Audience review.');
    if (history.changedElsewhere)
      throw Error('Another tab changed the saved show. Reload Studio before applying.');
  };
  openAudience(s, {
    save(records) {
      check();
      acceptReview({ ...s, audienceRecords: records }, 'operator');
      finishCommit(true, false);
      source = s;
      stamp = JSON.stringify(s);
    },
    view(row, time, mix) {
      check();
      if (s.venue.backdrop !== 'rock') throw Error('Seat preview requires the Red Rocks venue.');
      const at = clamp(time, 0, s.duration - 1e-6);
      playAt(at);
      previous = undefined;
      solo = undefined;
      follow = true;
      current = cueAt(s.cues, at);
      layerIndex = 0;
      selected = '';
      scene.view = 'stage';
      switchMode('design');
      seats.open({ ...seatAt(row), view: mix ? 'mix' : 'seat', standing: true });
      dirty = true;
    },
    edit(index, time) {
      check();
      if (s.effects?.[index]?.kind !== 'laser') throw Error('Reopen Audience review to select a laser clip.');
      editProduction('fx', {clip:index, time});
    },
  });
}
function editProduction(
  task:
    | 'rigModes'
    | 'equipment'
    | 'projection'
    | 'arc'
    | 'sync'
    | 'timing'
    | 'marks'
    | 'reference'
    | 'motion'
    | 'paths'
    | 'patchStudio'
    | 'balance'
    | 'tour'
    | 'lyrics'
    | 'fx'
    | 'buildSet'
    | 'packages'
    | 'palettes',
  selection?: number | {clip:number; time:number},
  initialOptic?: 'iris' | 'frost',
  timingIds?: string[],
  checkMotors = false,
  capture?: PathCapture,
) {
  const paletteIndex = typeof selection === 'object' ? selection.clip : selection;
  notLive();
  if (chase) throw Error('Stop timecode chase before editing the production.');
  if (director?.pending) throw Error('Wait for the current score to finish.');
  if (auditionPlan) return;
  const source = director;
  if (
    (task === 'tour' || task === 'rigModes' || task === 'equipment' || task === 'projection' ||
      (task === 'motion' || task === 'paths') ||
      task === 'arc' ||
      task === 'sync' ||
      task === 'marks' ||
      task === 'reference' ||
      task === 'timing' ||
      task === 'patchStudio' ||
      task === 'balance') &&
    ((source?.live && task !== 'arc') || msc || audio.loading)
  )
    throw Error('Finish loading audio, keep the live cues and stop MIDI Show Control before editing.');
  if ((task === 'palettes' || task === 'arc') && source?.live) {
    open(
      'Keep the live cues before editing',
      `<p>Director keeps listening while you decide. Keeping the current score ends Director and saves the cues heard so far as an editable timeline. You can undo this step separately from your edits.</p>
    <p>${esc(source.track || audio.title)} · ${clock(source.seconds, true)}</p>
    ${btn('close', 'X', 'Keep listening', 'Stay in Director', 'box')} ${btn(task === 'arc' ? 'arcTake' : 'palettesTake', 'Layers', 'Keep cues and edit', 'Keep cues and edit', 'primary')}`,
    );
    const take = dialog.querySelector<HTMLButtonElement>(
      task === 'arc' ? '[data-act=arcTake]' : '[data-act=palettesTake]',
    )!;
    const track = source.track;
    take.onclick = (event) => {
      event.stopPropagation();
      safe(async () => {
        if (source !== director || source.track !== track)
          throw Error('The track changed. Reopen the editor for the new track.');
        await act('aiTake');
        if (!director) await act(task);
      });
    };
    return;
  }
  const track = source?.track;
  const lock = source?.synced;
  const snapshot = source?.snapshot;
  if (snapshot) checkDirectorDraft(snapshot.cues, snapshot.duration);
  const frozen = !!source?.live && !source.synced;
  const base = snapshot
    ? validateShow({
        ...s,
        ...snapshot,
        ...savedTiming(audio, source?.map?.offset),
        bpm: clamp(source!.bpm, 40, 240),
        ...(s.timecode
          ? { timecode: scaleClock(s.timecode, snapshot.duration / s.duration, snapshot.duration) }
          : {}),
        lyrics: scaleLyrics(s.lyrics, snapshot.duration / s.duration),
        effects: scaleEffects(s.effects, snapshot.duration / s.duration),
        take: scaleTake(s.take, snapshot.duration / s.duration, snapshot.duration),
      })
    : mode === 'live'
      ? playbacks.materialize()
      : s;
  const stamp = JSON.stringify(s);
  const at = source?.seconds ?? trackTime();
  const apply = (next: Show, whole = false) => {
    notLive();
    if (history.changedElsewhere)
      throw Error('Another tab changed the saved show. Reload Studio before applying.');
    if (
      chase ||
      source !== director ||
      source?.track !== track ||
      source?.synced !== lock ||
      stamp !== JSON.stringify(s)
    )
      throw Error('The project or track changed. Reopen the editor.');
    if (whole) {
      replaceReviewed(next);
      return;
    }
    // Mixed-author editors already recorded each accepted operation in their draft.
    if (!['arc','equipment','marks','paths','balance','palettes','tour','motion','timing','sync'].includes(task)) {
      next = structuredClone(next);
      recordEdits(base, next, 'operator');
    }
    next = acceptReview(next);
    if (source) {
      if (source.map && !source.scanIssue) audio.adoptGrid(next.bpm, source.map.offset);
      audio.setLiveDuration(next.duration, source.seconds);
    }
    previous = undefined;
    solo = undefined;
    cancelLaunch();
    follow = true;
    current = cueAt(s.cues, trackTime());
    layerIndex = 0;
    selected = '';
    if (task === 'packages' || task === 'patchStudio' || task === 'rigModes' || task === 'tour') {
      stopMidi();
      looks.release(true);
      opened.clear();
    }
    switchMode(task === 'patchStudio' || task === 'rigModes' ? 'patch' : 'design');
    finishCommit(true, true);
    if (task==='equipment' || task==='projection') {
      if (history.saved) toast(task==='equipment'?'Production updated · Undo restores the previous show':'Virtual projectors saved · Simulation only');
      return;
    }
    if (history.saved && task === 'reference') {
      toast('Reference cues applied · Undo restores your previous show');
      return;
    }
    if (history.saved)
      toast(
        task === 'arc'
          ? 'Song arc applied · Undo restores your previous show'
          : task === 'sync'
            ? 'Timeline saved · Undo restores the previous show'
            : task === 'marks'
              ? 'Move in black saved · Undo restores the previous marks'
              : task === 'timing'
                ? 'Cue timing saved · Undo restores the previous fades'
                : task === 'paths'
                  ? 'Focus paths applied · Undo restores the previous movement'
                : task === 'motion'
                  ? 'Choreography saved · Undo restores the previous score'
                  : task === 'patchStudio' || task === 'rigModes'
                    ? 'Patch applied · Review before connecting. Undo restores the original rig.'
                    : task === 'balance'
                      ? 'Cue balance saved · Undo restores the previous looks'
                      : task === 'tour'
                        ? 'Rig transferred · review the patch and focus before connecting. Undo restores the source.'
                        : task === 'palettes'
                          ? 'Saved palettes with Director cues'
                          : task === 'lyrics'
                            ? 'Lyrics and accents saved · Undo restores the previous show'
                          : task === 'fx'
                            ? 'Effects timeline saved · preview only'
                            : task === 'buildSet'
                              ? 'Set saved'
                              : 'Package imported · review the patch before connecting',
      );
  };
  if (task==='rigModes') {
    if (audio.seekable) audio.pause();
    return import('./rigModesPanel').then(({openRigModes})=>{
      if (dialog.open || stamp!==JSON.stringify(s) || director!==source || locked())
        throw Error('Reopen Touring modes on the current show.');
      openRigModes(base,next=>apply(next));
    });
  }
  if (task==='equipment' || task==='projection'){
    if (audio.seekable) audio.pause();
    const check=()=>{ if (stamp!==JSON.stringify(s)||director!==source||dialog.open) throw Error('Reopen the editor on the current show.'); };
    if(task==='projection')return import('./projectionPanel').then(({openProjection})=>{
      check();
      openProjection(base,(design,effects)=>{
        const next={...base,effects};
        if (design) next.projection=design;
        else delete next.projection;
        apply(next);
      });
    });
    return import('./equipmentPanel').then(({openEquipment})=>{
      check();
      const draft = snapshot && JSON.stringify(snapshot.cues);
      openEquipment(base, source ? cueAt(base.cues, at) : current, selected, next => {
        if (source && (source.pending || draft !== JSON.stringify(source.snapshot.cues)))
          throw Error('The Director score changed. Reopen Equipment to review the latest draft.');
        apply(next);
      }, {
        music:exchangeMusic(base), buffer:audio.fileBuffer, listen:()=>audio.fileBuffer, recording:audio.recordingHash === recordingHash, moments:source?.map?.moments??(audio.recordingHash===recordingHash?recordingMap().moments:undefined),
        demo: audio.source==='demo'&&!audio.silentClock,
        bpm:audio.manualTempo&&audio.bpm?audio.bpm:base.bpm,
      }, paletteIndex === 2 ? 'review' : paletteIndex === 1, source ? s : undefined,
      source || mode === 'live' ? undefined : (i, layer, time) => {
        notLive();
        if (director || chase || msc || history.changedElsewhere || stamp !== JSON.stringify(s) ||
            !s.cues[i]?.layers[layer])
          throw Error('The production changed. Reopen Rig fit to select the current layer.');
        if (audio.seekable) playAt(time);
        previous = solo = undefined;
        cancelLaunch();
        current = i;
        follow = false;
        selected = '';
        layerIndex = layer;
        scene.view = 'stage';
        switchMode('design');
        workspace.reveal('right');
        dirty = true;
      });
    });
  }
  if (task === 'palettes') {
    const idx = source ? cueAt(base.cues, at) : current;
    const initial = paletteIndex === undefined ? undefined : base.library?.[paletteIndex]?.id;
    previewDesk(
      openLibrary(
        base,
        idx,
        source ? leadIndex(base.cues[idx]) : layerIndex,
        initial,
        (next, j, layer, slot) => {
          if (source) {
            apply(next);
            return;
          }
          notLive();
          if (chase || history.changedElsewhere || stamp !== JSON.stringify(s))
            throw Error('The project changed. Reopen the palette library.');
          acceptReview(next);
          previous = undefined;
          cancelLaunch();
          solo = undefined;
          selected = '';
          follow = false;
          current = j;
          layerIndex = slot ? 0 : layer;
          if (slot) playbacks.focusSlot(slot);
          switchMode(slot ? 'live' : 'design');
          finishCommit(true, false);
          if (history.saved) toast('Palettes applied · Undo restores all links and looks.');
        },
      ),
    );
    return;
  }
  if (
    task === 'tour' ||
    (task === 'motion' || task === 'paths') ||
    task === 'arc' ||
    task === 'sync' ||
    task === 'marks' ||
    task === 'reference' ||
    task === 'timing' ||
    task === 'patchStudio' ||
    task === 'balance'
  ) {
    if (audio.seekable) audio.pause();
    if (task === 'patchStudio') return openPatchStudio(base, (next) => apply(next));
    const trackSettings = {
      buffer: audio.fileBuffer,
      peaks: audio.peaks,
      bpm: audio.manualTempo && audio.bpm ? audio.bpm : base.bpm,
      offset: source?.map?.offset ?? audio.gridOffset,
      sensitivity: audio.sensitivity,
      title: audio.title,
    };
    const index = source ? cueAt(base.cues, at) : current;
    if (task === 'arc') {
      return previewDesk(
        openArc(
          base,
          index,
          (next, position) => {
            apply(next);
            if (!audio.playing && audio.seekable) {
              playAt(Math.min(next.duration, position));
              audio.pause();
              current = cueAt(next.cues, position);
              layerIndex = 0;
              render();
            }
          },
          {
            ...trackSettings,
            example: paletteIndex !== undefined,
            demo: audio.source === 'demo' && !audio.silentClock,
            moments: source?.map?.moments,
            director: !!source,
            brief: source?.brief ?? '',
          },
        ),
      );
    }
    if (task === 'sync') {
      return previewDesk(
        openSync(
          base,
          index,
          (next, position) => {
            apply(next);
            if (!audio.playing && audio.seekable) {
              playAt(Math.min(next.duration, position));
              audio.pause();
              current = cueAt(next.cues, position);
              layerIndex = 0;
              render();
            }
          },
          {
            ...trackSettings,
            example: paletteIndex !== undefined,
            demo: audio.source === 'demo' && !audio.silentClock,
            grid: songGrid(base, audio),
          },
        ),
      );
    }
    if (task === 'timing' || task === 'marks' || task === 'reference') {
      const before = selected,
        previousLayer = layerIndex;
      const ids = new Set(timingIds);
      const targets = timingIds && base.fixtures.flatMap((f, i) => (ids.has(f.id) ? [i] : []));
      if (targets && !targets.length) throw Error('Select a layer with fixtures or choose a fixture first.');
      const selectedIndex = paletteIndex !== undefined && base.cues[paletteIndex] ? paletteIndex : index;
      const save = (next: Show, i: number) => {
        apply(next);
        if (!audio.playing && audio.seekable) {
          playAt(next.cues[i].time);
          audio.pause();
          current = i;
          layerIndex = targets && i === selectedIndex ? previousLayer : 0;
          if (targets && before) selected = before;
          render();
        }
      };
      if (task === 'reference') return previewDesk(openReferenceStudio(base, selectedIndex, save, {
        ...trackSettings,
        demo: audio.source === 'demo' && !audio.silentClock,
        grid: songGrid(base, audio),
        manualTempo: audio.manualTempo,
        map: source?.scanIssue ? undefined : source?.map,
        bins: audio.playerTrack?.bins,
      }, film, { settings: scene.gpu.settings, change: (room) => graphics.change('room', room, true) },
      motorExample && paletteIndex !== undefined ? 'travel' : 'look'));
      if (task === 'marks') return previewDesk(openMarks(base, selectedIndex, save, trackSettings, targets));
      return previewDesk(
        openTiming(
          base,
          selectedIndex,
          save,
          { ...trackSettings, signal: rehearsalMusic(base, audio, !!source?.live && !source.synced),
            measuredBuffer: audio.recordingHash === recordingHash ? audio.fileBuffer : undefined },
          checkMotors ? 'travel' : targets ?? (individualExample || (base.cues[selectedIndex].transition?.parts ? 'parts' : false)),
        ),
      );
    }
    if (task === 'paths') {
      const target = paletteIndex !== undefined && base.cues[paletteIndex] ? paletteIndex : index;
      return previewDesk(
        openPaths(base, target, source ? undefined : layerIndex, (next, i, j) => {
          apply(next);
          if (!audio.playing && audio.seekable) {
            playAt(next.cues[i].time);
            audio.pause();
            current = i;
            layerIndex = j;
            render();
          }
        }, { ...trackSettings, demo: audio.source === 'demo' && !audio.silentClock }, capture,
        pathExample && !restoredPathExample && paletteIndex !== undefined && !capture),
      );
    }
    if (task === 'motion') {
      const selectedIndex = paletteIndex !== undefined && base.cues[paletteIndex] ? paletteIndex : index;
      return previewDesk(
        openChoreography(
          base,
          selectedIndex,
          source || paletteIndex !== undefined ? undefined : layerIndex,
          (next, i, j) => {
            apply(next);
            if (!audio.playing && audio.seekable) {
              playAt(next.cues[i].time);
              audio.pause();
              current = i;
              layerIndex = j;
              render();
            }
          },
          trackSettings,
          initialOptic,
        ),
      );
    }
    if (task === 'tour') previewDesk(openTour(base, index, (next) => apply(next), trackSettings));
    else {
      const ref =
        balanceExample && base.name === 'Nightfall · Stage balance' ? balanceReference() : undefined;
      const reference =
        ref &&
        base.duration === ref.duration &&
        base.cues.length === ref.cues.length &&
        base.cues.every((c, i) => c.name === ref.cues[i].name && c.time === ref.cues[i].time) &&
        (base.executors ?? []).every((x) =>
          ref.executors?.some((e) => e.slot === x.slot && e.steps.length === x.steps.length),
        )
          ? ref
          : undefined;
      previewDesk(
        openBalance(
          base,
          {
            cue:
              paletteIndex !== undefined &&
              (reference || (stackRig === 'strip120' && base.cues[paletteIndex]))
                ? paletteIndex
                : index,
          },
          (next) => apply(next),
          trackSettings,
          { reference },
        ),
      );
    }
    return;
  }
  if (task === 'lyrics' && (!audio.seekable || audio.loading || source?.live || msc || stack))
    throw Error('Stop the cue stack and live inputs, then choose recorded music or a show clock for lyrics.');
  if (task === 'packages') return openPackages(base, source ? cueAt(base.cues, at) : current, apply);
  graphics.close();
  delete root.dataset.drawer;
  const { view, yaw, elevation, zoom, plan } = scene;
  originalCamera = { view, yaw, elevation, zoom, plan, house:scene.house };
  const close = () => {
    auditionPlan = undefined;
    rehearsal = undefined;
    Object.assign(scene, originalCamera);
    scene.prepare(s.fixtures);
    stageViews();
    transport();
    dirty = true;
  };
  if (task === 'lyrics') {
    auditionPlan = openLyrics(base, at, audio, apply, close);
  } else if (task === 'fx') {
    auditionPlan = openFxPanel(base, at, audio, source?.map, apply, close, frozen, paletteIndex,
      typeof selection === 'object' ? selection.time : undefined);
  } else {
    const initialAt = at;
    let preview = base,
      angle = '0';
    auditionPlan = (_now, relative) => {
      const at = clamp(frozen ? initialAt : relative * preview.duration, 0, preview.duration - 0.000001);
      return {
        show: preview,
        at,
        index: cueAt(preview.cues, at),
        fixture: -1,
        camera: angle,
        running: !frozen && audio.playing,
      };
    };
    try {
      openSetEditor(
        base,
        (draft, camera) => {
          preview = draft;
          angle =
            camera === 'current' && view === 'stage'
              ? 'current'
              : camera && camera !== 'current'
                ? camera
                : '0';
        },
        apply,
        close,
        view === 'stage' ? { yaw, elevation, zoom, house:scene.house } : undefined,
        !positionExample,
      );
    } catch (e) {
      close();
      throw e;
    }
  }
}
async function wallEditor(shot?:number, incoming?:File) {
  const check=()=>{
    if (director) throw Error('Choose Design to leave Show Director before editing the wall.');
    notLive();
    if (run || stack || deskInput.active || playbacks.running || chase || msc || calls.recording ||
      audio.loading || auditionPlan || media.active || wallReceiver.live)
      throw Error('Finish the current control session and clear any video preview before editing the wall.');
  };
  check();
  const base=s, stamp=JSON.stringify(base);
  const {openWallDesk, offlineWall}=await import('./wallDesk');
  check();
  if (dialog.open || s!==base || stamp!==JSON.stringify(s)) return;
  const verify=()=>{
    notLive();
    if (history.changedElsewhere || s!==base || stamp!==JSON.stringify(s) || run || stack || director ||
      deskInput.active || playbacks.running || chase || msc || calls.recording || media.active || wallReceiver.live)
      throw Error('The show or transport changed. Reopen Video wall before applying.');
  };
  const save=(next:Show, at?:number)=>{
    verify();
    acceptReview(next);
    graphics.clearPreview();
    previous=undefined;
    if (at!==undefined) {
      cancelLaunch();
      solo=undefined;
      selected='';
      if(audio.seekable) playAt(at);
      current=cueAt(s.cues,at);
      layerIndex=0;
      follow=true;
    }
    finishCommit(true, false);
    if (history.saved) toast((next.wallScore ? 'Wall track saved' : 'Wall track removed')+' · Undo restores the previous show.');
  };
  const picked=audio.pickedFile && reference(audio.pickedFile).sha256;
  const source=!base.beatSha256 && picked && Math.abs(audio.duration-base.duration)<.01
    ? {...base,beatSha256:picked,beatOffset:base.beatOffset ?? audio.gridOffset ?? 0} : base;
  if (!source.beatSha256 || (source.wallScore && !linkedWall(source)))
    return offlineWall(base,save);
  graphics.close();
  if(audio.seekable) audio.pause();
  cancelLaunch();
  const at=follow ? trackTime() : cue().time;
  const matching=source.beatSha256===audio.recordingHash || matchesRecording(source,audio);
  previewDesk(openWallDesk(source,{
    render:wallAt=>void exchangeFiles({wallAt}).catch(error=>toast(String(error))),
    at, shot, incoming, verify, save, attach:source!==base,
    temporary:graphics.canEditWall() ? graphics.wallEdit : undefined,
    muted:graphics.wall==='off' || blackout, buffer:()=>matching ? audio.fileBuffer : undefined,
    peaks:matching ? audio.peaks : undefined, sensitivity:audio.sensitivity,
  }));
}
function assist(guide = false, incomingStep?: string, explain: boolean | URLSearchParams = false) {
  notLive();
  if (chase) throw Error('Stop timecode chase to rehearse edits.');
  if (director?.pending) throw Error('Wait for the current score to finish.');
  if (auditionPlan) return;
  graphics.close();
  const source = director;
  const track = source?.track;
  const lock = source?.synced;
  const snapshot = source?.snapshot;
  if (snapshot) checkDirectorDraft(snapshot.cues, snapshot.duration);
  const show = snapshot
    ? validateShow({
        ...s,
        cues: snapshot.cues,
        ...savedTiming(audio, source?.map?.offset),
        ...(s.timecode
          ? { timecode: scaleClock(s.timecode, snapshot.duration / s.duration, snapshot.duration) }
          : {}),
        lyrics: scaleLyrics(s.lyrics, snapshot.duration / s.duration),
        effects: scaleEffects(s.effects, snapshot.duration / s.duration),
        take: scaleTake(s.take, snapshot.duration / s.duration, snapshot.duration),
        duration: snapshot.duration,
        bpm: clamp(source!.bpm, 40, 240),
      })
    : mode === 'live'
      ? playbacks.materialize()
      : s;
  const index = source ? cueAt(show.cues, source.seconds) : current;
  const ref = source
    ? Math.max(
        0,
        show.cues[index].layers.findIndex((l) => /^(Lead|Gather) ·/.test(l.name)),
      )
    : layerIndex;
  const stamp = JSON.stringify(s);
  const pos = { cue: index, layer: ref, fixture: s.fixtures.findIndex((f) => f.id === selected) };
  const { view, yaw, elevation, zoom, plan: top } = scene;
  originalCamera = { view, yaw, elevation, zoom, plan: top, house:scene.house };
  delete root.dataset.drawer;
  // Director swaps maps after analysis, but marking a live section replaces
  // just the moments array. Keep the preview frozen in both cases.
  const scoreMap = source?.map;
  const scoreMoments = scoreMap?.moments;
  const sameAnalysis = () => source?.map === scoreMap && source?.map?.moments === scoreMoments;
  const music = exchangeMusic(show, !!source?.live);
  const preview = new AbortController();
  const recording = recordedWall(show, show, rehearsalMusic(show, audio, !!source?.live).audio)
    ? assistantRecording(show, music, preview.signal, () => toast('Recording analysis unavailable. Relink the song to preview its wall response.'))
    : undefined;
  const assistant = openAssistant({
    show,
    outputGuide: guide && !loadedProject,
    sourceCurrent: () => !history.changedElsewhere && !chase && source === director &&
      source?.track === track && source?.synced === lock && sameAnalysis() && stamp === JSON.stringify(s),
    incomingStep,
    explainAt: explain instanceof URLSearchParams && explain.has('at') ? Number(explain.get('at')) :
      explain ? (source?.seconds ?? (follow ? trackTime() : cue().time)) : undefined,
    inspectSelection: explain instanceof URLSearchParams ? {
      fixture:Number(explain.get('fixture')), cell:Number(explain.get('cell')), attr:explain.get('attr')??'',
    } : undefined,
    projectKey,
    factory: !!example && !loadedProject && !history.undoable && show === s,
    pos,
    map: scoreMap && structuredClone(scoreMap),
    isDirector: !!source,
    music: recording?.music ?? music,
    frozen: !!source?.live && !source.synced,
    input:
      source?.live && !source.synced
        ? 'Live snapshot through ' + clock(show.duration, true) + '. Apply keeps only this recorded interval.'
        : recording
          ? 'Loops and stills use recording analysis at the preview position. ' +
            (audio.playerTrack?.bins ? 'Relink the song to hear it.' : 'Follow returns to the song clock.')
          : show.beatSha256 && show.beatSha256 !== recordingHash && !source?.live
            ? 'Relink the matching recording for music response. The wall follows its timeline without audio.'
            : audio.recordingHash === recordingHash && demoTrack(show) === 'recording'
              ? 'Nightfall uses the recorded beat and instrument levels at the preview position. Follow returns to the song clock.'
              : audio.source === 'demo'
                ? 'Demo cues use their own beat and energy. The song transport stays in place.'
                : 'Loop uses the current audio input. Choose Follow to synchronize with playback.',
    close() {
      preview.abort();
      auditionPlan = undefined;
      rehearsal = undefined;
      Object.assign(scene, originalCamera);
      scene.prepare(s.fixtures);
      stageViews();
      dirty = true;
    },
    apply(plan, position) {
      notLive();
      if (history.changedElsewhere)
        throw Error('Another tab changed the saved show. Save your steps and reload Studio before applying.');
      if (
        chase ||
        source !== director ||
        source?.track !== track ||
        source?.synced !== lock ||
        !sameAnalysis() ||
        stamp !== JSON.stringify(s)
      )
        throw Error('The project changed during review. Reopen the assistant to use the current show.');
      const next = acceptReview(plan.show);
      if (source) {
        if (!plan.replaces && source.map && !source.scanIssue) audio.adoptGrid(next.bpm, source.map.offset);
        audio.setLiveDuration(next.duration, source.seconds);
      }
      if (plan.changes.some(change=>change.type==='wall')) graphics.clearPreview();
      if (plan.replaces) {
        resetScene();
        originalCamera = { view: 'stage', yaw: 0, elevation: 7, zoom: 1, plan: false, house:undefined };
      }
      if ((next.bpm !== show.bpm || plan.replaces) && !restoreSongGrid(next, audio))
        audio.setBpm(audio.source === 'file' && next.beatSha256 ? 0 : next.bpm);
      previous = undefined;
      follow = false;
      cancelLaunch();
      solo = undefined;
      current = position.cue;
      layerIndex = position.layer;
      selected = s.fixtures[position.fixture]?.id ?? '';
      const wallTime=plan.steps.findLast(step=>/^wall\s/i.test(step.line))?.previewTime;
      if (wallTime!==undefined && plan.steps.every(step=>/^wall\s/i.test(step.line)) && audio.seekable) {
        audio.pause();
        selected='';
        current=cueAt(s.cues,wallTime);
        layerIndex=0;
        playAt(wallTime);
        follow=true;
      }
      if (selected) opened.add(s.fixtures[position.fixture].group);
      const programmed = plan.steps.findLast((step) => step.executor)?.executor;
      if (programmed) {
        playbacks.focusSlot(programmed);
        switchMode('live');
      } else switchMode('design');
      finishCommit(true, true);
      toast(
        'Applied ' +
          plan.steps.length +
          ' step' +
          (plan.steps.length === 1 ? '' : 's') +
          (follow ? ' · Following ' : ' · Holding ') +
          cue().name +
          '. Undo restores the saved show.',
        4800,
      );
      return true;
    },
  });
  auditionPlan = (now, track) => {
    const frame = assistant(now, track);
    // An inspected frame owns its original detector history. A point seek
    // would overwrite that history even if the timeline time is identical.
    if (!frame.inspectedFrame && !source?.live && frame.show.beatSha256 && frame.show.beatSha256 !== recordingHash)
      frame.music = recording?.sample(frame.show, frame.at) ?? EMPTY_AUDIO_ANALYSIS;
    return frame;
  };
}

let comparison: Cue | undefined;
function refine() {
  notLive();
  if (chase) throw Error('Stop timecode chase before auditioning edits.');
  if (director?.pending) throw Error('Wait for the current score to finish.');
  const snapshot = director?.snapshot;
  if (snapshot) checkDirectorDraft(snapshot.cues, snapshot.duration);
  const stamp = JSON.stringify(s), source = director, track = source?.track;
  const cues = snapshot?.cues ?? s.cues;
  if (!cues.length) throw Error('Wait for the first cue.');
  const index = director ? cueAt(cues, director.seconds) : current;
  const layer = director
    ? Math.max(
        0,
        cues[index].layers.findIndex((l) => /^(Lead|Gather) ·/.test(l.name)),
      )
    : layerIndex;
  if (mode === 'cues' || mode === 'patch') switchMode('design');
  if (!director && mode !== 'design') throw Error('Return to Design in Preview to refine cues.');
  delete root.dataset.drawer;
  reviewEdits(
    cues,
    s.fixtures,
    index,
    layer,
    (c) => {
      comparison = c;
      dirty = true;
    },
    (next, idx, j, author) => {
      notLive();
      if (history.changedElsewhere || director !== source || track !== director?.track || JSON.stringify(s) !== stamp)
        throw Error('The project changed. Reopen Refine before applying.');
      const duration = snapshot?.duration ?? s.duration;
      const bpm = director ? clamp(director.bpm, 40, 240) : s.bpm;
      next = structuredClone(next);
      detachEdits({ cues: next, library: s.library });
      recordEdits({cues}, {cues:next}, author);
      if (author === 'assistant') guardProgram({cues,fixtures:s.fixtures},{cues:next});
      acceptReview({
        ...s,
        cues: next,
        ...(director ? savedTiming(audio, director.map?.offset) : {}),
        duration,
        bpm,
        ...(s.timecode ? { timecode: scaleClock(s.timecode, duration / s.duration, duration) } : {}),
        lyrics: scaleLyrics(s.lyrics, duration / s.duration),
        effects: scaleEffects(s.effects, duration / s.duration),
        take: scaleTake(s.take, duration / s.duration, duration),
      });
      if (director) {
        if (director.map && !director.scanIssue) audio.adoptGrid(bpm, director.map.offset);
        audio.setLiveDuration(duration, director.seconds);
        endDirection();
      }
      follow = false;
      previous = undefined;
      current = idx;
      layerIndex = j;
      selected = '';
      switchMode('design');
      finishCommit(true, false);
      toast('Edits applied · Holding ' + cue().name + '. Follow resumes the timeline. Ctrl+Z to undo.', 5100);
    },
  );
}
let setList: SetList | undefined,
  setIndex = 0,
  setOpening = false;
let setStorageUnavailable = false;
let resumeProject: (() => void) | undefined;
const setKey = projectKey + '-running-order';
function exampleSet() {
  const original = boot(true);
  const create = (key: 'copper' | 'glacial') => {
    const show = buildPlan(original, { cue: 5, layer: 0, fixture: -1 }, nightfallStudies[key].steps).show;
    const item = createSetItem(show, 'demo');
    item.name = nightfallStudies[key].title;
    return item;
  };
  // All three numbers share one patch. Music is generated locally for the two arrangements.

  const a = create('copper'),
    b = create('glacial');
  a.notes = 'Opening · amber fans on the first drop. Hold the final look for applause.';
  b.notes = 'Finale · watch for the suspension before the full spectrum release.';
  original.cues = [original.cues[0], original.cues[7], original.cues[8]].map((c, i) => ({
    ...c,
    time: i * 6,
    fade: i ? 2 : 0,
  }));

  original.name = 'Interlude';
  original.duration = 18;
  original.effects = [];
  original.take = [];
  const middle = createSetItem(original, 'clock');
  middle.notes = 'Artist crosses to the vocal mark. The next number starts automatically.';
  middle.end = 'next';
  return { ...emptySet(), name: 'Nightfall · Live set', items: [a, middle, b] };
}
function captureStudio() {
  const source = audio.pickedFile ? 'file' : audio.source === 'demo' && !audio.silentClock ? 'demo' : 'clock';
  const item = createSetItem(s, source);
  if (audio.pickedFile) {
    item.file = reference(audio.pickedFile);
    filesForSet.set(fileKey(item.file), audio.pickedFile);
    item.offset = audio.gridOffset;
  }
  return item;
}
function setEditable() {
  notLive();
  if (run || chase || playbacks.running || audio.loading || director || media.active)
    throw Error(
      'Finish the current playback, video, Director session or timecode chase before opening the set list.',
    );
}
async function editList() {
  if (run || setOpening || auditionPlan) return;
  setEditable();
  setOpening = true;
  try {
    if (!setList) {
      try {
        setList = await readSet(setKey);
      } catch {
        setStorageUnavailable = true;
      }
      if (!setList)
        setList = setExample ? exampleSet() : { ...emptySet(), name: 'My set', items: [captureStudio()] };
    }
    if (dialog.open || auditionPlan) return;
    setEditable();
    const base = s;
    const play = audio.playing && audio.seekable;
    const pausedAudio = audio;
    if (play) audio.pause();
    previewDesk(
      openSetlist(
        {
          key: setStorageUnavailable ? undefined : setKey,
          base,
          current: captureStudio,
          save: (list, i) => {
            setList = list;
            setIndex = i;
          },
          start: (list, i, player, live, replayTakes) => {
            setEditable();
            if (s !== base || audio !== pausedAudio) throw Error('The project changed. Reopen the set list.');
            setList = list;
            setIndex = i;
            if (live) startRun(list, i, player, replayTakes);
            else {
              pausedAudio.dispose();
              audio = player;
              const editShow = structuredClone(list.items[i].show);
              if (player.pickedFile) {
                editShow.beatOffset = list.items[i].offset;
                editShow.beatSha256 = reference(player.pickedFile).sha256;
              }
              replace(editShow);
              toast('Opened in Design · use Replace with Studio show to update the set.');
            }
          },
        },
        setList,
        setIndex,
      ),
    );
    dialog.addEventListener(
      'close',
      () => {
        if (play && audio === pausedAudio && !run) void audio.play();
      },
      { once: true },
    );
  } finally {
    setOpening = false;
  }
}
function startRun(list: SetList, index: number, player: StudioAudio, replayTakes = false) {
  const project = { audio, s, mode, current, selected, layerIndex, follow, solo, expanded };
  const report = (msg: unknown) => toast(msg, 5600);
  let first = true;
  const session = new SetRun(list, index, player, {
    replayTakes,
    warn: report,
    draw: () => {
      if (run === session) header();
    },
    canGo: (it, automatic) => {
      if (chase || msc) return 'Stop timecode or Show Control before changing songs.';
      if (run !== session || connecting || dialog.open || playbacks.rehearsing || deskInput.active)
        return 'Song held. Finish the current operation before GO.';
      if (automatic && (!follow || queued || blackout || document.hidden))
        return 'Song held · press GO song to advance.';
      if (connection && (session.issue || patch.layoutKey !== buildPatch(it.show.fixtures).layoutKey))
        return 'Patch changed. Disconnect output before changing songs.';
      return '';
    },
    install: (show, player) => {
      const old = s;
      const sameRig = !first && !session.issue;
      if (sameRig) {
        show.master = old.master;
        show.levels = { ...old.levels };
      }
      first = false;
      trim = undefined;
      exitStack();
      playbacks.leave();
      looks.release(true);
      cancelLaunch();
      audio = player;
      s = show;
      mode = 'live';
      previous = solo = undefined;
      current = layerIndex = 0;
      selected = '';
      follow = true;
      setIndex = session.index;
      refreshPatch(sameRig);
      render();
    },
  });
  resumeProject = () => {
    notLive();
    stopMidi();
    session.dispose();
    exitStack();
    run = undefined;
    resumeProject = undefined;
    playbacks.leave();
    looks.release(true);
    cancelLaunch();
    audio = project.audio;
    s = project.s;
    mode = project.mode;
    current = project.current;
    selected = project.selected;
    layerIndex = project.layerIndex;
    follow = project.follow;
    solo = project.solo;
    expanded = project.expanded;
    previous = undefined;
    delete root.dataset.drawer;
    refreshPatch();
    render();
    toast('Set closed · working project restored.');
  };
  project.audio.pause();
  stopMidi();
  run = session;
  expanded = false;
  delete root.dataset.drawer;
  session.start();
  if (session.issue) report(session.issue + ' Set limited to Preview.');
}
const runActions = new Set(
  'stackStart stackLocate stackHold stackFinish stackLoad stackExit stackLooks stackRate stackPause runGo runExit black outputs routes connect verifiedConnect usbReview verifiedUsb disconnect close follow back next go cue play muteAudio camera toggleCaption seats angle fog view plan resetCamera expand graphics previewReset bench benchSave help monitor playbackToggle stopMidi ltc midi playbackMidi listen chase locate msc left right closePanels launch solo resetLevels buskColor releaseLook releaseAll preflight'.split(
    ' ',
  ),
);
// Search is a design aid. Never move the playhead or change workspaces on a running desk.
function canInspectShow() {
  return !(locked() || stack || run || director || mode === 'live' || chase || msc || signals ||
    calls.recording || playbacks.running || auditionPlan || audio.loading || !audio.seekable || queued || midiDevices.size);
}
async function openPlaybackMonitor(rehearsal?: { time: number; universe: number; check: () => void }) {
  const check = () => {
    notLive();
    rehearsal?.check();
    if (run || stack || chase || msc || director || playbacks.running || auditionPlan || calls.recording ||
        queued || rehearsalRoom?.active || signals || manualDesk.values || followSpot || media.active ||
        midiDevices.size || audio.loading || !audio.seekable || audio.streaming)
      throw Error('Release live inputs, programmer values and other playback before opening the monitor.');
  };
  check();
  const { openWorkerDesk } = await import('./workerDesk');
  check();
  if (dialog.open) return;
  const { view, plan } = scene;
  const snapshot = structuredClone(mode === 'live' ? playbacks.materialize() : s);
  audio.pause();
  workerDeskOpen = true;
  scene.view = 'stage';
  scene.plan = false;
  const finish = () => {
    workerDeskOpen = false;
    Object.assign(scene, { view, plan });
    dirty = true;
    render();
  };
  try {
    openWorkerDesk(snapshot, audio, outputOptions.bridgeUrl, reviewedRoutes, (frame, status, now) => {
      if (!status.blackout && status.mode === 'timeline' && graphics.wall !== 'off' &&
        (graphics.hasWall() || linkedWall(snapshot)))
        demoWall.attach(snapshot, status.time, graphics.wall === 'full', graphics.wallEdit, frame);
      try {
        scene.render(demoWall.renderShow(snapshot), frame, '', status.blackout, now);
      } finally {
        demoWall.detach();
      }
    }, finish, rehearsal && { time: rehearsal.time, universe: rehearsal.universe });
  } catch (error) {
    finish();
    throw error;
  }
}
async function act(action: string, reviewed?: Director) {
  if (workerDeskOpen) return;
  const [a, v] = action.split(':'),
    i = Number(v);
  if (run && a === 'runExit') {
    if (locked()) throw Error('Disconnect output before exiting this set.');
    return resumeProject?.();
  }
  if (run && a === 'runGo') return run.go();
  if (run && !runActions.has(a)) throw Error('Exit the set to edit the project.');
  if (stack) {
    if (
      [
        'stackRecord',
        'stackReview',
        'stackLocate',
        'stackHold',
        'stackLoad',
        'stackFinish',
        'stackExit',
        'stackLooks',
        'stackRate',
        'stackPause',
        'next',
        'back',
        'go',
        'cue',
      ].includes(a)
    )
      return callStack(a === 'cue' ? 'stackLoad' : a, v === undefined ? undefined : i);
    if (
      ['chase', 'locate', 'msc', 'ltc'].includes(a) ||
      (!runActions.has(a) &&
        ![
          'design',
          'conduct',
          'cues',
          'patch',
          'live',
          'stackDemo',
          'stackEdit',
          'source',
          'openBridge',
          'bridgeAudio',
          'loadAudio',
          'tempo',
          'tap',
          'tempoAuto',
          'applyTempo',
          'save',
          'project',
          'files',
          'cueCsv',
          'loop',
        ].includes(a))
    )
      throw Error('Exit Cue stack with × before changing the show, audio source or sync mode.');
  }
  if (playbacks.rehearsing) {
    const controls = [
      'black',
      'fog',
      'camera',
      'toggleCaption',
      'seats',
      'view',
      'plan',
      'resetCamera',
      'angle',
      'expand',
      'right',
      'left',
      'closePanels',
      'close',
      'play',
      'muteAudio',
      'loop',
      'monitor',
      'stopMidi',
    ];
    if (playbacks.recording)
      controls.push('go', 'next', 'back', 'follow', 'hold', 'releaseAll', 'releaseLook', 'buskColor');
    if (!controls.includes(a))
      throw Error(
        playbacks.recording
          ? 'Stop recording before changing shows, modes or inputs.'
          : 'Stop replay or press Esc before changing the show.',
      );
  }
  if (
    deskInput.active &&
    !['stopConsole', 'camera', 'angle', 'view', 'plan', 'fog', 'resetCamera', 'black', 'close'].includes(a)
  )
    return;
  if (
    [
      'tour',
      'independent',
      'workerDesk',
      'showFiles',
      'reviseMvr',
      'cadPractice',
      'compareMvr',
      'rehearsalRoom',
      'exchange',
      'models',
      'changes',
      'circuits',
      'coverage',
      'rigLab',
      'audience',
      'rigModes',
      'equipment',
      'projection',
      'patchStudio',
      'motion',
      'arc',
      'sync',
      'ltc',
      'timing',
      'motorAudit',
      'followSpot',
      'paths',
      'marks',
      'reference',
      'balance',
      'stackEdit',
      'setlist',
      'lyrics',
      'fx',
      'packages',
      'buildSet',
      'assist',
      'explainOutput',
      'palettes',
      'programmer',
      'tracking',
      'programSources',
      'wallTrack',
      'refine',
    ].includes(a) &&
    dialog.open
  ) {
    await new Promise<void>((resolve) => {
      dialog.addEventListener('close', () => resolve(), { once: true });
      dialog.close();
    });
  }
  const role = v as StageGroupRole;
  const f = selectedFixture();
  if (
    dialog.open &&
    ![
      'aiTake',
      'hearMoment',
      'applyProfile',
      'resizeSlots',
      'readProfile',
      'saveProfile',
      'verifiedConnect',
      'verifiedUsb',
      'aimApply',
      'motorApply',
      'motorClear',
      'motorZoomClear',
      'applyMask',
      'createFixtures',
      'createLayer',
      'create',
      'applyTempo',
      'applyFind',
      'applyDirector',
      'openBridge',
      'repatch',
      'black',
      'connect',
      'listen',
      'playbackMidi',
      'locate',
      'msc',
      'chase',
    ].includes(a)
  )
    dialog.close();
  if (director) {
    const route = directorHandoff(action);
    if (route) {
      if ((a === 'undo' && !history.undoable) || (a === 'redo' && !history.redoable)) return;
      if (audio.loading && route.kind !== 'export')
        throw Error('Wait for the new audio input to finish opening or cancel the input request.');
      const tab = ['design', 'patch', 'cues', 'live'].includes(a);
      if (!tab && route.kind !== 'export' && route.kind !== 'input') notLive();
      if (reviewed !== director && (director.hasDraft || (route.kind === 'export' && director.ready)))
        return reviewDirectorExit(director, action, route);
      // File tools, programming and playback operate on the stored show.
      // Keep the Director alive while choosing a replacement song or template.
      if (!tab && route.kind === 'continue') switchMode('design');
    }
  }
  switch (a) {
    case 'stackStart':
      return startStack();
    case 'stackEdit':
      return editStack(v === undefined ? current : i);
    case 'stackDemo':
      if (locked()) throw Error('Disconnect output before opening a demonstration.');
      if (['strip', 'festival', 'sandstone'].includes(v))
        return location.assign('./?show=stack' + (v === 'sandstone' ? '' : '&rig=' + v));
      return open(
        'Curtain call',
        `<p>Rehearse 20 cues in the two-minute Synth study. Each rig has its own autosave. Choose GO + play to start.</p>
      <div class="cs-demos">${btn('stackDemo:strip', 'Waves', 'Home · 120 LED strip', 'Single addressable strip', 'box')}
      ${btn('stackDemo:sandstone', 'Spotlight', 'Canyon · 88 fixtures', 'Sandstone amphitheatre', 'box')}
      ${btn('stackDemo:festival', 'Radio', 'Festival · 400 fixtures', 'Touring rig', 'box')}</div>`,
      );
    case 'setlist':
      return editList();
    case 'setDemo':
      return location.assign('./?show=setlist&at=45.3');
    case 'palettes':
      return editProduction('palettes', v ? i : undefined);
    case 'stopSpin':
    case 'inheritSpin':
      if (deskInput.active || (v !== 'panSpin' && v !== 'tiltSpin')) return;
      hold();
      panel.setSpin(active(), v, a === 'stopSpin' ? 0 : 'inherit');
      commit();
      return;
    case 'clearMark':
      hold();
      unlinkLayer(active(), 'point');
      delete active().point;
      commit();
      return;
    case 'playbackToggle':
      return playbacks.toggle();
    case 'close':
      return;
    case 'frameDemo':
      notLive();
      return location.assign('./?show=framing&at=18&edit=1');
    case 'beamDemo':
      notLive();
      return location.assign('./?show=beams&at=38');
    case 'motionDemo':
    case 'stripMotionDemo':
      notLive();
      return location.assign('./?show=motion&cue=9' + (a === 'stripMotionDemo' ? '&rig=strip' : ''));
    case 'routesDemo':
      notLive();
      return location.assign('./?show=routes');
    case 'tourDemo':
      notLive();
      return location.assign('./?show=tour');
    case 'arcDemo':
      notLive();
      return location.assign('./?show=arc&cue=9');
    case 'arc':
      return editProduction('arc');
    case 'syncDemo':
      notLive();
      return location.assign('./?show=sync&cue=9');
    case 'clockDemo':
      notLive();
      return location.assign('./?show=clock');
    case 'sync':
      return editProduction('sync');
    case 'travelDemo':
      notLive();
      return location.assign('./?show=travel');
    case 'referenceDemo':
      notLive();
      return location.assign('./?show=reference&study=' + filmKey(v));
    case 'reference':
      return editProduction('reference');
    case 'marksDemo':
      notLive();
      return location.assign('./?show=marks&cue=4');
    case 'marks':
      return editProduction('marks', v ? i : undefined);
    case 'fixtureMark':
      return editProduction(
        'marks',
        current,
        undefined,
        selectedFixture() ? [selected] : layerSelection(s, active()),
      );
    case 'partsDemo':
      notLive();
      return location.assign('./?show=parts&cue=4');
    case 'individualDemo':
      notLive();
      return location.assign('./?show=individual&cue=4');
    case 'timingDemo':
      notLive();
      return location.assign('./?show=timing&cue=4');
    case 'fixtureTime': {
      const ids = selectedFixture() ? [selected] : layerSelection(s, active());
      return editProduction('timing', current, undefined, ids);
    }
    case 'programSources': {
      notLive();
      const busy = () => chase || stack || run || director || playbacks.running;
      if (busy()) throw Error('Finish playback or direction before editing programming sources.');
      const base = s, start = JSON.stringify(s);
      const { openProgram } = await import('./programPanel');
      if (dialog.open || s !== base) return;
      openProgram(base, current, v === 'cue' ? -1 : layerIndex, (cues, executors) => {
        notLive();
        if (history.changedElsewhere || busy() || s !== base || JSON.stringify(s) !== start)
          throw Error('The show changed. Reopen Sources before applying.');
        acceptReview({...s, cues, executors});
        finishCommit(true, false);
        if (history.saved) toast('Programming protections saved · Undo to restore');
      });
      return;
    }
    case 'programmer': {
      notLive();
      const busy=()=>chase||stack||run||director||msc||deskInput.active||media.active||signals||playbacks.running||queued||audio.loading;
      if(busy()||auditionPlan)throw Error('Stop live inputs, playback and other previews before opening the programmer.');
      if(!s.fixtures.length)throw Error('Patch at least one fixture before opening the programmer.');
      const base=s,start=JSON.stringify(s),first=current;
      const {openProgrammer}=await import('./programmerPanel');
      notLive();
      if(dialog.open||s!==base||busy()||auditionPlan||start!==JSON.stringify(s))return;
      graphics.close();
      delete root.dataset.drawer;
      const {view,yaw,elevation,zoom,plan}=scene;
      originalCamera={view,yaw,elevation,zoom,plan,house:scene.house};
      const close=()=>{
        auditionPlan=undefined;
        rehearsal=undefined;
        Object.assign(scene,originalCamera);
        scene.prepare(s.fixtures);
        stageViews();transport();dirty=true;
      };
      auditionPlan=openProgrammer(base,first,selected,(draft,index)=>{
        notLive();
        if(history.changedElsewhere||busy()||s!==base||JSON.stringify(s)!==start)
          throw Error('The show changed during rehearsal. Reopen the programmer before applying.');
        acceptReview(draft, 'operator');
        releaseManual();
        hold();
        current=index;layerIndex=0;previous=undefined;
        finishCommit(true, false);
        if(history.saved)toast('Programming saved · Undo restores the previous version');
      },close,manualDesk.handoff(base, first));
      return;
    }
    case 'trackingDemo':
      notLive();
      if (!history.saved && !confirm('Changes could not be saved locally. Open the practice show?')) return;
      return location.assign('./?show=tracking&cue=2');
    case 'fixtureTracking':
    case 'tracking': {
      notLive();
      if (chase || stack || run || director) throw Error('Finish playback or direction before editing tracking.');
      const base=s, start=JSON.stringify(s);
      const index=v && s.cues[i]?i:current;
      const id=a==='fixtureTracking'?selected : Object.keys(s.cues[index].tracking??{})[0] ??
        s.cues.map(q=>Object.keys(q.tracking??{})[0]).find(Boolean);
      const {openTracking}=await import('./trackingPanel');
      if(dialog.open || s!==base) return;
      openTracking(base,index,id, (cues,focus)=>{
        notLive();
        if (history.changedElsewhere)
          throw Error('Another tab changed the saved show. Reload Studio before applying your edits.');
        if(chase || stack || run || director || JSON.stringify(s)!==start)
          throw Error('The show changed. Close Tracking and review the project before applying.');
        acceptReview({...s,cues}, 'operator');
        hold();
        current=focus;
        layerIndex=0;
        previous=undefined;
        finishCommit(true, false);
        if (history.saved) toast('Tracking saved · Holding '+cue().name+'. Follow resumes the timeline.');
      });
      return;
    }
    case 'followSpot': {
      if (deskInput.active || media.active || connecting) throw Error('Finish connecting and stop media or console input first.');
      const originalView = scene.view;
      scene.view = 'stage';
      followSpot = openFollow(s, {
        pose: () => scene.gpu.active ? scene : undefined,
        connected: locked,
        canTake: () => mode === 'live' && dmx.connected && !dmx.directUsb && patch.valid && !deskInput.active && !media.active && !connecting,
        blackout: () => blackout,
        black: performBlackout,
        close: () => { scene.view = originalView; followSpot = undefined; dirty = true; },
        editPath: (path, ids) => safe(() => {
          try {
            editProduction('paths', undefined, undefined, undefined, false, { path, ids });
          } catch (error) {
            download('Followspot path.json', JSON.stringify({ format: 'open-ambilight/focus-path/1', path }, null, 2));
            throw Error(String(error instanceof Error ? error.message : error) + ' The take was exported to JSON.');
          }
        }),
      });
      return;
    }
    case 'motorAudit':
      return editProduction('timing', undefined, undefined, undefined, true);
    case 'timing':
      return editProduction('timing', v ? i : undefined);
    case 'paths':
      return editProduction('paths');
    case 'motion':
      return editProduction('motion', undefined, v === 'iris' || v === 'frost' ? v : undefined);
    case 'coverage':
      return openControlPanel(s, v, reviewedRoutes?.layout === patch.layoutKey ? reviewedRoutes.plan : undefined);
    case 'audience':
      return reviewAudience();
    case 'equipment':
      return editProduction('equipment', v === 'score' ? 1 : v === 'review' ? 2 : 0);
    case 'projection':
      return editProduction('projection');
    case 'fx':
      return editProduction('fx', v ? {clip:i, time:Number(action.split(':')[2])} : undefined);
    case 'patchStudio':
    case 'rigModes':
    case 'balance':
    case 'tour':
    case 'lyrics':
    case 'packages':
    case 'buildSet':
      return editProduction(a);
    case 'design':
    case 'conduct':
    case 'patch':
    case 'cues':
    case 'live':
      return switchMode(a);
    case 'left':
    case 'right':
      root.dataset.drawer = root.dataset.drawer === a ? '' : a;
      return;
    case 'closePanels':
      delete root.dataset.drawer;
      return;
    case 'undo':
    case 'redo': {
      notLive();
      const hadGrid = s.beatOffset !== undefined;
      history.move(a === 'redo');
      showFiles.detach();
      rehearsalRoom?.committed(history.show);
      // History contains the show but cannot restore an external archive reference.
      mvrSource = undefined;
      s = history.show;
      if (director) beginDirection();
      previous = undefined;
      audio.setLiveDuration(s.duration);
      current = follow ? cueAt(s.cues, trackTime()) : Math.min(current, s.cues.length - 1);
      layerIndex = clamp(layerIndex, 0, s.cues[current].layers.length - 1);
      if (!selectedFixture()) selected = '';
      if (audio.source === 'demo') audio.setBpm(s.bpm);
      else if (!restoreSongGrid(s, audio) && audio.source === 'file' && (hadGrid || s.beatSha256))
        audio.setBpm(0);
      refreshPatch();
      render();
      return;
    }
    case 'wallTrack':
      return wallEditor(v === undefined ? undefined : i);
    case 'media':
      return menus.mediaMenu(media, s, wallReceiver.connected, graphics.hasWall());
    case 'wallLink':
      if (locked() || media.active) throw Error('Clear local media and disconnect output before previewing a wall.');
      if (graphics.wall === 'off' && graphics.hasWall()) throw Error('Enable the video wall in GPU settings first.');
      wallReceiver.open();
      if (dialog.open) dialog.close();
      return;
    case 'wallStop':
      wallReceiver.stop();
      if (dialog.open) dialog.close();
      return;
    case 'mediaLoad':
      return load(
        'media',
        'video/mp4,video/webm,video/quicktime,video/ogg,image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif',
      );
    case 'mediaStop':
      media.clear();
      status();
      return;
    case 'mediaRestart':
      media.restart(mediaTime());
      return;
    case 'buskColor':
      looks.edit({ colors: [...palettes[i].colors] });
      return refreshLiveLooks();
    case 'releaseLook':
      looks.release();
      return refreshLiveLooks();
    case 'releaseAll':
      releaseManual();
      looks.release(true);
      return refreshLiveLooks();
    case 'recordLook': {
      const name = cue().name;
      looks.record(cue());
      hold();
      commit();
      toast('Live looks stored in ' + name + '. Undo restores the cue.');
      return;
    }
    case 'models':
      notLive();
      return openModels(() => {
        if (director) board(director);
      });
    case 'circuits': {
      if (locked() || mode === 'live' || director || chase || msc) return menus.circuits(s.fixtures);
      const stamp = JSON.stringify(s);
      openCircuitBook(s, (next) => {
        notLive();
        if (mode === 'live' || director || chase || msc || JSON.stringify(s) !== stamp)
          throw Error('The show changed. Reopen Circuit schedule.');
        s = history.show = validateShow(next);
        previous = undefined;
        commit(true, true);
        toast('Circuit data updated · Undo to restore the previous fixture details.');
      });
      return;
    }
    case 'changes':
      return openChangeBook(mode === 'live' ? playbacks.materialize() : s);
    case 'switchHome':
      if (!(v === 'edition' ? edition?.switchLabel : home?.switchLabel)) return;
      notLive();
      if (chase || msc) throw Error('Stop external sync before changing shows.');
      if (!history.saved && !confirm('Changes could not be saved locally. Leave this show?')) return;
      audio.pause();
      if (v === 'edition' && edition) {
        const base = mix === 'showcase' ? './?show=nightfall&mix=showcase' : './';
        return location.assign(edition.previous ? base : base + (mix ? '&' : '?') + 'edition=saved');
      }
      if (!home) return;
      if (v === 'extended' && home.olderExtended) return location.assign('./?show=workspace-extended');
      return location.assign(v === 'older' && home.olderWorkspace ? './?show=workspace' : home.destination);
    case 'workspace':
      return workspace.edit(() => safe(() => monitor.open()));
    case 'project':
      return menus.project(s, history.saved, patch, edition?.switchLabel && home?.switchLabel ? 'Previous home show' : home?.switchLabel, home?.olderWorkspace, {
        find: v === 'find',
        editionLabel: edition?.switchLabel ?? '',
        olderExtended: !!home?.olderExtended,
        canInspect: canInspectShow(),
        guided: !locked() && !stack && !run && !chase && !msc && mode !== 'live' && !playbacks.running,
        director: !!director,
        undo: history.undoable && !locked(),
        redo: history.redoable && !locked(),
      });
    case 'inspectCue':
    case 'inspectFixture': {
      if (!canInspectShow()) throw Error('Return to Design in Preview and stop live inputs to inspect this show.');
      if (a === 'inspectCue') {
        if (!s.cues[i]) throw Error('Find the cue again in this show.');
        if (audio.seekable) audio.pause();
        layerIndex = 0;
        fire(i);
        hold();
        selected = '';
        switchMode('design');
        workspace.reveal('right');
        sheetPositions.delete('cues');
      } else {
        if (!s.fixtures[i]) throw Error('Find the fixture again in this show.');
        rigQuery = '';
        if (expanded) { expanded = false; render(); }
        selectFixture(s.fixtures[i]);
      }
      byId('right').scrollTop = 0;
      if (innerWidth <= 860) root.dataset.drawer = 'right';
      else byId('left').querySelector('.chosen')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    case 'help':
      return menus.guide();
    case 'new':
      notLive();
      return menus.newShow();
    case 'create': {
      notLive();
      const t = val('template'),
        start = val('starting'),
        customName = val('showName').trim();
      let next = createShow(t);
      if (isStudy(t) && val('studyMode') !== 'generic') next = configureStudy(next, t, val('studyMode'));
      templateSources(next);
      if (customName) next.name = customName;
      else if (t === 'arena') next.name = templates[t];
      if (audio.source === 'file') fitToTrack(next, audio.duration);
      if (audio.recordingHash === recordingHash) {
        next.bpm = audio.manualTempo ? audio.bpm : recordingGrid.bpm;
        next.beatOffset = audio.manualTempo ? audio.gridOffset : recordingGrid.offset;
        next.beatSha256 = recordingHash;
      }
      dialog.close();
      replace(next);
      if (isStudy(t) || t === 'amphitheatre') {
        const { yaw, elevation, zoom } = cameraAngles[t === 'waves' ? 0 : 5];
        Object.assign(scene, { yaw, elevation, zoom });
        stageViews();
      }
      if (t === 'strip120' || t === 'desk' || t === 'four') outputOptions.count = t === 'four' ? 96 : 120;
      if (start === 'live') {
        switchMode('live');
        hold();
      } else if (start === 'director') switchMode('conduct');
      else if (start === 'system' || start === 'spotify') return changeSource(start);
      else if (start === 'file') return load('audio', 'audio/*,.flac,.wav,.mp3,.m4a,.ogg');
      toast(s.name + ' · ' + s.cues.length + ' editable cues');
      return;
    }
    case 'headline':
      notLive();
      if (!isHeadlineRig(v)) throw Error('Choose a valid headline rig.');
      return location.assign(`./?show=${v}&at=${v === 'rr_sandstone_jam' ? 15 : 46}${v !== 'arena_kinetic' ? '&house=1' : ''}`);
    case 'paletteDemo':
      notLive();
      return location.assign('./?show=palettes&at=45.3');
    case 'deskExample':
      notLive();
      return location.assign('./?show=desk&at=41');
    case 'effectsExample':
      notLive();
      return location.assign('./?show=effects&at=41');
    case 'example':
      notLive();
      return location.assign('./?show=storm&at=39');
    case 'legacy': {
      notLive();
      const saved = JSON.parse(localStorage.getItem('open-ambilight-settings-v2') || '{}');
      replace(migrateClassic(saved));
      toast('Classic stage loaded. Review the new sequential patch.');
      return;
    }
    case 'open':
      notLive();
      return load('auto', '.wav,.mp3,.flac,.m4a,.ogg,.opus,.aac,.aif,.aiff,.json,.oap,.zip,.mvr,.gdtf,.asc,.xml,.avc,.wire,.maxpat,.esf3d,.a3d,.csv,.qxw,.xsq,.fseq,.als,.rpp,.tsv,.table,.mid,.midi,.svg,.glb,.gltf,.obj,.dxf,.otio,.show,.vwx,.toe,.esf');
    case 'cadPractice': {
      notLive();
      const { openCadPractice } = await import('./cadPracticePanel');
      notLive();
      if (!dialog.open) return openCadPractice();
      return;
    }
    case 'compareMvr': {
      notLive();
      const {openMvrCompare}=await import('./mvrComparePanel');
      notLive();
      if (!dialog.open) {
        const stamp = JSON.stringify(s);
        openMvrCompare(s, undefined, director ? undefined : (file) => safe(() => {
          notLive();
          if (director || history.changedElsewhere || JSON.stringify(s) !== stamp)
            throw Error('The show changed. Compare the file again before continuing.');
          load('mvr', '.mvr', file, true);
        }));
      }
      return;
    }
    case 'rehearsalRoom': {
      notLive();
      const { RehearsalRoom } = await import('./rehearsalRoom');
      notLive();
      if (dialog.open) return;
      rehearsalRoom ??= new RehearsalRoom({
        clock: () => ({ cue: current + 1, seconds: trackTime(), playing: audio.playing }),
        read: () => {
          notLive();
          if (run || stack || chase || msc || midiDevices.size || signals || director || playbacks.running ||
              auditionPlan || calls.recording || queued || media.active || audio.loading || audio.playing || !audio.seekable)
            throw Error('Pause playback, stop inputs and choose a demo or file before sharing or applying a show.');
          if (history.changedElsewhere) throw Error('Another tab saved this show. Reopen Studio first.');
          return s;
        },
        apply: (show) => {
          replaceReviewed(show);
          if (history.saved) toast('Rehearsal revision applied · Undo restores the previous show.');
        },
      });
      return rehearsalRoom.open();
    }
    case 'exchange':
      if (v === 'native') return exchangeFiles({ native: action.split(':')[2] ?? '' });
      if (v === 'search') return exchangeFiles({ search: decodeURIComponent(action.slice('exchange:search:'.length)) });
      return exchangeFiles();
    case 'save':
      download(s.name + '.show.json', serializeTourShow(mode === 'live' ? playbacks.materialize() : s));
      return;
    case 'files':
      return menus.files();
    case 'report':
      notLive();
      return printPlan(s);
    case 'exportCsv':
      download(s.name + ' patch.csv', exportCsv(s.fixtures), 'text/csv');
      return;
    case 'cueCsv':
      download(s.name + ' cues.csv', exportCueCsv(s), 'text/csv');
      return;
    case 'importCsv':
      notLive();
      return load('csv', '.csv');
    case 'exportMvr': {
      download(s.name + ' · Plot.mvr', exportPortablePlot(s.fixtures, s.venue, s.set), 'application/zip');
      toast('Planning plot · Verify reserved slots and manufacturer modes in File exchange.', 5500);
      return;
    }
    case 'reviseMvr': {
      notLive();
      const { openMvrRevision } = await import('./mvrRevisionPanel');
      openMvrRevision(mvrSource, () => {
        notLive();
        return s;
      });
      return;
    }
    case 'importMvr':
      notLive();
      return load('mvr', '.mvr', undefined, v === 'cad');
    case 'consoleOptions':
      return menus.consoleOptions();
    case 'startConsole':
      return previewConsole();
    case 'stopConsole':
      return closeConsole();
    case 'routes': {
      if (locked()) throw Error('Disconnect output before reviewing routes.');
      const layout = patch.layoutKey;
      return editRoutes(patch, reviewedRoutes?.plan, v === 'practice', (plan) => {
        if (locked() || layout !== patch.layoutKey) throw Error('Patch changed. Reopen Universe routing.');
        reviewedRoutes = plan ? { plan, layout } : undefined;
        addressed = true;
        route();
      });
    }
    case 'outputs':
      return route();
    case 'usbReview':
      return connect(false, true);
    case 'verifiedUsb':
      return connect(true, true);
    case 'verifiedConnect':
      return connect(true);
    case 'connect':
      return connect();
    case 'disconnect':
      return disconnect();
    case 'black':
      return performBlackout();
    case 'signals':
      return openSignals();
    case 'ltc':
      if (signals) throw Error('Close the Signals preview first.');
      return ltc();
    case 'midi':
      if (signals) throw Error('Close the Signals preview first.');
      return midi();
    case 'chase':
    case 'locate':
    case 'msc':
    case 'playbackMidi':
    case 'listen': {
      let device = availableMidi[Number(val('midiPort'))];
      if (
        mode !== 'live' ||
        !device ||
        device.state === 'disconnected' ||
        access?.inputs.get(device.id) !== device
      )
        throw Error('Input disconnected. Reopen MIDI input.');
      const channel = Number(val('playbackChannel'));
      if (a === 'playbackMidi' && (!Number.isInteger(channel) || channel < 1 || channel > 16))
        throw Error('Choose MIDI channel 1–16.');
      const offset = Number(val('mtcStart'));
      if (
        (a === 'chase' || a === 'locate') &&
        (!val('mtcStart') || !Number.isFinite(offset) || offset < 0 || offset >= 86400)
      )
        throw Error('Enter a timecode start between 0 and 86399.999 seconds.');
      if (audio.loading) throw Error('Wait for the audio input to finish loading.');
      const id = a === 'msc' ? val('mscId') : val('locateId');
      const list = val('mscList').trim();
      if (a === 'msc' || a === 'locate') {
        const chosen = dialog.querySelector('[data-key="midiPort"]');
        if (!/^\d+$/.test(id) || Number(id) > (a === 'msc' ? 111 : 127))
          throw Error('Check the MIDI device number.');
        if (a === 'msc') {
          notLive();
          if (!validMSCList(list)) throw Error('Use a numeric list such as 1.2 or leave it empty.');
        }
        const full = await navigator.requestMIDIAccess({ sysex: true });
        if (
          !dialog.open ||
          !chosen?.isConnected ||
          mode !== 'live' ||
          availableMidi[Number(val('midiPort'))]?.id !== device.id
        )
          return;
        if (!full.sysexEnabled) throw Error('SysEx access is required for this input mode.');
        if (a === 'msc') notLive();
        const connected = full.inputs.get(device.id);
        if (!connected || connected.state === 'disconnected')
          throw Error('MIDI input unavailable. Reopen the input menu.');
        device = connected;
      }
      const position = trackTime();
      stopMidi();
      if (a === 'playbackMidi') playbackChannel = channel;
      if (a === 'msc') {
        msc = { device: Number(id), list, since: performance.now() };
        cancelLaunch();
        hold();
      }
      if (a === 'chase' || a === 'locate') {
        cancelLaunch();
        if (audio.seekable) audio.pause();
        chase = new MidiChase(offset, position, a === 'locate' ? Number(id) : undefined);
        follow = true;
        previous = undefined;
        dirty = true;
      }
      transport();
      midiDevices.set(device.id, device);
      if (run) header();
      device.onmidimessage = midiEvent;
      device.onstatechange = () => {
        if (device.state === 'disconnected' && midiDevices.get(device.id) === device) {
          stopMidi();
          transport();
          toast('MIDI input disconnected.');
        }
      };
      dialog.close();
      toast('Listening to ' + device.name);
      return;
    }
    case 'stopMidi':
      stopMidi();
      transport();
      toast('External input off');
      return;
    case 'source':
      if (chase) return chase instanceof LtcInput ? ltc() : midi();
      return v ? changeSource(v as StudioSource | 'nightfall') : menus.music(audio,
        audio.recordingHash === recordingHash && s.beatSha256 === recordingHash);
    case 'nightfallGuide':
      notLive();
      return nightfallGuide(audio.recordingHash === recordingHash ? audio.time : undefined, !audio.playing,
        () => audio.recordingHash === recordingHash && (audio.muted || !audio.playing) ? audio.fileBuffer : undefined,
        command => safe(() => act(command)));
    case 'concert':
      notLive();
      if (chase || msc) throw Error('Stop external sync before opening a demo.');
      if (!history.saved && !confirm('Changes could not be saved locally. Open a demo and leave this show?'))
        return;
      if (v) {
        const [, , intent, time] = action.split(':');
        const position = intent === 'study' ? (time ? Number(time) : undefined)
          : audio.recordingHash === recordingHash ? audio.time : undefined;
        const destination = concertLink(v, position, intent === 'study');
        if (destination) {
          audio.pause();
          return location.assign(destination);
        }
      }
      return;
    case 'bridgeAudio':
      return open(
        'Bridge input',
        `${field('Local bridge URL', input('audioUrl', outputOptions.bridgeUrl, 'Bridge URL'))}
      <p>Starting the bridge input can open the PC’s default microphone. The companion bridge can keep capturing until its process exits.</p>${btn('openBridge', 'Radio', 'Start bridge input', 'Start bridge input', 'primary')}`,
      );
    case 'openBridge': {
      const url = val('audioUrl');
      dialog.close();
      return changeSource('bridge', url);
    }
    case 'loadAudio':
      if (chase) return chase instanceof LtcInput ? ltc() : midi();
      return load('audio', 'audio/*');
    case 'play':
      if (chase)
        return toast(
          chase instanceof LtcInput
            ? 'LTC controls playback. Use LTC input to stop listening.'
            : 'MIDI timecode controls playback. Use MIDI input to stop listening.',
        );
      cancelLaunch();
      if (audio.playing) audio.pause();
      else await audio.play();
      transport();
      dirty = true;
      return;
    case 'highlights': {
      if (!canPreviewSong()) return;
      const moments = showcaseMoments(s);
      if (!moments.length) return;
      const rigs = (Object.entries(headlineTemplates) as [keyof typeof headlineTemplates, string][])
        .map(([id, label]) => btn('headline:' + id, 'Sparkles', label, 'Open ' + label, 'box'))
        .join('');
      open('Nightfall · Showcase', `<p>Six cohesive acts from Golden Hour through Starry Night with physically rigged chain-hoist pods, roof-hung IMAGs &amp; 4 laser chapters. Choose an act to hear its lead-in, or inspect paused. Includes flashing lights.</p>
        <div class="show-highlights">${moments.map(m => `<div style="--start:${m.from};--end:${m.to}">
          <button type="button" data-act="hearMoment:${m.number}" aria-label="Play ${esc(m.cue.name)} with sound">
            ${icon('Play',14)}<span>${esc(m.cue.name)}<small>${m.description}</small></span>
            <time>${clock(m.cue.time)}</time>
          </button>
          ${btn('inspectMoment:'+m.number,null,'Inspect','Inspect '+m.cue.name+' paused','box')}
        </div>`).join('')}</div>
        ${btn('hearMoment:0','Volume2','Play full song','Play the full song from the start','primary')}
        <div class="sh-rigs"><small>Explore 5 Commercial Headline Stage Philosophies</small><div class="choices">${rigs}</div></div>`);
      return;
    }
    case 'fullSong':
    case 'hearMoment':
    case 'inspectMoment': {
      if (!canPreviewSong() || (a === 'fullSong' && !offerFullSong())) return;
      const start = a === 'fullSong' || (a === 'hearMoment' && i === 0);
      const moment = start ? undefined : showcaseMoments(s).find(m => m.number === i);
      if (!start && !moment) return;
      cancelLaunch();
      const project = s;
      const time = a === 'inspectMoment' ? moment!.inspect : moment?.lead ?? 0;
      if (a === 'inspectMoment') {
        audio.pause();
        if (concertCamera) {
          concertCamera = false;
          Object.assign(scene, cameraAngles[0]);
        }
        playAt(time);
      } else if (!await audio.playRecordingAt(time / s.duration * audio.duration,
        () => project === s && canPreviewSong() && (a === 'fullSong' ? !dialog.open :
          (dialog.open && !!dialog.querySelector('.show-highlights'))))) return;
      if (dialog.open) dialog.close();
      follow = true;
      previous = undefined;
      updateCurrent(cueAt(s.cues, time));
      stageViews();
      transport();
      return;
    }
    case 'muteAudio':
      audio.setMuted(!audio.muted);
      if (home || festivalMix) stageViews();
      transport();
      return;
    case 'loop':
      audio.loop = !audio.loop;
      transport();
      return;
    case 'tempo':
      return open(
        'Tempo',
        `${field('Beats per minute', input('tempo', Math.round(audio.bpm || s.bpm), 'Beats per minute', 40, 240, 1))}
      <div class="row">${audio.source === 'demo' ? '' : btn('tempoAuto', 'Activity', 'Detect from audio', 'Detect tempo', 'box')}${btn('applyTempo', 'Check', 'Set tempo', 'Set tempo', 'primary')}</div>`,
      );
    case 'tempoAuto':
      audio.setBpm(0);
      if (director?.map?.hits?.length) director.rebuild();
      if (s.beatOffset !== undefined) {
        delete s.beatOffset;
        delete s.beatSha256;
        commit();
      }
      return;
    case 'applyTempo':
      audio.setBpm(clamp(+val('tempo'), 40, 240));
      if (director?.map?.hits?.length) director.rebuild();
      s.bpm = audio.bpm;
      Object.assign(s, savedTiming(audio));
      dialog.close();
      commit();
      return;
    case 'tap':
      audio.tap();
      if (audio.manualTempo) {
        if (director?.map?.hits?.length) director.rebuild();
        s.bpm = audio.bpm;
        Object.assign(s, savedTiming(audio));
        commit(false);
        if (!director) byId('timeline').innerHTML = timeline(s, current, audio);
      }
      return;
    case 'follow':
      if (stack) {
        exitStack();
        follow = true;
        render();
        return;
      }
      if (director) return director.toggleHold();
      cancelLaunch();
      follow = !follow;
      previous = undefined;
      transport();
      dirty = true;
      return;
    case 'cue':
      return fire(i);
    case 'go':
      return trigger(i);
    case 'monitor':
      return monitor.open();
    case 'editCue':
      fire(i);
      hold();
      selected = '';
      switchMode('design');
      workspace.reveal('right');
      byId('right').scrollTop = 0;
      if (innerWidth <= 860) root.dataset.drawer = 'right';
      return;
    case 'back':
    case 'next': {
      if (director) {
        const delta = a === 'next' ? 1 : -1;
        if (director.mapped) return director.seek(director.pointer + delta);
        return director.trigger(
          chapters[(chapters.indexOf(director.active.scene) + delta + chapters.length) % chapters.length],
        );
      }
      const j = (current + s.cues.length + (a === 'next' ? 1 : -1)) % s.cues.length;
      return mode === 'live' ? trigger(j) : fire(j, !follow);
    }
    case 'deleteCue':
      return removeCue(i);
    case 'addCue':
      addCue();
      hold();
      return;
    case 'aiInfo':
      return open(isLauncher() ? 'AI Director' : 'Show Director', directorInfo());
    case 'aiScene':
      director?.trigger(chapters[i]);
      delete root.dataset.drawer;
      return;
    case 'aiHit':
      director?.trigger('drop', false);
      delete root.dataset.drawer;
      return;
    case 'aiCueView':
      return director?.toggleList('cues');
    case 'aiLookView':
      return director?.toggleList('looks');
    case 'aiSeek':
      return director?.seek(i);
    case 'aiStop':
      return director?.stopScoring();
    case 'stemRun':
      return director?.separate();
    case 'stemRead':
      return load('stemStudy', '.json');
    case 'stemSave':
      if (director?.analysisFile) download('track.music.json', JSON.stringify(director.analysisFile));
      return;
    case 'aiWrite':
      return director?.design(true);
    case 'workerDesk':
      return openPlaybackMonitor();
    case 'showFiles': {
      notLive();
      const { openShowFiles } = await import('./showFilesPanel');
      notLive();
      if (dialog.open) return;
      return openShowFiles(showFiles, () => {
        notLive();
        if (run || stack || chase || msc || director || playbacks.running || auditionPlan || calls.recording ||
            queued || audio.loading || rehearsalRoom?.active)
          throw Error('Finish playback, editing and sharing before replacing a show.');
        if (history.changedElsewhere) throw Error('Another tab saved this show. Reopen Studio first.');
        return mode === 'live' ? playbacks.materialize() : s;
      }, replaceReviewed, { music: exchangeMusic(s), at: trackTime() });
    }
    case 'independent': {
      notLive();
      const { openPlayerPanel } = await import('./playerPanel');
      notLive();
      return openPlayerPanel(mode === 'live' ? playbacks.materialize() : s, audio, v === 'clock');
    }
    case 'rigLab': {
      if (stack || run || locked() || chase) throw Error('Stop active output and external playback before rehearsing.');
      const { openLab } = await import('./labPanel');
      if (stack || run || locked() || chase) throw Error('Stop active output and external playback before rehearsing.');
      const base = s;
      const canLocate = () => canInspectShow() && !audio.streaming && !manualDesk.values && !media.active &&
        !rehearsalRoom?.active && !followSpot && !comparison;
      const locate = async (atMs: number, snapshot: Show, monitorUniverse?: number) => {
        const check = () => {
          if (history.changedElsewhere) throw Error('Another tab saved this show. Reopen Studio before rehearsing.');
          if (!canLocate() || s !== base || JSON.stringify(snapshot) !== JSON.stringify(s))
            throw Error('Return to an idle preview and rerun the lab on the current show.');
        };
        check();
        const time = atMs / 1000;
        if (!Number.isFinite(time) || time < 0 || time >= s.duration) throw Error('Invalid frame time.');
        if (monitorUniverse !== undefined) {
          // Wait for the lab to release its worker and stage before reusing the same dialog.
          await new Promise<void>((resolve) => {
            dialog.addEventListener('close', () => resolve(), { once: true });
            dialog.close();
          });
          return openPlaybackMonitor({ time, universe: monitorUniverse, check });
        }
        dialog.close();
        audio.pause();
        previous = undefined;
        solo = undefined;
        follow = true;
        current = cueAt(s.cues, time);
        // Normalizing through a different audio duration can round a cue start backwards.
        playAt(time === cue().time ? Math.min(time + 1e-7, s.duration) : time);
        layerIndex = 0;
        selected = '';
        scene.view = 'stage';
        switchMode('design');
        toast('Design · Cue ' + callLabel(cue(), current) + ' · ' + atMs + ' ms · Timeline preview');
      };
      return openLab(mode === 'live' ? playbacks.materialize() : s, audio, canLocate() ? locate : undefined);
    }
    case 'rigRehearsal': {
      if (stack || run || locked() || chase) throw Error('Stop active output and external playback before rehearsing.');
      const { virtualRigPanel } = await import('./virtualRigPanel');
      return virtualRigPanel(mode === 'live' ? playbacks.materialize() : s, audio);
    }
    case 'preflight':
      return openPreflight(
        mode === 'live' ? playbacks.materialize() : s,
        patch,
        !stack && !run && !locked() && !chase,
      );
    case 'explainOutput':
      return assist(false, undefined, true);
    case 'assist':
      return assist();
    case 'refine':
      return refine();
    case 'aiTake': {
      if (director) keepDirector(director);
      return;
    }
    case 'director':
      return open(
        'Auto arrange',
        `${btn('conduct', 'Sparkles', isLauncher() ? 'Open AI Director' : 'Open Show Director', 'Design a song-specific show', 'box')}
        <p>Use ${isLauncher() ? 'AI Director' : 'Show Director'} for a custom story, drop detection and live music. For a quick arrangement here, pick a preset or keep your looks. Music timing follows energy changes on a grid starting at zero.</p>
      ${field('Style', select('style', { edm: 'Festival', house: 'House', lofi: 'Acoustic', rock: 'Rock', synthwave: 'Synthwave', keep: 'Keep my looks' }, 'edm', 'Style'))}
      ${field('Timing', select('timing', { music: 'Music · energy and beats', planned: 'Original positions' }, audio.peaks.length ? 'music' : 'planned', 'Timing'))}
      ${field('Beat grid (BPM)', input('grid', Math.round(audio.bpm || s.bpm), 'Grid BPM', 40, 240, 1))}
      ${btn('applyDirector', 'Sparkles', 'Replace cues', 'Replace cues', 'primary')}`,
      );
    case 'applyDirector': {
      notLive();
      if (history.changedElsewhere) throw Error('Reload the saved show before arranging cues.');
      const keep = val('style') === 'keep';
      const cues = keep ? s.cues : fromSheet(buildOfflineCueSheet(val('style')), s.duration);
      let arranged = val('timing') === 'music' ? arrangeToMusic(cues, audio.peaks, s.duration, +val('grid')) : cues;
      let original = s.cues;
      if (!keep) carryTracking(s.cues, arranged);
      try {
        assertTrackingKept(s.cues, arranged, s.duration, s.duration);
      } catch (error) {
        if (keep || locked() || !releaseSampleWheels(s)) throw error;
        if (!confirm('This arrangement changes the timing of Nightfall’s original wheel moves. Replace the score and remove the demo wheel moves? Undo restores them.')) return;
        original = releaseSampleWheels(s)!;
        for (const q of arranged) delete q.tracking;
      }
      if (!keep) arranged = rebuildProgram(original,arranged);
      assertProgramKept(original,arranged,s.duration,s.duration,s.fixtures);
      acceptReview({...s,cues:arranged});
      dialog.close();
      current = cueAt(s.cues, trackTime());
      previous = undefined;
      layerIndex = 0;
      follow = true;
      finishCommit(true, false);
      return;
    }
    case 'view':
      scene.view = v as View;
      stageViews();
      return;
    case 'graphics':
      return graphics.toggle();
    case 'previewReset':
      graphics.reset();
      stageViews();
      return;
    case 'bench':
      return graphics.start(!!(audio.playing || chase));
    case 'benchSave':
      return graphics.save();
    case 'fog':
      graphics.toggleHaze();
      stageViews();
      return;
    case 'plan':
      scene.plan = !scene.plan;
      stageViews();
      return;
    case 'seats':
      if (s.venue.backdrop !== 'rock' || scene.view !== 'stage') return;
      graphics.close();
      if (seats.active && v !== 'open') {seats.hide();stageViews();}
      else seats.open();
      return;
    case 'camera': {
      const notes = showDirectorCaption ? 'Hide direction notes' : 'Show direction notes';
      const available = !deskInput.active && (director?.cues ?? s.cues).some(cueStoryText);
      return open(
        'Stage camera',
        `<div class="choices">${s.venue.backdrop==='rock' && !deskInput.active ? btn('seats:open','Eye','Choose a seat','Red Rocks audience views','box'):''}${cameraAvailable() ? btn('concertCamera', 'Clapperboard', 'Concert camera', 'Follow the Nightfall camera sequence', 'box') : ''}${cameraAngles.map(({ name: label }, j) => btn('angle:' + j, 'Orbit', label, label, 'box')).join('')}
          ${available ? btn('toggleCaption', showDirectorCaption ? 'EyeOff' : 'Eye', notes, notes, 'box', 'aria-controls="director-caption"') : ''}
        </div>`,
      );
    }
    case 'toggleCinema':
      if (!cameraAvailable()) return;
      seats.hide();
      scene.reset();
      concertCamera = !concertCamera;
      if (!concertCamera) Object.assign(scene, cameraAngles[0]);
      stageViews();
      return;
    case 'toggleCaption':
      showDirectorCaption = !showDirectorCaption;
      syncDirectorCaption(director?.cue ?? cue());
      return;
    case 'concertCamera':
      if (!cameraAvailable()) return;
      seats.hide();
      scene.reset();
      concertCamera = true;
      stageViews();
      return;
    case 'angle':
      seats.hide();
      concertCamera = false;
      scene.reset();
      scene.yaw = cameraAngles[i].yaw;
      scene.elevation = cameraAngles[i].elevation;
      scene.zoom = cameraAngles[i].zoom;
      stageViews();
      return;
    case 'resetCamera':
      seats.hide();
      concertCamera = false;
      scene.reset();
      stageViews();
      return;
    case 'expand':
      if (seats.active) {seats.hide();stageViews();}
      if (mode === 'design' || mode === 'live' || mode === 'conduct') {
        expanded = !expanded;
        root.classList.toggle('expanded', expanded);
        delete root.dataset.drawer;
        dirty = true;
      }
      return;
    case 'find':
      return open(
        'Find fixtures',
        field('Name', input('filter', rigQuery, 'Filter name')) +
          btn('applyFind', 'Search', 'Filter tree') +
          btn('clearFind', 'X', 'Clear'),
      );
    case 'applyFind':
      rigQuery = val('filter');
      dialog.close();
      inspectors();
      return;
    case 'clearFind':
      rigQuery = '';
      inspectors();
      return;
    case 'mute': {
      const group = s.fixtures.filter((f) => f.group === role);
      const on = !group.some((f) => f.enabled);
      group.forEach((f) => (f.enabled = on));
      commit();
      return;
    }
    case 'solo':
      solo = solo === role ? undefined : role;
      inspectors();
      dirty = true;
      return;
    case 'resetLevels':
      for (const r of roles) s.levels[r] = 1;
      solo = undefined;
      commit();
      return;
    case 'toggleFixture':
      s.fixtures[i].enabled = !s.fixtures[i].enabled;
      commit();
      return;
    case 'fixture':
      if (mode === 'patch') {
        selectFixture(s.fixtures[i]);
        byId('right').scrollTop = 0;
        if (innerWidth <= 860) root.dataset.drawer = 'right';
        return;
      }
      return selectFixture(s.fixtures[i]);
    case 'clearFixture':
      selected = '';
      inspectors();
      dirty = true;
      return;
    case 'motorTiming':
      if (f) {
        open('Motor timing · ' + f.name, panel.motorTiming(f, s.fixtures));
        panel.linkZoomSweep(dialog, f);
      }
      return;
    case 'motorApply':
    case 'motorZoomClear':
    case 'motorClear': {
      if (!f) return;
      notLive();
      const targets = motorTargets(s.fixtures, f, val('motorScope'));
      const clear = a !== 'motorApply';
      const zoomOnly = a === 'motorZoomClear';
      const values: MotorRates = {};
      if (!clear) {
        const sweep = dialog.querySelector<HTMLInputElement>('#motor-sweep');
        if (sweep && !sweep.reportValidity()) return;
        for (const key of rateKeys) {
          const input = dialog.querySelector<HTMLInputElement>('#motor-' + key);
          if (!input) continue;
          if (!input.reportValidity()) return;
          if (input.value !== '') values[key] = input.valueAsNumber;
        }
      }
      const label = targets.length === 1 ? f.name : targets.length + ' matching fixtures';
      const action = zoomOnly ? 'Clear only the zoom limit for ' : clear ? 'Clear all motor timing for ' : 'Apply every filled field to ';
      if ((clear || targets.length > 1) && !confirm(action + label + '? Undo is available.')) return;
      if (zoomOnly) for (const target of targets) delete target.zoomRate;
      else setMotorRates(targets, clear ? null : values);
      dialog.close();
      commit();
      toast((zoomOnly ? 'Cleared zoom limit · ' : clear ? 'Cleared motor timing · ' : 'Saved motor timing · ') + label);
      return;
    }
    case 'focusPoint': {
      if (!f) return;
      hold();
      const { width: w, height: h, depth: d } = s.venue;
      return open(
        'Focus on a point',
        `<p>Choose a target in meters. Measure from the left edge, the floor and the front of the stage.</p>
         <div class="trio">${field('From left', input('pointX', w / 2, 'Left in meters', 0, w))}${field('Height', input('pointY', Math.min(h, 1.6), 'Height in meters', 0, h))}${field('Upstage', input('pointZ', d * 0.42, 'Depth in meters', 0, d))}</div>
         ${field('Apply to', select('aimScope', { one: f.name, group: 'All heads and spots in this group', all: 'All heads and spots' }, 'one', 'Focus selection'))}
         ${field('Store in', select('aimStore', { cue: 'Current cue · ' + cue().name, rig: 'Rig default' }, 'cue', 'Focus scope'))}
         <p>Travel is limited by fixture orientation. Use Hold focus in Movement &amp; optics for a static special.</p>
         ${btn('aimApply', 'Scan', 'Set focus', 'Set focus', 'primary')}`,
      );
    }
    case 'aimApply': {
      if (!f) return;
      const { width: w, height: h, depth: d } = s.venue;
      const target = { x: +val('pointX') / w, y: 1 - +val('pointY') / h, depth: +val('pointZ') / d };
      if (Object.values(target).some((x) => !Number.isFinite(x) || x < 0 || x > 1))
        throw Error('Enter a point within the venue.');
      const scope = val('aimScope');
      const stored = { ...cue().focus };
      for (const light of s.fixtures.filter(
        (l) => isLamp(l) && (scope === 'all' || (scope === 'group' && l.group === f.group) || l.id === f.id),
      )) {
        const point = aimAtPoint(light, s.venue, target);
        if (val('aimStore') === 'cue')
          Object.defineProperty(stored, light.id, {
            value: point,
            enumerable: true,
            configurable: true,
            writable: true,
          });
        else Object.assign(light, point);
      }
      cue().focus = stored;
      dialog.close();
      commit();
      return;
    }
    case 'profiles':
      notLive();
      editNumber = Number.isInteger(i) ? i + 1 : mode === 'design' && f ? s.fixtures.indexOf(f) + 1 : 0;
      return profileDesk.start(s, editNumber);
    case 'readProfile':
      notLive();
      return load('profile', '.gdtf,.json,.zip');
    case 'resizeSlots':
      return profileDesk.resize();
    case 'saveProfile':
      return profileDesk.save();
    case 'applyProfile': {
      notLive();
      const fixtures = profileDesk.apply(s);
      const next = validateShow({ ...s, fixtures });
      checkAccentPatch(s, new Map(fixtures.map(unit => [unit.id, unit])));
      dialog.close();
      s = history.show = next;
      if (mode !== 'design' || !editNumber) switchMode('patch');
      commit(true, true);
      toast(patch.errors[0] || 'Fixture mode applied. Check addressing and enabled states before output.');
      return;
    }
    case 'basicProfile':
      if (f) {
        notLive();
        checkMeasuredMode(f, { ...f, personality: undefined });
        checkAccentPatch(s, new Map([[f.id, { ...f, personality: undefined }]]));
        delete f.personality;
        f.enabled = false;
        if (f.profile === 'head') f.ledCount = 1;
        commit(true, true);
      }
      return;
    case 'focus': {
      if (!f) return;
      hold();
      if (Object.hasOwn(cue().focus, f.id)) delete cue().focus[f.id];
      else cue().focus = { ...cue().focus, [f.id]: { pan: f.pan, tilt: f.tilt } };
      commit();
      return;
    }
    case 'duplicateFixture':
      if (f) {
        const id = uid();
        const mvr = f.mvr?.basis ? {sourceId: id, basis: [...f.mvr.basis]} : undefined;
        addFixtures([{ ...f, id, mvr, x: clamp(f.x + 0.04), name: f.name + ' copy' }], f.id);
      }
      return;
    case 'removeFixture':
      if (f) {
        notLive();
        s = history.show = mergeRig(s, s.fixtures.filter((item) => item.id !== f.id));
        selected = '';
        commit(true, true);
      }
      return;
    case 'addFixture':
      notLive();
      return menus.addFixture();
    case 'createFixtures': {
      const kind = val('kind') as StageFixtureKind,
        g = val('group') as StageGroupRole;
      const n = clamp(Math.floor(+val('quantity')), 1, 8192),
        pixels = kind === 'moving_head' ? 1 : clamp(Math.round(+val('pixels')), 1, 250000);
      if (n * pixels + patch.pixels > 250000 || n + s.fixtures.length > 8192)
        throw Error('Reduce quantity to fit 8,192 fixtures and 250,000 pixels.');
      dialog.close();
      addFixtures(
        Array.from({ length: n }, (_, j) =>
          fixture(kind, g, (j + 0.5) / n, g === 'floor' ? 0.93 : g === 'truss' ? 0.12 : 0.5, 0.5, {
            name: kinds[kind] + ' ' + (s.fixtures.length + j + 1),
            ledCount: pixels,
            width: Math.min(0.32, 0.85 / n),
          }),
        ),
      );
      return;
    }
    case 'auto':
      notLive();
      return open(
        'Auto patch',
        `<p>Reassign all fixtures in sheet order. Disabled fixtures keep their space.</p><div class="pair">
      ${field('Start universe', input('startU', 1, 'Start universe', 1, 32768, 1))}${field('Start channel', input('startC', 1, 'Start channel', 1, 512, 1))}</div>${btn('repatch', 'Cable', 'Assign addresses', 'Assign addresses', 'primary')}`,
      );
    case 'repatch':
      notLive();
      s.fixtures = autoPatch(s.fixtures, +val('startU'), +val('startC'));
      dialog.close();
      commit(true, true);
      return;
    case 'venue':
      return menus.venue(s);
    case 'prevPage':
      page = Math.max(page - 1, 0);
      sheet(true);
      return;
    case 'nextPage':
      page++;
      sheet(true);
      return;
    case 'layer':
      workspace.reveal('right');
      layerIndex = i;
      selected = '';
      inspectors();
      dirty = true;
      if (innerWidth <= 860) root.dataset.drawer = 'right';
      return;
    case 'keepColor':
      hold();
      keepLayerColor(cue(), active(), !active().keepColor);
      commit();
      return;
    case 'layerOptions':
      hold();
      return menus.editLayer(active());
    case 'isolate': {
      if (!f) return;
      hold();
      cue().layers.unshift(makeLayer({ name: f.name.slice(0, 240) + ' wash', mask: [f.id], signal: 'off' }));
      selected = '';
      layerIndex = 0;
      commit();
      return;
    }
    case 'mask':
      return maskDialog();
    case 'applyMask':
      active().mask = resolveMask(val('maskInput'), s.fixtures);
      dialog.close();
      commit();
      return;
    case 'addLayer':
      hold();
      return menus.addLayer();
    case 'createLayer': {
      const effect = val('newEffect') as Layer['effect'];
      const layer = makeLayer({
        effect,
        name: effects[effect],
        target: val('target') as Layer['target'],
        blend: 'screen',
      });
      dialog.close();
      cue().layers.unshift(layer);
      layerIndex = 0;
      selected = '';
      commit();
      return;
    }
    case 'toggleLayer':
      hold();
      cue().layers[i].enabled = !cue().layers[i].enabled;
      commit();
      return;
    case 'duplicateLayer':
      hold();
      cue().layers.splice(layerIndex, 0, {
        ...structuredClone(active()),
        id: uid(),
        name: active().name + ' copy',
      });
      commit();
      return;
    case 'removeLayer':
      if (cue().layers.length === 1) throw Error('Keep at least one layer.');
      hold();
      cue().layers.splice(layerIndex, 1);
      commit();
      return;
    case 'staticOptic': {
      if (v !== 'iris' && v !== 'frost') return;
      const l = active();
      if (!l.choreography) return;
      const top = byId('right').scrollTop;
      const first = l.choreography.keys[0][v];
      l[v] ??= first ?? (v === 'iris' ? 1 : 0);
      for (const key of l.choreography.keys) delete key[v];
      commit();
      const details = byId('right').querySelector<HTMLDetailsElement>('details.optics');
      if (details) details.open = true;
      byId('right').scrollTop = top;
      toast('Curve replaced by a fixed value. Undo to restore it.');
      return;
    }
    case 'framing': {
      notLive();
      if (chase || msc || director || audio.loading || stack || auditionPlan || mode !== 'design')
        throw Error('Open Design with a saved cue and stop external sync before editing framing.');
      const target = selectedFixture();
      const item = target ?? active();
      const stamp = JSON.stringify(s);
      const top = byId('right').scrollTop;
      if (audio.seekable) audio.pause();
      previewDesk(
        openFraming(
          s,
          current,
          layerIndex,
          target ? s.fixtures.indexOf(target) : -1,
          trackTime(),
          (frame) => {
            notLive();
            if (stamp !== JSON.stringify(s) || item !== (selectedFixture() ?? active()))
              throw Error('The show changed. Reopen framing.');
            hold();
            if (frame) item.framing = frame;
            else delete item.framing;
            commit(true, !!target);
            const details = byId('right').querySelector<HTMLDetailsElement>('details.optics');
            if (details) details.open = true;
            byId('right').scrollTop = top;
          },
        ),
      );
      return;
    }
    case 'inheritOptic': {
      if (v !== 'iris' && v !== 'frost' && v !== 'focusDistance') return;
      const f = selectedFixture();
      const item = f ?? active();
      if (item[v] === undefined) return;
      const top = byId('right').scrollTop;
      delete item[v];
      commit(true, !!f);
      const details = byId('right').querySelector<HTMLDetailsElement>('details.optics');
      if (details) details.open = true;
      byId('right').scrollTop = top;
      return;
    }
    case 'moveUp':
      return order(layerIndex, layerIndex - 1);
    case 'moveDown':
      return order(layerIndex, layerIndex + 1);
    case 'harmony':
      hold();
      active().colors = harmony(Number(byId<HTMLInputElement>('hue').value), v as Rule);
      editedColor(cue(), active());
      commit();
      return;
    case 'palette':
      hold();
      if (!v) return menus.choosePalette(active().colors[0]);
      active().colors = [...palettes[i].colors];
      editedColor(cue(), active());
      commit();
      return;
  }
}

document.addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  if (el === dialog) {
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      dialog.close();
    return;
  }
  const action = el.closest<HTMLElement>('[data-act]')?.dataset.act;
  if (!action) return;
  if (action.startsWith('expand:')) {
    const k = action.slice(7);
    if (opened.has(k)) opened.delete(k);
    else opened.add(k);
    inspectors();
    return;
  }
  safe(() => act(action));
});
for (const name of ['input', 'change'])
  document.addEventListener(name, (e) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset.key) safe(() => update(el, name === 'change'));
  });
document.addEventListener('focusin', (e) => {
  const key = (e.target as HTMLElement).dataset.key ?? '';
  if (/^(layer\.|strobe\.|color\.|aim\.|fixture\.)/.test(key)) hold();
});
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing) return;
  if (!dialog.open && seats.active && e.key === 'Escape' && !playbacks.rehearsing && !stack) {
    seats.hide();
    stageViews();
    return;
  }
  if (stack && !dialog.open && e.key === 'Enter' && !e.shiftKey && e.target === byId('cs-jump')) {
    e.preventDefault();
    if (!e.repeat) safe(() => act('stackLocate'));
    return;
  }
  if (
    stack &&
    !dialog.open &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.shiftKey &&
    ['g', 'h'].includes(e.key.toLowerCase()) &&
    !(
      e.target instanceof HTMLElement &&
      e.target.matches('textarea,input:not([type=range]):not([type=checkbox]),[contenteditable]')
    )
  ) {
    e.preventDefault();
    if (!e.repeat) safe(() => act(e.key.toLowerCase() === 'g' ? 'next' : 'stackPause'));
    return;
  }
  if (
    run &&
    !dialog.open &&
    e.key === 'Enter' &&
    e.shiftKey &&
    !(e.ctrlKey || e.metaKey || e.altKey) &&
    !(
      e.target instanceof HTMLElement &&
      e.target.matches('textarea,input:not([type=range]):not([type=checkbox]),[contenteditable]')
    )
  ) {
    e.preventDefault();
    if (!e.repeat) safe(() => act('runGo'));
    return;
  }
  if (
    !dialog.open &&
    e.target instanceof HTMLInputElement &&
    e.target.type === 'range' &&
    e.target.closest('#playbacks, #pb-hud') &&
    playbacks.key(e)
  ) {
    e.preventDefault();
    return;
  }
  if (
    e.target instanceof HTMLElement &&
    e.target.matches('input,textarea,select,[contenteditable]') &&
    !(
      e.key.toLowerCase() === 'b' &&
      e.target.matches(
        'input[type=range],input[type=checkbox],input[type=number],input[type=color],.running-set select',
      )
    )
  )
    return;

  if (workerDeskOpen) return;
  if (dialog.open && (e.key.toLowerCase() !== 'b' || dialog.classList.contains('concert-preview'))) return;
  if (e.target instanceof HTMLElement && e.target.matches('#sheet .table') &&
    (e.key.startsWith('Arrow') || e.key === ' ')) return;
  // Space activates a keyboard-focused control. Pointer users retain the transport shortcut.
  if (e.key === ' ' && e.target instanceof HTMLElement &&
    e.target.closest('button,summary,[role=button]')?.matches(':focus-visible')) return;
  if (playbacks.key(e)) {
    e.preventDefault();
    return;
  }
  if (e.key === 'Escape') {
    if (graphics.close()) return;
    if (deskInput.active) return closeConsole();
    if (expanded) {
      expanded = false;
      render();
    }
    delete root.dataset.drawer;
    return;
  }
  const action =
    e.ctrlKey || e.metaKey
      ? ({ k: 'assist', z: e.shiftKey ? 'redo' : 'undo', y: 'redo', s: 'save' } as Record<string, string>)[
          e.key.toLowerCase()
        ]
      : (
          {
            ' ': 'play',
            arrowleft: 'back',
            arrowright: 'next',
            b: 'black',
            t: 'tap',
            f: 'expand',
            w: e.shiftKey && mode !== 'live' && !expanded ? 'workspace' : '',
            l: 'setlist',
            p: 'palettes',
            m: 'balance',
            u: 'patchStudio',
            j: 'motion',
            i: 'timing',
            a: 'arc',
            y: 'sync',
            v: 'lyrics',
            e: 'fx',
            '/': 'project:find',
            '?': 'help',
          } as Record<string, string>
        )[e.key.toLowerCase()];
  if (action && !e.altKey) {
    e.preventDefault();
    if (!e.repeat) safe(() => act(action));
  }
});
let dragged = -1;
byId('left').addEventListener('dragstart', (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-drag]');
  if (row) {
    hold();
    dragged = Number(row.dataset.drag);
    e.dataTransfer?.setData('text/plain', String(dragged));
  }
});
byId('left').addEventListener('dragover', (e) => {
  if (dragged >= 0) e.preventDefault();
});
byId('left').addEventListener('drop', (e) => {
  e.preventDefault();
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-drag]');
  if (row && dragged >= 0) safe(() => order(dragged, Number(row.dataset.drag)));
});
byId('left').addEventListener('dragend', () => (dragged = -1));
let drag: { x: number; y: number; f?: Fixture; yaw: number; elevation: number; moved: boolean } | undefined;
const canvas = scene.canvas;
canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId);
  drag = {
    x: e.offsetX,
    y: e.offsetY,
    f: scene.pick(e.offsetX, e.offsetY),
    yaw: scene.yaw,
    elevation: scene.elevation,
    moved: false,
  };
};
canvas.onpointermove = (e) => {
  if (!drag) return;
  const dx = e.offsetX - drag.x,
    dy = e.offsetY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 3) return;
  drag.moved = true;
  if (!deskInput.active && scene.view === 'plot' && drag.f && mode === 'design') {
    Object.assign(drag.f, scene.position(e.offsetX, e.offsetY, e.shiftKey));
    scene.prepare(s.fixtures);
    dirty = true;
  }
  if (scene.view === 'stage') {
    concertCamera = false;
    scene.yaw = clamp(drag.yaw + dx * 0.22, -75, 75);
    scene.elevation = clamp(drag.elevation - dy * 0.2, -10, 65);
    dirty = true;
  }
};
canvas.onpointerup = canvas.onpointercancel = () => {
  if (!drag) return;
  if (deskInput.active) {
    drag = undefined;
    return;
  }
  if (drag.f && mode === 'design' && (!drag.moved || scene.view === 'plot')) {
    seats.hide();
    selectFixture(drag.f);
    if (drag.moved) safe(() => commit(true, true));
  } else if (!drag.moved) {
    selected = '';
    inspectors();
  }
  drag = undefined;
  stageViews();
  seats.syncLens();
};
canvas.onwheel = (e) => {
  if (scene.view !== 'stage') return;
  e.preventDefault();
  if (concertCamera) {
    concertCamera = false;
    stageViews();
  }
  scene.zoom = clamp(scene.zoom * Math.exp(-e.deltaY * 0.001), 0.4, 2.8);
  seats.syncLens();
  dirty = true;
};
function scrub(e: PointerEvent) {
  if (stack || !audio.seekable || chase) return;
  cancelLaunch();
  const rect = byId('lanes').getBoundingClientRect();
  const t = clamp((e.clientX - rect.left) / rect.width, 0, 0.999999) * s.duration;
  playAt(t);
  if (director?.held) director.toggleHold();
  if (!follow) {
    follow = true;
    previous = undefined;
    transport();
  }
  dirty = true;
}
const tl = byId('timeline');
let trim: { idx: number; time: number } | undefined;
tl.onpointerdown = (e) => {
  if (stack) return;
  const grip = (e.target as HTMLElement).closest<HTMLElement>('[data-trim]');
  if (grip && !run) {
    const idx = Number(grip.dataset.trim);
    trim = { idx, time: s.cues[idx].time };
    tl.setPointerCapture(e.pointerId);
    return;
  }
  if ((e.target as HTMLElement).closest('#ruler,#wave')) {
    if (!audio.seekable || chase) {
      toast('Live inputs cannot seek. Use cue pads to recall looks.');
      return;
    }
    tl.setPointerCapture(e.pointerId);
    scrub(e);
  }
};
tl.onpointermove = (e) => {
  if (!tl.hasPointerCapture(e.pointerId)) return;
  if (!trim) return scrub(e);
  const { idx } = trim;
  const lanes = byId('lanes'),
    r = lanes.getBoundingClientRect();
  const t = ((e.clientX - r.left) * s.duration) / r.width;
  const snapped = e.shiftKey ? snapBeat(t, songGrid(s, audio)) : Math.round(t * 100) / 100;
  const prev = s.cues[idx - 1].time,
    next = s.cues[idx + 1]?.time ?? s.duration;
  if (next - prev < 0.1) return;
  trim.time = clamp(snapped, prev + 0.05, next - 0.05);
  const clips = lanes.querySelectorAll<HTMLElement>('.clip');
  clips[idx - 1].style.width = ((trim.time - prev) * 100) / s.duration + '%';
  clips[idx].style.width = ((next - trim.time) * 100) / s.duration + '%';
  clips[idx].textContent = clock(trim.time, true);
};
tl.onpointerup = () => {
  if (!trim) return;
  if (s.cues[trim.idx]) s.cues[trim.idx].time = trim.time;
  trim = undefined;
  safe(() => commit());
};
tl.onpointercancel = () => {
  trim = undefined;
  byId('timeline').innerHTML = timeline(s, current, audio);
};
new ResizeObserver(() => (dirty = true)).observe(canvas);
let frames = 0,
  lastSecond = performance.now(),
  fps = 0;
function meters(a: AudioAnalysisFrame) {
  const vu = byId('vu');
  if (vu)
    Array.from(vu.children).forEach((el, i) => {
      const x = a.bands5[Math.floor(i / 3)] * (i % 3 === 1 ? 1 : 0.67);
      (el as HTMLElement).style.height = Math.max(2, Math.round(17 * x)) + 'px';
    });
}
let totalFrames = 0;
function rendered(now: number) {
  if (!scene.viewportSize) {
    graphics.idle();
    return;
  }
  frames++;
  graphics.update(
    now,
    ++totalFrames,
    !!(audio.playing || chase || deskInput.active || playbacks.running),
    s.fixtures.length,
    patch.pixels,
  );
}
function tick(now: number) {
  requestAnimationFrame(tick);
  if (workerDeskOpen) return;
  if (
    (!audio.playing &&
      !chase &&
      !deskInput.active &&
      !playbacks.running &&
      !(stack?.started && !stack.paused)) ||
    mode === 'patch' ||
    mode === 'cues'
  )
    graphics.idle();
  const frameTime = audio.frameTime(now);
  const t = chase ? chase.position(s.duration) : (frameTime / audio.duration) * s.duration;
  const wasPlaying = audio.playing;
  analysis = chase && audio.seekable ? EMPTY_AUDIO_ANALYSIS : audio.tick(director?.live, frameTime);
  run?.tick(wasPlaying, t);
  if (stack) {
    if (stackBlocked()) {
      if (stack.started && !stack.paused) stack.pause();
    } else if (
      stack.tick(
        now,
        audio.bpm || s.bpm,
        audio.playing && (!audio.silentClock || audio.playerTrack?.bins) ? analysis : undefined,
      )
    ) {
      updateCurrent(stack.current);
      calls.log(stack.current, t, 'auto');
    }
    stackView();
  }
  const mtcLabel = chase?.label(now, s.duration);
  if (mtcLabel) {
    const badge = byId('mtc');
    if (badge && badge.textContent !== mtcLabel) badge.textContent = mtcLabel;
  }
  if (queued && now >= queued.at) fire(queued.index, true);
  if (director) analysis = director.update(analysis, now, t);
  if (!director && follow && cueAt(s.cues, t) !== current) updateCurrent(cueAt(s.cues, t));
  // A second engine auditions the temporary plan. Neither its frame nor its
  // motor state is used by the monitor or a physical output.
  if (auditionPlan) {
    assistantStage(now, t);
    return;
  }
  if (manualDesk.active && !canHoldManual()) releaseManual();
  if (signals && (locked() || run || calls.recording || playbacks.rehearsing || chase || msc || mode !== 'live'))
    leaveSignals();
  const signal = signals?.tick(now, analysis.active ? {
    kick: analysis.kickOnset, bass: analysis.bass, melody: analysis.mid,
  } : undefined, {
    time: Math.max(0, Math.min(t, s.duration)), duration: s.duration, playing: audio.playing,
    bpm: s.bpm, beatOffset: s.beatOffset ?? 0,
  });
  const executors = mode === 'live' && !deskInput.active ? playbacks.frame(t) : undefined;
  const moving = !!(
    followSpot ||
    (!stack &&
      !director &&
      !follow &&
      calledCue === cue().id &&
      (engine.marking || cue().recipes?.length || cue().layers.some((l) => l.choreography || l.focusPath?.active))) ||
    audio.playing ||
    chase ||
    executors?.length ||
    (stack?.started && !stack.paused)
  );
  // A manual GO or fader release can change zoom with the song stopped.
  // Keep only opted-in lenses clocked until they reach the new angle.
  const liveZoomTime = !moving && dmx.connected && s.fixtures.some(f => f.enabled && f.zoomRate !== undefined)
    ? now / 1000 : undefined;
  if (deskInput.active) {
    const signal = byId('consoleSignal');
    if (signal && signal.textContent !== deskInput.status) signal.textContent = deskInput.status;
    monitor.update(
      now,
      { ...s, cues: [{ ...cue(), name: 'Console input', notes: deskInput.status, time: 0, fade: 0 }] },
      0,
      0,
      true,
      blackout,
      undefined,
      'Read-only preview',
      undefined, undefined,
      { playing: audio.playing, output: false, source: 'console' },
    );
  } else if (director) {
    const plan = director.cues;
    const extra = plan.length && !director.held ? plan : [director.cue];
    monitor.update(
      now,
      { ...s, cues: extra, duration: director.duration },
      extra === plan ? director.pointer : 0,
      director.seconds,
      !director.held,
      blackout,
      undefined,
      director.held ? 'Held' : isLauncher() ? 'AI Director' : 'Show Director',
      undefined, undefined,
      { playing: audio.playing, output: !!connection, source: 'director', liveDirector: !plan.length },
    );
  } else
    monitor.update(
      now,
      s,
      current,
      t,
      follow,
      blackout,
      queued?.index,
      msc ? msc.pausedAt !== undefined ? 'MSC fade paused' : 'MSC preview' : mtcLabel,
      run,
      stack,
      {
        playing: audio.playing, output: !!connection, queuedAt: queued?.at,
        source: msc ? 'msc' : chase ? 'external' : 'timeline',
        locked: chase instanceof LtcInput ? chase.status(now, s.duration).state === 'locked'
          : chase ? /^MTC \d/.test(mtcLabel ?? '') : undefined,
      },
    );
  const target = director?.cue ?? (mode === 'live' ? looks.overlay(cue()) : cue());
  // Paused recall previews the selected look. Seeking into a fade still shows the in-between frame.
  const pausedAtCue = !chase && !audio.playing && Math.abs(t - target.time) < 1e-6;
  const prev = stack
    ? s.cues[stack.previous]
    : director
      ? director.previous
      : follow
        ? pausedAtCue
          ? undefined
          : s.cues[current - 1]
        : previous;
  const transitionSeconds = cueDuration(target);
  const recallAge = ((msc?.pausedAt ?? now) - fadeStart) / 1000;
  const mix = stack
    ? stack.mix
    : director
      ? director.mix
      : prev && transitionSeconds
        ? clamp((follow ? t - target.time : recallAge) / transitionSeconds)
        : 1;
  if (deskInput.active) {
    const frame = deskInput.preview(patch, s, blackout, solo);
    scene.render(s, frame, '', blackout, now);
    rendered(now);
    dirty = false;
  } else if (
    dirty ||
    signal?.redraw ||
    (run && dmx.connected) ||
    liveZoomTime !== undefined ||
    moving ||
    chase ||
    previous ||
    director?.previous ||
    (media.active && lastPlay !== audio.playing)
  ) {
    // This renderer is disconnected from both output paths. Keep its motor
    // state and GO snapshots isolated even after a manual level is released.
    const rehearsalEngine = !comparison && canHoldManual() && manualDesk.renderer;
    const frame = (rehearsalEngine || engine).render({
      programmer: rehearsalEngine ? manualDesk.values : undefined,
      show: director?.map ? { ...s, cues: director.cues, duration: director.duration } : s,
      cue: comparison ?? target,
      previous: comparison ? undefined : mode === 'live' && prev ? looks.overlay(prev) : prev,
      mix: comparison ? 1 : mix,
      time: stack ? stack.time : director ? director.timebase : chase ? t : frameTime,
      // Clip time is scoped to the called cue. A long hold must never
      // leak the next section's simulated effects into the current look.
      fxTime: stack
        ? stack.started && target.time + stack.age < (s.cues[current + 1]?.time ?? s.duration)
          ? target.time + stack.age
          : -1
        : (director?.seconds ?? t),
      choreographyBpm: director?.bpm,
      suppressMarks: !!(comparison || director || media.active),
      recall:
        comparison || director
          ? undefined
          : (stack?.recall ?? (!follow && calledCue === target.id ? manualRecall : undefined)),
      cueAge:
        stack?.age ??
        director?.age ??
        (!follow && calledCue === target.id
          ? recallAge
          : follow
            ? Math.max(0, t - target.time)
            : undefined),
      previousAge:
        stack?.previousAge ??
        (prev && director
          ? Math.max(0, director.seconds - prev.time)
          : prev && follow
            ? Math.max(0, t - prev.time)
            : !director && !follow && calledCue === target.id
              ? calledAge + recallAge
              : undefined),
      executors,
      pickups: followSpot?.pickups(),
      motionTime: moving || (run && dmx.connected) ? now / 1000 : undefined,
      liveZoomTime,
      audio: analysis,
      blackout,
      solo,
    });
    if (media.active) media.apply(frame, s, mediaTime(), audio.playing || !!chase, blackout, solo);
    if (mode === 'design' || mode === 'live' || mode === 'conduct') {
      // Hold the view while inspecting fixtures or rehearsing external control.
      if (concertCamera && cameraAvailable() && scene.view === 'stage' && follow && !drag && !selected &&
          !chase && !stack && !run && !locked() && !comparison && !playbacks.running &&
          scene.gpu.settings.quality !== 'canvas')
        Object.assign(scene, nightfallCamera(t));
      // Apply interactions to a copy handed only to the viewport. Keep engine.frame authoritative.
      const preview = signal?.set.length && !blackout && !comparison
        ? lightPreview.apply(s, frame, signal.set) : frame;
      const canPreviewWall = !media.active && !comparison && !director && !stack && !solo && !blackout &&
        !run && !playbacks.running && !dmx.connected && !strip.connected && !selected;
      const useReturn = canPreviewWall && wallReceiver.live && !locked() && !preview.matrixImage;
      let viewport = preview;
      if (canPreviewWall && graphics.wall !== 'off' && (linkedWall(s) || (graphics.hasWall() &&
        (audio.recordingHash === recordingHash || (audio.source === 'demo' && originalExample) || concertExample)))) {
        demoWall.attach(s, t, graphics.wall === 'full', graphics.wallEdit, preview,
          useReturn ? (surface, power) => wallReceiver.surface(surface, power) :
          preview !== frame ? surface => wallPreview(surface, signal!.set, 'center') : undefined,
          recordedWall(s, s, rehearsalMusic(s, audio).audio) ? analysis : undefined);
      } else if (useReturn && !graphics.hasWall()) {
        viewport = wallReceiver.panels(preview, s);
      }
      try {
        scene.render(demoWall.renderShow(s), viewport, selected, blackout, moving ? now : 0);
      } finally {
        demoWall.detach();
      }
      syncDirectorCaption(target);
      rendered(now);
    }
    if (mode === 'design' && !selected && active()?.choreography) {
      const age =
        !follow && calledCue === target.id ? recallAge : Math.max(0, t - target.time);
      refreshBeamCurve(active(), (age * s.bpm) / 60);
    }
    dirty = false;
    if (mix === 1) previous = undefined;
  }
  send();
  if (lastPlay !== audio.playing) transport();
  if (director) updateMeter(director, analysis);
  byId('time').textContent = clock(director?.seconds ?? t, true);
  if (s.timecode && !director) {
    const code = document.getElementById('sync-clock');
    if (code) {
      const value = atCode(s.timecode, t);
      if (code.textContent !== value) code.textContent = value;
    }
  }
  byId('head').style.left = clamp(t / s.duration) * 100 + '%';
  wave.draw(audio, analysis, now);
  meters(analysis);
  if (now - lastSecond >= 750) {
    fps = Math.round((frames * 1000) / (now - lastSecond));
    lastSecond = now;
    frames = 0;
    graphics.rate(moving || deskInput.active || playbacks.running ? fps + ' fps' : 'Paused');
    byId('bpm').textContent = Math.round(director?.bpm || audio.bpm || s.bpm) + ' BPM';
    byId('sync').textContent = connection
      ? connection + ' · ' + (dmx.connected ? dmx.fps : strip.fps) + ' fps'
      : audio.loading
        ? 'Loading audio…'
        : mtcLabel && audio.seekable
          ? 'External timecode'
          : !audio.seekable
            ? audio.inputStatus
            : audio.streaming
              ? 'Eric Rolph · SoundCloud'
              : audio.silentClock
                ? audio.title + ' · Silent'
                : audio.recordingHash
                  ? songTitle()
                  : audio.title + ' · ' + (audio.source === 'demo' ? '2:00' : audio.source);
  }
}
if (concertExample) {
  // Never run Nightfall or begin the concert behind the opt-in screen.
  void audio.standby('clock', s.duration, s.bpm, s.beatOffset ?? 0);
} else if (s.beatSha256 === recordingHash) {
  const inspect = nightfallExample && (options.get('paused') === '1' || options.get('panel') === 'guide');
  attachNightfall(!inspect && !reducedMotion.matches && !trackingExample && !productionExample &&
    !['workerDesk', 'cadPractice','wallTrack'].includes(options.get('panel') ?? ''));
} else {
  if (reducedMotion.matches) audio.pause();
  audio.setBpm(s.bpm);
}
refreshPatch();
if (example || audio.recordingHash) {
  if (productionExample || trackingExample || ((home || festivalMix) && cameraAvailable())) {
    Object.assign(scene, cameraAngles[0]);
  }
  else if (isStudy(exampleType) || festival) {
    const { yaw, elevation, zoom } = cameraAngles[concertExample || nightfallExample ? 6 : exampleType === 'waves' ? 0 : 5];
    Object.assign(scene, { yaw, elevation, zoom });
  }
  const at = Number(options.get('at'));
  if (at > 0 && at < s.duration) {
    playAt(at);
    current = cueAt(s.cues, at);
  }
  if (beamExample) {
    const optical = cue().layers.findIndex(
      (l) => l.target === 'truss' && l.choreography?.keys.some((k) => k.iris !== undefined),
    );
    layerIndex =
      optical >= 0
        ? optical
        : Math.max(
            0,
            cue().layers.findIndex((l) => l.iris !== undefined),
          );
  }
}
if (['showFiles', 'workerDesk', 'cadPractice','wallTrack'].includes(options.get('panel') ?? '') && !autoBenchmark) {
  audio.pause();
  render();
  safe(() => act(options.get('panel')!));
} else if (options.get('panel') === 'programmer' && !autoBenchmark) {
  render();
  safe(()=>act('programmer'));
} else if (options.get('panel') === 'exchange' && !autoBenchmark) {
  audio.pause();
  render();
  const view = options.get('view');
  safe(() => {
    if (options.get('video') === 'plan') return exchangeFiles('video');
    if (view === 'fixtures') return exchangeFiles('bodies');
    if (view === 'timing' || view === 'levels' || view === 'frames' || view === 'design' || view === 'native')
      return exchangeFiles(view);
    return act('exchange');
  });
} else if (options.get('panel') === 'signals' && !autoBenchmark) {
  audio.pause();
  render();
  safe(openSignals);
} else if (options.get('panel') === 'audience' && !autoBenchmark) {
  audio.pause();
  mode = 'design';
  render();
  safe(() => act('audience'));
} else if (options.get('panel') === 'coverage' && !autoBenchmark) {
  audio.pause();
  render();
  safe(() => openControlPanel(s, options.get('tab') ?? undefined));
} else if (concertExample) {
  render();
  concertPreview(
    s, audio,
    () => { dirty = true; },
    (deck) => {
      if (audio !== deck) audio.dispose();
      audio = deck;
      render();
    },
  );
} else if ((productionExample || ['equipment','projection'].includes(options.get('panel')??'')) && !autoBenchmark) {
  audio.pause();
  mode='design';
  render();
  const panel=options.get('panel')??exampleType;
  const tab = options.get('tab');
  const action = tab === 'score' || tab === 'review' ? 'equipment:' + tab : 'equipment';
  safe(() => act(panel === 'projection' ? 'projection' : action));
} else if ((trackingExample || options.get('panel') === 'tracking') && !autoBenchmark) {
  audio.pause();
  mode='cues';
  const requested=Number(options.get('cue')??(trackingExample?2:1))-1;
  current=Number.isInteger(requested)&&s.cues[requested]?requested:0;
  follow=false;
  render();
  safe(()=>act('tracking:'+current));
} else if (nightfallExample && options.get('panel') === 'guide' && !autoBenchmark) {
  audio.pause();
  render();
  safe(() => act('nightfallGuide'));
} else if (options.get('panel') === 'modes' && !autoBenchmark) {
  audio.pause();
  render();
  safe(()=>act('rigModes'));
} else if (options.get('panel') === 'lab' && !autoBenchmark) {
  audio.pause();
  render();
  safe(() => act('rigLab'));
} else if (positionExample && !autoBenchmark) {
  render();
  safe(() => editProduction('buildSet'));
} else if (pathExample && !autoBenchmark) {
  render();
  const requested = Number(options.get('cue') ?? 1) - 1;
  safe(() => editProduction('paths', Number.isInteger(requested) && s.cues[requested] ? requested : 0));
} else if (followExample && !autoBenchmark) {
  render();
  safe(() => act('followSpot'));
} else if (frameExample && options.get('edit') === '1' && !autoBenchmark) {
  render();
  safe(() => act('framing'));
} else if (location.hash === '#director') switchMode('conduct');
else if (arcExample && !autoBenchmark) {
  render();
  const requested = Number(options.get('cue') ?? 9) - 1;
  if (Number.isInteger(requested) && s.cues[requested]) current = requested;
  safe(() => editProduction('arc', current));
} else if (exampleType === 'clock' && !autoBenchmark) {
  render();
  safe(() => act('independent:clock'));
} else if (syncExample && !autoBenchmark) {
  render();
  const requested = Number(options.get('cue') ?? 9) - 1;
  if (Number.isInteger(requested) && s.cues[requested]) current = requested;
  safe(() => editProduction('sync', current));
} else if (refExample && !autoBenchmark) {
  render();
  const drop = motorExample ? s.cues.findIndex(q => q.id === s.referencePassages?.[0]?.ids[3]) : -1;
  safe(() => editProduction('reference', drop >= 0 ? drop : undefined));
} else if ((markExample || timingExample) && !autoBenchmark) {
  render();
  const requested = Number(options.get('cue') ?? 4) - 1;
  safe(() =>
    editProduction(
      markExample ? 'marks' : 'timing',
      Number.isInteger(requested) && s.cues[requested] ? requested : 0,
      undefined,
      undefined,
      motorsExample,
    ),
  );
} else if (motionStudy && !autoBenchmark) {
  render();
  const requested = Number(options.get('cue') ?? 9) - 1;
  safe(() => editProduction('motion', Number.isInteger(requested) && s.cues[requested] ? requested : 0));
} else if (exampleType === 'routes' && !autoBenchmark) {
  render();
  safe(() => act('routes:practice'));
} else if (patchExample && !autoBenchmark) {
  render();
  safe(() => editProduction('patchStudio'));
} else if (balanceExample && !autoBenchmark) {
  render();
  const requested = Number(options.get('cue')) - 1;
  safe(() => editProduction('balance', Number.isInteger(requested) && s.cues[requested] ? requested : 16));
} else if (example && options.get('panel') === 'explain' && !autoBenchmark) {
  render();
  safe(() => assist(false,undefined,options));
} else if (outputStudy && !autoBenchmark) {
  render();
  safe(() => assist(true));
} else if ((tourExample || transferStudy) && !autoBenchmark) {
  render();
  safe(() => editProduction('tour'));
} else if (stackExample && !autoBenchmark) {
  audio.pause();
  startStack();
} else if (setExample && !autoBenchmark) {
  render();
  safe(editList);
} else if (paletteDemo && !variation && !autoBenchmark) {
  layerIndex = leadIndex(cue());
  render();
  safe(() => editProduction('palettes'));
} else if (deskExample) switchMode('live');
else render();
if (!autoBenchmark && !dialog.open && s.venue.backdrop === 'rock' && scene.view === 'stage') {
  const requested = houseFromQuery(options);
  if (requested) seats.open(requested);
}
if ((nightfallExample || originalExample || (home && audio.recordingHash)) && !autoBenchmark)
  toast(festivalDemo() && cameraAvailable()
    ? 'Flashing lights · Play from start for the full song, or use the speaker to join now.'
    : 'Flashing lights · Use the speaker button to hear ' + (audio.source === 'demo' ? SYNTH_STUDY : 'Nightfall') + '. GPU settings control wall flashes.', 6000);
if (autoBenchmark) graphics.start(audio.playing);
requestAnimationFrame(tick);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (stack && stack === pendingStart) audio.pause();
    if (stack?.started) stack.pause();
  }
});
window.addEventListener('pagehide', (event) => {
  wallReceiver.stop();
  stack?.pause();
  playbacks.leave();
  endDirection();
  media.clear();
  if (!event.persisted) run?.dispose();
  if (event.persisted && audio.seekable) audio.pause();
  else audio.dispose();
  stopMidi();
  monitor.close();
  deskInput.stop();
  scene.gpu.destroy();
  if (locked()) void disconnect();
});
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  root.classList.remove('monitoring');
  if (mode === 'conduct') beginDirection();
  render();
});
void showFiles.checkRecovery(history.show);
installOffline();
