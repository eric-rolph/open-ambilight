import { adaptationPreview, adaptationPlan, adaptedReplacements, type CadAdaptation } from './cadAdapt';
import { selectorChannel } from './transferHistory';
import { routeDistance } from './routeDirector';
import { routeTools } from './cadRouteTools';
import type { SongMap } from './songScan';
import { callNumber } from './callNumbers';
import type { Fixture, Show } from './model';
import { slotAddress } from './outputReview';
import { attributeLabel, type Attribute } from './tracking';
import { esc } from './ui';
import './cadAdapt.css';

function selector(f: Fixture, attr: string) {
  const channel = selectorChannel(f, attr);
  return channel && 'U' + slotAddress(f.dmxUniverse, channel);
}

export function openAdaptation(
  host: HTMLElement,
  show: Show,
  id: string,
  key: string,
  choices: ReadonlyMap<string, string>,
  adaptations: ReadonlyMap<string, CadAdaptation>,
  current: () => boolean,
  commit: (plan: CadAdaptation) => void,
  music?: SongMap,
) {
  const owner = host.closest('dialog');
  const modal = document.createElement('dialog');
  modal.id = 'mi-adaptation';
  modal.setAttribute('aria-labelledby', 'mi-adapt-title');
  modal.onkeydown = (e) => e.stopPropagation();
  const close = () => modal.close();
  owner?.addEventListener('close', close);
  modal.onclose = () => {
    owner?.removeEventListener('close', close);
    modal.remove();
  };
  modal.innerHTML = `<header><h2 id="mi-adapt-title">Adapt programming</h2>
 <button type="button" id="mi-adapt-close" class="box" autofocus>Cancel</button></header>
 <div class="adapt-body"></div>
 <footer><span role="status"></span><button class="primary" id="mi-stage-adaptation" type="button" disabled>Stage replacement</button></footer>`;
  const body = modal.querySelector<HTMLElement>('.adapt-body')!;
  const stage = modal.querySelector<HTMLButtonElement>('#mi-stage-adaptation')!;
  const status = modal.querySelector<HTMLElement>('[role=status]')!;
  modal.querySelector<HTMLButtonElement>('#mi-adapt-close')!.onclick = close;
  const warn = (e: unknown) => {
    status.textContent = e instanceof Error ? e.message : 'Review the assignment and try again.';
    status.className = 'warning';
    stage.disabled = true;
  };
  try {
    const preview = adaptationPreview(show, id, choices, adaptations);
    const { needs, groups, candidate } = adaptationPlan(preview.show, id, key, preview.choices);
    const prior = adaptations.get(id)?.key === key ? adaptations.get(id) : undefined;
    const fixtures = new Map(show.fixtures.map((f, i) => [f.id, { f, n: i + 1 }]));
    const { f, n } = fixtures.get(id)!;
    const p = candidate.personality!;
    const count = groups.reduce((n, g) => n + (g.key === 'rehearsal' ? 0 : g.rows.length), 0);
    const address = (u: typeof f) => 'U' + slotAddress(u.dmxUniverse, u.dmxChannel);
    body.innerHTML = `<div class="adapt-mount"><div><small>STUDIO MOUNT · #${n} · ${address(f)}</small>
 <b>${esc(f.name)} · ${esc(f.personality!.name)}</b></div><span aria-hidden="true">→</span><div>
 <small>REPLACEMENT · ${p.channels.length} SLOTS</small><b>${esc(p.name)} · ${esc(p.mode)}</b></div></div>
 ${
   needs.length
     ? `<section><div class="adapt-line"><h3>Reassign ${needs.length} ${needs.length === 1 ? 'passage' : 'passages'}</h3>
</div>
 <p>Manual choices stay pinned. Pin any suggestion to keep it when you try another look.</p>
 <div class="adapt-tools"></div>
 <ol></ol></section>`
     : ''
 }
 <section><h3>${count ? 'Review ' + count + ' shared settings' : 'Review the replacement'}</h3>
 ${groups
   .map(
     (
       g,
     ) => `<div class="adapt-limit"><label><input type="checkbox" data-ack="${esc(g.key)}"><span><b>${esc(g.label)}</b><small>${esc(g.detail)}</small></span></label>
 ${
   g.rows.length
     ? `<details><summary>Inspect ${g.rows.length} ${g.rows.length === 1 ? 'instruction' : 'instructions'}</summary>
 ${g.rows.map((r) => `<p><b>${esc(r.label)}</b> · ${esc(r.detail)}</p>`).join('')}</details>`
     : ''
 }</div>`,
   )
   .join('')}</section>`;
    const fields = needs.map((need) => {
      const li = document.createElement('li');
      const stack =
        need.playback === undefined
          ? show.cues
          : show.executors?.find((x) => x.slot === need.playback)?.steps;
      const label = (i: number) => (need.playback === undefined ? callNumber(show.cues[i - 1], i - 1) : i);
      const range =
        (need.playback === undefined ? 'Cue ' : 'P' + need.playback + ' · Step ') +
        label(need.first) +
        (need.last === need.first ? '' : '–' + label(need.last));
      const attr = attributeLabel(need.attribute as Attribute);
      li.innerHTML = `<div class="adapt-range">${esc(range)}${need.protected ? '<small>Protected</small>' : ''}</div>
  <div><b>${esc(attr)}</b> · ${esc(stack?.[need.first - 1]?.name || need.label)}<small>${esc(need.detail)}</small></div>`;
      const field = document.createElement('select');
      field.setAttribute('aria-label', range + ' · ' + attr + ' destination');
      field.dataset.route = '';
      field.dataset.attr = need.attribute;
      field.dataset.first = String(need.first);
      if (need.playback !== undefined) field.dataset.playback = String(need.playback);
      field.add(new Option(need.targets.length ? 'Choose a fixture' : 'No compatible fixture', ''));
      for (const to of need.targets) {
        const { f, n } = fixtures.get(to)!;
        field.add(new Option('#' + n + ' · ' + f.name + ' · ' + address(f), to));
      }
      const last = prior?.routes.find(
        (r) => r.first === need.first && r.playback === need.playback && r.attribute === need.attribute,
      );
      if (last && need.targets.includes(last.to)) field.value = last.to;
      field.disabled = !need.targets.length;
      const destination = document.createElement('div');
      const path = document.createElement('small');
      const line = document.createElement('div');
      line.className = 'adapt-receiver';
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = 'adapt-pin';
      pin.setAttribute('aria-label', 'Pin destination for ' + range + ' · ' + attr);
      pin.onclick = () => {
        if (!field.value) return;
        if (!field.dataset.suggested) field.dataset.suggested = 'Open';
        else delete field.dataset.suggested;
        field.dispatchEvent(new Event('change'));
        field.dispatchEvent(new CustomEvent('pinchange'));
      };
      line.append(field, pin);
      path.className = 'adapt-path';
      const updatePath = () => {
        const pinned = !!field.value && !field.dataset.suggested;
        pin.disabled = !field.value;
        pin.setAttribute('aria-pressed', String(pinned));
        pin.textContent = pinned ? 'Pinned' : 'Pin';
        pin.title = pinned ? 'Allow a new suggestion here' : 'Keep this destination across suggestions';
        const before = selector(f, need.attribute);
        const target = fixtures.get(field.value)?.f;
        const after = target && selector(target, need.attribute);
        path.textContent = target
          ? [before && after ? before + ' → ' + after : '', routeDistance(show, f, target), field.dataset.suggested]
              .filter(Boolean).join(' · ')
          : '';
      };
      field.onchange = updatePath;
      updatePath();
      destination.append(line, path);
      li.append(destination);
      body.querySelector('ol')!.append(li);
      return field;
    });
    const checks = Array.from(body.querySelectorAll<HTMLInputElement>('[data-ack]'));
    for (const c of checks) c.checked = !!prior?.acknowledged.includes(c.dataset.ack!);
    const update = () => {
      const missing = needs.find((n) => !n.targets.length);
      if (missing)
        return warn(
          Error(missing.reason ?? 'No compatible receiver. Keep the current mode or add a compatible head.'),
        );
      const todo = fields.filter((s) => !s.value).length,
        pending = checks.filter((c) => !c.checked).length;
      const muted = new Set([...fields.map((s) => s.value), id]).size;
      stage.disabled = !!(todo || pending);
      status.className = '';
      status.textContent = stage.disabled
        ? [todo ? todo + ' to assign' : '', pending ? pending + ' to review' : ''].filter(Boolean).join(' · ')
        : muted + (muted === 1 ? ' fixture stays' : ' fixtures stay') + ' muted until enabled in Patch.';
    };
    body.addEventListener('change', (event) => {
      if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) update();
    });
    if (fields.length) routeTools(modal, preview.show, f, needs, fields, current, update, music);
    stage.onclick = () => {
      if (stage.disabled) return;
      try {
        if (!current()) throw Error('The drawing changed. Reopen this comparison.');
        const plan: CadAdaptation = {
          key,
          routes: needs.map(({ attribute, first, playback }, i) => ({
            attribute,
            first,
            ...(playback === undefined ? {} : { playback }),
            to: fields[i].value,
          })),
          acknowledged: checks.map((c) => c.dataset.ack!),
        };
        adaptedReplacements(show, new Map(choices).set(id, key), new Map(adaptations).set(id, plan));
        commit(plan);
        close();
      } catch (e) {
        warn(e);
      }
    };
    update();
  } catch (e) {
    warn(e);
  }
  document.body.append(modal);
  modal.showModal();
}
