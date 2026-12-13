import { priorities, rankTours, recommendTour, type Key } from './tourRank';
import type { Show } from './model';
import { esc, icon } from './ui';
import type { Probe } from './tourAudit';
import type { Transfer } from './tourData';
import { compareTours, type TourOption } from './tourOptions';

export class TourChoices {
  private plans?: TourOption[];
  private request?: AbortController;
  private order: Key = 'changes';
  private selected = -1;
  private aiPick = -1;
  private brief = 'Keep the moving heads and use the full stage. Preserve quiet looks.';

  constructor(
    private readonly ai: boolean,
    private readonly music?: Probe,
  ) {}
  cancel() {
    this.request?.abort();
    this.request = undefined;
  }
  reset() {
    this.cancel();
    this.plans = undefined;
    this.aiPick = this.selected = -1;
  }
  open(panel: HTMLElement, source: Show, transfer: Transfer, apply: (choice: TourOption) => void) {
    this.cancel();
    const q = <T extends HTMLElement = HTMLElement>(id: string) => panel.querySelector<T>('#tr-' + id)!;
    const run = async () => {
      const loading = (this.request = new AbortController());
      panel.innerHTML = `<div class="tr-line"><h3>Compare maps</h3><button id="tr-stop" class="box">Stop</button></div>
       <p>Trying assignments with your current pins and group routes.</p><progress id="tr-meter"></progress><p id="tr-comparing" role="status">Preparing alternatives…</p>`;
      q('stop').onclick = () => {
        this.cancel();
        panel.innerHTML =
          '<p>Comparison stopped. The draft is unchanged.</p><button class="box" id="tr-retry">Compare again</button>';
        q('retry').onclick = run;
      };
      try {
        const plans = await compareTours(
          source,
          transfer,
          loading.signal,
          (done, total) => {
            if (loading.signal.aborted) return;
            q<HTMLProgressElement>('meter').value = done / total;
            q('comparing').textContent = done + ' of ' + total + ' looks across all maps';
          },
          this.music,
        );
        if (loading.signal.aborted) return;
        this.plans = plans;
        show();
      } catch (e) {
        if (!loading.signal.aborted) {
          panel.innerHTML =
            '<p class="tr-warn" role="alert">' + esc(e instanceof Error ? e.message : String(e)) + '</p>';
        }
      } finally {
        if (this.request === loading) this.request = undefined;
      }
    };
    const show = () => {
      const plans = this.plans!;
      if (plans.length < 2) {
        panel.innerHTML = `<h3>One distinct map</h3><p>Other match methods give the same assignments or cannot fit this show. Check your pins and group routes.</p>`;
        return;
      }
      const looks = plans[0].looks;
      const all = source.cues.length + (source.executors ?? []).reduce((a, x) => a + x.steps.length, 0);
      panel.innerHTML = `<div class="tr-line"><h3>Compare ${plans.length} maps</h3><small>${looks} / ${all} looks</small></div>
       <p>Compare the same ${looks === all ? 'cues and steps' : 'sample of looks'} on each rig. Lost looks rank last. Run the full check in Review.</p>
       <select id="tr-order" aria-label="Rank mapping options">${Object.entries(priorities)
         .map(([k, v]) => '<option value="' + k + '">' + v + '</option>')
         .join('')}</select>
       ${
         this.ai
           ? `<div class="tr-prompt">
         <textarea id="tr-brief" aria-label="Lighting goal" maxlength="1000" rows="2">${esc(this.brief)}</textarea>
         <button id="tr-recommend" class="box">${icon('Sparkles', 14)}Recommend with AI</button>
         <small id="tr-model" role="status"></small>
       </div>`
           : ''
       }
       <div id="tr-results"></div>
       <small class="tr-guide">Δ is the average absolute difference in mean pixel level, in percentage points. Quiet looks are the dimmest quarter of the original samples. Dark fixtures never lit in these samples. Moving heads count source movers with a moving destination.</small>`;
      const order = q<HTMLSelectElement>('order');
      order.value = this.order;
      const display = () => {
        const rows = rankTours(plans, this.order);
        if (this.selected < 0) this.selected = rows[0].i;
        const result = q('results');
        result.innerHTML = rows
          .map(({ o, i }, j) => {
            const badge = i === this.aiPick ? 'AI pick' : j === 0 ? 'Top match' : '';
            const open = this.selected === i;
            return `<div class="tr-card ${open ? 'chosen' : ''}">
            <button class="tr-score" data-plan="${i}" aria-expanded="${open}">
             <span class="tr-line"><strong>${esc(o.title)}</strong>${badge ? '<em>' + badge + '</em>' : ''}</span>
             <span class="tr-line tr-scoreline"><span>${o.assigned} assigned</span><span>${o.changes} flagged</span><span>Δ ${o.error.toFixed(1)}</span></span>
            </button>
            ${
              open
                ? `<div class="tr-report">
              <div><span>Sources matched</span><b>${o.matched} / ${source.fixtures.length}</b></div>
              <div><span>Moving heads retained</span><b>${o.motion}</b></div>
              <div><span>Changed types</span><b>${o.types}</b></div>
              <div><span>Quietest looks · Δ</span><b>${o.quiet.toFixed(1)} pp</b></div>
              <div><span>Lost looks</span><b>${o.lost}</b></div>
              <div><span>Dark fixtures</span><b>${o.unused}</b></div>
              ${o.commands ? `<code>${esc(o.commands)}</code><button id="tr-adopt" class="box">${icon('Play', 14)}Try this map</button>` : '<small>Already in the draft</small>'}
            </div>`
                : ''
            }
           </div>`;
          })
          .join('');
        result.querySelectorAll<HTMLButtonElement>('[data-plan]').forEach(
          (b) =>
            (b.onclick = () => {
              this.selected = Number(b.dataset.plan);
              display();
              reveal();
            }),
        );
        if (q('adopt')) q('adopt').onclick = () => apply(plans[this.selected]);
      };
      const reveal = () => panel.querySelector('.tr-card.chosen')?.scrollIntoView({ block: 'nearest' });
      order.onchange = () => {
        this.order = order.value as Key;
        this.selected = -1;
        this.aiPick = -1;
        if (q('model')) q('model').textContent = '';
        display();
      };
      display();
      if (!this.ai) return;
      const brief = q<HTMLTextAreaElement>('brief');
      brief.oninput = () => {
        this.brief = brief.value;
        if (this.aiPick >= 0) {
          this.aiPick = -1;
          display();
        }
        q('model').textContent = '';
      };
      q('recommend').onclick = async () => {
        const controller = (this.request = new AbortController());
        const busy = (v: boolean) => {
          q<HTMLButtonElement>('recommend').disabled = v;
          brief.disabled = v;
          order.disabled = v;
        };
        busy(true);
        q('model').textContent = 'Comparing the measured maps…';
        try {
          const i = await recommendTour(this.brief, plans, transfer, controller.signal);
          if (controller.signal.aborted) return;
          this.aiPick = this.selected = i;
          q('model').textContent = 'AI pick · ' + plans[i].title;
          display();
          reveal();
        } catch (e) {
          if (!controller.signal.aborted) q('model').textContent = e instanceof Error ? e.message : String(e);
        } finally {
          if (!controller.signal.aborted) busy(false);
          if (this.request === controller) this.request = undefined;
        }
      };
    };
    if (this.plans) show();
    else void run();
  }
}
