import type { MotorRequest } from './motorRequest';
import type { Show } from './model';
import type { TravelProbe } from './referenceTravel';
import { showTravel, showTravelCsv, type ShowTravelRow } from './showTravel';
import { rehearseFit, type MotorProposal } from './motorRehearsal';
import { arrival, motorColumns, motorLine, focusMotor, needsReview, tally } from './motorView';
import { clock, download, pad } from './ui';
import './motorPanel.css';

type Desk = {
  signal: AbortSignal;
  draft: () => Show;
  index: () => number;
  probe?: TravelProbe;
  freeze: () => void;
  jump: (i: number, seconds: number) => void;
  inspect: (fixture: number) => void;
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
    rows: ShowTravelRow[] = [];
  let visibleTab = false,
    job: AbortController | undefined,
    proposal: MotorProposal | undefined;
  let notes = new Map<number, string>(),
    message = '',
    fixture = -1;
  const current = () => rows.find((r) => r.index === ctx.index());
  const proposed = () => proposal?.rows.find((r) => r.index === ctx.index());
  const results = () => proposal?.rows ?? rows;
  const checking = () => !!job;
  let requested: MotorRequest | undefined;
  let selection: number[] = [];
  const length = draft.cues.length;
  inp('from').max = inp('to').max = inp('to').value = String(length);
  const list = el('list'),
    table = el('table'),
    progress = el<HTMLProgressElement>('progress');
  const active = () => visibleTab && !ctx.signal.aborted;
  function clearJob() {
    job?.abort();
    job = undefined;
  }
  ctx.signal.addEventListener('abort', clearJob, { once: true });
  function reset() {
    clearJob();
    draft = ctx.draft();
    rows = [];
    proposal = undefined;
    notes.clear();
    message = '';
    inp('show').value = 'all';
    ctx.compare(false);
  }
  function jump(index: number) {
    if (index !== ctx.index()) fixture = -1;
    const r = rows.find((row) => row.index === index);
    if (r) ctx.jump(index, r.at - r.go);
  }
  function detail() {
    const c = (proposed() ?? current())?.checks.find((c) => c.fixture === fixture);
    visible('detail', !!c);
    el('focus').innerHTML = c ? focusMotor(draft, c) : '';
    el('focus').title = el('focus').textContent ?? '';
    for (const item of table.querySelectorAll<HTMLElement>('[data-mt-fixture]'))
      item.setAttribute('aria-pressed', String(Number(item.dataset.mtFixture) === fixture));
  }
  function displayCue() {
    const r = current(),
      after = proposed();
    const i = ctx.index();
    btn('one').disabled = !r?.issues;
    visible('locate', !!r);
    const note =
      message ||
      notes.get(i) ||
      (r?.interrupted
        ? 'This transition runs past the next GO or show end. Checking the last available instant.'
        : '');
    visible('notice', !!note);
    text('notice', note);
    const revised = new Map(after?.checks.map((c) => [c.fixture, c]));
    const checks = r?.checks.slice() ?? [];
    if (after) {
      const gains = new Map(
        checks.map((c) => {
          const next = revised.get(c.fixture)!;
          return [
            c.fixture,
            Number(c.issue && !next.issue) * 1000 + c.lag - next.lag + (c.late - next.late) * 20,
          ];
        }),
      );
      checks.sort((a, b) => gains.get(b.fixture)! - gains.get(a.fixture)!);
    }
    if (!checks.some((c) => c.fixture === fixture)) fixture = checks[0]?.fixture ?? -1;
    text('cue', r ? 'Cue ' + pad(i + 1) + ' · ' + clock(r.at, true) : 'Motor timing');
    text(
      'arrival',
      r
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
        motorColumns + checks.map((c) => motorLine(draft, c, fixture, revised.get(c.fixture))).join('');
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
    text('run', busy ? 'Cancel' : ready ? 'Recheck' : 'Check');
    visible('progress', busy);
    visible('range', inp('scope').value === 'range');
    for (const id of ['scope', 'from', 'to']) inp(id).disabled = busy || review;
    btn('run').disabled = review;
    btn('csv').disabled = !ready || busy;
    visible('filter', ready);
    visible('score', ready);
    visible('solve', ready && !busy && !review && rows.some((r) => r.issues));
    visible('proposal', review);
    if (proposal) {
      const n = proposal.changed.length;
      text('change', n + (n === 1 ? ' cue improved' : ' cues improved') + ' · position parts only');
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
      const sample = (s: Show) =>
        showTravel(s, ids, signal, ctx.probe, (n, total) => {
          progress.max = total;
          progress.value = n;
          state('checking', label + ' ' + n + ' / ' + total);
        });
      if (fit) {
        const result = await rehearseFit(draft, rows, one ? ctx.index() : undefined, sample, signal);
        signal.throwIfAborted();
        notes = result.notes;
        if (result.changed.length) {
          proposal = result;
          fixture = -1;
          inp('show').value = 'all';
          ctx.compare(true);
          jump(result.changed[0]);
          ctx.say('Compare Draft and Proposal on stage. Add to draft to edit the new position parts.');
        } else {
          const first = notes.keys().next().value;
          if (!notes.has(ctx.index()) && first !== undefined) jump(first);
          ctx.say('No verified improvement. Select a flagged cue for the reason.', true);
        }
      } else {
        const report = await sample(draft);
        signal.throwIfAborted();
        if (!report[0]?.checks.length)
          throw Error('Enable a motorized fixture and raise its group and master levels to rehearse.');
        rows = report;
        fixture = -1;
        const focus = current() ?? rows.find(needsReview) ?? rows[0];
        jump(focus.index);
        ctx.say(
          'Draft simulation · Select a cue to locate its arrival. Inspect a fixture for precise timing.',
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
  listen('run', () => void check());
  listen('fit', () => void check(true));
  listen('one', () => void check(true, true));
  listen('locate', () => jump(ctx.index()));
  listen('inspect', () => ctx.inspect(fixture));
  listen('csv', () =>
    download(
      draft.name + '.motors.csv',
      showTravelCsv(draft, rows, proposal?.rows),
      'text/csv;charset=utf-8',
    ),
  );
  listen('discard', () => {
    proposal = undefined;
    notes.clear();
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
    proposal = undefined;
    inp('show').value = 'all';
    ctx.compare(false);
    ctx.revise(draft, 'Motor timing added. Open Parts to edit or apply to keep the draft.');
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
        void check().then(() => {
          if (!plan.fit || !active() || !rows.length || job || proposal || draft !== ctx.draft()) return;
          if (rows.some((r) => r.issues)) void check(true);
          else ctx.say('No flagged motors in the checked cues.');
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
    preview: () => (visibleTab ? proposal?.show : undefined),
  };
}
