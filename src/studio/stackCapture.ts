import type { Show } from './model';
import { StackTake } from './stackTake';
import { btn, byId, clock, dialog, download, esc, icon, open, pad, toast } from './ui';

/** A rehearsal log is independent of the executor event recorder. Keep
 * the last pass in memory when switching tabs, even if it can't be applied. */
export class StackCapture {
  private take?: StackTake;
  private source?: Show;
  recording = false;
  get hasTake() {
    return !!this.take?.rows.length;
  }

  controls(s: Show, canRecord: boolean, canEdit: boolean) {
    const count = this.take?.rows.length ?? 0;
    const review = btn(
      'stackReview',
      'History',
      'Review',
      'Review or export the last rehearsal',
      '',
      count ? '' : 'disabled',
    );
    const record = btn(
      'stackRecord',
      'Circle',
      'Record calls',
      'Capture cue calls against the backing track in Preview',
      '',
      'id="cs-record" ' + (canRecord ? '' : 'disabled'),
    );
    return `<div class="cs-locate"><input type="number" id="cs-jump" aria-label="Standby cue number" min="0.001" max="99999.999" step="0.001" placeholder="Cue #">${btn('stackLocate', null, 'Load', 'Load a standby by number')}</div>
    <div class="cs-log">${canEdit ? (canRecord || this.recording ? record : btn('monitor', 'Monitor', 'Monitor', 'Open Cue monitor')) + review : btn('monitor', 'Monitor', 'Cue monitor', 'Open Cue monitor')}</div>`;
  }
  sync() {
    const rec = byId<HTMLButtonElement>('cs-record');
    const review = document.querySelector<HTMLButtonElement>('.cs-log [data-act="stackReview"]');
    if (review) review.disabled = !this.take?.rows.length;
    if (!rec) return;
    const label = this.recording ? 'Stop · ' + (this.take?.rows.length ?? 0) : 'Rec calls';
    if (rec.textContent !== label) {
      rec.innerHTML = icon(this.recording ? 'CircleStop' : 'Circle', 13) + label;
      rec.classList.toggle('cs-rec', this.recording);
      rec.title = this.recording ? 'Stop and review the take' : 'Record stack calls against the song';
      rec.setAttribute('aria-label', rec.title);
    }
  }
  detach() {
    this.stop();
    this.source = undefined;
  }
  stop() {
    this.recording = false;
    this.sync();
  }
  arm(show: Show) {
    this.take = new StackTake(show);
    this.source = show;
    this.recording = true;
    this.sync();
    toast('Recording cue calls against the song · Stop to review');
  }
  log(index: number, at: number, action: 'go' | 'auto' | 'back' | 'midi') {
    if (!this.recording || !this.take) return;
    this.take.record(index, at, action);
    if (this.take.full) {
      this.stop();
      toast('Call log full · use Review to save it.');
    }
    this.sync();
  }
  review(s: Show, apply: (show: Show) => void, again?: () => void) {
    this.stop();
    const take = this.take;
    if (!take?.rows.length) {
      toast('No calls recorded.');
      return;
    }
    let preview: ReturnType<StackTake['preview']> | undefined;
    let issue = '';
    try {
      if (s !== this.source) throw Error('The project changed. This log is available for export only.');
      preview = take.preview();
    } catch (e) {
      issue = e instanceof Error ? e.message : String(e);
    }
    const diff = (x: number) => (x > 0 ? '+' : '') + x.toFixed(3);
    open(
      'Rehearsal · ' + take.rows.length + ' calls',
      `<p>${preview ? 'Move ' + preview.changed + ' cue starts to the times you called them. Cue 1 stays at zero. Fades, stack triggers and FX keep their existing settings.' : esc(issue)}</p>
    <div class="cs-review"><table><thead><tr><th>Call</th><th>Cue</th><th>Planned</th><th>Called</th><th>Offset (s)</th></tr></thead>
    <tbody>${take.rows.map((r, i) => `<tr><td>${i + 1} · ${esc(r.action.toUpperCase())}</td><td>${pad(r.callNumber ?? r.index + 1)} ${esc(r.name)}</td><td>${clock(r.planned, true)}</td><td>${clock(r.at, true)}</td><td>${diff(r.at - r.planned)}</td></tr>`).join('')}</tbody></table></div>
    <p>Keep this take by downloading the CSV. A new take replaces this one. The log clears on reload.</p>
    <div class="row cs-actions"><button id="cs-download" class="box">${icon('Download')}Call log</button>
    ${again ? '<button id="cs-again" class="box">New take from cue 1</button>' : ''}
    ${preview ? '<button id="cs-apply" class="primary">Apply to timeline</button>' : ''}</div>`,
      true,
    );
    byId('cs-download').onclick = () => download('Rehearsal-calls.csv', take.csv(), 'text/csv;charset=utf-8');
    if (again)
      byId('cs-again').onclick = () => {
        dialog.close();
        again();
      };
    if (preview)
      byId('cs-apply').onclick = () => {
        dialog.close();
        apply(preview!.show);
      };
  }
}
