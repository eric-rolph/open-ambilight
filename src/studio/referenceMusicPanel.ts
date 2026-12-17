import { SYNTH_STUDY } from './nightfall';
import type { Placement, Study } from './referenceScore';
import { alignMusic, frameTimes, musicLabels, type MusicEvent, type MusicKind } from './referenceTiming';
import { scanMusic, inPassage, syncPassage, type ReferenceSong, type Landmark } from './referenceSong';
import { waveform } from './motionGraph';
import { snapBeat } from './songTiming';
import { esc, clock, pad } from './ui';

type Options = {
  track: ReferenceSong;
  duration: number;
  bpm: number;
  state: () => { study: Study; place: Placement };
  current: () => number;
  locate: (index: number) => void;
  linked: () => boolean;
  update: (study: Study, place: Placement, index: number) => void;
  run: (job: (signal: AbortSignal) => Promise<void>) => Promise<void>;
  act: (id: string, fn: () => void, event?: string) => void;
  status: (msg: string) => void;
  play: (from: number, to: number) => void;
};
const pct = (v: number) => Math.round(100 * v) + '%';
const fmt = (v: number) => String(+v.toFixed(5));
const get = (id: string) => document.getElementById('rf-' + id)!;
const field = (id: string) => get(id) as HTMLInputElement;
const button = (id: string) => get(id) as HTMLButtonElement;
export function musicPanel({
  track,
  duration,
  bpm,
  state,
  current,
  locate,
  linked,
  update,
  run,
  act,
  status,
  play,
}: Options) {
  let events: Landmark[] = [],
    grid = track.grid,
    scanned = false;
  const time = field('event-time'),
    kind = field('event-kind');
  const landmarks = field('landmark'),
    looks = field('land-look');
  const available = !!(track.demo || track.map || track.buffer || track.bins);
  get('track-title').textContent = track.buffer
    ? track.title
    : track.bins
      ? 'Recorded spectrum'
      : track.demo
        ? SYNTH_STUDY + ' · 2:00'
        : 'Show clock';
  button('scan-song').disabled = !available;
  kind.innerHTML = Object.entries(musicLabels)
    .map(([value, label]) => `<option value="${value}">${label}</option>`)
    .join('');
  const index = () => Number(looks.value);
  function event(): MusicEvent {
    const m = events[Number(landmarks.value)];
    const at = time.valueAsNumber;
    if (!Number.isFinite(at) || at < 0 || at >= duration) throw Error('Enter a marker time within the show.');
    return {
      kind: kind.value as MusicKind,
      at,
      confidence: m && at === m.at && kind.value === m.kind ? m.confidence : 1,
    };
  }
  function detail() {
    const { study, place } = state();
    const j = index(),
      f = study.frames[j],
      t = frameTimes(study, place)[j];
    if (!f || !t) return;
    const active = events[Number(landmarks.value)];
    const inside = inPassage(place, time.valueAsNumber);
    const offset = time.valueAsNumber - t.at;
    const valid = Number.isFinite(offset);
    button('align').disabled = f.locked || !valid || !inside;
    button('release').disabled = !f.music || f.locked;
    button('hear-hit').disabled = !valid || !inside;
    button('move-pass').hidden = !valid || inside || linked();
    get('music-delta').textContent = f.locked
      ? 'Locked look. Choose another or unlock it in Look.'
      : !valid
        ? 'Enter a time in seconds.'
        : !inside
          ? linked()
            ? 'Outside this passage. Make a copy in Score to move it.'
            : 'Outside this passage. Move the passage or choose another marker.'
          : 'Arrival ' +
            fmt(t.at) +
            ' s · ' +
            (Math.abs(offset) < 0.00001
              ? 'On marker'
              : fmt(Math.abs(offset)) + ' s ' + (offset < 0 ? 'earlier' : 'later'));
    get('music-note').textContent = active
      ? active.reason + ' · ' + pct(active.confidence) + ' confidence · ' + pct(active.bass) + ' bass'
      : 'Hand-set marker · ' + fmt(60 / grid.step) + ' BPM grid';
    for (const node of get('song-graph').querySelectorAll<HTMLElement>('[data-event]'))
      node.setAttribute('aria-pressed', String(node.dataset.event === landmarks.value));
  }
  function useEvent() {
    const found = events[Number(landmarks.value)];
    if (found) {
      time.value = fmt(found.at);
      kind.value = found.kind;
      const { study, place } = state();
      const times = frameTimes(study, place);
      const options = times
        .map((t, i) => ({ i, delta: Math.abs(t.at - found.at) }))
        .filter((v) => !study.frames[v.i].locked && (v.i || found.at === place.start))
        .sort((a, b) => a.delta - b.delta);
      if (options.length) looks.value = String(options[0].i);
    }
    detail();
  }
  function refresh() {
    const { study, place } = state();
    const j = Math.min(current(), study.frames.length - 1);
    const times = frameTimes(study, place);
    looks.innerHTML = study.frames
      .map(
        (f, i) =>
          `<option value="${i}">${pad(i + 1)} · ${esc(f.label)}${f.locked ? ' (locked)' : ''}</option>`,
      )
      .join('');
    looks.value = String(j);
    const local = events.filter((m) => inPassage(place, m.at));
    get('song-summary').textContent = !available
      ? 'Load a song in Studio for detected events. You can place markers by hand.'
      : scanned
        ? local.length + ' of ' + events.length + ' events in this passage · ' + fmt(60 / grid.step) + ' BPM'
        : 'Scan the track for builds, bass returns and breaks. Audio stays on this device.';
    button('auto-song').disabled = !local.length;
    get('song-graph').hidden = !events.length;
    if (events.length) waveform(get('envelope') as HTMLCanvasElement, { duration, bpm }, track.peaks, grid);
    get('song-window').style.left = (place.start / duration) * 100 + '%';
    get('song-window').style.width = (place.length / duration) * 100 + '%';
    landmarks.innerHTML =
      '<option value="-1">Custom marker</option>' +
      events
        .map(
          (m, i) =>
            `<option value="${i}">${clock(m.at, true)} · ${musicLabels[m.kind]}${inPassage(place, m.at) ? '' : ' · outside'}</option>`,
        )
        .join('');
    const f = study.frames[j];
    kind.value = f.music?.kind ?? 'manual';
    time.value = fmt(times[j].at);
    landmarks.value = String(events.findIndex((m) => m.at === times[j].at && m.kind === f.music?.kind));
    get('song-links').innerHTML = study.frames
      .map((row, i) =>
        row.music
          ? `<button class="cm-box" type="button" data-marker="${i}"><b>${pad(i + 1)} · ${musicLabels[row.music.kind]}</b>${fmt(times[i].at)} s</button>`
          : '',
      )
      .join('');
    for (const node of get('song-links').querySelectorAll<HTMLButtonElement>('button'))
      node.onclick = () => locate(Number(node.dataset.marker));
    detail();
  }
  async function scan(signal: AbortSignal) {
    status('Reading the full track for changes in rhythm and energy…');
    const found = await scanMusic(track, duration, bpm, signal);
    signal.throwIfAborted();
    events = found.events;
    grid = found.grid;
    scanned = true;
    get('song-bars').innerHTML = events
      .map(
        (m, i) =>
          `<button type="button" title="${musicLabels[m.kind]} · ${clock(m.at, true)}" aria-label="${musicLabels[m.kind]} at ${fmt(m.at)} seconds" data-event="${i}" data-scene="${m.kind}" style="left:${(m.at / duration) * 100}%;height:${Math.max(15, m.energy * 100)}%"></button>`,
      )
      .join('');
    for (const node of get('song-bars').querySelectorAll<HTMLButtonElement>('button'))
      node.onclick = () => {
        landmarks.value = node.dataset.event!;
        useEvent();
      };
    refresh();
    const local = events.filter((m) => inPassage(state().place, m.at));
    const first =
      local.find((m) => m.kind === 'drop') ??
      events.find((m) => m.kind === 'drop') ??
      local[1] ??
      local[0] ??
      events[0];
    if (first) {
      landmarks.value = String(events.indexOf(first));
      useEvent();
    }
    status('Review the detected events. Align a look or choose Auto align for this passage.');
  }

  act('rf-scan-song', () => void run(scan));
  act('rf-landmark', useEvent, 'change');
  act('rf-land-look', detail, 'change');
  for (const id of ['event-time', 'event-kind'])
    act(
      'rf-' + id,
      () => {
        landmarks.value = '-1';
        detail();
      },
      'input',
    );
  act('rf-grid-beat', () => {
    const { at } = event();
    time.value = fmt(snapBeat(at, grid));
    landmarks.value = '-1';
    kind.value = 'beat';
    detail();
  });
  act('rf-move-pass', () => {
    const { study, place } = state();
    const j = index(),
      point = event();
    const offset = frameTimes(study, place)[j].at - place.start;
    const start = +Math.min(duration - place.length, Math.max(0, point.at - offset)).toFixed(5);
    update(study, { ...place, start }, j);
    landmarks.value = String(events.findIndex((m) => m.at === point.at && m.kind === point.kind));
    time.value = fmt(point.at);
    kind.value = point.kind;
    detail();
    status('Passage moved. Check the range in Score before applying.');
  });
  act('rf-align', () => {
    const { study, place } = state();
    const j = index(),
      point = event();
    const next = alignMusic(study, place, [{ ...point, index: j }]);
    update(next, place, j);
    status(
      'Look ' +
        pad(j + 1) +
        ' arrives on ' +
        musicLabels[point.kind] +
        ' at ' +
        fmt(point.at) +
        ' s. Undo restores your timing.',
    );
  });
  act('rf-auto-song', () => {
    const { study, place } = state();
    const next = syncPassage(study, place, events);
    update(next.study, place, next.used[0]);
    status('Aligned ' + next.used.length + ' looks. Listen and review the arrivals before applying.');
  });
  act('rf-release', () => {
    const { study, place } = state(),
      j = index();
    update(alignMusic(study, place, [], [j]), place, j);
    status('Music marker removed. The remaining anchors and locked looks stay in place.');
  });
  act('rf-hear-hit', () => {
    const { place } = state(),
      { at } = event();
    play(Math.max(place.start, at - 2), Math.min(place.start + place.length, at + 2));
  });
  const head = get('songhead');
  return {
    beat: () => grid.step,
    refresh,
    position: (at: number) => {
      if (events.length) head.style.left = (at / duration) * 100 + '%';
    },
  };
}
