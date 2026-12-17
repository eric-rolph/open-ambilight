import './nativePanel.css';
import { exampleReview } from './nativeExample';
import { recordList, bindRecords, type List } from './nativeRecords';
import { practiceReturn } from './nativePractice';
import { outcomes, type Outcome } from './nativeLineage';
import { handoffGuide, platforms, type ProjectKind } from './nativeFormats';
import { download, esc, icon } from './ui';
import type { Show } from './model';
import { extension } from './fileExchange';
import {
  compareFiles,
  sameExchange,
  reviewReturn,
  type ReturnSet,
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
import { returnTypes, previewFields } from './nativeReturn';
import { touchBridge } from './touchNative';
import { decodeTouchDat, encodeTouchDat } from './touchDat';
import { visualInventory, visualPlan, planFingerprint } from './touchLiteral';
import { graphReview } from './touchGraphReview';
import { maLabelLines, maLabelPlan, type LabelPlan } from './maLabelPlan';

const button = (id: string, text: string, primary = false) =>
  `<button type="button" class="${primary ? 'primary' : 'box'}" id="np-${id}">${esc(text)}</button>`;
const sizes = (file: File) =>
  file.size < 1048576 ? Math.ceil(file.size / 1024) + ' KiB' : (file.size / 1048576).toFixed(1) + ' MiB';
const row = (f: File) => `<strong>${esc(f.name)}</strong><small>${sizes(f)}</small>`;
const types = Object.keys(returnTypes)
  .map((k) => '.' + k)
  .join(',');
const notes = (lines: string[]) => lines.map((text) => `<p>${esc(text)}</p>`).join('');
const differenceCount = (n: number) => n + (n === 1 ? ' difference' : ' differences');
type Comparison = Pick<ReturnSet['report'], 'issues' | typeof previewFields>;
function comparisonLabel(report: Comparison) {
  const n = report.issues.length;
  return report[previewFields] ? n + (n === 1 ? ' changed record' : ' changed records') : differenceCount(n);
}
function differences(report: Comparison, returned = false): List {
  const columns = returned ? ['Sent', 'Returned'] : ['Original', 'Revision'];
  const value = (s: string) => s ? esc(s) : '<em>Empty</em>';
  return {
    label: returned ? 'return differences' : 'revision differences',
    rows: report.issues,
    render(issue, i) {
      const fields = report[previewFields]?.get(i);
      if (!fields) return `<p>${esc(issue)}</p>`;
      return fields.map(f => `<div class="np-change"><strong>${esc(f.label)}</strong>
        <span><small>${columns[0]} </small>${value(f.before)}</span>
        <span><small>${columns[1]} </small>${value(f.after)}</span></div>`).join('');
    },
  };
}
function historyView(report: ReturnSet['report'], list: (data: List) => string) {
  const review = report.lineage;
  if (!review) return report.traceWarning
    ? `<p>Three-way check unavailable · ${esc(report.traceWarning)} The sent and returned files are compared below.</p>`
    : '<small>Two-file comparison · no matching original export for this revision.</small>';
  const { counts, edits } = review;
  const total = counts.retained + counts.reverted + counts.diverged;
  const groups = (Object.keys(outcomes) as Outcome[]).map(kind => {
    const items = edits.filter(e => e.outcome === kind);
    if (!items.length) return '';
    return `<details data-result="${kind}"><summary>${outcomes[kind]} <b>${items.length}</b></summary>
      ${list({label: outcomes[kind], rows: items.map(e => e.id)})}</details>`;
  }).join('');
  return `<section class="np-history" aria-label="Three-way check">
    <strong>${total ? counts.retained + ' of ' + total + ' revised records kept as sent' : 'No revision changes in the tracked records'}</strong>
    <small>Original · ${esc(report.baselineFile!.name)} → Sent → Returned</small>
    ${groups}
    <small>${review.unchanged} records stayed the same across all three files, counting settings separately from objects. ${counts.external ? 'Other changes affect records untouched by the sent revision. ' : ''}${esc(review.limit ?? '')}</small>
  </section>`;
}

function comparisonNotes(lines: string[]) {
  const unique = new Set(lines);
  const parts: string[] = [];
  for (const line of unique) {
    if (line.startsWith('Returned · ') && unique.has('Sent · ' + line.slice(11))) continue;
    const both = line.startsWith('Sent · ') && unique.has('Returned · ' + line.slice(7));
    parts.push(both ? line.slice(7) : line);
  }
  return [...new Set(parts)];
}
function labelPanel(plan: LabelPlan, slot: string) {
  if (plan.blocked) return `<small>${esc(plan.blocked)}</small>`;
  return `<details class="np-labels" open>
    <summary>Apply ${plan.edits.length === 1 ? 'one label' : plan.edits.length + ' labels'} in grandMA3</summary>
    <p>Importing a sequence can change stored fixture values. To keep the existing programming, use the label lines in an offline copy of the original show. Confirm the data pool and sequence number on the desk.</p>
    <div class="np-line"><label for="np-slot">Sequence number</label>
      <input id="np-slot" type="text" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="From desk" value="${esc(slot)}">
      ${button('labels', 'Save label text')}</div>
    <pre id="np-preview" class="np-issues"></pre>
    <small>Review each line before entry. Studio sends nothing. Save, reload and export the same sequence to compare with this revision.</small>
  </details>`;
}
type Graph = Awaited<ReturnType<typeof graphReview>>;
type Inventory = Awaited<ReturnType<typeof visualInventory>>;
function visualEditor(data: Inventory | undefined, index: number, value: string, digest: string | undefined) {
  const current = data?.fields[index];
  return `<details class="np-graph" ${data ? 'open' : ''}><summary>Edit a visual parameter</summary>
    <p>Generate a local <a href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/touch-native.md" target="_blank" rel="noopener noreferrer">network inventory</a> from a trusted project. Choose a static field to prepare one reversible edit in a new TOE.</p>
    ${button('inventory', 'Choose inventory')}
    ${
      data && current
        ? `<p>${data.fields.length} eligible fields · ${data.displayed} of ${data.total} operators listed. Current values stay private in TouchDesigner.</p>
    <div class="np-line"><select id="np-visual" aria-label="Operator and parameter">${data.fields.map((f, i) => `<option value="${i}" ${i === index ? 'selected' : ''}>${esc(f.operator)} · ${esc(f.parameter)} (${esc(f.type)})</option>`).join('')}</select></div>
    <div class="np-line"><label for="np-decimal">New value · ${current.min} to 1</label>
    <input id="np-decimal" type="number" min="${current.min}" max="1" step="any" value="${esc(value)}">
    ${button('plan', 'Save edit plan', true)}</div>
    ${digest ? `<p id="np-plan-instructions">Use the local helper with <strong>--plan Studio-edit.json</strong>, then compare the new TOE and report below.</p>` : ''}`
        : ''
    }
  </details>`;
}
function graphView(graph?: Graph, plan?: string, field?: Inventory['fields'][number]) {
  const matches = !!(
    plan &&
    field &&
    graph &&
    graph.planSHA256 === plan &&
    graph.issues[0] === field.operator + ' · parameter ' + field.parameter + ' · changed'
  );
  const labels = [
    'Operators',
    'Connections',
    'Parameters',
    'Custom parameters',
    'Export references',
    'Unresolved inputs',
    'Opaque files',
    'Total files',
  ];
  const files = graph?.files;
  const needsReview = !!(files?.returned[1] || files?.returned[2] || graph?.after[5]);
  const fileLabels = ['Local references found', 'Missing local references', 'Unverified references'];
  return `<details class="np-graph" ${graph ? 'open' : ''}><summary>Compare TouchDesigner networks</summary>
    <p>Choose the returned TOE and the <a href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/touch-native.md" target="_blank" rel="noopener noreferrer">local helper’s comparison JSON</a> together. Both project fingerprints are checked here.</p>
    ${button('graph', 'Choose TOE + report')}
    ${
      graph
        ? `<div class="np-result ${needsReview || (graph.count && !matches) || (plan && !matches) ? 'np-mismatch' : ''}"><strong>${esc(graph.name)} · ${differenceCount(graph.count)}</strong>
      ${needsReview ? '<p>Review unresolved inputs or missing and unverified references in TouchDesigner before playback.</p>' : ''}
      ${plan ? `<p>${matches ? 'The helper reports one parameter change for this edit plan.' : 'This return does not confirm the current edit plan. Check the project and report.'}</p>` : ''}
      <div class="fe-grid"><table><thead><tr><th>Graph</th><th>Original</th><th>Return</th></tr></thead>
      <tbody>${labels.map((k, i) => `<tr><td>${k}</td><td>${graph.before[i]}</td><td>${graph.after[i]}</td></tr>`).join('')}
      ${files ? fileLabels.map((k, i) => `<tr><td>${k}</td><td>${files.original[i]}</td><td>${files.returned[i]}</td></tr>`).join('') : ''}</tbody></table></div>
      <small>${files ? 'Counts cover references to plain project-relative files. Check the media and dynamic paths separately.' : 'Media availability unchecked. Add --check-files to the local comparison to inspect project-relative references.'}</small>
      <div class="np-issues">${notes([...graph.issues, ...graph.warnings])}</div>
      <small>File fingerprints match the supplied report. Report contents and runtime behavior require independent review.</small>
      </div>`
        : ''
    }</details>`;
}
type Options = {
  preferred?: ProjectKind;
  revision?: File;
  active: () => boolean;
  back: () => void;
  review: (file: File, resume: (copy?: File) => void) => void;
};

export function nativePanel(body: HTMLElement, show: Show, initial: File[], options: Options) {
  const examples = new WeakMap<ReturnSet, string>();
  let preferred = options.preferred;
  let project: Awaited<ReturnType<typeof inspectProject>> | undefined;
  let input: Handoff | undefined, sent: File | undefined, proof: ReturnSet | undefined;
  let baseline: File | undefined;
  let pending: File | undefined,
    error = '',
    summary = '',
    action = 0,
    busy = '';
  let transferNotes: string[] = [];
  let changes: Comparison = { issues: [] };
  let ticket = 0;
  let graph: Graph | undefined;
  let inventory: Inventory | undefined,
    visualIndex = 0,
    decimal = '',
    digest: string | undefined;
  let control = 0;
  let scalar: string | undefined;
  let plan: LabelPlan | undefined;
  let slot = '';
  // File reads can fail after clearing several dependent fields. Keep one immutable
  // set of references so the operator can explicitly recover the previous review.
  function checkpoint() {
    const name = proof?.returned.name ?? sent?.name ?? project?.file.name;
    if (!name) return;
    const saved = { project, input, baseline, pending, sent, proof, summary, transferNotes, changes, action, control,
      scalar, graph, inventory, visualIndex, decimal, digest, plan, slot };
    return {
      name,
      restore() {
        ({ project, input, baseline, pending, sent, proof, summary, transferNotes, changes, action, control,
           scalar, graph, inventory, visualIndex, decimal, digest, plan, slot } = saved);
      },
    };
  }
  let recovery: ReturnType<typeof checkpoint>;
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
    const previousSent = sent;
    const previousProof = proof;
    const trigger = body.contains(document.activeElement) ? document.activeElement?.id : '';
    error = '';
    busy = message;
    draw();
    void work()
      .catch((e) => {
        error = e instanceof Error ? e.message : 'Check your files.';
      })
      .finally(() => {
        if (ticket === current) {
          busy = '';
          if (options.active()) {
            draw();
            // A new result can be below a long fixture or transfer summary. Reveal it
            // without stealing the keyboard from someone browsing another format.
            if (body.hidden || document.activeElement?.closest('.fe-tabs, #fe-finder')) return;
            const target = error ? get('restore') ?? get('status')
              : previousProof !== proof && proof ? get('comparison')
              : previousSent !== sent && sent ? get('revision') ?? get('returned')
              : trigger ? body.querySelector<HTMLElement>('#' + CSS.escape(trigger)) : null;
            target?.focus({ preventScroll: true });
            target?.scrollIntoView({ block: 'nearest' });
          }
        }
      });
  }
  function replace(message: string, work: () => Promise<void>) {
    const previous = recovery ?? checkpoint();
    run(message, async () => {
      try {
        await work();
        recovery = undefined;
      } catch (e) {
        recovery = previous;
        throw e;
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
    baseline = undefined;
    plan = undefined;
    slot = '';
    sent = undefined;
    proof = undefined;
    summary = '';
    transferNotes = [];
    changes = { issues: [] };
  }
  async function link(f?: File) {
    control = 0;
    scalar = undefined;
    input = undefined;
    action = 0;
    pending = f;
    resetRevision();
    if (project && (f || project.platform.accepts.includes(project.kind)))
      input = await handoff(show, project, f);
  }
  async function labelChanges(original: File, revision: File) {
    if (project?.kind !== 'show' || extension(revision.name) !== 'xml') return;
    try {
      plan = maLabelPlan(new Uint8Array(await original.arrayBuffer()), new Uint8Array(await revision.arrayBuffer()));
    } catch {
      plan = { edits: [], blocked: 'Only exact label-only revisions can prepare console commands. Review other changes manually.' };
    }
  }
  function start(files: File[], revision?: File, sample?: File) {
    replace('Reading local project…', async () => {
      project = undefined;
      graph = undefined;
      inventory = digest = undefined;
      visualIndex = 0;
      decimal = '';
      input = undefined;
      pending = undefined;
      control = 0;
      scalar = undefined;
      action = 0;
      resetRevision();
      if (files.length === 1 && isBundle(files[0])) {
        if (files[0].size > 140 * 1024 * 1024) throw Error('Native ZIP exceeds 140 MiB.');
        const restored = await unpackProject(new Uint8Array(await files[0].arrayBuffer()));
        baseline = restored.baseline;
        if (restored.returned) {
          proof = await reviewReturn(
            show,
            restored.sent,
            restored.backup ? [restored.backup, restored.returned] : [restored.returned],
            restored.project,
            baseline,
          );
        } else await compareFiles(show, restored.sent, restored.sent, restored.project);
        project = restored.project;
        sent = restored.sent;
        const source = baseline ?? (project.kind === extension(sent.name) ? project.file : undefined);
        if (source) {
          pending = source;
          try {
            input = await handoff(show, project, source);
          } catch {
            transferNotes.push('The original cannot be edited against the open show. You can still inspect the saved revision.');
          }
          await labelChanges(source, sent);
        }
        summary = proof
          ? 'Reopened review · file hashes match. Comparison rerun from the archived files.'
          : baseline ? 'Reopened handoff · all three SHA-256 hashes match the manifest.' : 'Reopened handoff · both SHA-256 hashes match the manifest.';
        return;
      }
      const pair = await projectFiles(files);
      project = await inspectProject(pair.project);
      await link(pair.companion);
      if (revision) {
        const result = await compareFiles(show, project.file, revision, project);
        sent = revision;
        changes = result;
        summary = 'Latest saved copy · ' + differenceCount(result.differences) + ' from the original.';
        transferNotes = comparisonNotes(result.notes);
        if (sample) {
          proof = await reviewReturn(show, revision, [sample], project);
          if (proof.report.lineage)
            examples.set(proof, await exampleReview(project.file, revision, sample, proof.report.lineage));
        }
      }
    });
  }
  function draw() {
    const lists: List[] = [];
    const list = (data: List) => {
      lists.push(data);
      return recordList(data);
    };
    const p = project;
    const report = proof?.report;
    const example = proof && examples.get(proof);
    const backup = p && sent && extension(sent.name) !== p.kind ? p.kind : undefined;
    const patch = p?.kind === 'wire' || p?.kind === 'maxpat';
    const canPair = p && p.platform.accepts.some((k) => k !== p.kind);
    const actions = input?.actions ?? [];
    const controls = actions[action]?.controls;
    const intro = p
      ? `<div class="np-file">${row(p.file)}</div>
          <details><summary>${esc(p.identification)} · SHA-256</summary><code>${p.source.sha256}</code></details>
          <p>${esc(p.platform.how)}</p>${p.kind === 'toe' ? visualEditor(inventory, visualIndex, decimal, digest) + graphView(graph, digest, inventory?.fields[visualIndex]) : ''}`
      : `<div class="np-guide">
          <label for="np-platform">Application</label>
          <select id="np-platform">
            <option value="">All supported projects</option>
            ${Object.entries(platforms).sort(([,a],[,b]) => a.title.localeCompare(b.title)).map(([kind, app]) =>
              `<option value="${kind}" ${preferred === kind ? 'selected' : ''}>${esc(app.title)} · ${kind.toUpperCase()}</option>`).join('')}
          </select>
          <div id="np-guide" aria-live="polite"></div>
          ${sent ? '' : `<div class="fe-actions">${button('practice', 'Practice a return')}</div>
          <small>Compare three versions of this show’s cue markers in a REAPER simulation. No files needed.</small>`}
        </div>`;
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
         ${reviewFile && !patch ? button('review', p.kind === 'avc' ? 'Edit columns and clips' : 'Review in Studio') : ''}</div>
       ${
         input
           ? `<div class="np-file">${row(input.original)}</div><small>${esc(input.info)}</small>
         ${actions.length ? `<div class="np-line"><select id="np-mode" aria-label="Fields to write">${actions.map((a, i) => `<option value="${i}" ${i === action ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select>${button('prepare', 'Prepare revision', true)}</div>` : patch ? '<p>Inspection only. Resolve the reported issues in the editor before editing.</p>' : '<p>Review this file in Studio to see its available edits.</p>'}
         ${
           controls
             ? `<div class="np-line"><select id="np-control" aria-label="${p.kind === 'maxpat' ? 'Saved scalar' : 'Wire input'}">${controls.map((c, i) => `<option value="${i}" ${i === control ? 'selected' : ''}>Node ${esc(c.id)} · ${esc(c.key)} · ${c.type} · ${c.value}</option>`).join('')}</select>
         <input type="number" id="np-value" aria-label="Input value" step="${controls[control].type === 'integer' ? 1 : 'any'}" value="${esc(scalar ?? String(controls[control].value))}"></div>`
             : ''
         }
         ${input.warnings.length ? `<details><summary>Transfer limits</summary>${notes(input.warnings)}</details>` : ''}`
           : ''
       }
       ${
         sent
           ? `<div class="np-ready" id="np-revision" tabindex="-1" role="group" aria-label="Revision"><div class="np-file">${row(sent)}</div><small>${esc(summary)}</small>
         ${notes(transferNotes)}
         ${plan ? labelPanel(plan, slot) : ''}
         ${changes.issues.length ? `<details><summary>Review ${comparisonLabel(changes)}</summary>${list(differences(changes))}${changes.issues.length > 100 ? button('diff', 'Download all differences') : ''}</details>` : ''}
         <div class="fe-actions">${button('save', 'Save revision')}${button('zip', 'Save handoff ZIP', true)}${patch ? '' : button('inspect', 'Inspect revision')}</div>
         <p>The ZIP contains your original project${baseline ? ', the paired export' : ''} and the revision. Keep the ZIP private. Review scripts and console commands offline.</p>
         ${
           p.kind === 'toe'
             ? `<div class="fe-actions">${button('dat', extension(sent.name) === 'table' ? 'Save cue TSV' : 'Save .table')}${button('bridge', 'Save Text DAT')}</div>
         <p>Use the .table with the <a href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/touch-native.md" target="_blank" rel="noopener noreferrer">local project helper</a> to build a new TOE. In the editor, you can instead paste the bridge into a Text DAT named oa_bridge in /project1.</p>`
             : ''
         }</div>`
           : ''
       }
       </article>`
      : '';
    const reviewPlot = report?.scene;
    const result = report
      ? `<div class="np-result ${report.differences || reviewPlot?.requiresReview ? 'np-mismatch' : ''}" id="np-comparison" tabindex="-1" role="status">
        ${example ? example + '<details class="np-breakdown"><summary>Full comparison</summary>' : ''}
        <strong>${report.differences ? comparisonLabel(report) : reviewPlot?.requiresReview ? 'Review CAD changes' : 'Compared fields match'} · ${report.expected} sent / ${report.returned} returned</strong>
        ${reviewPlot ? `<small>Scene objects · ${reviewPlot.expected} sent / ${reviewPlot.returned} returned${reviewPlot.requiresReview ? ' · Check metadata, commands and model changes below.' : ''}</small>` : ''}
        <small>${esc(report.returnedFile.name)} · ${esc(report.scope)}</small>
        ${!example && report.returnedFile.name === 'Practice - Simulated return.rpp' ? '<p>Practice filename detected. This file cannot confirm an external reload.</p>' : ''}
        ${historyView(report, list)}
        ${notes(comparisonNotes(report.notes).slice(0, 20))}${report.notes.length > 20 ? '<small>See the full report for additional notes.</small>' : ''}${report.identical ? '<p>Identical bytes. This could be the same file. A reload cannot be inferred.</p>' : ''}
        ${report.issues.length ? list(differences(report, true)) : ''}
        ${report.savedProject ? `<details open><summary>Saved project · ${esc(report.savedProject.name)}</summary><code>${esc(report.savedProject.sha256)}</code><p>${report.sameProjectBytes ? 'Identical to the original project.' : 'Project bytes changed.'} Check that the export came from this copy. The comparison covers the export only.</p></details>` : ''}
        ${example ? '</details>' : ''}
        <div class="fe-actions">${p && !patch && !['mvr', 'zip'].includes(extension(proof!.returned.name)) ? button('review-return', 'Inspect returned copy', !!example) : ''}${button('report', 'Save full report')}${p ? button('archive', 'Save review ZIP') : ''}</div>
        ${p ? '<small>Save the review ZIP to reopen these files together. Keep it private.</small>' : ''}</div>`
      : '';
    body.innerHTML = `<div class="fe-review np">
      <div class="fe-heading"><button id="np-back" type="button">${icon('ArrowLeft', 14)} All formats</button>
      <strong>Native projects</strong><small>Local files only</small></div>
      ${sent ? '<small>Switch tabs here to browse other formats. Before closing File exchange, save your ' +
        (p ? (proof ? 'review ZIP' : 'handoff ZIP') + ' to reopen it later.' : 'report or keep the files for another comparison.') + '</small>' : ''}
      <input id="np-picker" type="file" hidden>
      <article><div class="fe-heading"><h4>01 <span>${p ? esc(p.platform.title) : 'Original project'}</span></h4>
        ${button('open', p ? 'Change project' : 'Choose project', !p)}</div>${intro}</article>
      ${inputPanel}
      <article><h4>${p ? '03' : '02'} <span>Check a returned export</span></h4>
        ${example ? '' : '<p>Reopen your copy in the original app, then compare its fresh export with the file you sent.</p>'}
        ${backup ? `<p id="np-backup-tip">Select the saved .${backup} alongside the fresh export to keep both in your review.</p>` : ''}
        ${sent ? `<div class="np-file" id="np-sent-row"><span>Sent · ${esc(sent.name)}</span><small>${sizes(sent)}</small></div>` : ''}
        <div class="fe-actions">${button('sent', sent ? 'Change sent file' : 'Choose sent file')}${sent ? button('returned', 'Compare return', !example) : ''}</div>
        ${result}</article><div id="np-status" tabindex="-1" role="status" class="${error ? 'fe-error' : 'fe-status'}">${esc(error || busy)}</div>
      ${recovery && !busy ? `<div class="np-recover"><span>Previous work available · ${esc(recovery.name)}</span>
        ${button('restore', 'Restore previous review')}</div>` : ''}
      </div>`;
    on('back', options.back);
    on('restore', () => {
      recovery?.restore();
      recovery = undefined;
      error = '';
      draw();
      (get('report') ?? get('save') ?? get('returned') ?? get('open')).focus();
    });
    if (busy) {
      for (const node of body.querySelectorAll<HTMLButtonElement | HTMLSelectElement | HTMLInputElement>(
        '.np button:not(#np-back),.np select,.np input',
      ))
        node.disabled = true;
      return;
    }
    body.querySelectorAll<HTMLElement>('.np-records').forEach((box, i) => bindRecords(box, lists[i]));
    const allTypes = nativeTypes + ',.mvr,.csv,.xml,.tsv,.table,.zip';
    if (p) pick('open', allTypes, start, true);
    else {
      if (!sent) on('practice', () => {
        try {
          start(...practiceReturn(show));
        } catch (e) {
          failure(e);
        }
      });
      const selector = get<HTMLSelectElement>('platform');
      const guide = () => {
        const route = preferred && handoffGuide(preferred);
        get('guide').innerHTML = route
          ? `<strong id="np-files">${esc(route.files)}</strong>
            <p>${esc(route.scope)}</p><p id="np-instructions">${esc(route.how)}</p>`
          : '<p>Select an application for file requirements or open a saved .native.zip review.</p>';
        pick('open', route ? route.picker : allTypes, start, true);
      };
      selector.onchange = () => {
        preferred = Object.hasOwn(platforms, selector.value) ? selector.value as ProjectKind : undefined;
        guide();
      };
      guide();
    }
    if (p) {
      if (p.kind === 'toe') {
        pick('inventory', '.json', ([file]) =>
          replace('Checking network inventory…', async () => {
            inventory = undefined;
            digest = graph = undefined;
            visualIndex = 0;
            decimal = '';
            inventory = await visualInventory(p.source.sha256, file);
          }),
        );
        if (inventory) {
          get<HTMLSelectElement>('visual').onchange = (e) => {
            visualIndex = Number((e.target as HTMLSelectElement).value);
            decimal = '';
            digest = graph = undefined;
            error = '';
            draw();
          };
          get<HTMLInputElement>('decimal').oninput = (e) => {
            decimal = (e.target as HTMLInputElement).value;
            digest = graph = undefined;
            error = '';
            get('status').textContent = '';
            body.querySelector('.np-graph .np-result')?.remove();
            get('plan-instructions')?.remove();
          };
          on('plan', () =>
            run('Preparing edit plan…', async () => {
              const text = visualPlan(p.source.sha256, inventory!.fields[visualIndex], decimal);
              digest = await planFingerprint(text);
              if (options.active()) download('Studio-edit.json', text, 'application/json');
            }),
          );
        }
      }
      pick(
        'graph',
        '.toe,.json',
        (files) =>
          replace('Checking both project fingerprints…', async () => {
            graph = undefined;
            graph = await graphReview(p.source.sha256, files);
          }),
        true,
      );
      pick(
        'attach',
        p.platform.accepts
          .filter((k) => k !== p.kind)
          .map((k) => '.' + k)
          .join(','),
        (fs) =>
          replace('Reading export…', async () => {
            resetRevision();
            input = undefined;
            pending = undefined;
            await link(await objectFile(fs));
          }),
        p.kind === 'show',
      );
      on('embedded', () => replace('Reading scene…', () => link()));
      const editCopy = (file: File) => {
        const origin = baseline ?? input?.original;
        options.review(file, (copy) => {
          if (!copy) return draw();
          replace('Checking the saved revision…', async () => {
            resetRevision();
            const base = origin ?? (extension(copy.name) === p.kind ? p.file : file);
            const comparison = await compareFiles(show, base, copy, p);
            if (origin) await labelChanges(origin, copy);
            sent = copy;
            if (extension(copy.name) !== p.kind && origin && sameExchange(origin, copy))
              baseline = origin;
            changes = comparison;
            transferNotes = comparisonNotes(comparison.notes);
            summary =
              'Latest saved copy · ' +
              differenceCount(changes.issues.length) +
              ' from ' +
              base.name +
              '. Compare a fresh return.';
          });
        });
      };
      on('review', () => editCopy(reviewFile!));
      on('review-return', () => editCopy(proof!.returned));
      on('fresh', () =>
        replace('Preparing export…', async () => {
          resetRevision();
          sent = fresh(show, p);
          summary = 'New export from the open Studio show.';
        }),
      );
      if (actions.length)
        get<HTMLSelectElement>('mode').onchange = (e) => {
          recovery = undefined;
          action = +(e.target as HTMLSelectElement).value;
          control = 0;
          scalar = undefined;
          resetRevision();
          error = '';
          draw();
        };
      if (controls) {
        get<HTMLSelectElement>('control').onchange = (e) => {
          recovery = undefined;
          control = +(e.target as HTMLSelectElement).value;
          scalar = undefined;
          error = '';
          resetRevision();
          draw();
        };
        get<HTMLInputElement>('value').oninput = () => {
          recovery = undefined;
          body.querySelector('.np-recover')?.remove();
          scalar = get<HTMLInputElement>('value').value;
          error = '';
          get('status').textContent = '';
          resetRevision();
          get('sent').textContent = 'Choose sent file';
          for (const el of body.querySelectorAll(
            '.np-ready,.np-result,#np-returned,#np-sent-row,#np-backup-tip',
          ))
            el.remove();
        };
      }
      on('prepare', () => {
        const value = controls ? get<HTMLInputElement>('value').valueAsNumber : undefined;
        replace('Preparing revision…', async () => {
          resetRevision();
          const draft = actions[action].prepare(control, value);
          const copy = revised(input!.original, draft.data);
          const comparison = await compareFiles(show, input!.original, copy, p);
          await labelChanges(input!.original, copy);
          sent = copy;
          if (extension(copy.name) !== p.kind) baseline = input!.original;
          changes = comparison;
          transferNotes = comparisonNotes([...draft.notes, ...comparison.notes]);
          summary = draft.summary + ' · ' + differenceCount(comparison.differences) + ' from original.';
        });
      });
      if (plan && !plan.blocked && get('slot')) {
        const update = () => {
          slot = get<HTMLInputElement>('slot').value;
          const save = get<HTMLButtonElement>('labels');
          save.disabled = true;
          const preview = get('preview');
          try {
            const lines = maLabelLines(plan!, slot);
            preview.textContent =
              lines.slice(0, 100).join('\n') +
              (lines.length > 100 ? '\n… See the text file for all lines.' : '');
            save.disabled = false;
          } catch {
            preview.textContent = slot
              ? 'Use a positive sequence number up to five digits.'
              : 'Enter a sequence number to preview the label lines.';
          }
        };
        get('slot').oninput = update;
        update();
        on('labels', () =>
          download(
            'Sequence-' + slot + '-labels.txt',
            maLabelLines(plan!, slot).join('\r\n') + '\r\n',
            'text/plain;charset=utf-8',
          ),
        );
      }
      on('zip', () =>
        run('Packing handoff…', async () => {
          const zip = await packageProject(p, sent!, undefined, baseline);
          if (options.active()) download('Studio.native.zip', zip.slice(), 'application/zip');
        }),
      );
      on('inspect', () => editCopy(sent!));
      on('save', () => download(sent!.name, sent!, 'application/octet-stream'));
      on('dat', () =>
        run('Converting cue table…', async () => {
          const binary = extension(sent!.name) === 'table';
          const bytes = new Uint8Array(await sent!.arrayBuffer());
          const data = binary ? decodeTouchDat(bytes) : encodeTouchDat(bytes);
          if (options.active())
            download(
              binary ? 'oa_cues.tsv' : 'oa_cues.table',
              data.slice(),
              binary ? 'text/tab-separated-values;charset=utf-8' : 'application/octet-stream',
            );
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
        replace('Checking sent file…', async () => {
          const paired = baseline ?? input?.original;
          resetRevision();
          const f = await objectFile(fs);
          if (
            !Object.hasOwn(returnTypes, extension(f.name)) ||
            (p && !p.platform.accepts.includes(extension(f.name)))
          )
            throw Error('Choose a compatible sent file.');
          await compareFiles(show, f, f, p);
          sent = f;
          if (p && paired && extension(f.name) !== p.kind && sameExchange(paired, f)) {
            baseline = paired;
            await labelChanges(paired, f);
          }
          summary = 'Selected manually. Confirm this is the copy you sent.';
        });
      },
      !p || p.kind === 'show',
    );
    if (sent) {
      const pair = extension(sent.name) === 'zip';
      pick(
        'returned',
        (pair
          ? '.zip,.xml'
          : ['tsv', 'table'].includes(extension(sent.name))
            ? '.table,.tsv'
            : '.' + extension(sent.name)) + (backup ? ',.' + backup : ''),
        (fs) => {
          replace('Comparing files…', async () => {
            proof = undefined;
            proof = await reviewReturn(show, sent!, fs, p, baseline);
          });
        },
        pair || !!backup,
      );
    }
    if (p && proof && sent)
      on('archive', () =>
        run('Packaging local review…', async () => {
          const bytes = await packageProject(p, sent!, proof!);
          if (options.active()) download('Studio-review.native.zip', bytes.slice(), 'application/zip');
        }),
      );
    on('report', () => download('Studio-return.json', JSON.stringify(report, null, 2), 'application/json'));
    on('diff', () => download('Studio-revision.json', JSON.stringify(changes.issues, null, 2), 'application/json'));
  }
  if (initial.length) start(initial, options.revision);
  else draw();
  return (files: File[], kind?: ProjectKind | null, revision?: File) => {
    // Browsing a different filename must never discard a review already in progress.
    // Tab switches preserve the guide. A generic handoff search clears the filter.
    if (!project && !busy && kind !== undefined) preferred = kind ?? undefined;
    if (files.length && !busy) start(files, revision);
    else draw();
  };
}
