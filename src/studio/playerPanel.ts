import { SYNTH_STUDY } from './nightfall';
import type { Show } from './model';
import { type StudioAudio, isLauncher } from './audio';
import { visibleColors } from './arcColor';
import { byId, clock, dialog, download, esc, icon, open } from './ui';
import { buildPatch } from './patch';
import { matchesRecording } from './songTiming';
import { reference } from './audioIdentity';
import { preparePlayerAudio } from './playerAudio';
import { packPlayer, type PlayerPlan } from './playerPackage';
import { clockFields, attachClockFields } from './clockPanel';
import { clockSnapshot, makeClockKit, portablePlayer } from './clockKit';
import './playerPanel.css';

const endpoint = 'http://127.0.0.1:5194';
function strip(s: Show) {
  return s.cues
    .map((c, i) => {
      const layer = c.layers.find((l) => l.enabled && l.level);
      const colors = layer ? visibleColors(c, layer) : ['#353945', '#252632'];
      const span = (s.cues[i + 1]?.time ?? s.duration) - c.time;
      return (
        '<i title="' +
        esc(clock(c.time, true) + ' · ' + c.name) +
        '" style="flex:' +
        span +
        ';opacity:' +
        (c.arc?.level === 0 || !layer ? 0.07 : 0.4 + (c.arc?.level ?? 85) * 0.006) +
        ';background:linear-gradient(114deg,' +
        colors.map(esc).join(',') +
        ')"></i>'
      );
    })
    .join('');
}

export function openPlayerPanel(source: Show, audio: StudioAudio, practice = false) {
  const show = structuredClone(source);
  const patch = buildPatch(show.fixtures);
  const local = isLauncher();
  const file = audio.fileBuffer;
  const track = audio.playerTrack;
  const hash = audio.pickedFile ? reference(audio.pickedFile).sha256 : undefined;
  const pickup = audio.gridOffset;
  const match = file
    ? !show.beatSha256 || matchesRecording(show, audio)
    : !!track?.bins && track.beatSha256 === show.beatSha256;
  const recorded = match && Math.abs(audio.duration - show.duration) <= 0.1;
  const demo = audio.source === 'demo' && !audio.silentClock && !show.beatSha256;
  const stackHits = show.cues.slice(1).some((c) => c.trigger?.kind === 'hit');
  const sensitivity = audio.sensitivity;
  const allow = patch.valid && !!patch.universes.length;
  const count = show.fixtures.filter((f) => f.enabled).length;
  const sourceLabel = recorded ? audio.title : demo ? SYNTH_STUDY : '';
  let mode: PlayerPlan['mode'] = track?.mode ?? 'timeline';
  let controller: AbortController | undefined;
  let bins: Uint8Array | undefined = recorded ? track?.bins : undefined;
  open(
    'Independent player',
    `
    <div class="op-title"><strong>${esc(show.name)}</strong><b>${clock(show.duration, true)}</b></div>
    <div class="op-strip" aria-label="Cue palettes and durations">${strip(show)}</div>
    <div class="op-metrics">${show.cues.length} ${show.cues.length === 1 ? 'cue' : 'cues'} · ${show.fixtures.length === 1 ? (count ? '1 fixture enabled' : '1 fixture muted') : count + ' of ' + show.fixtures.length + ' fixtures enabled'} · ${patch.universes.length} ${patch.universes.length === 1 ? 'universe' : 'universes'}</div>
    <div class="op-mode" role="group" aria-label="Playback mode">
      <button type="button" id="op-timeline" aria-pressed="true">${icon('AudioWaveform', 20)}<span>Timeline<small>Run by song time</small></span></button>
      <button type="button" id="op-stack" aria-pressed="false">${icon('ListVideo', 20)}<span>GO stack<small>Call cues and follows</small></span></button>
    </div>
    ${clockFields(show, practice)}
    <label class="op-input">Reactive layers<select id="op-audio">
      ${sourceLabel ? `<option value="${demo ? 'nightfall' : 'recording'}">${esc(sourceLabel)} · Analysis</option>` : ''}
      <option value="clock">Beat grid · No sound input</option>
    </select></label>
    <div class="op-copy" id="op-copy"></div>
    <div class="op-help"><a href="./Open-Ambilight-Player.zip" download>Download player</a><span>Windows, Mac or Linux · Node.js 22+</span></div>
    <details id="op-internal-help"><summary>Running the player</summary>
      <p>Extract the ZIP. On Windows, double-click <b>Start player.cmd</b>. On Mac or Linux, run <code>node player.mjs --open</code> in the extracted folder. Choose a saved .oap file in <a href="${endpoint}/" target="_blank" rel="noopener">the local player</a>.</p>
      <p>Keep the player process open. Closing either tab leaves playback running. To edit a snapshot, choose Open show in Studio and select the .oap file.</p>
      <p>Rehearsal sends no device output. Only the analysis travels with the show. The optional audio monitor runs in your rehearsal tab. Video mapping, live inputs, manual controls and simulated stage effects stay in Studio. Re-export after editing.</p>
      <a href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/independent-player.md" target="_blank" rel="noopener">Setup and output checks</a>
    </details>
    <details id="op-clock-help" hidden><summary>How to rehearse with timecode</summary>
      <p>Extract the kit. With Node.js 22+ installed, start the desk first, then the practice clock. Choose Play on the clock. Once locked, press GO on the desk. Try pausing or jumping the source and check the new cue before Resume.</p>
      <p>For a separate sender use its IPv4 address and your local show adapter. The venue clock replaces the practice clock. <a href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/independent-player.md#follow-arttimecode" target="_blank" rel="noopener">Setup guide ↗</a></p>
    </details>
    <footer><progress id="op-progress" max="1" value="0" hidden></progress>
      <div id="op-status" role="status"></div>
      <div class="op-actions">
        <button type="button" id="op-cancel" class="box" hidden>Cancel</button>
        <button type="button" id="op-save" class="${local ? 'box' : 'primary'}">${icon('Download')}Save player file</button>
        ${local ? `<button type="button" class="primary" id="op-stage">${icon('Play')}Send to rehearsal</button>` : ''}
        <a href="${endpoint}/" id="op-launch" target="_blank" rel="noopener" hidden>Open player ↗</a>
      </div>
    </footer>`,
  );
  dialog.className = 'op-player';
  const select = byId<HTMLSelectElement>('op-audio');
  const status = byId('op-status'),
    progress = byId<HTMLProgressElement>('op-progress');
  const launch = byId<HTMLAnchorElement>('op-launch');
  const save = byId<HTMLButtonElement>('op-save'),
    send = byId<HTMLButtonElement>('op-stage');
  const cancel = byId<HTMLButtonElement>('op-cancel');
  const buttons = [byId<HTMLButtonElement>('op-timeline'), byId<HTMLButtonElement>('op-stack')];
  const hasHitConflict = () => mode === 'stack' && stackHits && select.value === 'clock';
  const unavailable =
    (file || track?.bins) && !recorded
      ? !match
        ? 'The recording does not match this show’s saved beat grid.'
        : 'The song and timeline have different lengths.'
      : show.beatSha256 && !recorded
        ? 'Relink the original recording for sound-driven layers.'
        : !audio.seekable
          ? 'Live audio cannot travel with this snapshot. Load a recording for sound-driven layers.'
          : '';
  const clockPanel = attachClockFields(show, refresh);
  const external = () => mode === 'timeline' && clockPanel.selected();
  let validClock = true;
  function busy(value: boolean) {
    clockPanel.busy(value);
    cancel.hidden = !value;
    progress.hidden = !value;
    select.disabled = value;
    for (const b of buttons) b.disabled = value;
    save.disabled = value || !allow || hasHitConflict() || !validClock;
    if (send) send.disabled = save.disabled;
  }
  function report(text: string, warning = false) {
    status.textContent = text;
    status.classList.toggle('op-warning', warning);
  }
  function refresh() {
    validClock = clockPanel.render(mode === 'timeline');
    byId('op-clock-help').hidden = !external();
    byId('op-internal-help').hidden = external();
    save.innerHTML = icon('Download') + (external() ? 'Save clock kit' : 'Save player file');
    save.className = external() || !local ? 'primary' : 'box';
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(mode === (i ? 'stack' : 'timeline'))));
    const n = show.take?.length ?? 0;
    const message =
      mode === 'timeline'
        ? 'Play the saved cues and fades in order.' +
          (n ? ' Includes ' + n + ' recorded playback actions.' : '')
        : 'Each GO calls the next cue. Automatic triggers remain active.' +
          (n ? ' Recorded playback actions stay on the timeline.' : '');
    byId('op-copy').textContent = external()
      ? 'A jump or lost signal holds the last look until you confirm Resume. Monitor audio stays off.'
      : message +
        ' ' +
        (select.value === 'clock'
          ? 'Audio-driven layers receive silence.'
          : select.value === 'nightfall'
            ? SYNTH_STUDY + ' drives the lights without monitor sound.'
            : hash || (track?.bins && track.beatSha256)
              ? 'Music analysis drives the lights. Link the original file in rehearsal to hear it.'
              : 'Music analysis drives the lights. Relink the song in Studio before export to enable monitor sound.');
    const issue = !allow
      ? patch.errors[0] || 'Patch a fixture before export.'
      : hasHitConflict()
        ? 'A cue waits for an audio hit. Attach the recording or change its trigger.'
        : unavailable;
    launch.hidden = true;
    if (send) send.hidden = external();
    busy(false);
    report(
      issue ||
        (external()
          ? 'ZIP includes the show, clock settings and cue sheet. Rehearsal sends no lighting output.'
          : 'This snapshot will run independently of Studio. Rehearsal sends no output.'),
      !!issue,
    );
  }
  async function build(stage: boolean) {
    if (controller || !allow || hasHitConflict() || !validClock || (stage && external())) return;
    controller = new AbortController();
    const { signal } = controller;
    busy(true);
    launch.hidden = true;
    progress.value = 0;
    try {
      const chase = external() ? clockPanel.config() : undefined;
      const kind = select.value as PlayerPlan['audio'];
      if (kind === 'recording' && !bins) {
        report('Analyzing the recording…');
        bins = await preparePlayerAudio(file!, signal, (n) => {
          progress.value = n * 0.85;
        });
      }
      signal.throwIfAborted();
      progress.value = 0.9;
      report('Verifying the patch and show…');
      const base =
        kind === 'recording' && hash
          ? { ...show, beatSha256: hash, beatOffset: show.beatOffset ?? pickup }
          : show;
      const exported = chase ? clockSnapshot(base, chase) : base;
      const { bytes, digest } = await packPlayer(
        {
          mode,
          show: exported,
          audio: kind,
          sensitivity,
        },
        kind === 'recording' ? bins : undefined,
      );
      signal.throwIfAborted();
      const id = digest.slice(0, 12);
      if (chase) {
        report('Preparing your timecode files…');
        const portable = clockPanel.include() ? await portablePlayer(signal) : undefined;
        signal.throwIfAborted();
        const kit = makeClockKit(exported, bytes, chase, portable);
        download(show.name + ' · ArtTimeCode.zip', kit.buffer as ArrayBuffer, 'application/zip');
        report('Clock kit ready · Extract the ZIP and open Start here.txt.');
      } else if (!stage) {
        download(show.name + ' · ' + mode + '.oap', bytes, 'application/octet-stream');
        report('Player file ready · ' + id + ' · Open it in the local player.');
        launch.hidden = !local;
      } else {
        report('Waiting for the two local renderers…');
        const res = await fetch(endpoint + '/api/load', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Studio-Player': 'rehearsal',
          },
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
          body: bytes,
        });
        const data = await res.json();
        if (!res.ok || data.digest !== digest) throw Error(data.error || 'Could not confirm this snapshot.');
        report('Rehearsal ready · ' + id + ' · Press GO in the player to start.');
        send.hidden = true;
        launch.hidden = false;
      }
    } catch (e) {
      if (signal.aborted)
        report(stage ? 'Canceled. Check the player before sending again.' : 'Export canceled.');
      else if (stage && (e instanceof TypeError || e instanceof DOMException))
        report(
          'Start npm run player in the project folder, then try again. You can also save a player file.',
          true,
        );
      else report(e instanceof Error ? e.message : 'Could not prepare this snapshot.', true);
      launch.hidden = !stage;
    } finally {
      controller = undefined;
      busy(false);
    }
  }
  buttons.forEach(
    (b, i) =>
      (b.onclick = () => {
        mode = i ? 'stack' : 'timeline';
        refresh();
      }),
  );
  select.onchange = refresh;
  cancel.onclick = () => controller?.abort();
  save.onclick = () => void build(false);
  if (send) send.onclick = () => void build(true);
  dialog.addEventListener(
    'close',
    () => {
      controller?.abort();
      bins = undefined;
    },
    { once: true },
  );
  refresh();
}
