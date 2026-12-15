import { localRequest } from './directorRequest';
import type { Cue } from './model';
import { feedName, patterns, pixelColors, pixelKind, pixelOn, pixelTitle, type PixelBank, type PixelFeed } from './pixelLook';
import { esc, icon, opts } from './ui';
import type { TourRules } from './tourMap';
import { recoverPixels, type PixelReview } from './tourPixels';
import './tourPixels.css';

export function coverage(report: PixelReview) {
  const lost = report.lost.reduce((n,t) => n + t.count,0);
  return `${report.total-lost} of ${report.total} looks routed`;
}
function card(report: PixelReview, rules: TourRules, i: number, ai: boolean, protect: boolean) {
  const row = report.banks[i], k = row.bank;
  const selected = rules.feeds?.[k] ?? 'auto';
  const values = {auto:'Automatic',layers:'Layers only',...Object.fromEntries(report.inputs
    .filter(t => t.looks || t.bank === selected).map(t => [t.bank,feedName(t.bank)]))};
  return `<div class="tr-px-card">
    <div class="tr-line"><b>${feedName(k)}</b><small>${row.leds.toLocaleString()} LEDs</small></div>
    <div class="tr-line">
      <select data-feed="${k}" aria-label="Feed for ${feedName(k)}">${opts(values,selected)}</select>
      ${ai ? `<button type="button" class="box" data-protect="${k}" aria-label="Protect ${feedName(k)} from AI" aria-pressed="${protect}" title="Protect ${feedName(k)} from AI">${icon(protect ? 'LockKeyhole' : 'LockKeyholeOpen',14)}</button>` : ''}
    </div>
    <div data-route="${k}"></div>
  </div>`;
}

export class TourPixelPanel {
  private request?: AbortController;
  private brief = '';
  private protected = new Map<PixelBank,boolean>();
  private proposal = '';
  cancel() {
    this.request?.abort();
    this.request = undefined;
    this.proposal = '';
  }
  reset() { this.cancel(); this.protected.clear(); this.brief = ''; }
  cue(panel: HTMLElement, report: PixelReview, cue: Cue) {
    const title = panel.querySelector('#tr-px-now');
    if (!title) return;
    title.textContent = cue.name;
    for (const row of report.banks) {
      const output = panel.querySelector(`[data-route="${row.bank}"]`)!;
      output.innerHTML = [...row.counts].map(([input,count]) => {
        const look = input === 'layers' ? undefined : pixelOn(cue,input) ?? pixelOn(cue,pixelKind(input));
        const bar = look ? `linear-gradient(90deg,${pixelColors(cue,look).join(',')})` : '#464856';
        const meta = row.counts.size > 1 ? ' · ' + count.toLocaleString() : '';
        return `<div class="tr-px-route"><i style="background:${esc(bar)}"></i>
          <span>${feedName(input)}${meta}</span>
          <small>${look ? patterns[look.pattern] + ' ' + look.level + '%' : input === 'layers' ? 'Bypass' : 'Layers'}</small></div>`;
      }).join('') || '<small>No enabled fixtures</small>';
    }
  }
  open(panel: HTMLElement, report: PixelReview, rules: TourRules, cue: Cue, launcher: boolean,
    change: (text: string) => void) {
    this.cancel();
    const active = report.inputs.filter(t => t.looks);
    const ai = launcher && !!report.banks.length && !!active.length;
    const protect = (k: PixelBank) => this.protected.get(k) ?? !!rules.feeds?.[k];
    const lost = report.lost.map(t => `${pixelTitle(t.target)} (${t.count})`).join(', ');
    const total = report.banks.reduce((n,b) => n+b.leds,0);
    panel.innerHTML = `<div class="tr-px">
      <div class="tr-line"><h3>Pixel routing</h3><small>${total.toLocaleString()} LEDs</small></div>
      <div class="tr-px-summary">
        <b>${coverage(report)}</b>
        <meter min="0" max="${report.total || 1}" value="${report.total-report.lost.reduce((n,t) => n+t.count,0)}" aria-label="Routed pixel looks"></meter>
        ${lost ? `<p>Stored without output · ${lost}</p>` : ''}
        <button hidden type="button" class="box" id="tr-px-restore">${icon('RotateCcw',14)} Recover missing tracks</button>
      </div>
      ${report.banks.length ? `<div class="tr-px-note">Preview · <b id="tr-px-now"></b></div>` :
        '<p>No matrix panels or strips here. The score stays in the show. Choose a rig with pixel fixtures to route these looks.</p>'}
      ${report.banks.map((r,i) => card(report,rules,i,ai,protect(r.bank))).join('')}
      ${report.projected ? '<p class="tr-px-warn">Changed layout on ' + report.projected.toLocaleString() +
        ' LEDs. Check motion and detail where strips and panels exchange patterns.</p>' : ''}
      ${ai ? `<div class="tr-px-ai">
        <label for="tr-px-brief">Direct pixel routing</label>
        <textarea id="tr-px-brief" rows="3" maxlength="1600" placeholder="Put the wall on the center strips and keep the backline separate."></textarea>
        <small>Lock any bank to keep its route. AI receives your brief, bank codes, counts and overrides.</small>
        <button class="box" id="tr-px-ask" type="button">${icon('Sparkles',14)} Draft routes with AI</button>
        <div id="tr-px-proposal" hidden>
          <b id="tr-px-label"></b>
          <textarea id="tr-px-text" aria-label="Proposed pixel routes" rows="3" spellcheck="false"></textarea>
          <button type="button" class="box" id="tr-px-try">Try routes</button>
        </div>
      </div>` : ''}
      <div id="tr-px-state" role="status"></div>
      ${report.banks.length ? `<p>Automatic follows fixture or group matches. Selecting a feed sends it to the entire bank, including spare fixtures. Layers only bypasses pixel patterns.</p>` : ''}
    </div>`;
    this.cue(panel,report,cue);
    const status = panel.querySelector<HTMLElement>('#tr-px-state')!;
    const error = (e: unknown) => { status.textContent = e instanceof Error ? e.message : 'Check the pixel routes.'; };
    const restore = panel.querySelector<HTMLButtonElement>('#tr-px-restore')!;
    const recovery = () => {
      const steps = recoverPixels(report,rules,protect);
      restore.hidden = !steps.length;
      restore.title = steps.join('\n');
      restore.onclick = () => {
        try { change(steps.join('\n')); }
        catch (e) { error(e); }
      };
    };
    recovery();
    panel.querySelectorAll<HTMLSelectElement>('select[data-feed]').forEach(el => {
      const k = el.dataset.feed as PixelBank;
      el.onchange = () => {
        const old = this.protected.get(k);
        this.protected.set(k,el.value !== 'auto');
        try { change('feed ' + k + ' from ' + el.value); }
        catch (e) {
          if (old === undefined) this.protected.delete(k);
          else this.protected.set(k,old);
          el.value = rules.feeds?.[k] ?? 'auto';
          error(e);
        }
      };
    });
    if (!ai) return;
    const ask = panel.querySelector<HTMLButtonElement>('#tr-px-ask')!;
    const brief = panel.querySelector<HTMLTextAreaElement>('#tr-px-brief')!;
    const proposal = panel.querySelector<HTMLElement>('#tr-px-proposal')!;
    const steps = panel.querySelector<HTMLTextAreaElement>('#tr-px-text')!;
    const description = panel.querySelector<HTMLElement>('#tr-px-label')!;
    steps.oninput = () => { description.textContent = 'Edited routes'; status.textContent = ''; };
    const reset = () => {
      this.cancel();
      ask.innerHTML = icon('Sparkles',14) + ' Draft routes with AI';
      proposal.hidden = true;
      status.textContent = '';
    };
    brief.value = this.brief;
    brief.oninput = () => { this.brief = brief.value; reset(); };
    panel.querySelectorAll<HTMLButtonElement>('[data-protect]').forEach(el => {
      const k = el.dataset.protect as PixelBank;
      el.onclick = () => {
        reset();
        this.protected.set(k,!protect(k));
        recovery();
        el.setAttribute('aria-pressed',String(protect(k)));
        el.innerHTML = icon(protect(k) ? 'LockKeyhole' : 'LockKeyholeOpen',14);
      };
    });
    ask.onclick = async () => {
      if (this.request) { reset(); status.textContent = 'Cancelled. Routes unchanged.'; return; }
      reset();
      const editable = report.banks.map(b => b.bank).filter(k => !protect(k));
      if (!editable.length) { status.textContent = 'Unlock at least one bank.'; return; }
      if (!brief.value.trim()) { status.textContent = 'Describe a routing change.'; brief.focus(); return; }
      const inputs = Object.fromEntries(active.map(t => [t.bank,[t.fixtures,t.leds,t.looks]]));
      const outputs = Object.fromEntries(report.banks.map(t => {
        const current = rules.feeds?.[t.bank] ?? 'auto';
        return [t.bank,[t.fixtures,t.leds,current === 'layers' || Object.hasOwn(inputs,current) ? current : 'auto']];
      }));
      const task = this.request = new AbortController();
      ask.textContent = 'Stop drafting';
      try {
        const reply = await localRequest('direct',{task:'pixel_feeds',inputs,outputs,editable,brief:brief.value.trim()},task.signal);
        if (task.signal.aborted || !ask.isConnected) return;
        const values = reply?.feeds;
        if (!values || typeof values !== 'object' || Object.keys(values).length !== editable.length ||
            editable.some(k => !Object.hasOwn(values,k) || typeof values[k] !== 'string' ||
              !['auto','layers',...Object.keys(inputs)].includes(values[k])))
          throw Error('The model changed the selected banks or used an unavailable feed.');
        const keys = editable.filter(k => values[k] !== (rules.feeds?.[k] ?? 'auto'));
        const lines = keys.map(k => 'feed ' + k + ' from ' + values[k]);
        if (!lines.length) { status.textContent = 'The model kept the current routes.'; return; }
        description.textContent = keys.map(k =>
          (values[k] === 'auto' ? 'Automatic' : feedName(values[k])) + ' → ' + feedName(k)).join('\n');
        steps.value = this.proposal = lines.join('\n');
        proposal.hidden = false;
        proposal.scrollIntoView({block:'nearest'});
      } catch (e) { if (!task.signal.aborted) error(e); }
      finally {
        if (this.request === task) {
          this.request = undefined;
          ask.innerHTML = icon('Sparkles',14) + ' Draft routes with AI';
        }
      }
    };
    panel.querySelector<HTMLButtonElement>('#tr-px-try')!.onclick = () => {
      if (!this.proposal) return;
      try {
        for (const line of steps.value.trim().split('\n')) {
          const match = /^feed (\S+) from \S+$/i.exec(line.trim());
          if (!match || !report.banks.some(b => b.bank === match[1] && !protect(b.bank)))
            throw Error('Use one feed command per line for unlocked banks only.');
        }
        change(steps.value);
      } catch (e) { error(e); }
    };
  }
}
