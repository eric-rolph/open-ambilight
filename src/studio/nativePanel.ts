import './nativePanel.css';
import { download, esc, icon } from './ui';
import type { Show } from './model';
import { extension } from './fileExchange';
import {
  compareFiles,
  fresh,
  handoff,
  inspectProject,
  isBundle,
  nativeTypes,
  packageProject,
  revised,
  projectFiles,
  objectFile,
  unpackProject,
  type Handoff,
} from './nativeProject';
import { returnTypes } from './nativeReturn';
import { touchBridge } from './touchNative';
import { decodeTouchDat, encodeTouchDat } from './touchDat';

const button = (id: string, text: string, primary = false) =>
  `<button type="button" class="${primary ? 'primary' : 'box'}" id="np-${id}">${esc(text)}</button>`;
const sizes = (file: File) =>
  file.size < 1048576 ? Math.ceil(file.size / 1024) + ' KiB' : (file.size / 1048576).toFixed(1) + ' MiB';
const row = (f: File) => `<strong>${esc(f.name)}</strong><small>${sizes(f)}</small>`;
const types = Object.keys(returnTypes)
  .map((k) => '.' + k)
  .join(',');
const notes = (lines: string[]) => lines.map((text) => `<p>${esc(text)}</p>`).join('');
type Options = { active: () => boolean; back: () => void; review: (file: File, resume: () => void) => void };

export function nativePanel(body: HTMLElement, show: Show, initial: File[], options: Options) {
  let project: Awaited<ReturnType<typeof inspectProject>> | undefined;
  let input: Handoff | undefined,
    sent: File | undefined,
    report: Awaited<ReturnType<typeof compareFiles>> | undefined;
  let pending: File | undefined,
    error = '',
    summary = '',
    action = 0,
    busy = '';
  let transferNotes: string[] = [];
  let changes: string[] = [];
  let ticket = 0;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => body.querySelector<T>('#np-' + id)!;
  const on = (id: string, fn: () => void) => {
    const b = get(id);
    if (b)
      b.onclick = () => {
        try {
          fn();
        } catch (e) {
          failure(e);
        }
      };
  };
  function failure(e: unknown) {
    error = e instanceof Error ? e.message : 'Could not read these files.';
    draw();
  }
  function run(message: string, work: () => Promise<void>) {
    if (busy || !options.active()) return;
    const current = ++ticket;
    error = '';
    busy = message;
    draw();
    void work()
      .catch((e) => {
        error = e instanceof Error ? e.message : 'Check your files.';
      })
      .finally(() => {
        if (options.active() && ticket === current) {
          busy = '';
          draw();
        }
      });
  }
  function pick(id: string, accept: string, fn: (files: File[]) => void, multiple = false) {
    on(id, () => {
      const picker = get<HTMLInputElement>('picker');
      picker.multiple = multiple;
      picker.accept = accept;
      picker.value = '';
      picker.onchange = () => {
        const files = Array.from(picker.files ?? []);
        if (files.length && options.active()) fn(files);
      };
      picker.click();
    });
  }
  function resetRevision() {
    sent = undefined;
    report = undefined;
    summary = '';
    transferNotes = [];
    changes = [];
  }
  async function link(f?: File) {
    input = undefined;
    action = 0;
    pending = f;
    resetRevision();
    if (project && (f || ['rpp', 'esf3d'].includes(project.kind))) input = await handoff(show, project, f);
  }
  function start(files: File[]) {
    run('Reading local project…', async () => {
      project = undefined;
      input = undefined;
      pending = undefined;
      action = 0;
      resetRevision();
      if (files.length === 1 && isBundle(files[0])) {
        if (files[0].size > 140 * 1024 * 1024) throw Error('Native ZIP exceeds 140 MiB.');
        const restored = await unpackProject(new Uint8Array(await files[0].arrayBuffer()));
        await compareFiles(show, restored.sent, restored.sent, restored.project);
        project = restored.project;
        sent = restored.sent;
        summary = 'Reopened handoff · both SHA-256 hashes match the manifest.';
        return;
      }
      const pair = await projectFiles(files);
      project = await inspectProject(pair.project);
      await link(pair.companion);
    });
  }
  function draw() {
    const p = project;
    const canPair = p && p.platform.accepts.some((k) => k !== p.kind);
    const actions = input?.actions ?? [];
    const intro = p
      ? `<div class="np-file">${row(p.file)}</div>
          <details><summary>${esc(p.identification)} · SHA-256</summary><code>${p.source.sha256}</code></details>
          <p>${esc(p.platform.how)}</p>`
      : '<p>Keep the original with your edits. Choose a project on its own or alongside its export. You can also reopen a Studio native ZIP.</p><div class="np-types"><span>grandMA3 · SHOW</span><span>Spotlight · VWX</span><span>Eos · ESF / ESF3D</span><span>TouchDesigner · TOE</span><span>REAPER · RPP</span></div>';
    const reviewFile =
      input?.original ??
      (pending && p?.platform.accepts.includes(extension(pending.name)) ? pending : undefined);
    const inputPanel = p
      ? `<article>
       <h4>02 <span>Prepare a copy</span></h4>
       <div class="fe-actions">${
         canPair
           ? button(
               'attach',
               'Pair ' +
                 p.platform.accepts
                   .filter((k) => k !== p.kind)
                   .join(' or ')
                   .toUpperCase(),
               !input && !sent,
             )
           : ''
       }
         ${p.kind === 'esf3d' ? button('embedded', 'Use embedded scene') : ''}
         ${p.kind === 'toe' ? button('fresh', 'Use Studio cues') : p.platform.accepts.includes('mvr') ? button('fresh', 'New Studio plot') : ''}
         ${reviewFile ? button('review', 'Review in Studio') : ''}</div>
       ${
         input
           ? `<div class="np-file">${row(input.original)}</div><small>${esc(input.info)}</small>
         ${actions.length ? `<div class="np-line"><select id="np-mode" aria-label="Fields to write">${actions.map((a, i) => `<option value="${i}" ${i === action ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select>${button('prepare', 'Prepare revision', true)}</div>` : '<p>Review this file in Studio to see its available edits.</p>'}
         ${input.warnings.length ? `<details><summary>Transfer limits</summary>${notes(input.warnings)}</details>` : ''}`
           : ''
       }
       ${
         sent
           ? `<div class="np-ready"><div class="np-file">${row(sent)}</div><small>${esc(summary)}</small>
         ${notes(transferNotes)}
         ${changes.length ? `<details><summary>Review ${changes.length} differences</summary><div class="np-issues">${notes(changes.slice(0, 100))}</div>${changes.length > 100 ? button('diff', 'Download all differences') : ''}</details>` : ''}
         <div class="fe-actions">${button('save', 'Save revision')}${button('zip', 'Save handoff ZIP', true)}${button('inspect', 'Inspect revision')}</div>
         <p>The ZIP contains your original project and the revision. Keep the ZIP private. Review scripts and console commands offline.</p>
         ${p.kind === 'toe' ? `<div class="fe-actions">${button('dat', extension(sent.name) === 'table' ? 'Save cue TSV' : 'Save .table')}${button('bridge', 'Save Text DAT')}</div>
         <p>Use the .table with the <a href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/touch-native.md" target="_blank" rel="noopener noreferrer">local project helper</a> to build a new TOE. In the editor, you can instead paste the bridge into a Text DAT named oa_bridge in /project1.</p>` : ''}</div>`
           : ''
       }
       </article>`
      : '';
    const result = report
      ? `<div class="np-result ${report.differences ? 'np-mismatch' : ''}" role="status">
        <strong>${report.differences ? report.differences + ' differences' : 'Compared fields match'} · ${report.expected} sent / ${report.returned} returned</strong>
        <small>${esc(report.returnedFile.name)} · ${esc(report.scope)}</small>
        ${notes(report.notes)}${report.identical ? '<p>Identical bytes. This could be the same file. A reload cannot be inferred.</p>' : ''}
        ${report.issues.length ? `<div class="np-issues">${notes(report.issues.slice(0, 50))}</div>` : ''}
        ${button('report', 'Save full report')}</div>`
      : '';
    body.innerHTML = `<div class="fe-review np">
      <div class="fe-heading"><button id="np-back" type="button">${icon('ArrowLeft', 14)} All formats</button>
      <strong>Native projects</strong><small>Local only</small></div>
      <input id="np-picker" type="file" hidden>
      <article><div class="fe-heading"><h4>01 <span>${p ? esc(p.platform.title) : 'Original project'}</span></h4>
        ${button('open', p ? 'Change project' : 'Choose project', !p)}</div>${intro}</article>
      ${inputPanel}
      <article><h4>${p ? '03' : '02'} <span>Check a returned export</span></h4>
        <p>Compare the file you sent with a fresh export after reopening in the original app. This checks file contents only.</p>
        ${sent ? `<div class="np-file"><span>Sent · ${esc(sent.name)}</span><small>${sizes(sent)}</small></div>` : ''}
        <div class="fe-actions">${button('sent', sent ? 'Change sent file' : 'Choose sent file')}${sent ? button('returned', 'Compare return', true) : ''}</div>
        ${result}</article><div id="np-status" role="status" class="${error ? 'fe-error' : 'fe-status'}">${esc(error || busy)}</div>
      </div>`;
    on('back', options.back);
    if (error) get('status').scrollIntoView({ block: 'nearest' });
    if (busy) {
      for (const node of body.querySelectorAll<HTMLButtonElement | HTMLSelectElement>(
        '.np button:not(#np-back),.np select',
      ))
        node.disabled = true;
      return;
    }
    pick('open', nativeTypes + ',.mvr,.csv,.xml,.tsv,.table,.zip', start, true);
    if (p) {
      pick(
        'attach',
        p.platform.accepts
          .filter((k) => k !== p.kind)
          .map((k) => '.' + k)
          .join(','),
        (fs) =>
          run('Reading export…', async () => {
            resetRevision();
            input = undefined;
            pending = undefined;
            await link(await objectFile(fs));
          }),
        p.kind === 'show',
      );
      on('embedded', () => run('Reading scene…', () => link()));
      on('review', () => options.review(reviewFile!, draw));
      on('fresh', () =>
        run('Preparing export…', async () => {
          resetRevision();
          sent = fresh(show, p);
          summary = 'New export from the open Studio show.';
        }),
      );
      if (actions.length)
        get<HTMLSelectElement>('mode').onchange = (e) => {
          action = +(e.target as HTMLSelectElement).value;
          resetRevision();
          error = '';
          draw();
        };
      on('prepare', () =>
        run('Preparing revision…', async () => {
          resetRevision();
          const draft = actions[action].prepare();
          const copy = revised(input!.original, draft.data);
          const comparison = await compareFiles(show, input!.original, copy, p);
          sent = copy;
          changes = comparison.issues;
          transferNotes = [...new Set([...draft.notes, ...comparison.notes])];
          summary = draft.summary + ' · ' + comparison.differences + ' differences from original.';
        }),
      );
      on('zip', () =>
        run('Packing handoff…', async () => {
          const zip = await packageProject(p, sent!);
          if (options.active()) download('Studio.native.zip', zip.slice(), 'application/zip');
        }),
      );
      on('inspect', () => options.review(sent!, draw));
      on('save', () => download(sent!.name, sent!, 'application/octet-stream'));
      on('dat', () =>
        run('Converting cue table…', async () => {
          const binary = extension(sent!.name) === 'table';
          const bytes = new Uint8Array(await sent!.arrayBuffer());
          const data = binary ? decodeTouchDat(bytes) : encodeTouchDat(bytes);
          if (options.active())
            download(binary ? 'oa_cues.tsv' : 'oa_cues.table', data.slice(),
              binary ? 'text/tab-separated-values;charset=utf-8' : 'application/octet-stream');
        }),
      );
      on('bridge', () =>
        run('Creating Text DAT…', async () => {
          const data = new Uint8Array(await sent!.arrayBuffer());
          const script = touchBridge(extension(sent!.name) === 'table' ? decodeTouchDat(data) : data);
          if (options.active()) download('oa_bridge.py', script, 'text/plain');
        }),
      );
    }
    pick(
      'sent',
      p ? p.platform.accepts.map((k) => '.' + k).join(',') : types,
      (fs) => {
        resetRevision();
        run('Checking sent file…', async () => {
          const f = await objectFile(fs);
          if (
            !Object.hasOwn(returnTypes, extension(f.name)) ||
            (p && !p.platform.accepts.includes(extension(f.name)))
          )
            throw Error('Choose a compatible sent file.');
          await compareFiles(show, f, f, p);
          sent = f;
          summary = 'Selected manually. Confirm this is the copy you sent.';
        });
      },
      !p || p.kind === 'show',
    );
    if (sent) {
      const pair = extension(sent.name) === 'zip';
      pick(
        'returned',
        pair ? '.zip,.xml' : ['tsv', 'table'].includes(extension(sent.name)) ? '.table,.tsv' : '.' + extension(sent.name),
        (fs) => {
          report = undefined;
          run('Comparing files…', async () => {
            report = await compareFiles(show, sent!, await objectFile(fs), p);
          });
        },
        pair,
      );
    }
    on('report', () => download('Studio-return.json', JSON.stringify(report, null, 2), 'application/json'));
    on('diff', () => download('Studio-revision.json', JSON.stringify(changes, null, 2), 'application/json'));
  }
  if (initial.length) start(initial);
  else draw();
}
