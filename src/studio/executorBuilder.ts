import { byId, clock, esc, dialog, icon, open, opts, pad } from './ui';
import { clamp, cueAt, type Show } from './model';
import { visibleColors } from './arcColor';
import { generatePage, replacePage, deskStyles, type DeskStyle } from './executorDesign';
import { type Executor, type TakeEvent, modes } from './executors';
import { designSongPage } from './songPlaybacks';

export type PagePreview = () => {
  show: Show;
  at: number;
  running: boolean;
  index: number;
  executor?: number;
  replayTake: boolean;
};

function ribbon(s: Show, x: Executor, events: TakeEvent[]) {
  const starts = events.filter((e) => e.executor === x.id);
  let on: number | undefined;
  const beats = (x.steps.length * x.beat * 60) / s.bpm,
    spans: string[] = [];
  function finish(end: number) {
    if (on === undefined) return;
    if (x.mode === 'once') end = Math.min(end, on + beats);
    const left = (on * 100) / s.duration;
    const width = Math.min(100 - left, Math.max(1.4, ((end - on) * 100) / s.duration));
    spans.push(`<i style="left:${left}%;width:${width}%"></i>`);
    on = undefined;
  }
  for (const e of starts) {
    if (e.action === 'go' || e.action === 'bump' || e.action === 'swop' || e.action === 'temp') {
      finish(e.at);
      on = e.at;
    }
    if (e.action === 'off' || e.action === 'release') finish(e.at);
  }
  finish(s.duration);
  return spans.join('');
}
export function openBuilder(
  s: Show,
  page: number,
  save: (next: Show) => void,
  time: () => number,
  audition: (preview: PagePreview) => void,
) {
  const existing = s.executors?.filter((x) => Math.ceil(x.slot / 8) === page) ?? [];
  const linked = s.take?.filter((e) => existing.some((x) => x.id === e.executor)).length ?? 0;
  open(
    'Design page ' + page,
    `<div id="pb-builder">
  <label>Source<select aria-label="Playback style" id="pb-style">${opts({ song: 'This song · Cues + performance', ...deskStyles }, 'song')}</select></label>
  <p id="pb-intent"></p><div id="pb-warning"></div>
  <div class="pe-tools"><button class="box" id="pb-mix">${icon('ListMusic')}Full take</button><output id="pb-position"></output><button id="pb-sync" class="box">Follow</button></div>
  <input id="pb-scrub" type="range" min="0" max="${s.duration}" step=".01" aria-label="Audition time">
  <div id="pb-plan"></div>
  <p>Click a playback to audition it. Use the slider to inspect a moment or Follow to return to the music. Saving stops running playbacks.</p>
  <div id="pb-problem" role="alert"></div>
  <button class="primary" id="pb-apply">${icon('Check')}Build page ${page}</button>
 </div>`,
  );
  dialog.classList.add('playback-editor');
  const style = byId<HTMLSelectElement>('pb-style'),
    scrub = byId<HTMLInputElement>('pb-scrub'),
    all = byId<HTMLButtonElement>('pb-mix'),
    apply = byId<HTMLButtonElement>('pb-apply');
  const plan = byId('pb-plan'),
    sync = byId('pb-sync'),
    message = byId('pb-problem');
  let next = s,
    solo: number | undefined,
    at: number | undefined,
    take = false;
  function focus(id?: number) {
    solo = id;
    for (const el of plan.querySelectorAll('button'))
      el.setAttribute('aria-pressed', String(solo === Number(el.dataset.pick)));
    all.classList.toggle('active', !solo);
  }
  function select() {
    const song = style.value === 'song';
    message.textContent = '';
    apply.disabled = true;
    try {
      const draft = song ? designSongPage(s, page) : undefined;
      const xs = draft?.executors ?? generatePage(s, style.value as DeskStyle, page);
      const temp = replacePage(s, xs);
      next = draft ? { ...temp, take: draft.take } : temp;
      take = !!draft;
      all.hidden = !draft;
      byId('pb-intent').textContent = draft
        ? draft.summary
        : 'Eight independent looks mapped to the active rig. Choose a row to preview the look over your cue.';
      const discard = draft ? (s.take?.length ?? 0) : linked;
      byId('pb-warning').textContent = [
        existing.length ? 'Replace ' + existing.length + ' playbacks on page ' + page + '.' : '',
        discard
          ? draft
            ? 'Replace the entire take (' + discard + ' actions).'
            : 'Remove ' + discard + ' actions linked to these slots.'
          : '',
        'Undo restores the previous version.',
      ]
        .filter(Boolean)
        .join(' ');
      plan.classList.toggle('pb-song', take);
      plan.innerHTML = xs
        .map((x) => {
          const first = x.steps[0];
          const colors = visibleColors(first, first.layers.find((l) => l.enabled) ?? first.layers[0]);
          return `<button type="button" data-pick="${x.slot}" style="--ink:${colors[1]};--a:${colors[0]};--b:${colors[2]}">
       <small>${pad(x.slot)}</small><b>${esc(x.name)}</b>${draft ? `<span>${ribbon(s, x, draft.take)}</span>` : `<em>${modes[x.mode]}</em>`}
    </button>`;
        })
        .join('');
      focus(take ? undefined : xs[0].slot);
      apply.disabled = false;
    } catch (e) {
      message.textContent = e instanceof Error ? e.message : String(e);
      plan.innerHTML = '';
      byId('pb-intent').textContent = '';
      byId('pb-warning').textContent = '';
      next = s;
      solo = undefined;
      take = false;
    }
  }
  plan.onclick = (e) => {
    const pick = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]');
    if (pick) focus(Number(pick.dataset.pick));
  };
  all.onclick = () => focus();
  sync.onclick = () => {
    at = undefined;
  };
  scrub.oninput = () => {
    at = scrub.valueAsNumber;
  };
  style.onchange = select;
  select();
  apply.onclick = () => {
    try {
      save(next);
      dialog.close();
    } catch (e) {
      message.textContent = e instanceof Error ? e.message : String(e);
    }
  };
  let last = -Infinity;
  audition(() => {
    const t = clamp(at ?? time(), 0, s.duration);
    if (Math.abs(t - last) > 0.03 || (at !== undefined && last !== t)) {
      last = t;
      if (at === undefined) scrub.value = String(t);
      scrub.style.setProperty('--pct', (t * 100) / s.duration + '%');
      plan.style.setProperty('--at', (t * 100) / s.duration + '%');
      byId('pb-position').textContent = clock(t, true);
    }
    sync.classList.toggle('active', at === undefined);
    return {
      show: next,
      at: t,
      running: at === undefined,
      index: cueAt(next.cues, t),
      executor: solo,
      replayTake: take && !solo,
    };
  });
}
