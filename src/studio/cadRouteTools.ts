import { isLauncher } from './audio';
import type { CadRouteNeed } from './cadRoute';
import { localRequest } from './directorRequest';
import type { Fixture, Show } from './model';
import { connectionLabel, session } from './modelConnection';
import { fillRoutes, routeBrief, transferPrompt } from './routeDirector';
import type { SongMap } from './songScan';

export function routeTools(
  dialog: HTMLDialogElement,
  show: Show,
  source: Fixture,
  needs: CadRouteNeed[],
  fields: HTMLSelectElement[],
  current: () => boolean,
  update: () => void,
  music?: SongMap,
) {
  const tools = dialog.querySelector<HTMLElement>('.adapt-tools')!;
  if (needs.some((n) => !n.targets.length)) {
    tools.hidden = true;
    return;
  }
  const local = isLauncher();
  tools.innerHTML = `<div class="adapt-actions">
    <button id="mi-suggest-routes" type="button" class="box">Suggest nearest</button>
    <button id="mi-trade" type="button" class="box" title="Alternate repeated passages between nearby fixtures">Alternate fixtures</button>
    <button id="mi-direct" type="button" class="box" aria-expanded="false" aria-controls="mi-route-brief">Direct with AI</button>
    <button id="mi-clear-routes" type="button" class="box" hidden>Clear suggestions</button>
  </div>
  <div id="mi-route-brief" hidden>
    <label for="mi-direction">Where should the light move?</label>
    <textarea rows="2" id="mi-direction" maxlength="600" placeholder="Keep the opening close. Give the second pattern to a different fixture."></textarea>
    <p id="mi-model"></p>
    <div class="adapt-actions">
       ${local ? '<button class="primary" id="mi-ask-route" type="button">Suggest with AI</button>' : ''}
       <button id="mi-copy-route" type="button" class="box">Copy prompt</button>
       <button id="mi-import-route" type="button" class="box">Paste reply</button>
    </div>
    <div id="mi-route-exchange" hidden>
      <textarea id="mi-route-result" aria-label="AI reply in JSON" placeholder='Paste the JSON reply here' maxlength="2048" rows="2" spellcheck="false"></textarea>
      <button id="mi-read-route" type="button" class="box">Preview choices</button>
    </div>
  </div>
  <p id="mi-route-feedback" aria-live="polite"></p>`;
  const button = (id: string) => tools.querySelector<HTMLButtonElement>('#mi-' + id)!;
  const panel = tools.querySelector<HTMLElement>('#mi-route-brief')!;
  const brief = tools.querySelector<HTMLTextAreaElement>('#mi-direction')!;
  const feedback = tools.querySelector<HTMLElement>('#mi-route-feedback')!;
  const exchange = tools.querySelector<HTMLElement>('#mi-route-exchange')!;
  const reply = tools.querySelector<HTMLTextAreaElement>('#mi-route-result')!;
  const ai = button('ask-route');
  const toggle = button('direct');
  const clear = button('clear-routes');
  clear.hidden = !fields.some(f=>f.dataset.suggested);
  const route = session();
  tools.querySelector('#mi-model')!.textContent =
    (local ? connectionLabel() + '. ' : 'Use the prompt with your own model. ') +
    'Includes your direction, cue numbers, section levels, fixture numbers and offsets. Manual choices stay in place.';
  let active: AbortController | undefined;
  const values = () => fields.map((f) => f.value);
  const pinned = () => fields.map((f) => (f.dataset.suggested ? '' : f.value));
  let change = 0;
  const stop = () => {
    change++;
    active?.abort();
    active = undefined;
    if (ai) ai.textContent = 'Suggest with AI';
    feedback.textContent = '';
    feedback.classList.remove('warning');
  };
  const reset = () => {
    stop();
    reply.value = '';
    exchange.hidden = true;
  };
  function error(e: unknown) {
    stop();
    feedback.classList.add('warning');
    feedback.textContent = e instanceof Error ? e.message : 'Review the brief and destinations.';
  }
  const apply = (result: string[], label: string) => {
    if (!current() || !dialog.open) throw Error('The drawing changed. Reopen the comparison.');
    reset();
    fields.forEach((f, i) => {
      if (f.value && !f.dataset.suggested) return;
      if (result[i]) f.dataset.suggested = label;
      else delete f.dataset.suggested;
      f.value = result[i];
      f.dispatchEvent(new Event('change'));
    });
    clear.hidden = !fields.some((f) => f.dataset.suggested);
    update();
  };
  fields.forEach((f) => {
    f.addEventListener('pinchange', () => {
      reset();
      clear.hidden = !fields.some((s) => s.dataset.suggested);
    });
    f.addEventListener(
      'change',
      (e) => {
        if (!e.bubbles) return;
        reset();
        delete f.dataset.suggested;
        clear.hidden = !fields.some((s) => s.dataset.suggested);
      },
      true,
    );
  });
  dialog.addEventListener('close', stop, { once: true });
  brief.oninput = reset;
  toggle.onclick = () => {
    reset();
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) brief.focus();
  };
  const auto = (trade: boolean) => {
    try {
      if (pinned().every(Boolean)) throw Error('Unpin a destination to request another suggestion.');
      apply(fillRoutes(needs, pinned(), trade), trade ? 'Alternate' : 'Nearest');
    } catch (e) {
      error(e);
    }
  };
  clear.onclick = () => apply(pinned(), '');
  button('suggest-routes').onclick = () => auto(false);
  button('trade').onclick = () => auto(true);
  function plan() {
    if (!current() || !dialog.open) throw Error('Reopen the comparison to refresh the fixture list.');
    return routeBrief(show, source, needs, pinned(), brief.value, music);
  }
  button('copy-route').onclick = async () => {
    try {
      reset();
      const prompt = transferPrompt(plan().data);
      const copy = change;
      await navigator.clipboard.writeText(prompt);
      if (change !== copy || !dialog.open || !current()) return;
      feedback.textContent = 'Prompt copied. Paste the JSON reply to preview it.';
      exchange.hidden = false;
    } catch (e) {
      error(e);
    }
  };
  button('import-route').onclick = () => {
    stop();
    exchange.hidden = !exchange.hidden;
    if (!exchange.hidden) reply.focus();
  };
  button('read-route').onclick = () => {
    try {
      if (
        !/^\s*\{(?:\s*"r[1-9]\d?"\s*:\s*[1-9]\d*\s*,)*\s*"r[1-9]\d?"\s*:\s*[1-9]\d*\s*\}\s*$/.test(
          reply.value,
        )
      )
        throw Error('Paste only the JSON object containing the fixture numbers.');
      const keys = reply.value.match(/"r\d+"/g)!;
      if (new Set(keys).size !== keys.length) throw Error('Use each passage key only once.');
      apply(plan().read(JSON.parse(reply.value)), 'Pasted');
    } catch (e) {
      error(e);
    }
  };
  if (ai)
    ai.onclick = async () => {
      if (active) return stop();
      reset();
      const job = (active = new AbortController());
      const before = values();
      try {
        if (session() !== route) throw Error('AI connections changed. Reopen the comparison.');
        const request = plan();
        feedback.textContent = 'Matching your direction to the available fixtures…';
        ai.textContent = 'Cancel request';
        const result = await localRequest('direct', request.data, job.signal);
        if (job !== active || !dialog.open) return;
        if (session() !== route || values().some((v, i) => v !== before[i]))
          throw Error('Choices changed. Ask again.');
        apply(request.read(result), 'AI');
      } catch (e) {
        if (job === active) error(e);
      }
    };
  return () => {
    dialog.removeEventListener('close', stop);
    stop();
  };
}
