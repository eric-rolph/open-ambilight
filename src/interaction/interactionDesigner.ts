import type { Routing } from './signalSession';
import { sources, targets, shapes, targetsFor, zones, type Surface, type Zone } from './routes';
import { compileDraft, directions, planBody, readDraft, type Suggestion } from './interactionPlan';
import { isLauncher } from '../studio/audio';
import { localRequest } from '../studio/directorRequest';
import { connectionLabel } from '../studio/modelConnection';

const samples = {
  stage: [
    'Bass shifts the hue from -25 to 90 degrees.\nHand height changes zoom from 20 to 65%.\nAudience applause via OSC scales a kick pulse on intensity.',
    'Touch X pans slowly from 42 to 58%.\nTouch Y tilts from 35 to 62%.\nThe melody softens the beams.',
    'MIDI CC 11 controls intensity from 30 to 100%.\nKick pulses the iris from 45 to 95%.',
  ],
  wall: [
    'Horizontal hand movement blends the Silk and Prism patterns.\nBass changes detail from 12 to 70%.\nAudience applause via OSC lifts the intensity from 45 to 100%.',
    'Touch X blends the Eclipse and Rotor patterns.\nHand height mixes in video from 0 to 85%.\nMelody shifts the hue slowly.',
    'MIDI CC 11 controls media mix from 0 to 100%.\nKick pulses detail.',
  ],
};
const select = (k: string, title: string, opts: Record<string, string>, v: string) =>
  `<label>${title}<select data-field="${k}">${Object.entries(opts)
    .map(([key, name]) => `<option value="${key}" ${key === v ? 'selected' : ''}>${name}</option>`)
    .join('')}</select></label>`;
const field = (k: string, title: string, n: number, min: number, max: number) =>
  `<label>${title}<input data-field="${k}" type="number" value="${n}" min="${min}" max="${max}"></label>`;
export class InteractionDesigner {
  readonly el = document.createElement('section');
  private controller?: AbortController;
  private hints: ReturnType<typeof directions> = [];
  private rows: Suggestion[] = [];
  private q = <T extends HTMLElement = HTMLElement>(key: string) =>
    this.el.querySelector<T>('#design-' + key)!;
  private get brief() {
    return this.q<HTMLTextAreaElement>('brief');
  }
  private get message() {
    return this.q('message');
  }
  constructor(
    private surface: Surface,
    private available: Zone[],
    private apply: (draft: Routing, append: boolean) => void,
  ) {
    this.el.className = 'sg-design';
    this.el.innerHTML = `<div class="sg-line"><strong>Start with a direction</strong><span class="sg-fill"></span><button data-sample="0">Audience</button><button data-sample="1">Movement</button><button data-sample="2">MIDI</button></div>
   <textarea id="design-brief" aria-label="Describe the interaction" spellcheck="true" maxlength="800" rows="4"></textarea>
   <div class="sg-line"><button id="design-model" class="sg-primary">Ask AI</button><button id="design-local" title="Generate from keywords, no model or network required">Draft offline</button><button id="design-cancel" hidden>Cancel</button><span id="design-provider"></span></div>
   <p>One direction per line. Touch simulates hand motion. Crowd response requires an external level via OSC or MIDI. ${isLauncher() ? 'Ask AI sends your directions, allowed groups and control constraints to the selected model.' : 'Ask AI needs the local Studio launcher. Offline drafting uses rules on this device.'}</p>
   <div id="design-message" role="status"></div><div id="design-preview"></div>
   <div class="sg-line" id="design-action" hidden><select id="design-mode" aria-label="Apply mode"><option value="replace">Replace routes</option><option value="append">Add to routes</option></select><p>Pauses morph and take playback.</p><span class="sg-fill"></span><button id="design-apply" class="sg-primary">Use mappings</button></div>`;
    if (!isLauncher()) this.q('local').classList.add('sg-primary');
    this.brief.value = samples[surface][0];
    this.brief.oninput = () => this.reset();
    this.el.querySelectorAll<HTMLButtonElement>('[data-sample]').forEach(
      (b) =>
        (b.onclick = () => {
          this.reset();
          this.brief.value = samples[surface][+b.dataset.sample!];
          this.brief.focus();
        }),
    );
    this.q('local').onclick = () => void this.generate(false);
    this.q('model').onclick = () => void this.generate(true);
    this.q('cancel').onclick = () => this.reset();
    this.q('apply').onclick = () => {
      try {
        const draft = compileDraft(this.rows, this.hints, surface, available);
        this.apply(draft, this.q<HTMLSelectElement>('mode').value === 'append');
      } catch (e) {
        this.message.textContent = e instanceof Error ? e.message : String(e);
        this.message.scrollIntoView({ block: 'nearest' });
      }
    };
    this.reset();
  }
  dispose() {
    this.controller?.abort();
  }
  private reset() {
    this.dispose();
    this.controller = undefined;
    this.rows = [];
    this.hints = [];
    this.message.textContent = '';
    this.q('cancel').hidden = true;
    this.q('action').hidden = true;
    this.q('preview').replaceChildren();
    this.q<HTMLButtonElement>('model').disabled = !isLauncher();
    this.q('provider').textContent = isLauncher() ? connectionLabel() : 'Offline rules available';
  }
  private async generate(model: boolean) {
    const before = this.q('provider').textContent;
    this.reset();
    if (model && before !== this.q('provider').textContent) {
      this.message.textContent = 'The model connection changed. Check the destination before asking again.';
      return;
    }
    const controller = (this.controller = new AbortController());
    try {
      const hints = (this.hints = directions(this.brief.value, this.surface, this.available));
      if (model) {
        this.q<HTMLButtonElement>('model').disabled = true;
        this.q('cancel').hidden = false;
        this.message.textContent = 'Planning with ' + connectionLabel() + '…';
        const reply = await localRequest(
          'direct',
          planBody(hints, this.surface, this.available),
          controller.signal,
        );
        if (controller.signal.aborted) return;
        this.rows = readDraft(reply, hints, this.surface, this.available);
      } else {
        if (!hints.every((h) => h.recognized))
          throw Error('Name an input such as bass, kick, hand height, CC 11 or audience applause.');
        this.rows = hints.map((h) => h.fallback);
      }
      this.message.textContent =
        (model ? 'AI draft' : 'Offline draft') + ' · Check the ranges and use × to multiply two inputs.';
      this.render();
    } catch (e) {
      if (controller.signal.aborted) return;
      this.message.textContent =
        (e instanceof Error ? e.message : 'Could not prepare mappings.') +
        (model ? ' Try Draft offline.' : '');
    } finally {
      if (!controller.signal.aborted) {
        this.q('cancel').hidden = true;
        this.q<HTMLButtonElement>('model').disabled = !isLauncher();
      }
    }
  }
  private render() {
    const preview = this.q('preview');
    preview.replaceChildren();
    this.q('action').hidden = !this.rows.length;
    const subset = (keys: string[], obj: Record<string, string>) =>
      Object.fromEntries(keys.map((k) => [k, obj[k]]));
    this.rows.forEach((r, i) => {
      const card = document.createElement('div');
      card.className = 'sg-decision';
      const unit = r.target === 'hue' ? '°' : '%',
        min = unit === '°' ? -180 : 0,
        max = min ? 180 : 100;
      card.innerHTML = `<div class="sg-line"><strong>${i + 1}</strong><span class="sg-fill"></span><button aria-label="Remove mapping ${i + 1}">×</button></div>
      <div class="sg-params">${select('source', 'Input', sources, r.source)}${select('secondary', '× Modifier', { none: 'None', ...sources }, r.secondary)}
       ${select('target', 'Control', subset(targetsFor(this.surface), targets), r.target)}
       ${this.surface === 'stage' ? select('zone', 'Group', subset(this.available, zones), r.zone) : ''}
       ${select('shape', 'Mode', shapes, r.shape)}
       ${field('low', 'From ' + unit, r.low, min, max)}${field('high', 'To ' + unit, r.high, min, max)}
       ${field('attack', 'Attack ms', r.attack, 0, 3000)}${field('release', 'Release ms', r.release, 0, 5000)}
       ${[r.source, r.secondary].some((x) => x === 'cc' || x === 'note') ? field('number', 'CC / Note', r.number, 0, 127) : ''}
      </div>`;
      card.querySelector('span')!.textContent = this.hints[i].phrase;
      card.querySelector('button')!.onclick = () => {
        this.rows.splice(i, 1);
        this.hints.splice(i, 1);
        this.render();
      };
      card.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-field]').forEach(
        (el) =>
          (el.onchange = () => {
            const k = el.dataset.field as keyof Suggestion;
            if (!el.value || !el.checkValidity()) {
              el.value = String(r[k]);
              return;
            }
            const revised = { ...r, [k]: el instanceof HTMLInputElement ? +el.value : el.value };
            if (k === 'target' && revised.target !== 'hue') {
              for (const p of ['low', 'high'] as const) revised[p] = Math.max(0, Math.min(100, revised[p]));
            }
            this.rows[i] = Object.assign(r, revised);
            if (el instanceof HTMLSelectElement) this.render();
          }),
      );
      preview.append(card);
    });
  }
}
