import { isLauncher } from './audio';
import { type LibraryEntry, type LibraryKind, libraryKinds, syncLibrary } from './library';
import { paletteSuggestion } from './libraryCommands';
import { type Show } from './model';
import { guardProgram } from './programming';
import { recordEdits } from './programFields';
import { suggestPlan } from './showPlan';
import { esc, icon } from './ui';

const examples: Record<LibraryKind, string> = {
  color: 'teal and amber',
  move: 'opening fan, half speed',
  beam: 'zoom 8, gobo bars',
  point: 'downstage 1.5',
  level: '85%, signal kick, amount 60%',
  group: 'fixtures 1-4,7',
};
export function promptField(e: LibraryEntry) {
  const local = isLauncher();
  return `<details class="lp-prompt">
    <summary>${icon(local ? 'Sparkles' : 'PencilRuler', 14)}${local ? 'Edit with AI or a command' : 'Quick edit'}</summary>
    <div>
      <label for="lp-request">${local ? 'Ask for one change or enter a command' : 'Enter a ' + esc(libraryKinds[e.kind].toLowerCase()) + ' edit'}</label>
      <textarea rows="2" id="lp-request" spellcheck="false" maxlength="180" placeholder="${esc(examples[e.kind])}"></textarea>
      <div class="lp-row">${local ? '<button id="lp-ask" type="button" class="box">Draft with AI</button>' : ''}
      <button type="button" id="lp-test" class="primary">Try edit</button></div>
      <small role="status" id="lp-reply">${e.kind === 'point' ? 'Use metres. Left and right follow the plot. Upstage moves away from the audience.' : 'Only this palette and its linked layers change in the draft.'}</small>
    </div></details>`;
}

/** Validate every linked cue and playback before replacing the editable draft. */
export function paletteEdit(show: Show, entry: LibraryEntry, text: string, assistant: boolean) {
  const values = paletteSuggestion(show, entry, text);
  if (JSON.stringify(values) === JSON.stringify(entry.values)) throw Error('These settings are already in use.');
  const { cues, executors, library } = show;
  const next = { ...show, ...structuredClone({ cues, executors, library }) };
  next.library![library!.indexOf(entry)].values = values;
  syncLibrary(next);
  if (assistant) guardProgram(show, next);
  recordEdits(show, next, assistant ? 'assistant' : 'operator');
  return next;
}

export function bindPrompt(
  parent: HTMLElement,
  show: Show,
  e: LibraryEntry,
  cue: number,
  layer: number,
  apply: (next: Show) => void,
) {
  const input = parent.querySelector<HTMLTextAreaElement>('#lp-request')!;
  const reply = parent.querySelector<HTMLElement>('#lp-reply')!;
  const ask = parent.querySelector<HTMLButtonElement>('#lp-ask');
  const test = parent.querySelector<HTMLButtonElement>('#lp-test')!;
  let controller: AbortController | undefined;
  let original = '';
  let generated: string | undefined;
  const canonical = (value: string) => value.trim().replace(/ +/g, ' ').toLowerCase();
  const number = show.library!.indexOf(e) + 1;
  function fail(error: unknown) {
    reply.textContent = error instanceof Error ? error.message : 'Try a more specific edit.';
    reply.classList.add('lp-warning');
  }
  function reset() {
    controller?.abort();
    controller = undefined;
    if (ask) ask.textContent = 'Draft with AI';
    test.disabled = false;
    reply.classList.remove('lp-warning');
    reply.textContent = 'Try edit previews this change in the draft.';
  }
  input.oninput = reset;
  input.onkeydown = (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      if (ask && (ev.ctrlKey || ev.metaKey)) ask.click();
      else test.click();
    }
  };
  test.onclick = () => {
    try {
      if (parent.closest('dialog')?.querySelector(':invalid'))
        throw Error('Finish editing the fields below first.');
      const assistant = generated === canonical(input.value);
      if (assistant && original !== JSON.stringify(e.values)) throw Error('The palette changed. Try again.');
      apply(paletteEdit(show, e, input.value, assistant));
    } catch (err) {
      fail(err);
    }
  };
  if (ask)
    ask.onclick = async () => {
      if (controller) return reset();
      const text = input.value.trim();
      if (!text) return fail('Describe the change first.');
      reset();
      const generation = (controller = new AbortController());
      const atRequest = JSON.stringify(e.values);
      ask.textContent = 'Cancel';
      test.disabled = true;
      reply.textContent = 'Drafting with AI…';
      try {
        const prefix = 'palette ' + number + ' ' + e.kind + ' ';
        const line = await suggestPlan(
          'Set ' + prefix + text,
          show,
          { cue, layer, fixture: -1 },
          '',
          generation.signal,
        );
        if (!input.isConnected || generation.signal.aborted) return;
        if (atRequest !== JSON.stringify(e.values)) throw Error('The palette changed. Try again.');
        if (!line.startsWith(prefix) || /[\r\n]/.test(line))
          throw Error('Ask for one change to ' + e.name + ' only.');
        const proposal = line.slice(prefix.length);
        paletteEdit(show, e, proposal, true);
        reset();
        original = atRequest;
        generated = canonical(proposal);
        input.value = proposal;
        reply.textContent = 'AI draft ready. Edit the command or choose Try edit to preview.';
      } catch (error) {
        if (!generation.signal.aborted && input.isConnected) {
          reset();
          fail(error);
        }
      }
    };
  return () => controller?.abort();
}
