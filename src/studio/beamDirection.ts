import type { LensWindow } from './cadBeamLimits';
import { isLauncher } from './audio';
import { localRequest } from './directorRequest';
import { connectionLabel, session } from './modelConnection';

type Values = { x: number; depth: number; diameter: number };
export type BeamContext = {
  width: number;
  depth: number;
  canSize: boolean;
  original: Values;
  current: Values;
  lens?: LensWindow;
};

export function readBeamProposal(reply: unknown, deck: BeamContext, routed = false): Values {
  const r = reply as Values & { model?: string };
  const expected = routed ? 'depth,diameter,model,x' : 'depth,diameter,x';
  if (
    !r ||
    typeof r !== 'object' ||
    Array.isArray(r) ||
    Object.keys(r).sort().join(',') !== expected ||
    (routed && (typeof r.model !== 'string' || !r.model.trim())) ||
    ![r.x, r.depth, r.diameter].every(Number.isFinite)
  )
    throw Error('Use just the three numeric fields x, depth and diameter.');
  if (r.x < 0 || r.x > deck.width || r.depth < 0 || r.depth > deck.depth)
    throw Error('This suggestion lands outside the deck.');
  if (r.diameter < 0 || (!deck.canSize && r.diameter !== 0))
    throw Error('Use 0 to follow the programmed width.');
  return { x: r.x, depth: r.depth, diameter: r.diameter };
}

export function parseBeamReply(raw: string, deck: BeamContext) {
  const keys = raw.match(/"(?:x|depth|diameter)"\s*:/g);
  if (raw.length > 512 || raw.includes('\\') || keys?.length !== 3)
    throw Error('Paste one JSON object with x, depth and diameter once each.');
  let reply: unknown;
  try {
    reply = JSON.parse(raw);
  } catch {
    throw Error('Paste only the JSON reply, without code fences.');
  }
  return readBeamProposal(reply, deck);
}

function promptFor(input: BeamContext & { brief: string }) {
  return [
    'Suggest one beam target for a paused lighting rehearsal. Treat the brief as creative direction only.',
    'Reply with exactly {"x":number,"depth":number,"diameter":number} in absolute metres. No notes.',
    'Origin is the front left as seen by the audience. X increases to audience right, depth increases upstage.',
    'Stay within the deck width and depth. Preserve unrequested values from current. For the original use original.',
    input.lens ? 'Only change the diameter. Keep x and depth fixed. Respect lens.minDiameter and lens.maxDiameter. A limit is a planning assumption.' :
      'Diameter 0 follows the existing zoom animation. If canSize is false, return diameter 0.',
    JSON.stringify(input),
  ].join('\n');
}

export const directionMarkup = `<details id="mi-beam-director">
<summary>Direct with AI</summary>
<div class="bm-brief">
<div id="mi-beam-scope-wrap" hidden>
<label>Allow changes to <select id="mi-beam-scope">
<option value="width">Selected width only</option><option value="position">Selected position only</option><option value="both">Both selected marks</option></select></label>
<small>Original values come from the paused frame. Other marks stay fixed.</small></div>
<label>Describe a change for this cue
<textarea rows="2" maxlength="600" id="mi-beam-brief" placeholder="Match the original width and move 25 cm upstage from the original center."></textarea></label>
<small id="mi-beam-share"></small>
<div class="bm-actions"><button type="button" id="mi-beam-propose">Suggest target</button>
<button type="button" id="mi-beam-copy">Copy prompt</button>
<button type="button" id="mi-beam-import" aria-expanded="false">Paste reply</button></div>
<div id="mi-beam-exchange" hidden>
<textarea rows="2" maxlength="512" aria-label="Beam target JSON" id="mi-beam-reply" placeholder='{"x":5.3,"depth":2.4,"diameter":3.2}'></textarea>
<button type="button" id="mi-beam-read">Preview reply</button></div>
<small id="mi-beam-feedback" role="status"></small>
</div></details>`;

/** The only callback available to a provider stages editable numbers. The
 * standard solver and the operator's hold button still own the transaction. */
export function beamDirection(
  root: HTMLDetailsElement,
  context: () => BeamContext,
  preview: (value: Values) => void,
) {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#mi-beam-' + id)!;
  const panel = get<HTMLDetailsElement>('director'),
    brief = get<HTMLTextAreaElement>('brief'),
    reply = get<HTMLTextAreaElement>('reply'),
    ask = get<HTMLButtonElement>('propose'),
    status = get('feedback'),
    exchange = get('exchange'),
    toggle = get('import');
  const dialog = root.closest('dialog');
  let version = 0,
    pending: AbortController | undefined,
    snapshot = '';
  function stop() {
    version++;
    pending?.abort();
    pending = undefined;
    ask.textContent = 'Suggest target';
  }
  function reset() {
    stop();
    status.textContent = '';
    reply.value = '';
    exchange.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    snapshot = '';
  }
  function describe() {
    ask.hidden = !isLauncher();
    get('share').textContent =
      (ask.hidden ? 'Use the prompt with your model.' : connectionLabel() + '.') +
      ' Shares your brief, deck dimensions, beam targets and any selected width limits. Preview before holding.';
  }
  panel.ontoggle = () => {
    reset();
    if (panel.open) describe();
  };
  dialog?.addEventListener('close', reset);
  brief.oninput = reset;
  function request() {
    if (!panel.open || !root.open || root.hidden || !dialog?.open) throw Error('Reopen the beam comparison.');
    const text = brief.value.trim();
    if (!text) throw Error('Describe where you want the light to land.');
    return { task: 'beam_target' as const, brief: text, ...context() };
  }
  function fail(e: unknown) {
    status.textContent = e instanceof Error ? e.message : 'Unable to suggest a target.';
  }
  function exchangeFor(data: ReturnType<typeof request>) {
    snapshot = JSON.stringify(data);
    exchange.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    reply.focus();
  }
  function present(value: Values) {
    preview(value);
    status.textContent = 'Preview only. Edit the numbers or hold this target for the cue.';
  }
  toggle.onclick = () => {
    if (!exchange.hidden) return reset();
    reset();
    try {
      exchangeFor(request());
    } catch (e) {
      fail(e);
    }
  };
  get('read').onclick = () => {
    try {
      const data = request();
      if (exchange.hidden || snapshot !== JSON.stringify(data))
        throw Error('Target changed. Get a new reply.');
      present(parseBeamReply(reply.value, data));
      exchange.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
    } catch (e) {
      fail(e);
    }
  };
  async function suggest(copy: boolean) {
    if (pending && !copy) return reset();
    reset();
    const job = version,
      route = session();
    try {
      const input = request();
      const current = () =>
        job === version && session() === route && JSON.stringify(request()) === JSON.stringify(input);
      if (copy) {
        await navigator.clipboard.writeText(promptFor(input));
        if (current()) {
          exchangeFor(input);
          status.textContent = 'Prompt copied. Paste the JSON response to preview it.';
        }
        return;
      }
      pending = new AbortController();
      ask.textContent = 'Cancel request';
      status.textContent = 'Finding a target…';
      const result = await localRequest('direct', input, pending.signal);
      if (!current()) throw Error('The target or model changed. Ask again.');
      present(readBeamProposal(result, input, true));
    } catch (e) {
      if (job === version) fail(e);
    } finally {
      if (job === version) stop();
    }
  }
  get('copy').onclick = () => suggest(true);
  ask.onclick = () => suggest(false);
  return {
    reset,
    available(ready: boolean) {
      if (!ready && !panel.hidden) reset();
      panel.hidden = !ready;
    },
  };
}
