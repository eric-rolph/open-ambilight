import { clock, dialog, download, esc, open } from './ui';
import { preparePlayerAudio } from './playerAudio';
import type { StudioAudio } from './audio';
import type { Show } from './model';
import type { RigInput, RigReport } from './virtualRig';
import { recordingHash } from './nightfallRecording';

const fmt = (v: number) => v.toLocaleString();
function details(r: RigReport) {
  const issues = r.darkErrors + r.positionErrors + r.mismatches.length + r.missingCues;
  const cards = [
    ['DMX frames', fmt(r.frames)], ['Universes', fmt(r.universes)], ['Peak lit', fmt(r.maxLit)],
    ['99th percentile', r.p99Ms.toFixed(2) + ' ms'],
  ];
  const exceptions = r.mismatches.slice(0, 8).map(f => {
    const optics = f.optics.filter(o => o.byteErrors || o.levelErrors).map(o =>
      `${o.key === 'focusDistance' ? 'focus' : o.key} · ${fmt(o.byteErrors)} encoding errors · ${fmt(o.levelErrors)} receiver errors`);
    return `<li>${esc(f.name)} · U${f.universe}.${f.address} · ${clock(f.firstMismatch, true)} · RGB error ${f.maxColorError} · aim error ${f.maxAngleError.toFixed(3)}° · zoom error ${f.maxZoomError.toFixed(3)}° · ${f.wheelErrors} wheel differences${optics.length ? '<br>' + optics.join('<br>') : ''}</li>`;
  });
  const optics = [
    ['Focus', r.focusSamples, r.focusDefaults],
    ['Iris', r.irisSamples, r.irisDefaults],
    ['Frost', r.frostSamples, r.frostDefaults],
  ] as const;
  const sampled = optics.filter(([, count]) => count).map(([name, count, defaults]) =>
    `<li>${name} · ${fmt(count)} samples${defaults ? ' · ' + fmt(defaults) + ' at default' : ''}</li>`);
  return `<h3 style="color:var(--${issues ? 'red' : 'cyan'})">${issues ? 'Review output differences' : 'Timeline round trip complete'}</h3>
    <p>${esc(r.name)} · ${clock(r.duration)} · ${esc(r.signal)} · ${fmt(r.fixtures)} fixtures</p>
    <div style="display:grid;gap:6px;grid-template-columns:repeat(auto-fit,minmax(115px,1fr))">
    ${cards.map(([label, value]) => `<div style="padding:10px;background:var(--well);border-radius:8px"><strong style="display:block;font-size:18px">${value}</strong><small>${label}</small></div>`).join('')}</div>
    <h3>Receiver comparison</h3>
    <p>${fmt(r.zoomSamples)} zoom samples · ${fmt(r.wheelSamples)} tracked wheel positions checked.</p>
    ${sampled.length ? `<details><summary>Optical controls · ${fmt(r.opticalByteErrors)} encoding errors · ${fmt(r.opticalLevelErrors)} receiver errors</summary>
      <ul>${sampled.join('')}</ul><p>Each sample checks the encoded bytes and the decoded level. Defaults count samples where the encoder supplied the value.</p></details>` : ''}
    <p>${r.mismatches.length} fixture differences · ${r.neverLit.length} never lit · ${r.missingCues} unsampled cues.
    ${r.blackoutsUnderLight} of ${r.cues.length} cues tested while lit. ${r.darkErrors} residual light readings and ${r.positionErrors} changed motor bytes during blackout.</p>
    ${exceptions.length ? '<ul>' + exceptions.join('') + '</ul>' : ''}
    ${r.neverLit.length ? '<p>Never lit · ' + r.neverLit.slice(0,8).map(f => esc(f.name)).join(', ') + '</p>' : ''}
    <h3>75 ms interruption at cue changes</h3>
    <p>With the previous look held for three frames, ${fmt(r.staleSlotSamples)} channel samples would be stale over ${r.lostFrames} missed frames. This is a simulated loss scenario.</p>
    <p>At 40 Hz the patch needs ${fmt(r.packetsPerSecond)} packets/s per protocol. ${fmt(r.overBudget)} full cycles exceeded 25 ms on this computer. ${fmt(r.timing.readyOver)} took over 25 ms to prepare the encoded data.</p>
    <p>Slowest cycle · cue ${r.timing.slowest.cue} at ${r.timing.slowest.atMs} ms · ${r.timing.slowest.totalMs.toFixed(2)} ms including receiver checks. <button data-act="rigLab" class="box">Run a detailed test</button></p>
    <details><summary>Cue coverage</summary>
      ${r.cues.map((c, i) => `<p>${i + 1} · ${esc(c.name)} · ${c.samples} frames · ${c.peakLit} lit at peak</p>`).join('')}
    </details>
    <p>Offline timeline only. Compares RGB or intensity, mapped motion, optical controls and tracked factory wheels. Verify physical travel, optics and network timing separately. Media feeds and stage effects are outside this test.</p>
    <button id="rig-save" class="primary">Save rehearsal report</button>`;
}

export async function prepareRig(snapshot: Show, audio: StudioAudio, signal: AbortSignal, progress: (p:number)=>void) {
  const input: RigInput = { plan: { mode: 'timeline', show: snapshot, sensitivity: audio.sensitivity, audio: 'clock' } };
  if (snapshot.beatSha256 !== recordingHash) {
    if (audio.source === 'file' && audio.fileBuffer && Math.abs(audio.duration - snapshot.duration) < 0.1) {
      input.bins = await preparePlayerAudio(audio.fileBuffer, signal, progress);
      input.plan.audio = 'recording';
    } else if (audio.playerTrack?.bins && Math.abs(audio.duration - snapshot.duration) < 0.1) {
      input.bins = audio.playerTrack.bins;
      input.plan.audio = 'recording';
    } else if (audio.source === 'demo' && !audio.silentClock) input.plan.audio = 'nightfall';
  }
  return input;
}

export async function virtualRigPanel(show: Show, audio: StudioAudio) {
  const snapshot = structuredClone(show);
  open('Virtual rig rehearsal', `<div id="rig-result" aria-live="polite">
    <h3>${esc(show.name)}</h3>
    <p id="rig-state">Preparing a copy of the show…</p>
    <progress style="width:100%;accent-color:var(--cyan)" max="1" value="0"></progress>
    <p>Rendering at 40 samples per second of show time. No device connection. Close to cancel.</p>
    </div>`, true);
  const output = dialog.querySelector<HTMLElement>('#rig-result')!;
  const status = output.querySelector('p')!, progress = output.querySelector('progress')!;
  const abort = new AbortController();
  let worker: Worker | undefined;
  const stop = () => {
    abort.abort();
    worker?.terminate();
    dialog.removeEventListener('close', stop);
  };
  dialog.addEventListener('close', stop);
  const fail = (e: unknown) => {
    if (output.isConnected) output.textContent = String(e);
    stop();
  };
  try {
    const input = await prepareRig(snapshot, audio, abort.signal, p => progress.value = p);
    if (abort.signal.aborted) return;
    status.textContent = 'Comparing the patched channels with the rendered lights…';
    progress.value = 0;
    worker = new Worker(new URL('./virtualRig.worker.ts', import.meta.url), { type: 'module' });
    worker.onerror = e => fail(e.message || 'Rehearsal worker unavailable.');
    worker.onmessage = ({ data }) => {
      if (data.error) return fail(data.error);
      if (!data.report) {
        progress.value = data.progress;
        status.textContent = 'Comparing output · ' + Math.floor(progress.value * 100) + '%';
        return;
      }
      stop();
      output.innerHTML = details(data.report);
      output.querySelector<HTMLButtonElement>('#rig-save')!.onclick = () =>
        download(snapshot.name.slice(0, 90) + '.rehearsal.json', JSON.stringify(data.report, null, 2));
    };
    worker.postMessage(input);
  } catch (e) { if (!abort.signal.aborted) fail(e); }
}
