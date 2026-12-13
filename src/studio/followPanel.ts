import { dialog as root, download, esc, icon } from './ui';
import type { Show } from './model';
import { FollowTracker, calibrate, type Detection, type XY, type Track } from './followMath';
import {
  eligible,
  parseHeads,
  setupDefault,
  solveFocus,
  routeFocus,
  type Pickup,
  type Setup,
  type Focus,
} from './followRoute';
import { startVision } from './followVision';
import { readFollow, saveFollow, oscSession, direction } from './followSession';
import { followView } from './followView';
import { makePlot, trackInk, label } from './followPlot';
import { FollowCapture, pathJSON, recordPoint, type PathTake } from './followCapture';
import { sampleFocusPath, type FocusPath } from './focusPath';
import './follow.css';

type Studio = {
  pose: () => import('./gpu/camera').Viewpoint | undefined;
  connected: () => boolean;
  canTake: () => boolean;
  blackout: () => boolean;
  black: () => void;
  close: () => void;
  editPath?: (path: FocusPath, ids: string[]) => void;
};
type Input = 'demo' | 'camera' | 'file';
const cornersText = ['far left', 'far right', 'near right', 'near left'];
export function openFollow(s: Show, studio?: Studio) {
  const abort = new AbortController(),
    { signal } = abort;
  root.className = 'fs-dialog';
  root.setAttribute('aria-label', 'Followspot');
  root.innerHTML = followView(s.name, !studio);
  const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#fs-' + id)!;
  const button = (id: string) => el<HTMLButtonElement>(id);
  const input = (id: string) => el<HTMLInputElement>(id);
  const set = (id: string, msg: string) => {
    if (el(id).textContent !== msg) el(id).textContent = msg;
  };
  const say = (msg: string) => set('status', msg);
  const fail = (e: unknown) => say(e instanceof Error ? e.message : String(e));
  const pressed = (id: string, on: boolean) => button(id)?.setAttribute('aria-pressed', String(on));
  const canvas = el<HTMLCanvasElement>('canvas'),
    video = el<HTMLVideoElement>('video');
  const plot = makePlot(canvas, s),
    tracker = new FollowTracker();
  const fixtures = s.fixtures,
    venue = s.venue;
  const patch = fixtures.flatMap((f, i) => (eligible(f) ? [i] : []));
  const chosen = patch.filter((_, i) => i % Math.max(1, Math.floor(patch.length / 6)) === 0).slice(0, 6);
  let assigned = chosen,
    setup: Setup = { ...setupDefault, height: Math.min(1.3, venue.height * 0.6) };
  let source: Input = 'demo',
    view = 'plan',
    stream: MediaStream | undefined,
    fileUrl = '',
    generation = 0,
    stopVision: (() => void) | undefined;
  let tracks: Track[] = [],
    ids: number[] = [],
    corners: XY[] = [],
    matrix: ReturnType<typeof calibrate> | undefined;
  let points: Detection[] | undefined,
    latency = 0,
    fileTime = 0,
    seenAt = 0,
    epoch = 0;
  let manual = false,
    hand: XY = { x: 0.5, y: 0.5 },
    drag = false,
    paused = false,
    muted = false,
    live = false;
  let targets: Focus[] = [],
    pickups = new Map<string, Pickup>(),
    raf = 0,
    previous = 0,
    clock = 0,
    fade = 1;
  let statusKey = '',
    oscHost = '',
    osc: ReturnType<typeof oscSession> | undefined;
  let screenW = 0,
    screenH = 0;
  let recording: FollowCapture | undefined,
    take: PathTake | undefined,
    takeNote = '',
    takeHeads: string[] = [],
    nextPath: (() => void) | undefined;
  let checkingOutput = !studio && ['localhost', '127.0.0.1'].includes(location.hostname);
  const screen = el('screen');
  const active = () => root.open && !signal.aborted;
  function updateScreen() {
    if (!studio || view !== 'stage') return;
    const r = screen.getBoundingClientRect();
    for (const [k, n] of Object.entries({ left: r.left, top: r.top, width: r.width, height: r.height }))
      document.body.style.setProperty('--fs-' + k, n + 'px');
  }
  const resize = new ResizeObserver(updateScreen);
  function show(next: string) {
    view = next;
    for (const id of ['plan', 'feed', 'stage']) pressed(id, next === id);
    root.classList.toggle('fs-rig', next === 'stage');
    document.body.classList.toggle('fs-stage', next === 'stage');
    canvas.hidden = false;
    updateScreen();
  }
  function release() {
    live = false;
    button('cut').hidden = true;
    osc?.stop();
    osc = undefined;
    input('confirm').checked = false;
  }
  function resetTargets() {
    finishCapture('Source or floor changed.');
    tracker.reset();
    points = undefined;
    tracks = [];
    ids = [];
    pickups.clear();
    targets = [];
    statusKey = '';
    seenAt = 0;
  }
  function stop() {
    ++generation;
    release();
    stopVision?.();
    stopVision = undefined;
    stream?.getTracks().forEach((t) => t.stop());
    stream = undefined;
    video.pause();
    video.srcObject = null;
    video.removeAttribute('src');
    video.load();
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    fileUrl = '';
    matrix = undefined;
    corners = [];
    resetTargets();
    latency = 0;
    manual = false;
    paused = false;
    screenW = screenH = 0;
  }
  function modeUI() {
    for (const m of ['single', 'split', 'group']) pressed(m, setup.mode === m);
    set(
      'behavior',
      manual
        ? 'Drag on the stage floor. All assigned heads follow your hand.'
        : setup.mode === 'single'
          ? 'One performer gets all assigned heads.'
          : setup.mode === 'group'
            ? 'Cover the group together. Zoom follows the group’s spread.'
            : 'Each performer gets a separate pool of light. Heads cycle in selection order.',
    );
    for (const id of ['height', 'diameter', 'level', 'inset'] as const) {
      const percent = id === 'level' || id === 'inset';
      const n = setup[id] * (percent ? 100 : 1);
      input(id).value = String(n);
      set(id + '-value', percent ? Math.round(n) + '%' : Number(n.toFixed(2)) + ' m');
    }
    input('zoom').checked = setup.zoom;
    pressed('hand', manual);
    pressed('mute', muted);
    set('mute', muted ? 'Fade in' : 'Fade out');
    set('hand', manual ? 'Return to tracks' : 'Take by hand');
    for (const id of ['demo', 'camera', 'file']) pressed(id, id === source);
    button('feed').disabled = source === 'demo';
    button('pause').hidden = source === 'camera';
    button('pause').innerHTML = icon(paused ? 'Play' : 'Pause');
    button('pause').title = paused ? 'Resume' : 'Pause';
    button('pause').setAttribute('aria-label', button('pause').title);
    el('calibration').hidden = source === 'demo';
    set('dimensions', venue.width + ' × ' + venue.depth + ' m · ' + (studio ? 'Show rig' : 'Practice rig'));
    if (!studio) {
      input('width').value = String(venue.width);
      input('depth').value = String(venue.depth);
    }
  }
  function patchUI() {
    input('patch').value = assigned.map((i) => i + 1).join(', ');
    set('summary', assigned.length + ' assigned · ' + patch.length + ' available');
    el('bank').innerHTML = patch
      .map(
        (i) =>
          `<label><input type="checkbox" data-head="${i}" ${assigned.includes(i) ? 'checked' : ''}>${i + 1} · ${esc(fixtures[i].name)}</label>`,
      )
      .join('');
  }
  function select(idsNext: number[]) {
    if (recording) return say('Stop recording before selecting different performers.');
    if (idsNext.length > 8) {
      say('Choose up to eight performers.');
      return;
    }
    ids = idsNext;
    manual = false;
    modeUI();
    statusKey = '';
  }
  function toggle(id: number) {
    if (setup.mode === 'single') select(ids[0] === id ? [] : [id]);
    else select(ids.includes(id) ? ids.filter((n) => n !== id) : [...ids, id]);
  }
  function useDemo() {
    stop();
    source = 'demo';
    show('plan');
    clock = 0;
    modeUI();
    set('source', 'Sample blocking · three moving performers. Select a performer to change the pickup.');
    say('Choose performers on the map. Take by hand for manual focus. Sample playback stays in preview.');
  }
  function prepareFloor() {
    release();
    corners = [];
    matrix = undefined;
    manual = false;
    resetTargets();
    show('feed');
    modeUI();
    say('Click the floor corners as seen from the audience. Start at the far left.');
  }
  function videoFailure(reason: string) {
    if (!manual) finishCapture('Tracking stopped.');
    // If the picture fails during a take, the tracker watchdog holds then
    // fades the assigned lights. Keep ownership until the operator releases.
    stopVision?.();
    stopVision = undefined;
    stream?.getTracks().forEach((t) => t.stop());
    stream = undefined;
    set('source', 'Vision stopped · ' + reason);
    say('Tracking lost. Release to the show, take by hand or restart the input.');
  }
  async function useVideo(type: 'camera' | 'file', file?: File) {
    stop();
    source = type;
    const version = generation;
    modeUI();
    show('feed');
    set('source', file?.name ?? 'Requesting camera…');
    say('Waiting for video…');
    try {
      if (type === 'camera') {
        if (!navigator.mediaDevices?.getUserMedia) throw Error('Camera access needs HTTPS or localhost.');
        const media = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (version !== generation || !active()) {
          media.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = media;
        video.srcObject = media;
        media.getVideoTracks()[0].onended = () => {
          if (version === generation) videoFailure('Camera disconnected.');
        };
      } else {
        fileUrl = URL.createObjectURL(file!);
        video.src = fileUrl;
      }
      video.muted = true;
      await video.play();
      if (version !== generation || !active()) return;
      screenW = video.videoWidth;
      screenH = video.videoHeight;
      prepareFloor();
      set('source', 'Loading the pose model…');
      stopVision = startVision(
        video,
        () => {
          if (version === generation) set('source', (file?.name ?? 'Camera') + ' · local pose tracking');
        },
        (feet, age, mediaTime) => {
          if (version !== generation || !active()) return;
          latency = age;
          fileTime = mediaTime;
          seenAt = performance.now();
          if (!matrix) return;
          points = feet.flatMap((p) => {
            try {
              return [{ ...matrix!.toStage(p), confidence: p.confidence }];
            } catch {
              return [];
            }
          });
        },
        (reason) => {
          if (version === generation) videoFailure(reason);
        },
      );
    } catch (e) {
      if (version === generation) videoFailure(e instanceof Error ? e.message : String(e));
    }
  }
  function bank() {
    const list = [...tracks.filter((t) => t.status !== 'lost').map((t) => t.id)];
    for (const id of ids) if (!list.includes(id)) list.push(id);
    const key = list.join() + ':' + ids.join() + ':' + manual;
    if (key !== statusKey) {
      statusKey = key;
      el('tracks').innerHTML =
        list
          .map(
            (id) =>
              `<button type="button" data-person="${id}" style="--track:${trackInk(id)}" aria-pressed="${!manual && ids.includes(id)}"><i></i><b>${label(id)}</b><em></em><small></small></button>`,
          )
          .join('') || '<p>Waiting for a performer inside the calibrated floor.</p>';
    }
    const seen = tracks.filter((t) => t.status === 'active').length;
    set('count', seen + ' visible · ' + (manual ? 'hand' : ids.length + ' picked'));
    for (const item of el('tracks').querySelectorAll<HTMLElement>('[data-person]')) {
      const t = tracks.find((t) => t.id === Number(item.dataset.person));
      const status = t?.status ?? 'lost';
      const text = item.querySelector('small')!,
        tag = item.querySelector('em')!;
      const info =
        t && status !== 'lost'
          ? (t.x * venue.width).toFixed(1) + ' × ' + (t.y * venue.depth).toFixed(1) + ' m'
          : 'Select a new track';
      if (text.textContent !== info) text.textContent = info;
      const state = status === 'active' ? Math.round(t!.confidence * 100) + '%' : status;
      if (tag.textContent !== state) tag.textContent = state;
    }
  }
  function available() {
    const inputOK = source === 'camera' && !!matrix && !!stream?.active && !!stopVision;
    return (
      !recording &&
      (manual || inputOK) &&
      !document.hidden &&
      (studio ? studio.canTake() && !!assigned.length : !!oscHost)
    );
  }
  const outputBusy = () => !!(live || checkingOutput || studio?.connected() || oscHost);
  const pickupPoint = () => recordPoint(setup.mode, manual, ids, tracks, targets);
  const observed = () => !manual && source !== 'demo';
  function captureClock() {
    if (manual) return performance.now() / 1000;
    if (source === 'demo') return clock;
    if (source === 'file') return fileTime;
    return (seenAt - latency) / 1000;
  }
  function captureIssue() {
    if (checkingOutput) return 'Checking output…';
    if (outputBusy()) return 'Disconnect output to record a rehearsal.';
    if (document.hidden) return 'Window hidden.';
    if (!manual && setup.mode === 'split') return 'Choose Solo, Group or Take by hand.';
    if (!manual && paused) return 'Resume playback to record.';
    if (muted || !setup.level) return 'Fade in and raise the cue level first.';
    if (observed() && (!matrix || !stopVision)) return 'Start tracking and mark the floor first.';
    if (!pickupPoint())
      return manual ? 'Move inside the allowed floor.' : 'Select visible performers inside the floor.';
    return '';
  }
  function captureUI() {
    const issue = captureIssue();
    button('record').disabled = !recording && !!issue;
    pressed('record', !!recording);
    set('record', recording ? 'Stop path' : 'Record path');
    button('record-cancel').hidden = !recording;
    button('record-timer').hidden = !recording;
    if (recording) set('record-timer', 'Stop · ' + recording.duration.toFixed(1) + ' s');
    el('capture-actions').hidden = !!take;
    el('take-info').hidden = !take;
    el('path-actions').hidden = !take;
    if (studio) {
      button('path-edit').hidden = !studio.editPath;
      button('path-edit').disabled = outputBusy() || !takeHeads.length;
    }
    set(
      'path-note',
      take
        ? takeNote
        : recording
          ? 'Recording aim only. Stops on tracking loss.'
          : issue || 'Capture aim and timing for a cue. No video is saved.',
    );
  }
  function showTake(result: PathTake) {
    const { path, maxError } = result;
    const duration = path.keys[path.keys.length - 1].time;
    set('path-duration', duration.toFixed(2) + ' s · ' + path.keys.length + ' keys');
    set('path-error', (maxError < 0.01 ? '<1' : Math.ceil(100 * maxError)) + ' cm max deviation');
    el('path-error').classList.toggle('fs-loose', maxError > 0.2);
    const svg = el('take-info').querySelector('svg')!;
    const xs = path.keys.map((k) => k.x * venue.width);
    const zs = path.keys.map((k) => k.depth * venue.depth);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cz = (Math.max(...zs) + Math.min(...zs)) / 2;
    const scale = Math.min(
      86 / (Math.max(...xs) - Math.min(...xs)),
      44 / (Math.max(...zs) - Math.min(...zs)),
      200,
    );
    const line = Array.from({ length: 193 }, (_, i) => {
      const p = sampleFocusPath(path, (duration * i) / 192);
      return [
        (47 + (p.x * venue.width - cx) * scale).toFixed(2),
        (26 - (p.depth * venue.depth - cz) * scale).toFixed(2),
      ];
    });
    svg.querySelector('path')!.setAttribute('d', 'M' + line.join('L'));
    svg.querySelectorAll('circle').forEach((node, i) => {
      const xy = line[i ? line.length - 1 : 0];
      node.setAttribute('cx', xy[0]);
      node.setAttribute('cy', xy[1]);
    });
  }
  function finishCapture(reason = '') {
    if (!recording) return;
    const current = recording;
    recording = undefined;
    if (!active()) return;
    try {
      take = current.finish();
      showTake(take);
      takeNote =
        (reason ? reason + ' Kept up to the last valid position. ' : '') +
        (studio?.editPath && takeHeads.length
          ? 'Edit or download before closing.'
          : 'Download before closing.');
      say('Path ready. ' + takeNote);
    } catch (e) {
      say([reason, e instanceof Error ? e.message : String(e)].filter(Boolean).join(' '));
    }
    controls();
  }
  function recordFrame(fresh: boolean, elapsed: number) {
    if (!recording) return;
    if (outputBusy() || document.hidden) return finishCapture('Rehearsal interrupted.');
    if (elapsed > 0.25) return finishCapture('Gap in the recording.');
    const point = pickupPoint();
    if (!point) return finishCapture('Target lost.');
    if (observed() && !fresh) return;
    try {
      recording.add(captureClock(), point);
    } catch (e) {
      finishCapture(e instanceof Error ? e.message : String(e));
    }
  }
  function controls() {
    const ready = available();
    const black = studio?.blackout();
    if (live && ((studio && !studio.canTake()) || document.hidden)) release();
    button('cut').hidden = !live;
    if (studio) pressed('black', !!black);
    set('air', black ? 'Blackout' : live ? 'Live control' : studio?.connected() ? 'Standby' : 'Preview');
    el('air').classList.toggle('fs-live', live || !!black);
    const path = studio
      ? studio.canTake()
        ? 'Studio DMX · takes pan, tilt and optional zoom. Light levels remain limited by the cue.'
        : 'In Studio, connect a verified DMX output in Live mode first.'
      : oscHost
        ? 'OSC → ' + oscHost + ' · position data only.'
        : 'Use the local OSC runner to stream positions to another console.';
    set('path', path + (ready ? '' : ' Select a calibrated camera or Take by hand.'));
    el('confirm-wrap').hidden = !ready || live;
    button('arm').disabled =
      !ready || live || !input('confirm').checked || !targets.some((q) => q.gain > 0) || !!black;
    button('release').disabled = !live;
    captureUI();
    const locked = !!recording || live;
    for (const id of ['demo', 'camera', 'file', 'load', 'calibrate', 'assign']) button(id).disabled = locked;
    button('stop').disabled = live;
    for (const id of ['hand', 'single', 'group', 'split', 'clear', 'all', 'mute', 'pause'])
      button(id).disabled = !!recording;
    el('tracks').inert = !!recording;
    input('inset').disabled = !!recording;
    input('level').disabled = !!recording;
    if (!studio) {
      input('width').disabled = locked;
      input('depth').disabled = locked;
    }
    input('patch').disabled = locked;
    if (el('bank').inert !== locked) el('bank').inert = locked;
    const guide = el('guide');
    guide.hidden = !(view === 'feed' && !matrix && video.readyState >= 2);
    if (!guide.hidden)
      set(
        'guide',
        String(corners.length + 1) + ' / 4 · Mark the ' + cornersText[corners.length] + ' floor corner',
      );
  }
  function frame(now: number) {
    if (!active()) return;
    raf = requestAnimationFrame(frame);
    const elapsed = Math.max(0, (now - previous) / 1000);
    const fresh = !!points;
    const dt = Math.min(0.1, elapsed);
    previous = now;
    if (source === 'demo') {
      if (!paused) clock += dt;
      const u = clock * 0.45;
      tracks = [
        { x: 0.24 + 0.13 * Math.sin(u), y: 0.63 + 0.12 * Math.sin(u * 0.8) },
        { x: 0.51 + 0.17 * Math.sin(u * 0.63), y: 0.31 + 0.07 * Math.sin(u) },
        { x: 0.78 + 0.1 * Math.cos(u * 1.4), y: 0.66 + 0.15 * Math.sin(u + 0.7) },
      ].map((p, i) => ({ ...p, status: 'active', id: i + 1, gain: 1, confidence: 1 }));
      if (!epoch) {
        ids = setup.mode === 'single' ? [1] : [1, 2, 3];
        epoch = 1;
      }
    } else {
      // Chrome can round odd video dimensions down to an even number for the
      // first frames. The floor map uses normalized coordinates. Keep the
      // original baseline so repeated small changes still trigger a reset.
      const tolerance = live ? 0 : 1;
      if (
        screenW &&
        video.videoWidth &&
        (Math.abs(screenW - video.videoWidth) > tolerance ||
          Math.abs(screenH - video.videoHeight) > tolerance)
      ) {
        screenW = video.videoWidth;
        screenH = video.videoHeight;
        if (live) {
          videoFailure('Image size changed. Check the floor again.');
          matrix = undefined;
        } else prepareFloor();
      }
      if (points || performance.now() - seenAt > 150) {
        tracks = tracker.update(points ?? [], performance.now() / 1000);
        points = undefined;
      }
    }
    fade = Math.max(0, Math.min(1, fade + (muted ? -1 : 1) * dt * 3));
    const effective = { ...setup, level: setup.level * fade };
    const persons = manual ? [{ ...hand, id: 0, confidence: 1, gain: 1, status: 'active' as const }] : tracks;
    const picked = manual ? [0] : ids;
    targets = solveFocus(venue, persons, picked, effective);
    recordFrame(fresh, elapsed);
    pickups = routeFocus(s, assigned, targets, effective, pickups);
    if (live && !manual && source !== 'camera') release();
    if (live && osc) osc.output(now, targets, setup.height);
    const pose = view === 'stage' ? studio?.pose() : undefined;
    canvas.hidden = view === 'stage' && !pose;
    if (!canvas.hidden)
      plot.draw({
        height: setup.height,
        pose,
        tracks: persons,
        ids: picked,
        targets,
        pickups,
        inset: setup.inset,
        image: view === 'feed' ? video : undefined,
        corners,
        matrix,
      });
    if (now - lastUI > 85) {
      lastUI = now;
      bank();
      controls();
      set(
        'result',
        [...pickups.values()].filter((p) => p.gain).length + ' / ' + assigned.length + ' heads on target',
      );
      set(
        'metrics',
        source === 'demo'
          ? paused
            ? 'Paused'
            : 'Rehearsal'
          : latency
            ? Math.round(latency) + ' ms vision'
            : 'Local vision',
      );
    }
  }
  let lastUI = -Infinity;
  function bind(id: string, fn: () => void) {
    button(id).onclick = () => {
      try {
        fn();
        controls();
      } catch (e) {
        fail(e);
      }
    };
  }
  function move(e: PointerEvent, down = false) {
    const p = plot.read(e, view === 'feed');
    if (!p) return;
    if (view === 'feed' && !matrix) {
      if (!down || video.readyState < 2 || live) return;
      corners.push(p);
      if (corners.length === 4) {
        try {
          matrix = calibrate(corners);
          resetTargets();
          say('Floor mapped. Select performers when they appear. Verify all four corners before a take.');
        } catch (e) {
          corners = [];
          fail(e);
        }
      }
      return;
    }
    let stage = p;
    try {
      if (view === 'feed') stage = matrix!.toStage(p);
    } catch {
      return;
    }
    if (manual) {
      if (stage.x >= 0 && stage.y >= 0 && stage.x <= 1 && stage.y <= 1) hand = stage;
      return;
    }
    if (down) {
      const d = (q: XY) => Math.hypot(q.x - stage.x, q.y - stage.y);
      const hit = tracks.filter((t) => t.status !== 'lost' && d(t) < 0.09).sort((a, b) => d(a) - d(b))[0];
      if (hit) toggle(hit.id);
      else say('Select a performer, or choose Take by hand to drag the focus.');
    }
  }
  canvas.onpointerdown = (e) => {
    drag = true;
    canvas.setPointerCapture(e.pointerId);
    move(e, true);
  };
  canvas.onpointermove = (e) => {
    if (manual && drag) move(e);
  };
  canvas.onlostpointercapture = () => {
    drag = false;
  };
  for (const id of ['plan', 'feed', 'stage']) if (el(id)) bind(id, () => show(id));
  bind('record', () => {
    if (recording) return finishCapture();
    const issue = captureIssue();
    if (issue || take) return say(issue || 'Download or discard the previous path first.');
    takeHeads = assigned.map((i) => fixtures[i].id);
    input('confirm').checked = false;
    recording = new FollowCapture(venue, captureClock(), pickupPoint()!);
    say('Recording aim and timing. Choose Stop path when the move ends.');
  });
  bind('record-timer', () => finishCapture());
  bind('record-cancel', () => {
    recording = undefined;
    takeHeads = [];
    say('Recording cancelled.');
  });
  bind('path-export', () => {
    if (take) download('Followspot.path.json', pathJSON(take));
  });
  bind('path-discard', () => {
    take = undefined;
    takeHeads = [];
    say('Recorded path discarded.');
  });
  if (studio)
    bind('path-edit', () => {
      const edit = studio.editPath;
      if (!edit || !take || !takeHeads.length || outputBusy() || document.hidden) return;
      const { path } = take;
      nextPath = () => edit(path, takeHeads);
      root.close();
    });
  bind('demo', () => {
    epoch = 0;
    useDemo();
  });
  bind('stop', () => {
    epoch = 0;
    useDemo();
  });
  bind('camera', () => void useVideo('camera'));
  bind('file', () => input('upload').click());
  input('upload').onchange = () => {
    const file = input('upload').files?.[0];
    input('upload').value = '';
    if (file && !live && !recording) void useVideo('file', file);
  };
  bind('calibrate', prepareFloor);
  bind('pause', () => {
    paused = !paused;
    if (source === 'file') {
      if (paused) video.pause();
      else void video.play().catch(fail);
    }
    modeUI();
  });
  video.onended = () => {
    paused = true;
    modeUI();
    say('Video ended. Press Play to replay and choose new tracks.');
    if (!manual) finishCapture();
  };
  bind('hand', () => {
    if (!manual && targets[0]?.gain) hand = { x: targets[0].point.x, y: targets[0].point.depth };
    if (handOnly()) return say('Release live control before changing sources.');
    manual = !manual;
    if (manual && (view !== 'stage' || canvas.hidden)) show('plan');
    modeUI();
  });
  bind('mute', () => {
    muted = !muted;
    modeUI();
  });
  for (const key of ['single', 'split', 'group'] as const)
    bind(key, () => {
      setup.mode = key;
      if (key === 'single') ids = ids.slice(0, 1);
      modeUI();
    });
  const handOnly = () => live && manual && (source !== 'camera' || !matrix || !stream?.active || !stopVision);
  const visible = () => tracks.filter((t) => t.status === 'active').map((t) => t.id);
  bind('all', () => {
    if (handOnly()) return;
    if (setup.mode === 'single') setup.mode = 'split';
    select(visible().slice(0, 8));
  });
  bind('clear', () => {
    if (handOnly()) return;
    select([]);
  });
  el('tracks').onclick = (e) => {
    const item = (e.target as Element).closest<HTMLElement>('[data-person]');
    if (!item || handOnly()) return;
    toggle(Number(item.dataset.person));
  };
  input('height').max = String(Math.min(5, venue.height - 0.01));
  for (const key of ['height', 'diameter', 'level', 'inset'] as const)
    input(key).oninput = () => {
      setup[key] = input(key).valueAsNumber / (key === 'level' || key === 'inset' ? 100 : 1);
      modeUI();
    };
  input('zoom').onchange = () => {
    setup.zoom = input('zoom').checked;
  };
  bind('assign', () => {
    assigned = parseHeads(input('patch').value, fixtures);
    patchUI();
    input('confirm').checked = false;
    say(assigned.length + ' heads assigned.');
  });
  el('bank').onchange = (e) => {
    if (live || recording) return;
    const field = e.target as HTMLInputElement,
      n = Number(field.dataset.head);
    if (!patch.includes(n)) return;
    assigned = field.checked ? [...assigned, n] : assigned.filter((i) => i !== n);
    input('confirm').checked = false;
    patchUI();
  };
  if (!studio)
    for (const key of ['width', 'depth'] as const)
      input(key).onchange = () => {
        const field = input(key);
        if (!live && !recording && field.checkValidity() && Number.isFinite(field.valueAsNumber)) {
          venue[key] = field.valueAsNumber;
          input('confirm').checked = false;
        }
        modeUI();
      };
  el('direct').onsubmit = (e) => {
    e.preventDefault();
    try {
      const line = input('prompt').value;
      const edit = direction(line, visible());
      if (recording && (edit.ids || edit.key === 'level'))
        throw Error('Stop recording before changing performers or level.');
      if (edit.ids) {
        if (handOnly()) throw Error('Release live control before changing the tracking source.');
        setup.mode = edit.mode;
        select(edit.ids);
      } else {
        if (edit.key === 'height' && edit.value >= venue.height)
          throw Error('Choose a height below the venue trim.');
        setup[edit.key] = edit.value;
      }
      modeUI();
      say('Direction applied · ' + line);
      input('prompt').value = '';
    } catch (e) {
      fail(e);
    }
  };
  bind('save', () =>
    download('Followspot.setup.json', saveFollow(venue, fixtures, assigned, corners, setup)),
  );
  bind('load', () => input('setup').click());
  input('setup').onchange = async () => {
    const file = input('setup').files?.[0];
    input('setup').value = '';
    if (!file || live || recording) return;
    try {
      if (file.size > 350000) throw Error('Setup file too large.');
      const data = readFollow(await file.text(), fixtures, studio ? venue : undefined);
      if (!active() || live || recording) return;
      epoch = 0;
      release();
      assigned = data.assigned;
      setup = data.setup;
      manual = false;
      resetTargets();
      if (!studio) {
        venue.width = data.width;
        venue.depth = data.depth;
      }
      corners = source === 'demo' ? [] : data.corners;
      matrix = corners.length === 4 ? calibrate(corners) : undefined;
      patchUI();
      modeUI();
      say(
        source === 'demo' && data.corners.length
          ? 'Setup loaded. Start the camera, then load again to reuse camera alignment.'
          : 'Setup loaded. Verify alignment and reselect performers.',
      );
    } catch (e) {
      fail(e);
    }
  };
  bind('arm', () => {
    if (
      !available() ||
      !input('confirm').checked ||
      studio?.blackout() ||
      !targets.some((t) => t.gain > 0) ||
      live
    )
      return;
    if (!studio)
      osc = oscSession(() => {
        release();
        say('OSC relay unavailable. Control released.');
      });
    if (source === 'camera' && screenW && video.videoWidth) {
      if (Math.abs(screenW - video.videoWidth) > 1 || Math.abs(screenH - video.videoHeight) > 1) {
        release();
        prepareFloor();
        return;
      }
      screenW = video.videoWidth;
      screenH = video.videoHeight;
    }
    live = true;
    button('cut').hidden = false;
    say('Live control. Release restores the underlying cue. Fade out keeps the current position.');
  });
  bind('cut', () => button('release').click());
  bind('live-link', () => el('take').scrollIntoView({ block: 'nearest' }));
  bind('release', () => {
    release();
    say('Control released.');
  });
  if (studio) {
    bind('black', studio.black);
    bind('close', () => root.close());
  } else if (checkingOutput) {
    void fetch('/api/follow/status', { signal, cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        const studioLink = root.querySelector<HTMLAnchorElement>('.fs-bar a');
        if (studioLink && typeof data.active === 'boolean') {
          studioLink.href = 'https://eric-rolph.github.io/open-ambilight/';
        }
        if (data.active && typeof data.destination === 'string') oscHost = data.destination;
      })
      .catch(() => {})
      .finally(() => {
        checkingOutput = false;
      });
  }
  function shutdown() {
    if (signal.aborted) return;
    abort.abort();
    cancelAnimationFrame(raf);
    resize.disconnect();
    stop();
    document.body.classList.remove('fs-stage');
    for (const k of ['left', 'top', 'width', 'height']) document.body.style.removeProperty('--fs-' + k);
    root.className = '';
    root.removeAttribute('aria-label');
    root.replaceChildren();
    studio?.close();
    if (nextPath) queueMicrotask(nextPath);
  }
  root.addEventListener(
    'cancel',
    (e) => {
      if (!studio) {
        e.preventDefault();
        release();
        if (recording) finishCapture();
        else say('Control released.');
      }
    },
    { signal },
  );
  root.addEventListener('close', shutdown, { once: true, signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        release();
        finishCapture('Window hidden.');
        resetTargets();
        say('Window hidden. Control released. Recheck pickups before taking control.');
      }
    },
    { signal },
  );
  window.addEventListener('pagehide', shutdown, { signal });
  root.showModal();
  resize.observe(screen);
  useDemo();
  patchUI();
  frame(performance.now());
  return {
    pickups: () => {
      if (!active() || document.hidden) return;
      if (studio?.connected())
        return live && studio.canTake() && (manual || source === 'camera') ? pickups : undefined;
      return live ? undefined : pickups;
    },
  };
}
