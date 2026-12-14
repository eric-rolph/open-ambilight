import { clamp, cueAt, type Show } from './model';
import { type StudioAudio, isLauncher } from './audio';
import { clock, dialog, download, esc, icon } from './ui';
import { parseLyricText, lyricLrc } from './lyricImport';
import { lyricAt, validateLyrics, type LyricLine, type LyricAccent } from './lyrics';
import { askLyrics, directLyrics } from './lyricDirection';
import { lyricView } from './lyricView';
import './lyric.css';

const ms = (n: number) => Math.round(n * 1000) / 1000;
const key = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const hint = 'Score uses the words. Direct understands “blue to pink”, “weaker” and “clear”.';

export function openLyrics(
  base: Show,
  initial: number,
  audio: StudioAudio,
  apply: (draft: Show) => void,
  close: () => void,
) {
  const { duration, bpm } = base;
  const local = isLauncher();
  const draft = { ...base, lyrics: structuredClone(base.lyrics ?? []) };
  const start = audio.time,
    wasPlaying = audio.playing;
  const time = () => Math.min(duration, (audio.time / audio.duration) * duration);
  let at = initial,
    selected = Math.max(0, lyricAt(draft.lyrics, at)),
    compare = false,
    applied = false;
  let loop: { start: number; end: number } | undefined;
  let request: AbortController | undefined;
  let zoom = false,
    left = 0,
    span = duration,
    last = -Infinity;
  let stamp = -2;
  const initialState = JSON.stringify(draft.lyrics);
  const state = () => ({ lines: draft.lyrics, selected });
  const past: ReturnType<typeof state>[] = [],
    future: ReturnType<typeof state>[] = [];
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#ly-' + id)!;
  const control = (id: string) => $<HTMLInputElement | HTMLSelectElement>(id);
  const button = (id: string) => $<HTMLButtonElement>(id);
  const current = () => draft.lyrics[selected];
  const filter = () => key(control('search').value);
  const matches = () => {
    const q = filter();
    return draft.lyrics.flatMap((l, i) => (!q || key(l.text).includes(q) ? [i] : []));
  };
  const group = () => {
    switch (control('scope').value) {
      case 'all':
        return draft.lyrics.map((_, i) => i);
      case 'repeat':
        return draft.lyrics.flatMap((l, i) => (key(l.text) === key(current()?.text ?? '') ? [i] : []));
      case 'matches':
        return matches();
      default:
        return current() ? [selected] : [];
    }
  };
  const tell = (s = hint, bad = false) => {
    $('status').textContent = s;
    $('status').title = s;
    $('status').classList.toggle('ly-error', bad);
  };
  const safe = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      tell((e as Error).message, true);
    }
  };
  const ratio = (n: number) => (n - left) / span;
  function reposition() {
    span = zoom ? Math.min(8, duration) : duration;
    left = clamp(at - span * 0.45, 0, duration - span);
    $<HTMLInputElement>('seek').min = String(left);
    $<HTMLInputElement>('seek').max = String(left + span);
    wave();
  }
  function wave() {
    const c = $<HTMLCanvasElement>('wave');
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const w = (c.width = Math.max(c.clientWidth, 1) * 2),
      h = (c.height = 84);
    const pin = $('pin');
    const pos = ratio(current()?.time ?? -1);
    pin.hidden = pos < 0 || pos > 1;
    pin.style.left = clamp(pos) * 100 + '%';
    const p = audio.peaks;
    // A loud mastered track can occupy only the top few percent of
    // the peak display. Expand that region without touching playback.
    const dense = p.length && p.reduce((sum, v) => sum + v, 0) / p.length > 0.7;
    ctx.fillStyle = '#616a86';
    for (let x = 0; x < w; x += 4) {
      const f = (left + (x / w) * span) / duration;
      const a = Math.floor(f * p.length);
      const b = Math.min(p.length, Math.max(a + 1, Math.ceil((f + ((4 / w) * span) / duration) * p.length)));
      let peak = 0.035;
      for (let i = a; i < b; i++) peak = Math.max(peak, p[i]);
      const r = Math.max(0.04, Math.min(1, peak) ** (dense ? 4 : 1)) * h * 0.46;
      ctx.fillRect(x, h / 2 - r, 2, r * 2);
    }
    for (const [i, l] of draft.lyrics.entries()) {
      if (l.time === undefined || l.time < left || l.time > left + span) continue;
      const x = ratio(l.time) * w;
      ctx.fillStyle = l.accent?.color ?? '#9fece1';
      ctx.fillRect(x, 0, i === selected ? 5 : 2, h);
      if (l.accent) ctx.fillRect(x, 1, Math.max(3, (w * l.accent.duration) / span), 7);
    }
  }
  function syncButtons() {
    const on = audio.playing;
    const toggle = (id: string, active: boolean) => button(id).setAttribute('aria-pressed', String(active));
    toggle('original', compare);
    toggle('zoom', zoom);
    toggle('audition', !!loop);
    $('label').textContent = compare ? 'Original' : 'Preview';
    button('undo').disabled = !past.length;
    button('redo').disabled = !future.length;
    button('apply').disabled = JSON.stringify(draft.lyrics) === initialState || !!request;
    button('stamp').disabled = !current();
    button('export').disabled = !draft.lyrics.some((l) => l.time !== undefined);
    button('audition').disabled = current()?.time === undefined;
    button('play').innerHTML = icon(on ? 'Pause' : 'Play');
    button('play').title = on ? 'Pause (Space)' : 'Play (Space)';
    button('monitor').innerHTML = icon(audio.muted ? 'VolumeX' : 'Volume2');
    button('monitor').title = audio.muted ? 'Unmute' : 'Mute';
    button('monitor').disabled = !!audio.silentClock && !audio.streaming;
    if (local) button('ai').textContent = request ? 'Stop' : 'Ask AI';
  }
  function seek(t: number, pause = true) {
    if (pause) {
      loop = undefined;
      audio.pause();
    }
    at = clamp(t, 0, duration);
    audio.seek((at / duration) * audio.duration);
    if (at < left || at > left + span) reposition();
    last = -Infinity;
    syncButtons();
  }
  function play() {
    if (at >= duration - 0.001) seek(0);
    void audio.play().catch((e) => tell(e.message, true));
  }
  function toggle() {
    if (audio.playing) {
      audio.pause();
      loop = undefined;
    } else play();
    syncButtons();
  }
  function drawList(reveal = false) {
    const list = $('lines'),
      ids = matches(),
      pick = new Set(group());
    $('count').textContent =
      draft.lyrics.filter((l) => l.time !== undefined).length + ' / ' + draft.lyrics.length + ' timed';
    $('matches').textContent = filter() ? String(ids.length) : '';
    $('selection').textContent = pick.size + (pick.size === 1 ? ' line' : ' lines');
    stamp = -2;
    const scroll = list.scrollTop;
    list.innerHTML =
      ids
        .map((i) => {
          const l = draft.lyrics[i];
          return `<button type="button" data-ly="${i}" aria-pressed="${selected === i}" class="${pick.has(i) ? 'ly-picked' : ''}">
     <time>${l.time === undefined ? '—' : clock(l.time, true)}</time>
     <span>${esc(l.text)}</span><i style="--ink:${l.accent?.color ?? 'transparent'}"></i></button>`;
        })
        .join('') ||
      `<p>${draft.lyrics.length ? 'No matching lines.' : 'Add a line or import a script to start.'}</p>`;
    list.scrollTop = scroll;
    if (reveal) list.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
    last = -Infinity;
  }
  function render(reveal = false) {
    const l = current();
    $('edit').hidden = !l;
    $('blank').hidden = !!l;
    if (l) {
      control('text').value = l.text;
      control('start').value = l.time === undefined ? '' : String(ms(l.time));
      button('earlier').disabled = button('later').disabled = l.time === undefined;
      control('color').value = l.accent?.color ?? '#ffc053';
      control('target').value = l.accent?.target ?? 'all';
      control('shape').value = l.accent?.shape ?? '';
      control('duration').value = String(ms(l.accent?.duration ?? 120 / bpm));
      const level = String(Math.round((l.accent?.level ?? 0.8) * 100));
      control('level').value = level;
      $('percent').textContent = level + '%';
      control('level').style.setProperty('--pct', level + '%');
    }
    drawList(reveal);
    syncButtons();
    wave();
  }
  function stopAI() {
    if (!request) return;
    request.abort();
    request = undefined;
    syncButtons();
    tell('Stopped. No model edits applied.');
  }
  function update(next: LyricLine[], index = selected) {
    validateLyrics(next, duration);
    stopAI();
    if (JSON.stringify(next) !== JSON.stringify(draft.lyrics)) {
      past.push(state());
      if (past.length > 60) past.shift();
      future.length = 0;
      draft.lyrics = next;
    }
    loop = undefined;
    compare = false;
    selected = clamp(index, 0, Math.max(0, next.length - 1));
    render(true);
    tell();
  }
  function revise(patch: Partial<LyricLine>, index = selected) {
    update(
      draft.lyrics.map((l, i) => (i === selected ? { ...l, ...patch } : l)),
      index,
    );
  }
  function travel(from: typeof past, to: typeof past) {
    const restore = from.pop();
    if (!restore) return;
    stopAI();
    to.push(state());
    draft.lyrics = restore.lines;
    selected = restore.selected;
    loop = undefined;
    compare = false;
    control('search').value = '';
    render(true);
    tell();
  }
  function select(i: number) {
    stopAI();
    selected = i;
    loop = undefined;
    const t = current().time;
    if (t !== undefined) seek(t);
    render(true);
    tell();
  }
  function showAccent(ids: number[]) {
    if (audio.playing) return;
    const l = ids.includes(selected) ? current() : draft.lyrics[ids[0]];
    if (l?.time === undefined) return;
    const a = l.accent;
    const peak = a && (a.shape === 'bloom' || a.shape === 'sweep') ? a.duration / 2 : 0;
    seek(l.time + Math.min(peak, (duration - l.time) / 2));
  }
  function editColor(id: string) {
    const ids = group();
    if (!ids.length) throw Error('Choose at least one line.');
    const n = Number(control('duration').value);
    if (!Number.isFinite(n) || n < 0.1 || n > 12) throw Error('Enter a duration from 0.1 to 12 seconds.');
    const inputs: LyricAccent = {
      color: control('color').value,
      shape: (control('shape').value || 'hit') as LyricAccent['shape'],
      target: control('target').value as LyricAccent['target'],
      level: Number(control('level').value) / 100,
      duration: n,
    };
    const remove = id === 'shape' && !control('shape').value;
    const mask = new Set(ids);
    const property = id as keyof LyricAccent;
    update(
      draft.lyrics.map((l, i) => {
        if (!mask.has(i)) return l;
        const accent = remove
          ? undefined
          : l.accent
            ? { ...l.accent, [property]: inputs[property] }
            : { ...inputs };
        return { ...l, accent };
      }),
    );
    showAccent(ids);
    tell(remove ? 'Removed the accent.' : 'Color blends into lit fixtures. Dark fixtures stay dark.');
  }
  function tap() {
    const now = ms(time());
    const ids = matches(),
      n = ids.indexOf(selected);
    if (n < 0 || !current()) throw Error('Select a visible line to time.');
    const next = ids[n + 1];
    revise({ time: now }, next ?? selected);
    tell(
      next === undefined
        ? 'Last line timed.'
        : 'Timed at ' + clock(now, true) + '. Tap the next line on its first word.',
    );
  }
  function direct(brief: string) {
    const ids = group();
    update(directLyrics(draft.lyrics, ids, brief, bpm));
    showAccent(ids);
    tell('Draft updated. Use Original to compare or Undo to step back.');
  }
  async function ask() {
    if (request) {
      stopAI();
      return;
    }
    const ids = group();
    if (ids.length < 1 || ids.length > 12) {
      tell('Choose 1–12 lines for a model request.', true);
      return;
    }
    if (
      !confirm(
        'Share ' +
          ids.length +
          ' selected line(s), their timing and accents, tempo and your direction with the configured model? A provider or fallback may be remote.',
      )
    )
      return;
    const r = (request = new AbortController());
    syncButtons();
    tell('Waiting for a lighting proposal…');
    try {
      const result = await askLyrics(draft.lyrics, ids, control('brief').value, bpm, r.signal);
      if (request !== r) return;
      request = undefined;
      update(result.lines);
      showAccent(ids);
      tell(result.commands.replaceAll('\n', ' · '));
    } catch (e) {
      if (!r.signal.aborted) tell((e as Error).message, true);
    } finally {
      if (request === r) request = undefined;
      syncButtons();
    }
  }
  document.body.classList.add('ly-open');
  dialog.className = 'ly-dialog';
  dialog.setAttribute('aria-label', 'Lyrics and lighting');
  dialog.innerHTML = lyricView(base, local);
  const importer = $('importer');
  const text = $<HTMLTextAreaElement>('pastebox');
  function importing(value: boolean) {
    importer.hidden = !value;
    for (const el of Array.from(dialog.children)) if (el !== importer) (el as HTMLElement).inert = value;
    if (value) {
      stopAI();
      audio.pause();
      loop = undefined;
      syncButtons();
      text.focus();
      validateImport();
    } else button('import').focus();
  }
  function validateImport() {
    const has = draft.lyrics.length > 0;
    button('replace').textContent = has ? 'Replace all lines' : 'Import lines';
    button('append').hidden = !has;
    button('replace').disabled = button('append').disabled = true;
    $('check').textContent = 'Paste a script or choose a text file.';
    if (!text.value.trim()) return;
    try {
      const { lines, warnings } = parseLyricText(text.value, duration);
      validateLyrics(lines, duration);
      $('check').textContent = [
        lines.length + ' lines, ' + lines.filter((l) => l.time !== undefined).length + ' timed.',
        ...warnings,
      ].join(' ');
      button('replace').disabled = button('append').disabled = false;
    } catch (e) {
      $('check').textContent = (e as Error).message;
    }
  }
  function acceptImport(append: boolean) {
    try {
      const { lines, warnings } = parseLyricText(text.value, duration);
      const next = append ? [...draft.lyrics, ...lines] : lines;
      const id = append ? draft.lyrics.length : 0;
      control('search').value = '';
      control('scope').value = 'line';
      update(next, id);
      importing(false);
      text.value = '';
      if (current().time !== undefined) seek(current().time!);
      tell(warnings.join(' ') || 'Select a line to seek. Press T to set its time and advance.');
    } catch (e) {
      $('check').textContent = (e as Error).message;
    }
  }
  const file = $<HTMLInputElement>('file');
  file.onchange = async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    try {
      if (f.size > 1048576) throw Error('Choose a text file under 1 MiB.');
      const words = await f.text();
      if (!text.isConnected) return;
      text.value = words;
      validateImport();
    } catch (e) {
      $('check').textContent = (e as Error).message;
    }
  };
  text.oninput = validateImport;
  button('import').onclick = button('paste').onclick = () => importing(true);
  button('append').onclick = () => acceptImport(true);
  button('replace').onclick = () => acceptImport(false);
  button('dismiss').onclick = () => importing(false);
  button('export').onclick = () =>
    safe(() => download(base.name + '.lrc', lyricLrc(draft.lyrics), 'text/plain;charset=utf-8'));
  button('original').onclick = () => {
    compare = !compare;
    last = -Infinity;
    syncButtons();
  };
  button('undo').onclick = () => travel(past, future);
  button('redo').onclick = () => travel(future, past);
  button('add').onclick = () =>
    safe(() => {
      const lines = draft.lyrics.slice();
      const i = Math.min(lines.length, selected + 1);
      lines.splice(i, 0, { text: 'New line' });
      control('search').value = '';
      control('scope').value = 'line';
      update(lines, i);
      $<HTMLInputElement>('text').select();
    });
  button('remove').onclick = () => safe(() => update(draft.lyrics.filter((_, i) => i !== selected)));
  button('stamp').onclick = () => safe(tap);
  control('search').oninput = () => {
    stopAI();
    if (!filter() && control('scope').value === 'matches') control('scope').value = 'line';
    const ids = matches();
    if (ids.length && !ids.includes(selected)) {
      selected = ids[0];
      loop = undefined;
      render();
    } else drawList();
  };
  $('lines').onclick = (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-ly]');
    if (row) select(Number(row.dataset.ly));
  };
  control('scope').onchange = () => {
    stopAI();
    if (control('scope').value === 'matches' && !filter()) {
      control('scope').value = 'line';
      tell('Find a word or phrase first.', true);
    } else tell('Color and direction changes affect the highlighted lines.');
    drawList();
  };
  control('text').onchange = () => safe(() => revise({ text: control('text').value.trim() }));
  function timing(t: number | undefined) {
    revise({ time: t });
    if (t !== undefined && !audio.playing) seek(t);
  }
  control('start').onchange = () =>
    safe(() => timing(control('start').value === '' ? undefined : Number(control('start').value)));
  button('earlier').onclick = () => safe(() => timing(ms(current().time! - 0.05)));
  button('later').onclick = () => safe(() => timing(ms(current().time! + 0.05)));
  button('here').onclick = () => safe(() => timing(ms(time())));
  for (const id of ['color', 'shape', 'target', 'duration', 'level'])
    control(id).onchange = () => safe(() => editColor(id));
  control('level').oninput = () => {
    $('percent').textContent = control('level').value + '%';
    control('level').style.setProperty('--pct', control('level').value + '%');
  };
  button('score').onclick = () => safe(() => direct('score'));
  button('direct').onclick = () => safe(() => direct(control('brief').value));
  control('brief').onkeydown = (e) => {
    if (e.key === 'Enter') button('direct').click();
  };
  if (local) button('ai').onclick = () => void ask();
  button('play').onclick = toggle;
  button('monitor').onclick = () => {
    audio.setMuted(!audio.muted);
    syncButtons();
  };
  button('zoom').onclick = () => {
    zoom = !zoom;
    reposition();
    syncButtons();
  };
  $<HTMLInputElement>('seek').oninput = () => seek(Number($<HTMLInputElement>('seek').value));
  const pin = button('pin');
  pin.onkeydown = (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      button(e.key === 'ArrowLeft' ? 'earlier' : 'later').click();
    }
  };
  pin.onpointerdown = (e) => {
    const start = current()?.time;
    if (e.button !== 0 || start === undefined || !e.isPrimary) return;
    e.preventDefault();
    const width = $('wave').getBoundingClientRect().width;
    const origin = left,
      size = span;
    const from = at;
    const which = selected;
    seek(start);
    pin.setPointerCapture(e.pointerId);
    pin.onpointermove = (p) => {
      if (p.pointerId !== e.pointerId) return;
      const offset = base.beatOffset ?? 0;
      const step = 60 / bpm;
      const raw = start + ((p.clientX - e.clientX) / width) * size;
      const adjusted = p.shiftKey ? offset + step * Math.round((raw - offset) / step) : raw;
      const t = clamp(ms(adjusted), origin, Math.min(origin + size, duration - 0.001));
      pin.style.left = ratio(t) * 100 + '%';
      control('start').value = String(ms(t));
      seek(t);
      tell('Release to set ' + clock(t, true) + '. Hold Shift to snap to a beat.');
    };
    pin.onlostpointercapture = () => {
      pin.onpointerup = pin.onpointermove = pin.onlostpointercapture = null;
      render();
      seek(from);
    };
    pin.onpointerup = (p) => {
      if (p.pointerId !== e.pointerId) return;
      pin.onpointerup = pin.onpointermove = pin.onlostpointercapture = null;
      if (which === selected) {
        const t = Number(control('start').value);
        render();
        safe(() => timing(t));
      }
    };
  };
  button('audition').onclick = () => {
    if (loop) {
      loop = undefined;
      audio.pause();
      syncButtons();
      return;
    }
    const l = current(),
      t = l?.time;
    if (t === undefined) return;
    const start = Math.max(0, t - 1);
    seek(start);
    loop = { start, end: Math.min(duration, t + Math.max(2, (l.accent?.duration ?? 0) + 0.5)) };
    play();
    syncButtons();
  };
  button('apply').onclick = () =>
    safe(() => {
      apply(draft);
      applied = true;
      dialog.close();
    });
  const leave = () => {
    if (JSON.stringify(draft.lyrics) === initialState || confirm('Discard the lyric edits in this draft?'))
      dialog.close();
  };
  button('close').onclick = leave;
  const handlers = new AbortController();
  dialog.addEventListener(
    'cancel',
    (e) => {
      e.preventDefault();
      if (!importer.hidden) importing(false);
      else leave();
    },
    { signal: handlers.signal },
  );
  dialog.addEventListener(
    'keydown',
    (e) => {
      if (!importer.hidden || (e.target as HTMLElement).matches('textarea, input, select')) return;
      const k = e.key.toLowerCase();
      if (k === 'arrowdown' || k === 'arrowup') {
        e.preventDefault();
        const ids = matches();
        const next = ids[ids.indexOf(selected) + (k === 'arrowdown' ? 1 : -1)];
        if (next !== undefined) select(next);
        return;
      }
      if (k === ' ' || k === 't') {
        e.preventDefault();
        if (!e.repeat) {
          if (k === ' ') toggle();
          else safe(tap);
        }
      } else if ((e.ctrlKey || e.metaKey) && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) travel(future, past);
        else travel(past, future);
      }
    },
    { signal: handlers.signal },
  );
  const observer = new ResizeObserver(() => wave());
  observer.observe($('wave'));
  dialog.addEventListener(
    'close',
    () => {
      handlers.abort();
      request?.abort();
      observer.disconnect();
      document.body.classList.remove('ly-open');
      dialog.classList.remove('ly-dialog');
      if (!wasPlaying && audio.playing) audio.pause();
      audio.seek(applied ? (at / duration) * audio.duration : start);
      if (wasPlaying && !audio.playing) void audio.play();
      close();
    },
    { once: true },
  );
  dialog.showModal();
  render(true);
  tell();
  const tick = (now: number) => {
    at = time();
    if (
      loop &&
      (at >= loop.end - 0.01 || at < loop.start - 0.25 || (!audio.playing && at >= duration - 0.05))
    ) {
      seek(loop.start, false);
      if (!audio.playing) play();
    }
    if (now - last < 30) return;
    last = now;
    if (at < left || at > left + span) reposition();
    const lines = (compare ? base : draft).lyrics ?? [];
    const i = lyricAt(lines, at),
      l = lines[i];
    const words = l && at - l.time! < Math.max(5, l.accent?.duration ?? 0) ? l.text : '';
    if ($('subtitle').textContent !== words) $('subtitle').textContent = words;
    const playing = audio.playing;
    const active = compare ? -1 : i;
    if (stamp !== active || lastRow !== draft.lyrics) {
      $('lines').querySelector('.now')?.classList.remove('now');
      $('lines').querySelector(`[data-ly="${active}"]`)?.classList.add('now');
      stamp = active;
      lastRow = draft.lyrics;
    }
    if (playing !== running || muted !== audio.muted) {
      running = playing;
      muted = audio.muted;
      syncButtons();
    }
    $('time').textContent = clock(at, true);
    $<HTMLInputElement>('seek').value = String(at);
    $('playhead').style.left = clamp(ratio(at)) * 100 + '%';
  };
  let running = audio.playing,
    muted = audio.muted,
    lastRow: LyricLine[] | undefined;
  return (now: number) => {
    tick(now);
    const show = compare ? base : draft;
    return {
      show,
      at,
      index: cueAt(show.cues, at),
      fixture: -1,
      camera: control('camera').value,
      running: audio.playing,
      balancedPreview: true,
      followMusic: true,
    };
  };
}
