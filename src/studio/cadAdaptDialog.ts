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
import { suggestSpare, withSpare, spareId, type CadSpare } from './cadSpare';
import { blockedSummary, spareEditor } from './cadSpareEditor';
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
    const prior = adaptations.get(id)?.key === key ? adaptations.get(id) : undefined;
    let stop: (() => void) | undefined;
    function render(spare?: CadSpare, initial = false) {
      const draft = spare
        ? withSpare(preview.show, id, spare, new Map(preview.choices).set(id, key))
        : preview.show;
      const { needs, groups, candidate } = adaptationPlan(draft, id, key, preview.choices, spare);
      const fixtures = new Map(draft.fixtures.map((f, i) => [f.id, { f, n: i + 1 }]));
      const saved = Array.from(body.querySelectorAll<HTMLSelectElement>('[data-route]')).map((field) =>
        field.dataset.suggested ? '' : field.value,
      );
      const direction = body.querySelector<HTMLTextAreaElement>('#mi-direction')?.value;
      stop?.();
      let dirty = false;
      const { f, n } = fixtures.get(id)!;
      const p = candidate.personality!;
      const count = groups.reduce((n, g) => n + (g.key === 'rehearsal' ? 0 : g.rows.length), 0);
      const address = (u: typeof f) => 'U' + slotAddress(u.dmxUniverse, u.dmxChannel);
      body.innerHTML = `<div class="adapt-mount"><div><small>STUDIO MOUNT · #${n} · ${address(f)}</small>
 <b>${esc(f.name)} · ${esc(f.personality!.name)}</b></div><span aria-hidden="true">→</span><div>
 <small>REPLACEMENT · ${p.channels.length} SLOTS</small><b>${esc(p.name)} · ${esc(p.mode)}</b></div></div>
 <div id="mi-spare"></div>
 ${prior?.holds?.length ? `<div class="adapt-limit"><label><input type="checkbox" id="mi-release-holds"><span>
 <b>Release ${prior.holds.length} saved beam ${prior.holds.length === 1 ? 'target' : 'targets'}</b>
 <small>Keep unchecked to recalculate focus for the new position. Release targets before changing receivers.</small></span></label></div>` : ''}
 ${
   needs.length
     ? `<section><div class="adapt-line"><h3>Reassign ${needs.length} ${needs.length === 1 ? 'passage' : 'passages'}</h3>
</div>
 ${needs.some((n) => !n.targets.length) ? '' : '<p>Manual choices stay pinned. Pin any suggestion to keep it when you try another look.</p>'}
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
      const refresh = (value?: CadSpare) => {
        try {
          if (!current()) throw Error('The drawing changed. Reopen this comparison.');
          if (value && preview.patch !== preview.show)
            withSpare(preview.patch, id, value, new Map(choices).set(id, key));
          render(value);
        } catch (e) {
          const note = body.querySelector<HTMLElement>('#mi-slot-message');
          if (note && e instanceof Error)
            note.textContent = e.message.includes('overlaps') ? 'Address in use' : 'Check the plan';
          warn(e);
        }
      };
      spareEditor(
        body.querySelector<HTMLElement>('#mi-spare')!,
        preview.show,
        f,
        spare,
        needs.filter((n) => !n.targets.length),
        {
          available: () => suggestSpare(preview.patch, id, new Map(choices).set(id, key)),
          add: () => {
            try {
              refresh(suggestSpare(preview.patch, id, new Map(choices).set(id, key)));
            } catch (e) {
              warn(e);
            }
          },
          change: refresh,
          dirty: () => {
            warn(Error('Update the plan to check the new address and position.'));
            if (dirty) return;
            dirty = true;
            stop?.();
            for (const s of body.querySelectorAll('section')) if (!s.closest('#mi-spare')) s.inert = true;
          },
        },
      );
      const fields = needs.map((need, i) => {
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
        if (!need.targets.length) {
          const info = document.createElement('small');
          info.className = 'adapt-blocked';
          info.textContent = blockedSummary(need);
          li.lastElementChild!.append(info);
        }
        const field = document.createElement('select');
        field.setAttribute('aria-label', range + ' · ' + attr + ' destination');
        field.dataset.route = '';
        field.dataset.attr = need.attribute;
        field.dataset.first = String(need.first);
        if (need.playback !== undefined) field.dataset.playback = String(need.playback);
        field.add(new Option(need.targets.length ? 'Choose a fixture' : 'No compatible fixture', ''));
        for (const to of need.targets) {
          const { f, n } = fixtures.get(to)!;
          const name = spare && to === spareId(id) ? 'Extra' : f.name;
          field.add(new Option('#' + n + ' · ' + address(f) + ' · ' + name, to));
        }
        const last = prior?.routes.find(
          (r) => r.first === need.first && r.playback === need.playback && r.attribute === need.attribute,
        );
        const choice = initial ? last?.to : saved[i];
        if (choice && need.targets.includes(choice)) field.value = choice;
        else if (spare && need.targets.length === 1 && need.targets[0] === spareId(id)) {
          field.dataset.suggested = 'Extra';
          field.value = need.targets[0];
        }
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
            ? [
                before && after ? before + ' → ' + after : '',
                routeDistance(show, f, target),
                field.dataset.suggested,
              ]
                .filter(Boolean)
                .join(' · ')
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
      for (const c of checks) c.checked = initial && !!prior?.acknowledged.includes(c.dataset.ack!);
      const update = () => {
        if (dirty) return;
        const missing = needs.find((n) => !n.targets.length);
        if (missing)
          return warn(
            Error(
              missing.reason ?? 'No compatible receiver. Keep the current mode or add a compatible head.',
            ),
          );
        const todo = fields.filter((s) => !s.value).length,
          pending = checks.filter((c) => !c.checked).length;
        if (spare && !fields.some((field) => field.value === spareId(id)))
          return warn(Error('Assign a passage to the extra fixture or remove it.'));
        const muted = new Set([...fields.map((s) => s.value), id]).size;
        stage.disabled = !!(todo || pending);
        status.className = '';
        status.textContent = stage.disabled
          ? [todo ? todo + ' to assign' : '', pending ? pending + ' to review' : '']
              .filter(Boolean)
              .join(' · ')
          : muted + (muted === 1 ? ' fixture stays' : ' fixtures stay') + ' muted until enabled in Patch.';
      };
      body.onchange = (event) => {
        if (
          event.target instanceof HTMLSelectElement ||
          (event.target instanceof HTMLInputElement && event.target.type === 'checkbox')
        )
          update();
      };
      stop = fields.length
        ? routeTools(modal, draft, f, needs, fields, () => !dirty && current(), update, music)
        : undefined;
      const prompt = body.querySelector<HTMLTextAreaElement>('#mi-direction');
      if (prompt && direction !== undefined) prompt.value = direction;
      if (!initial) {
        body.scrollTop = 0;
        body
          .querySelector<HTMLElement>(spare ? '#mi-spare-x' : '#mi-add-spare')
          ?.focus({ preventScroll: true });
      }
      stage.onclick = () => {
        if (dirty || stage.disabled) return;
        try {
          if (!current()) throw Error('The drawing changed. Reopen this comparison.');
          const plan: CadAdaptation = {
            key,
            ...(spare ? { spare } : {}),
            ...(prior?.holds?.length && !body.querySelector<HTMLInputElement>('#mi-release-holds')?.checked
              ? { holds: prior.holds } : {}),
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
    }
    try {
      render(prior?.spare, true);
    } catch (e) {
      if (!prior?.spare) throw e;
      render();
      warn(e);
    }
  } catch (e) {
    warn(e);
  }
  document.body.append(modal);
  modal.showModal();
}
