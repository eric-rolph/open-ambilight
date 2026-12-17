import { artistContext, artistSimilarity } from './artistMatch';
import { artistExample } from './artistExample';
import { maxSteps } from './planSteps';
import { followsArcColor } from './arcColor';
import { evidence, agentDraft, replayEdit } from './agentDraft';
import { arcColors, arcPalettes, arcShapes, artistReason } from './arcLook';
import {
  artistFileLimit,
  artistLimit,
  readArtist,
  loadArtists,
  type ArtistSample,
  type ArtistField,
} from './artistBook';
import { artistOrderFields, readArtistOrder, planArtistOrder, type ArtistOrder } from './artistScope';
import type { Rehearsal } from './assistantVersions';
import { inventory } from './equipment';
import { openFrameReview } from './frameReview';
import { cueAt, type Show } from './model';
import type { TraceMusic } from './outputPanel';
import { patterns, type PixelKind } from './pixelLook';
import { chapters, inserts } from './productionDirection';
import { opticalInventory } from './productionOptics';
import { availableSurfaces } from './productionScore';
import { productionStory } from './productionStory';
import type { SongMap } from './songScan';
import { clock, esc, icon } from './ui';
import './artistRequest.css';

type Profile = { name: string; samples: ArtistSample[] };
type RequestContext = {
  base: Show;
  prior?: Rehearsal;
  anchor?: Rehearsal['pos'];
  seed: string;
  map?: SongMap;
  time: number;
  music: TraceMusic;
  current(): boolean;
  linked?: { profile: Profile; initial?: ArtistOrder; accept(order: ArtistOrder): void };
  preview?(draft: Rehearsal): void;
};
const light: ArtistField[] = ['palette', 'shape', 'level', 'motion', 'width'];
const pixels: ArtistField[] = ['pattern', 'backing', 'pixelLevel'];
const controls = [...light, ...pixels, 'optic'] as ArtistField[];
const labels: Partial<Record<ArtistField, Record<string, string>>> = {
  palette: arcPalettes,
  shape: arcShapes,
  pattern: patterns,
  backing: { ...arcPalettes, follow: 'Follow lights', contrast: 'Contrast' },
  optic: inserts,
};
const pretty = (key: ArtistField, val: string | number) =>
  typeof val === 'number' ? val + '%' : (labels[key]?.[val] ?? val);
const error = (e: unknown) => (e instanceof Error ? e.message : 'Could not check this request.');
const inputs = (fields: ArtistField[]) =>
  fields
    .map(
      (k) =>
        `<label><input type="checkbox" data-aq-field="${k}"><span>${artistOrderFields[k]}</span></label>`,
    )
    .join('');

/** Human choices define the maximum scope. Compile on the same immutable
 * base and seed as the final preview, with no share or output on inspection. */
export function openArtistRequest(ctx: RequestContext) {
  const { base, prior, seed, map, linked } = ctx;
  const parent = prior ? replayEdit(base, prior, seed, map) : undefined;
  const show = parent?.plan.show ?? base;
  const meters = evidence(show, map),
    story = productionStory(show, meters);
  const rig = inventory(show.fixtures),
    surfaces = availableSurfaces(rig),
    optics = opticalInventory(show);
  const start = cueAt(show.cues, Math.min(ctx.time, show.duration - 0.00001));
  const dialog = document.createElement('dialog');
  dialog.id = 'artist-request';
  dialog.setAttribute('aria-labelledby', 'aq-title');
  dialog.innerHTML = `
    <header><h2 id="aq-title">${icon(linked ? 'Cable' : 'Sparkles', 18)} ${linked ? 'Limit artist proposals' : 'Reuse an artist profile'}</h2>
      <button type="button" aria-label="Close artist request" id="aq-close">${icon('X', 18)}</button></header>
    <div class="aq-main">
      <div class="aq-bar">
        <label>Artist profile<select id="aq-profile" ${linked ? 'disabled' : ''}></select></label>
        ${linked ? '' : `<button type="button" id="aq-import">${icon('FolderOpen', 15)} Open profile</button><input type="file" accept=".json,application/json" id="aq-file" hidden>`}
        <span id="aq-count"></span>
      </div>
      <p id="aq-scope-note">${linked ? 'The assistant can inspect your snapshot and propose only the changes reviewed here. You decide when to share.' : 'Test a saved look on similar musical moments. Your profile and this draft stay on this device.'}</p>
      <div id="aq-arrangement" aria-label="Cue energy and selection" role="img"></div>
      <div class="aq-columns">
        <div class="aq-left">
          <div class="aq-row"><h3>Target cues <span id="aq-selected"></span></h3><button type="button" id="aq-clear-cues">Clear cues</button></div>
          <div class="aq-row aq-group">
            <button type="button" id="aq-current">Playhead</button>
            <button type="button" id="aq-related">Similar cues</button>
            <button type="button" id="aq-all">All unlocked</button>
          </div>
          <div id="aq-cues" role="group" aria-label="Target cues">${show.cues
            .map((cue, i) => {
              const state = cue.arc?.locked
                ? 'Locked'
                : cue.arc?.level === 0
                  ? 'Blackout'
                  : cue.arc?.reason === artistReason
                    ? 'Personalized'
                    : '';
              return `<label title="${esc(story[i].reason)}"><input type="checkbox" data-aq-cue="${i + 1}" ${state ? 'disabled' : ''}>
              <span class="aq-number">${i + 1}</span><span class="aq-name">${esc(cue.name)}
              <small>${state || chapters[story[i].role]} · ${meters[i].energy}% energy</small></span><time>${clock(cue.time)}</time></label>`;
            })
            .join('')}</div>
        </div>
        <div class="aq-right">
          <div class="aq-row"><h3>Allowed changes</h3><button type="button" id="aq-clear-fields">Clear fields</button></div>
          <div class="aq-row"><b>Lighting</b><button type="button" id="aq-light">Select lighting</button></div>
          <div class="aq-fields" id="aq-lighting">${inputs(light)}</div>
          <div class="aq-row"><b>Pixels</b><select id="aq-surface" aria-label="Pixel surface"></select></div>
          <div class="aq-fields">${inputs(pixels)}</div>
          <label id="aq-grant"><input type="checkbox" id="aq-replace">Allow replacement of programmed pixels</label>
          <div class="aq-row aq-optical"><div class="aq-fields">${inputs(['optic'])}</div><small>${optics.clear} compatible heads</small></div>
          <p id="aq-capacity">Dimmed controls have no matching example or equipment. Bank overrides and locked cues stay protected.</p>
          <div id="aq-review" aria-label="Changes and restorations"></div>
        </div>
      </div>
    </div>
    <footer><div id="aq-status" role="status"></div><div class="aq-row">
      <button type="button" id="aq-compare" disabled>${icon('Columns2', 15)} Compare stage</button>
      <button type="button" id="aq-accept" disabled>${icon(linked ? 'Check' : 'Eye', 15)} ${linked ? 'Set limits' : 'Preview draft'}</button>
    </div></footer>`;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#aq-' + id)!;
  const btn = (id: string) => el<HTMLButtonElement>(id);
  const profile = el<HTMLSelectElement>('profile'),
    surface = el<HTMLSelectElement>('surface');
  const replace = el<HTMLInputElement>('replace');
  const checks = Array.from(dialog.querySelectorAll<HTMLInputElement>('[data-aq-cue]'));
  const fields = Array.from(dialog.querySelectorAll<HTMLInputElement>('[data-aq-field]'));
  const fieldOf = (box: HTMLInputElement) => box.dataset.aqField as ArtistField;
  const chart = el('arrangement');
  const bars = show.cues.map((c, i) => {
    const bar = document.createElement('i');
    const swatch = arcColors(c.arc?.palette ?? 'source')?.[1] ?? c.layers[0]?.colors[1] ?? '#a78bee';
    bar.style.setProperty('--swatch', swatch);
    bar.style.setProperty('--energy', Math.max(10, meters[i].energy) + '%');
    bar.style.flexGrow = String((show.cues[i + 1]?.time ?? show.duration) - c.time);
    chart.append(bar);
    return bar;
  });
  let profiles: Profile[] = [];
  let pending: { order: ArtistOrder; draft: Rehearsal; show: Show; first: number } | undefined;
  let customCues = false;
  let reviewIndex = start,
    timer = 0;
  const selectedProfile = () => profiles[Number(profile.value)];
  const status = (text: string, warn = false) => {
    el('status').textContent = text;
    el('status').classList.toggle('aq-error', warn);
  };
  function invalidate() {
    clearTimeout(timer);
    pending = undefined;
    btn('accept').disabled = btn('compare').disabled = true;
    el('review').replaceChildren();
  }
  function valid() {
    if (!ctx.current()) throw Error('The draft changed. Close this window and choose the cues again.');
  }
  function selectCues(ids: number[], manual = true) {
    if (ids.length > artistLimit) {
      status('Choose up to 48 cues. Your current selection is unchanged.', true);
      return;
    }
    customCues = manual;
    const wanted = new Set(ids);
    checks.forEach((box, i) => (box.checked = !box.disabled && wanted.has(i + 1)));
    reviewIndex = checks.findIndex((b) => b.checked);
    const first = checks[reviewIndex]?.parentElement;
    if (first) el('cues').scrollTop = first.offsetTop - 20;
    changed();
  }
  function configure(fieldsToUse?: ArtistField[]) {
    const samples = selectedProfile()?.samples ?? [];
    for (const input of fields) {
      const field = fieldOf(input);
      const supported =
        field === 'optic'
          ? optics.clear > 0
          : field === 'motion'
            ? rig.counts.pan + rig.counts.tilt > 0
            : field === 'width'
              ? !!rig.counts.zoom
              : field === 'palette'
                ? !!rig.counts.color
                : true;
      const present = samples.some(
        (s) => s.edits[field] !== undefined && (!pixels.includes(field) || s.surface === surface.value),
      );
      input.disabled = !supported || !present;
      input.checked = !input.disabled && (fieldsToUse ? fieldsToUse.includes(field) : input.checked);
      input.parentElement!.title = !supported
        ? 'No compatible equipment'
        : !present
          ? 'No matching example'
          : '';
    }
  }
  function bestCues(samples: ArtistSample[]) {
    return story
      .flatMap((beat, i) => {
        const context = !checks[i].disabled && artistContext(beat, meters[i]);
        if (!context) return [];
        const weight = Math.max(0, ...samples.map((s) => artistSimilarity(context, s)));
        return weight ? [{ cue: i + 1, weight }] : [];
      })
      .sort((a, b) => b.weight - a.weight || a.cue - b.cue)
      .map((row) => row.cue);
  }
  function choose(initial?: ArtistOrder) {
    const samples = selectedProfile()?.samples ?? [];
    el('count').textContent = samples.length + ' example' + (samples.length === 1 ? '' : 's');
    const options = surfaces.filter((kind) => samples.some((s) => s.surface === kind));
    surface.replaceChildren(...options.map((k) => new Option(k === 'matrix' ? 'Matrix' : 'Strip', k)));
    if (!options.length) surface.add(new Option('Unavailable', ''));
    if (initial?.surface) surface.value = initial.surface;
    surface.disabled = options.length < 2;
    replace.checked = !!initial?.replacePixels;
    configure(initial?.fields ?? light);
    if (!initial && !fields.some((f) => f.checked)) configure(controls);
    const match = bestCues(samples);
    btn('related').disabled = !match.length;
    if (customCues) return changed();
    selectCues(initial?.cues ?? [match.includes(start + 1) ? start + 1 : (match[0] ?? start + 1)], !!initial);
  }
  const changeFields = (keys: ArtistField[]) => {
    configure(keys);
    changed();
  };
  function changed() {
    invalidate();
    const samples = selectedProfile()?.samples;
    const selected = checks.flatMap((b, i) => (b.checked ? [i + 1] : []));
    const requested = fields.filter((b) => b.checked && !b.disabled).map(fieldOf);
    const hasPixels = requested.some((k) => pixels.includes(k));
    replace.disabled = !hasPixels;
    if (!hasPixels) replace.checked = false;
    checks.forEach((input, i) => bars[i].classList.toggle('aq-on', input.checked));
    el('selected').textContent =
      String(selected.length) +
      (!customCues && selected.length && selected[0] !== start + 1 ? ' · Suggested' : '');
    if (!samples) return status('Open an artist JSON file or save a profile in Production score.');
    if (!selected.length) return status('Choose at least one unlocked cue.');
    if (!requested.length) return status('Choose a control to change.');
    if (!selected.includes(reviewIndex + 1)) reviewIndex = selected[0] - 1;
    status('Checking cues and fixture ownership…');
    timer = window.setTimeout(() => {
      if (!dialog.open) return;
      try {
        valid();
        const order = readArtistOrder(
          {
            cues: selected,
            fields: requested,
            replacePixels: replace.checked,
            ...(hasPixels ? { surface: surface.value as PixelKind } : {}),
          },
          show,
        );
        const result = planArtistOrder(base, show, samples, order, prior?.text ?? '', map);
        const anchor =
          !parent && ctx.anchor
            ? {
                cue: ctx.anchor.cue + 1,
                layer: ctx.anchor.layer + 1,
                fixture: ctx.anchor.fixture + 1 || undefined,
              }
            : undefined;
        const proposal = result.lines.length
          ? agentDraft(base, { lines: result.lines, anchor }, seed, parent, map)
          : undefined;
        const changedCues = [...new Set(result.changes.map((c) => c.cue))];
        const skip = new Map(result.skipped.map((s) => [s.cue, s.reason]));
        const review = el('review');
        const total = result.changes.length;
        review.innerHTML = selected
          .map((cue) => {
            const edits = result.changes.filter((c) => c.cue === cue);
            const optical = result.optics.find((o) => o.cue === cue);
            const beats = story[cue - 1],
              meter = meters[cue - 1];
            const target = edits.some((e) => e.field === 'palette') && proposal?.plan.show.cues[cue - 1];
            const enabled = target ? target.layers.filter((l) => l.enabled) : [];
            const following = target ? enabled.filter((l) => followsArcColor(target, l)).length : 0;
            const examples = [...new Set(edits.flatMap((c) => c.examples))];
            const kept = requested
              .filter((k) => !edits.some((e) => e.field === k))
              .map((k) => artistOrderFields[k]);
            return `<article><div class="aq-row"><b>${cue} · ${esc(show.cues[cue - 1].name)}</b>${edits.length ? `<button type="button" data-aq-compare="${cue}">Compare</button>` : ''}</div>
          <p>${chapters[beats.role]} · ${meter.bass}% bass · ${meter.attacks}% attacks · ${esc(meter.evidenceSource)}</p>
          ${edits.map((c) => `<div class="aq-diff"><span>${artistOrderFields[c.field]}</span><del>${esc(pretty(c.field, c.before))}</del>${icon('ArrowRight', 13)}<strong>${esc(pretty(c.field, c.after))}</strong></div>`).join('')}
          ${target && following < enabled.length ? `<p>${following ? following + ' of ' + enabled.length + ' enabled layers follow this palette.' : 'No enabled layers follow this palette. Existing colors stay in place.'}</p>` : ''}
          ${optical ? `<p>${esc(optical.detail)}${optical.restore ? ' · Restore at cue ' + optical.restore : ''}</p>` : ''}
          ${edits.length ? `<p>Based on example${examples.length === 1 ? '' : 's'} ${examples.join(', ')}${kept.length ? ' · Kept ' + kept.join(', ') : ''}</p>` : `<p>${esc(skip.get(cue) ?? 'No eligible changes.')}</p>`}</article>`;
          })
          .join('');
        if (!total) return status('No matching changes. Try similar cues or different fields.');
        if (!proposal) return;
        const next = proposal;
        result.verify(next.plan.show);
        valid();
        const first = changedCues.includes(reviewIndex + 1) ? reviewIndex : changedCues[0] - 1;
        pending = { order, draft: next.draft, show: next.plan.show, first };
        btn('accept').disabled = btn('compare').disabled = false;
        status(
          total +
            ' change' +
            (total === 1 ? '' : 's') +
            ' in ' +
            changedCues.length +
            ' cue' +
            (changedCues.length === 1 ? '' : 's') +
            (result.skipped.length ? ' · ' + result.skipped.length + ' skipped' : '') +
            ' · ' +
            next.plan.steps.length +
            '/' +
            maxSteps +
            ' steps',
        );
        review
          .querySelectorAll<HTMLButtonElement>('[data-aq-compare]')
          .forEach((b) => (b.onclick = () => compare(Number(b.dataset.aqCompare) - 1)));
      } catch (e) {
        status(error(e), true);
      }
    }, 110);
  }
  function compare(i: number) {
    if (!pending) return;
    try {
      valid();
      const cue = show.cues[i],
        end = show.cues[i + 1]?.time ?? show.duration;
      openFrameReview({
        source: base,
        original: show,
        draft: pending.show,
        at: cue.time + Math.min((end - cue.time) * 0.65, Math.max(cue.fade + 0.25, 0.75)),
        initialWall: pending.order.surface === 'matrix' ? 'patch' : 'show',
        music: ctx.music,
        name: 'Artist profile',
        camera: 'front',
        versions: [],
        seekLabel: 'Back to artist profile',
        seek() {},
      });
    } catch (e) {
      status(error(e), true);
    }
  }
  checks.forEach(
    (b, i) =>
      (b.onchange = () => {
        if (checks.filter((c) => c.checked).length > artistLimit) {
          b.checked = false;
          status('Choose up to 48 cues.', true);
          return;
        }
        customCues = true;
        if (b.checked) reviewIndex = i;
        changed();
      }),
  );
  fields.forEach((b) => (b.onchange = changed));
  replace.onchange = changed;
  surface.onchange = () => {
    replace.checked = false;
    configure();
    changed();
  };
  btn('clear-cues').onclick = () => selectCues([]);
  btn('current').onclick = () => selectCues([start + 1]);
  btn('related').onclick = () => selectCues(bestCues(selectedProfile().samples));
  btn('all').onclick = () => selectCues(checks.flatMap((b, i) => (b.disabled ? [] : [i + 1])));
  btn('clear-fields').onclick = () => changeFields([]);
  btn('light').onclick = () =>
    changeFields([...light, ...fields.filter((b) => b.checked && !light.includes(fieldOf(b))).map(fieldOf)]);
  btn('compare').onclick = () => {
    if (pending) compare(pending.first);
  };
  btn('accept').onclick = () => {
    if (!pending) return;
    try {
      valid();
      if (linked) linked.accept(pending.order);
      else ctx.preview!(pending.draft);
      dialog.close();
    } catch (e) {
      status(error(e), true);
    }
  };
  btn('close').onclick = () => dialog.close();
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onclose = () => {
    invalidate();
    dialog.remove();
  };
  profile.onchange = () => choose();
  if (linked) profiles = [linked.profile];
  else {
    let corrupt = false;
    try {
      profiles = loadArtists(localStorage).entries;
    } catch {
      corrupt = true;
    }
    profiles.push(artistExample);
    const file = el<HTMLInputElement>('file');
    btn('import').onclick = () => file.click();
    file.onchange = async () => {
      const source = file.files?.[0];
      file.value = '';
      if (!source) return;
      invalidate();
      const previous = profile.value;
      try {
        if (source.size > artistFileLimit) throw Error('Use an artist profile up to 64 KB.');
        const data = readArtist(JSON.parse(await source.text()));
        if (!dialog.open || profile.value !== previous) return;
        profiles.push({ name: source.name, samples: data.samples });
        profile.add(new Option(source.name, String(profiles.length - 1)));
        profile.value = String(profiles.length - 1);
        choose();
      } catch (e) {
        status(e instanceof SyntaxError ? 'Choose a valid artist JSON file.' : error(e), true);
      }
    };
    if (corrupt)
      el('scope-note').textContent =
        'Your browser library could not be read. Open an exported copy to continue.';
  }
  profiles.forEach((p, i) => profile.add(new Option(p.name, String(i))));
  document.body.append(dialog);
  dialog.showModal();
  choose(linked?.initial);
  return dialog;
}
