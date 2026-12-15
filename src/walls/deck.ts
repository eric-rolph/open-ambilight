import type { Source } from './display';
import type { Reels } from './director';
import { decode, nextTake, parseSource, release, validSize } from './inputs';
import { mountShared, openShared, type SharedInput } from './sharedGpu';

type Clip = { name: string; source: Source; slot: number; linked: boolean };
const node = (id: string) => document.getElementById(id)!;
const field = (id: string) => node(id) as HTMLInputElement;
const button = (id: string) => node(id) as HTMLButtonElement;
const movie = (c?: Clip) => (c?.source instanceof HTMLVideoElement ? c.source : undefined);

export function createDeck(
  song: HTMLAudioElement,
  maxEdge: number,
  update: () => void,
  message: (text: string) => void,
  grid: () => { offset: number; bpm: number },
  take: (slot: number, at: number) => void,
  resume: () => void,
) {
  const slots: Clip[] = [];
  let program: Clip | undefined, preview: Clip | undefined;
  let queued: { clip: Clip; at: number } | undefined;
  let pending: AbortController | undefined,
    revision = 0,
    busy = false;
  const monitor = node('monitor');
  const player = node('player') as HTMLIFrameElement;
  const clearPairing = mountShared(node('sharedGpu'), (input) => add([input]));

  let offset = 0;
  function render() {
    const clips = node('clips');
    clips.replaceChildren();
    slots.forEach((clip) => {
      const pick = document.createElement('button');
      const flag = document.createElement('b'),
        label = document.createElement('span');
      flag.textContent = clip === program ? 'PGM' : clip === queued?.clip ? 'CUE' : '0' + clip.slot;
      label.textContent = clip.name;
      pick.title = 'Slot ' + clip.slot + ' · ' + clip.name;
      pick.setAttribute('aria-pressed', String(clip === preview));
      pick.append(flag, label);
      pick.onclick = () => {
        preview = clip;
        render();
      };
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
    update();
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
      const { clip, at } = queued;
      queued = undefined;
      take(clip.slot, at);
      render();
      return;
    }
    for (const clip of slots) {
      const v = movie(clip);
      if (!v) continue;
      if (v.videoWidth && !validSize(v.videoWidth, v.videoHeight, maxEdge)) {
        failure(clip);
        return;
      }
      const live = !v.loop;
      const on = clip === program,
        cue = clip === preview;
      const running = live || (on ? !song.paused : cue);
      if (!running && !v.paused) v.pause();
      if (on && !live) {
        const target = (((t + offset) % v.duration) + v.duration) % v.duration;
        if (Number.isFinite(target) && (seek || (!v.seeking && Math.abs(v.currentTime - target) > 0.18)))
          v.currentTime = target;
      }
      if (running && v.paused && !v.ended)
        void v.play().catch((e) => {
          if (e.name !== 'AbortError') failure(clip);
        });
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
    clearPairing();
    field('address').value = '';
    render();
  }
  async function add(inputs: (File | SharedInput | 'camera' | 'screen' | 'url')[]) {
    if (busy) {
      message('Wait for the current source to open.');
      return;
    }
    const id = ++revision;
    busy = true;
    for (const item of inputs) {
      if (id !== revision) return;
      const aborter = (pending = new AbortController());
      let timeout = 0;
      const shared = typeof item === 'object' && !(item instanceof File);
      try {
        const net = item === 'url' ? parseSource(field('address').value.trim()) : undefined;
        if (net?.type === 'reference') {
          closeReference();
          node('reference').hidden = false;
          player.hidden = !net.player;
          if (net.player) player.src = net.player;
          (node('watch') as HTMLAnchorElement).href = net.url;
          node('ytHint').textContent = net.player
            ? 'Reference player only. YouTube pixels stay in its player.'
            : 'Choose a video or playlist from the channel and paste its link here.';
          field('address').value = '';
          continue;
        }
        if (slots.length >= 6) {
          message('Deck full. Remove a source before adding another.');
          break;
        }
        node('stopAll').hidden = false;
        node('pick').querySelector('span')!.textContent = 'Opening source…';
        const feed = shared ? await openShared(item, maxEdge, aborter.signal) : undefined;
        const src =
          item === 'camera'
            ? await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
            : item === 'screen'
              ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
              : item instanceof File
                ? item
                : feed?.stream ?? net!;
        timeout = window.setTimeout(() => aborter.abort(), 20000);
        const source = await decode(src, maxEdge, aborter.signal);
        if (revision !== id) {
          release(source);
          return;
        }
        const name =
          item instanceof File
            ? item.name
            : (feed?.name ?? net?.name ?? (item === 'screen' ? 'Screen share' : 'Camera'));
        const slot = [1, 2, 3, 4, 5, 6].find((n) => !slots.some((c) => c.slot === n))!;
        const clip = { name, source, slot, linked: false };
        if (source instanceof HTMLVideoElement) {
          source.onseeked = () => {
            if (clip === program) update();
          };
          source.onerror = () => failure(clip);
          if (!source.loop) source.onended = () => failure(clip);
          if (source.srcObject instanceof MediaStream)
            source.srcObject.getVideoTracks().forEach((t) => (t.onended = () => failure(clip)));
        }
        slots.push(clip);
        preview = clip;
        if (net) field('address').value = '';
      } catch (error) {
        if (shared) aborter.abort();
        if (revision === id)
          message(
            shared && error instanceof Error
              ? error.message
              : item === 'camera' || item === 'screen'
                ? 'Capture unavailable or cancelled. Check browser permission.'
                : 'Cannot open this source. Use a supported file or an HTTPS media URL with CORS enabled.',
          );
      } finally {
        clearTimeout(timeout);
      }
    }
    if (revision === id) {
      busy = false;
      render();
    }
  }
  node('stopAll').onclick = clear;
  node('pick').onclick = () => field('file').click();
  field('file').onchange = () => {
    void add(Array.from(field('file').files ?? []));
    field('file').value = '';
  };
  document.ondragover = (e) => e.preventDefault();
  document.ondrop = (e) => {
    e.preventDefault();
    if (e.dataTransfer?.files.length) {
      node('sourcesTab').click();
      void add(Array.from(e.dataTransfer.files));
    }
  };
  button('camera').disabled = !navigator.mediaDevices?.getUserMedia;
  button('share').disabled = !navigator.mediaDevices?.getDisplayMedia;
  node('camera').onclick = () => void add(['camera']);
  node('share').onclick = () => void add(['screen']);
  node('connect').onsubmit = (e) => {
    e.preventDefault();
    void add(['url']);
  };
  node('closeYT').onclick = closeReference;
  node('clear').onclick = () => {
    if (preview) remove(preview);
  };
  node('return').onclick = () => {
    queued = undefined;
    resume();
    render();
  };
  node('take').onclick = () => {
    if (queued) {
      queued = undefined;
      render();
      return;
    }
    if (!preview || preview === program) return;
    const beats = Number(field('snap').value);
    if (beats) {
      const at = nextTake(song.currentTime, grid().offset, grid().bpm, beats);
      if (at >= song.duration) {
        message('No more beats. Select Now.');
        return;
      }
      queued = { clip: preview, at };
    } else take(preview.slot, song.currentTime);
    render();
  };
  window.addEventListener('pagehide', clear);
  return {
    clear,
    sync,
    items: () => slots.map(({ slot, name, linked }) => ({ slot, name, linked })),
    link(slot: number) {
      const c = slots.find((c) => c.slot === slot);
      if (!c) throw Error('Add the media to Sources first.');
      c.linked = true;
    },
    follow(slot: number, shift: number, live = false) {
      const next = slots.find((c) => c.slot === slot && (live || c.linked));
      if (program === next && (!next || shift === offset)) return;
      program = next;
      offset = shift;
      render();
    },
    reels(): Reels {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      ctx.canvas.width = 16;
      ctx.canvas.height = 9;
      return slots.flatMap(({ source, slot }) => {
        if (source instanceof HTMLVideoElement && !source.loop) return [];
        ctx.clearRect(0, 0, 16, 9);
        ctx.drawImage(source, 0, 0, 16, 9);
        const pixels = ctx.getImageData(0, 0, 16, 9).data;
        let brightness = 0,
          color = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i],
            g = pixels[i + 1],
            b = pixels[i + 2];
          brightness += 0.213 * r + 0.715 * g + 0.072 * b;
          color += Math.max(r, g, b) - Math.min(r, g, b);
        }
        const scale = 255 * 16 * 9;
        return [
          {
            slot,
            brightness: brightness / scale,
            color: color / scale,
            moving: source instanceof HTMLVideoElement,
          },
        ];
      });
    },
    get source() {
      return program?.source;
    },
    get live() {
      return movie(program)?.loop === false;
    },
    cancel() {
      if (queued) {
        queued = undefined;
        render();
      }
    },
  };
}
