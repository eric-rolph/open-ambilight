import { dialog as root, icon, esc, clock, pad, download } from './ui';
import { clamp, cueAt, type Show } from './model';
import { isLauncher } from './audio';
import { refView } from './referenceView';
import { filmLink, filmStudy, films, type Film } from './referenceStudies';
import { interpret, directReference, type Design } from './referenceDirector';
import {
  makeStudy,
  compileStudy,
  paintReference,
  frameTimes,
  readStudy,
  saveStudy,
  styles,
  alternatives,
  type Study,
  type StudyFrame,
  type FadeShape,
  type Placement,
} from './referenceScore';
import {
  openReference,
  scanReference,
  selectMoments,
  readVisual,
  type ReferenceReader,
  type Crop,
} from './referenceReader';
import { pickShots, shotChanges } from './referenceShots';
import { rehearse, type PassageReview } from './referenceRehearsal';
import {
  editPoint,
  reviewTrack,
  type SpanSample,
  type Observation,
  type View,
  maxScoreSize,
  observations,
  replaceFrames,
  trackStudy,
} from './referenceTrack';
import { capturePreview } from './referenceProbe';
import { compareVisual, transitionGap, type Visual, type Gap } from './referenceMetrics';
import { fileProbe } from './fileProbe';
import { embedPassage, overlaps, cuesInside, type ReferencePassage } from './referencePassages';
import { ReferenceConflict, type LinkedPassage } from './referenceMerge';
import { serializeTourShow } from './tourShow';
import './motionPanel.css';
import './referencePanel.css';

type Track = { buffer?: AudioBuffer; bpm: number; offset: number; sensitivity: number };
type Revision = { study: Study; place: Placement };
type Result = {
  source: number;
  label: string;
  cut: boolean;
  target: Visual;
  before: Visual;
  draft: Visual;
  after: Visual;
  baselineGap: Gap;
  draftGap: Gap;
  afterGap: Gap;
  renderer: string;
  size: number[];
  transition?: Record<'before' | 'draft' | 'after', ReturnType<typeof transitionGap>>;
};
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const field = (key: string) => el<HTMLInputElement>('rf-' + key);
const value = (key: string) => field(key).value.trim();
const put = (key: string, v: number | string) => {
  field(key).value = String(v);
};
const button = (id: string) => el<HTMLButtonElement>(id);
const on = (id: string, pressed: boolean) => button(id).setAttribute('aria-pressed', String(pressed));
const say = (id: string, text: string) => {
  if (el(id).textContent !== text) el(id).textContent = text;
};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const percent = (x: number) => Math.round(x * 100) + '%';
const fmt = (n: number) => String(+n.toFixed(3));
const gapKeys = { level: 'Brightness', color: 'Color', coverage: 'Coverage', space: 'Distribution' };
function number(key: string) {
  const f = field(key);
  if (!f.checkValidity() || !Number.isFinite(f.valueAsNumber))
    throw Error('Check ' + key + ' · allowed range ' + f.min + ' to ' + f.max + '.');
  return f.valueAsNumber;
}
function crop(): Crop {
  const [x, y, w, h] = ['left', 'top', 'width', 'height'].map((k) => number(k) / 100);
  if (x + w > 1.000001 || y + h > 1.000001) throw Error('Keep the crop inside the picture.');
  return { x, y, w, h };
}
function map(v: Visual) {
  return v.grid
    .map((g, k) => {
      const shade = v.zones[Math.floor((k % 6) / 2)];
      return `<i style="background:${shade};filter:brightness(${clamp(g * 4, 0.09, 2.5)})"></i>`;
    })
    .join('');
}
export function openReferenceStudio(
  source: Show,
  from: number,
  apply: (show: Show, index: number) => void,
  soundtrack: Track,
  first: Film = 'cabin',
  render?: { settings: import('./gpu/quality').Settings; change: (room: number) => void },
) {
  if (!source.fixtures.some((f) => f.enabled)) throw Error('Enable fixtures to study a reference.');
  const controller = new AbortController(),
    { signal } = controller;
  const local = isLauncher();
  const music = soundtrack.buffer
    ? fileProbe(soundtrack.buffer, soundtrack.bpm, soundtrack.offset, soundtrack.sensitivity)
    : undefined;
  const saved = source.referencePassages ?? [];
  let linked: LinkedPassage | undefined;
  const selectedStudy = () => (linked ? 'saved-' + saved.indexOf(linked.passage) : (key ?? 'measured'));
  let key: Film | undefined = first,
    reader: ReferenceReader | undefined;
  let state: Revision,
    chosen = 0,
    draft = source,
    report: Result[] = [];
  let original = false,
    running = false,
    at = 0,
    epoch = 0,
    last = 0;
  let work: AbortController | undefined, forced: { show: Show; at: number } | undefined;
  let proposed: StudyFrame[] | undefined,
    problem = '',
    dirty = false;
  let playingVideo = false;
  const prev: Revision[] = [],
    next: Revision[] = [];
  const frames = () => state.study.frames;
  const frame = () => frames()[chosen];
  const schedule = () => frameTimes(state.study, state.place);
  const time = () => schedule()[chosen].at;
  const status = (msg: string, warn = false) => {
    say('cm-status', msg);
    el('cm-status').title = msg;
    el('cm-status').classList.toggle('cm-warn', warn);
  };
  const error = (err: unknown) => {
    if (!signal.aborted) status(message(err), true);
  };
  function act(id: string, fn: () => void, event = 'click') {
    el(id)?.addEventListener(
      event,
      () => {
        if (work && id !== 'rf-stop' && id !== 'cm-close') return;
        try {
          fn();
        } catch (e) {
          if (e instanceof ReferenceConflict) draw();
          error(e);
        }
      },
      { signal },
    );
  }
  function playable() {
    return reader?.element instanceof HTMLVideoElement ? reader.element : undefined;
  }
  function jumpVideo(t: number) {
    if (!reader || work || !reader.duration) return;
    const v = playable();
    v?.pause();
    playingVideo = false;
    void reader.seek(clamp(t, 0, reader.duration), signal).catch((e) => {
      if (e?.name !== 'AbortError') error(e);
    });
  }
  let stopAfter: number | undefined;
  function resume(yes: boolean) {
    stopAfter = undefined;
    running = yes;
    epoch = performance.now() - (at - state.place.start) * 1000;
    last = 0;
    button('cm-play').innerHTML = icon(yes ? 'Pause' : 'Play');
    const v = playable();
    if (!yes) {
      v?.pause();
      playingVideo = false;
    } else if (v) {
      const rate = state.study.length / state.place.length;
      if (rate >= 0.25 && rate <= 4) {
        v.playbackRate = rate;
        v.currentTime = frames()[0].source + (at - state.place.start) * rate;
        playingVideo = true;
        void v.play().catch(() => {
          playingVideo = false;
        });
      }
    }
  }
  function view(before: boolean) {
    original = before;
    on('cm-before', before);
    on('cm-after', !before);
  }
  function busy(active: boolean) {
    root.classList.toggle('rf-working', active);
    for (const node of root.querySelectorAll<HTMLElement>(
      '.cm-scroll,.cm-tabs,.cm-title,.cm-stage-bar,.cm-transport,.cm-bank,#rf-tiles',
    ))
      node.inert = active;
    for (const id of ['rf-measure', 'rf-fit', 'cm-download', 'cm-save'])
      button(id).disabled = active || !!problem;
    button('cm-undo').disabled = active || !prev.length;
    button('cm-redo').disabled = active || !next.length;
    button('rf-stop').hidden = !active;
  }
  async function run(fn: (job: AbortSignal) => Promise<void>) {
    if (work) return;
    resume(false);
    const job = (work = new AbortController());
    busy(true);
    try {
      await fn(job.signal);
    } catch (e) {
      if (!signal.aborted) {
        if (job.signal.aborted) status('Stopped. The draft is unchanged.');
        else error(e);
      }
    } finally {
      if (!signal.aborted && work === job) {
        work = undefined;
        forced = undefined;
        busy(false);
        last = 0;
        if (reader)
          jumpVideo(
            frames()[0].source + ((at - state.place.start) * state.study.length) / state.place.length,
          );
      }
    }
  }
  let pointIndex = 0,
    track: SpanSample[] = [],
    review: PassageReview | undefined;
  const onFades = () => !el('rf-fades-view').hidden;
  function timeline() {
    track = reviewTrack(state.study, state.place);
    const samples = track.filter((t) => t.key < 0);
    const useful = samples.filter((t) => t.safe);
    field('point').max = String(track.length - 1);
    button('rf-audit').disabled = !samples.length || !!problem;
    button('rf-fit-fades').disabled = !useful.length || !!problem;
    el('rf-graph').innerHTML = track
      .map((t) => {
        const v = t.point.visual;
        return `<i class="${t.point.cut ? 'rf-break ' : ''}${t.key >= 0 ? 'rf-anchor' : ''}" style="--bar:${v.colors[0]};--size:${8 + Math.sqrt(v.level) * 90}%"></i>`;
      })
      .join('');
    say(
      'rf-counts',
      samples.length
        ? useful.length + ' of ' + samples.length + ' intervening samples in continuous stage views.'
        : 'No intervening frames. Scan more samples than looks or remove a key frame.',
    );
    const has = !!review?.rows.length;
    el('rf-comparison').hidden = !has;
    if (review && has) {
      const rows = review.rows;
      const avg = (key: 'original' | 'draft' | 'after') =>
        (rows.reduce((s, r) => s + r[key], 0) / rows.length).toFixed(3);
      say('rf-total', rows.length + ' samples · mean error');
      say('rf-evolution', avg('original') + ' → ' + avg('draft') + ' → ' + avg('after'));
      say(
        'rf-updates',
        review.updates.length
          ? 'Adjusted ' + review.updates.map((j) => frames()[j].label).join(', ')
          : 'No timing changes.',
      );
    }
  }
  function currentPoint() {
    let j = track.findIndex((t) => t.at >= at);
    if (j < 0) return track.length - 1;
    return j && at - track[j - 1].at < track[j].at - at ? j - 1 : j;
  }
  function detail(j: number) {
    if (!track[j] || !onFades()) return;
    pointIndex = j;
    const t = track[j],
      p = t.point,
      sourceAt = frames()[0].source + p.time;
    const r = review?.rows.find((row) => row.index === j);
    put('point', j);
    put('view', p.view);
    field('boundary').checked = p.cut;
    field('boundary').disabled = !j;
    button('rf-earlier').disabled = !j;
    button('rf-later').disabled = j === track.length - 1;
    button('rf-add-key').disabled =
      t.key < 0 && (frames().length >= 16 || frames().some((f) => Math.abs(f.time - p.time) < 0.01));
    say('rf-add-key', t.key >= 0 ? 'Edit key frame' : 'Make key frame');
    say('rf-pos', j + 1 + ' / ' + track.length);
    say('rf-sample', p.label);
    say('rf-stamp', 'Source ' + clock(sourceAt, true));
    say('rf-change', t.reason || 'Continuous');
    el('rf-change').classList.toggle('rf-warn', p.cut || p.view !== 'stage');
    say('rf-event', p.reason ?? (p.cut ? 'First observed frame after a camera change.' : ''));
    say(
      'rf-here',
      r
        ? 'Error ' + r.original.toFixed(3) + ' → ' + r.after.toFixed(3)
        : t.key >= 0
          ? 'Key frame ' + (t.key + 1)
          : '',
    );
    if (key) el<HTMLAnchorElement>('rf-link').href = filmLink(key, sourceAt);
    if (!reader) el('rf-map').innerHTML = map(p.visual);
    metrics();
    el('rf-graph').style.setProperty('--cursor', (100 * (j + 0.5)) / track.length + '%');
  }
  function inspectPoint(j: number) {
    if (!track[j]) return;
    seek(track[j].at);
    detail(j);
  }
  function annotate(patch: Partial<Pick<Observation, 'view' | 'cut'>>) {
    const j = pointIndex;
    install({ ...state, study: editPoint(state.study, j, patch) });
    inspectPoint(j);
    status('Updated the camera notes. Recheck the passage after changing views.');
  }
  function promote() {
    const t = track[pointIndex];
    if (t.key >= 0) {
      selectTab('look');
      pick(t.key);
      return;
    }
    const p = t.point;
    if (
      p.view !== 'stage' &&
      !confirm('Create a lighting cue from this camera angle? It may omit much of the stage.')
    )
      return;
    const f = makeStudy([p], state.study.genre, 'Pin', state.study.length, frames()[0].source).frames[0];
    f.label = p.label.slice(0, 80);
    const revised = replaceFrames(
      state.study,
      [...frames(), f].sort((a, b) => a.time - b.time),
    );
    const j = revised.frames.findIndex((x) => x.time === p.time);
    revised.frames[j].design = interpret(revised.frames, revised.genre)[j];
    install({ ...state, study: revised });
    selectTab('look');
    pick(j);
    status('Added a key frame. The new look is editable.');
  }
  async function passage(fit: boolean, job: AbortSignal) {
    const previous = pointIndex;
    const result = await rehearse(
      source,
      draft,
      state.study,
      state.place,
      fit,
      async (show, t) => {
        forced = { show, at: t };
        return (await capturePreview(show, t, job)).visual;
      },
      status,
      job,
    );
    job.throwIfAborted();
    if (result.updates.length) install({ ...state, study: result.revised });
    review = result;
    timeline();
    inspectPoint(previous);
    metrics();
    view(false);
    status(
      'Checked ' +
        result.rows.length +
        ' samples between cues. ' +
        result.updates.length +
        (result.updates.length === 1 ? ' fade' : ' fades') +
        ' changed. Save the comparison in Score.',
    );
  }

  function selectTab(name: string) {
    for (const id of ['look', 'fades', 'input', 'ai', 'file']) {
      el('rf-' + id + '-view').hidden = id !== name;
      on('rf-' + id, id === name);
    }
    root.querySelector('.cm-scroll')!.scrollTop = 0;
    root.querySelector('.cm-side')!.scrollTop = 0;
    if (state) {
      filmInfo();
      if (name === 'fades') detail(currentPoint());
      else metrics();
    }
  }
  function metrics() {
    const sampled = onFades() ? track[pointIndex] : undefined;
    const result = report[sampled?.key ?? chosen];
    const average = report.length ? report.reduce((n, r) => n + r.afterGap.loss, 0) / report.length : 0;
    say('rf-stat', result ? 'Mean error ' + average.toFixed(3) + ' · ' + result.renderer : '');
    button('rf-report').disabled = !report.length && !review?.rows.length;
    const proof = el('rf-evidence');
    proof.hidden = !result;
    if (result) {
      const triptych = (
        [
          ['Source', result.target],
          ['Original', result.before],
          ['Draft', result.after],
        ] as const
      )
        .map(([title, v]) => `<div><div class="rf-mini">${map(v)}</div><small>${title}</small></div>`)
        .join('');
      const edges = report.flatMap((r) => (r.transition ? [r.transition] : []));
      const mean = (k: 'before' | 'after') =>
        (edges.reduce((n, e) => n + e[k].loss, 0) / edges.length).toFixed(3);
      proof.innerHTML = `<b>Light distribution</b><div class="rf-palette">${triptych}</div>
     <p>Frame error ${result.baselineGap.loss.toFixed(3)} → ${result.afterGap.loss.toFixed(3)}</p>
     ${edges.length ? `<p>Change error ${mean('before')} → ${mean('after')} across ${edges.length} pairs. Excludes marked cuts. Compares endpoints only.</p>` : ''}
     <small>Original → draft · lower is closer.</small>`;
    }
    el('rf-results').innerHTML = (Object.keys(gapKeys) as Array<keyof typeof gapKeys>)
      .map((k) => {
        const a = result?.baselineGap[k],
          b = result?.afterGap[k];
        const target = sampled?.point.visual ?? frame().visual;
        const label =
          k === 'level'
            ? percent(target.level)
            : k === 'coverage'
              ? percent(target.coverage)
              : k === 'space'
                ? percent(target.x) + ' X'
                : target.colors[0];
        return `<div title="${result ? 'Absolute feature distance, original to draft. Lower is closer.' : 'Measured in the source image'}"><small>${gapKeys[k]}</small>${result ? `<b class="${b! > a! + 0.0005 ? 'rf-warn' : ''}">${a!.toFixed(3)} → ${b!.toFixed(3)}</b>` : `<b>${label}</b>`}</div>`;
      })
      .join('');
  }
  function filmInfo() {
    const info = key && films[key];
    const f = frame();
    say('rf-label', reader ? 'Local frame' : 'Light map · 6 × 4');
    say('rf-stamp', (reader ? 'Source ' : 'Frame ') + clock(f.source, true));
    say(
      'rf-change',
      f.cut
        ? f.locked
          ? 'Locked · Check cut'
          : 'Check camera cut'
        : f.locked
          ? 'Locked'
          : percent(f.visual.coverage) + ' lit',
    );
    el('rf-change').classList.toggle('rf-warn', f.cut);
    say(
      'rf-detail',
      info
        ? info.note
        : reader
          ? 'Local only · ' +
            reader.width +
            ' × ' +
            reader.height +
            ' · ' +
            (reader.duration ? fmt(reader.duration) + ' s' : 'Still image')
          : 'Measurements only. Load the original file to sample it again.',
    );
    el('rf-link').hidden = !key;
    if (key) el<HTMLAnchorElement>('rf-link').href = filmLink(key, f.source);
    el('rf-map').hidden = !!reader;
    el('rf-movie').hidden = !reader;
    el('rf-settings').hidden = !reader;
    el('rf-crop').hidden = !reader;
    if (!reader) el('rf-map').innerHTML = map(f.visual);
    const count = frames().length;
    const locked = frames().filter((f) => f.locked).length;
    const caption = linked ? 'Saved passage' : info ? info.place + ' · ' + info.resolution : 'Local score';
    say(
      'cm-description',
      caption +
        ' · ' +
        count +
        (count === 1 ? ' look' : ' looks') +
        (locked ? ' · ' + locked + ' locked' : ''),
    );
  }
  function pick(j: number, locate = true) {
    if (!frames()[j]) return;
    chosen = j;
    if (locate) {
      resume(false);
      at = time();
      jumpVideo(frame().source);
    }
    const f = frame(),
      d = f.design;
    field('cut').checked = f.cut;
    field('cut').disabled = !chosen;
    put('name', f.label);
    put('style', d.style);
    put('gain', d.gain);
    put('zoom', d.zoom);
    put('contrast', f.contrast ?? 1);
    put('travel', fmt(d.travel * 100));
    put('fade', d.fade);
    put('curve', f.shape?.curve ?? 'linear');
    put('wave', f.shape?.wave ?? 'together');
    put('stagger', fmt((f.shape?.stagger ?? 0.35) * 100));
    field('fade').disabled = !j;
    el('rf-shape').hidden = !j;
    const timing = schedule()[j];
    field('stagger').disabled = value('wave') === 'together';
    button('rf-run-fade').disabled = !timing.fade;
    say(
      'rf-arrival',
      !j
        ? 'The opening look starts immediately.'
        : timing.fade
          ? 'GO ' +
            clock(timing.go, true) +
            ' · ' +
            fmt(timing.fade) +
            ' s to full · ' +
            clock(timing.at, true)
          : 'Cut at ' + clock(timing.at, true),
    );
    f.colors.forEach((c, i) => put('color' + i, c));
    say('rf-reason', d.reason);
    on('rf-lock', f.locked);
    say('rf-lock', f.locked ? 'Locked' : 'Lock');
    button('rf-remove').disabled = frames().length < 2 || !j;
    button('cm-prev').disabled = !j;
    button('cm-next').disabled = j === frames().length - 1;
    for (const node of root.querySelectorAll<HTMLButtonElement>('[data-rf]')) {
      const yes = node.dataset.rf === String(j);
      node.setAttribute('aria-pressed', String(yes));
      if (yes && locate) node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    filmInfo();
    if (onFades()) detail(currentPoint());
    metrics();
  }
  function draw() {
    say('rf-count', String(frames().length));
    const times = schedule();
    el('cm-rail').innerHTML = frames()
      .map(
        (f, j) =>
          `<button type="button" data-rf="${j}"><small>${pad(j + 1)}</small><i style="background:linear-gradient(${f.colors.join(',')})"></i><span><b>${esc(f.label)}</b><small>${clock(times[j].at, true)} · ${styles[f.design.style]}</small></span>${f.locked ? '●' : f.cut ? icon('Triangle', 13) : ''}</button>`,
      )
      .join('');
    el('rf-tiles').innerHTML = frames()
      .map(
        (f, j) => `<button type="button" data-rf="${j}" title="${esc(f.label + ' · ' + f.design.reason)}">
     <div class="rf-mini">${map(f.visual)}</div>
     <div class="rf-ink">${f.colors.map((c) => `<i style="background:${c}"></i>`).join('')}</div>
     <small>${clock(times[j].at, true)}${report[j] ? ' · ' + report[j].afterGap.loss.toFixed(2) : ''}</small>
   </button>`,
      )
      .join('');
    el('rf-tiles').style.setProperty('--looks', String(frames().length));
    const { start, length } = state.place;
    put('start', start);
    put('length', length);
    put('genre', state.study.genre);
    field('start').disabled = field('length').disabled = !!linked;
    button('rf-copy').hidden = !linked;
    const old = cuesInside(source, state.place);
    const replacing = saved.filter(
      (p) => overlaps(p, state.place) && (!field('embed').checked || p !== linked?.passage),
    ).length;
    say(
      'rf-replace',
      replacing ? 'This will remove ' + replacing + ' saved ' + (replacing === 1 ? 'score.' : 'scores.') : '',
    );
    el('rf-replace').hidden = !replacing;
    say(
      'rf-mode',
      linked
        ? 'Edits update the saved passage. Studio changes to other fields are kept. Make a copy to move or rebuild these looks.'
        : 'Applying replaces main cues in this range. The previous look resumes at the end. Review marks and follow times.',
    );
    say(
      'rf-impact',
      problem ||
        (linked
          ? 'Update '
          : 'Replace ' + old.length + (old.length === 1 ? ' main cue with ' : ' main cues with ')) +
          frames().length +
          (frames().length === 1 ? ' look from ' : ' looks from ') +
          clock(start, true) +
          ' to ' +
          clock(start + length, true) +
          '.',
    );
    button('cm-save').title = el('rf-impact').textContent!;
    el('rf-impact').classList.toggle('rf-warn', !!problem);
    timeline();
    pick(Math.min(chosen, frames().length - 1));
    busy(!!work);
  }
  function invalidate() {
    proposed = undefined;
    resetAudition();
    el('rf-suggestions').replaceChildren();
    button('rf-accept').disabled = true;
    report = [];
    review = undefined;
  }
  function install(revision: Revision, history = true) {
    const built = compileStudy(source, revision.study, revision.place, linked);
    if (history) {
      prev.push(state);
      if (prev.length > 36) prev.shift();
      next.length = 0;
      dirty = true;
    }
    draft = built;
    state = revision;
    problem = '';
    view(false);
    invalidate();
    draw();
  }
  function change(patch: Partial<StudyFrame>) {
    const f = frames().map((f, j) => (j === chosen ? { ...f, ...patch } : f));
    install({ ...state, study: { ...state.study, frames: f } });
    status('Draft updated. Measure to compare the new look.');
  }
  function goBack(redo: boolean) {
    const stack = redo ? next : prev;
    const last = stack.at(-1);
    if (!last) return;
    const current = state;
    install(last, false);
    stack.pop();
    (redo ? prev : next).push(current);
    busy(false);
    status(redo ? 'Edit restored.' : 'Edit undone.');
  }
  function reopen(p: ReferencePassage) {
    const study = readStudy(p.score);
    const film = p.film && Object.hasOwn(films, p.film) ? (p.film as Film) : undefined;
    load(study, film, undefined, p);
  }
  function load(s: Study, film?: Film, media?: ReferenceReader, passage?: ReferencePassage) {
    const length = +Math.min(s.length, source.duration).toFixed(5);
    const start = +clamp(source.cues[from]?.time ?? 0, 0, source.duration - length).toFixed(5);
    if (reader !== media) {
      reader?.close();
      reader = media;
      el('rf-movie').replaceChildren(...(reader ? [reader.element] : []));
    }
    key = film;
    linked = passage ? { passage, study: s } : undefined;
    field('embed').checked = true;
    const select = el<HTMLSelectElement>('rf-study');
    select.querySelector('[value="measured"]')?.remove();
    if (!key && !linked) select.add(new Option(s.title, 'measured'));
    select.value = selectedStudy();
    prev.length = next.length = 0;
    chosen = passage ? Math.max(0, passage.ids.indexOf(source.cues[from]?.id)) : 0;
    dirty = false;
    state = {
      study: s,
      place: passage ? { start: passage.start, length: passage.length } : { start, length },
    };
    try {
      install(state, false);
      status(
        linked
          ? 'Saved score reopened. Edit a look here or use ' +
              (local ? 'AI' : 'Direct') +
              ' to propose changes.'
          : 'Select a look to edit. Measure compares the original and draft at each frame.',
      );
    } catch (e) {
      problem = message(e);
      draft = source;
      invalidate();
      draw();
      selectTab('file');
      error(e);
    }
  }
  function edit() {
    const style = value('style') as Design['style'];
    const d = {
      ...frame().design,
      style,
      gain: number('gain'),
      zoom: number('zoom'),
      travel: number('travel') / 100,
      fade: number('fade'),
      reason: 'Edited in the inspector.',
    };
    if (frame().design.style === 'blackout' && style !== 'blackout' && !d.gain) d.gain = 1;
    if (
      style !== frame().design.style &&
      !d.travel &&
      ['fan', 'cross', 'wave', 'sweep', 'canopy'].includes(style)
    )
      d.travel = 0.4;
    change({
      design: d,
      shape: chosen
        ? {
            curve: value('curve') as FadeShape['curve'],
            wave: value('wave') as FadeShape['wave'],
            stagger: number('stagger') / 100,
          }
        : undefined,
      contrast: number('contrast'),
      colors: [value('color0'), value('color1'), value('color2')],
      label: value('name') || frame().label,
    });
  }

  async function compare(fit: boolean, job: AbortSignal) {
    const shot = (show: Show, t: number) => {
      forced = { show, at: t };
      return capturePreview(show, t, job);
    };
    const data: Result[] = [],
      revised = frames().slice(),
      times = schedule();
    let improved = 0;
    for (let j = 0; j < revised.length; j++) {
      const f = revised[j],
        t = times[j].at,
        target = f.visual;
      status(
        (fit ? 'Testing rendered alternatives' : 'Measuring stage') +
          ' · ' +
          (j + 1) +
          ' / ' +
          revised.length +
          ' · ' +
          f.label,
      );
      const before = await shot(source, t),
        mid = await shot(draft, t);
      let best = mid,
        candidate = f;
      const baselineGap = compareVisual(target, before.visual),
        draftGap = compareVisual(target, mid.visual);
      let afterGap = draftGap;
      if (fit && !f.locked && f.design.style !== 'blackout' && f.design.gain && draftGap.loss >= 0.006) {
        async function testFrame(proposal: StudyFrame) {
          let trial: Show;
          if (linked) {
            const frames = revised.slice();
            frames[j] = proposal;
            try {
              trial = compileStudy(source, { ...state.study, frames }, state.place, linked);
            } catch (e) {
              if (e instanceof ReferenceConflict) return;
              throw e;
            }
          } else {
            trial = { ...draft, cues: draft.cues.slice() };
            const i = cueAt(trial.cues, t);
            trial.cues[i] = { ...trial.cues[i], ...paintReference(source, proposal, state.study.genre) };
          }
          const test = await shot(trial, t);
          const gap = compareVisual(target, test.visual);
          if (gap.loss + 0.0005 < afterGap.loss) {
            candidate = proposal;
            best = test;
            afterGap = gap;
          }
        }
        for (const design of alternatives(f, mid.visual)) await testFrame({ ...f, design });
        const tuned = candidate;
        if (source.fixtures.length > 1)
          for (const contrast of [0, 1.8, 3]) {
            if (contrast !== (tuned.contrast ?? 1)) await testFrame({ ...tuned, contrast });
          }
        if (candidate.visual.coverage < 0.25 && best.visual.coverage > candidate.visual.coverage + 0.03)
          await testFrame({
            ...candidate,
            design: { ...candidate.design, gain: +(candidate.design.gain * 0.45).toFixed(5) },
          });
      }
      if (candidate !== f) {
        revised[j] = candidate;
        improved++;
      }
      data.push({
        label: f.label,
        cut: f.cut,
        source: f.source,
        target,
        before: before.visual,
        draft: mid.visual,
        after: best.visual,
        baselineGap,
        draftGap,
        afterGap,
        renderer: best.renderer,
        size: best.size,
      });
    }
    job.throwIfAborted();
    if (improved) install({ ...state, study: { ...state.study, frames: revised } });
    for (let j = 1; j < data.length; j++) {
      const a = data[j - 1],
        b = data[j];
      if (b.cut) continue;
      const delta = (key: 'before' | 'draft' | 'after') => transitionGap(a.target, b.target, a[key], b[key]);
      b.transition = { before: delta('before'), draft: delta('draft'), after: delta('after') };
    }
    report = data;
    draw();
    view(false);
    const closer = data.filter((r) => r.afterGap.loss < r.baselineGap.loss).length;
    status(
      (fit ? 'Adjusted ' + improved + ' looks. ' : '') +
        closer +
        ' of ' +
        data.length +
        ' closer than original. Each value shows original → draft error. Lower is closer.',
    );
  }
  const describe = (d: Design) =>
    styles[d.style] +
    ' · ' +
    fmt(d.gain) +
    '× · ' +
    fmt(d.zoom) +
    '° · ' +
    percent(d.travel) +
    ' · ' +
    fmt(d.fade) +
    ' s';
  async function suggest(kind: string, job: AbortSignal) {
    const all = frames(),
      open = all.filter((f) => !f.locked);
    if (!open.length) throw Error('Unlock a look to revise it.');
    let plan: Design[],
      note = '';
    proposed = undefined;
    resetAudition();
    button('rf-accept').disabled = true;
    el('rf-suggestions').replaceChildren();
    if (kind === 'direct' && local) {
      status('Asking the configured model to revise ' + open.length + ' looks…');
      try {
        plan = await directReference(
          value('brief'),
          open,
          open.map((f) => f.design),
          state.study.genre,
          job,
        );
      } catch (e) {
        job.throwIfAborted();
        note = 'AI unavailable. Showing built-in interpretation without the brief. ' + message(e);
        plan = interpret(all, state.study.genre).filter((_, i) => !all[i].locked);
      }
    } else if (kind === 'direct') plan = interpret(all, state.study.genre).filter((_, i) => !all[i].locked);
    else
      plan = open.map(({ design: d }) =>
        kind === 'still'
          ? { ...d, travel: d.travel * 0.5, reason: 'Reduce movement by half.' }
          : { ...d, zoom: Math.max(2, Math.round(d.zoom * 0.65)), reason: 'Narrow the beam.' },
      );
    job.throwIfAborted();
    let k = 0;
    proposed = all.map((f) => (f.locked ? f : { ...f, design: plan[k++] }));
    el('rf-suggestions').innerHTML =
      (note ? `<p class="rf-warn">${esc(note)}</p>` : '') +
      proposed
        .map((f, j) =>
          f.locked
            ? ''
            : `<label class="rf-check"><input type="checkbox" data-proposal="${j}" checked><span><b>${esc(f.label)}</b><small>${describe(all[j].design)}</small><strong>${describe(f.design)}</strong><small>${esc(f.design.reason)}</small></span></label>`,
        )
        .join('');
    button('rf-accept').disabled = false;
    resetAudition();
    el('rf-audition').scrollIntoView({ block: 'start' });
    status(note || 'Choose revisions to preview. Each row shows the current and proposed settings.', !!note);
  }
  function resetAudition() {
    el('rf-audition').hidden = !proposed;
    say('rf-verdict', 'Compare rendered frames and select closer matches.');
    for (const badge of root.querySelectorAll<HTMLElement>('[data-audition]')) badge.remove();
  }
  async function audition(job: AbortSignal) {
    if (!proposed) return;
    const trial = compileStudy(source, { ...state.study, frames: proposed }, state.place, linked);
    const times = schedule();
    const checks: Array<{ j: number; before: number; after: number }> = [];
    const shot = async (show: Show, t: number) => {
      forced = { show, at: t };
      return (await capturePreview(show, t, job)).visual;
    };
    for (const [j, f] of proposed.entries()) {
      if (f.locked) continue;
      status('Auditioning · ' + f.label);
      const t = times[j].at;
      const before = compareVisual(f.visual, await shot(draft, t)).loss;
      const after = compareVisual(f.visual, await shot(trial, t)).loss;
      checks.push({ j, before, after });
    }
    job.throwIfAborted();
    resetAudition();
    let improved = 0;
    for (const { j, before, after } of checks) {
      const box = root.querySelector<HTMLInputElement>('[data-proposal="' + j + '"]')!;
      const keep = after + 0.003 < before;
      if (keep) improved++;
      box.checked = keep;
      const badge = document.createElement('strong');
      badge.setAttribute('data-audition', String(j));
      badge.classList.toggle('rf-warn', !keep);
      badge.textContent = 'Error ' + before.toFixed(3) + ' → ' + after.toFixed(3);
      box.nextElementSibling!.append(badge);
    }
    const summary = improved + ' of ' + checks.length + ' selected. Review movement and timing separately.';
    say('rf-verdict', summary);
    status(summary);
    el('rf-audition').scrollIntoView({ block: 'start' });
  }
  function accept() {
    if (!proposed) return;
    const selected = Array.from(root.querySelectorAll<HTMLInputElement>('[data-proposal]:checked'), (node) =>
      Number(node.dataset.proposal),
    );
    if (!selected.length) throw Error('Select at least one suggestion.');
    const f = frames().map((f, j) => (selected.includes(j) && !f.locked ? proposed![j] : f));
    install({ ...state, study: { ...state.study, frames: f } });
    selectTab('look');
    pick(selected[0]);
    status('Previewing ' + selected.length + ' revisions. Undo restores all of them.');
  }
  function cropBox() {
    const c = crop();
    Object.assign(el('rf-crop').style, {
      left: c.x * 100 + '%',
      top: c.y * 100 + '%',
      width: c.w * 100 + '%',
      height: c.h * 100 + '%',
    });
  }
  const canReplace = () => !dirty || confirm('Discard edits to this draft? The project is unchanged.');
  async function openMedia(file: File, job: AbortSignal) {
    status('Opening local reference…');
    const r = await openReference(file, job);
    try {
      await r.seek(0, job);
      job.throwIfAborted();
      const visual = readVisual(r.element, { x: 0, y: 0, w: 1, h: 1 });
      const len = Math.min(r.duration || 4, 30);
      if (len < 0.05) throw Error('Use a clip at least 0.05 seconds long.');
      const study = makeStudy(
        [{ time: 0, visual, cut: false }],
        state.study.genre,
        r.duration ? 'Local video' : 'Local still',
        len,
        0,
      );
      for (const [k, v] of Object.entries({
        from: 0,
        to: r.duration ? len : 0,
        rate: 2,
        max: 8,
        left: 0,
        top: 0,
        width: 100,
        height: 100,
      }))
        put(k, v);
      for (const id of ['from', 'to', 'rate', 'max', 'cuts', 'pin']) field(id).disabled = !r.duration;
      el('rf-frame').style.setProperty('--source-ratio', r.width + ' / ' + r.height);
      load(study, undefined, r);
      cropBox();
      selectTab('input');
      status(
        r.duration
          ? 'Set a clip range and crop, then Scan. Scrub the passage to pin a frame.'
          : 'Adjust the crop and scan to resample this still.',
      );
    } catch (e) {
      if (reader !== r) r.close();
      throw e;
    }
  }
  async function scan(job: AbortSignal) {
    if (!reader || !canReplace()) return;
    const from = number('from'),
      to = number('to');
    if (reader.duration && to - from < 0.05) throw Error('Use a range of at least 0.05 seconds.');
    const count = number('max');
    const samples = await scanReference(reader, crop(), from, to, number('rate'), job, (n, total) =>
      status('Reading local frames · ' + n + ' / ' + total),
    );
    job.throwIfAborted();
    const events = shotChanges(samples);
    const indices = field('cuts').checked
      ? pickShots(
          samples,
          events.map((e) => e.cut),
          count,
        )
      : selectMoments(samples, count, false);
    const points = samples.map(({ visual, time }, i) => ({
      time: time - from,
      visual,
      view: 'stage' as const,
      label: 'Sample ' + (i + 1),
      cut: events[i].cut,
      reason: events[i].reason,
      confidence: events[i].confidence,
    }));
    const clips = indices.map((k, j) => ({
      visual: points[k].visual,
      time: points[k].time,
      cut: j > 0 && points.slice(indices[j - 1] + 1, k + 1).some((p) => p.cut),
    }));
    const study = makeStudy(clips, state.study.genre, state.study.title, to - from || 4, from);
    load(trackStudy(study, points), undefined, reader);
    status(
      'Read ' +
        samples.length +
        ' frames · ' +
        indices.length +
        ' looks · ' +
        events.filter((e) => e.cut).length +
        ' possible cuts. Check source times before applying.',
    );
  }
  async function pin(job: AbortSignal) {
    const v = playable();
    if (!reader || !v) return;
    const when = v.currentTime,
      offset = when - frames()[0].source;
    if (frames().length >= 16) throw Error('Remove a frame first. Each score holds up to 16 looks.');
    if (offset < 0 || offset >= state.study.length || frames().some((f) => Math.abs(f.time - offset) < 0.01))
      throw Error('Scrub between existing frames in this passage.');
    await reader.seek(when, job);
    job.throwIfAborted();
    const visual = readVisual(v, crop());
    const f = makeStudy([{ time: 0, visual, cut: false }], state.study.genre, 'Pin', 4, when).frames[0];
    f.time = offset;
    f.label = 'Pin · ' + clock(when, true);
    const revised = frames()
      .concat(f)
      .sort((a, b) => a.time - b.time);
    const j = revised.indexOf(f);
    f.design = interpret(revised, state.study.genre)[j];
    const same = observations(state.study).find((p) => Math.abs(p.time - offset) <= 0.00001);
    const points = observations(state.study).filter((p) => Math.abs(p.time - offset) > 0.00001);
    points.push({
      time: offset,
      visual,
      label: f.label,
      view: same?.view ?? 'stage',
      cut: same?.cut ?? false,
    });
    points.sort((a, b) => a.time - b.time);
    install({ ...state, study: trackStudy({ ...state.study, frames: revised }, points) });
    pick(j);
    status('Pinned the visible frame.');
  }
  function seek(t: number) {
    resume(false);
    at = t;
    const j = schedule().findLastIndex((s) => s.go <= t);
    if (j >= 0 && j !== chosen) pick(j, false);
    if (onFades()) detail(currentPoint());
    jumpVideo(frames()[0].source + ((t - state.place.start) * state.study.length) / state.place.length);
  }
  function projectDraft() {
    const show = embedPassage(draft, state.study, state.place, key, field('embed').checked);
    return { show, json: serializeTourShow(show) };
  }
  function save() {
    const text = [el('rf-impact').textContent, el('rf-replace').textContent].filter(Boolean).join(' ');
    const { show } = projectDraft();
    if (!confirm(text + ' Undo is available in Studio.')) return;
    apply(show, cueAt(show.cues, time()));
    root.close();
  }
  function close() {
    if (canReplace()) root.close();
  }
  root.className = 'cm-dialog rf-dialog';
  root.setAttribute('aria-label', 'Reference studio');
  document.body.classList.add('cm-open', 'rf-open');
  root.innerHTML = refView(source, local);
  if (!local) field('brief').closest('label')!.hidden = true;
  act('cm-close', close);
  act('cm-save', save);
  act('cm-undo', () => goBack(false));
  act('cm-redo', () => goBack(true));
  act('cm-download', () => download(draft.name + '.show.json', projectDraft().json));
  act(
    'rf-embed',
    () => {
      dirty = true;
      draw();
    },
    'change',
  );
  act('rf-copy', () => {
    if (!linked) return;
    const { start, length } = state.place;
    const after = +(start + length).toFixed(5);
    const where =
      after + length <= source.duration ? after : start >= length ? +(start - length).toFixed(5) : 0;
    const proposal = {
      study: state.study,
      place: { start: where, length: Math.min(length, source.duration) },
    };
    linked = undefined;
    if (!key) el<HTMLSelectElement>('rf-study').add(new Option(state.study.title, 'measured'));
    put('study', selectedStudy());
    prev.length = next.length = 0;
    dirty = true;
    state = proposal;
    try {
      install(proposal, false);
      status('Choose placement for this copy. Check which cues it will replace.');
    } catch (e) {
      draft = source;
      problem = message(e);
      invalidate();
      draw();
      error(e);
    }
  });
  act('cm-prev', () => pick(chosen - 1));
  act('cm-next', () => pick(chosen + 1));
  act('cm-play', () => resume(!running));
  act(
    'cm-scrub',
    () => seek(state.place.start + Number(el<HTMLInputElement>('cm-scrub').value) * state.place.length),
    'input',
  );
  if (render) {
    el('rf-room-box').hidden = render.settings.quality === 'canvas';
    put('room', Math.round(render.settings.room * 100));
    act(
      'rf-room',
      () => {
        render.change(number('room') / 100);
        report = [];
        review = undefined;
        resetAudition();
        draw();
        status('Ambient light saved for this device. Measure again for this view.');
      },
      'change',
    );
  }
  act('rf-locate', () => pick(chosen));
  act('rf-run-fade', () => {
    const m = schedule()[chosen];
    seek(m.go);
    resume(true);
    stopAfter = m.at;
  });
  act('cm-before', () => view(true));
  act('cm-after', () => view(false));
  act(
    'cm-camera',
    () => {
      report = [];
      review = undefined;
      resetAudition();
      metrics();
      draw();
      status('Camera changed. Measure again for this view.');
    },
    'change',
  );
  act('rf-measure', () => void run((job) => compare(false, job)));
  act('rf-fit', () => void run((job) => compare(true, job)));
  act('rf-stop', () => work?.abort());
  for (const id of ['look', 'fades', 'input', 'ai', 'file']) act('rf-' + id, () => selectTab(id));
  for (const id of ['direct', 'wide', 'still']) act('rf-' + id, () => void run((job) => suggest(id, job)));
  act('rf-accept', accept);
  el('rf-graph').addEventListener(
    'click',
    (event) => {
      const rect = el('rf-graph').getBoundingClientRect();
      if (!work && rect.width)
        inspectPoint(
          Math.min(track.length - 1, Math.floor(clamp((event.clientX - rect.x) / rect.width) * track.length)),
        );
    },
    { signal },
  );
  act('rf-point', () => inspectPoint(Number(value('point'))), 'input');
  act('rf-earlier', () => inspectPoint(pointIndex - 1));
  act('rf-later', () => inspectPoint(pointIndex + 1));
  act('rf-add-key', promote);
  act('rf-view', () => annotate({ view: value('view') as View }), 'change');
  act('rf-boundary', () => annotate({ cut: field('boundary').checked }), 'change');
  act('rf-audit', () => void run((job) => passage(false, job)));
  act('rf-fit-fades', () => void run((job) => passage(true, job)));
  act('rf-worst', () => {
    if (review?.rows.length) inspectPoint(review.rows.reduce((a, b) => (a.after > b.after ? a : b)).index);
  });
  act('rf-review', () => void run(audition));
  act(
    'rf-cut',
    () => {
      const points = observations(state.study);
      const index = points.findIndex((p) => Math.abs(p.time - frame().time) < 0.00001);
      if (index < 0) return change({ cut: field('cut').checked });
      const next = editPoint(state.study, index, { cut: field('cut').checked });
      install({ ...state, study: next });
      if (next.frames[chosen].cut && !next.points![index].cut)
        status('An earlier camera change also crosses this transition.');
    },
    'change',
  );
  for (const id of [
    'name',
    'style',
    'gain',
    'contrast',
    'zoom',
    'travel',
    'fade',
    'curve',
    'wave',
    'stagger',
    'color0',
    'color1',
    'color2',
  ])
    act('rf-' + id, edit, 'change');
  act('rf-lock', () => change({ locked: !frame().locked }));
  act('rf-remove', () => {
    if (chosen)
      install({
        ...state,
        study: replaceFrames(
          state.study,
          frames().filter((_, i) => i !== chosen),
        ),
      });
  });
  act('rf-reset', () => change({ design: interpret(frames(), state.study.genre)[chosen] }));
  for (const id of ['open', 'upload']) act('rf-' + id, () => field('media').click());
  for (const id of ['width', 'height', 'top', 'left']) act('rf-' + id, cropBox, 'input');
  act(
    'rf-media',
    () => {
      const file = field('media').files?.[0];
      put('media', '');
      if (file && canReplace()) void run((job) => openMedia(file, job));
    },
    'change',
  );
  act('rf-scan', () => void run(scan));
  act('rf-pin', () => void run(pin));
  act(
    'rf-study',
    () => {
      const option = value('study');
      put('study', selectedStudy());
      if (option.startsWith('saved-') && canReplace()) return reopen(saved[Number(option.slice(6))]);
      if (option === 'local') field('media').click();
      else if (Object.hasOwn(films, option) && canReplace()) load(filmStudy(option as Film), option as Film);
    },
    'change',
  );
  for (const name of ['genre', 'start', 'length'])
    act(
      'rf-' + name,
      () => {
        install({
          study: { ...state.study, genre: value('genre') === 'concert' ? 'concert' : 'theatre' },
          place: { start: number('start'), length: number('length') },
        });
        status(
          'Updated placement. Playback mode changes cue triggers. Use Direct to reinterpret the gesture.',
        );
      },
      'change',
    );
  act('rf-export', () => download(state.study.title + '.reference.json', saveStudy(state.study)));
  act('rf-report', () =>
    download(
      state.study.title + '.comparison.json',
      JSON.stringify(
        {
          key: key ?? 'local',
          title: state.study.title,
          url: state.study.url ?? '',
          note: key ? films[key].note : 'Local measurements',
          placement: state.place,
          settings: render?.settings,
          camera: el<HTMLSelectElement>('cm-camera').selectedOptions[0].text,
          frames: report,
          between: review?.rows,
          adjustedFades: review?.updates.map((i) => i + 1),
        },
        null,
        2,
      ),
    ),
  );
  act('rf-import', () => field('json').click());
  act(
    'rf-json',
    () => {
      const file = field('json').files?.[0];
      put('json', '');
      if (file && canReplace())
        void run(async (job) => {
          if (file.size > maxScoreSize) throw Error('Use a score under 2 MB.');
          const opened = readStudy(await file.text());
          job.throwIfAborted();
          load(opened);
        });
    },
    'change',
  );
  root.addEventListener(
    'click',
    (e) => {
      const node = (e.target as HTMLElement).closest<HTMLElement>('[data-rf]');
      if (node && !work) pick(Number(node.dataset.rf));
    },
    { signal },
  );
  root.addEventListener(
    'cancel',
    (e) => {
      e.preventDefault();
      if (work) work.abort();
      else close();
    },
    { signal },
  );
  root.addEventListener(
    'close',
    () => {
      controller.abort();
      work?.abort();
      reader?.close();
      document.body.classList.remove('cm-open', 'rf-open');
      root.removeAttribute('aria-label');
      root.className = '';
      root.replaceChildren();
    },
    { once: true },
  );
  root.showModal();
  try {
    selectTab('look');
    if (saved.length) {
      const group = document.createElement('optgroup');
      group.label = 'Saved in this show';
      saved.forEach((p, i) =>
        group.append(new Option(clock(p.start, true) + ' · ' + readStudy(p.score).title, 'saved-' + i)),
      );
      el('rf-study').prepend(group);
    }
    const passage = saved.find((p) => p.ids.includes(source.cues[from]?.id));
    if (passage) reopen(passage);
    else {
      load(filmStudy(first), first);
      if (first === 'cabin' && !problem) pick(5);
    }
  } catch (e) {
    root.close();
    throw e;
  }
  return (now: number) => {
    const { start, length } = state.place;
    if (running) {
      const passed = Math.max(0, (now - epoch) / 1000);
      if (stopAfter !== undefined && start + passed >= stopAfter) seek(stopAfter);
      else at = start + (passed % length);
    }
    const show = forced?.show ?? (original ? source : draft),
      t = forced?.at ?? at,
      index = cueAt(show.cues, t);
    if (!last || now - last >= 40) {
      last = now;
      if (running) {
        const j = schedule().findLastIndex((s) => s.go <= at);
        if (j !== chosen && j >= 0) pick(j, false);
        if (onFades() && pointIndex !== currentPoint()) detail(currentPoint());
        const v = playable(),
          dest = frames()[0].source + ((at - start) * state.study.length) / length;
        if (v && !v.seeking && Math.abs(v.currentTime - dest) > (playingVideo ? 0.22 : 0.07)) {
          v.currentTime = dest;
          if (playingVideo && v.paused)
            void v.play().catch(() => {
              playingVideo = false;
            });
        }
      }
      el<HTMLInputElement>('cm-scrub').value = String(clamp((at - start) / length));
      say('cm-time', clock(t, true));
      say('cm-playing', 'Q' + pad(index + 1));
      say('cm-name', show.cues[index].name);
      say(
        'rf-focus',
        forced ? 'Measuring' : original ? 'Original' : 'Draft · ' + styles[frame().design.style],
      );
    }
    return {
      show,
      at: t,
      index,
      fixture: -1,
      camera: el<HTMLSelectElement>('cm-camera').value,
      running: running && !forced,
      demo: !music,
      music: music?.(t),
      balancedPreview: true,
      followMusic: true,
    };
  };
}
