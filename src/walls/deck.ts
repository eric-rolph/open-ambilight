import type { Source } from './display';
import { recordingGrid } from '../studio/nightfallRecording';
import { decode, nextTake, parseSource, release, validSize } from './inputs';

type Clip = { name: string; source: Source };
const node = (id: string) => document.getElementById(id)!;
const field = (id: string) => node(id) as HTMLInputElement;
const button = (id: string) => node(id) as HTMLButtonElement;
const movie = (c?: Clip) => c?.source instanceof HTMLVideoElement ? c.source : undefined;

export function createDeck(song: HTMLAudioElement, maxEdge: number, update: (take?: boolean) => void,
  message: (text: string) => void) {
  const slots: Clip[] = [];
  let program: Clip | undefined, preview: Clip | undefined;
  let queued: { clip: Clip; at: number } | undefined;
  let pending: AbortController | undefined, revision = 0, busy = false;
  const monitor = node('monitor');
  const player = node('player') as HTMLIFrameElement;

  function render(take = false) {
    const clips = node('clips');
    clips.replaceChildren();
    slots.forEach((clip, i) => {
      const pick = document.createElement('button');
      const flag = document.createElement('b'), label = document.createElement('span');
      flag.textContent = clip === program ? 'PGM' : clip === queued?.clip ? 'CUE' : '0' + (i+1);
      label.textContent = clip.name;
      pick.title = clip.name;
      pick.setAttribute('aria-pressed', String(clip === preview));
      pick.append(flag, label);
      pick.onclick = () => { preview = clip; render(); };
      clips.append(pick);
    });
    node('pick').querySelector('span')!.textContent = busy ? 'Opening source…' : 'Add files';
    node('stopAll').hidden = !slots.length && !busy;
    node('onair').textContent = program ? 'On wall · ' + program.name : 'Generator on wall';
    node('audition').hidden = !preview;
    button('take').disabled = !preview || preview === program;
    button('take').textContent = queued ? 'Cancel cue' : 'Take';
    if (queued) button('take').disabled = false;
    button('return').disabled = !program && !queued;
    node('scheduled').hidden = !queued;
    node('scheduled').textContent = queued ? queued.clip.name + ' · ' + queued.at.toFixed(2) + ' s' : '';
    monitor.replaceChildren();
    if (preview?.source instanceof ImageBitmap) {
      const c = document.createElement('canvas');
      const scale = 540 / Math.max(preview.source.width, preview.source.height);
      c.height = Math.max(1, scale * preview.source.height);
      c.width = Math.max(1, scale * preview.source.width);
      c.getContext('2d')!.drawImage(preview.source, 0, 0, c.width, c.height);
      monitor.append(c);
    } else if (preview) monitor.append(preview.source);
    sync(true);
    update(take);
  }
  function remove(clip: Clip) {
    const i = slots.indexOf(clip);
    if (i < 0) return;
    slots.splice(i, 1);
    if (clip === program) program = undefined;
    if (clip === queued?.clip) queued = undefined;
    if (clip === preview) preview = slots[i] ?? slots.at(-1);
    release(clip.source);
    render();
  }
  function failure(clip: Clip) {
    if (!slots.includes(clip)) return;
    remove(clip);
    message('Feed ended or became unavailable. Removed from the deck.');
  }
  function sync(seek = false) {
    const t = song.currentTime;
    if (queued && !song.paused && t >= queued.at) {
      program = queued.clip;
      queued = undefined;
      render(true);
      return;
    }
    for (const clip of slots) {
      const v = movie(clip);
      if (!v) continue;
      if (v.videoWidth && !validSize(v.videoWidth, v.videoHeight, maxEdge)) { failure(clip); return; }
      const live = !v.loop;
      const on = clip === program, cue = clip === preview;
      const running = live || (on ? !song.paused : cue);
      if (!running && !v.paused) v.pause();
      if (on && !live) {
        const target = t % v.duration;
        if (Number.isFinite(target) && (seek || !v.seeking && Math.abs(v.currentTime - target) > .18))
          v.currentTime = target;
      }
      if (running && v.paused && !v.ended)
        void v.play().catch(e => { if (e.name !== 'AbortError') failure(clip); });
    }
  }
  function closeReference() {
    player.removeAttribute('src');
    node('reference').hidden = true;
  }
  function clear() {
    revision++;
    pending?.abort();
    busy = false;
    queued = preview = program = undefined;
    for (const clip of slots.splice(0)) release(clip.source);
    closeReference();
    field('address').value = '';
    render();
  }
  async function add(inputs: (File | 'camera' | 'screen' | 'url')[]) {
    if (busy) { message('Wait for the current source to open.'); return; }
    const id = ++revision;
    busy = true;
    for (const item of inputs) {
      if (id !== revision) return;
      const aborter = pending = new AbortController();
      let timeout = 0;
      try {
        const net = item === 'url' ? parseSource(field('address').value.trim()) : undefined;
        if (net?.type === 'reference') {
          closeReference();
          node('reference').hidden = false;
          player.hidden = !net.player;
          if (net.player) player.src = net.player;
          (node('watch') as HTMLAnchorElement).href = net.url;
          node('ytHint').textContent = net.player ? 'Reference player only. YouTube pixels stay in its player.' :
            'Choose a video or playlist from the channel and paste its link here.';
          field('address').value = '';
          continue;
        }
        if (slots.length >= 6) { message('Deck full. Remove a source before adding another.'); break; }
        node('stopAll').hidden = false;
        node('pick').querySelector('span')!.textContent = 'Opening source…';
        const src = item === 'camera' ? await navigator.mediaDevices.getUserMedia({video: true, audio: false}) :
          item === 'screen' ? await navigator.mediaDevices.getDisplayMedia({video: true, audio: false}) :
          item instanceof File ? item : net!;
        timeout = window.setTimeout(() => aborter.abort(), 20000);
        const source = await decode(src, maxEdge, aborter.signal);
        if (revision !== id) { release(source); return; }
        const name = item instanceof File ? item.name : net?.name ?? (item === 'screen' ? 'Screen share' : 'Camera');
        const clip = { name, source };
        if (source instanceof HTMLVideoElement) {
          source.onseeked = () => { if (clip === program) update(); };
          source.onerror = () => failure(clip);
          if (!source.loop) source.onended = () => failure(clip);
          if (source.srcObject instanceof MediaStream)
            source.srcObject.getVideoTracks().forEach(t => t.onended = () => failure(clip));
        }
        slots.push(clip);
        preview = clip;
        if (net) field('address').value = '';
      } catch {
        if (revision === id) message(item === 'camera' || item === 'screen' ?
          'Capture unavailable or cancelled. Check browser permission.' :
          'Cannot open this source. Use a supported file or an HTTPS media URL with CORS enabled.');
      } finally { clearTimeout(timeout); }
    }
    if (revision === id) { busy = false; render(); }
  }
  node('stopAll').onclick = clear;
  node('pick').onclick = () => field('file').click();
  field('file').onchange = () => {
    void add(Array.from(field('file').files ?? []));
    field('file').value = '';
  };
  document.ondragover = e => e.preventDefault();
  document.ondrop = e => {
    e.preventDefault();
    if (e.dataTransfer?.files.length) { node('sourcesTab').click(); void add(Array.from(e.dataTransfer.files)); }
  };
  button('camera').disabled = !navigator.mediaDevices?.getUserMedia;
  button('share').disabled = !navigator.mediaDevices?.getDisplayMedia;
  node('camera').onclick = () => void add(['camera']);
  node('share').onclick = () => void add(['screen']);
  node('connect').onsubmit = e => { e.preventDefault(); void add(['url']); };
  node('closeYT').onclick = closeReference;
  node('clear').onclick = () => { if (preview) remove(preview); };
  node('return').onclick = () => { queued = program = undefined; render(); };
  node('take').onclick = () => {
    if (queued) { queued = undefined; render(); return; }
    if (!preview || preview === program) return;
    const beats = Number(field('snap').value);
    if (beats) {
      const at = nextTake(song.currentTime, recordingGrid.offset, recordingGrid.bpm, beats);
      if (at >= song.duration) { message('No more beats. Select Now.'); return; }
      queued = { clip: preview, at };
    } else program = preview;
    render(!beats);
  };
  window.addEventListener('pagehide', clear);
  return {
    clear, sync, get source() { return program?.source; },
    get live() { return movie(program)?.loop === false; },
    cancel() { if (queued) { queued = undefined; render(); } },

  };
}
