import type { AudioAnalysisFrame, StageGroupRole } from '../types';
import { session } from './modelConnection';
import { clamp, cueAt, type Cue, type Show } from './model';
import { cueDuration } from './transition';
import { carryTracking } from './trackingRebuild';
import { paletteRole, rebuildProgram } from './programming';
import { fitGenerated, inventory, type Inventory } from './equipment';
import { directCommercialStage } from './commercialDirection';
import { type Moment, type Scene, type SongMap, scanTrack, envelopeMap } from './songScan';
import { arrangeMap } from './motif';
import { playerMap } from './playerMap';
import { readStudy, withStudy, studyBrief } from './stemStudy';
import { reference } from './audioIdentity';
import { recordingHash, recordingMap } from './nightfallRecording';
import { releaseSampleWheels } from './nightfallRig';
import { Listener, moment } from './listen';
import {
  activeRoles,
  builtIn,
  chapters,
  demoMap,
  initialDirection,
  musicScore,
  orchestrate,
  sceneNames,
  stageMap,
  styles,
  validateConcept,
  type Concept,
  type Direction,
} from './score';
import { isLauncher, type StudioAudio } from './audio';

type ClockInfo = {
  track: string;
  timeline: boolean;
  position?: number;
  duration?: number;
  playing?: boolean;
};
import { localRequest } from './directorRequest';
export { localRequest } from './directorRequest';
import { aiArc } from './arcPlan';
import { LiveArc } from './arcLive';
import { scanArc, type ArcEvidence } from './arcMusic';
import type { ArcLook } from './arcLook';
import { type ArcStyle } from './arcDesign';

const plans = new Map<string, Concept>();
const memory = new Map<string, Moment[]>();
function remember<T>(map: Map<string, T>, key: string, data: T) {
  if (map.size >= 40) map.delete(map.keys().next().value!);
  map.set(key, data);
}
function timelineRows(live: Moment[], duration: number): Moment[] {
  const list = live.filter((m) => m.time >= 0 && m.time < duration).slice(-510);
  if (list.length && list[0].time > 0)
    list.unshift(moment('intro', 0, 'Opening before live input was connected.', 0.28));
  return list;
}

export class Director {
  private readonly sampleWheels: boolean;
  get freshWheels() {
    return this.sampleWheels && this.audio.recordingHash !== recordingHash &&
      this.show.beatSha256 !== recordingHash && !!releaseSampleWheels(this.show);
  }
  /** Only the untouched sample wheel demonstration may be retired on a new song. */
  get originalCues() {
    return this.freshWheels ? this.show.cues.map(({tracking, ...cue}) => cue) : this.show.cues;
  }
  direction = { ...initialDirection };
  brief = '';
  variation = 0;
  automatic = true;
  concept = builtIn('prism');
  track = '';
  job = '';
  problem = '';
  scanIssue = '';
  held = false;
  listMode: 'cues' | 'looks' = 'cues';
  listener = new Listener();
  pointer = 0;
  seconds = 0;
  duration = 120;
  synced = false;
  map?: SongMap;
  rows: Moment[] = [];
  moments: Moment[] = [];
  cues: Cue[] = [];
  active = moment('intro', 0, 'Listening for the first phrase');
  cue!: Cue;
  previous?: Cue;
  elapsed = 0;
  age = 0;
  mix = 1;
  private fadeAge = 0;
  private fade = 0;
  private available: StageGroupRole[] = [];
  private rig: Inventory;
  private abort = new AbortController();
  private writing?: AbortController;
  private lastMs = 0;
  private trackPoll = 0;
  private frozen = false;
  private planAt = 0;
  private lastPosition = 0;
  private memoryKey = '';
  private replay: Moment[] = [];
  private scoreStamp = 0;
  private occurrence = 0;
  private clips: Moment[] = [];
  private heard = false;
  private responseDrawn = false;
  private startedAt = 0;
  private recorded = new WeakMap<Moment, Cue>();
  private liveArc?: LiveArc;
  private version = 0;
  private readonly startingDirection: string;
  private authored = false;
  private readings?: { rows: Moment[]; data: ArcEvidence[]; bpm: number };
  private decisions?: Map<Moment, ArcLook>;
  arcStory = '';
  get scoringFile() {
    return (
      !!this.map &&
      this.audio.source === 'file' &&
      this.automatic &&
      this.direction.articulation !== 'sections'
    );
  }
  get canStop() {
    return !!this.job && !!this.writing && !this.writing.signal.aborted && this.job !== 'Scanning the track';
  }
  analysisFile?: unknown;
  async separate() {
    const file = this.audio.pickedFile;
    if (!isLauncher() || !file || !this.map) throw Error('Scan an audio file in local Studio first.');
    if (file.size > 160 * 1024 * 1024 || this.map.duration > 900 || this.map.duration < 5)
      throw Error('Choose 5 seconds to 15 minutes of music up to 160 MiB.');
    if (this.pending) throw Error('Wait for the current scan or stop scoring first.');
    this.writing?.abort();
    this.writing = new AbortController();
    const signal = this.writing.signal;
    this.job = 'Separating instruments locally · first use downloads weights';
    this.planAt = 0;
    this.problem = '';
    this.redraw();
    try {
      const res = await fetch('http://127.0.0.1:5197/api/stems', {
        method: 'POST', body: file, headers: { 'X-Studio-Input': 'stems', 'Content-Type': 'application/octet-stream' },
        credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(1220000)]),
      });
      const data = await res.json();
      if (signal.aborted || file !== this.audio.pickedFile) return;
      if (!res.ok) throw Error(data.error || 'Local analysis failed.');
      this.attachStudy(data);
    } catch (error) {
      if (!signal.aborted) this.problem = error instanceof TypeError
        ? 'Open the local Studio launcher with instrument analysis installed.' : String(error);
    } finally {
      if (!signal.aborted) {
        this.job = '';
        this.redraw();
      }
    }
  }
  stopScoring() {
    if (!this.canStop) return;
    this.writing?.abort();
    this.planAt = 0;
    this.job = '';
    this.problem = 'Stopped scoring. The last complete looks are still available.';
    this.redraw();
  }
  /** Build the phrase palette first, then stage one atomic per-cue revision.
   * Neither a partly completed batch nor a stale scan can replace the playing score. */
  private async setConcept(concept: Concept, signal: AbortSignal, check: () => void) {
    if (signal.aborted) return;
    if (!this.scoringFile || !this.map || !this.audio.fileBuffer) {
      this.concept = concept;
      this.decisions = undefined;
      this.arcStory = '';
      this.job = '';
      this.rebuild();
      return;
    }
    this.job = 'Reading individual cues';
    const prior = this.decisions;
    // Let the first section design play while the model works. When retrying
    // a finished score, keep the entire previous performance playing instead.
    if (!prior) {
      this.concept = concept;
      this.rebuild();
    } else this.redraw();
    const rows = this.map.moments;
    // Retries must expose exactly the same preserved controls and locked
    // context to aiArc as the first pass, even while the old draft is playing.
    const cues = prior ? rebuildProgram(this.originalCues, this.compose(this.map, concept)) : this.cues;
    const s = { ...this.show, cues, bpm: this.bpm, beatOffset: this.map.offset, duration: this.duration };
    try {
      if (this.readings?.rows !== rows || this.readings.bpm !== s.bpm) {
        const data = await scanArc(this.audio.fileBuffer, s, signal);
        if (signal.aborted) return;
        check();
        this.readings = { rows, data, bpm: s.bpm };
      }
      const style: ArcStyle = (
        {
          prism: 'festival',
          candy: 'spectrum',
          nocturne: 'noir',
          velvet: 'intimate',
          chrome: 'pulse',
          ice: 'noir',
          lagoon: 'tide',
          inferno: 'festival',
        } as const
      )[this.direction.style];
      const story =
        this.brief.trim() ||
        'Score the song in the style of ' +
          styles[this.direction.style] +
          '. Vary the motion with the percussion and connect repeated melodies. ' +
          concept.story;
      const plan = await aiArc(
        s,
        this.readings.data,
        rows.map((_, i) => i),
        style,
        story,
        signal,
        (n, count) => {
          check();
          this.job = 'Directing cues · ' + n + ' / ' + count;
          this.redraw();
        },
      );
      if (signal.aborted) return;
      check();
      this.concept = concept;
      const decisions = new Map<Moment, ArcLook>();
      rows.forEach((m, i) => {
        const look = plan.show.cues[i].arc;
        if (look && !look.locked) decisions.set(m, look);
      });
      this.decisions = decisions;
      this.arcStory = plan.story;
      this.job = '';
      this.rebuild();
    } catch (e) {
      if (signal.aborted) return;
      this.job = '';
      this.problem =
        (prior ? 'Previous score retained. ' : 'Section looks retained. ') +
        (e instanceof Error ? e.message.slice(0, 135) : 'Per-cue scoring was unavailable.');
      this.redraw();
    }
  }
  get revision() {
    return this.version;
  }
  get live() {
    return !this.audio.seekable;
  }
  get bpm() {
    return (
      (this.audio.manualTempo ? this.audio.bpm : this.map?.bpm || this.listener.bpm || this.audio.bpm) ||
      this.show.bpm
    );
  }
  get replayCount() {
    return this.synced ? this.replay.length : 0;
  }
  get mapped() {
    return !!this.map;
  }
  get pinned() {
    return this.held;
  }
  get looks() {
    return this.concept.looks;
  }
  get look() {
    return this.looks[chapters.indexOf(this.active.scene)];
  }
  get timebase() {
    return this.live ? this.elapsed : this.audio.time;
  }
  get pending() {
    return this.audio.loading || !!this.job;
  }
  get ready() {
    return !this.audio.loading && this.hasFixtures && (this.mapped || (this.live && this.heard));
  }
  // Opening Director on a demo, seeking and auditioning a look are reversible.
  // A take, custom score or marked hit cannot be reconstructed by reopening it.
  get hasDraft() {
    if (!this.hasFixtures) return false;
    if (this.live) return this.heard;
    return this.authored || this.canStop || (!!this.audio.pickedFile && !this.audio.recordingHash) ||
      !!this.analysisFile || !!this.concept.model ||
      !!this.arcStory || JSON.stringify(this.direction) !== this.startingDirection;
  }
  get hasFixtures() {
    return !!this.available.length;
  }
  get groupCount() {
    return this.available.length;
  }
  get count() {
    return this.map
      ? this.cues.length
      : this.heard
        ? timelineRows(this.rows, this.synced ? this.duration : Infinity).length
        : 0;
  }
  private browserScore() {
    const passages = this.map?.moments ?? (this.clips.length ? this.clips : this.rows.slice(-8));
    return musicScore(
      this.direction.style,
      this.variation,
      this.bpm,
      passages,
      this.available,
      this.map?.profile,
    );
  }
  private setEngine() {
    if (!isLauncher()) this.direction.quality = 'offline';
    this.automatic = this.direction.quality !== 'offline';
  }
  get layers() {
    return this.cue?.layers || [];
  }

  constructor(
    readonly audio: StudioAudio,
    readonly show: Show,
    readonly invalidate: () => void,
    settings?: { direction: Direction; brief: string; automatic: boolean; variation: number },
  ) {
    // Start an unrelated track without the demo's timed wheel moves. The saved
    // score remains intact until the operator keeps a draft. An edit, even
    // on one lane, disables the sample exception for the entire stack.
    this.sampleWheels = audio.recordingHash !== recordingHash && show.beatSha256 !== recordingHash &&
      !!releaseSampleWheels(show);
    if (settings) {
      this.direction = { ...settings.direction };
      this.automatic = settings.automatic;
      this.brief = settings.brief;
      this.variation = settings.variation;
    }
    this.available = activeRoles(show.fixtures);
    this.rig = inventory(show.fixtures);
    this.duration = show.duration;
    this.setEngine();
    this.startingDirection = JSON.stringify(this.direction);
    this.track = audio.title;
    this.concept = builtIn(this.direction.style, this.variation);
    this.cue = orchestrate(this.active, this.concept, this.direction, this.available);
    fitGenerated([this.cue],this.rig);
    if (audio.recordingHash === recordingHash) {
      // The measured phrase map is available before monitor decoding, even
      // offline. Keep the same real drop points when the Director re-scores.
      this.map = recordingMap();
      this.duration = this.map.duration;
      this.concept = this.browserScore();
      this.rebuild();
      this.planAt = performance.now() + 1700;
    } else if (audio.source === 'demo') {
      this.map = audio.playerTrack?.bins
        ? arrangeMap(playerMap(audio.playerTrack.bins, audio.duration, audio.bpm, audio.gridOffset))
        : audio.silentClock
          ? {
              duration: show.duration,
              bpm: audio.bpm,
              offset: audio.gridOffset,
              moments: show.cues.map((c, i) => {
                const level = c.layers.reduce((v, l) => (l.enabled ? Math.max(v, l.level) : v), 0);
                return moment(
                  i === 0
                    ? 'intro'
                    : i === show.cues.length - 1
                      ? 'outro'
                      : level < 0.35
                        ? 'breakdown'
                        : 'groove',
                  c.time,
                  'Show clock · existing cue ' + (i + 1) + ' · ' + c.name,
                  level,
                  0,
                );
              }),
            }
          : demoMap(show.duration, audio.bpm);
      this.concept = this.browserScore();
      this.rebuild();
      // Leave time to choose a real recording before reserving the model for a demo.
      this.planAt = performance.now() + 1700;
    } else if (audio.fileBuffer) {
      this.job = 'Scanning the track';
      void this.file(audio.fileBuffer);
    } else {
      this.planAt = performance.now() + 3800;
      this.rows = [this.active];
    }
  }
  private async file(buffer: AudioBuffer) {
    const signal = this.abort.signal;
    let result: SongMap;
    try {
      result = await scanTrack(buffer, signal);
    } catch {
      if (signal.aborted) return;
      result = envelopeMap(this.audio.peaks, buffer.duration, this.bpm);
      this.scanIssue = 'Detailed scan unavailable. Cues follow changes in waveform volume.';
    }
    if (signal.aborted) return;
    this.map = arrangeMap(result);
    this.duration = result.duration;
    this.seconds = this.audio.time;
    this.concept = this.browserScore();
    this.job = '';
    this.rebuild();
    if (this.automatic) void this.design();
  }
  private redraw() {
    this.version++;
    this.invalidate();
  }
  dispose() {
    this.abort.abort();
    this.writing?.abort();
    this.planAt = 0;
  }
  private async metadata() {
    this.trackPoll = Infinity;
    const signal = this.abort.signal;
    try {
      const data: ClockInfo = await localRequest('track', {}, signal);
      if (signal.aborted || !this.audio.playing) return;
      if (!data?.track) {
        this.unsynced();
        return;
      }
      const changed = this.track !== data.track;
      const locked =
        data.timeline &&
        Number.isFinite(data.position) &&
        Number.isFinite(data.duration) &&
        data.duration! > 1;
      const jump = locked && Math.abs(this.seconds - data.position!) > 1.7;
      const hasLock = !!locked;
      if (!hasLock) this.unsynced();
      const identity = hasLock ? data.track + '|' + Math.round(data.duration!) : '';
      const newClock = hasLock && identity !== this.memoryKey;
      if (changed || jump || newClock) {
        this.seconds = hasLock ? Math.max(0, data.position!) : 0;
        this.lastPosition = this.seconds;
        this.startedAt = this.seconds;
        this.synced = hasLock;
        this.duration = hasLock ? data.duration! : this.show.duration;
        this.track = data.track.slice(0, 512);
        this.listener = new Listener();
        this.replay = [];
        this.memoryKey = identity;
        this.scoreStamp = 0;
        if (this.memoryKey) this.replay = [...(memory.get(this.memoryKey) ?? [])];
        if (changed || newClock) this.liveArc?.reset();
        this.rows = changed || newClock ? [] : this.rows.filter((row) => row.time < this.seconds - 0.05);
        this.held = false;
        this.occurrence = 0;
        this.clips = [];
        if (changed) {
          this.heard = false;
          this.responseDrawn = false;
          this.writing?.abort();
          this.concept = builtIn(this.direction.style, this.variation);
          this.job = '';
          this.problem = '';
          this.planAt = performance.now() + 2700;
        }
        this.switchTo(moment('intro', this.seconds, 'Listening to the current passage', 0.49, 0.45), 0.5);
        this.redraw();
      } else if (hasLock) {
        if (!this.synced) {
          this.synced = true;
          this.redraw();
        }
        this.seconds += clamp((data.position! - this.seconds) * 0.55, -0.3, 0.3);
      }
      this.frozen = hasLock && data.playing === false;
    } catch {
      // Beat playback continues using local levels if the title service is offline.
      this.unsynced();
    } finally {
      this.trackPoll = performance.now() + 1300;
    }
  }
  private unsynced() {
    this.frozen = false;
    if (this.synced) {
      this.synced = false;
      this.redraw();
    }
  }
  toggleList(mode: 'cues' | 'looks') {
    this.listMode = mode;
    this.redraw();
  }
  // Compare only at inference boundaries, never in the frame loop. Playback
  // position, holds and the live detector's changing tempo are not edits.
  private checkRequest() {
    const route = session();
    const map = this.map;
    const rows = map?.moments;
    const recording = () => this.audio.recordingHash ?? this.audio.pickedFile;
    const file = recording();
    const settings = () => JSON.stringify([
      this.brief, this.track, this.audio.source,
      this.audio.manualTempo, this.audio.gridOffset, this.live && !this.audio.manualTempo ? undefined : this.bpm,
      this.direction, this.variation,
    ]);
    const program = () => JSON.stringify([this.show.duration, this.show.cues, this.show.fixtures]);
    const original = settings(), source = program();
    return () => {
      if (route !== session()) throw Error('AI connections changed. Compose again with the new model.');
      if (
        map !== this.map || rows !== this.map?.moments || original !== settings() ||
        file !== recording() || source !== program()
      )
        throw Error('Direction, score or rig changed. Generate again with the latest edits.');
    };
  }
  private requestKey() {
    return JSON.stringify([
      this.track,
      this.audio.source,
      this.duration,
      this.bpm,
      this.audio.gridOffset,
      this.audio.recordingHash ?? (this.audio.pickedFile && reference(this.audio.pickedFile)),
      this.map?.study && studyBrief(this.map.study),
      this.brief,
      this.map?.study?.sha256,
      this.direction.style,
      this.direction.quality,
      this.available,
      this.rig.byGroup,
      this.variation,
      this.map?.moments.slice(0, 90),
    ]);
  }
  async design(fresh = false, develop = false) {
    this.available = activeRoles(this.show.fixtures);
    this.rig = inventory(this.show.fixtures);
    if (!this.available.length) {
      this.problem = 'Enable a fixture to direct the show.';
      this.redraw();
      return;
    }
    if (this.audio.source === 'file' && !this.map && !this.scanIssue) return;
    if (this.live && !this.heard) {
      this.problem = 'Play music first. The Director needs sound to generate a live show.';
      this.redraw();
      return;
    }
    if (fresh && !develop) this.authored = true;
    this.setEngine();
    if (!this.automatic) {
      if (fresh) {
        this.variation++;
        this.held = false;
        // An explicit new variation rescores the entire recorded performance.
        this.recorded = new WeakMap();
      }
      this.styleChanged();
      return;
    }
    this.writing?.abort();
    this.writing = new AbortController();
    const signal = this.writing.signal;
    this.planAt = 0;
    if (fresh) this.variation++;
    this.problem = '';
    const key = this.requestKey();
    // An explicit route can switch providers or recover from fallback between
    // two identical briefs. Always ask that route, even on the same track.
    const routed = session();
    const check = this.checkRequest();
    const cached = routed || develop || this.live ? undefined : plans.get(key);
    if (cached) {
      await this.setConcept(cached, signal, check);
      return;
    }
    this.job = develop ? 'Scoring the return' : 'Composing with AI';
    this.redraw();
    const moments =
      this.map?.moments.slice(0, 90) ??
      [...this.rows.slice(-16), ...this.clips.slice(-10)].sort((a, b) => a.time - b.time);
    try {
      const continuity = develop
        ? ' Develop the next act from "' +
          this.concept.title +
          '". ' +
          this.concept.story +
          ' Transform the opening motif ' +
          this.concept.looks[0].colors.join(' ') +
          ' using the measured changes.'
        : '';
      const data = await localRequest(
        'direct',
        {
          deep: this.direction.quality === 'deep',
          track: this.track.slice(0, 512),
          brief: (this.brief + continuity + (this.map?.study ? studyBrief(this.map.study) : '')).slice(0, 1560),
          style: styles[this.direction.style],
          roles: this.available,
          equipment: this.rig.byGroup,
          live: this.live,
          variation: this.variation,
          bpm: this.bpm,
          moments,
        },
        signal,
      );
      if (signal.aborted || this.abort.signal.aborted) return;
      check();
      const concept = validateConcept(data, this.available);
      if (develop) {
        // The current live look must finish on its own clock. Only score future entrances.
        concept.looks[chapters.indexOf(this.active.scene)] = this.look;
        this.concept = concept;
        this.job = '';
        this.redraw();
        return;
      }
      if (!routed && !this.live) remember(plans, key, concept);
      await this.setConcept(concept, signal, check);
    } catch (e) {
      if (signal.aborted || this.abort.signal.aborted) return;
      this.job = '';
      this.problem =
        e instanceof TypeError
          ? 'Open the Windows launcher for AI.'
          : String(e instanceof Error ? e.message : e).slice(0, 150);
      this.redraw();
    }
  }
  styleChanged() {
    this.decisions = undefined;
    this.arcStory = '';
    this.setEngine();
    this.writing?.abort();
    this.concept = this.browserScore();
    this.problem = '';
    this.job = this.audio.fileBuffer && !this.map && !this.scanIssue ? 'Scanning the track' : '';
    this.rebuild();
    this.planAt = this.automatic ? performance.now() + 650 : 0;
  }
  attachStudy(raw: unknown) {
    const file = this.audio.pickedFile;
    if (!file || !this.map) throw Error('Scan a music file first.');
    const study = readStudy(raw, reference(file).sha256, this.map.duration);
    this.map = withStudy(this.map, study);
    this.analysisFile = raw;
    this.scanIssue = '';
    this.rebuild();
  }
  // Keep generated IDs separate from the saved cue IDs which rebuildProgram
  // may restore. A new hit at the same index is a different musical moment.
  private readonly draftIds = new WeakMap<Moment, { cue: string; layers: Map<string, string> }>();
  private identifyDraft(m: Moment, cue: Cue) {
    let ids = this.draftIds.get(m);
    if (!ids) {
      ids = { cue: cue.id, layers: new Map() };
      this.draftIds.set(m, ids);
    }
    cue.id = ids.cue;
    const seen = new Map<string, number>();
    for (const layer of cue.layers) {
      // Lead and Gather include the palette name. The role and target survive
      // a regrade even when optional effects appear or change stack order.
      const role = paletteRole(layer.name) ?? layer.name;
      const key = JSON.stringify([role, layer.target, layer.mask]);
      const n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      const slot = key + ':' + n;
      const id = ids.layers.get(slot);
      if (id) layer.id = id;
      else ids.layers.set(slot, layer.id);
    }
  }
  private compose(map: SongMap, concept: Concept) {
    // Onsets are in seconds. Recompute their beat positions when the user
    // overrides the playback grid, without touching the measured source map.
    const clock = map.hits?.length && this.audio.manualTempo ? { ...map, bpm: this.bpm } : map;
    const cues = stageMap(clock, concept, this.direction, this.available, this.show.fixtures);
    directCommercialStage(cues, clock.moments, this.show, this.direction);
    fitGenerated(cues, this.rig);
    cues.forEach((cue, i) => this.identifyDraft(map.moments[i], cue));
    if (!this.freshWheels) carryTracking(this.show.cues, cues);
    return cues;
  }
  rebuild() {
    if (this.map) {
      this.moments = this.map.moments;
      this.cues = this.compose(this.map, this.concept);
      const counts = new Map<Scene, number>();
      if (this.decisions)
        this.cues.forEach((c, i) => {
          const moment = this.moments[i],
            look = this.decisions!.get(moment);
          if (!look) return;
          // Describe the actual passage, so changing the palette or envelope later
          // never leaves a cue with a conflicting color in its name.
          const n = (counts.get(moment.scene) ?? 0) + 1;
          counts.set(moment.scene, n);
          const j = this.readings?.rows === this.moments ? i : (this.readings?.rows.indexOf(moment) ?? -1);
          const m = this.readings?.data[j];
          if (m) {
            const first = m.repeat === undefined ? -1 : this.moments.indexOf(this.readings!.rows[m.repeat]);
            const accent =
              first >= 0
                ? 'Return of ' + (first + 1)
                : m.energy <= 16
                  ? 'Space'
                  : m.rise > 25
                    ? 'Rising energy'
                    : m.rise < -25
                      ? 'Release'
                      : m.attacks > 72
                        ? 'Percussion'
                        : m.bass > m.air + 18
                          ? 'Low end'
                          : m.air > m.bass + 18
                            ? 'High end'
                            : m.tone > m.attacks
                              ? 'Sustain'
                              : 'Rhythm';
            c.name = sceneNames[moment.scene] + ' ' + n + ' · ' + accent;
          }
          const { rule, rainbow } = this.direction;
          // Manual harmony and spectrum choices always win over the draft.
          const release =
            (moment.scene === 'finale' && rainbow === 'finale') ||
            ((moment.scene === 'drop' || moment.scene === 'finale') && rainbow === 'peaks');
          const restore = rule !== 'auto' || release || (look.palette === 'rainbow' && rainbow !== 'story');
          c.arc = restore ? { ...look, palette: 'source' } : { ...look };
          if (restore) delete c.arc.reason;
        });
      this.cues = rebuildProgram(this.originalCues, this.cues);
      this.pointer = cueAt(this.cues, this.seconds);
      if (!this.held) this.active = this.moments[this.pointer];
    }
    this.switchTo(this.active, 0.5, false);
    this.redraw();
  }
  private switchTo(m: Moment, fade?: number, record = true) {
    this.previous = this.cue;
    this.active = m;
    if (record && this.live) {
      if (!this.concept.model && this.heard && this.clips.length) this.concept = this.browserScore();
      const end = this.rows.at(-1);
      if (end && m.time <= end.time + 0.04) this.rows.pop();
      if (!this.rows.length || m.time > this.rows.at(-1)!.time) this.rows.push(m);
      if (this.rows.length > 510) this.rows.shift();
      if (
        this.synced &&
        this.memoryKey &&
        (m.scene === 'drop' || m.scene === 'finale') &&
        !m.reason.startsWith('Reprise')
      ) {
        const hits = memory.get(this.memoryKey) ?? [];
        if (!hits.some((x) => Math.abs(x.time - m.time) < 4)) {
          remember(memory, this.memoryKey, [...hits, m].sort((a, b) => a.time - b.time).slice(-64));
        }
      }
    }
    const offline = this.map && !this.held && this.moments[this.pointer] === m;
    this.cue = offline
      ? this.cues[this.pointer]
      : orchestrate(m, this.concept, this.direction, this.available, this.occurrence);
    if (!offline) fitGenerated([this.cue],this.rig);
    if (this.live && !this.held && this.rows.includes(m)) this.recorded.set(m, this.cue);
    this.age = Math.max(0, this.seconds - m.time);
    this.fadeAge = 0;
    this.fade = fade ?? cueDuration(this.cue);
    if (!record && this.age > 1) this.fade = Math.min(0.52, this.fade);
    if (record) {
      this.occurrence++;
      this.redraw();
    }
  }
  trigger(scene: Scene, pin = true) {
    this.held = pin;
    if (!pin && this.live) this.heard = true;
    const m = pin
      ? moment(scene, this.seconds, 'Manual look · choose Follow to release.')
      : this.listener.force(scene, this.seconds, 'Marked by the operator.');
    this.switchTo(m, scene === 'drop' || scene === 'finale' ? 0 : 0.34, !pin);
    if (!pin && this.map) {
      this.authored = true;
      if (this.canStop) this.stopScoring();
      const n = this.map.moments.filter((x) => Math.abs(x.time - m.time) > 0.12 || x.time === 0);
      m.time = clamp(m.time, 0, this.duration - 0.001);
      if (m.time < 0.12) m.time = 0;
      if (m.time === 0) n.shift();
      this.map.moments = [...n, m].sort((a, b) => a.time - b.time).slice(0, 510);
      this.rebuild();
      this.fade = 0;
    }
    this.redraw();
  }
  toggleHold() {
    this.held = !this.held;
    if (!this.held) {
      if (this.map) {
        this.pointer = cueAt(this.cues, this.seconds);
        this.switchTo(this.moments[this.pointer], 0.35, false);
      } else if (this.listener.scene !== this.active) this.switchTo(this.listener.scene, 0.43, false);
    }
    this.redraw();
  }
  seek(i: number) {
    if (!this.map) return;
    this.held = false;
    const m = this.moments[clamp(i, 0, this.moments.length - 1)];
    this.audio.seek(((m.time + 1e-7) / this.duration) * this.audio.duration);
    this.seconds = m.time;
    this.pointer = clamp(i, 0, this.cues.length - 1);
    this.switchTo(m, 0, false);
    this.redraw();
  }
  get snapshot() {
    if (this.map) return { cues: structuredClone(this.cues), duration: this.duration };
    if (!this.heard) throw Error('Play music before keeping live cues.');
    const duration = this.synced ? this.duration : Math.min(86400, Math.max(1, this.seconds + 0.5));
    const moments = timelineRows(this.rows, duration);
    if (!moments.length) throw Error('Wait for a phrase before keeping the show.');
    const compiled = stageMap(
      { moments, duration, bpm: this.bpm, offset: 0 },
      this.concept,
      this.direction,
      this.available,
    );
    const cues = compiled.map((c, i) => {
      const copy = structuredClone(this.recorded.get(moments[i]) ?? c);
      const reading = this.liveArc?.read(copy.time, moments[i + 1]?.time ?? duration);
      if (reading) copy.live = reading;
      return copy;
    });
    directCommercialStage(cues, moments, this.show, this.direction);
    fitGenerated(cues,this.rig);
    if (!this.freshWheels) carryTracking(this.show.cues, cues);
    return { cues: rebuildProgram(this.originalCues, cues), duration };
  }
  update(a: AudioAnalysisFrame, now: number, t: number) {
    // A background music tab can throttle rendering. The recorded live cue
    // clock must still include the elapsed time when Studio returns to focus.
    const dt = this.lastMs
      ? clamp((now - this.lastMs) / 1000, 0, this.live && !this.synced ? 86400 : 0.25)
      : 0;
    this.lastMs = now;
    const playing = this.audio.playing;
    if (isLauncher() && this.audio.source === 'spotify' && playing && now > this.trackPoll)
      void this.metadata();
    if (
      this.planAt &&
      now >= this.planAt &&
      (!this.live || (playing && !this.frozen && this.listener.energy > 0.035))
    ) {
      this.planAt = 0;
      if (this.automatic) void this.design();
    }
    if (playing && !this.frozen) {
      this.elapsed += dt;
      this.age += dt;
    }
    this.fadeAge += dt;
    this.mix = !this.previous || !this.fade ? 1 : clamp(this.fadeAge / this.fade);
    if (this.mix >= 1) this.previous = undefined;
    if (!this.live) this.seconds = this.audio.source === 'file' ? this.audio.time : t;
    else if (playing && !this.frozen) this.seconds += dt;
    if (this.map) {
      const ix = cueAt(this.cues, this.seconds);
      if (!this.held && ix !== this.pointer) {
        this.pointer = ix;
        this.switchTo(
          this.moments[ix],
          this.audio.playing && this.seconds - this.moments[ix].time < 0.19 ? undefined : 0,
          false,
        );
        this.redraw();
      }
      if (!this.held) this.age = Math.max(0, this.seconds - this.active.time);
    } else if (playing && !this.frozen && this.live) {
      const next = this.listener.update(a, this.seconds, this.audio.meter);
      (this.liveArc ??= new LiveArc()).push(this.seconds, a, this.listener);
      const first = !this.heard && this.listener.energy > 0.035;
      if (first || (this.heard && (this.seconds - this.scoreStamp > 1 || this.seconds < this.scoreStamp))) {
        this.scoreStamp = this.seconds;
        this.clips.push({
          ...this.listener.scene,
          time: Math.min(86400, this.seconds),
          ...this.listener.recentLevels(this.seconds),
          reason: 'Average spectrum over the last second.',
        });
        this.clips = this.clips.slice(-10);
      }
      if (first) {
        this.heard = true;
        this.problem = '';
        if (!this.concept.model) {
          this.concept = this.browserScore();
          this.rebuild();
        } else this.redraw();
      }
      const reprise =
        this.synced && this.replay.find((m) => m.time > this.lastPosition && m.time <= this.seconds);
      const gap =
        this.synced &&
        this.replay.find((m) => m.time - 0.2 > this.lastPosition && m.time - 0.2 <= this.seconds);
      if (!this.held) {
        if (
          reprise &&
          this.seconds - this.listener.scene.time < 5 &&
          ['drop', 'finale'].includes(this.listener.scene.scene)
        ) {
          /* existing hit */
        } else if (reprise)
          this.switchTo(
            this.listener.force(reprise.scene, this.seconds, 'Reprise · remembered bass return.', 0.92),
            0,
          );
        else if (gap && !next)
          this.switchTo(
            moment('suspense', this.seconds, 'Reprise · make space for the returning hit.', 0.1),
            0.08,
          );
        else if (next && this.heard) this.switchTo(next);
      }
      this.lastPosition = this.seconds;
    }
    if (
      this.live &&
      this.automatic &&
      !this.responseDrawn &&
      !this.job &&
      this.concept.model &&
      this.seconds - this.startedAt > 28 &&
      this.rows.length >= 4 &&
      this.rows.some((m) => m.scene === 'drop' || m.scene === 'build') &&
      !this.held
    ) {
      this.responseDrawn = true;
      void this.design(true, true);
    }
    if (!this.fade) this.mix = 1;
    else if (this.fadeAge === 0) this.mix = 0;
    const hit = this.active.scene === 'drop' || this.active.scene === 'finale';
    const horizon = this.map?.moments[this.pointer + 1]?.time;
    const tension =
      this.active.scene === 'build'
        ? horizon
          ? clamp(this.age / Math.max(0.25, horizon - this.active.time))
          : Math.max(this.listener.tension, clamp(this.age / 10))
        : 0;
    const pulse = this.audio.manualTempo
      ? undefined
      : this.map
        ? ((this.seconds - this.map.offset) * this.map.bpm) / 60
        : this.listener.beatAt(this.seconds);
    const beat = Math.floor(Math.max(0, pulse ?? 0));
    return {
      ...a,
      ...(pulse !== undefined ? { beatCount: beat, barBeat: beat % 4, barCount: Math.floor(beat / 4) } : {}),
      bpmEstimate: this.bpm,
      beatPhase: pulse === undefined ? a.beatPhase : ((pulse % 1) + 1) % 1,
      buildTension: tension,
      dropImpact: hit ? Math.exp(-this.age * 3) : 0,
    };
  }
}
