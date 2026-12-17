import './style.css';
import { Signals } from '../interaction/panel';
import { wallPreview, preset as signalPreset } from '../interaction/routes';
import {
  createElement,
  Volume2,
  VolumeX,
  FolderOpen,
  Download,
  BookOpen,
  Monitor,
  Box,
  EyeOff,
  Maximize,
  SkipBack,
  Play,
  Pause,
  RotateCcw,
  ImagePlus,
  Camera,
  Zap,
  X,
  Pin,
  Music,
  Undo2,
  Redo2,
  Sparkles,
  Shuffle,
  Scissors,
  SkipForward,
  Pencil,
} from 'lucide';
import { Stage } from '../studio/stage';
import { ShowEngine } from '../studio/engine';
import { cueAt } from '../studio/model';
import { cueDuration } from '../studio/transition';
import { cameraAngles } from '../studio/gpu/camera';
import { defaults } from '../studio/gpu/quality';
import { recordingAnalysis } from '../studio/nightfallRecording';
import track from '../studio/nightfall-extended.mp3?url';
import { raster } from './rig';
import { arrange, enterFade, firstPattern, lookPresets, wallFlashes, flashes, sceneAt, transitionAt, wallFrame, looks, levels, type Score, type Scene } from './score';
import { Display, type Frame } from './display';
import { createDeck } from './deck';
import { mountStudioReturn } from './studioReturn';
import { mountPublisher } from './sharedGpu';
import { Session } from './session';
import { openEdit, effectsFor } from './playback';
import { analyze, analysisAt, venue, demo } from './music';
import { maxStudyBytes, readStudy, withStudy } from '../studio/stemStudy';
import { draft, explain, recut, type Pace, type Track, type Brief } from './director';
import { checkBoundary, insert, movedShot, removeCut, retime, endOf, saveList, cmx } from './edl';
import { maxTimeline, writeTimeline } from './interchange';
import { rateControls, reviewTimeline } from './timelineReview';
import { laserPatterns } from '../studio/fx';
import { flashNames } from '../studio/flashScore';

const el = (id: string) => document.getElementById(id)!;
const input = (id: string) => el(id) as HTMLInputElement;
const canvas = (id: string) => el(id) as HTMLCanvasElement;
const select = (id: string) => el(id) as HTMLSelectElement;
const pressed = (b: Element, yes: boolean) => b.setAttribute('aria-pressed', String(yes));
const icons = {
  Volume2,
  FolderOpen,
  Download,
  BookOpen,
  Monitor,
  Box,
  EyeOff,
  Maximize,
  SkipBack,
  Play,
  RotateCcw,
  ImagePlus,
  Camera,
  Zap,
  X,
  Pin,
  Music,
  Undo2,
  Redo2,
  Sparkles,
  Shuffle,
  Scissors,
  SkipForward,
  Pencil,
};
document
  .querySelectorAll<HTMLElement>('[data-icon]')
  .forEach((i) => i.replaceWith(createElement(icons[i.dataset.icon as keyof typeof icons])));
let timer = 0;
function message(text: string, sticky = false) {
  clearTimeout(timer);
  el('status').textContent = text;
  el('status').hidden = false;
  if (!sticky) timer = window.setTimeout(() => (el('status').hidden = true), 4200);
}
const clock = (t: number) =>
  Math.floor(t / 60) + ':' + ((Math.floor(t * 10) % 600) / 10).toFixed(1).padStart(4, '0');
const rangeKeys = ['speed', 'detail', 'amount', 'gain', 'power'] as const;
type Key = (typeof rangeKeys)[number] | 'mix';

function run(gl: WebGL2RenderingContext) {
  const song = new Audio(track);
  let session = new Session(demo);
  let { score, length } = session;
  let music = demo;
  let automatic = flashes;
  let show = venue(music);
  let base = show.effects ?? [];
  let variant = 0;
  const stage = new Stage(canvas('venue'), invalidate);
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  stage.prepare(show.fixtures);
  Object.assign(stage.gpu.settings, defaults);
  const video = canvas('video');
  const maxEdge = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const presets = lookPresets();
  let scene = 0,
    cut = false,
    stageView = false,
    pending = 0;
  let work = false;
  let signals: Signals | undefined;
  let signalSession: ReturnType<Signals['snapshot']> | undefined;
  let signalsBypassed = false;
  let routes = signalPreset(0, 'wall');
  let flat = new Display(gl),
    surface: Display | undefined,
    current: Frame;
  let sources = '';
  const deck = createDeck(
    song,
    maxEdge,
    () => {
      input('mix').disabled = !deck.source;
      const inventory = JSON.stringify(deck.items());
      if (sources !== inventory) {
        sources = inventory;
        refresh();
      }
      invalidate();
    },
    message,
    () => music.map,
    (slot, at) =>
      attempt(() => {
        session.take(session.index(at), at, slot);
        if (session.mode === 'record') deck.link(slot);
        if (!score.mix) score.mix = 100;
        refresh();
      }),
    () => mode('script'),
    () => session.mode === 'record',
  );
  const publisher = mountPublisher(video, invalidate);
  const studioReturn = mountStudioReturn(video, invalidate, el('studioReturn'));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let enabled = !reduced.matches,
    manual = -Infinity,
    lastShot = -Infinity;
  let previousHit = -1;
  let suppress = -1;
  const meters = document.querySelectorAll('meter');
  stage.gpu.surface = (ctx, camera, w, h) => {
    surface ??= new Display(ctx, true);
    surface.draw(current, camera, w, h);
  };
  stage.gpu.layer.addEventListener('webglcontextlost', () => {
    surface = undefined;
  });
  video.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    song.pause();
    message('Video preview interrupted. Waiting for graphics recovery.', true);
  });
  video.addEventListener('webglcontextrestored', () => {
    flat = new Display(gl);
    el('status').hidden = true;
    invalidate();
  });

  function invalidate() {
    if (!pending) pending = requestAnimationFrame(draw);
  }
  function draw(now: number) {
    pending = 0;
    const t = Math.min(length, song.currentTime);
    const next = session.index(t);
    if (next !== scene) {
      scene = next;
      refresh();
    }
    deck.sync();
    const active = session.active(t);
    deck.follow(active.slot ?? 0, (active.inPoint ?? 0) - active.time, session.manualSource);
    deck.composite(score.fit === 1);
    const bands = music === demo ? undefined : analysisAt(music.map, t);
    const { mask, mix, mesh, blend, fit } = score;
    current = {
      ...wallFrame(
        score.scenes,
        t,
        timeline(),
        length,
        music.map.study ? levels(t, music.map.study) : bands?.stems,
        session.mode === 'live' ? active : undefined,
        music.map.bpm,
      ),
      source: deck.source,
      mask,
      mix,
      mesh,
      blend,
      fit,
    };
    const [kick, bass, melody] = current.stems;
    const signal = signals?.tick(now, { kick, bass, melody }, {
      time: t, duration: length, playing: !song.paused, bpm: music.map.bpm, beatOffset: music.map.offset,
    });
    const age = Math.max(0, (now - manual) / 1000);
    if (current.photo?.seed !== suppress) suppress = -1;
    if (!enabled || cut || work) current.photo = undefined;
    else if (age < 0.55) {
      current.photo = {
        age,
        kind: current.flash > 1 ? current.flash : 2,
        seed: Math.floor(manual) % 997,
        power: current.flash ? current.power / 100 : 0,
      };
    } else if (current.photo?.seed === suppress) current.photo = undefined;
    else if (current.photo) {
      if (current.photo.seed !== previousHit && now - lastShot < 1000) current.photo = undefined;
      else if (current.photo.seed !== previousHit) {
        previousHit = current.photo.seed;
        lastShot = now;
      }
    }
    if (cut || work) current.gain = 0;
    const baseWall = current;
    if (signal?.set.length) current = wallPreview(baseWall, signal.set);
    meters.forEach((meter, i) => (meter.value = current.stems[i]));
    input('seek').value = String(t);
    el('cursor').style.left = (100 * t) / length + '%';
    if (!song.paused || recenter) center(t);
    el('clock').textContent = clock(t);
    if (stageView) {
      const index = cueAt(show.cues, t),
        cue = show.cues[index],
        previous = show.cues[index - 1];
      const age = t - cue.time,
        fade = cueDuration(cue);
      const frame = engine.render({
        show,
        cue,
        previous,
        time: t,
        cueAge: age,
        previousAge: previous ? t - previous.time : undefined,
        motionTime: t,
        mix: previous && fade ? Math.min(1, age / fade) : 1,
        audio: bands?.audio ?? recordingAnalysis(t, 1),
        blackout: work,
      });
      stage.render(show, work ? { ...frame, fxTime: undefined } : frame, '', false, now);
      if (!stage.gpu.active && canvas('venue').clientWidth) {
        toggle(false);
        message('3D unavailable. Showing the wall feed.');
      }
    }
    // Publish the committed mix even when auditioning a different look locally.
    // capture() copies pixels synchronously before its first async encode.
    const publishing = publisher.ready || studioReturn.ready;
    if (publishing && signal?.programSet) {
      flat.draw(signal.programSet.length ? wallPreview(baseWall, signal.programSet) : baseWall);
      publisher.capture();
      void studioReturn.capture();
      if (!stageView) flat.draw(current);
    } else if (!stageView || publishing) {
      flat.draw(current);
      publisher.capture();
      void studioReturn.capture();
    }
    if (!song.paused || deck.live || age < 0.55 || signal?.listen) invalidate();
  }
  function workLight(enabled: boolean) {
    work = enabled;
    pressed(el('work'), work);
    (el('black') as HTMLButtonElement).disabled = work;
    Object.assign(stage.gpu.settings, defaults, work ? { exposure: 1.7, room: 2.2, haze: 0 } : {});
    invalidate();
  }
  el('work').onclick = () => workLight(!work);
  function toggle(enabled: boolean) {
    stageView = enabled;
    if (!enabled) workLight(false);
    pressed(el('stage'), enabled);
    pressed(el('feed'), !enabled);
    video.hidden = enabled;
    for (const id of ['house', 'seatLabel', 'meshLabel', 'work']) el(id).hidden = !enabled;
    el('maskLabel').hidden = enabled;
    el('readout').textContent = enabled ? 'Rig study' : '1,792 × 896';
    invalidate();
  }
  el('stage').onclick = () => toggle(true);
  el('feed').onclick = () => toggle(false);
  el('black').onclick = () => {
    cut = !cut;
    pressed(el('black'), cut);
    el('black').lastChild!.textContent = cut ? 'Restore wall' : 'Cut wall';
    invalidate();
  };
  el('full').onclick = () =>
    el('screen')
      .requestFullscreen?.()
      .catch(() => message('Fullscreen unavailable.'));
  if (!document.fullscreenEnabled) el('full').hidden = true;
  new ResizeObserver(invalidate).observe(el('screen'));
  function camera() {
    const index = select('seat').selectedIndex;
    Object.assign(stage, cameraAngles[index === 4 ? 0 : index]);
    stage.zoom = index === 4 ? 1.9 : 1.12;
    invalidate();
  }
  select('seat').onchange = camera;
  camera();
  const pointer = canvas('venue');
  pointer.onpointerdown = (e) => pointer.setPointerCapture(e.pointerId);
  pointer.onpointermove = (e) => {
    if (!pointer.hasPointerCapture(e.pointerId)) return;
    stage.yaw = Math.max(-65, Math.min(65, stage.yaw + e.movementX * 0.26));
    stage.elevation = Math.max(1, Math.min(45, stage.elevation + e.movementY * 0.19));
    invalidate();
  };
  input('mesh').onchange = () => {
    edit(() => {
      score.mesh = input('mesh').checked;
    });
  };
  select('mask').onchange = () => {
    edit(() => {
      score.mask = select('mask').selectedIndex;
    });
  };

  let recenter = false;
  const rolling = el('rolling');
  const zoom = select('zoom');
  function center(t: number) {
    if (zoom.value !== '1') {
      const x = (t / length) * rolling.scrollWidth;
      if (recenter || x < rolling.scrollLeft || x > rolling.scrollLeft + rolling.clientWidth - 4)
        rolling.scrollLeft = x - rolling.clientWidth * (recenter ? 0.45 : 0.12);
    }
    recenter = false;
  }
  zoom.onchange = () => {
    (rolling.firstElementChild as HTMLElement).style.width = Number(zoom.value) * 100 + '%';
    recenter = true;
    invalidate();
  };
  function seek(t: number) {
    recenter = !input('seek').matches(':active');
    manual = -Infinity;
    suppress = -1;
    deck.cancel();
    song.currentTime = Math.max(0, Math.min(length, t));
    deck.sync(true);
    invalidate();
  }
  input('seek').oninput = () => seek(input('seek').valueAsNumber);
  el('home').onclick = () => seek(0);
  function play() {
    if (song.paused) void song.play().catch(() => message('Could not start the song. Check audio playback.'));
    else song.pause();
  }
  song.onplay = song.onpause = () => {
    el('play').replaceChildren(createElement(song.paused ? Play : Pause));
    el('play').setAttribute('aria-label', song.paused ? 'Play' : 'Pause');
    deck.sync(true);
    invalidate();
  };
  song.onseeked = invalidate;
  song.onerror = () => message('Song unavailable. Reload or choose another track.', true);
  el('play').onclick = play;
  el('mute').onclick = () => {
    song.muted = !song.muted;
    el('mute').replaceChildren(createElement(song.muted ? VolumeX : Volume2));
    el('mute').title = song.muted ? 'Unmute audio' : 'Mute audio';
    el('mute').setAttribute('aria-label', el('mute').title);
  };
  document.onkeydown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ' && !(e.target as Element)?.closest('input')) {
      e.preventDefault();
      history(e.shiftKey);
    }
    if (e.code === 'Space' && !e.repeat && !(e.target as Element)?.closest('button,input,select,a')) {
      e.preventDefault();
      play();
    }
  };
  function waveform() {
    const wave = canvas('wave').getContext('2d')!;
    const { peaks } = music;
    wave.clearRect(0, 0, 2200, 94);
    wave.fillStyle = '#9298b4';
    for (let x = 0; x < 2200; x += 4) {
      const y = 2 + 44 * peaks[Math.floor((x * peaks.length) / 2200)];
      wave.fillRect(x, 47 - y, 2.7, 2 * y);
    }
    input('seek').max = String(length);
    el('length').textContent = '/ ' + clock(length);
    el('analysis').textContent = music === demo ? 'AI stem analysis' : 'Band analysis';
    el('bpm').textContent = Math.round(music.map.bpm) + ' BPM';
  }
  function audition(i: number) {
    const item = score.scenes[i];
    if (session.mode !== 'script')
      return attempt(() => {
        deck.cancel();
        session.take(i, song.currentTime);
        refresh();
      });
    const span = endOf(score.scenes, i, length) - item.time;
    seek(item.time + Math.min(span * 0.45, song.paused ? enterFade(score.scenes, i, length) || 0.001 : 0.001));
  }
  const number = (n: number) => String(n + 1).padStart(2, '0');
  function list() {
    const rows = el('decisions'),
      blocks = el('scenes');
    if (rows.children.length !== score.scenes.length) {
      rows.replaceChildren();
      blocks.replaceChildren();
      score.scenes.forEach((_, i) => {
        const b = document.createElement('button');
        b.append(document.createElement('span'));
        const row = document.createElement('button');
        row.innerHTML = '<i></i><time></time><span></span><small></small><b></b>';
        row.onclick = b.onclick = () => audition(i);
        rows.append(row);
        blocks.append(b);
      });
    }
    const items = deck.items();
    score.scenes.forEach((item, i) => {
      const b = blocks.children[i] as HTMLButtonElement;
      const row = rows.children[i] as HTMLButtonElement;
      b.style.flexGrow = String(endOf(score.scenes, i, length) - item.time);
      b.firstElementChild!.textContent = item.name;
      b.dataset.number = number(i);
      b.classList.toggle('pinned', !!item.pinned);
      b.title = clock(item.time) + ' · ' + item.name;
      b.style.setProperty('--bg', `linear-gradient(125deg,${item.ink}87,${item.flare}66)`);
      b.setAttribute('aria-label', b.title);
      pressed(b, scene === i);
      pressed(row, scene === i);
      row.title = b.title;
      row.querySelector('i')!.style.background = `linear-gradient(160deg,${item.ink},${item.flare})`;
      row.querySelector('time')!.textContent = clock(item.time);
      row.querySelector('span')!.textContent = item.name;
      const linked = items.find((c) => c.linked && c.slot === item.slot);
      row.querySelector('small')!.textContent = item.slot
        ? (linked ? 'Slot ' : 'Offline ') + item.slot
        : looks[item.look];
      row.querySelector('b')!.textContent = item.pinned ? '◆' : '';
      row.setAttribute(
        'aria-label',
        b.title + ' · ' + row.querySelector('small')!.textContent + (item.pinned ? ' · pinned' : ''),
      );
      if (i === scene && !rows.matches(':hover')) {
        const y = row.offsetTop;
        if (y < rows.scrollTop || y + row.offsetHeight > rows.scrollTop + rows.clientHeight)
          rows.scrollTop = y - row.offsetHeight;
      }
    });
    el('cueTotal').textContent = String(score.scenes.length);
  }
  function attempt(action: () => void) {
    try {
      action();
    } catch (e) {
      message(e instanceof Error ? e.message : 'Could not make that edit.');
      refresh();
    }
  }
  function mode(which: Session['mode']) {
    deck.cancel();
    session.modeTo(which, song.currentTime);
    refresh();
  }
  for (const k of ['script', 'live', 'record'] as const)
    el(k).onclick = () => mode(session.mode === k ? 'script' : k);
  el('go').onclick = () =>
    attempt(() => {
      deck.cancel();
      session.go(song.currentTime);
      refresh();
    });
  function history(redo: boolean, compare = false) {
    const time = session.restore(song.currentTime, redo, compare);
    if (time === undefined) return;
    score = session.score;
    deck.cancel();
    if (song.paused && !compare) seek(time);
    refresh();
  }
  el('oldVersion').onclick = () => {
    if (session.comparison === 'B') history(false, true);
  };
  el('newVersion').onclick = () => {
    if (session.comparison === 'A') history(true, true);
  };
  el('undo').onclick = () => history(false);
  el('redo').onclick = () => history(true);
  function edit(fn: () => void, structural = false) {
    attempt(() => {
      const t = song.currentTime;
      session.change(t, fn);
      if (structural) mode('script');
      else refresh();
    });
  }
  function update(fields: Partial<Scene>) {
    edit(() => {
      const next = { ...score.scenes[scene], ...fields, pinned: true };
      checkBoundary(score.scenes, scene, next);
      score.scenes[scene] = next;
    });
  }
  function generate(single = false) {
    attempt(() => {
      const reels = input('useMedia').checked ? deck.reels() : [];
      if (input('useMedia').checked && !reels.length)
        return message('Add an image or loop in Sources, or turn off Include deck clips.');
      const cuts = single ? score.scenes : recut(score.scenes, music.map, select('pacing').value as Pace);
      const next = draft(
        cuts,
        music.map,
        select('brief').value as Brief,
        ++variant,
        reels,
        single ? scene : undefined,
      );
      if (JSON.stringify(score.scenes) === JSON.stringify(next))
        return message('This direction matches the current edit. Try another style.');
      const changed = next.filter((s, i) => !s.pinned && (!single || i === scene));
      for (const c of changed) if (c.slot) deck.link(c.slot);
      edit(() => {
        score.scenes = next;
        if (changed.some((c) => c.slot) && !score.mix) score.mix = 100;
      }, true);
      session.comparison = 'B';
      el('newVersion').textContent = 'B · Draft ' + variant;
      refresh();
    });
  }
  el('draft').onclick = () => generate();
  el('retry').onclick = () => generate(true);
  input('reverse').onchange = () => update({ reverse: input('reverse').checked });
  const nameField = input('editName');
  let naming: Scene;
  el('rename').onclick = () => {
    naming = score.scenes[scene];
    nameField.hidden = false;
    nameField.value = naming.name;
    nameField.select();
    nameField.focus();
  };
  nameField.onkeydown = (e) => {
    if (e.key === 'Escape') nameField.value = naming.name;
    if (e.key === 'Escape' || e.key === 'Enter') nameField.blur();
  };
  nameField.onblur = () => {
    nameField.hidden = true;
    const name = nameField.value.trim();
    if (name && name !== naming.name && score.scenes.includes(naming))
      edit(() => {
        naming.name = name;
        naming.pinned = true;
      });
  };
  el('pin').onclick = () =>
    edit(() => {
      score.scenes[scene].pinned = !score.scenes[scene].pinned;
    });
  el('split').onclick = () =>
    edit(() => {
      score.scenes = insert(score.scenes, song.currentTime, length);
    }, true);
  el('removeCue').onclick = () =>
    edit(() => {
      if (score.scenes[scene].pinned && !confirm('Unpin and delete this cue?')) return;
      score.scenes = removeCut(score.scenes, scene, true);
    }, true);
  input('start').onchange = () =>
    edit(() => {
      const t = input('start').valueAsNumber;
      retime(score.scenes, scene, t, length);
      seek(t + 0.001);
    }, true);
  input('inPoint').onchange = () => {
    const v = input('inPoint').valueAsNumber;
    if (!(v >= 0 && v <= 86400)) {
      message('Set source in between 0 and 86400 seconds.');
      refresh();
      return;
    }
    update({ inPoint: v });
  };
  select('transition').onchange = () =>
    update({ transition: select('transition').value as Scene['transition'] });
  for (const p of laserPatterns) select('laser').add(new Option(p[0].toUpperCase() + p.slice(1), p));
  select('laser').onchange = () => update({ laser: select('laser').value as Scene['laser'] });
  select('route').onchange = () => {
    const slot = Number(select('route').value);
    if (!Number.isInteger(slot)) return;
    if (slot === -1) {
      el('sourcesTab').click();
      refresh();
      return;
    }
    edit(() => {
      if (slot) deck.link(slot);
      if (slot && !score.mix) score.mix = 100;
      Object.assign(score.scenes[scene], { slot, pinned: true });
    }, true);
  };
  function controls(item: Scene) {
    const options = [new Option('Generator · ' + looks[item.look], '0')];
    const clips = deck.items();
    for (const c of clips)
      options.push(new Option(`${c.linked ? '' : 'Link '}${c.slot} · ${c.name}`, String(c.slot)));
    const offline = item.slot && !clips.some((c) => c.slot === item.slot && c.linked);
    if (offline) options.push(new Option('Offline · Slot ' + item.slot, 'offline'));
    options.push(new Option('+ Add sources…', '-1'));
    select('route').replaceChildren(...options);
    select('route').value = offline ? 'offline' : String(item.slot ?? 0);
    const pinned = !!item.pinned;
    pressed(el('pin'), pinned);
    el('pin').querySelector('span')!.textContent = pinned ? 'Pinned' : 'Pin';
    deck.recordingChanged();
    const scripted = session.mode === 'script';
    el('compare').hidden = !scripted || !session.comparison;
    pressed(el('oldVersion'), session.comparison === 'A');
    pressed(el('newVersion'), session.comparison === 'B');
    input('retry').disabled = !scripted || pinned;
    input('draft').disabled = !scripted || score.scenes.every((c) => c.pinned);
    input('start').value = String(+item.time.toFixed(3));
    const locked = !!score.scenes[scene - 1]?.pinned;
    input('start').disabled = input('removeCue').disabled = scene === 0 || locked;
    input('removeCue').title = locked ? 'Unpin the previous cue to change its ending.' : 'Extend the previous cue through this one';
    input('split').disabled = scripted && pinned;
    input('split').title = scripted && pinned ? 'Unpin this cue to split it.' : 'Split at the playhead';
    input('inPoint').value = String(+(item.inPoint ?? 0).toFixed(3));
    select('transition').value = transitionAt(item, scene);
    select('transition').disabled = scene === 0;
    select('laser').value = item.laser ?? 'score';
    input('reverse').checked = item.reverse ?? item.name === 'Firebreak';
    el('cueName').textContent = number(scene) + ' · ' + item.name;
    el('cueName').title = item.name;
    el('evidence').textContent = explain(music.map, item, endOf(score.scenes, scene, length));
    el('draftHint').textContent = !scripted
      ? 'Return to Script to redraft. GO or tap a cue to take it now.'
      : session.comparison
        ? 'Compare A and B here. Editing or saving uses the selected version.'
        : pinned
          ? 'Pinned. Unpin to let the Director change this cue.'
          : 'Manual edits pin a cue and guide similar sections.';
    input('undo').disabled = !session.canUndo;
    input('redo').disabled = !session.canRedo;
    for (const k of ['script', 'live', 'record']) pressed(el(k), session.mode === k);
    el('modeHint').textContent =
      session.mode === 'script'
        ? offline
          ? 'Offline slot · generator fallback'
          : 'Following song'
        : session.mode === 'live'
          ? 'Holding · Script to return'
          : 'Armed · takes write cuts';
    list();
  }

  // Thumbnails use the actual generators, once at initialization.
  video.width = 320;
  video.height = 160;
  const tiles = looks.map((name, look) => {
    const tile = document.createElement('button'),
      thumb = document.createElement('canvas');
    const title = document.createElement('span');
    title.textContent = name;
    thumb.width = 320;
    thumb.height = 160;
    const preset = presets[look];
    flat.draw({ ...preset, seconds: 2.4, beats: 3.4, stems: [0, 0.2, 0.4], mix: 0, mask: 0, mesh: false });
    thumb.getContext('2d')!.drawImage(video, 0, 0);
    tile.append(thumb, title);
    tile.onclick = () => {
      update({ look, ink: preset.ink, flare: preset.flare });
    };
    el('looks').append(tile);
    return tile;
  });
  let lastLook = -1;
  function bank(graphic: boolean) {
    pressed(el('graphicsBank'), graphic);
    pressed(el('scenicBank'), !graphic);
    tiles.forEach((tile, i) => { tile.hidden = (i >= firstPattern) !== graphic; });
  }
  el('graphicsBank').onclick = () => bank(true);
  el('scenicBank').onclick = () => bank(false);
  [video.width, video.height] = raster;
  function setRange(k: Key, value: number) {
    const r = input(k);
    r.value = String(value);
    r.style.setProperty('--fill', (100 * value) / Number(r.max) + '%');
    el(k + '-value').textContent = k === 'speed' ? (value / 100).toFixed(2) + '×' : value + '%';
  }
  for (const k of [...rangeKeys, 'mix'] as const) {
    const label = document.createElement('label');
    label.className = 'slider';
    const names = {
      speed: 'Motion',
      amount: 'Music response',
      detail: 'Detail',
      gain: 'Brightness',
      power: 'Flash intensity',
      mix: 'Media mix',
    };
    label.innerHTML = `${names[k]}<output id="${k}-value"></output><input type="range" id="${k}" max="${k === 'speed' ? 200 : 100}" min="0" />`;
    el(k === 'mix' ? 'blend' : k === 'power' ? 'flashRange' : 'params').append(label);
    input(k).oninput = () => {
      const value = input(k).valueAsNumber;
      session.change(
        song.currentTime,
        () => {
          if (k === 'mix') score.mix = value;
          else Object.assign(score.scenes[scene], { [k]: value, pinned: true });
        },
        k + scene,
      );
      setRange(k, value);
      input('undo').disabled = !session.canUndo;
      input('redo').disabled = !session.canRedo;
      if (k === 'power' || k === 'gain') refreshFlashes();
      invalidate();
    };
    input(k).onchange = () => {
      session.finish();
      refresh();
    };
  }
  for (const k of ['ink', 'flare'] as const)
    input(k).oninput = () => {
      session.change(
        song.currentTime,
        () => Object.assign(score.scenes[scene], { [k]: input(k).value, pinned: true }),
        k + scene,
      );
      refresh();
    };
  function refresh() {
    const t = song.currentTime;
    scene = session.index(t);
    const s = score.scenes[scene];
    controls(s);
    show.effects = effectsFor(base, session.active(t), session.end(scene), music.map.bpm);
    if (lastLook !== s.look) {
      bank(s.look >= firstPattern);
      lastLook = s.look;
    }
    tiles.forEach((tile, i) => pressed(tile, s.look === i));
    el('heading').textContent = number(scene) + ' · ' + s.name;
    input('ink').value = s.ink;
    input('flare').value = s.flare;
    el('gradient').style.background = `linear-gradient(to right, ${s.ink}, ${s.flare})`;
    for (const k of rangeKeys) setRange(k, s[k]);
    input('mix').disabled = !deck.source;
    select('composite').selectedIndex = score.blend ?? 0;
    select('fit').selectedIndex = score.fit ?? 0;
    refreshFlashes();
    setRange('mix', score.mix);
    select('mask').selectedIndex = score.mask;
    input('mesh').checked = score.mesh;
    invalidate();
  }
  el('reset').onclick = () =>
    edit(() => {
      const s = score.scenes[scene];
      const i = sceneAt(session.first, s.time);
      const first = movedShot(session.first[i], i, scene);
      const next = { ...first, time: s.time, name: s.name, pinned: s.pinned };
      checkBoundary(score.scenes, scene, next);
      score.scenes[scene] = next;
    });
  select('fit').onchange = () =>
    edit(() => {
      score.fit = select('fit').selectedIndex;
    });
  select('composite').onchange = () =>
    edit(() => {
      score.blend = select('composite').selectedIndex;
    });
  const tabs = ['direct', 'looks', 'sources', 'flash', 'signals'];
  for (const id of tabs)
    el(id + 'Tab').onclick = () => {
      for (const other of tabs) {
        pressed(el(other + 'Tab'), id === other);
        el(other + 'Panel').hidden = other !== id;
      }
      if (id === 'signals' && !signals) {
        signals = new Signals('wall', invalidate, () => el('looksTab').click(), routes, ['all'], signalsBypassed, {
          session: signalSession,
          transport: { seek, play: start => { if (start === song.paused) play(); } },
        });
        signals.mount(el('signalsPanel'));
      } else if (id !== 'signals' && signals) {
        signalSession = signals.snapshot();
        routes = signals.lanes();
        signalsBypassed = signals.bypassed;
        signals.dispose();
        signals = undefined;
        invalidate();
      }
      document.querySelector('aside')!.scrollTop = 0;
      if (id === 'direct') refresh();
    };
  const patterns = flashNames.map((name, kind) => {
    const b = document.createElement('button');
    b.textContent = name;
    b.onclick = () => update({ flash: kind });
    el('patterns').append(b);
    return b;
  });
  const timeline = () => score.events ?? automatic;
  function activeHits() {
    return timeline().filter((hit) => {
      const item = score.scenes[sceneAt(score.scenes, hit.time)];
      return item.flash && item.power && item.gain;
    });
  }
  function refreshFlashes() {
    const item = score.scenes[scene];
    el('flashScene').textContent = item.name;
    input('enable').checked = enabled;
    pressed(el('flashStatus'), enabled);
    el('flashStatus').setAttribute('aria-label', 'Toggle wall flashes');
    el('flashStatus').querySelector('span')!.textContent = enabled ? 'Wall flashes on' : 'Wall flashes off';
    patterns.forEach((b, i) => pressed(b, item.flash === i));
    const events = enabled ? activeHits() : [];
    el('marks').replaceChildren(
      ...events.map((hit) => {
        const mark = document.createElement('i');
        mark.style.left = (100 * hit.time) / length + '%';
        return mark;
      }),
    );
    const here = events.filter((hit) => sceneAt(score.scenes, hit.time) === scene);
    el('hitList').replaceChildren(
      ...here.map((hit) => {
        const b = document.createElement('button');
        b.textContent = clock(hit.time) + ' · ' + flashNames[item.flash === 1 ? hit.kind : item.flash];
        b.onclick = () => {
          song.pause();
          seek(hit.time + 0.076);
        };
        return b;
      }),
    );
    const count = here.length;
    el('cueCount').textContent = enabled
      ? count + ' cues here · ' + events.length + ' in the song'
      : 'Wall flashes disabled for this session.';
    for (const id of ['fire', 'insertHit', 'deleteHit'])
      (el(id) as HTMLButtonElement).disabled = !enabled || !item.flash || !item.power || !item.gain;
    (el('nextHit') as HTMLButtonElement).disabled = events.length === 0;
  }
  function enable(on: boolean) {
    manual = -Infinity;
    enabled = on;
    refreshFlashes();
    invalidate();
  }
  reduced.onchange = (e) => {
    if (e.matches) enable(false);
  };
  input('enable').onchange = () => enable(input('enable').checked);
  el('flashStatus').onclick = () => enable(!enabled);
  el('fire').onclick = () => {
    if (cut || work) return message('Restore the wall and switch off work lights first.');
    const now = performance.now();
    if (now - lastShot < 1100) return;
    suppress = current?.photo?.seed ?? -1;
    manual = lastShot = now;
    previousHit = -1;
    invalidate();
  };
  el('nextHit').onclick = () => {
    const hits = activeHits();
    const hit = hits.find((h) => h.time > song.currentTime + 0.1) ?? hits[0];
    if (hit) seek(hit.time + 0.076);
  };
  el('insertHit').onclick = () => {
    const time = song.currentTime;
    const kind = score.scenes[scene].flash;
    if (time >= length || timeline().some((f) => Math.abs(f.time - time) < 1.3))
      return message('Leave at least 1.3 seconds between wall flashes.');
    session.change(time, () => {
      score.events = [...timeline(), { time, kind: kind > 1 ? kind : 2, strength: 1 }].sort(
        (a, b) => a.time - b.time,
      );
    });
    if (song.paused) seek(time + 0.076);
    refresh();
  };
  el('deleteHit').onclick = () => {
    const i = timeline().findIndex((f) => Math.abs(f.time - song.currentTime) <= 0.3);
    if (i < 0) return message('Choose a cue in the list or move within 0.3 seconds of its mark.');
    edit(() => {
      score.events = timeline().filter((_, n) => i !== n);
    });
  };
  el('flashReset').onclick = () =>
    edit(() => {
      if (score.events) {
        const inside = (t: number) => sceneAt(score.scenes, t) === scene;
        const restored = automatic.filter((f) => inside(f.time));
        const keep = score.events.filter((f) => !inside(f.time));
        score.events = keep
          .concat(restored.filter((f) => keep.every((g) => Math.abs(g.time - f.time) >= 1.3)))
          .sort((a, b) => a.time - b.time);
      }
      Object.assign(score.scenes[scene], { flash: 1, power: 82, pinned: true });
    });
  function download(data: string, suffix: string) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([data], { type: suffix === 'edl' ? 'text/plain' : 'application/json' }),
    );
    a.download = (music === demo ? 'Nightfall' : 'Show') + '.' + suffix;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
  el('save').onclick = () => download(saveList({ ...score, events: timeline() }, music.hash, length), 'walls.json');
  const exportRate = rateControls();
  el('otio').onclick = () => attempt(() => {
    download(writeTimeline({ ...score, events: timeline() }, music.hash, length, exportRate()), 'otio');
    message('OTIO saved with wall metadata and offline references. Keep the metadata when editing.');
  });
  el('edl').onclick = () => attempt(() => {
    download(cmx(score.scenes, length, exportRate()), 'edl');
    message('CMX cuts saved. For effects and subframe timing, export OTIO.');
  });
  el('open').onclick = () => input('score').click();
  input('score').onchange = async () => {
    const file = input('score').files?.[0];
    input('score').value = '';
    if (!file) return;
    try {
      const list = file.name.toLowerCase().endsWith('.edl');
      const external = list || /\.otio$/i.test(file.name);
      const target = session;
      let next: Score | undefined;
      if (external) {
        if (file.size > maxTimeline) throw Error('Choose a video timeline up to 4 MiB.');
        const text = await file.text();
        if (target !== session) return;
        // A freshly exported logical 30 fps list needs no rate or media mapping.
        if (list && !deck.items().length && /^\* OA RATE 30\s*$/m.test(text)) {
          try { next = await openEdit(file, music.hash, length); } catch { /* review other reels */ }
        }
        if (!next && target === session)
          next = await reviewTimeline(file.name, text, music.hash, length, deck.items().length, exportRate());
      } else next = await openEdit(file, music.hash, length);
      if (target !== session || !next) return;
      if (score.scenes.some((s) => s.pinned) && !confirm('Replace this score including its pinned cues?')) return;
      song.pause();
      if (external) enable(false);
      deck.clear();
      session.change(song.currentTime, () => {
        session.score = score = next;
      });
      mode('script');
      message(
        next.scenes.some((c) => c.slot)
          ? 'Opened. Add media in slot order and link each slot in Director.'
          : list
            ? 'Cuts opened and pinned. Flash cues off.'
            : 'Score opened.',
      );
    } catch (e) {
      message(
        e instanceof Error && /matching|continuous|1 MB|4 MiB/.test(e.message)
          ? e.message
          : music === demo
            ? 'Choose a Nightfall wall score, .otio timeline or compatible .edl.'
            : 'Choose a valid score for this song.',
      );
    }
  };
  let localURL = '';
  function switchTrack(next: Track, file?: File) {
    const nextSession = new Session(next);
    const stageShow = venue(next);
    song.pause();
    deck.cancel();
    if (localURL) URL.revokeObjectURL(localURL);
    localURL = file ? URL.createObjectURL(file) : '';
    song.src = localURL || track;
    publisher.stop();
    studioReturn.stop();
    music = next;
    if (signals) el('looksTab').click();
    signalsBypassed = false;
    signalSession = undefined;
    routes = signalPreset(0, 'wall');
    session = nextSession;
    ({ score, length } = session);
    show = stageShow;
    base = show.effects ?? [];
    automatic = music === demo ? flashes : wallFlashes(next.map);
    engine.prepare(show.fixtures);
    stage.prepare(show.fixtures);
    variant = 0;
    previousHit = suppress = -1;
    select('brief').value = 'concert';
    el('trackName').textContent = file?.name ?? 'Nightfall';
    el('nightfall').hidden = !file;
    el('moreAnalysis').hidden = !!music.map.study;
    waveform();
    seek(0);
    refresh();
    message(`Draft ready · ${score.scenes.length} cues at ${Math.round(music.map.bpm)} BPM.`);
  }
  el('music').onclick = () => input('audioFile').click();
  const replaceSong = () =>
    !session.canUndo || confirm('Start a new score? Save any edits you want to keep before changing music.');
  el('nightfall').onclick = () => {
    if (replaceSong()) switchTrack(demo);
  };
  input('audioFile').onchange = async () => {
    const file = input('audioFile').files?.[0];
    input('audioFile').value = '';
    if (!file || !replaceSong()) return;
    input('music').disabled = input('nightfall').disabled = true;
    song.pause();
    message('Analyzing the music locally…', true);
    try {
      switchTrack(await analyze(file), file);
    } catch (e) {
      message(e instanceof Error ? e.message : 'Unable to analyze this track.');
    } finally {
      input('music').disabled = input('nightfall').disabled = false;
    }
  };
  el('importStudy').onclick = () => input('studyFile').click();
  input('studyFile').onchange = async () => {
    const file = input('studyFile').files?.[0];
    input('studyFile').value = '';
    if (!file) return;
    try {
      if (file.size > maxStudyBytes || music === demo) throw Error();
      const data = JSON.parse(await file.text());
      const study = readStudy(data, music.hash, length);
      music.map = withStudy(music.map, study);
      automatic = wallFlashes(music.map);
      el('analysis').textContent = 'AI stem analysis';
      el('moreAnalysis').hidden = true;
      refresh();
      message('Instrument analysis loaded. Redraft to score with the separated stems.');
    } catch {
      message('Choose the matching Studio instrument analysis JSON.');
    }
  };
  window.addEventListener('pagehide', (e) => {
    if (localURL && !e.persisted) URL.revokeObjectURL(localURL);
  });
  waveform();
  const params = new URLSearchParams(location.search);
  if (params.get('cut') === 'scenic') {
    score.scenes = arrange('scenic');
    select('brief').value = 'cinema';
  } else if (params.get('cut') === 'club') {
    score.scenes[0].pinned = true;
    select('brief').value = 'club';
    select('pacing').value = 'fast';
    generate();
  }
  if (params.get('panel') === 'signals') el('signalsTab').click();
  if (params.get('panel') === 'looks') el('looksTab').click();
  if (params.get('panel') === 'sources') el('sourcesTab').click();
  if (params.get('panel') === 'flashes') el('flashTab').click();
  const view = params.get('view');
  if (view === 'stage' || view === 'rig') toggle(true);
  if (view === 'rig') workLight(true);
  const at = Number(params.get('at'));
  if (at > 0 && at < length) seek(at);
  refresh();
}
try {
  const gl = canvas('video').getContext('webgl2', { alpha: false, antialias: false });
  if (!gl) throw Error('WebGL 2 unavailable');
  run(gl);
} catch (error) {
  console.error(error);
  message('Wall Studio needs WebGL 2. Enable hardware acceleration in this browser and reload.', true);
}
