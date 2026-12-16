import type { Show, VideoCall } from './model';
import { dialog, icon, clock, esc, pad, cueColor } from './ui';
import { isLauncher } from './audio';
import { connectionLabel } from './modelConnection';
import { callFor, videoKey, withCalls, visualTags, type Composition, type VideoColumn } from './resolume';
import { draftVideo } from './videoDraft';
import { videoCallsCsv } from './exchange';
import './resolume.css';

type Save = (name: string, data: BlobPart, mime?: string) => void;
export function videoReview(
  body: HTMLElement,
  show: Show,
  file: Composition,
  filename: string,
  back: () => void,
  apply: (show: Show) => void,
  save: Save,
  notify: (message?: string, error?: boolean) => void,
) {
  const { cues } = show;
  let deck = file.decks[file.active].columns.length
    ? file.decks[file.active]
    : file.decks.find((d) => d.columns.length)!;
  let selected = 0,
    bank = 0,
    page = 0,
    job: AbortController | undefined;
  const original = cues.map((c) => c.videoCall);
  let calls = original.slice(),
    pinned = new Set<number>(original.flatMap((v, i) => (v ? [i] : []))),
    labels = new Map<string, string>();
  const history: { calls: typeof calls; labels: typeof labels; pinned: typeof pinned }[] = [];
  const generated = new Map<number, string>();
  const book = () => {
    history.push({ calls: calls.slice(), labels: new Map(labels), pinned: new Set(pinned) });
    if (history.length > 40) history.shift();
  };
  const root = document.createElement('div');
  root.className = 'vj-review';
  body.replaceChildren(root);
  const el = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>('#vj-' + key)!;
  const field = (k: string) => el<HTMLInputElement>(k);
  const button = (k: string) => el<HTMLButtonElement>(k);
  const option = (s: string, v: string | number) => `<option value="${v}">${esc(s)}</option>`;
  const batch = 32;
  root.innerHTML = `<div class="vj-head"><button id="vj-back">${icon('ArrowLeft', 14)} All formats</button><small>${esc(file.software)} · ${file.decks.length} deck${file.decks.length === 1 ? '' : 's'}</small></div>
   <div class="vj-head"><strong>${esc(file.title)}</strong><label>Deck <select id="vj-deck">${file.decks.map((d, i) => `<option value="${i}" ${d.columns.length ? '' : 'disabled'}>${i + 1} · ${esc(d.name)}${d.columns.length ? '' : ' · empty'}</option>`).join('')}</select></label></div>
   <div class="vj-panes"><div class="vj-deck">
    <div class="vj-head"><b id="vj-inventory"></b><select aria-label="Column bank" id="vj-bank"></select></div>
    <div id="vj-columns" class="vj-scroll"></div></div>
    <div class="vj-list"><div class="vj-head"><b>Lighting cues</b><select aria-label="Cue page" id="vj-page"></select></div>
    <div id="vj-cues" class="vj-scroll"></div></div></div>
    <div class="vj-head"><span id="vj-active"></span><div class="fe-actions">
    <button id="vj-hold" class="box">Hold</button><button id="vj-pin" class="box"></button>
    <button id="vj-lockpage" class="box"></button><button id="vj-undo" class="box" aria-label="Undo last draft edit">${icon('Undo2', 15)} Undo</button></div></div>
    <p>Choose a cue, then a column to make a VJ call. Hold keeps the picture running. Existing calls and manual picks lock for this edit. No playback commands are sent.</p>
    <div class="vj-plan">
    <div class="vj-head"><label>Pacing <select id="vj-pace"><option value="phrase">4 bars</option><option value="sparse">8 bars</option><option value="fast">1 bar</option><option value="exact">Raw AI choices</option></select></label>
    <div class="fe-actions"><button id="vj-order">In order</button><button class="box" id="vj-score">Match to music</button>
    <button class="box" id="vj-ai">${icon('Sparkles', 14)} AI direction</button></div></div>
    <div id="vj-prompt" hidden><textarea id="vj-brief" maxlength="1600" rows="2" placeholder="Keep the intro cool. Use column 6 on drops. Fade into deep space for the outro." aria-label="Video direction"></textarea>
    <div class="vj-head"><p>${isLauncher() ? esc(connectionLabel()) + ' · Sends your brief, selected tag words, clip counts and cue measurements.' : 'Open the Windows launcher to use a model. Music matching runs here without a server.'}</p><button id="vj-ask" class="primary" ${isLauncher() ? '' : 'disabled'}>Draft calls</button></div></div>
    <p id="vj-feedback" role="status">Drafts affect unlocked cues on this page using this column bank. Accents can interrupt a hold.</p>
    </div>
    <div class="vj-head vj-commit"><span id="vj-count"></span><div class="fe-actions"><button id="vj-copy" class="box" ${file.planningOnly ? 'hidden' : ''}>Save AVC copy</button><button id="vj-csv" class="box">Call sheet</button><button class="primary" id="vj-apply">Apply calls</button></div></div>
    <p>${file.planningOnly ? 'This planning deck has no media. Used labels travel with your calls.' : 'Save label and generator edits to an AVC copy before applying. The copy contains no Studio cues.'} Apply calls, then save a production ZIP for recovery.</p>`;
  const report = (t: string, error = false) => {
    el('feedback').textContent = t;
    el('feedback').classList.toggle('fe-error', error);
  };
  const stop = () => {
    job?.abort();
    job = undefined;
    button('ask').textContent = 'Draft calls';
  };
  const observer = new MutationObserver(() => {
    if (!root.isConnected) {
      stop();
      observer.disconnect();
    }
  });
  observer.observe(body, { childList: true });
  dialog.addEventListener(
    'close',
    () => {
      stop();
      observer.disconnect();
    },
    { once: true },
  );
  function edit() {
    stop();
    notify();
    book();
    generated.clear();
    report('Draft updated. Review the cue calls before applying.');
  }
  function safe(fn: () => void) {
    try {
      fn();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Check the video selection.', true);
    }
  }
  const label = (c: VideoColumn) => labels.get(videoKey(deck, c)) ?? (c.name || 'Column ' + c.number);
  const palette = () => deck.columns.slice(bank * batch, (bank + 1) * batch);
  const windowRows = () => cues.slice(page * batch, (page + 1) * batch).map((_, i) => i + page * batch);
  const pageChoices = (len: number) =>
    Array.from({ length: Math.ceil(len / batch) }, (_, i) =>
      option(i * batch + 1 + '–' + Math.min(len, (i + 1) * batch), i),
    ).join('');
  field('deck').value = String(file.decks.indexOf(deck));
  field('page').innerHTML = pageChoices(cues.length);
  const deckNav = () => {
    field('bank').innerHTML = pageChoices(deck.columns.length);
    field('bank').value = String(bank);
    el('inventory').textContent =
      deck.columns.length +
      (file.planningOnly
        ? ' directions'
        : ' columns · ' + deck.columns.reduce((n, c) => n + c.clips.length, 0) + ' clips');
  };
  function rows() {
    const code = (v: VideoCall | undefined) => {
      if (!v) return 'Hold';
      if (v.compositionId !== file.id || v.deckId !== deck.id) return v.deck + ' / ' + v.column;
      const c = deck.columns.find((c) => c.id === v.columnId);
      return !c
        ? 'Missing · ' + v.column
        : (v.column !== c.number ? 'Moved · ' : label(c) !== v.label ? 'Renamed · ' : '') +
            pad(v.column) +
            ' ' +
            v.label;
    };
    const box = el('cues'),
      top = box.scrollTop;
    box.innerHTML = windowRows()
      .map(
        (
          i,
        ) => `<button type="button" class="vj-cue" data-q="${i}" aria-pressed="${selected === i}" style="--cue:${cueColor(cues[i])}">
      <small>${pad(i + 1)}<br>${clock(cues[i].time)}</small><span><b>${esc(cues[i].name)}</b><small>${esc(code(calls[i]))}</small></span>${pinned.has(i) ? icon('LockKeyhole', 13) : generated.has(i) ? `<small title="${esc(generated.get(i))}">${esc(generated.get(i))}</small>` : ''}</button>`,
      )
      .join('');
    box.scrollTop = top;
    box.querySelectorAll<HTMLButtonElement>('button[data-q]').forEach(
      (b) =>
        (b.onclick = () => {
          selected = Number(b.dataset.q);
          refresh();
          el('cues').querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
        }),
    );
  }
  function refresh() {
    const box = el('columns'),
      top = box.scrollTop;
    const match = calls[selected];
    box.innerHTML = palette()
      .map((c) => {
        const tags = visualTags(c, label(c), labels);
        return `<div class="vj-unit"><button data-col="${c.number}" aria-label="Assign column ${c.number}" aria-pressed="${match?.compositionId === file.id && match.deckId === deck.id && match.columnId === c.id}">
        <b>${pad(c.number)}</b><span><strong>${esc(label(c))}</strong><small>${esc(tags.join(' · ')) || 'No visual tags'}</small></span><small>${file.planningOnly ? '' : c.clips.length + (c.clips.length === 1 ? ' clip' : ' clips')}</small></button>
        <details><summary>${file.planningOnly ? 'Edit direction' : 'Label & layers'}</summary>
        <input data-label="${c.number}" value="${esc(labels.get(videoKey(deck, c)) ?? c.name)}" placeholder="Column ${c.number}" maxlength="256" aria-label="Rename column ${c.number}" ${file.planningOnly || c.fields.length ? '' : 'disabled'}>
        ${!file.planningOnly && !c.fields.length ? '<p>Missing or inconsistent source name. Label is read-only.</p>' : ''}
        ${c.clips
          .map((clip) => {
            const controls = clip.controls;
            if (!controls?.length) return `<p>L${clip.layer} · ${esc(clip.name)}</p>`;
            return `<div class="vj-layer"><b>Layer ${clip.layer}</b>${controls
              .map((f) => {
                const numeric = f.min !== undefined;
                const caption = f.name + (numeric ? ' (' + f.min + '–' + f.max + ')' : '');
                return `<label>${esc(caption)}<input data-clip="${esc(f.key)}" data-parent="${c.number}" aria-label="Column ${c.number}, layer ${clip.layer} · ${esc(f.name)}" ${numeric ? 'type="number" min="' + f.min + '" max="' + f.max + '" step="any"' : 'maxlength="256"'} value="${esc(labels.get(f.key) ?? f.value)}"></label>`;
              })
              .join('')}</div>`;
          })
          .join('')}</details></div>`;
      })
      .join('');
    box.scrollTop = top;
    for (const b of box.querySelectorAll<HTMLButtonElement>('[data-col]'))
      b.onclick = () => {
        const col = deck.columns.find((c) => c.number === +b.dataset.col!)!;
        edit();
        calls[selected] = callFor(file, deck, col, labels);
        pinned.add(selected);
        refresh();
      };
    for (const field of box.querySelectorAll<HTMLInputElement>('[data-clip]'))
      field.onchange = () => {
        const column = deck.columns.find((x) => x.number === Number(field.dataset.parent))!;
        const key = field.dataset.clip!;
        const control = column.clips.flatMap((x) => x.controls ?? []).find((f) => f.key === key)!;
        const value = field.value;
        if (
          !value.trim() ||
          !field.checkValidity() ||
          (control.min === undefined
            ? /[\\/]/.test(value)
            : value.length > 32 || !/^-?\d+(?:\.\d+)?$/.test(value))
        ) {
          field.value = labels.get(key) ?? control.value;
          report(
            control.min === undefined
              ? 'Enter a clip name without a path.'
              : 'Enter a decimal within the displayed range.',
            true,
          );
          return;
        }
        edit();
        if (value === control.value) labels.delete(key);
        else labels.set(key, value);
        field.closest('.vj-unit')!.querySelector('span small')!.textContent =
          visualTags(column, label(column), labels).join(' · ') || 'No visual tags';
        counts();
      };
    for (const input of box.querySelectorAll<HTMLInputElement>('[data-label]'))
      input.onchange = () => {
        const col = deck.columns.find((c) => c.number === +input.dataset.label!)!;
        const key = videoKey(deck, col);
        if (!input.value.trim() && input.value !== col.name) {
          input.value = label(col);
          report('Enter a column label.', true);
          return;
        }
        edit();
        if (input.value === col.name) labels.delete(key);
        else labels.set(key, input.value);
        for (const [i, v] of calls.entries())
          if (v && v.compositionId === file.id && v.deckId === deck.id && v.columnId === col.id)
            calls[i] = callFor(file, deck, col, labels);
        const parent = input.closest('details')!;
        parent.parentElement!.querySelector('strong')!.textContent = label(col);
        parent.parentElement!.querySelector('span small')!.textContent =
          visualTags(col, label(col), labels).join(' · ') || 'No visual tags';
        rows();
        counts();
      };
    rows();
    counts();
  }
  function counts() {
    const delta = calls.filter((v, i) => JSON.stringify(v) !== JSON.stringify(original[i])).length;
    el('count').textContent = delta + ' cue changes · ' + labels.size + ' AVC edits';
    button('apply').disabled = !delta;
    button('undo').disabled = !history.length;
    button('lockpage').textContent = windowRows().some((i) => pinned.has(i)) ? 'Unlock page' : 'Lock page';
    button('pin').textContent = pinned.has(selected) ? 'Unlock' : 'Lock';
    el('active').textContent = 'Cue ' + pad(selected + 1) + ' · ' + cues[selected].name;
  }
  async function draft(ai: boolean) {
    if (job) {
      stop();
      report('Cancelled. Calls are unchanged.');
      return;
    }
    const indices = windowRows().filter((i) => !pinned.has(i));
    const controller = new AbortController();
    job = controller;
    if (ai) button('ask').textContent = 'Cancel';
    const pace = field('pace').value as Parameters<typeof draftVideo>[1];
    try {
      if (!indices.length) throw Error('Unlock at least one cue on this page.');
      report('Drafting a cue sequence…');
      const cols = palette();
      const preview = await draftVideo(
        { show, file, deck, palette: cols, labels, calls, indices },
        pace,
        ai ? field('brief').value : undefined,
        controller.signal,
      );
      if (job !== controller || !root.isConnected || !dialog.open) return;
      book();
      calls = preview.out;
      generated.clear();
      for (const [i, k] of indices.entries()) {
        generated.set(k, preview.model ? 'AI pick ' + (preview.model[i] || 'hold') : 'Music');
      }
      refresh();
      const takes = preview.numbers.filter(Boolean).length;
      report(
        `${takes} calls · ${indices.length - takes} holds. ${!ai ? 'Based on cue boundaries, chapter, color and visual tags.' : pace === 'exact' ? 'Raw AI choices.' : 'Cyan shows the paced draft. Gray shows the AI’s original picks.'}${labels.size && !file.planningOnly ? ' Save AVC edits separately.' : ''}`,
      );
    } catch (e) {
      if (!controller.signal.aborted) report(e instanceof Error ? e.message : 'Unable to draft calls.', true);
    } finally {
      if (job === controller) stop();
    }
  }
  button('ai').onclick = () => {
    el('prompt').hidden = !el('prompt').hidden;
  };
  button('ask').onclick = () => void draft(true);
  button('score').onclick = () => void draft(false);
  field('brief').oninput = field('pace').onchange = () => {
    if (job) {
      stop();
      report('Draft cancelled. Review the new direction.');
    }
  };
  button('order').onclick = () => {
    edit();
    const cols = palette();
    windowRows().forEach((i, j) => {
      if (!pinned.has(i) && cols[j]) calls[i] = callFor(file, deck, cols[j], labels);
    });
    refresh();
    report('Matched by page order. Locked and unmatched cues stay as they were.');
  };
  button('hold').onclick = () => {
    edit();
    calls[selected] = undefined;
    pinned.add(selected);
    refresh();
  };
  button('lockpage').onclick = () => {
    edit();
    const unlock = windowRows().some((i) => pinned.has(i));
    for (const i of windowRows()) {
      if (unlock) pinned.delete(i);
      else pinned.add(i);
    }
    refresh();
  };
  button('pin').onclick = () => {
    edit();
    if (!pinned.delete(selected)) pinned.add(selected);
    refresh();
  };
  button('undo').onclick = () => {
    const last = history.pop();
    if (!last) return;
    stop();
    calls = last.calls;
    labels = last.labels;
    pinned = last.pinned;
    generated.clear();
    refresh();
    report('Restored the previous draft.');
  };
  field('deck').onchange = () => {
    stop();
    deck = file.decks[+field('deck').value];
    bank = 0;
    deckNav();
    refresh();
    el('columns').scrollTop = 0;
  };
  field('bank').onchange = () => {
    stop();
    bank = +field('bank').value;
    refresh();
    el('columns').scrollTop = 0;
  };
  field('page').onchange = () => {
    stop();
    page = +field('page').value;
    selected = page * batch;
    refresh();
    el('cues').scrollTop = 0;
  };
  button('back').onclick = () => {
    stop();
    back();
  };
  button('apply').onclick = () => safe(() => apply(withCalls(show, calls)));
  button('csv').onclick = () =>
    safe(() =>
      save(show.name + ' - VJ calls.csv', videoCallsCsv(withCalls(show, calls)), 'text/csv;charset=utf-8'),
    );
  button('copy').onclick = () =>
    safe(() =>
      save(
        filename.replace(/\.avc$/i, '') + ' - Studio copy.avc',
        new Uint8Array(file.save(labels)),
        'application/xml',
      ),
    );
  deckNav();
  refresh();
}
