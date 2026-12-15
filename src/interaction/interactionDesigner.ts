import type { Routing } from './signalSession';
import './designer.css';
import { looks } from '../walls/score';
import { sources, targets, shapes, targetsFor, zones, type Surface, type Zone, type Source } from './routes';
import {
  compileDraft,
  directions,
  planBody,
  readDraft,
  appendDesign,
  reviseDesign,
  missingInputs,
  type Suggestion,
} from './interactionPlan';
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
  private current?: Routing;
  private locked = new Set<number>();
  private auditioning = false;
  private get mode() {
    return this.q<HTMLSelectElement>('mode').value;
  }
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
    private host?: {
      current: () => Routing;
      preview: (draft?: Routing) => void;
      available: (source: Source) => boolean;
    },
  ) {
    this.el.className = 'sg-design';
    this.el.innerHTML = `<div class="sg-line design-mode"><label for="design-mode">Workflow</label><select id="design-mode" aria-label="Apply mode"><option value="replace">Replace routes</option><option value="append">Add to routes</option>${host ? '<option value="revise">Revise existing</option>' : ''}</select><span id="design-count"></span></div>
   <div id="design-locks" hidden></div>
   <div class="sg-line design-examples"><strong>Try a brief</strong><span class="sg-fill"></span><button data-sample="0">Audience</button><button data-sample="1">Movement</button><button data-sample="2">MIDI</button></div>
   <textarea id="design-brief" aria-label="Describe the interaction" spellcheck="true" maxlength="800" rows="4"></textarea>
   <div class="sg-line"><button id="design-model" class="sg-primary">Ask AI</button><button id="design-local" title="Generate from keywords, no model or network required">Draft offline</button><button id="design-cancel" hidden>Cancel</button><span id="design-provider"></span></div>
   <p>One direction per line. Touch X and Y simulate hand movement and height. Crowd response needs OSC or MIDI input. ${isLauncher() ? 'Ask AI sends these directions, allowed groups and constraints to your model.' : 'Ask AI requires the local Studio launcher.'}</p>
   <div id="design-message" role="status"></div><div id="design-preview"></div>
   <div id="design-action" hidden><div id="design-warning" role="status"></div><div class="sg-line"><span id="design-total"></span><span class="sg-fill"></span><button id="design-audition" aria-pressed="false"${host ? '' : ' hidden'}>Audition</button><button id="design-apply" class="sg-primary">Use mappings</button></div><small>Applying pauses morph and take playback.</small></div>`;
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
    this.q('mode').onchange = () => {
      this.closePreview();
      if (this.mode === 'revise' || this.hints.some((h) => h.existing !== undefined) || !this.rows.length)
        this.reset();
      else this.render();
      this.renderLocks();
      this.check();
    };
    this.q('audition').onclick = () => {
      if (this.auditioning) {
        this.closePreview();
        return;
      }
      try {
        this.check();
        const draft = this.proposal();
        this.host?.preview(draft);
        this.auditioning = true;
        this.q('audition').textContent = 'Stop audition';
        this.q('audition').setAttribute('aria-pressed', 'true');
      } catch (e) {
        this.warn(e);
      }
    };
    this.q('apply').onclick = () => {
      try {
        const draft = this.proposal();
        this.closePreview();
        this.apply(draft, !this.host && this.mode === 'append');
      } catch (e) {
        this.message.textContent = e instanceof Error ? e.message : String(e);
        this.message.scrollIntoView({ block: 'nearest' });
      }
    };
    this.reset();
  }
  open() {
    this.current = this.host ? structuredClone(this.host.current()) : undefined;
    this.locked.clear();
    this.reset();
    this.renderLocks();
  }
  closePreview() {
    if (this.controller) {
      this.controller.abort();
      this.controller = undefined;
      this.q('cancel').hidden = true;
      this.q<HTMLButtonElement>('model').disabled = !isLauncher();
      this.message.textContent = '';
    }
    if (!this.auditioning) return;
    this.auditioning = false;
    this.q('audition').textContent = 'Audition';
    this.q('audition').setAttribute('aria-pressed', 'false');
    this.host?.preview();
  }
  private renderLocks() {
    const box = this.q('locks'),
      base = this.current;
    this.q('count').textContent = base ? base.lanes.length + ' of 8 in use' : '';
    box.hidden = this.mode !== 'revise' || !base;
    box.replaceChildren();
    if (!base || box.hidden) return;
    box.innerHTML =
      '<strong>Lock routes to keep them unchanged</strong><p>Try “Route 2, slower with a 1.2 second release”. Unmentioned routes stay as they are.</p>';
    base.lanes.forEach((l, i) => {
      const label = document.createElement('label');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.dataset.lock = String(i);
      check.checked = this.locked.has(i);
      check.onchange = () => {
        this.reset();
        if (check.checked) this.locked.add(i);
        else this.locked.delete(i);
      };
      label.append(
        check,
        i +
          1 +
          ' · ' +
          (base.graph?.outputs[i] ? 'Nodes' : sources[l.source]) +
          ' → ' +
          targets[l.target] +
          ' · ' +
          zones[l.zone] +
          (!l.on ? ' · Off' : ''),
      );
      box.append(label);
    });
  }
  private proposal() {
    const added = compileDraft(this.rows, this.hints, this.surface, this.available);
    if (this.current && this.host) {
      const live = this.host.current();
      if (
        JSON.stringify(this.current.lanes) !== JSON.stringify(live.lanes) ||
        JSON.stringify(this.current.graph) !== JSON.stringify(live.graph)
      )
        throw Error('Routes changed. Reopen the designer to refresh them.');
      if (this.mode === 'append') return appendDesign(this.current, added);
      if (this.mode === 'revise')
        return reviseDesign({ current: this.current, locked: this.locked }, added, this.hints);
    }
    return added;
  }
  private warn(e: unknown) {
    this.q('warning').textContent = e instanceof Error ? e.message : String(e);
  }
  private check() {
    if (!this.rows.length) return;
    const apply = this.q<HTMLButtonElement>('apply'),
      listen = this.q<HTMLButtonElement>('audition');
    apply.disabled = listen.disabled = true;
    this.q('total').textContent = '';
    try {
      const draft = this.proposal();
      const missing = this.host ? missingInputs(draft, (s) => this.host!.available(s)) : [];
      const warnings = [];
      if (missing.length)
        warnings.push(
          'Waiting for ' +
            missing.map((s) => sources[s]).join(', ') +
            '. Connect the input or change the source.',
        );
      if (draft.lanes.some((l) => l.target === 'mix')) warnings.push('Media mix requires a loaded source.');
      const overlaps = draft.lanes.some(
        (l, i) =>
          l.on &&
          draft.lanes
            .slice(i + 1)
            .some(
              (m) =>
                m.on && m.target === l.target && (l.zone === m.zone || m.zone === 'all' || l.zone === 'all'),
            ),
      );
      if (overlaps) warnings.push('Overlapping controls use the last active route.');
      this.q('warning').textContent = warnings.join(' ');
      this.q('total').textContent = draft.lanes.length + ' / 8 routes';
      apply.disabled = listen.disabled = false;
    } catch (e) {
      this.warn(e);
    }
  }
  dispose() {
    this.closePreview();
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
      const hints = (this.hints = directions(
        this.brief.value,
        this.surface,
        this.available,
        this.current && this.mode === 'revise' ? { current: this.current, locked: this.locked } : undefined,
      ));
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
      // Rendering ends the previous audition. Detach this completed request
      // first so it cannot cancel its own result or leave Ask AI disabled.
      this.controller = undefined;
      this.message.textContent =
        (model ? 'AI draft' : 'Offline draft') +
        ' · ' +
        this.rows.length +
        ' proposed. A modifier multiplies both inputs.';
      this.render();
      this.message.scrollIntoView({ block: 'nearest' });
    } catch (e) {
      if (controller.signal.aborted) return;
      this.message.textContent =
        (e instanceof Error ? e.message : 'Could not prepare mappings.') +
        (model ? ' Try Draft offline.' : '');
    } finally {
      if (!controller.signal.aborted) {
        this.controller = undefined;
        this.q('cancel').hidden = true;
        this.q<HTMLButtonElement>('model').disabled = !isLauncher();
      }
    }
  }
  private render() {
    this.closePreview();
    const preview = this.q('preview');
    preview.replaceChildren();
    this.q('action').hidden = !this.rows.length;
    const subset = (keys: string[], obj: Record<string, string>) =>
      Object.fromEntries(keys.map((k) => [k, obj[k]]));
    this.rows.forEach((r, i) => {
      const hint = this.hints[i];
      const patterns = Object.fromEntries([[-1, 'Current look'], ...looks.map((l, j) => [j, l])]);
      const graphInput =
        hint.existing !== undefined && hint.keepWiring && this.current?.graph?.outputs[hint.existing];
      const card = document.createElement('div');
      card.className = 'sg-decision';
      const unit = r.target === 'hue' ? '°' : '%',
        min = unit === '°' ? -180 : 0,
        max = min ? 180 : 100;
      const prior = hint.existing === undefined ? undefined : this.current?.lanes[hint.existing];
      const badge =
        hint.existing !== undefined
          ? 'Route ' + (hint.existing + 1)
          : this.mode === 'replace'
            ? 'Route ' + (i + 1)
            : 'New';
      card.innerHTML = `<div class="sg-line"><strong>${badge}</strong><span class="sg-fill"></span><button aria-label="Remove mapping ${i + 1}">×</button></div>
      ${prior ? `<p>Current · ${targets[prior.target]} ${prior.low} → ${prior.high}${prior.target === 'hue' ? '°' : '%'} · ${prior.attack} ms attack · ${prior.release} ms release${prior.on ? '' : ' · Muted'}</p>` : ''}
      ${graphInput ? '<p>Keeping the node graph. Changing an input replaces this wiring.</p>' : ''}
      <div class="sg-params">${select('source', 'Input', sources, r.source)}${select('secondary', '× Modifier', { none: 'None', ...sources }, r.secondary)}
       ${select('target', 'Control', subset(targetsFor(this.surface), targets), r.target)}
       ${this.surface === 'stage' ? select('zone', 'Group', subset(this.available, zones), r.zone) : ''}
       ${select('shape', 'Mode', shapes, r.shape)}
       ${field('low', 'From ' + unit, r.low, min, max)}${field('high', 'To ' + unit, r.high, min, max)}
       ${field('attack', 'Attack ms', r.attack, 0, 3000)}${field('release', 'Release ms', r.release, 0, 5000)}
       ${r.target === 'composition' ? select('patternA', 'Pattern A', patterns, String(hint.patterns?.[0] ?? -1)) + select('patternB', 'Pattern B', patterns, String(hint.patterns?.[1] ?? 11)) : ''}
       ${[r.source, r.secondary].some((x) => x === 'cc' || x === 'note') ? field('number', 'CC / Note', r.number, 0, 127) + field('channel', 'MIDI ch', hint.channel, 1, 16) : ''}
       ${r.shape === 'follow' ? '' : field('threshold', 'Trigger %', hint.timing?.threshold ?? 55, 1, 100) + field('reset', 'Rearm %', hint.timing?.reset ?? 32, 0, 99)}
       ${r.shape === 'pulse' ? field('hold', 'Hold ms', hint.timing?.hold ?? 180, 10, 3000) + field('cooldown', 'Cooldown ms', hint.timing?.cooldown ?? 350, 0, 5000) : ''}
      </div>`;
      card.querySelector('span')!.textContent = this.hints[i].phrase;
      card.querySelector('button')!.onclick = () => {
        this.rows.splice(i, 1);
        this.hints.splice(i, 1);
        this.render();
      };
      card.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-field]').forEach((el) => {
        el.oninput = () => this.closePreview();
        el.onchange = () => {
          this.closePreview();
          const k = el.dataset.field!;
          if (!el.value || !el.checkValidity()) {
            if (el instanceof HTMLInputElement) el.value = el.defaultValue;
            this.warn('Invalid number. Restored the previous value. Check before applying.');
            return;
          }
          if (['source', 'secondary', 'number', 'channel'].includes(k)) hint.keepWiring = false;
          if (k === 'channel') hint.channel = +el.value;
          else if (k === 'patternA' || k === 'patternB') {
            hint.patterns ??= [-1, 11];
            hint.patterns[k === 'patternA' ? 0 : 1] = +el.value;
          } else if (k === 'threshold' || k === 'reset' || k === 'hold' || k === 'cooldown') {
            hint.timing ??= {};
            hint.timing[k] = +el.value;
          } else {
            const revised = { ...r, [k]: el instanceof HTMLInputElement ? +el.value : el.value };
            if (k === 'target' && revised.target !== 'hue') {
              for (const p of ['low', 'high'] as const) revised[p] = Math.max(0, Math.min(100, revised[p]));
            }
            this.rows[i] = Object.assign(r, revised);
          }
          if (el instanceof HTMLInputElement) el.defaultValue = el.value;
          if (el instanceof HTMLSelectElement) this.render();
          else this.check();
        };
      });
      preview.append(card);
    });
    this.check();
  }
}
