import {
  checkTravel,
  fitTravel,
  travelCsv,
  withMotor,
  type Rehearsal,
  type TravelProbe,
} from './referenceTravel';
import { frameTimes, type Study, type Placement } from './referenceScore';
import { musicLabels } from './referenceTiming';
import { hasMotor } from './fixtureRates';
import { buildPatch } from './patch';
import type { Show } from './model';
import { esc, pad, clock, download } from './ui';

type Options = {
  state: () => { study: Study; place: Placement };
  draft: () => Show;
  selected: () => number;
  locate: (index: number) => void;
  update: (study: Study) => void;
  compile: (study: Study) => Show;
  act: (id: string, fn: () => void, event?: string) => void;
  run: (job: (signal: AbortSignal) => Promise<void>) => Promise<void>;
  status: (text: string, warn?: boolean) => void;
  play: (from: number, to: number) => void;
  view: (proposal: boolean) => void;
  probe?: TravelProbe;
};
const get = (id: string) => document.getElementById('rf-' + id)!;
const field = (id: string) => get(id) as HTMLInputElement;
const button = (id: string) => get(id) as HTMLButtonElement;
const deg = (n: number) => n.toFixed(1) + '°';
const sec = (n: number) => String(+n.toFixed(4)) + ' s';
const compare = (a: string, b?: string) => (b === undefined || a === b ? a : a + ' → ' + b);
const tone = (warn: boolean) => (warn ? 'rf-review' : 'rf-clear');

export function travelPanel({
  state,
  draft,
  selected,
  locate,
  update,
  compile,
  act,
  run,
  status,
  play,
  view,
  probe,
}: Options) {
  let check: Rehearsal | undefined, proposal: Rehearsal | undefined;
  const records = get('travel-data');
  const motors = draft().fixtures.some((f) => f.enabled && hasMotor(f));
  const active = () => !get('motors-view').hidden;
  const display = () => proposal ?? check;

  const wipe = () => {
    check = undefined;
    proposal = undefined;
    records.replaceChildren();
  };
  let patchWarning = '';
  function overview() {
    const data = display();
    const rows = data?.landings.slice(1) ?? [];
    records.replaceChildren();
    if (!data || !rows[0]?.checks.length) {
      const p = document.createElement('p');
      p.textContent = !data
        ? 'Check travel to compare motor positions at the end of each fade.'
        : 'No active pan or tilt channels to check. Review the patch, group levels and master.';
      records.append(p);
      return;
    }
    const max = Math.max(2, ...rows.map((r) => r.lag), ...check!.landings.map((r) => r.lag));
    const bar = (v: number) => `<i class="${v > 2 ? 'rf-high' : ''}" style="height:${(v * 100) / max}%"></i>`;
    records.innerHTML = rows
      .map((r) => {
        const f = data.study.frames[r.index],
          old = check!.landings[r.index];
        return `<button type="button" data-travel="${r.index}" title="${esc(f.label)} · ${sec(r.at)}">
      <b>${pad(r.index + 1)} · ${f.music ? musicLabels[f.music.kind] : clock(r.at, true)}</b>
      <div class="rf-motor-graph">${proposal ? bar(old.lag) : ''}${bar(r.lag)}</div>
      <span class="${tone(r.issues > 0)}">${compare(deg(old.lag), deg(r.lag))}</span>
      <small>${r.issues} / ${r.checks.length} flagged</small></button>`;
      })
      .join('');
    for (const el of records.querySelectorAll<HTMLButtonElement>('button'))
      el.onclick = () => locate(Number(el.dataset.travel));
  }
  function refresh() {
    if (!active()) return;
    const { place, study } = state(),
      j = selected();
    const data = display();
    const current = data?.study ?? study;
    const row = data?.landings[j],
      before = check?.landings[j],
      f = current.frames[j];
    const timing = frameTimes(current, place)[j];
    const count = data?.landings[0]?.checks.length ?? 0;
    button('travel-csv').disabled = !count;
    button('propose-travel').disabled = !count || !!proposal;
    get('travel-actions').hidden = !!proposal;
    button('play-travel').disabled = !j;
    button('put-motor').disabled = !motors || !j || f.locked || !!proposal;
    button('free-motor').disabled = !f.motor || f.locked || !!proposal;
    get('travel-choice').hidden = !proposal;
    get('manual-move').hidden = !!proposal || !j || f.locked || (!motors && !f.motor);
    field('motor-time').value = String(f.motor?.duration ?? 1);
    field('motor-settle').value = String(f.motor?.settle ?? 0.4);
    get('travel-name').textContent = pad(j + 1) + ' · ' + f.label;
    get('travel-at').textContent = sec(timing.at);
    get('travel-go').textContent = !j
      ? 'The opening look sets the start position.'
      : (f.locked ? 'Locked · ' : '') +
        (f.motor
          ? 'GO ' +
            sec(timing.go) +
            ' · ' +
            sec(f.motor.duration) +
            ' move · ' +
            sec(f.motor.settle) +
            ' settle · light starts ' +
            sec(timing.at - timing.lightFade!)
          : 'Position follows the ' +
            sec(timing.fade) +
            ' light fade.' +
            (f.locked || proposal ? '' : ' Set a separate move and settle time below.'));
    if (!records.childElementCount) overview();
    const issueCount = (x: Rehearsal) => x.landings.slice(1).reduce((a, r) => a + r.issues, 0);
    get('travel-status').textContent = !data
      ? 'Rehearse pan and tilt on the main timeline. Check for short moves, clipped axes and simulated misses over 2°.'
      : !count
        ? 'No active motor channels. LED strips without motors need no lead.'
        : patchWarning +
          count +
          ' motors · ' +
          compare(String(issueCount(check!)), String(issueCount(data))) +
          ' flagged arrivals · ' +
          (row?.measured ?? 0) +
          ' with entered rates on this look.';
    if (proposal) {
      const n = proposal.study.frames.filter((f, i) => f !== study.frames[i]).length;
      get('travel-note').textContent =
        n +
        (n === 1 ? ' move' : ' moves') +
        ' revised. Compare Draft and Proposal on stage. Verify visible travel before keeping.';
    }
    get('travel-stat').innerHTML =
      row && before && j && count
        ? `<div><small>Worst axis miss</small><strong class="${tone(row.lag > 2)}">${compare(deg(before.lag), deg(row.lag))}</strong></div>
   <div><small>Time short</small><strong class="${tone(row.late > 0.00001)}">${compare(sec(before.late), sec(row.late))}</strong></div>`
        : '';
    get('travel-list').innerHTML =
      !j || !row
        ? ''
        : row.checks
            .slice(0, 30)
            .map((r) => {
              const fixture = data!.show.fixtures[r.fixture];
              return `<article><b class="${tone(r.issue)}">${pad(r.fixture + 1)} · ${esc(fixture.name)}${r.clipped ? ' · clipped' : ''}</b>
     <small>Pan ${deg(r.startPan)} → ${deg(r.targetPan)} · Tilt ${deg(r.startTilt)} → ${deg(r.targetTilt)}</small>
     <small>${r.measured ? 'Entered' : 'Estimated'} · ${sec(r.rateSeconds)} travel minimum · ${deg(r.lag)} miss${r.late > 0.00001 ? ' · ' + sec(r.late) + ' short' : ''}</small></article>`;
            })
            .join('') +
          (count > 30 ? '<small>First 30 shown. CSV includes every checked fixture.</small>' : '');
    for (const node of records.querySelectorAll<HTMLButtonElement>('button')) {
      const yes = node.dataset.travel === String(j);
      node.setAttribute('aria-pressed', String(yes));
      if (yes) node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  function show(next?: Rehearsal) {
    proposal = next;
    view(!!next);
    overview();
    refresh();
  }
  async function inspect(signal: AbortSignal) {
    const { study, place } = state();
    if (study.frames.length < 2) throw Error('Add another look to rehearse travel.');
    status('Rehearsing the main timeline with the patched axes…');
    const result = await checkTravel(draft(), study, place, signal, probe);
    signal.throwIfAborted();
    patchWarning = buildPatch(result.show.fixtures).valid
      ? ''
      : 'Patch conflicts · verify assignments before output. ';
    check = result;
    show();
    const rows = result.landings.slice(1);
    const worst = rows.reduce((a, r) =>
      r.issues > a.issues || (r.issues === a.issues && r.lag > a.lag) ? r : a,
    );
    if (!selected()) locate(worst.index);
    status('Travel check complete. Estimates exclude live overrides and physical feedback.');
  }
  async function propose(signal: AbortSignal, selection?: number[]) {
    if (!check) return;
    const scope = field('travel-scope').value;
    const ids =
      selection ??
      check.landings
        .filter((r) =>
          scope === 'here'
            ? r.index === selected()
            : scope === 'drops'
              ? check!.study.frames[r.index].music?.kind === 'drop'
              : true,
        )
        .map((r) => r.index);
    status('Testing earlier moves against the same light arrivals…');
    const result = await fitTravel(check, state().place, ids, compile, signal, probe);
    signal.throwIfAborted();
    show(result);
    locate(selected());
    status('Earlier position parts are in Proposal. Keep to add them to the draft.');
  }
  act('rf-check-travel', () => void run(inspect));
  act('rf-propose-travel', () => void run(propose));
  const rehearse = (indices?: number[]) =>
    void run(async (signal) => {
      await inspect(signal);
      signal.throwIfAborted();
      if (
        check?.landings.some(
          (r) =>
            r.index &&
            (!indices || indices.includes(r.index)) &&
            r.issues &&
            !check!.study.frames[r.index].motor &&
            !check!.study.frames[r.index].locked,
        )
      )
        await propose(signal, indices);
    });
  act('rf-keep-travel', () => {
    if (!proposal) return;
    const next = proposal;
    update(next.study);
    check = { ...next, show: draft() };
    show();
    status('Position changes kept. Undo restores the previous draft.');
  });
  act('rf-drop-travel', () => {
    show();
    locate(selected());
    status('Draft restored.');
  });
  act('rf-put-motor', () => {
    update(
      withMotor(state().study, selected(), {
        duration: field('motor-time').valueAsNumber,
        settle: field('motor-settle').valueAsNumber,
      }),
    );
    status('Move set. Run Check travel to inspect the result.');
  });
  act('rf-free-motor', () => {
    update(withMotor(state().study, selected()));
    status('Position follows the light fade.');
  });
  act('rf-play-travel', () => {
    const { place, study } = state();
    const times = frameTimes(
      button('try').getAttribute('aria-pressed') === 'true' && proposal ? proposal.study : study,
      place,
    );
    const { go, at } = times[selected()];
    play(Math.max(place.start, Math.min(go - 0.6, at - 2)), Math.min(place.start + place.length, at + 1.2));
  });
  act('rf-travel-csv', () => {
    if (check) download('Motor rehearsal.csv', travelCsv(check, proposal), 'text/csv');
  });
  return { refresh, wipe, rehearse, proposal: () => proposal };
}
