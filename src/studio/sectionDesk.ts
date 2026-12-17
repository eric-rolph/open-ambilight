import { sectionPixelSurfaces, sectionPixelEligibility } from './sectionPixels';
import { scoreLabel, directionSource } from './scoreOrigin';
import type { Show } from './model';
import { inventory } from './equipment';
import { callNumber } from './callNumbers';
import { isLauncher } from './audio';
import { localRequest } from './directorRequest';
import { connectionLabel } from './modelConnection';
import { styles, builtIn, chapters } from './score';
import {
  assignSuggestions,
  resumeSections,
  groupSections,
  inferMoment,
  readSectionStyles,
  sectionData,
  sectionMusic,
  sectionContext,
  sectionLimit,
  suggestedStyle,
  type Passage,
  type Treatment,
  type SectionRow,
} from './sectionScore';
import type { SongMap } from './songScan';
import { clock, esc, opts, icon } from './ui';
import './sectionDesk.css';

type Context = {
  base: Show;
  map?: SongMap;
  parts?: Passage[];
  index: number;
  brief: string;
  cad?: boolean;
  current(): boolean;
  stage(parts: Passage[], cue: number): void;
  compare?(parts: Passage[], row: SectionRow): void;
};

export function openSectionDesk(ctx: Context) {
  const show = ctx.base,
    music = sectionMusic(show, ctx.map);
  const rig = inventory(show.fixtures);
  const surfaces = sectionPixelSurfaces(show);
  const reasons = show.cues.map((c) => sectionPixelEligibility(c, surfaces));
  const auto = () =>
    resumeSections(show, groupSections(music?.moments ?? show.cues.map(inferMoment), show.duration));
  let parts = ctx.parts ? structuredClone(ctx.parts) : auto();
  let rows = sectionData(show, parts, music);
  let index = Math.max(
    0,
    rows.findIndex((r) => r.first <= ctx.index && ctx.index < r.end),
  );
  let pending: AbortController | undefined;
  const launcher = isLauncher();
  const view = document.createElement('dialog');
  view.id = 'section-desk';
  view.setAttribute('aria-labelledby', 'ss-title');
  view.innerHTML = `<header><div><h2 id="ss-title">Score by section</h2>
    <small>${music?.study ? '4 stems' : music ? 'Music analysis' : 'Estimated from cue names and levels'} · ${show.cues.length} cues · ${rig.enabled.length} active fixtures${ctx.cad ? ' in rehearsal' : ''}</small></div>
    <button id="ss-close" aria-label="Close without using this score">${icon('X', 18)}</button></header>
    <div class="ss-content">
      <div class="ss-intro">
        <p>Keep preserves the current lighting. Choosing a style pins it so another suggestion leaves it in place.</p>
        <div class="ss-tools">
          <button id="ss-fill" title="Suggest styles locally from music and cue structure">${icon('Sparkles', 15)} Suggest styles</button>
          <button id="ss-keep" title="Clear all draft styles and pins">Keep all</button><button id="ss-reset">Reset</button>
        </div>
      </div>
      ${launcher ? `<div class="ss-ai"><label for="ss-brief">Direct with AI</label><small>${esc(connectionLabel())} receives this brief, timing, section labels, musical features and equipment counts.</small><div><textarea id="ss-brief" maxlength="1200" rows="2" placeholder="Warm acoustic opening, industrial drops and a rainbow finale"></textarea><button id="ss-ask">Draft with AI</button></div></div>` : ''}
      <div role="group" id="ss-strip" aria-label="Sections by duration"></div>
      <div class="ss-grid">
        <div id="ss-parts" role="group" aria-label="Choose a section"></div>
        <section class="ss-edit">
          <h3 id="ss-name"></h3><div id="ss-time"></div>
          <div id="ss-meters"></div>
          <div id="ss-prior" hidden><small id="ss-history"></small><button id="ss-reuse">Reuse style</button></div>
          <label for="ss-style">Lighting style <span id="ss-author"></span></label><select id="ss-style"></select>
          <div class="ss-options">
            <label><input id="ss-pin" type="checkbox"> Pin for suggestions</label>
            <label><input id="ss-pixels" type="checkbox" aria-describedby="ss-coverage"> Match LEDs</label>
          </div>
          <small id="ss-coverage"></small>
          <label for="ss-end">Through cue</label><select id="ss-end"></select>
          <div class="ss-tools"><button id="ss-split">Split here</button><button id="ss-merge">Join next</button></div>
          <p id="ss-explain"></p>
        </section>
      </div>
    </div>
    <footer><div id="ss-status" role="status"></div><div class="ss-tools">
      ${ctx.compare ? '<button id="ss-compare">Compare stage</button>' : ''}
      <button id="ss-stage">${ctx.cad ? 'Use in revision' : ctx.parts ? 'Update preview' : 'Add to preview'}</button>
    </div></footer>`;
  document.body.append(view);
  const get = <T extends HTMLElement = HTMLElement>(id: string) => view.querySelector<T>('#ss-' + id)!;
  const button = (id: string) => get<HTMLButtonElement>(id);
  const brief = get<HTMLTextAreaElement>('brief');
  const style = get<HTMLSelectElement>('style'),
    end = get<HTMLSelectElement>('end');
  const pin = get<HTMLInputElement>('pin'),
    pixels = get<HTMLInputElement>('pixels');
  const list = get('parts'),
    strip = get('strip');
  view.onkeydown = (e) => e.stopPropagation();
  view.onclose = () => {
    cancel();
    view.remove();
  };
  button('close').onclick = () => view.close();
  const guard = () => {
    if (!view.open || !ctx.current())
      throw Error('The working draft changed. Close this window and reopen Score by section.');
  };
  const span = (r: SectionRow) => {
    const first = callNumber(show.cues[r.first], r.first),
      last = callNumber(show.cues[r.end - 1], r.end - 1);
    return first === last ? 'Cue ' + first : 'Cues ' + first + '–' + last;
  };
  function notify(message: string, error = false) {
    get('status').textContent = message;
    get('status').classList.toggle('ss-error', error);
  }
  function failure(e: unknown) {
    notify(e instanceof Error ? e.message : 'Unable to score these sections.', true);
  }
  function cancel() {
    pending?.abort();
    pending = undefined;
    if (launcher) button('ask').textContent = 'Draft with AI';
  }
  function count() {
    const n = rows.reduce((n, r, i) => n + (parts[i].style === 'keep' ? 0 : r.end - r.first - r.locked), 0);
    button('stage').disabled = !!pending || !n;
    if (ctx.compare) button('compare').disabled = !!pending || !n;
    return n ? n + ' of ' + show.cues.length + ' cues selected' : 'Choose a style or try Suggest styles.';
  }
  const colors = (s: Treatment, r: SectionRow) => {
    if (s === 'keep') return '#444552';
    const sw = builtIn(s).looks[chapters.indexOf(r.scenes[0])].colors;
    return 'linear-gradient(110deg,' + sw.join(',') + ')';
  };
  function draw(message = '', scroll = false) {
    rows = sectionData(show, parts, music);
    const prev = list.scrollTop;
    list.replaceChildren();
    strip.replaceChildren();
    rows.forEach((row, i) => {
      if (row.editable === undefined) parts[i] = { end: row.end, style: 'keep' };
      const s = parts[i].style;
      const label =
        (s === 'keep' ? (row.editable === undefined ? 'Locked' : 'Keep') : styles[s].split(' · ')[0]) +
        (parts[i].pinned ? ' · Pinned' : '');
      const hue = colors(s, row);
      for (const host of [list, strip]) {
        const b = document.createElement('button');
        const title = i + 1 + ' · ' + row.title + ' · ' + span(row) + ' · ' + label;
        b.type = 'button';
        b.title = title;
        b.setAttribute('aria-label', title);
        b.setAttribute('aria-pressed', String(index === i));
        if (host === list)
          b.innerHTML =
            '<i style="background:' +
            hue +
            '"></i><span><b>' +
            esc(row.title) +
            '</b><small>' +
            clock(row.from, true) +
            ' · ' +
            esc(span(row)) +
            '</small></span><strong>' +
            esc(label) +
            '</strong>';
        else {
          b.style.flexGrow = String(row.to - row.from);
          b.style.background = hue;
        }
        b.onclick = () => {
          index = i;
          draw('', true);
          (host.children[i] as HTMLElement).focus({ preventScroll: true });
        };
        host.append(b);
      }
    });
    list.scrollTop = prev;
    const row = rows[index];
    if (scroll) {
      const b = list.children[index] as HTMLElement;
      const y = b.getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (y < 0 || y + b.offsetHeight > list.clientHeight)
        list.scrollTop += y - list.clientHeight / 2 + b.offsetHeight / 2;
    }
    get('name').textContent = row.title;
    get('time').textContent =
      span(row) +
      ' · ' +
      clock(row.from, true) +
      ' – ' +
      clock(row.to, true) +
      (row.locked ? ' · ' + row.locked + ' locked' : '');
    const meters = row.stems ?? (music ? [row.energy, row.bass] : [row.energy]);
    const labels = row.stems
      ? ['Drums', 'Bass', 'Vocals', 'Other']
      : music
        ? ['Energy', 'Bass']
        : ['Cue level'];
    get('meters').innerHTML = meters
      .map(
        (n, i) =>
          '<div><span>' +
          labels[i] +
          '</span><meter min="0" max="100" value="' +
          n +
          '" aria-label="Peak ' +
          labels[i] +
          '"></meter><span>' +
          n +
          '%</span></div>',
      )
      .join('');
    style.innerHTML = opts({ keep: 'Keep current lighting', ...styles }, parts[index].style);
    style.disabled = row.editable === undefined;
    const part = parts[index];
    get('author').textContent = part.style === 'keep' ? '' : directionSource[part.author ?? 'operator'];
    pin.checked = !!part.pinned;
    pin.disabled = style.disabled;
    const prior = show.cues.slice(row.first, row.end).map((c) => c.scoreOrigin);
    const prevStyle = prior[0]?.style;
    const uniform = prevStyle && prior.every((o) => o?.style === prevStyle);
    get('prior').hidden = !prior.some(Boolean);
    get('history').textContent = uniform
      ? 'Last score · ' + scoreLabel(prior[0])
      : 'Mixed history · Inspect each cue in Programming sources.';
    const reuse = button('reuse');
    reuse.hidden = !uniform;
    reuse.disabled = style.disabled;
    reuse.onclick = () => {
      if (uniform) choose(prevStyle);
    };
    const range = reasons.slice(row.first, row.end);
    const eligible = range.filter((r) => !r).length;
    const summary = [...new Set(range.filter(Boolean))].map(
      (r) => r + ' × ' + range.filter((t) => r === t).length,
    );
    pixels.disabled = part.style === 'keep' || !eligible;
    pixels.checked = !!part.pixels;
    get('coverage').textContent = [
      eligible ? eligible + ' of ' + range.length + ' cues open for LED tracks' : '',
      ...summary,
    ]
      .filter(Boolean)
      .join(' · ');
    const next = parts[index + 1];
    const stop = next ? next.end - 1 : show.cues.length;
    end.replaceChildren(
      ...show.cues
        .slice(row.first, stop)
        .map(
          (cue, i) => new Option(callNumber(cue, row.first + i) + ' · ' + cue.name, '' + (row.first + i + 1)),
        ),
    );
    end.value = String(row.end);
    end.disabled = button('merge').disabled = !next || !!next.pinned;
    button('split').disabled = parts.length >= sectionLimit || row.end - row.first < 2;
    const mid = Math.floor((row.first + row.end) / 2);
    button('split').textContent =
      row.end - row.first > 1 ? 'Split after ' + callNumber(show.cues[mid - 1], mid - 1) : 'Split';
    get('explain').textContent =
      (row.stems ? 'Stem peaks' : music ? 'Analyzed peaks' : 'Estimated level') +
      (row.hits === undefined ? '' : ' · ' + row.hits + ' attacks') +
      '. ' +
      (parts.length >= sectionLimit ? 'Join two sections before splitting. ' : '') +
      (next?.pinned ? 'Unpin the next section to move this boundary.' : 'Join keeps the first style.');
    const total = count();
    notify(message ? message + ' · ' + total : pending ? 'Drafting section styles…' : total);
  }

  function update(change: () => void, message = '') {
    cancel();
    change();
    draw(message, true);
  }
  function choose(style: Treatment) {
    update(() => {
      const { end, pixels } = parts[index];
      parts[index] = { end, style, pinned: true, ...(pixels && style !== 'keep' ? { pixels } : {}) };
    });
  }
  style.onchange = () => choose(style.value as Treatment);
  pin.onchange = () =>
    update(() => {
      if (pin.checked) parts[index].pinned = true;
      else delete parts[index].pinned;
    });
  pixels.onchange = () =>
    update(() => {
      if (pixels.checked) parts[index].pixels = true;
      else delete parts[index].pixels;
    });
  end.onchange = () =>
    update(() => {
      parts[index].end = Number(end.value);
    });
  button('split').onclick = () =>
    update(() => {
      const row = rows[index];
      parts.splice(index, 0, { ...parts[index], end: Math.floor((row.first + row.end) / 2) });
    });
  button('merge').onclick = () =>
    update(() => {
      parts[index].end = parts.splice(index + 1, 1)[0].end;
    });
  button('reset').onclick = () =>
    update(() => {
      parts = ctx.parts ? structuredClone(ctx.parts) : auto();
      index = 0;
    });
  button('fill').onclick = () =>
    update(() => {
      let drops = 0;
      parts = assignSuggestions(
        parts,
        rows.map((row) => {
          const suggestion = suggestedStyle(row, drops);
          if (row.scenes.includes('drop')) drops++;
          return suggestion;
        }),
        'local',
      );
    }, 'Local suggestions');
  button('keep').onclick = () =>
    update(() => {
      parts = parts.map(({ end }) => ({ end, style: 'keep' }));
    }, 'Draft pins cleared');
  if (launcher) {
    brief.value = ctx.brief.slice(0, 1200);
    brief.oninput = () => {
      cancel();
      notify(count());
    };
    button('ask').onclick = async () => {
      if (pending) {
        cancel();
        notify(count());
        return;
      }
      if (!brief.value.trim()) {
        brief.focus();
        notify('Describe the lighting arc first.', true);
        return;
      }
      const task = new AbortController();
      try {
        guard();
        pending = task;
        count();
        button('ask').textContent = 'Cancel';
        notify('Drafting section styles…');
        const reply = await localRequest(
          'direct',
          { task: 'plan', brief: brief.value.trim(), context: sectionContext(show, parts, music) },
          task.signal,
        );
        if (task.signal.aborted) return;
        guard();
        const picks = readSectionStyles(reply, parts.length);
        update(() => {
          parts = assignSuggestions(parts, picks, 'model');
        }, 'AI suggestions');
      } catch (e) {
        if (task.signal.aborted) return;
        cancel();
        count();
        failure(e);
      }
    };
  }
  function review(compare = false) {
    if (pending) return;
    try {
      guard();
      const clean = structuredClone(parts);
      if (compare) ctx.compare!(clean, rows[index]);
      else {
        const firstEdit = rows.find((row, i) => clean[i].style !== 'keep' && row.editable !== undefined);
        const target = clean[index].style === 'keep' ? firstEdit : rows[index];
        if (target?.editable === undefined) throw Error('Choose a style for an editable section.');
        ctx.stage(clean, target.editable);
        view.close();
      }
    } catch (e) {
      failure(e);
    }
  }
  button('stage').onclick = () => review();
  if (ctx.compare) button('compare').onclick = () => review(true);
  view.showModal();
  draw('', true);
}
