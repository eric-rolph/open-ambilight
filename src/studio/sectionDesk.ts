import { sectionPixelSurfaces, sectionPixelEligibility } from './sectionPixels';
import { Display } from '../walls/display';
import { looks, sceneAt } from '../walls/score';
import { projectWallFrame } from '../walls/demo';
import { projectWall } from './projectWall';
import { nightfallWall } from './wallCommands';
import { sectionScreen, wallLabel, wallMenu, wallSuggestion, wallWindow } from './sectionWall';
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
  jointSuggestions,
  suggestionScope,
  scorePassages,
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
  const screen = sectionScreen(show);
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
        <label class="ss-scope" for="ss-scope">Suggest for
          <select id="ss-scope">
            <option value="all">All unpinned sections</option>
            <option value="here">This section</option>
            <option value="like">Same section type</option>
            <option value="pick">Pick sections…</option>
          </select>
        </label>
        <div class="ss-tools">
          <label class="ss-link" ${screen.reason ? 'hidden' : ''}><input type="checkbox" id="ss-together"> Suggest video too</label>
          <button id="ss-fill" title="Suggest styles locally from music and cue structure">${icon('Sparkles', 15)} Suggest styles</button>
          <button id="ss-keep" title="Clear all draft styles and pins">Keep all</button><button id="ss-reset">Reset</button>
        </div>
      </div>
      <div id="ss-targets" role="group" aria-label="Include sections in suggestions" hidden></div>
      ${launcher ? `<div class="ss-ai"><label for="ss-brief">Direct with AI</label><small>${esc(connectionLabel())} receives this brief, timing, section labels, musical features and equipment counts.</small><div><textarea id="ss-brief" maxlength="1200" rows="2" placeholder="Warm acoustic opening, industrial drops and a rainbow finale"></textarea><button id="ss-ask">Draft with AI</button></div></div>` : ''}
      <div role="group" id="ss-strip" aria-label="Sections by duration"></div>
      <div class="ss-grid">
        <div id="ss-parts" role="group" aria-label="Choose a section"></div>
        <section class="ss-edit">
          <h3 id="ss-name"></h3><div id="ss-time"></div>
          <div id="ss-meters"></div>
          <div id="ss-prior" hidden><small id="ss-history"></small><button id="ss-reuse">Reuse style</button></div>
          <label for="ss-style">Lighting style <span id="ss-author"></span></label><select id="ss-style"></select>
          <div class="ss-film" ${screen.surface || parts.some((p) => p.wall) ? '' : 'hidden'}>
            <label for="ss-wall">Video wall <span id="ss-wall-author"></span></label>
            <select id="ss-wall" aria-describedby="ss-wall-hint"></select>
            <div class="ss-still"><canvas id="ss-image" width="400" height="200" aria-label="Video generator still, flashes muted"></canvas>
              <div><b id="ss-look"></b><small id="ss-wall-hint"></small></div>
            </div>
          </div>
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
  const wall = get<HTMLSelectElement>('wall');
  let cached: { key: string; track: NonNullable<typeof screen.score> } | undefined;
  const together = get<HTMLInputElement>('together');
  const scope = get<HTMLSelectElement>('scope'),
    targets = get('targets');
  const selection = new Set<number>();
  function scoped() {
    return suggestionScope(
      parts,
      scope.value === 'pick'
        ? selection
        : new Set(
            rows.flatMap((row, i) =>
              scope.value === 'all' ||
              index === i ||
              (scope.value === 'like' && row.scenes[0] === rows[index].scenes[0])
                ? [i]
                : [],
            ),
          ),
    );
  }
  scope.onchange = () => {
    if (scope.value === 'pick' && !selection.size && !parts[index].pinned) selection.add(index);
    update(() => {});
  };
  const image = get<HTMLCanvasElement>('image');
  together.checked = !screen.reason && parts.some((p) => p.wall);
  wall.innerHTML = opts(wallMenu, 'keep');
  let monitor: Display | undefined;
  const list = get('parts'),
    strip = get('strip');
  view.onkeydown = (e) => e.stopPropagation();
  view.onclose = () => {
    cancel();
    monitor?.destroy();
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
    const videos = parts.filter((p) => p.wall).length;
    button('stage').disabled = !!pending || !(n || videos);
    if (ctx.compare) button('compare').disabled = button('stage').disabled;
    return n || videos
      ? (n ? n + (n === 1 ? ' lighting cue' : ' lighting cues') : 'Lighting unchanged') +
          (videos ? ' · ' + videos + ' video ' + (videos === 1 ? 'section' : 'sections') : '')
      : screen.surface
        ? 'Choose lighting, video or both.'
        : 'Choose a style or try Suggest styles.';
  }
  function previewWall(row: SectionRow, part: Passage) {
    const window = wallWindow(screen, show, row);
    wall.value = part.wall ?? 'keep';
    wall.disabled = !part.wall && (window.first === undefined || !!part.pixels);
    get('wall-author').textContent = part.wall ? directionSource[part.wallAuthor ?? 'operator'] : '';
    const title = get('look'),
      hint = get('wall-hint');
    hint.textContent = part.pixels ? 'Clear Match LEDs to edit the picture.' : window.reason;
    title.textContent = '';
    image.hidden = true;
    if (!screen.score || screen.reason) return;
    const from = part.wall ? (window.first ?? row.from) : row.from;
    const at = from + Math.min(0.82, (row.to - from) * 0.4);
    let track = screen.score;
    if (parts.some((p) => p.wall)) {
      try {
        const key = JSON.stringify(parts);
        if (cached?.key !== key) {
          const draft = { ...show, cues: structuredClone(show.cues) };
          scorePassages(draft, parts, ctx.map);
          cached = { key, track: projectWall(draft) ?? track };
        }
        track = cached.track;
      } catch (error) {
        hint.textContent = error instanceof Error ? error.message : 'Review the draft.';
        return;
      }
    }
    const s = track.scenes[sceneAt(track.scenes, at)];
    title.textContent = looks[s.look] + ' · ' + s.gain + '% · ' + clock(at, true);
    const warnings = [
      hint.textContent,
      part.wall === 'rest' ? 'Flash events stay in place.' : '',
      s.pinned && !part.wall ? 'Release in Video wall to edit.' : '',
      !nightfallWall(show) ? 'Still without music response.' : '',
    ];
    hint.textContent =
      warnings.filter(Boolean).join(' ') ||
      (part.wall
        ? part.pinned
          ? 'Pins this picture on apply.'
          : 'Editable in Video wall after applying.'
        : 'Current picture · stage preview only');
    try {
      const gl = image.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
      if (!gl || gl.isContextLost()) return;
      monitor ??= new Display(gl);
      monitor.draw({
        ...projectWallFrame(show, track, at),
        mesh: track.mesh,
        mask: track.mask,
        mix: 0,
        photo: undefined,
      });
      image.hidden = false;
    } catch {
      hint.textContent += ' Still unavailable.';
    }
  }
  const colors = (s: Treatment, r: SectionRow) => {
    if (s === 'keep') return '#444552';
    const sw = builtIn(s).looks[chapters.indexOf(r.scenes[0])].colors;
    return 'linear-gradient(110deg,' + sw.join(',') + ')';
  };
  function draw(message = '', scroll = false) {
    rows = sectionData(show, parts, music);
    targets.hidden = scope.value !== 'pick';
    targets.replaceChildren();
    scope.options[2].text = 'All ' + rows[index].title.split(' + ')[0].toLowerCase() + ' sections';
    const prev = list.scrollTop;
    list.replaceChildren();
    strip.replaceChildren();
    rows.forEach((row, i) => {
      if (row.editable === undefined && !parts[i].wall) parts[i] = { end: row.end, style: 'keep' };
      const s = parts[i].style;
      const label =
        (s === 'keep' ? (row.editable === undefined ? 'Locked' : 'Keep') : styles[s].split(' · ')[0]) +
        (parts[i].pinned ? ' · Pinned' : '');
      const picture = parts[i].wall ? wallLabel(parts[i].wall!) : '';
      if (!targets.hidden) {
        const choose = document.createElement('button');
        choose.type = 'button';
        choose.textContent = i + 1 + ' · ' + row.title;
        choose.title = span(row) + (parts[i].pinned ? ' · Pinned' : ' · ' + clock(row.from, true));
        choose.disabled = !!parts[i].pinned || row.editable === undefined;
        const check = () => choose.setAttribute('aria-pressed', String(!choose.disabled && selection.has(i)));
        choose.onclick = () => {
          cancel();
          if (selection.has(i)) selection.delete(i);
          else selection.add(i);
          check();
          notify(count());
        };
        check();
        targets.append(choose);
      }
      const hue = colors(s, row);
      for (const host of [list, strip]) {
        const b = document.createElement('button');
        const title =
          i +
          1 +
          ' · ' +
          row.title +
          ' · ' +
          span(row) +
          ' · ' +
          label +
          (picture ? ' · Wall ' + picture : '');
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
            (picture ? '<small>Wall · ' + esc(picture) + '</small>' : '') +
            '</strong>';
        else {
          b.style.flexGrow = String(row.to - row.from);
          b.style.background = hue;
        }
        b.onclick = () => {
          if (scope.value === 'here' || scope.value === 'like') cancel();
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
    pixels.disabled = part.style === 'keep' || !eligible || !!part.wall;
    pixels.checked = !!part.pixels;
    get('coverage').textContent = part.wall
      ? 'Video is for stage preview. Existing LED tracks stay programmed.'
      : [eligible ? eligible + ' of ' + range.length + ' cues open for LED tracks' : '', ...summary]
          .filter(Boolean)
          .join(' · ');
    previewWall(row, part);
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
      (next?.pinned
        ? 'Unpin the next section to move this boundary.'
        : 'Join keeps the first section’s choices.');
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
      const { pixels, author, ...part } = parts[index];
      parts[index] = { ...part, style, pinned: true, ...(pixels && style !== 'keep' ? { pixels } : {}) };
    });
  }
  style.onchange = () => choose(style.value as Treatment);
  wall.onchange = () =>
    update(() => {
      const part = parts[index];
      if (wall.value === 'keep') delete part.wall;
      else part.wall = wall.value;
      delete part.wallAuthor;
      part.pinned = true;
    });
  together.onchange = () => {
    cancel();
    count();
    notify(
      together.checked
        ? 'Suggestions can edit lighting and video on unpinned passages.'
        : 'Suggestions will keep your video choices.',
    );
    if (brief)
      brief.placeholder = together.checked
        ? 'Open in Velvet with Silk on the wall. Answer the first drop with Chrome and Crown.'
        : 'Warm acoustic opening, industrial drops and a rainbow finale';
  };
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
      selection.clear();
      parts[index].end = Number(end.value);
    });
  button('split').onclick = () =>
    update(() => {
      selection.clear();
      const row = rows[index];
      parts.splice(index, 0, { ...parts[index], end: Math.floor((row.first + row.end) / 2) });
    });
  button('merge').onclick = () =>
    update(() => {
      selection.clear();
      parts[index].end = parts.splice(index + 1, 1)[0].end;
    });
  button('reset').onclick = () =>
    update(() => {
      selection.clear();
      scope.value = 'all';
      parts = ctx.parts ? structuredClone(ctx.parts) : auto();
      together.checked = !screen.reason && parts.some((p) => p.wall);
      index = 0;
    });
  button('fill').onclick = () => {
    try {
      const target = scoped();
      update(() => {
        let drops = 0;
        const styles = rows.map((row) => {
          const suggestion = suggestedStyle(row, drops);
          if (row.scenes.includes('drop')) drops++;
          return suggestion;
        });
        parts = target.merge(
          together.checked
            ? jointSuggestions(
                show,
                target.request,
                rows,
                { styles, wall: rows.map(wallSuggestion) },
                'local',
              )
            : assignSuggestions(target.request, styles, 'local'),
        );
      }, 'Local suggestions');
    } catch (e) {
      failure(e);
    }
  };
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
        const target = scoped();
        pending = task;
        count();
        button('ask').textContent = 'Cancel';
        notify(together.checked ? 'Drafting lighting and video…' : 'Drafting section styles…');
        const reply = await localRequest(
          'direct',
          {
            task: 'plan',
            brief: brief.value.trim(),
            context: sectionContext(show, target.request, music, together.checked),
          },
          task.signal,
        );
        if (task.signal.aborted) return;
        guard();
        const picks = together.checked
          ? jointSuggestions(show, target.request, rows, reply, 'model')
          : assignSuggestions(target.request, readSectionStyles(reply, parts.length), 'model');
        update(() => {
          parts = target.merge(picks);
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
        const editing = (p: Passage) => p.style !== 'keep' || !!p.wall;
        const firstEdit = rows.find((row, i) => editing(clean[i]) && row.editable !== undefined);
        const target = !editing(clean[index]) ? firstEdit : rows[index];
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
