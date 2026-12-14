import './style.css';
import { createElement, Volume2, VolumeX, FolderOpen, Download, BookOpen, Monitor, Box, EyeOff,
  Maximize, SkipBack, Play, Pause, RotateCcw, ImagePlus, Camera, Zap, X } from 'lucide';
import { Stage } from '../studio/stage';
import { ShowEngine } from '../studio/engine';
import { cueAt } from '../studio/model';
import { cueDuration } from '../studio/transition';
import { cameraAngles } from '../studio/gpu/camera';
import { defaults } from '../studio/gpu/quality';
import { recordingLength, recordingPeaks, recordingAnalysis } from '../studio/nightfallRecording';
import track from '../studio/nightfall-extended.mp3?url';
import { rehearsal, raster } from './rig';
import { arrange, flashes, sceneAt, wallFrame, looks, loadScore, type Score } from './score';
import { Display, type Frame } from './display';
import { createDeck } from './deck';
import { flashNames } from '../studio/flashScore';

const el = (id: string) => document.getElementById(id)!;
const input = (id: string) => el(id) as HTMLInputElement;
const canvas = (id: string) => el(id) as HTMLCanvasElement;
const select = (id: string) => el(id) as HTMLSelectElement;
const pressed = (b: Element, yes: boolean) => b.setAttribute('aria-pressed', String(yes));
const icons = { Volume2, FolderOpen, Download, BookOpen, Monitor, Box, EyeOff, Maximize,
  SkipBack, Play, RotateCcw, ImagePlus, Camera, Zap, X };
document.querySelectorAll<HTMLElement>('[data-icon]').forEach(i =>
  i.replaceWith(createElement(icons[i.dataset.icon as keyof typeof icons])));
let timer = 0;
function message(text: string, sticky = false) {
  clearTimeout(timer);
  el('status').textContent = text;
  el('status').hidden = false;
  if (!sticky) timer = window.setTimeout(() => el('status').hidden = true, 4200);
}
const length = recordingLength;
const clock = (t: number) => Math.floor(t / 60) + ':' + (Math.floor(t * 10) % 600 / 10).toFixed(1).padStart(4, '0');
const rangeKeys = ['speed', 'detail', 'amount', 'gain', 'power'] as const;
type Key = typeof rangeKeys[number] | 'mix';

function run(gl: WebGL2RenderingContext) {
  const { show } = rehearsal();
  const song = new Audio(track);
  const stage = new Stage(canvas('venue'), invalidate);
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  stage.prepare(show.fixtures);
  Object.assign(stage.gpu.settings, defaults);
  const video = canvas('video');
  const maxEdge = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const original = arrange();
  let score: Score = { format: 'open-ambilight/walls-1', scenes: arrange(), mesh: false, mask: 0, mix: 0 };
  let scene = 0, cut = false, stageView = false, pending = 0;
  let work = false;
  let flat = new Display(gl), surface: Display | undefined, current: Frame;
  const deck = createDeck(song, maxEdge, take => {
    if (take && !score.mix) score.mix = 100;
    input('mix').disabled = !deck.source;
    setRange('mix', score.mix);
    invalidate();
  }, message);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let enabled = !reduced.matches, manual = -Infinity, lastShot = -Infinity;
  let previousHit = -1;
  let suppress = -1;
  const meters = document.querySelectorAll('meter');
  stage.gpu.surface = (ctx, camera, w, h) => {
    surface ??= new Display(ctx, true);
    surface.draw(current, camera, w, h);
  };
  stage.gpu.layer.addEventListener('webglcontextlost', () => { surface = undefined; });
  video.addEventListener('webglcontextlost', e => { e.preventDefault(); song.pause(); message('Video preview interrupted. Waiting for graphics recovery.', true); });
  video.addEventListener('webglcontextrestored', () => { flat = new Display(gl); el('status').hidden = true; invalidate(); });

  function invalidate() { if (!pending) pending = requestAnimationFrame(draw); }
  function draw(now: number) {
    pending = 0;
    const t = Math.min(length, song.currentTime);
    const next = sceneAt(score.scenes, t);
    if (next !== scene) { scene = next; refresh(); }
    deck.sync();
    const { mask, mix, mesh, blend, fit } = score;
    current = { ...wallFrame(score.scenes, t, score.events), source: deck.source, mask, mix, mesh, blend, fit };
    const age = Math.max(0, (now - manual) / 1000);
    if (current.photo?.seed !== suppress) suppress = -1;
    if (!enabled || cut || work) current.photo = undefined;
    else if (age < .55) {
      current.photo = { age, kind: current.flash > 1 ? current.flash : 2,
        seed: Math.floor(manual) % 997, power: current.flash ? current.power / 100 : 0 };
    } else if (current.photo?.seed === suppress) current.photo = undefined;
    else if (current.photo) {
      if (current.photo.seed !== previousHit && now - lastShot < 1000) current.photo = undefined;
      else if (current.photo.seed !== previousHit) { previousHit = current.photo.seed; lastShot = now; }
    }
    if (cut || work) current.gain = 0;
    meters.forEach((meter, i) => meter.value = current.stems[i]);
    input('seek').value = String(t);
    el('cursor').style.left = (100 * t / length) + '%';
    el('clock').textContent = clock(t);
    if (stageView) {
      const index = cueAt(show.cues, t), cue = show.cues[index], previous = show.cues[index - 1];
      const age = t - cue.time, fade = cueDuration(cue);
      const frame = engine.render({ show, cue, previous, time: t, cueAge: age,
        previousAge: previous ? t - previous.time : undefined, motionTime: t,
        mix: previous && fade ? Math.min(1, age / fade) : 1,
        audio: recordingAnalysis(t, 1), blackout: work });
      stage.render(show, work ? { ...frame, fxTime: undefined } : frame, '', false, now);
      if (!stage.gpu.active && canvas('venue').clientWidth) {
        toggle(false);
        message('3D unavailable. Showing the wall feed.');
      }
    } else flat.draw(current);
    if (!song.paused || deck.live || age < .55) invalidate();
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
  el('full').onclick = () => el('screen').requestFullscreen?.().catch(() => message('Fullscreen unavailable.'));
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
  pointer.onpointerdown = e => pointer.setPointerCapture(e.pointerId);
  pointer.onpointermove = e => {
    if (!pointer.hasPointerCapture(e.pointerId)) return;
    stage.yaw = Math.max(-65, Math.min(65, stage.yaw + e.movementX * .26));
    stage.elevation = Math.max(1, Math.min(45, stage.elevation + e.movementY * .19));
    invalidate();
  };
  input('mesh').onchange = () => { score.mesh = input('mesh').checked; invalidate(); };
  select('mask').onchange = () => { score.mask = select('mask').selectedIndex; invalidate(); };

  function seek(t: number) {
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
    if (song.paused) void song.play().catch(() => message('Could not start Nightfall. Check audio playback.'));
    else song.pause();
  }
  song.onplay = song.onpause = () => {
    el('play').replaceChildren(createElement(song.paused ? Play : Pause));
    el('play').setAttribute('aria-label', song.paused ? 'Play' : 'Pause');
    deck.sync(true);
    invalidate();
  };
  song.onseeked = invalidate;
  song.onerror = () => message('Nightfall is unavailable. Reload when online.', true);
  el('play').onclick = play;
  el('mute').onclick = () => {
    song.muted = !song.muted;
    el('mute').replaceChildren(createElement(song.muted ? VolumeX : Volume2));
    el('mute').title = song.muted ? 'Unmute audio' : 'Mute audio';
    el('mute').setAttribute('aria-label', el('mute').title);
  };
  document.onkeydown = e => {
    if (e.code === 'Space' && !e.repeat && !(e.target as Element)?.closest('button,input,select,a')) {
      e.preventDefault();
      play();
    }
  };
  const wave = canvas('wave').getContext('2d')!;
  const peaks = recordingPeaks();
  wave.fillStyle = '#9298b4';
  for (let x = 0; x < 2200; x += 4) {
    const y = 2 + 44 * peaks[Math.floor(x * peaks.length / 2200)];
    wave.fillRect(x, 47 - y, 2.7, 2 * y);
  }
  const blocks = score.scenes.map((s, i) => {
    const b = document.createElement('button');
    b.textContent = s.name;
    b.dataset.number = String(i + 1);
    b.style.flexGrow = String((score.scenes[i + 1]?.time ?? length) - s.time);
    b.title = clock(s.time) + ' · ' + s.name;
    // Show the settled look when auditioning a fade on a stopped transport.
    b.onclick = () => seek(s.time + (song.paused && i && score.scenes[i].look !== 1 ? .5 : .001));
    el('scenes').append(b);
    return b;
  });

  // Thumbnails use the actual generators, once at initialization.
  video.width = 320; video.height = 160;
  const tiles = looks.map((name, look) => {
    const tile = document.createElement('button'), thumb = document.createElement('canvas');
    const title = document.createElement('span');
    title.textContent = name;
    thumb.width = 320; thumb.height = 160;
    const preset = original.find(s => s.look === look)!;
    flat.draw({ ...preset, seconds: 2.4, stems: [0,.2,.4], mix: 0, mask: 0, mesh: false });
    thumb.getContext('2d')!.drawImage(video, 0, 0);
    tile.append(thumb, title);
    tile.onclick = () => {
      const s = score.scenes[scene];
      Object.assign(s, { look, ink: preset.ink, flare: preset.flare });
      refresh();
    };
    el('looks').append(tile);
    return tile;
  });
  [video.width, video.height] = raster;
  function setRange(k: Key, value: number) {
    const r = input(k);
    r.value = String(value);
    r.style.setProperty('--fill', (100 * value / Number(r.max)) + '%');
    el(k + '-value').textContent = k === 'speed' ? (value / 100).toFixed(2) + '×' : value + '%';
  }
  for (const k of [...rangeKeys, 'mix'] as const) {
    const label = document.createElement('label');
    label.className = 'slider';
    const names = { speed: 'Motion', amount: 'Music response', detail: 'Detail', gain: 'Brightness', power: 'Flash intensity', mix: 'Media mix' };
    label.innerHTML = `${names[k]}<output id="${k}-value"></output><input type="range" id="${k}" max="${k === 'speed' ? 200 : 100}" min="0" />`;
    el(k === 'mix' ? 'blend' : k === 'power' ? 'flashRange' : 'params').append(label);
    input(k).oninput = () => {
      const value = input(k).valueAsNumber;
      if (k === 'mix') score.mix = value;
      else score.scenes[scene][k] = value;
      setRange(k, value);
      if (k === 'power' || k === 'gain') refreshFlashes();
      invalidate();
    };
  }
  for (const k of ['ink', 'flare'] as const) input(k).oninput = () => {
    score.scenes[scene][k] = input(k).value;
    refresh();
  };
  function refresh() {
    const s = score.scenes[scene];
    blocks.forEach((b, i) => {
      pressed(b, scene === i);
      const item = score.scenes[i];
      b.style.setProperty('--bg', `linear-gradient(125deg,${item.ink}87,${item.flare}66)`);
    });
    tiles.forEach((tile, i) => pressed(tile, s.look === i));
    el('heading').textContent = '0' + (scene + 1) + ' · ' + s.name;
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
  el('reset').onclick = () => { score.scenes[scene] = { ...original[scene] }; refresh(); };
  select('fit').onchange = () => { score.fit = select('fit').selectedIndex; invalidate(); };
  select('composite').onchange = () => { score.blend = select('composite').selectedIndex; invalidate(); };
  const tabs = ['looks', 'sources', 'flash'];
  for (const id of tabs) el(id + 'Tab').onclick = () => {
    for (const other of tabs) {
      pressed(el(other + 'Tab'), id === other);
      el(other + 'Panel').hidden = other !== id;
    }
    document.querySelector('aside')!.scrollTop = 0;
  };
  const patterns = flashNames.map((name, kind) => {
    const b = document.createElement('button');
    b.textContent = name;
    b.onclick = () => { score.scenes[scene].flash = kind; refresh(); };
    el('patterns').append(b);
    return b;
  });
  const timeline = () => score.events ?? flashes;
  function activeHits() {
    return timeline().filter(hit => {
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
    el('marks').replaceChildren(...events.map(hit => {
      const mark = document.createElement('i');
      mark.style.left = (100 * hit.time / length) + '%';
      return mark;
    }));
    const here = events.filter(hit => sceneAt(score.scenes, hit.time) === scene);
    el('hitList').replaceChildren(...here.map(hit => {
      const b = document.createElement('button');
      b.textContent = clock(hit.time) + ' · ' + flashNames[item.flash === 1 ? hit.kind : item.flash];
      b.onclick = () => { song.pause(); seek(hit.time + .076); };
      return b;
    }));
    const count = here.length;
    el('cueCount').textContent = enabled ? count + ' cues here · ' + events.length + ' in the song' :
      'Wall flashes disabled for this session.';
    for (const id of ['fire','insertHit','deleteHit'])
      (el(id) as HTMLButtonElement).disabled = !enabled || !item.flash || !item.power || !item.gain;
    (el('nextHit') as HTMLButtonElement).disabled = events.length === 0;
  }
  function enable(on: boolean) {
    manual = -Infinity;
    enabled = on;
    refreshFlashes();
    invalidate();
  }
  reduced.onchange = e => { if (e.matches) enable(false); };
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
    const hit = hits.find(h => h.time > song.currentTime + .1) ?? hits[0];
    if (hit) seek(hit.time + .076);
  };
  el('insertHit').onclick = () => {
    const time = song.currentTime;
    const kind = score.scenes[scene].flash;
    if (time >= length || timeline().some(f => Math.abs(f.time - time) < 1.3))
      return message('Leave at least 1.3 seconds between wall flashes.');
    score.events = [...timeline(), { time, kind: kind > 1 ? kind : 2, strength: 1 }].sort((a,b) => a.time - b.time);
    if (song.paused) seek(time + .076);
    refresh();
  };
  el('deleteHit').onclick = () => {
    const i = timeline().findIndex(f => Math.abs(f.time - song.currentTime) <= .3);
    if (i < 0) return message('Choose a cue in the list or move within 0.3 seconds of its mark.');
    score.events = timeline().filter((_, n) => i !== n);
    refresh();
  };
  el('flashReset').onclick = () => {
    if (score.events) {
      const inside = (t: number) => sceneAt(score.scenes,t) === scene;
      const restored = flashes.filter(f => inside(f.time));
      const keep = score.events.filter(f => !inside(f.time));
      score.events = keep.concat(restored.filter(f => keep.every(g => Math.abs(g.time-f.time)>=1.3)))
        .sort((a,b) => a.time - b.time);
    }
    Object.assign(score.scenes[scene], { flash: 1, power: 82 });
    refresh();
  };
  el('save').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(score, null, 2)], { type: 'application/json' }));
    a.download = 'Nightfall.walls.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  };
  el('open').onclick = () => input('score').click();
  input('score').onchange = async () => {
    const file = input('score').files?.[0];
    input('score').value = '';
    if (!file) return;
    try {
      if (file.size > 64000) throw Error();
      const next = loadScore(JSON.parse(await file.text()));
      song.pause();
      deck.clear();
      score = next;
      refresh();
      message(score.mix ? 'Score opened. Take a source to restore the mix.' : 'Score opened.');
    } catch { message('Choose a Nightfall wall score saved from this page.'); }
  };
  const params = new URLSearchParams(location.search);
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
