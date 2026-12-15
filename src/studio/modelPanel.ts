import { dialog, open, opts, esc, icon, toast } from './ui';
import { isLauncher } from './audio';
import {
  connect,
  disconnect,
  providers,
  discover,
  session,
  connectionLabel,
  usesCloud,
  recentModel,
  type Pick,
  type Provider,
} from './modelConnection';
import './modelPanel.css';

export function openModels(update: () => void) {
  if (!isLauncher()) {
    open(
      'AI connections',
      `<div class="mp-panel">
     <h3>Studio in your browser</h3>
     <p>Browser scoring and editable commands work here. Open the Windows launcher to connect LM Studio, Ollama or a cloud account and choose a fallback.</p>
     <p>Use the same show on both devices with Show file → Export show. Relink the original music when opening a file.</p>
     <a href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/ai-connections.md" target="_blank" rel="noopener noreferrer">Read the connection guide ↗</a>
     </div>`,
    );
    return;
  }
  const prior = session();
  const last = recentModel();
  open(
    'AI connections',
    `<div class="mp-panel">
 <div class="mp-current"><div>${icon('Sparkles', 18)}<div><small>Current connection · This tab</small><b>${esc(connectionLabel())}</b>
 ${last ? `<small>${last.fallback ? 'Fallback' : 'Primary'} used · ${esc(last.used.provider)} / ${esc(last.used.model)} · ${esc(last.at.toLocaleTimeString())}</small>` : ''}</div></div>
 <button class="box" id="mp-reset" ${prior ? '' : 'hidden'}>Use defaults</button></div>
 <p>Choose a model for Director and the editing assistants. A fallback retries a failed request with the same brief and show context. Browser scoring runs independently.</p>
 <div id="mp-form" hidden>
 <label class="mp-check"><input type="checkbox" id="mp-cloud" ${usesCloud() ? 'checked' : ''}>Allow cloud providers in this tab</label>
 <div id="mp-privacy" hidden>Cloud services can receive track labels, music measurements, creative briefs and relevant show details, including during automatic scoring. Charges may apply to either model. Audio stays here. Selecting a configured service refreshes its catalog.</div>
 <div class="mp-grid"></div>
 <p class="mp-caption">Model lists refresh when opened. Enter an ID for unlisted models. Availability and structured output support depend on your provider.</p>
 <p class="mp-caption">Keys go to the local launcher and the selected service. Session keys expire after 12 idle hours or when the launcher quits. Loopback services can have their own forwarding settings.</p>
 </div>
 <div class="mp-actions"><span role="status" id="mp-status">Reading connections…</span><button id="mp-cancel" class="box">Cancel</button><button id="mp-save" class="primary" disabled>Use models</button></div></div>`,
    true,
  );
  dialog.classList.add('mp-dialog');
  const q = <T extends HTMLElement = HTMLInputElement>(key: string) => dialog.querySelector<T>('#mp-' + key)!;
  const [save, cancel, reset, cloud, form, status] = [
    'save',
    'cancel',
    'reset',
    'cloud',
    'form',
    'status',
  ].map((k) => q(k));
  const lifetime = new AbortController();
  const jobs: Array<AbortController | undefined> = [];
  let rows: Provider[] = [];
  let saving = false;
  const active = () => form.isConnected && dialog.open && !lifetime.signal.aborted;
  function stop() {
    lifetime.abort();
    jobs.forEach((job) => job?.abort());
    for (const secret of form.querySelectorAll<HTMLInputElement>('input[type="password"]')) secret.value = '';
    dialog.removeEventListener('cancel', escape);
    if (form.isConnected) form.replaceChildren();
  }
  function escape(e: Event) {
    if (saving) e.preventDefault();
  }
  dialog.addEventListener('cancel', escape);
  dialog.addEventListener('close', stop, { once: true });
  cancel.onclick = () => dialog.close();
  const error = (reason: unknown) =>
    reason instanceof Error && !(reason instanceof TypeError)
      ? reason.message
      : 'Could not reach the launcher. Restart Studio and try again.';
  function message(text: string, warn = false) {
    status.textContent = text;
    status.classList.toggle('mp-warn', warn);
  }
  function busy(value: boolean) {
    saving = value;
    save.disabled = value || !rows.length;
    cancel.disabled = reset.disabled = value;
    dialog.querySelector<HTMLButtonElement>('[data-act="close"]')!.disabled = value;
    form.inert = value;
  }
  function current(i: number) {
    return rows.find((r) => r.id === q('provider' + i).value);
  }
  function pick(i: number): Pick {
    const provider = current(i)!;
    const key = q('key' + i).value.trim();
    const reuse = prior?.choices[i]?.provider === provider.id && !key;
    return {
      provider: provider.id,
      model: q('model' + i).value.trim(),
      ...(key ? { key } : reuse ? { reuse: i } : {}),
    };
  }
  function progress(i: number, info: string, warn = false) {
    const output = q('note' + i);
    output.textContent = info;
    output.classList.toggle('mp-warn', warn);
  }
  async function refresh(i: number) {
    const provider = current(i);
    if (!provider || (!provider.local && !cloud.checked)) return;
    jobs[i]?.abort();
    const job = (jobs[i] = new AbortController());
    const btn = q('refresh' + i);
    btn.disabled = true;
    const list = q('list' + i);
    const input = q('model' + i);
    progress(i, 'Reading models…');
    try {
      const models = await discover(pick(i), cloud.checked, job.signal);
      if (!active() || job.signal.aborted) return;
      list.replaceChildren(...models.map((value) => new Option(value, value)));
      const browse = q<HTMLSelectElement>('browse' + i);
      browse.replaceChildren(
        new Option('Browse ' + models.length + ' models…', ''),
        ...models.map((value) => new Option(value, value)),
      );
      browse.hidden = !models.length;
      browse.onchange = () => {
        if (browse.value) input.value = browse.value;
        browse.value = '';
      };
      if (models.length === 1 && !input.value) input.value = models[0];
      if (provider.id === 'cue_worker')
        return progress(i, 'Worker online · Classic default suggested. You can enter another @cf/ model ID.');
      progress(
        i,
        models.length
          ? models.length +
              (models.length === 1 ? ' model' : ' models') +
              ' · ' +
              new Date().toLocaleTimeString()
          : 'No models listed. Try entering the ID.',
      );
    } catch (e) {
      if (active() && !job.signal.aborted) progress(i, error(e), true);
    } finally {
      if (active() && !job.signal.aborted) btn.disabled = false;
    }
  }
  function selectProvider(i: number) {
    jobs[i]?.abort();
    const provider = current(i);
    const last = prior?.choices[i];
    const reuse = !!provider && provider.id === last?.provider;
    const secret = q('key' + i),
      model = q('model' + i);
    q('fields' + i).hidden = !provider;
    q('off' + i).hidden = !!provider;
    secret.value = '';
    model.value = reuse ? last!.model : '';
    q('list' + i).replaceChildren();
    q('browse' + i).hidden = true;
    q('refresh' + i).disabled = false;
    if (!provider) return;
    const allow = provider.local || cloud.checked;
    q('fields' + i).inert = !allow;
    q('endpoint' + i).textContent = provider.base;
    q('endpoint' + i).title = provider.env;
    const worker = provider.id === 'cue_worker';
    secret.disabled = !allow || worker;
    secret.parentElement!.hidden = worker;
    q('scope' + i).hidden = !worker;
    secret.placeholder = reuse
      ? 'Keep current credentials'
      : provider.local
        ? 'Optional'
        : provider.configured
          ? 'Using environment key'
          : 'Enter session key';
    progress(i, allow ? provider.env : 'Allow cloud providers to continue.', !allow);
    if (allow && (provider.configured || reuse)) void refresh(i);
  }
  function render() {
    form.hidden = false;
    q('privacy').hidden = !cloud.checked;
    const map = Object.fromEntries(rows.map((p) => [p.id, p.name + (p.local ? ' · Local' : '')]));
    form.querySelector('.mp-grid')!.innerHTML = [0, 1]
      .map(
        (i) => `<div class="mp-slot">
     <h3>${i ? 'Fallback' : 'Primary'}<small>${i ? 'Optional' : 'First choice'}</small></h3>
     <label>Provider<select id="mp-provider${i}" aria-label="${i ? 'Fallback' : 'Primary'} provider">${opts(i ? { '': 'None', ...map } : map, prior?.choices[i]?.provider ?? (i ? '' : 'lmstudio'))}</select></label>
     <div id="mp-fields${i}">
       <small id="mp-endpoint${i}"></small>
       <p id="mp-scope${i}" class="mp-caption" hidden>For files, use <b>Model scope → Sections only</b>. The worker receives a synthetic title, tempo, style and up to 800 characters of your brief. Studio expands its cues into eight editable looks. Individual cues and editing need another provider, which may receive full context.</p>
       <label>API key<input id="mp-key${i}" type="password" autocomplete="new-password" maxlength="4096" spellcheck="false"></label>
       <label>Model ID<input id="mp-model${i}" type="text" autocomplete="off" spellcheck="false" maxlength="255" placeholder="Search or enter an ID" list="mp-list${i}"></label><datalist id="mp-list${i}"></datalist>
       <div class="mp-fetch"><select id="mp-browse${i}" aria-label="Browse ${i ? 'fallback' : 'primary'} models" hidden></select><button class="box" title="Refresh models" id="mp-refresh${i}">${icon('Repeat2', 14)}Refresh</button></div>
     </div>
     <small role="status" id="mp-note${i}"></small>
     <p id="mp-off${i}">If the primary fails, Studio will report the error. Your saved show stays intact.</p>
     </div>`,
      )
      .join('');
    for (const i of [0, 1]) {
      q('provider' + i).onchange = () => {
        selectProvider(i);
        message('');
      };
      q('refresh' + i).onclick = () => void refresh(i);
      q('key' + i).oninput = () => {
        jobs[i]?.abort();
        q('refresh' + i).disabled = false;
        q('list' + i).replaceChildren();
        q('browse' + i).hidden = true;
        progress(i, 'Refresh to list models for this account.');
      };
      q('key' + i).onchange = () => {
        if (q('key' + i).value.trim()) void refresh(i);
      };
      selectProvider(i);
    }
    message('Applies until you close or reload this tab.');
    save.disabled = false;
  }
  cloud.onchange = () => {
    q('privacy').hidden = !cloud.checked;
    for (const i of [0, 1]) if (current(i) && !current(i)?.local) selectProvider(i);
    message(cloud.checked ? 'Cloud requests may incur charges.' : 'Choose local models only.');
  };
  reset.onclick = async () => {
    busy(true);
    try {
      await disconnect();
      dialog.close();
      update();
      toast('Default LM Studio connection restored.');
    } catch {
      dialog.close();
      update();
      toast('Tab disconnected. Restart the launcher to clear any remaining keys.', 7500);
    }
  };
  save.onclick = async () => {
    const choices: Pick[] = [];
    for (const i of [0, 1]) {
      const row = current(i);
      if (!row) continue;
      if (!row.local && !cloud.checked)
        return message('Enable cloud access or select a local endpoint.', true);
      const item = pick(i);
      if (!item.model) return message('Choose a model ID for ' + row.name + '.', true);
      choices.push(item);
    }
    busy(true);
    try {
      await connect(choices, cloud.checked);
      dialog.close();
      update();
      toast('AI connection · ' + connectionLabel(), 5000);
    } catch (e) {
      message(error(e), true);
      busy(false);
    }
  };
  void providers(lifetime.signal)
    .then((result) => {
      if (active()) {
        rows = result;
        render();
      }
    })
    .catch((reason) => {
      if (active()) message(error(reason), true);
    });
}
