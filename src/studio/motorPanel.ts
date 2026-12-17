import type { MotorRequest } from './motorRequest';
import type { Show } from './model';
import type { TravelProbe } from './referenceTravel';
import { showTravel, showTravelCsv, type ShowTravelRow } from './showTravel';
import { rehearseFit, type MotorProposal } from './motorRehearsal';
import { arrival, motorColumns, motorLine, focusMotor, needsReview, tally } from './motorView';
import { clock, download, pad } from './ui';
import { canLimitZoom, hasMotor } from './fixtureRates';
import { zoomArrivals, zoomFrame, type ZoomArrival, type ZoomCheck } from './zoomArrivals';
import { rehearseZoomFit, type ZoomProposal } from './zoomFitting';
import { focusZoom, lensPlot, zoomColumns, zoomCsv, zoomLine } from './zoomView';
import type { TravelCheck } from './referenceTravel';
import './motorPanel.css';

type Check = TravelCheck | ZoomCheck;
type Report = ShowTravelRow[] | ZoomArrival[];
const zoomReport = (rows: Report): rows is ZoomArrival[] => !!rows.length && 'unmeasured' in rows[0];
const error = (c: Check) => ('lag' in c ? c.lag : c.error);

type Desk = {
  signal: AbortSignal;
  draft: () => Show;
  index: () => number;
  probe?: TravelProbe;
  source: string;
  freeze: () => void;
  jump: (i: number, seconds: number) => void;
  inspect: (fixture: number, zoom: boolean) => void;
  revise: (show: Show, message: string) => void;
  compare: (preview: boolean) => void;
  say: (message: string, warn?: boolean) => void;
};

export function mountMotors(root: HTMLElement, ctx: Desk) {
  const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#mt-' + id)!;
  const btn = (id: string) => el<HTMLButtonElement>(id);
  const inp = (id: string) => el<HTMLInputElement>(id);
  const visible = (id: string, show: boolean) => {
    el(id).hidden = !show;
  };
  const text = (id: string, label: string) => {
    el(id).textContent = label;
  };
  const state = (name: string, message: string) => {
    el('state').dataset.state = name;
    text('state', message);
  };
  let draft = ctx.draft(),
    rows: Report = [];
  const hasPosition = draft.fixtures.some((f) => f.enabled && hasMotor(f));
  const hasZoom = draft.fixtures.some((f) => f.enabled && canLimitZoom(f));
  let zoom = hasZoom && !hasPosition;
  const positionHint = el('hint').textContent!;
  const fitAvailable = (row: Report[number]) =>
    'unmeasured' in row
      ? row.checks.some((c) => c.issue && c.measured && c.rangeKnown && !c.clipped)
      : row.issues > 0;
  let visibleTab = false,
    job: AbortController | undefined,
    proposal: MotorProposal | ZoomProposal | undefined;
  let notes = new Map<number, string>(),
    message = '',
    fixture = -1;
  const current = () => rows.find((r) => r.index === ctx.index());
  const proposed = () => proposal?.rows.find((r) => r.index === ctx.index());
  const results = () => proposal?.rows ?? rows;
  const checking = () => !!job;
  let requested: MotorRequest | undefined;
  let generation = 0;
  let beforeSide = false;
  let selection: number[] = [];
  const length = draft.cues.length;
  inp('from').max = inp('to').max = inp('to').value = String(length);
  const list = el('list'),
    table = el('table'),
    progress = el<HTMLProgressElement>('progress');
  const active = () => visibleTab && !ctx.signal.aborted;
  function clearJob() {
    generation++;
    job?.abort();
    job = undefined;
  }
  ctx.signal.addEventListener('abort', clearJob, { once: true });
  function reset() {
    clearJob();
    draft = ctx.draft();
    fixture = -1;
    rows = [];
    proposal = undefined;
    beforeSide = false;
    notes.clear();
    message = '';
    inp('show').value = 'all';
    ctx.compare(false);
  }
  function jump(index: number) {
    if (index !== ctx.index()) fixture = -1;
    const r = rows.find((row) => row.index === index);
    if (r) ctx.jump(index, 'missed' in r && r.missed ? 0 : r.at - r.go);
  }
  function detail() {
    const c = ((beforeSide ? undefined : proposed()) ?? current())?.checks.find((c) => c.fixture === fixture);
    visible('detail', !!c);
    const original = current()?.checks.find((x) => x.fixture === fixture);
    const lens = original && 'actualZoom' in original ? original : undefined;
    visible('lens', !!lens);
    el('lens').innerHTML = lens
      ? lensPlot(draft, lens, proposal && !beforeSide && c && 'actualZoom' in c ? c : undefined)
      : '';
    el('focus').innerHTML = c ? ('actualZoom' in c ? focusZoom(draft, c) : focusMotor(draft, c)) : '';
    let change = '';
    if (proposal && lens) {
      const id = draft.fixtures[lens.fixture].id;
      const cue = proposal.show.cues[ctx.index()];
      const mark = cue.marks?.[id];
      const lead = cue.transition?.parts?.find((p) => p.lanes.includes('zoom') && p.fixtures?.includes(id));
      if (mark && mark !== draft.cues[ctx.index()].marks?.[id] && mark.lanes.includes('zoom'))
        change = 'Move in black · ' + +mark.duration.toFixed(3) + ' s';
      else if (lead && !draft.cues[ctx.index()].transition?.parts?.includes(lead))
        change = 'Zoom lead · ' + +lead.duration.toFixed(3) + ' s';
    }
    text('action', change);
    visible('action', !!change);
    el('focus').title = el('focus').textContent ?? '';
    for (const item of table.querySelectorAll<HTMLElement>('[data-mt-fixture]'))
      item.setAttribute('aria-pressed', String(Number(item.dataset.mtFixture) === fixture));
  }
  function displayCue() {
    const r = current(),
      after = beforeSide ? undefined : proposed();
    const i = ctx.index();
    btn('one').disabled = !r || !fitAvailable(r);
    visible('locate', !!r && !('missed' in r && r.missed));
    const note =
      message ||
      notes.get(i) ||
      (r && 'missed' in r && r.missed
        ? 'This cue falls between 40 Hz frames. No arrival was sampled.'
        : r?.interrupted
          ? 'This transition runs past the next GO or show end. Checking the last available instant.'
          : '');
    visible('notice', !!note);
    text('notice', note);
    const revised = new Map<number, Check>();
    for (const c of after?.checks ?? []) revised.set(c.fixture, c);
    const checks: Check[] = r?.checks.slice() ?? [];
    if (zoom)
      checks.sort(
        (a, b) =>
          Number(b.issue) - Number(a.issue) ||
          Number(b.measured) - Number(a.measured) ||
          b.late - a.late ||
          error(b) - error(a),
      );
    if (after) {
      const gains = new Map(
        checks.map((c) => {
          const next = revised.get(c.fixture)!;
          return [
            c.fixture,
            Number(c.issue && !next.issue) * 1000 + error(c) - error(next) + (c.late - next.late) * 20,
          ];
        }),
      );
      checks.sort((a, b) => gains.get(b.fixture)! - gains.get(a.fixture)!);
    }
    if (!checks.some((c) => c.fixture === fixture)) fixture = checks[0]?.fixture ?? -1;
    const side = proposal ? (beforeSide ? 'Draft · ' : 'Proposal · ') : '';
    text('cue', r ? side + 'Cue ' + pad(i + 1) + ' · ' + clock(r.at, true) : 'Motor timing');
    text(
      'arrival',
      r && 'unmeasured' in r
        ? checks.length +
            ' lenses · ' +
            (checks.length - r.unmeasured) +
            ' rates entered · ' +
            r.unmeasured +
            ' unknown'
        : r
          ? checks.length +
            ' motors · ' +
            r.measured +
            ' entered · ' +
            (checks.length - r.measured) +
            ' estimated'
          : '',
    );
    if (!r) {
      const reason = job
        ? 'Sampling fixture motion…'
        : !rows.length
          ? 'Run the motor check to see individual arrivals.'
          : !i
            ? 'The opener has no preceding move. Choose an incoming cue.'
            : 'Select a cue in the checked range.';
      table.innerHTML = '<p>' + reason + '</p>';
    } else {
      table.innerHTML =
        (zoom ? zoomColumns : motorColumns) +
        checks
          .map((c) => {
            const next = revised.get(c.fixture);
            return 'actualZoom' in c
              ? zoomLine(draft, c, fixture, next && 'actualZoom' in next ? next : undefined)
              : motorLine(draft, c, fixture, next && 'lag' in next ? next : undefined);
          })
          .join('');
    }
    table.scrollTop = 0;
    detail();
    const chosen = table.querySelector<HTMLElement>('[aria-pressed=true]');
    if (chosen && chosen.offsetTop > table.clientHeight) table.scrollTop = chosen.offsetTop - 32;
  }
  function render() {
    if (!active()) return;
    const busy = checking(),
      ready = !!rows.length,
      review = !!proposal;
    if (!busy)
      state(
        review ? 'proposal' : ready ? 'ready' : 'idle',
        review ? 'Proposal' : ready ? 'Draft checked' : 'Ready',
      );
    visible('axis', hasZoom);
    visible('clock', zoom);
    text('clock', '40 Hz · ' + ctx.source + (draft.take?.length ? ' + recorded take' : ''));
    for (const key of ['zoom', 'position']) {
      btn(key).setAttribute('aria-pressed', String(zoom === (key === 'zoom')));
      btn(key).disabled = review || (key === 'position' && !hasPosition);
    }
    visible('pan-guide', !zoom);
    visible('zoom-guide', zoom);
    text('hint', zoom ? 'Try earlier zoom or a move in darkness. Keep GO times and levels.' : positionHint);
    text('run', busy ? 'Cancel' : ready ? 'Recheck' : 'Check');
    visible('progress', busy);
    visible('range', inp('scope').value === 'range');
    for (const id of ['scope', 'from', 'to']) inp(id).disabled = busy || review;
    btn('run').disabled = review;
    btn('csv').disabled = !ready || busy;
    visible('filter', ready);
    visible('score', ready);
    visible('solve', ready && !busy && !review && rows.some(fitAvailable));
    visible('proposal', review);
    if (proposal) {
      const n = proposal.changed.length;
      text(
        'change',
        n +
          (n === 1 ? ' cue improved' : ' cues improved') +
          (zoom ? ' · zoom only' : ' · position parts only'),
      );
    }
    el('score').innerHTML = ready ? tally(rows, proposal?.rows) : '';
    const filter = inp('show').value;
    inp('show').querySelector<HTMLOptionElement>('[value=changed]')!.disabled = !review;
    const shown = rows
      .map((r, k) => {
        const better = !!proposal?.changed.includes(r.index);
        if ((filter === 'changed' && !better) || (filter === 'risk' && !needsReview(results()[k]))) return '';
        return arrival(draft, r, ctx.index(), proposal?.rows[k], better);
      })
      .join('');
    list.innerHTML = shown || (ready ? '<small>No arrivals in this filter.</small>' : '');
    displayCue();
  }
  async function check(fit = false, one = false) {
    ctx.freeze();
    if (job) {
      clearJob();
      message = 'Check canceled. The draft is unchanged.';
      render();
      return;
    }
    if (!fit) reset();
    message = '';
    const task = (job = new AbortController());
    const { signal } = task;
    const label = fit ? 'Fitting' : 'Checking';
    state('checking', label + '…');
    progress.value = 0;
    render();
    try {
      if (length < 2) throw Error('Add a second cue to rehearse a move.');
      const range = inp('scope').value === 'range';
      const a = range ? inp('from').valueAsNumber : 2,
        b = range ? inp('to').valueAsNumber : length;
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 2 || b > length || b < a)
        throw Error('Enter an increasing range from cue 2 to ' + length + '.');
      const ids =
        inp('scope').value === 'selection'
          ? selection
          : Array.from({ length: b - a + 1 }, (_, i) => a + i - 1);
      const update = (n: number, total: number) => {
        if (job !== task) return;
        progress.max = Math.max(1, total);
        progress.value = n;
        state(
          'checking',
          label + ' ' + (zoom ? Math.floor((100 * n) / progress.max) + '%' : n + ' / ' + total),
        );
      };
      const positions = (s: Show) => showTravel(s, ids, signal, ctx.probe, update);
      const lenses = (s: Show, indices: number[]) => zoomArrivals(s, indices, signal, update, ctx.probe);
      if (fit) {
        const only = one ? ctx.index() : undefined;
        const result = zoomReport(rows)
          ? await rehearseZoomFit(draft, rows, only, lenses, signal)
          : await rehearseFit(draft, rows, only, positions, signal);
        signal.throwIfAborted();
        notes = result.notes;
        if (result.changed.length) {
          proposal = result;
          fixture = -1;
          inp('show').value = 'all';
          ctx.compare(true);
          jump(result.changed[0]);
          ctx.say(
            zoom
              ? 'Compare the lens traces. Add to draft to edit the new zoom timing.'
              : 'Compare Draft and Proposal on stage. Add to draft to edit the new position parts.',
          );
        } else {
          const first = notes.keys().next().value;
          if (!notes.has(ctx.index()) && first !== undefined) jump(first);
          ctx.say('No verified improvement. Select a flagged cue for the reason.', true);
        }
      } else {
        const report = zoom ? await lenses(draft, ids) : await positions(draft);
        signal.throwIfAborted();
        if (!report.some((r) => r.checks.length || ('missed' in r && r.missed)))
          throw Error(
            zoom
              ? 'Enable a fixture with zoom and raise its group and master levels.'
              : 'Enable a motorized fixture and raise its group and master levels to rehearse.',
          );
        rows = report;
        fixture = -1;
        const focus =
          (zoom ? rows.find((r) => r.issues) : undefined) ?? current() ?? rows.find(needsReview) ?? rows[0];
        jump(focus.index);
        ctx.say(
          zoom
            ? 'Zoom simulation from show start · Select a lens to compare its request and arrival.'
            : 'Draft simulation · Select a cue to locate its arrival. Inspect a fixture for precise timing.',
        );
      }
    } catch (e) {
      if (!signal.aborted) message = e instanceof Error ? e.message : String(e);
    } finally {
      if (job === task) {
        job = undefined;
        render();
      }
    }
  }
  function listen(id: string, fn: () => void) {
    btn(id).onclick = () => {
      try {
        fn();
      } catch (e) {
        ctx.say(e instanceof Error ? e.message : String(e), true);
      }
    };
  }
  for (const key of ['position', 'zoom'])
    listen(key, () => {
      if ((key === 'zoom') === zoom || proposal) return;
      reset();
      zoom = key === 'zoom';
      void check();
    });
  listen('run', () => void check());
  listen('fit', () => void check(true));
  listen('one', () => void check(true, true));
  listen('locate', () => jump(ctx.index()));
  listen('inspect', () => ctx.inspect(fixture, zoom));
  listen('csv', () =>
    download(
      draft.name + (zoom ? '.zoom.csv' : '.motors.csv'),
      zoomReport(rows)
        ? zoomCsv(draft, rows, proposal && zoomReport(proposal.rows) ? proposal.rows : undefined)
        : showTravelCsv(draft, rows, proposal && !zoomReport(proposal.rows) ? proposal.rows : undefined),
      'text/csv;charset=utf-8',
    ),
  );
  listen('discard', () => {
    proposal = undefined;
    notes.clear();
    beforeSide = false;
    message = '';
    inp('show').value = 'all';
    ctx.compare(false);
    render();
    ctx.say('Proposal discarded. The timing draft is unchanged.');
  });
  listen('accept', () => {
    if (!proposal || draft !== ctx.draft()) return;
    const proposed = proposal;
    draft = proposed.show;
    rows = proposed.rows;
    beforeSide = false;
    proposal = undefined;
    inp('show').value = 'all';
    ctx.compare(false);
    ctx.revise(
      draft,
      zoom
        ? 'Zoom added to draft. Review Parts and Move in black before applying.'
        : 'Motor timing added. Open Parts to edit or apply to keep the draft.',
    );
    render();
  });
  for (const id of ['scope', 'from', 'to'])
    inp(id).onchange = () => {
      reset();
      render();
    };
  inp('show').onchange = render;
  list.onclick = (e) => {
    const item = (e.target as Element).closest<HTMLElement>('[data-mt-cue]');
    if (item) {
      fixture = -1;
      jump(Number(item.dataset.mtCue));
    }
  };
  table.onclick = (e) => {
    const item = (e.target as Element).closest<HTMLElement>('[data-mt-fixture]');
    if (item) {
      fixture = Number(item.dataset.mtFixture);
      detail();
    }
  };
  return {
    request(plan: MotorRequest) {
      requested = plan;
    },
    open(on: boolean) {
      if (on === visibleTab) return;
      visibleTab = on;
      visible('side', on);
      visible('dock', on);
      if (!on) {
        clearJob();
        ctx.compare(false);
        return;
      }
      ctx.freeze();
      if (requested) {
        const plan = requested;
        requested = undefined;
        reset();
        zoom = plan.axis === 'zoom' || (hasZoom && !hasPosition);
        selection = plan.indices;
        const first = selection[0] + 1,
          last = selection[selection.length - 1] + 1;
        const subset = last - first + 1 !== selection.length;
        const option = inp('scope').querySelector<HTMLOptionElement>('[value=selection]')!;
        option.hidden = !subset;
        option.textContent = selection.length + ' selected cues';
        inp('scope').value = subset ? 'selection' : selection.length === length - 1 ? 'all' : 'range';
        inp('from').value = String(first);
        inp('to').value = String(last);
        const scan = check();
        const request = generation;
        void scan.then(() => {
          if (generation !== request) return;
          if (!plan.fit || !active() || !rows.length || job || proposal || draft !== ctx.draft()) return;
          if (rows.some(fitAvailable)) void check(true);
          else
            ctx.say(
              zoom
                ? 'No automatic zoom fit available. Review the lens rates and limits.'
                : 'No flagged motors in the checked cues.',
            );
        });
        return;
      }
      if (draft !== ctx.draft()) reset();
      ctx.compare(!!proposal);
      if (!rows.length) void check();
      else render();
    },
    refresh() {
      if (!active()) return;
      if (draft !== ctx.draft()) {
        reset();
        void check();
        return;
      }
      for (const item of list.querySelectorAll<HTMLElement>('[data-mt-cue]'))
        item.setAttribute('aria-pressed', String(Number(item.dataset.mtCue) === ctx.index()));
      displayCue();
    },
    showSide(before: boolean) {
      beforeSide = before;
      if (active()) displayCue();
    },
    frame(show: Show, at: number) {
      if (!visibleTab || !zoom) return;
      const row = show === draft ? current() : show === proposal?.show ? proposed() : undefined;
      return row && 'unmeasured' in row ? zoomFrame(row, at) : undefined;
    },
    preview: () => (visibleTab ? proposal?.show : undefined),
  };
}
