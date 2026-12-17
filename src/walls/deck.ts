import type { Source } from './display';
import type { Reels } from './director';
import { decode, nextTake, parseSource, release, validSize } from './inputs';
import { mountShared, openShared, type SharedInput } from './sharedGpu';
import { assign, compose, layouts, lose, sameRoute, type Layout, type Route } from './switcher';
import { raster } from './rig';

type Clip = { name: string; source: Source; slot: number; linked: boolean; last?: number; stall?: number };
const node = (id: string) => document.getElementById(id)!;
const field = (id: string) => node(id) as HTMLInputElement;
const button = (id: string) => node(id) as HTMLButtonElement;
const select = (id: string) => node(id) as HTMLSelectElement;
const movie = (c?: Clip) => (c?.source instanceof HTMLVideoElement ? c.source : undefined);
const tile = (w: number, h: number) =>
  Object.assign(document.createElement('canvas'), { width: w, height: h });

export function createDeck(
  song: HTMLAudioElement,
  maxEdge: number,
  update: () => void,
  message: (text: string) => void,
  grid: () => { offset: number; bpm: number },
  take: (slot: number, at: number) => void,
  resume: () => void,
  recording: () => boolean,
) {
  const slots: Clip[] = [];
  let program: Route<Clip> | undefined, preview: Clip | undefined;
  let draft: Route<Clip> = { layout: 'single', feeds: [] };
  let queued: { route: Route<Clip>; at: number } | undefined;
  let pending: AbortController | undefined,
    revision = 0,
    busy = false,
    manual = false;
  const monitor = node('monitor');
  const player = node('player') as HTMLIFrameElement;
  const clearPairing = mountShared(node('sharedGpu'), (input) => add([input]));
  const layout = select('layout'),
    spare = select('spare'),
    device = select('videoDevice');
  const programCanvas = tile(...raster),
    previewCanvas = tile(512, 256);
  let offset = 0,
    fit = false,
    lastPreview = 0,
    monitorFrame = 0;
  const status = node('lostFeed');
  const owns = (clip: Clip) => program?.feeds.includes(clip);
  const label = (clip: Clip) => clip.slot + ' · ' + clip.name;
  const describe = ({ layout, feeds }: Route<Clip>) =>
    layout === 'single' ? feeds[0].name : layoutName(layout) + ' · ' + feeds.map((c) => c.slot).join(' / ');
  const layoutName = (name: Layout) => Array.from(layout.options).find((o) => o.value === name)!.text;
  const multi = () => draft.layout !== 'single';
  function warn(text: string) {
    status.textContent = text;
    status.hidden = !text;
  }
  function recordingChanged() {
    const blocked = recording() && (multi() || !!draft.spare);
    button('take').disabled = !queued && (!preview || sameRoute(program, draft) || blocked);
    button('take').textContent = queued ? 'Cancel cue' : multi() ? 'Take mix' : 'Take';
    node('mixHint').textContent = blocked
      ? 'Use Live for multiple feeds or a backup. Record saves one source per cue.'
      : multi()
        ? 'Live layout only. Change a window, then take the mix.'
        : draft.spare
          ? 'Backup applies to this live take only.'
          : '';
  }

  // Separate from the song animation. The small preview follows multiple live
  // sources even with a paused clock and an unrelated still on the wall.
  function showPreview(now: number) {
    if (!node('sourcesPanel').hidden && now - lastPreview > 50) {
      compose(
        previewCanvas,
        draft.layout,
        draft.feeds.map((c) => c.source),
        fit,
      );
      lastPreview = now;
    }
    if (multi() && draft.feeds.some((c) => movie(c))) monitorFrame = requestAnimationFrame(showPreview);
  }
  function render() {
    const clips = node('clips');
    clips.replaceChildren();
    for (const clip of slots) {
      const pick = document.createElement('button');
      pick.dataset.slot = String(clip.slot);
      const flag = document.createElement('b'),
        name = document.createElement('span'),
        info = document.createElement('small');
      const video = movie(clip);
      const state = owns(clip)
        ? 'PGM'
        : program?.spare === clip
          ? 'Backup'
          : queued?.route.feeds.includes(clip)
            ? 'Cue'
            : video && !video.loop
              ? 'Live'
              : 'Ready';
      pick.dataset.state = state;
      flag.textContent = clip.slot + '  ' + state;
      name.textContent = clip.name;
      info.textContent = video
        ? video.videoWidth + '×' + video.videoHeight
        : clip.source.width + '×' + clip.source.height;
      pick.title = 'Slot ' + label(clip) + ' · ' + state + ' · Preview alone';
      pick.setAttribute('aria-pressed', String(clip === preview));
      pick.append(flag, name, info);
      pick.onclick = () => {
        preview = clip;
        draft = { layout: 'single', feeds: [clip], spare: draft.spare === clip ? undefined : draft.spare };
        render();
        clips
          .querySelector<HTMLButtonElement>('[data-slot="' + clip.slot + '"]')
          ?.focus({ preventScroll: true });
      };
      clips.append(pick);
    }
    node('pick').querySelector('span')!.textContent = busy ? 'Opening source…' : 'Add files';
    node('stopAll').hidden = !slots.length && !busy;
    node('onair').textContent = program ? 'On wall · ' + describe(program) : 'Generator on wall';
    node('audition').hidden = !preview;
    for (const option of Array.from(layout.options))
      option.disabled = layouts[option.value as Layout].length > slots.length;
    layout.value = draft.layout;
    const panes = node('panes');
    panes.replaceChildren();
    panes.hidden = !multi();
    if (multi())
      draft.feeds.forEach((clip, i) => {
        const row = document.createElement('label');
        const input = document.createElement('select');
        row.textContent = layouts[draft.layout][i];
        for (const item of slots) input.add(new Option(label(item), String(item.slot)));
        input.value = String(clip.slot);
        input.onchange = () => {
          const next = slots.find((c) => c.slot === Number(input.value))!;
          const feeds = [...draft.feeds];
          const other = feeds.indexOf(next);
          if (other >= 0) feeds[other] = clip;
          feeds[i] = next;
          draft = { ...draft, feeds, spare: next === draft.spare ? undefined : draft.spare };
          preview = next;
          render();
          panes.querySelectorAll('select')[i]?.focus({ preventScroll: true });
        };
        row.append(input);
        panes.append(row);
      });
    spare.replaceChildren(new Option('Generator', '0'));
    for (const c of slots) if (!draft.feeds.includes(c)) spare.add(new Option(label(c), String(c.slot)));
    spare.value = String(draft.spare?.slot ?? 0);
    spare.disabled = spare.options.length === 1;
    button('clear').title = preview ? 'Remove slot ' + label(preview) + ' and stop its feed' : '';
    button('clear').hidden = multi();
    recordingChanged();
    button('return').disabled = !program && !queued && !manual;
    node('scheduled').hidden = !queued;
    node('scheduled').textContent = queued
      ? describe(queued.route) + ' · ' + queued.at.toFixed(2) + ' s'
      : '';
    cancelAnimationFrame(monitorFrame);
    if (multi() || preview?.source instanceof ImageBitmap) {
      monitor.replaceChildren(previewCanvas);
      compose(
        previewCanvas,
        draft.layout,
        draft.feeds.map((c) => c.source),
        fit,
      );
      if (multi() && draft.feeds.some((c) => movie(c))) monitorFrame = requestAnimationFrame(showPreview);
    } else if (preview) {
      if (monitor.firstChild !== preview.source) monitor.replaceChildren(preview.source);
    } else monitor.replaceChildren();
    sync();
    update();
  }
  layout.onchange = () => {
    const kind = layout.value as Layout;
    const preferred = multi() ? draft.feeds : [];
    const feeds = kind === 'single' ? [preview!] : assign(kind, slots, preferred);
    draft = {
      layout: kind,
      feeds,
      spare: draft.spare && feeds.includes(draft.spare) ? undefined : draft.spare,
    };
    render();
  };
  spare.onchange = () => {
    draft = { ...draft, spare: slots.find((c) => c.slot === Number(spare.value)) };
    render();
  };

  function remove(clip: Clip, lost = false) {
    const i = slots.indexOf(clip);
    if (i < 0) return;
    slots.splice(i, 1);
    const primary = owns(clip),
      backup = program?.spare === clip;
    const cancel = queued?.route.feeds.includes(clip) || queued?.route.spare === clip;
    if (cancel) queued = undefined;
    if (program) program = lose(program, clip);
    if (clip === preview) preview = slots[i] ?? slots.at(-1);
    draft = lose(draft, clip) ?? { layout: 'single', feeds: preview ? [preview] : [] };
    release(clip.source);
    const reason = primary
      ? program
        ? 'Backup on wall.'
        : 'Generator on wall.'
      : backup
        ? 'Backup unavailable.'
        : '';
    if (lost || primary || backup || cancel)
      warn(
        [
          'Slot ' + clip.slot + (lost ? ' lost.' : ' removed.'),
          reason,
          cancel ? 'Queued take cancelled.' : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
    render();
  }
  function failure(clip: Clip) {
    if (!slots.includes(clip)) return;
    remove(clip, true);
    message('Feed ' + clip.slot + ' ended or became unavailable.');
  }
  function send(route: Route<Clip>, at: number) {
    if (recording() && (route.layout !== 'single' || route.spare)) {
      message('Switch to Live for a mix or backup feed.');
      return;
    }
    warn('');
    if (!recording()) {
      manual = true;
      program = route;
      offset = -at;
    }
    take(route.feeds[0].slot, at);
    sync(true);
  }

  function sync(seek = false) {
    const t = song.currentTime;
    for (const clip of slots) {
      const v = movie(clip);
      if (!v) continue;
      if (v.videoWidth && !validSize(v.videoWidth, v.videoHeight, maxEdge)) {
        failure(clip);
        return;
      }
      const live = !v.loop;
      const on = owns(clip) || program?.spare === clip,
        cue = draft.feeds.includes(clip) || queued?.route.feeds.includes(clip);
      const running = live || (on ? !song.paused : cue);
      const track = v.srcObject instanceof MediaStream ? v.srcObject.getVideoTracks()[0] : undefined;
      if (track?.readyState === 'ended' || v.error || (live && v.ended)) return failure(clip);
      // Do not time out stationary screen shares. A muted capture track,
      // a stalled HLS clock or a persistently starved file has no signal.
      if (
        running &&
        (track?.muted || (live && !track && clip.last === v.currentTime) || (!live && v.readyState < 2))
      ) {
        clip.stall ??= performance.now();
        if (performance.now() - clip.stall >= 4000) return failure(clip);
      } else clip.stall = undefined;
      clip.last = v.currentTime;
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
    if (queued && !song.paused && t >= queued.at) {
      const { route, at } = queued;
      queued = undefined;
      send(route, at);
      render();
    }
  }
  function closeReference() {
    player.removeAttribute('src');
    node('reference').hidden = true;
  }
  function clear() {
    const manualBeforeClear = manual;
    revision++;
    pending?.abort();
    busy = false;
    queued = preview = program = undefined;
    draft = { layout: 'single', feeds: [] };
    manual = false;
    warn('');
    for (const clip of slots.splice(0)) release(clip.source);
    closeReference();
    clearPairing();
    if (manualBeforeClear) resume();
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
        const cameraLabel = device.value ? device.selectedOptions[0]?.text : undefined;
        const feed = shared ? await openShared(item, maxEdge, aborter.signal) : undefined;
        const src =
          item === 'camera'
            ? await navigator.mediaDevices.getUserMedia({
                video: device.value ? { deviceId: { exact: device.value } } : true,
                audio: false,
              })
            : item === 'screen'
              ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
              : item instanceof File
                ? item
                : (feed?.stream ?? net!);
        timeout = window.setTimeout(() => aborter.abort(), 20000);
        const source = await decode(src, maxEdge, aborter.signal);
        if (revision !== id) {
          release(source);
          return;
        }
        const camera = cameraLabel || (src instanceof MediaStream ? src.getVideoTracks()[0]?.label : '');
        const name =
          item instanceof File
            ? item.name
            : (feed?.name ??
              net?.name ??
              (item === 'screen' ? 'Screen share' : camera ? 'Camera · ' + camera : 'Camera'));
        const slot = [1, 2, 3, 4, 5, 6].find((n) => !slots.some((c) => c.slot === n))!;
        const clip = { name, source, slot, linked: false };
        if (source instanceof HTMLVideoElement) {
          source.onseeked = () => {
            if (owns(clip)) update();
          };
          source.onerror = () => failure(clip);
          if (!source.loop) source.onended = () => failure(clip);
          if (source.srcObject instanceof MediaStream)
            source.srcObject.getVideoTracks().forEach((t) => (t.onended = () => failure(clip)));
        }
        slots.push(clip);
        if (item === 'camera') void discover();
        preview = clip;
        draft = { layout: 'single', feeds: [clip] };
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
  async function discover() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const cameras = (await navigator.mediaDevices.enumerateDevices()).filter(
        (c) => c.kind === 'videoinput' && c.deviceId,
      );
      const previous = device.value;
      device.replaceChildren(new Option('Default camera', ''));
      cameras.forEach((camera, i) =>
        device.add(new Option(camera.label || 'Camera ' + (i + 1), camera.deviceId)),
      );
      device.hidden = !cameras.length;
      if (cameras.some((c) => c.deviceId === previous)) device.value = previous;
    } catch {
      device.hidden = true;
    }
  }
  navigator.mediaDevices?.addEventListener?.('devicechange', discover);
  void discover();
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
    if (!preview || sameRoute(program, draft)) return;
    const beats = Number(field('snap').value);
    if (beats) {
      const at = nextTake(song.currentTime, grid().offset, grid().bpm, beats);
      if (at >= song.duration) {
        message('No more beats. Select Now.');
        return;
      }
      queued = { route: draft, at };
    } else send(draft, song.currentTime);
    render();
  };
  // A live spare or an off-air monitor may still fail while the song and
  // program are still. Poll track state without repainting the stage.
  const watch = window.setInterval(() => {
    if (song.paused && slots.some((clip) => movie(clip)?.loop === false)) sync();
  }, 750);
  window.addEventListener('pagehide', (event) => {
    clear();
    if (!event.persisted) {
      clearInterval(watch);
      navigator.mediaDevices?.removeEventListener?.('devicechange', discover);
    }
  });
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
      if (live) return;
      const next = slots.find((c) => c.slot === slot && c.linked);
      if (!manual && program?.feeds[0] === next && (!next || shift === offset)) return;
      manual = false;
      program = next ? { layout: 'single', feeds: [next] } : undefined;
      offset = shift;
      sync(true);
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
    recordingChanged,
    composite(nextFit: boolean) {
      if (nextFit !== fit) {
        fit = nextFit;
        if (multi() || preview?.source instanceof ImageBitmap)
          compose(
            previewCanvas,
            draft.layout,
            draft.feeds.map((c) => c.source),
            fit,
          );
      }
      if (program && program.layout !== 'single')
        compose(
          programCanvas,
          program.layout,
          program.feeds.map((c) => c.source),
          fit,
        );
    },
    get source() {
      return program && (program.layout === 'single' ? program.feeds[0].source : programCanvas);
    },
    get live() {
      return !!program?.feeds.some((clip) => movie(clip)?.loop === false);
    },
    cancel() {
      if (queued) {
        queued = undefined;
        render();
      }
    },
  };
}
