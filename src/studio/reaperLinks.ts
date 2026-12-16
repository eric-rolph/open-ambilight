import { relinkReaper, type scanReaper } from './reaperExchange';

export function reaperLinks(before: HTMLElement, files: ReturnType<typeof scanReaper>['waves']) {
  const panel = document.createElement('details');
  panel.innerHTML = `<summary></summary>
    <small>Studio reads references only. It cannot check which files exist. Place replacement audio beside the downloaded RPP or in a subfolder. Both copy options use your new paths. Applying cue times to Studio leaves media alone.</small>
    <label class="fe-domain">WAV source <select id="fe-wave"></select></label>
    <label class="fe-domain">New relative path
      <input id="fe-wave-path" type="text" maxlength="512" placeholder="Media/Drums.wav" autocomplete="off">
    </label>
    <small role="status"></small>
    <button class="box" id="fe-wave-reset" type="button">Reset paths</button>`;
  const paths = new Map<string, string>();
  const summary = panel.querySelector('summary')!;
  const select = panel.querySelector('select')!;
  const input = panel.querySelector('input')!;
  input.style.maxWidth = '100%';
  select.style.display = input.style.display = 'block';
  const status = panel.querySelector<HTMLElement>('[role=status]')!;
  const reset = panel.querySelector('button')!;
  const options = document.createDocumentFragment();
  for (const f of files) options.append(new Option(f.path));
  select.append(options);
  const current = () => files[select.selectedIndex];
  const refresh = () => {
    summary.textContent = 'Relink WAV files · ' + files.length + ' referenced · ' + paths.size + ' changed';
    reset.disabled = !paths.size;
    const { path, uses } = current();
    select.options[select.selectedIndex].text = (paths.has(path) ? 'Edited · ' : '') + path;
    status.textContent =
      (uses === 1 ? '1 reference' : uses + ' references') +
      ' · ' +
      (paths.has(path) ? 'Copies use ' + paths.get(path) : 'Original path retained');
  };
  select.onchange = () => {
    input.value = paths.get(current().path) ?? '';
    refresh();
  };
  input.oninput = () => {
    const { path } = current();
    if (input.value && input.value !== path) paths.set(path, input.value);
    else paths.delete(path);
    refresh();
  };
  reset.onclick = () => {
    paths.clear();
    files.forEach((f, i) => { select.options[i].text = f.path; });
    input.value = '';
    refresh();
  };
  refresh();
  before.before(panel);
  return (bytes: Uint8Array) => relinkReaper(bytes, paths);
}
