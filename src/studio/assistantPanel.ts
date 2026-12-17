import { wallPhrase, wantsWall } from './wallCommands';
import { suggestWall } from './wallDirection';
import { fixtureNumbers } from './model';
import { serializeTourShow } from './tourShow';
import { resolveSequence } from './executors';
import { connectionLabel } from './modelConnection';
import './assistant.css';
import { linkPanel } from './linkPanel';
import { isLauncher } from './audio';
import { parseModeLine, type ModeChoice } from './modeLimits';
import { openModeDesk } from './modeDesk';
import { verifyModeDraft } from './modeSelection';
import { openArtistRequest } from './artistRequest';
import { openSectionDesk } from './sectionDesk';
import { parseSections, sectionCommand, type Passage } from './sectionScore';
import { openDesignDesk } from './designDesk';
import { readDesignStep } from './designCommands';
import { openColorDesk } from './colorDesk';
import { confirmColor } from './colorProposal';
import { openCueBalance } from './cueBalanceDesk';
import { openWheelDesk } from './wheelDesk';
import { confirmBalance } from './balanceTargets';
import { cameraAngles } from './gpu/camera';
import { clamp, cueAt, uid, type Show } from './model';
import { cueDuration } from './transition';
import { gradientOf } from './arcGraph';
import { aiArc, arcOf } from './arcPlan';
import { arcFallback } from './arcMusic';
import { arcColors, arcPalettes, arcShapes } from './arcLook';
import { recordingHash, recordingMap } from './nightfallRecording';
import { arcStyles, type ArcStyle } from './arcDesign';
import { directLighting, lightFields, lightScopes, lightSteps, readDirection, type LightField, type LightScope } from './lightDirection';
import type { SongMap } from './songScan';
import { assistantExamples } from './assistantExamples';
import { linkPixels } from './pixelCommands';
import { pixelOn } from './pixelLook';
import { pixelRibbon } from './pixelRibbon';
import { openFrameReview } from './frameReview';
import { explainPanel } from './explainPanel';
import { outputPanel, type TraceMusic } from './outputPanel';
import { motionControls, setupMotion } from './motionAssistant';
import { pixelControls, setupPixels } from './pixelPanel';
import './pixelPanel.css';
import { checkAnchor, historyLimit, rehearsal, type Rehearsal } from './assistantVersions';
import { rehearsalShelf } from './rehearsalShelf';
import { directSet, setFocus, suggestSet } from './setDirection';
import { buildPlan, needsConfirmation, suggestPlan, UnchangedPlan, type PlanPosition, type ShowPlan } from './showPlan';
import { clock, dialog, download, esc, icon, opts, type Icon } from './ui';

type Preview = {
  show: Show;
  at: number;
  index: number;
  camera: string;
  fixture: number;
  inspectedCell?: number;
  inspectedFrame?: import('./engine').Frame;
  running: boolean;
  executor?: number;
  executorStep?: number;
  isolatedStep?: boolean;
  balancedPreview?: boolean;
  previewHeads?: ReadonlySet<string>;
  followMusic?: boolean;
  replayTake?: boolean;
  music?: import('../types').AudioAnalysisFrame;
  demo?: boolean;
};
type Config = {
  show: Show;
  projectKey: string;
  factory: boolean;
  sourceCurrent?: () => boolean;
  pos: PlanPosition;
  map?: SongMap;
  isDirector: boolean;
  music: TraceMusic;
  outputGuide?: boolean;
  explainAt?: number;
  inspectSelection?: {fixture:number;attr:string;cell:number};
  incomingStep?: string;
  frozen?: boolean;
  input: string;
  apply: (plan: ShowPlan, pos: PlanPosition) => boolean;
  close: () => void;
};
const button = (id: string, label: string, glyph?: Icon, extra = '') =>
  `<button type="button" id="sa-${id}" ${extra}>${glyph ? icon(glyph) : ''}${esc(label)}</button>`;
const stepCount = (n: number, name: string) => n + ' ' + name + (n === 1 ? '' : 's');

function colorStrip(colors: string) {
  if (!/^#[\da-f]{6} #[\da-f]{6} #[\da-f]{6}$/i.test(colors)) return esc(colors);
  return `<span class="sa-swatches" title="${esc(colors)}" aria-label="${esc(colors)}">${colors
    .split(' ')
    .map((c) => `<i style="background:${c}"></i>`)
    .join('')}</span>`;
}
function diffPage(changes: ShowPlan['changes'], page: number) {
  const entries = changes.slice(page * 10, page * 10 + 10);
  return entries
    .map(
      (entry, i) => `<details class="sa-difference" ${i === 0 ? 'open' : ''}>
     <summary>${esc(entry.name)} <small>${entry.fields.length}</small></summary>
     ${entry.executor ? `<button type="button" class="sa-jump" data-slot="${entry.executor}" data-step="${entry.executorStep ?? ''}">${icon('Play', 12)} Preview executor ${entry.executor}</button>` : ''}
     ${entry.type === 'set' ? `<button type="button" class="sa-jump" data-stage>${icon('Box', 12)} Preview set</button>` : ''}
     ${entry.cue !== undefined ? `<button type="button" class="sa-jump" data-peek="${entry.cue}" data-preview-kind="${entry.type}" data-moment="${entry.previewTime ?? ''}">${icon('Play', 12)} Preview ${entry.type === 'fx' ? 'clip' : entry.type === 'wall' ? 'wall shot' : 'cue'}</button>` : ''}
     ${entry.fields.map((f) => `<div><span>${esc(f.label)}</span><s>${colorStrip(f.before)}</s><b>${colorStrip(f.after)}</b></div>`).join('')}
     </details>`,
    )
    .join('');
}

export function openAssistant({ show, projectKey, factory, sourceCurrent, pos, map, isDirector, music, frozen, input, apply, close, outputGuide, incomingStep, explainAt, inspectSelection }: Config) {
  const launcher = isLauncher();
  const originalPosition = pos;
  // All previews from this immutable source share IDs for a common rig
  // command prefix, including versions reopened from another computer.
  let sessionId: string = uid();
  const planSteps = (anchor: PlanPosition, text: string) => buildPlan(show, anchor, text, map, sessionId);
  function reference() {
    const cue = show.cues[pos.cue], layer = cue.layers[pos.layer], selected = show.fixtures[pos.fixture];
    const context = 'Cue ' + (pos.cue + 1) + ' · ' + cue.name + ' / ' + (pos.layer + 1) + ' · ' + layer.name;
    return `<span>${isDirector ? 'Director snapshot' : 'Starting selection'} · ${clock(cue.time, true)}</span><strong>${esc(context)}</strong>
     ${selected ? `<small>Fixture ${pos.fixture + 1} · ${esc(selected.name)}</small>` : ''}`;
  }
  const cameraLabels = Object.fromEntries(cameraAngles.map((p, i) => [i, p.name]));
  let panels = Object.entries(assistantExamples(show, pos));
  const ctrl = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
  dialog.className = 'show-assistant';
  dialog.setAttribute('aria-label', 'Show assistant');
  dialog.innerHTML = `
  <div class="sa-view">
    <div class="sa-headsup">
     <div><span id="sa-state"></span><strong id="sa-show"></strong><span id="sa-isolated" hidden></span><span id="sa-saved-state" role="status"></span></div>
     <div class="sa-cameras">
     ${button('frames', 'Compare frames', 'Columns2', 'hidden aria-label="Compare frames" title="Compare the original or a saved look with this draft"')}
     <select id="sa-camera" aria-label="Preview camera">${opts({ current: 'Studio view', ...cameraLabels, plot: 'Front plot', plan: 'Top plot', pixels: 'Pixels' }, 'current')}</select></div>
    </div>
    <div id="sa-preview-tools">
     <div id="sa-mix">
       <div class="sa-toggle">${button('before', 'Original')}${button('after', 'Proposed')}</div>
       <select id="sa-compare" aria-label="Compare saved versions at this position" hidden></select>
       <span id="sa-size"></span>
       ${button('versions', 'Versions', 'History', 'aria-label="Rehearsal versions" aria-controls="sa-shelf" aria-expanded="false"')}
     </div>
     <div id="sa-ribbon"></div>
     <div id="sa-nav">
       ${button('play', '', 'Pause', 'aria-label="Pause preview"')}
       <select id="sa-cue" aria-label="Preview cue"></select>
       <input type="range" id="sa-scrub" min="0" max="1" step=".001" value="0" aria-label="Position within cue">
       <output id="sa-time"></output>
       ${button('sync', 'Follow', 'AudioLines', 'title="Follow the playing track"')}
     </div>
    </div>
  </div>
  <div class="sa-desk">
   <div class="sa-heading"><h2>${icon('Sparkles', 19)}Show assistant</h2>
   <button type="button" id="sa-output" aria-controls="sa-output-panel" aria-expanded="false" hidden>
    <span>${icon('Activity',15)} Output check</span><span>${icon('ArrowLeft',15)} Edit draft</span></button>
   <button type="button" id="sa-link" hidden aria-expanded="false" aria-controls="sl-panel" aria-label="Studio link · MCP" title="Link a local MCP assistant">
     ${icon('Cable',15)}<span>MCP</span></button>
   <input id="sa-file" type="file" accept=".txt,.versions.json,text/plain,application/json" hidden>
   ${button('open', 'Open', 'FolderOpen', 'title="Open saved steps or .versions.json drafts from Studio or MCP" aria-label="Open saved steps or rehearsal versions"')}
   ${button('download', 'Save', 'Download', 'title="Save these steps as text" aria-label="Save steps" disabled')}
   ${button('exit', '', 'X', 'aria-label="Close without applying" title="Close and keep the last preview in this tab"')}</div>
   <div class="sa-scroll">
    <section id="sl-panel" aria-label="Studio link" hidden></section>
    <div id="sa-recovery" hidden><div><b>Unapplied draft</b><small></small></div>
      ${button('resume', 'Resume', 'History')}${button('discard', 'Discard')}</div>
    <div class="why-entry"><div class="sa-reference" id="sa-reference">${reference()}</div>
      ${button('inspect','Explain output','Activity','aria-controls="sa-explain"')}</div>
    <section id="sa-shelf" aria-label="Rehearsal versions" hidden>
      <div class="sa-field"><label for="sa-name">Rehearsal versions</label>${button('hide-shelf', '', 'X', 'aria-label="Close versions"')}</div>
      <div class="sa-name-row"><input type="text" id="sa-name" maxlength="48" placeholder="Name this version">
        ${button('keep', 'Save version', 'Save', 'class="box" disabled')}</div>
      <div id="sa-storage" role="status"></div>
      <details id="sa-handoff"><summary>Transfer versions</summary>
        <p>Exchange editable drafts with another designer or a local MCP assistant. Start with the same source show. Importing versions leaves your show untouched.</p>
        <div class="sa-transfer">
          ${button('send', 'Export versions', 'Download', 'disabled')}
          ${button('receive', 'Import versions', 'Upload', 'disabled')}
          ${button('source', 'Save source show', 'Download')}
        </div>
        <input id="sa-packet" type="file" accept=".json,application/json" hidden>
        <div id="sa-transfer-status" role="status"></div>
      </details>
      <div id="sa-saved"></div>
      <p>Pick a name here to jump to its cue. Use the selector under the stage to compare at the same time. Esc keeps your last preview in this tab. Cancel discards the working draft.</p>
    </section>
    <section id="sa-light" aria-label="Lighting direction">
      <div class="sa-field"><label for="sa-light-words">Direct the lights</label>
        <select id="sa-target" aria-label="Cues to change"></select>
      </div>
      <div id="sa-target-info"></div>
      <textarea id="sa-light-words" rows="2" maxlength="1600" aria-describedby="sa-target-info"
        placeholder="Make the first drop glacier blue with 70% motion"></textarea>
      <div id="sa-looks" aria-label="Lighting suggestions">
       ${(['glacier', 'ember', 'prism'] as const).map(key =>
         `<button type="button" data-look="${key}" title="Preview ${arcPalettes[key]}">${colorStrip(arcColors(key)!.join(' '))}${arcPalettes[key]}</button>`).join('')}
       <button type="button" data-look="less motion">Less motion</button>
      </div>
      <div class="sa-actions">
        ${button('light-preview', 'Preview', 'Eye', 'class="box" title="Preview locally (' + ctrl + ' + Enter)"')}
        ${launcher ? button('light-ai', 'Draft with AI', 'Sparkles', 'class="box"') : ''}
        ${button('sections','Score by section','AudioLines','title="Set a different lighting style for each part of the song"')}
        ${button('artist', 'Artist profiles', 'Sparkles', 'title="Preview selected preferences from your library or a file"')}
        ${button('design', 'Pixels & optics', 'Grid3x3', 'title="Combine patterns, colors, gobos and prisms on a cue"')}
        ${button('optics', 'Fixture optics', 'Aperture', 'title="Inspect gobos, prisms and encoded wheel positions"')}
        ${button('modes', 'Compare modes', 'Cable', 'title="Compare channel maps, cue programming and stage output"')}
        ${button('colors', 'Audition colors', 'Paintbrush', 'title="Compare palettes on the current cue from several cameras"')}
        ${button('balance', 'Balance cues', 'Sun', 'title="Compare and adjust screen brightness across cues"')}
        ${button('light-review', 'Review', undefined, 'hidden')}
      </div>
      <div id="sa-light-status" role="status"></div>
      <div id="sa-light-last" hidden><span></span>${button('light-revise', 'Revise', 'Undo2', 'title="Undo this direction and revise its wording"')}</div>
      ${launcher ? `<details id="sa-light-options">
        <summary>AI settings <small>${esc(connectionLabel())}</small></summary>
        <div class="sa-field"><label for="sa-light-style">Art direction</label>
          <select id="sa-light-style">${opts(arcStyles, 'festival')}</select></div>
        <fieldset><legend>Allow AI to change</legend>
          ${Object.entries(lightFields).map(([k,v]) =>
            `<label><input type="checkbox" value="${k}" checked>${v}</label>`).join('')}
        </fieldset>
      </details>` : ''}
      <details class="sa-help"><summary>What can I ask?</summary>
       <p>Choose a target or name it first. Try “Cues 2–4 amber at 60% light”, “Make it wider” or “20% less motion”. Relative adjustments move by 15 percentage points unless specified. Drops include finales.</p>
       <p>Preview uses local rules. Follow-ups adjust the draft. Select another cue on the ribbon to change the target. Locked cues stay protected.</p>
       <p>Try “First drop wall orbit ember speed 50”, “Backline strips facets speed -40” or “Whole song pixels fill empty tracks”. Choose a surface below to refine one setting.</p>
       ${launcher ? `<p>Draft with AI sends your request, timing, musical features and cue settings to ${esc(connectionLabel())}. For rig, layer or FX requests, use Full show AI below.</p>` : ''}
      </details>
    </section>
    ${motionControls(launcher)}
    ${pixelControls(launcher)}
    <details id="sa-set">
     <summary>${icon('Box', 15)}Set directions <small>Build &amp; adjust in 3D</small></summary>
     <div class="sa-field"><label for="sa-piece">Set piece</label>
       <select id="sa-piece" aria-describedby="sa-geometry"></select></div>
     <div id="sa-geometry" aria-live="polite"></div>
     <div id="sa-starts"></div>
     <label for="sa-direct">What should change?</label>
     <textarea id="sa-direct" maxlength="800" rows="2" placeholder="Add an 8 m truss then move it up 50 cm"></textarea>
     <div class="sa-actions">
      ${button('direct-edit', 'Preview edit', 'Eye', 'class="box" title="Preview locally (' + ctrl + ' + Enter)"')}
      ${launcher ? button('direct-ai', 'Ask AI', 'Sparkles', 'title="Ask the selected model to revise this piece"') : ''}
      ${button('direct-review', 'Review', undefined, 'hidden')}
     </div>
     <div id="sa-turn" role="status"></div>
     <div id="sa-last" hidden><small></small>${button('reword', 'Undo & revise', 'Undo2', 'title="Undo this direction and edit the original wording"')}</div>
     ${launcher ? `<small>${esc(connectionLabel())} · Ask AI shares your request, stage dimensions and selected geometry. Preview edit works offline.</small>` : ''}
    </details>
    ${
      launcher
        ? `<details id="sa-model"><summary>Full show AI</summary>
     <div class="sa-field"><label for="sa-brief">Ask AI</label><small>${esc(connectionLabel())}</small></div>
     <textarea id="sa-brief" maxlength="1600" rows="3" placeholder="Add a cyan chase to the side towers for the last cue. Let it fade in over two beats."></textarea>
     <div class="sa-actions"><label><input type="checkbox" id="sa-followup" disabled>Revise these steps</label>${button('ask', 'Draft with AI', 'Sparkles', 'class="box"')}</div>
    </details>`
        : ''
    }
    <div id="sa-compose">
     <div class="sa-field"><label for="sa-lines">Editable steps</label>
       <div class="row">${button('restore', 'Undo', 'Undo2', 'title="Restore previous draft" hidden')}${button('redo', 'Redo', 'Redo2', 'title="Restore next draft" hidden')}${button('clear', 'Clear')}</div></div>
     <textarea id="sa-lines" rows="4" spellcheck="false" aria-label="Show steps" placeholder="cue current layer current ice, violet, opening fan&#10;cue current fade 0.3"></textarea>
     <div class="sa-hint">One step per line. Numbers count from 1 after each step.</div>
     <div class="sa-actions">
      ${button('recipes', 'Examples', 'ListMusic', 'aria-expanded="true"')}
      ${button('review', 'Preview steps', 'Eye', 'class="box" title="Preview changes (' + ctrl + ' + Enter)"')}
     </div>
     <div id="sa-examples"><div class="sa-tabs" style="flex-wrap:wrap">${panels.map(([name], i) => `<button type="button" data-kind="${i}">${name}</button>`).join('')}</div><div id="sa-presets"></div>
      <details class="sa-help"><summary>Command guide</summary>
       <p>Choose an example to add a line, then edit the numbers and names. Step numbers refer to the updated show. <b>current</b> follows your original selection.</p>
       <p><b>cue 2 layer 1 teal, gold, half speed</b><br>Use a cue number, 2-4, current, all or a section such as drop. Choose layers by number, group, current, all or lead.</p>
       <p><b>cue 2 move 0:14.5</b><br>Also try shift, duplicate, fade, hold, note, rename or remove. Insert at a specific time with <b>insert cue at 0:30 Hit</b>.</p>
       <p><b>cue 7 pixels matrix orbit source level 75 speed -50</b><br>Use matrix, strip or a group such as strip-rim. Source follows the lights. Try pixels strip-rim clear to remove just that override.</p>
       <p><b>cue drop layer lead iris 100%, frost 0%, lens focus 62%</b><br>Open the iris, clear diffusion and set lens travel on each drop. Check the mapped heads in Equipment. Use <b>gobo iris</b> separately to preview concentric rings.</p>
       <p><b>cue 2 layer lead frame portrait, blade top 18%, frame rotate -8</b><br>Use frame open, box, portrait, letterbox, diamond, slit or trapezoid. Rotation runs from −90° to 90°.</p>
       <p><b>frame cuts 10 20 10 20, frame angles 0 -8 0 8</b><br>List top, right, bottom, left. Cuts are 0–100% and angles are −30° to 30°. Use <b>blade left angle -5</b> to change one edge.</p>
       <p><b>cue 2 add layer wings Highlights</b><br>New layers go on top. Layer actions include target, fixtures, rename, up, down, mute, unmute, duplicate and remove.</p>
       <p><b>cue 2-4 timing wave center 35</b><br>Spread the transition from the center. Try cue current timing lane color 40 90 smooth to delay color. Press I in Studio to edit the bars.</p>
       <p><b>cue 2 timing fixture 1-4 iris 20 70 smooth</b><br>Use patch numbers. This overrides the wave for iris only. Set endpoints in percent, seconds (0s 1.5s) or beats (0b 2b). Try cue 2 timing fixture 1 iris clear to restore shared timing.</p>
       <p><b>cue 2 timing fixture 1-6 pan fan left 45</b><br>Spread the pan timing left to right across six heads. Try cue all timing fixture 1-6 pan score for an editable musical variation per cue.</p>
       <p><b>cue 2 timing part 1 all color 1b 2b smooth name Dawn</b><br>Wait one beat after GO, then change color over two beats. Use <b>cue 2 timing part 1 time 0s 4s</b> to adjust only that part. Try <b>cue 2 timing part score</b> to replace the parts with a musical draft.</p>
       <p><b>cue 2 timing part 1 stretch 75</b><br>Keep the delay and shorten this part to 75% of its duration. Try <b>cue 2 timing part 1 stretch 150</b> for a slower change.</p>
       <p><b>cue 4 mark truss early 0 2 0.25 pan,tilt</b><br>Prepare overhead heads in darkness for cue 4. Times specify delay, move and settle in seconds. Try <b>cue all mark all auto</b> to fill open windows or <b>cue 4 mark truss stretch 125</b> for a slower move. Short and blocked marks are skipped.</p>
       <p><b>cue 2-4 trigger beats 8</b><br>For the Live cue stack, try trigger go, time 3.5, follow 1 or hit kick 55%. The first cue always waits for GO.</p>
       <p><b>fixtures 1-8 spread 10 90</b><br>Use a list, range, group or all. Positions are percentages. Also try tilt, zoom, iris 45%, frost 25%, group, rotation, name, watts, circuit, substitute, patch or remove. Swap resets profile settings and can repatch fixtures.</p>
       <p>Groups are truss, wings, center, floor, rim and ambient. Start a new plot with <b>start blank</b>. Rebuild every look with <b>rescore prism</b>.</p>
       <p>FX are simulated. Try <b>fx score festival</b>, <b>fx add laser drop 4</b> or <b>fx last volume 75%</b>. Clip numbers match the FX timeline. Use seconds for timing.</p>
       <p><b>desk festival page 2</b> programs slots 9–16. <b>executor 3 stack 1-4</b> copies four cues. Try <b>executor 3 step 2 layer lead teal</b>. Programming never launches a playback.</p>
       <p>Use <b>palette color store Arctic</b> to save the selected colors. Add <b>palette last link cue 1 layer lead</b> to share them. A direct layer edit unlinks only the controls you change.</p>
       <p><b>set add house</b> adds a piece. Use <b>set last size 7 5 4</b> and <b>set last position 9 2.5 6</b>. Metres from the front left, Y up and Z towards the back.</p>
       <p><b>set 1 hang 1-8 inset 0.5 drop 0.3</b> spaces lights along piece 1. Use <b>set 1 link 1-8</b> to keep their positions or <b>set 1 detach all</b> to release them.</p>
      </details>
     </div>
    </div>
    <div id="sa-error" role="alert" hidden></div>
    <div id="sa-review-area" hidden></div>
    <div id="sa-info">${esc(input)} ${launcher ? 'The selected model receives cue and layer names, part names, mark settings and timings, selected fixture details, shared palette names and types, summaries of effects, playbacks and set pieces, and steps you ask it to revise. Review targets, timing and values before applying.' : 'Quick commands work in this browser. The Windows launcher adds AI and follow-up requests.'}</div>
   </div>
   <section id="sa-explain" aria-label="Explain output" hidden></section>
   <section id="sa-output-panel" aria-label="Output check" hidden></section>
   <div id="sa-protect" hidden><label id="sa-confirm"><input type="checkbox" id="sa-ack"><span id="sa-ack-text"></span></label>
    ${button('backup', 'Save original', 'Download', 'title="Download a copy of the original show as JSON" aria-label="Save original show"')}</div>
   <div class="sa-bottom"><small id="sa-ready" role="status">Preview before applying.</small>
    <div>${button('cancel', 'Cancel', undefined, 'title="Discard the working draft. Keep named versions."')}${button('apply', isDirector ? 'Apply & keep' : 'Apply changes', 'Check', 'class="primary" disabled')}</div></div>
  </div>`;

  const $ = <T extends HTMLElement = HTMLElement>(key: string) => dialog.querySelector<T>('#sa-' + key)!;
  const action = (k: string) => $<HTMLButtonElement>(k);
  const lines = $<HTMLTextAreaElement>('lines'),
    brief = $<HTMLTextAreaElement>('brief');
  const followup = $<HTMLInputElement>('followup');
  type Direction = { prompt: string; index: number; ai: boolean };
  type LightTurn = { prompt: string; scope: LightScope; summary: string; first: number; pixels?: boolean };
  type Draft = { seed?: string; text: string; pos: PlanPosition; request?: Direction; light?: LightTurn; saved?: Rehearsal };
  let lastRequest: Direction | undefined;
  let lastLight: LightTurn | undefined;
  const drafts: Draft[] = [], future: Draft[] = [];
  const set = $<HTMLDetailsElement>('set'), piece = $<HTMLSelectElement>('piece'),
    direction = $<HTMLTextAreaElement>('direct');
  function historyButtons() {
    action('restore').hidden = !drafts.length;
    action('redo').hidden = !future.length;
    $('last').hidden = !lastRequest;
    if (lastRequest)
      $('last').querySelector('small')!.textContent = (lastRequest.ai ? 'AI · ' : 'Local · ') + lastRequest.prompt;
  }
  function capture(): Draft {
    const text = lines.value;
    const focus = lastLight && { first: lastLight.first, ids: lastLight.scope.ids };
    const saved = plan || !text.trim() ? rehearsal(text.trim(), pos, focus) : undefined;
    return { seed: sessionId, text, pos, request: lastRequest, light: lastLight, saved };
  }
  function saveDraft() {
    drafts.push(capture());
    if (drafts.length > historyLimit) drafts.shift();
    future.length = 0;
  }
  function setDraft(text: string, request?: Direction, light?: LightTurn) {
    if (text !== lines.value) saveDraft();
    lastRequest = request;
    lastLight = light;
    lines.value = text;
    historyButtons();
  }
  const applyBtn = action('apply'),
    review = action('review'),
    area = $('review-area');
  const pick = $<HTMLSelectElement>('cue'),
    camera = $<HTMLSelectElement>('camera');
  let controller: AbortController | undefined, plan: ShowPlan | undefined;
  let proposed = false,
    playing = true,
    sync = false,
    at = show.cues[pos.cue].time,
    stamp = 0;
  let current = -1,
    visible = show,
    lastTime = 0;
  let executor: number | undefined, executorStep: number | undefined;
  let requestedSlot: number | undefined, requestedStep: number | undefined;
  const stageView = () => {
    if (['plan', 'plot', 'pixels', 'current'].includes(camera.value)) camera.value = '1';
  };
  let parked: { show: Show; time: number; frame: import('./engine').Frame; wallMusic?: Preview['music'] } | undefined;
  let previewWallShot = false;
  function audition(slot?: number, step?: number) {
    previewWallShot=false;
    parked = undefined;
    requestedSlot = slot;
    requestedStep = step;
    const playback = visible.executors?.find((e) => e.slot === slot);
    const x = playback && resolveSequence(playback, visible.executors!);
    executor = x?.slot;
    executorStep = x && step && x.steps[step - 1] ? step : undefined;
    const slots = $<HTMLSelectElement>('slot'),
      steps = $<HTMLSelectElement>('step');
    if (slots && steps) {
      slots.value = String(slot ?? '');
      steps.hidden = !x || x.steps.length <= 1;
      steps.innerHTML = opts(
        Object.fromEntries((x?.steps ?? []).map((s, i) => [i + 1, `${i + 1} · ${s.name}`])),
        executorStep ?? '',
      );
      steps.insertAdjacentHTML('afterbegin', '<option value="">Sequence</option>');
      steps.value = String(executorStep ?? '');
    }
    $('state').textContent =
      (proposed ? 'Proposed' : 'Original') +
      (slot === -1
        ? ' · Full take'
        : executor
          ? ' · Executor ' + executor + (executorStep ? ' / ' + executorStep : '')
          : '');
  }
  const scroll = dialog.querySelector<HTMLElement>('.sa-scroll')!;
  function seekOutput(after:boolean,seconds:number) {
    playing = sync = false;
    stamp = 0;
    at = seconds;
    if (after !== proposed) display(after);
    at = clamp(seconds,0,Math.max(0,visible.duration-.00001));
    audition(visible.take?.length ? -1 : undefined);
    refreshIndex(cueAt(visible.cues,at));
    transport();
  }
  const explanation = explainPanel({
    compare:()=>action('frames').click(),
    show, music, panel:$('explain'), draft:()=>plan?.show, now:()=>at, seek:seekOutput,
    append(line,time) {
      if (controller || (!plan && lines.value.trim())) throw Error('Preview your pending steps first.');
      const text = [lines.value.trim(),line].filter(Boolean).join('\n');
      const next = planSteps(pos,text);
      setDraft(text);
      previewPlan(next,true);
      if (plan === next) {
        seekOutput(true,time);
        action('output').focus({preventScroll:true});
      }
    },
  });
  function inspect(time:number,initial?:Config['inspectSelection']) {
    const index = proposed && plan ? plan.position.fixture : pos.fixture;
    const fixture = initial && Number.isInteger(initial.fixture) && visible.fixtures[initial.fixture-1]
      ? initial.fixture : Math.max(1,Math.min(visible.fixtures.length,index+1));
    explanation.open(fixture,proposed,clamp(Number.isFinite(time)?time:at,0,Math.max(0,visible.duration-.00001)),undefined,initial);
  }
  action('inspect').onclick = () => inspect(at);
  const outputs = outputPanel({
    inspect(peak,start,recording) {
      explanation.open(peak.afterOwner+1,true,peak.at,{peak,start,music:recording});
    },
    show, music, panel:$('output-panel'),control:action('output'),plan:() => plan,now:() => at,
    omit(index) {
      if (!plan || controller) throw Error('Finish the draft before editing the steps.');
      const text = plan.steps.filter((_,i) => i !== index).map(step => step.line).join('\n');
      const next = planSteps(pos, text);
      setDraft(text);
      previewPlan(next,true);
    },
    undo() { recall(drafts,future); },
    seek(seconds) {
      playing = sync = false;
      stamp = 0;
      at = clamp(seconds,0,Math.max(0,visible.duration-.00001));
      audition(show.take?.length || plan?.show.take?.length ? -1 : undefined);
      refreshIndex(cueAt(visible.cues,at));
      transport();
    },
  });
  for (const item of ['versions','open','output','before','after']) {
    action(item).addEventListener('click',explanation.close,{capture:true});
  }
  action('versions').addEventListener('click',outputs.close,{capture:true});
  action('open').addEventListener('click',outputs.close,{capture:true});
  const cancelReport = (e:Event) => { if (!explanation.cancel(e)) outputs.cancel(e); };
  dialog.addEventListener('cancel',cancelReport);
  // A second native cancel can be non-cancelable. Escape should reliably
  // return to the draft, even after reopening the check with the keyboard.
  const escapeReport = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) cancelReport(e);
  };
  dialog.addEventListener('keydown',escapeReport);
  const scrub = $<HTMLInputElement>('scrub');
  scrub.oninput = () => {
    const c = visible.cues[current],
      end = visible.cues[current + 1]?.time ?? visible.duration;
    at = c.time + (end - c.time) * Math.min(0.999999, +scrub.value);
    sync = false;
    playing = false;
    stamp = 0;
    transport();
  };
  const warning = (text: string) => {
    $('error').textContent = text;
    $('error').hidden = !text;
    if (text) $('error').scrollIntoView({ block: 'nearest' });
  };
  function toggle(id: string, state: boolean) {
    action(id).setAttribute('aria-pressed', String(state));
  }
  function transport() {
    action('play').innerHTML = icon(playing ? 'Pause' : 'Play');
    action('play').setAttribute('aria-label', playing ? 'Pause preview' : 'Play preview');
    toggle('sync', sync);
  }
  function jump(index: number) {
    const c = visible.cues[index];
    const duration = (visible.cues[index + 1]?.time ?? visible.duration) - c.time;
    at = c.time + Math.min(cueDuration(c), duration * 0.8);
    sync = false;
    stamp = 0;
    transport();
  }
  function refreshIndex(i: number) {
    if (i === current) return;
    current = i;
    const mustPreview = needsLightPreview();
    applyBtn.innerHTML = mustPreview ? icon('Eye') + 'View proposal' :
      icon('Check') + (isDirector ? 'Apply &amp; keep' : 'Apply changes');
    pick.value = String(i);
    const ribbon = $('ribbon');
    const buttons = ribbon.querySelectorAll<HTMLButtonElement>('[data-jump]');
    buttons.forEach((el, j) => el.setAttribute('aria-pressed', String(i === j)));
    // Give short hits a real click target. Track progress inside the active
    // cue since the expanded buttons no longer scale linearly with time.
    const hit = buttons[i];
    hit.appendChild(ribbon.querySelector('i')!);
    revealCue(hit);
  }
  function revealCue(hit: HTMLElement) {
    const ribbon = $('ribbon'), gutter = roll.gutter();
    if (hit.offsetLeft < ribbon.scrollLeft + gutter) ribbon.scrollLeft = hit.offsetLeft - gutter;
    else if (hit.offsetLeft + hit.offsetWidth > ribbon.scrollLeft + ribbon.clientWidth)
      ribbon.scrollLeft = hit.offsetLeft + hit.offsetWidth - ribbon.clientWidth;
  }
  function display(after: boolean, index?: number) {
    proposed = !!plan && after;
    visible = proposed ? plan!.show : show;
    audition(requestedSlot, requestedStep);
    $('state').classList.toggle('proposed', proposed);
    $('show').textContent = visible.name;
    $('size').textContent =
      stepCount(visible.fixtures.length, 'fixture') + ' · ' + stepCount(visible.cues.length, 'cue');
    toggle('before', !proposed);
    toggle('after', proposed);
    action('after').disabled = !plan;
    if (index !== undefined) jump(index);
    at = clamp(at, 0, Math.max(0, visible.duration - 0.0001));
    current = -1;
    const active = cueAt(visible.cues, at);
    pick.innerHTML = opts(
      Object.fromEntries(visible.cues.map((c, i) => [i, i + 1 + ' · ' + c.name])),
      active,
    );
    $('ribbon').innerHTML =
      visible.cues
        .map((c, i) => {
          const end = visible.cues[i + 1]?.time ?? visible.duration;
          return `<button type="button" data-jump="${i}" title="${esc(c.name)} · ${clock(c.time, true)}" aria-label="${esc(c.name)}" style="flex-grow:${end - c.time};background:${gradientOf(c)}"><span>${i + 1}</span></button>`;
        })
        .join('') + '<i></i>';
    $('ribbon')
      .querySelectorAll('button')
      .forEach(
        (el, i) =>
          (el.onclick = e => selectCell(i,e.shiftKey)),
      );
    refreshRoll();
    refreshIndex(active);
    markTargets();
  }
  function needsLightPreview() {
    return plan && lastLight && (!proposed || (current !== lastLight.first &&
      (!lastLight.scope.ids.includes(current) || !plan.changes.some(c => c.type === 'cue' && c.cue === current))));
  }
  function setExamples(on: boolean) {
    $('examples').hidden = !on;
    action('recipes').setAttribute('aria-expanded', String(on));
  }
  let editGeneration = 0;
  function clearPlan() {
    editGeneration++;
    parked = undefined;
    explanation.close();
    outputs.clear();
    plan = undefined;
    action('frames').hidden = true;
    versions.pending();
    requestedSlot = requestedStep = executor = executorStep = undefined;
    applyBtn.disabled = true;
    $('protect').hidden = true;
    $<HTMLInputElement>('ack').checked = false;
    area.replaceChildren();
    area.hidden = true;
    $('ready').textContent = 'Preview before applying.';
    action('download').disabled = review.disabled = action('clear').disabled = !lines.value.trim();
    if (followup) {
      followup.disabled = action('clear').disabled;
      if (followup.disabled) followup.checked = false;
    }
    if (proposed || !action('after').disabled) display(false);
    warning('');
  }
  function update() {
    controller?.abort();
    controller = undefined;
    if (launcher) action('ask').innerHTML = icon('Sparkles') + 'Draft with AI';
    if (launcher) action('direct-ai').innerHTML = icon('Sparkles') + 'Ask AI';
    action('direct-review').hidden = true;
    $('turn').textContent = '';
    clearPlan();
    refreshLighting();
    if (set.open) refreshSet();
  }
  function append(text: string) {
    if (lines.value.trim() && text.startsWith('start ')) {
      warning('Clear the steps first to start a new show.');
      return;
    }
    setDraft([lines.value.trim(), text].filter(Boolean).join('\n'));
    update();
    lines.focus({ preventScroll: true });
    lines.scrollTop = lines.scrollHeight;
    lines.scrollIntoView({ block: 'nearest' });
  }
  function tab(k: number) {
    dialog
      .querySelectorAll<HTMLButtonElement>('[data-kind]')
      .forEach((b, i) => b.setAttribute('aria-pressed', String(k === i)));
    const items = panels[k][1];
    $('presets').innerHTML = items
      .map(
        ([name, command]) =>
          `<button type="button" title="${esc(command)}">${icon('Plus', 13)}${esc(name)}</button>`,
      )
      .join('');
    $('presets')
      .querySelectorAll('button')
      .forEach((b, i) => (b.onclick = () => append(items[i][1])));
  }

  function previewPlan(prepared?: ShowPlan, compare = false) {
    const previous = compare && plan ? { at, sync, camera: camera.value } : undefined;
    update();
    try {
      const result = prepared ?? planSteps(pos, lines.value);
      plan = result;
      action('frames').hidden = false;
      if (set.open) refreshSet();
      action('direct-review').hidden = false;
      const critical = needsConfirmation(show, result);
      const changed = (type: string) => result.changes.filter((e) => e.type === type).length;
      const checks = result.checks.filter((c) => c.severity !== 'info');
      const muted = result.show.fixtures.filter((f) => !f.enabled).length;
      const parts = [
        changed('cue') ? stepCount(changed('cue'), 'cue') : '',
        changed('wall') ? stepCount(changed('wall'), 'wall shot') : '',
        changed('fixture') ? stepCount(changed('fixture'), 'fixture') : '',
        changed('fx') ? stepCount(changed('fx'), 'visual effect') : '',
        changed('executor') ? stepCount(changed('executor'), 'executor') : '',
        changed('palette') ? stepCount(changed('palette'), 'palette') : '',
        changed('set') ? stepCount(changed('set'), 'piece') : '',
        changed('show') ? 'Show settings' : '',
      ].filter(Boolean);
      const revision = parseModeLine(result.steps.at(-1)?.line);
      area.innerHTML = `<div class="sa-field"><h3>Review changes</h3>${revision ? button('mode-review','Review mode','Cable') : ''}${button('revise', 'Edit steps', 'SquarePen')}</div>
       ${
         changed('executor') || result.steps.some((s) => s.executor) || result.changes.some((c) => c.executor)
           ? `<p class="sa-notice">Preview a stored playback over the cue. Applying edits never launches it.</p>
       <div class="sa-actions"><select style="flex:1" id="sa-slot" aria-label="Preview executor"><option value="">Cue only</option>${result.show.take?.length ? '<option value="-1">Full take</option>' : ''}${opts(Object.fromEntries((result.show.executors ?? []).map((x) => [x.slot, `${x.slot} · ${x.name}`])), '')}</select>
       <select style="flex:1" id="sa-step" aria-label="Playback step" hidden></select></div>`
           : ''
       }
       ${changed('wall') ? '<p class="sa-notice">Video wall changes are saved with the show. Programmed matrix cues take priority. No wall video is sent to devices.</p>' : ''}
       ${changed('palette') ? '<p class="sa-notice">Palette edits propagate to linked cue and playback layers. Unlinking keeps the current values.</p>' : ''}
       ${changed('set') ? '<p class="sa-notice">Set pieces use metres. Position is the center or, for attached pieces, the offset from a fixture.</p>' : ''}
       <ol>${result.steps.map((step, i) => `<li><span>${i + 1}</span><div><b>${esc(step.title)}</b><p>${esc(step.detail)}</p>${/^rescore\s+sections\b/i.test(step.line)?`<button type="button" class="box" data-section-step="${i}">Edit sections</button>`:''}${readDesignStep(step.line)?`<button type="button" class="box" data-design-step="${i}">${icon('Grid3x3',14)} Edit pixels &amp; optics</button>`:''}</div><button type="button" data-edit-step="${i}" aria-label="Edit step ${i + 1}">${icon('PencilRuler', 14)}</button></li>`).join('')}</ol>
       <p class="sa-counts">${result.universes} universes · ${result.pixels.toLocaleString()} pixels${muted ? ' · ' + muted + ' muted' : ''}</p>
       ${result.steps.some((s) => /\b(canopy|lattice|rake|zipper|search(lights)?|wavefront|flyout|opening fan|scissors|side sweep|tilt wave|fly out|rescore)\b/i.test(s.line)) ? '<p class="sa-notice">House movements steer the preview only. DMX holds the programmed focus.</p>' : ''}
       ${changed('fx') ? '<p class="sa-notice">Visual FX stay on the stage preview and cue sheets. No hardware commands.</p>' : ''}
       ${result.steps.some(s => s.title === 'Pixel surface' || s.sectionPixelTracks) ? '<p class="sa-notice">Pixel patterns replace the selected surface’s RGB layers. These values also reach connected outputs during playback.</p>' : ''}
       ${checks.length ? `<details class="sa-checks"><summary>Show check · ${checks.length} to review</summary>${checks.map((c) => `<p><b>${esc(c.title)}</b> ${esc(c.detail)}</p>`).join('')}</details>` : ''}
       ${result.changes.length > 10 ? `<div class="sa-filters"><input id="sa-find" type="search" placeholder="Find a name or field" aria-label="Filter changes"><select id="sa-type" aria-label="Type of change">${opts({ all: 'All changes', cue: 'Cues', fixture: 'Fixtures', fx: 'Visual effects', wall: 'Video wall', executor: 'Executors', palette: 'Palettes', set: 'Set pieces', show: 'Show settings' }, 'all')}</select></div>` : ''}
       <div class="sa-key"><span>Control</span><span>Original</span><span>Proposed</span></div><div id="sa-diff"></div>
       ${result.changes.length > 10 ? `<div id="sa-pages">${button('prev', 'Previous')}<span id="sa-page"></span>${button('next', 'Next')}</div>` : ''}
       `;
      let pg = 0;
      const previewExecutor = (slot?: number, step?: number) => {
        if (!proposed) display(true);
        if (slot) stageView();
        audition(slot, step);
      };
      const choose = $<HTMLSelectElement>('slot'),
        stepPick = $<HTMLSelectElement>('step');
      if (choose) {
        choose.onchange = () => previewExecutor(+choose.value || undefined);
        stepPick.onchange = () => previewExecutor(+choose.value || undefined, +stepPick.value || undefined);
      }
      let subset = result.changes;
      const page = () => {
        $('diff').innerHTML = subset.length
          ? diffPage(subset, pg)
          : '<p>No matches. Clear the filter to see all changes.</p>';
        $('diff')
          .querySelectorAll<HTMLButtonElement>('[data-peek]')
          .forEach(
            (b) =>
              (b.onclick = () => {
                audition();
                display(true, Number(b.dataset.peek));
                previewWallShot=b.dataset.previewKind==='wall';
                if (b.dataset.moment) {
                  at = Number(b.dataset.moment);
                  if (['plan', 'plot', 'pixels', 'current'].includes(camera.value)) camera.value = '0';
                }
              }),
          );
        $('diff')
          .querySelectorAll<HTMLButtonElement>('[data-slot]')
          .forEach(
            (b) =>
              (b.onclick = () =>
                previewExecutor(Number(b.dataset.slot), Number(b.dataset.step) || undefined)),
          );
        $('diff')
          .querySelectorAll<HTMLButtonElement>('[data-stage]')
          .forEach(
            (b) =>
              (b.onclick = () => {
                previewExecutor();
                stageView();
              }),
          );
        if (result.changes.length <= 10) return;
        $('pages').hidden = subset.length <= 10;
        $('page').textContent = pg + 1 + ' / ' + Math.ceil(subset.length / 10);
        action('prev').disabled = pg === 0;
        action('next').disabled = (pg + 1) * 10 >= subset.length;
      };
      page();
      if ($('prev')) {
        const filter = () => {
          const what = $<HTMLSelectElement>('type').value;
          const find = $<HTMLInputElement>('find').value.trim().toLowerCase();
          const has = (text: string) => text.toLowerCase().includes(find);
          subset = result.changes.filter(
            (e) =>
              (what === 'all' || what === e.type) &&
              (!find || has(e.name) || e.fields.some((f) => has(f.label) || has(f.before) || has(f.after))),
          );
          pg = 0;
          page();
        };
        $('find').oninput = filter;
        $('type').onchange = filter;
        action('prev').onclick = () => {
          pg--;
          page();
        };
        action('next').onclick = () => {
          pg++;
          page();
        };
      }
      const edit = (i?: number) => {
        scroll.scrollTop = 0;
        lines.focus();
        if (i !== undefined) {
          const rows = lines.value.split('\n');
          let n = 0,
            step = 0;
          for (const line of rows) {
            if (line.trim() && step++ === i) {
              lines.setSelectionRange(n, n + line.length);
              break;
            }
            n += line.length + 1;
          }
        }
      };
      if (revision) action('mode-review').onclick = () => compareModes(revision);
      action('revise').onclick = () => edit();
      area.querySelectorAll<HTMLButtonElement>('[data-section-step]').forEach(b=>
        b.onclick=()=>editSections(Number(b.dataset.sectionStep)));
      area.querySelectorAll<HTMLButtonElement>('[data-design-step]').forEach(b=>
        b.onclick=()=>editDesign(Number(b.dataset.designStep)));
      area
        .querySelectorAll<HTMLButtonElement>('[data-edit-step]')
        .forEach((b, i) => (b.onclick = () => edit(i)));
      $('protect').hidden = !critical;
      const deletedEvents = (show.take?.length ?? 0) - (result.show.take?.length ?? 0);
      $('ack-text').textContent = result.replaces
        ? 'Replace the current show'
        : result.steps.some((s) => s.destructive)
          ? deletedEvents > 0
            ? 'Apply edits and discard ' + stepCount(deletedEvents, 'recorded event')
            : revision && result.steps.filter(s=>s.destructive).length===1 && !result.steps.some(s=>/^(?:rescore|fx (?:score|clear))\b/i.test(s.line))
              ? 'I reviewed the mode change. Replacements will be muted.'
              : 'Confirm replacements and removals'
          : result.steps.some((s) => /^fx\s+(score|clear)\b/i.test(s.line))
            ? 'Replace visual effects and apply edits'
            : result.steps.some((s) => /^rescore /i.test(s.line))
              ? 'Rescore around protected edits'
              : 'Confirm removals';
      const consent = $<HTMLInputElement>('ack');
      applyBtn.disabled = critical;
      if (consent)
        consent.onchange = () => {
          applyBtn.disabled = !consent.checked;
        };
      $('ready').textContent = result.replaces
        ? 'Replace with ' +
          stepCount(result.show.cues.length, 'cue') +
          ' · ' +
          stepCount(result.show.fixtures.length, 'fixture')
        : parts.join(' · ') + ' changed';
      setExamples(false);
      area.hidden = false;
      outputs.show();
      display(true, lastLight?.first ?? result.position.cue);
      refreshLighting();
      if (changed('set')) stageView();
      const suggestion = result.steps.at(-1);
      if (suggestion?.line.match(/^desk\s+song\b/i)) previewExecutor(-1);
      else if (suggestion?.executor) previewExecutor(suggestion.executor, suggestion.executorStep);
      const fxTime = result.steps.at(-1)?.previewTime;
      if (fxTime !== undefined) {
        at = clamp(fxTime, 0, result.show.duration);
        if (suggestion?.freezePreview) {
          playing = sync = false;
          transport();
        }
        if (['plan', 'plot', 'pixels', 'current'].includes(camera.value)) camera.value = '0';
      }
      if (previous && previous.at < result.show.duration) {
        sync = previous.sync;
        at = previous.at;
        camera.value = previous.camera;
        refreshIndex(cueAt(result.show.cues, at));
        if (pixelDesk.expanded()) pixelDesk.refresh(false);
        transport();
      }
      checkpoint();
      if (!lastLight?.pixels) (prepared && set.open ? set : lastLight ? $('light') : area).scrollIntoView({ block: 'start' });
    } catch (e) {
      clearPlan();
      warning(e instanceof Error ? e.message : 'Check the step order.');
    }
  }
  function reanchor(next: PlanPosition) {
    if (pos.cue === next.cue && pos.layer === next.layer && pos.fixture === next.fixture) return;
    pos = next;
    $('reference').innerHTML = reference();
    panels = Object.entries(assistantExamples(show, pos));
    tab(0);
  }
  function checkpoint() {
    const current = capture().saved;
    if (!current) return;
    const saved = (stack: Draft[]) => stack.flatMap(d => d.saved ? [d.saved] : []);
    versions.preview({ current, past: saved(drafts), future: saved(future) },
      plan?.show, lastLight?.first ?? plan?.position.cue);
  }
  function recovered(saved: Rehearsal): Draft {
    return { text: saved.text, pos: saved.pos, saved };
  }
  function restoreDraft(draft: Draft, changeHistory: () => void, compare = false) {
    checkAnchor(show, draft.pos);
    // Build before replacing the current draft. A stale or invalid version
    // must leave its predecessor, its selection and its preview intact.
    const seed = draft.seed ?? sessionId;
    const result = draft.text.trim() ? buildPlan(show, draft.pos, draft.text, map, seed) : undefined;
    const focus = draft.saved?.focus;
    let light = draft.light;
    if (focus && !light && result) {
      const { ids, first } = focus;
      if (!ids.every(i => result.show.cues[i])) throw Error('The saved lighting scope is unavailable.');
      const scope = lightScopes(result.show, first).find(s => s.ids.join() === ids.join()) ??
        { ids, label: 'Cues ' + (ids[0] + 1) + '–' + (ids.at(-1)! + 1) };
      light = { first, scope, prompt: '', summary: 'Restored · ' + scope.label };
    }
    changeHistory();
    sessionId = seed;
    reanchor(draft.pos);
    lines.value = draft.text;
    lastRequest = draft.request;
    lastLight = light;
    historyButtons();
    if (followup) followup.checked = !!result;
    if (result) previewPlan(result, compare);
    else {
      update();
      checkpoint();
    }
  }
  const versions = rehearsalShelf({
    show, projectKey, map, factory, planSteps,
    restore: (draft, history, compare) => restoreDraft(recovered(draft), () => {
      if (history) {
        drafts.splice(0, drafts.length, ...history.past.map(recovered));
        future.splice(0, future.length, ...history.future.map(recovered));
      } else saveDraft();
    }, compare),
  });
  action('frames').onclick = () => {
    if (!plan) return;
    playing = sync = false;
    stamp = 0;
    transport();
    $('time').textContent = clock(at, true);
    const draft = plan;
    const currentVersion = $<HTMLSelectElement>('compare').value;
    openFrameReview({
      original: show, draft: draft.show, at, music, inspected: explanation.snapshot(), name: currentVersion || 'Working draft',
      versions: versions.comparisons().filter(v => v.name !== currentVersion),
      camera: camera.value,
      seek(time, playback) {
        if (!dialog.open || plan !== draft) return;
        explanation.close();
        outputs.close();
        requestedSlot = requestedStep = undefined;
        seekOutput(true, time);
        if (playback) parked = { show: visible, time: at, frame: playback.after, wallMusic: playback.wallMusic };
        else audition();
      },
    });
  };
  const studioLink = linkPanel({
    dialog,show,map,music,
    open() { explanation.close(); outputs.close(); },
    pause() { playing=sync=false; stamp=0; transport(); },
    capture() {
      if (sourceCurrent && !sourceCurrent()) throw Error('The project changed. Reopen the assistant to share it.');
      const active = plan, text = lines.value, generation = editGeneration;
      if (controller || (!active && text.trim()))
        throw Error('Finish or preview the current steps before sharing.');
      const view = active?.show ?? show;
      const position = active?.position ?? pos;
      const time = clamp(at,0,view.duration-.00001);
      return {
        draft: active ? capture().saved : undefined, view, position, time,
        current: () => dialog.open && lines.isConnected && !controller && active === plan &&
          generation === editGeneration && text === lines.value && (!sourceCurrent || sourceCurrent()),
      };
    },
    preview(draft,seed) {
      if (controller || !dialog.open || !lines.isConnected) throw Error('Reopen Studio link to review this draft.');
      // Keep the same IDs when reviewing and refining freshly patched fixtures.
      restoreDraft({ ...recovered(draft), seed }, saveDraft);
    },
    keep(packet) {
      return versions.receiveFile(new File([packet], 'Studio.versions.json', { type: 'application/json' }));
    },
    compare(offer,read,others) {
      const draft=read(offer), start=draft.cues[offer.cue-1]?.time ?? 0;
      const stop=draft.cues[offer.cue]?.time ?? draft.duration;
      const original=plan?.show ?? show;
      const time=at>=start && at<stop ? at : (start+stop)/2;
      playing=sync=false;
      stamp=0;
      transport();
      const reference=plan;
      openFrameReview({
        source:show, original, draft, at:Math.min(time,original.duration-.00001), name:offer.name,
        music, camera:camera.value,
        versions:others.map(o=>({ name:o.name,read:()=>read(o) })),
        seekLabel:'Inspect here',
        seek(t, playback, originalLeft) {
          if (!lines.isConnected || !dialog.open || plan!==reference) return;
          seekOutput(!!reference,t);
          if (playback && originalLeft) parked={ show:visible,time:at,frame:playback.before,wallMusic:playback.wallMusic };
          else if (!playback) audition();
        },
      });
    },
  });
  const closePanel = () => dialog.close();
  const cleanup = () => {
    studioLink.close();
    explanation.close();
    outputs.clear();
    dialog.removeEventListener('cancel',cancelReport);
    dialog.removeEventListener('keydown',escapeReport);
    controller?.abort();
    roll.compact.removeEventListener('change',refreshRoll);
    dialog.classList.remove('show-assistant');
    document.body.classList.remove('sa-open');
    close();
  };
  dialog.addEventListener('close', cleanup, { once: true });
  action('exit').onclick = closePanel;
  action('cancel').onclick = () => {
    versions.discard();
    closePanel();
  };
  function recall(from: Draft[], to: Draft[]) {
    if (!from.length) return;
    const restored = from.at(-1)!;
    const current = capture();
    if (restored.saved) {
      try {
        restoreDraft(restored, () => {
          from.pop();
          to.push(current);
        });
      } catch (e) {
        return warning(e instanceof Error ? e.message : 'Could not restore this draft.');
      }
    } else {
      to.push(current);
      from.pop();
      sessionId = restored.seed ?? sessionId;
      reanchor(restored.pos);
      lines.value = restored.text;
      lastRequest = restored.request;
      lastLight = restored.light;
      historyButtons();
      update();
    }
    if (set.open) set.scrollIntoView({ block: 'start' });
  }
  action('restore').onclick = () => recall(drafts, future);
  action('redo').onclick = () => recall(future, drafts);
  action('reword').onclick = () => {
    const prior = lastRequest;
    if (!prior) return;
    recall(drafts, future);
    refreshSet(prior.index);
    direction.value = prior.prompt;
    direction.focus();
    direction.select();
  };
  const lightWords = $<HTMLTextAreaElement>('light-words');
  const targets = $<HTMLSelectElement>('target');
  let lightChoices: LightScope[] = [];
  let lightIndex = pos.cue;
  function editSections(index?:number) {
    if(controller || (!plan && lines.value.trim())) return lightStatus('Preview or clear the working draft first.',true);
    const initial=plan, previous=lines.value, generation=editGeneration;
    const current=()=>dialog.open && lines.isConnected && !controller && previous===lines.value &&
      initial===plan && generation===editGeneration && (!sourceCurrent || sourceCurrent());
    try {
      if(!current())throw Error('Reopen the Assistant to review the current show.');
      const steps=previous.split('\n').map(s=>s.trim()).filter(Boolean);
      const i=index??steps.length;
      const base=index===undefined?initial?.show??show:i===0?show:planSteps(pos,steps.slice(0,i).join('\n')).show;
      const parts=index===undefined?undefined:parseSections(steps[i],base.cues.length);
      if(index!==undefined && !parts)throw Error('Select a section score step.');
      const prepare=(selection:Passage[])=>{
        const revised=steps.slice();
        revised.splice(i,index===undefined?0:1,sectionCommand(selection,base.cues.length));
        const text=revised.join('\n');
        return {text, checked:planSteps(pos,text)};
      };
      playing=sync=false;
      stamp=0;
      transport();
      openSectionDesk({
        base,parts,current,map:i && initial?.replaces?undefined:map,
        brief:lightWords.value,index:lightChoices[targets.selectedIndex]?.ids[0]??lightIndex,
        compare(selection,row){
          const {checked}=prepare(selection);
          const start=row.from, end=row.to;
          openFrameReview({original:initial?.show??show,draft:checked.show,source:show,
            at:start+Math.min((end-start)*.4,.82),name:'Section score',music,camera:camera.value,
            versions:[],seekLabel:'Back to sections',seek(){},
            guidance:row.title+' · Compare this passage at the same point in the song.',
            passage:{label:'Loop section',start,end}});
        },
        stage(selection,cue){
          const {text,checked}=prepare(selection);
          if (!current())throw Error('The project changed. Reopen Score by section.');
          setDraft(text);
          if(followup)followup.checked=true;
          previewPlan(checked);
          if(plan===checked){
            const next=checked.show, first=next.cues[cue]?cue:checked.position.cue;
            selectLighting(first);
            const t=next.cues[first].time;
            seekOutput(true,t+Math.min(.65,((next.cues[first+1]?.time??next.duration)-t)*.5));
          }
        },
      });
    } catch(e){lightStatus(e instanceof Error?e.message:String(e),true)}
  }
  action('sections').onclick=()=>{
    const i=plan?.steps.findLastIndex(s=>/^rescore\s+sections\b/i.test(s.line))??-1;
    editSections(i>=0?i:undefined);
  };
  function editDesign(index?:number) {
    if(controller || (!plan && lines.value.trim())) return lightStatus('Finish or preview the current draft first.',true);
    const initial=plan, previous=lines.value, generation=editGeneration;
    const checkCurrent=()=>{
      if(!dialog.open || controller || previous!==lines.value || initial!==plan || generation!==editGeneration ||
         (sourceCurrent && !sourceCurrent())) throw Error('The project changed. Open Pixels & optics again.');
    };
    try {
      checkCurrent();
      const steps=previous.split('\n').map(s=>s.trim()).filter(Boolean);
      const edit=index===undefined ? undefined : readDesignStep(steps[index]);
      if(index!==undefined && !edit) throw Error('Choose a numbered design step.');
      const current=initial?.show??show;
      const base=index===undefined ? current : index===0 ? show : planSteps(pos,steps.slice(0,index).join('\n')).show;
      playing=sync=false;
      stamp=0;
      transport();
      openDesignDesk({
        source:show,current,base,edit,music,cue:lightChoices[targets.selectedIndex]?.ids[0]??lightIndex,
        prepare(commands){
          checkCurrent();
          const revised=steps.slice();
          revised.splice(index??steps.length,index===undefined?0:1,...commands);
          const text=revised.join('\n');
          const checked=planSteps(pos,text);
          return {show:checked.show,stage(cue) {
            checkCurrent();
            setDraft(text);
            if(followup)followup.checked=true;
            previewPlan(checked);
            if(plan===checked) {
              selectLighting(cue);
              seekOutput(true,checked.show.cues[cue].time+.65);
            }
          }};
        },
      });
    }catch(e){lightStatus(e instanceof Error?e.message:String(e),true)}
  }
  action('design').onclick=()=>editDesign();
  action('artist').onclick=()=>{
    const active=plan, previous=lines.value, generation=editGeneration;
    if(controller||(!active&&previous.trim()))return lightStatus('Preview or clear the working draft first.',true);
    const current=()=>dialog.open && lines.isConnected && !controller && plan===active && previous===lines.value &&
      generation===editGeneration && (!sourceCurrent||sourceCurrent());
    playing=sync=false;
    stamp=0;
    transport();
    try {
      openArtistRequest({
        base:show,seed:sessionId,anchor:pos,map,prior:active?capture().saved:undefined,music,time:at,current,
        preview(draft) {
          if(!current())throw Error('The draft changed. Reopen Artist profiles.');
          restoreDraft({ ...recovered(draft), seed:sessionId },saveDraft);
        },
      });
    } catch(e){lightStatus(e instanceof Error?e.message:String(e),true)}
  };
  let lightTask: AbortController | undefined;
  function lightStatus(text: string, failed = false) {
    $('light-status').textContent = text;
    $('light-status').classList.toggle('sa-failed', failed);
  }
  function markTargets() {
    const base = plan?.show ?? show;
    const scope = lightChoices[targets.selectedIndex];
    const ids = new Map(scope?.ids.map(i => [base.cues[i]?.id, !!base.cues[i]?.arc?.locked]));
    $('ribbon').querySelectorAll('[data-jump]').forEach((b, i) => {
      const id = visible.cues[i].id;
      b.toggleAttribute('data-target', ids.has(id));
      b.toggleAttribute('data-locked', !!ids.get(id));
    });
    if (!scope) return;
    const info = $('target-info');
    const describe = (cue: Show['cues'][number]) => {
      const a = arcOf(cue);
      return `${arcPalettes[a.palette]} · ${arcShapes[a.shape]} · Light ${a.level}% · Motion ${a.motion}% · Width ${a.width}%${a.locked ? ' · Locked' : ''}`;
    };
    const first = base.cues[scope.ids[0]];
    if (!first) return;
    if (scope.ids.length !== 1) {
      const locked = scope.ids.filter(i => base.cues[i]?.arc?.locked).length;
      info.textContent = stepCount(scope.ids.length, 'cue') + ' selected' + (locked ? ' · ' + locked + ' locked' : '');
      return;
    }
    // A draft can insert or reorder cues. Compare the selected cue by identity,
    // even when the time cursor is playing another section of the song.
    const original = plan && !plan.replaces ? show.cues.find(c => c.id === first.id) : undefined;
    if (!original || (describe(original) === describe(first) && gradientOf(original) === gradientOf(first))) {
      info.textContent = (plan && !original ? 'New cue · ' : '') + describe(first);
      return;
    }
    const row = (cue: typeof first, after: boolean) =>
      `<button type="button" data-audition="${after ? 'after' : 'before'}" aria-pressed="${proposed === after}">
        <strong>${after ? 'Proposed' : 'Original'}</strong>
        <i aria-hidden="true" style="background:${gradientOf(cue)}"></i><span>${esc(describe(cue))}</span></button>`;
    info.innerHTML = row(original, false) + row(first, true);
  }
  $('target-info').onclick = event => {
    const side = (event.target as Element).closest<HTMLButtonElement>('button[data-audition]')?.dataset.audition;
    if (!side || !plan) return;
    const cue = plan.show.cues[lightChoices[targets.selectedIndex].ids[0]];
    const target = side === 'after' ? plan.show : show;
    const index = target.cues.findIndex(c => c.id === cue.id);
    if (index < 0) return;
    display(side === 'after', cueAt(target.cues, at) === index ? undefined : index);
    $('target-info').querySelector<HTMLButtonElement>('[data-audition="' + side + '"]')?.focus({preventScroll:true});
  };
  function selectLighting(index: number, scope?: LightScope) {
    const base = plan?.show ?? show;
    lightIndex = base.cues[index] ? index : 0;
    lightChoices = lightScopes(base, lightIndex);
    let selected = 0;
    if (scope && scope.ids.every(i => base.cues[i])) {
      selected = lightChoices.findIndex(c => c.label === scope.label && c.ids.join() === scope.ids.join());
      if (selected < 0) selected = lightChoices.push(scope) - 1;
    }
    targets.replaceChildren(...lightChoices.map((c, i) => new Option(c.label, String(i))));
    targets.selectedIndex = selected;
    markTargets();
    pixelDesk.refresh();
    motionDesk.refresh();
  }
  function selectCell(index: number, extend: boolean) {
    jump(index);
    refreshIndex(index);
    targetCue(index,extend);
  }
  function targetCue(index: number, extend = false) {
    lightTask?.abort();
    const base = plan?.show ?? show;
    const i = base.cues.findIndex(c => c.id === visible.cues[index].id);
    if (i < 0) return lightStatus('Choose a cue in the proposed show.', true);
    if (extend) {
      const a = Math.min(lightIndex,i), b = Math.max(lightIndex,i);
      selectLighting(lightIndex,{label: 'Cues ' + (a+1) + '–' + (b+1), ids:Array.from({length:b-a+1},(_,j) => a+j)});
    } else selectLighting(i);
    lightStatus('');
  }
  function refreshLighting() {
    const pending = !plan && !!lines.value.trim();
    selectLighting(plan ? lastLight?.first ?? plan.position.cue : pos.cue, plan ? lastLight?.scope : undefined);
    action('light-review').hidden = !plan;
    $('light-last').hidden = !lastLight?.prompt || !plan;
    $('light-last').querySelector('span')!.textContent = lastLight?.prompt ?? '';
    lightStatus(pending ? 'Preview your editable steps first.' : lastLight?.summary ?? '');
    lightWords.placeholder = plan ? 'Refine the draft, e.g. “Make it 15% dimmer”'
      : lightChoices.some(c => c.label === 'First drop')
        ? 'Make the first drop glacier blue with 70% motion' : 'Make this cue gold with 70% motion';
  }
  targets.onchange = () => {
    lightTask?.abort();
    lightStatus('');
    markTargets();
    pixelDesk.refresh();
    motionDesk.refresh();
  };
  function meters() {
    const base = plan?.show ?? show;
    const moments = plan?.replaces ? undefined : map?.moments ??
      (base.beatSha256 === recordingHash ? recordingMap().moments : undefined);
    return arcFallback(base, moments);
  }
  const roll = pixelRibbon($('ribbon'), (index, target, extend) => {
    pixelDesk.choose(target);
    selectCell(index,extend);
  });
  function refreshRoll() {
    roll.draw(visible,pixelDesk.expanded());
    if (!pixelDesk.expanded()) return;
    const base = plan?.show ?? show;
    const selection = lightChoices[targets.selectedIndex];
    const ids = new Set(selection?.ids.map(i => base.cues[i]?.id));
    roll.select(pixelDesk.target(),visible.cues.flatMap((cue,i) => ids.has(cue.id) ? [i] : []));
    const hit = $('ribbon').querySelector<HTMLElement>('[data-jump="' + current + '"]');
    if (hit) revealCue(hit);
  }
  roll.compact.addEventListener('change',refreshRoll);
  const pixelDesk = setupPixels(launcher, {
    state: () => ({ show: plan?.show ?? show, steps: lines.value, scope: lightChoices[targets.selectedIndex],
      pending: !plan && !!lines.value.trim(), busy: !!controller, refine: !!lastLight?.pixels }),
    meters,
    aim: scope => selectLighting(scope.ids[0], scope),
    timeline: refreshRoll,
    playhead: () => visible.cues[current]?.id,
    begin(task) {
      const disabled = applyBtn.disabled;
      controller = lightTask = task;
      applyBtn.disabled = true;
      task.signal.addEventListener('abort', () => {
        controller = lightTask = undefined;
        applyBtn.disabled = disabled;
      }, { once: true });
    },
    commit(edit, scope, summary) {
      let result: ShowPlan;
      try { result = planSteps(pos, edit.text); }
      catch (e) {
        if (!(e instanceof UnchangedPlan)) throw e;
        setDraft('');
        update();
        selectLighting(edit.first, scope);
        checkpoint();
        return;
      }
      setDraft(edit.text, undefined, { prompt: '', scope, summary, first: edit.first, pixels: true });
      if (followup) followup.checked = true;
      previewPlan(result, scope.ids.includes(current));
    },
  });
  const motion = $<HTMLDetailsElement>('motion');
  let motionTask: AbortController | undefined;
  const motionDesk = setupMotion(motion, {
    state() {
      const scope = lightChoices[targets.selectedIndex];
      return { show: plan?.show ?? show, cue: scope?.ids[0] ?? lightIndex,
        layer: plan?.position.layer ?? pos.layer, multi: (scope?.ids.length ?? 1) > 1,
        draft: !!plan, pending: !plan && !!lines.value.trim() };
    },
    cancel() { motionTask?.abort(); },
    seek(cue, age) {
      const base = plan?.show ?? show;
      if (plan && !proposed) display(true);
      const end = base.cues[cue + 1]?.time ?? base.duration;
      at = Math.min(base.cues[cue].time + age, end - .00001);
      playing = sync = false;
      refreshIndex(cue);
      transport();
    },
    async preview(where, command, ai) {
      if (controller) throw Error('Finish or cancel the other draft first.');
      const previous = lines.value, base = plan?.show ?? show;
      if (!plan && previous.trim()) throw Error('Preview the editable steps first.');
      const prefix = 'cue ' + (where.cue + 1) + ' layer ' + (where.layer + 1) + ' ' + where.track + ' ';
      let step = prefix + command;
      if (ai) {
        const disabled = applyBtn.disabled;
        const task = (controller = lightTask = motionTask = new AbortController());
        applyBtn.disabled = true;
        task.signal.addEventListener('abort', () => {
          controller = lightTask = motionTask = undefined;
          applyBtn.disabled = disabled;
        }, { once: true });
        try {
          step = await suggestPlan(step, base, { ...where, fixture: -1 }, '', task.signal);
          if (task.signal.aborted || !dialog.open || previous !== lines.value || base !== (plan?.show ?? show)) return;
          if (!step.startsWith(prefix) || /[\r\n]/.test(step))
            throw Error('The suggestion changed the motion target. Try a more specific edit.');
        } catch (e) {
          if (task.signal.aborted) return;
          throw e;
        } finally { task.abort(); }
      }
      const text = [previous.trim(),step].filter(Boolean).join('\n');
      const result = planSteps(pos, text);
      const scope = lightScopes(result.show, where.cue)[0];
      setDraft(text, undefined, { first:where.cue, scope, prompt:'', summary:step });
      if (followup) followup.checked = true;
      previewPlan(result);
      motion.scrollIntoView({block:'start'});
      return step.slice(prefix.length);
    },
    undo: () => { recall(drafts, future); motion.scrollIntoView({block:'start'}); },
    review: () => area.scrollIntoView({block:'start'}),
  });
  async function directLights(ai: boolean, shortcut?: string) {
    if (lightTask) { lightTask.abort(); return; }
    if (controller) return lightStatus('Finish or cancel the other draft first.', true);
    if (!plan && lines.value.trim()) return lightStatus('Preview your editable steps first.', true);
    const prompt = shortcut ?? lightWords.value.trim();
    if (!prompt) { lightWords.focus(); return lightStatus('Describe a change or choose a look.', true); }
    const base = plan?.show ?? show;
    const task = new AbortController();
    const previous = lines.value;
    const prior = lightChoices[targets.selectedIndex];
    const priorIndex = lightIndex;
    try {
      if (wantsWall(prompt)) {
        const anchor = prior?.ids[0] ?? lightIndex;
        const revision=editGeneration, active=plan;
        if (ai) {
          const wasDisabled=applyBtn.disabled;
          controller = lightTask = task;
          action('light-ai').textContent = 'Stop drafting';
          applyBtn.disabled=true;
          task.signal.addEventListener('abort', () => {
            lightTask=controller=undefined;
            action('light-ai').innerHTML=icon('Sparkles')+'Draft with AI';
            applyBtn.disabled=wasDisabled;
            lightStatus('Cancelled. Your draft is unchanged.');
          },{once:true});
          lightStatus('Drafting the wall against the lighting cues…');
        }
        const steps=ai ? await suggestWall(base,anchor,prompt,task.signal) : wallPhrase(base,anchor,prompt);
        if(task.signal.aborted) return;
        if(!steps || !dialog.open || lines.value!==previous || active!==plan || editGeneration!==revision ||
          (sourceCurrent && !sourceCurrent())) throw Error('The draft changed. Try the wall edit again.');
        const text=[previous.trim(),steps].filter(Boolean).join('\n');
        const result=planSteps(pos,text), first=result.steps.at(-1)!.cueIndex ?? anchor;
        if (ai) task.abort();
        const count=result.changes.filter(c=>c.type==='wall').length;
        setDraft(text,undefined,{prompt,first,scope:lightScopes(result.show,first)[0],
          summary:(ai?'AI · ':'')+stepCount(count,'wall shot')+' changed · Edit by hand in Video wall after applying.'});
        lightWords.value='';
        previewPlan(result);
        if(followup) followup.checked=true;
        lightWords.focus({preventScroll:true});
        return;
      }
      const edit = readDirection(base, lightIndex, prior, prompt);
      if (pixelDesk.direct(edit.words, edit.scope, ai)) {
        lightWords.value = '';
        return;
      }
      let next: Show, fields: LightField[] | undefined;
      if (ai) {
        fields = Array.from($('light-options').querySelectorAll<HTMLInputElement>('input:checked'),
          el => el.value as LightField);
        if (!fields.length) throw Error('Allow AI to change at least one setting.');
        if (edit.scope !== prior) selectLighting(edit.scope.ids[0], edit.scope);
        const wasDisabled = applyBtn.disabled;
        controller = lightTask = task;
        action('light-ai').textContent = 'Stop drafting';
        applyBtn.disabled = true;
        task.signal.addEventListener('abort', () => {
          lightTask = controller = undefined;
          action('light-ai').innerHTML = icon('Sparkles') + 'Draft with AI';
          applyBtn.disabled = wasDisabled;
          lightStatus('Cancelled. Your draft is unchanged.');
        }, { once: true });
        const style = $<HTMLSelectElement>('light-style').value as ArcStyle;
        const result = await aiArc(base, meters(), edit.scope.ids, style,
          prompt, task.signal, (i, n) => lightStatus(`Drafting ${edit.scope.label} · ${i} of ${n}`));
        if (task.signal.aborted) return;
        if (!dialog.open || previous !== lines.value) { task.abort(); return; }
        next = result.show;
      } else next = directLighting(base, edit);
      const change = lightSteps(base, next, edit.scope, previous, fields);
      const surface = pixelDesk.link();
      const unscored = !surface ? [] : edit.scope.ids.filter(i =>
        !pixelOn(base.cues[i],surface) && !base.cues[i].arc?.locked);
      if (surface && unscored.length) change.text = linkPixels(unscored, surface, change.text);
      const result = planSteps(pos, change.text);
      const summary = (ai ? 'AI · ' : '') + stepCount(change.changed, 'cue') + ' changed' +
        (change.locked ? ' · ' + change.locked + ' locked and skipped' : '') + ' · ' + change.summary +
        (surface && unscored.length ? ' · Pixels linked on ' + unscored.length : '');
      if (ai) task.abort();
      setDraft(change.text, undefined, { prompt, scope: edit.scope, summary, first: change.first });
      if (followup) followup.checked = true;
      if (!shortcut) lightWords.value = '';
      previewPlan(result);
      lightWords.focus({ preventScroll: true });
    } catch (e) {
      if (task.signal.aborted) return;
      if (ai) task.abort();
      selectLighting(priorIndex, prior);
      lightStatus((e instanceof Error ? e.message : 'Check the lighting direction.') +
        (plan ? ' Previous draft kept.' : ''), true);
    }
  }
  action('light-preview').onclick = () => directLights(false);
  if (launcher) {
    action('light-ai').onclick = () => directLights(true);
    $('light-options').onchange = () => lightTask?.abort();
  }
  action('optics').onclick = () => {
    if (controller || (!plan && lines.value.trim())) return lightStatus('Finish or preview the current draft first.', true);
    const initial = plan, base = plan?.show ?? show, previous = lines.value;
    const selected = lightChoices[targets.selectedIndex]?.ids[0] ?? lightIndex;
    const latest = initial?.steps.findLast(step => step.fixtureIndex !== undefined);
    const fixture = (latest?.fixtureIndex ?? initial?.position.fixture ?? pos.fixture) + 1;
    const current = () => {
      if (!dialog.open || controller || previous !== lines.value || plan !== initial)
        throw Error('The working draft changed. Close Fixture optics and open it again.');
    };
    playing = sync = false;
    stamp = 0;
    transport();
    openWheelDesk({
      original:show, base, cue:selected+1, fixture, music, meters:meters(),
      aiBrief:launcher ? lightWords.value : undefined,
      check(selection,commands) {
        current();
        const text = [previous.trimEnd(),...commands].filter(Boolean).join('\n');
        const checked = planSteps(pos,text);
        return { show:checked.show, stage(time) {
          current();
          const first = selection.cue-1, scope = {label:'Fixture optics',ids:[first]};
          const summary = 'Cue '+selection.cue+' · '+commands.join(' · ');
          setDraft(text, undefined, { prompt:'', scope, first, summary });
          if (followup) followup.checked = true;
          previewPlan(checked);
          at = clamp(time,base.cues[first].time,(base.cues[first+1]?.time ?? base.duration)-.00001);
          refreshIndex(first);
          transport();
        }};
      },
    });
  };
  function compareModes(choice?:ModeChoice) {
    const {key,selection,maxSlots,keepFine}=choice??{};
    if (controller || (!plan && lines.value.trim())) return lightStatus('Finish or preview the current draft first.', true);
    const initial=plan, previous=lines.value, generation=editGeneration;
    const latest=initial?.steps.findLast(step=>step.fixtureIndex!==undefined);
    const fixture=(latest?.fixtureIndex??initial?.position.fixture??pos.fixture)+1;
    const prefix=key && initial ? initial.steps.slice(0,-1).map(s=>s.line).join('\n') : previous.trimEnd();
    const current=()=>{
      if (!dialog.open || controller || previous!==lines.value || plan!==initial || generation!==editGeneration ||
          (sourceCurrent && !sourceCurrent())) throw Error('The project changed. Open Compare modes again.');
    };
    try {
      current();
      const base=key ? (prefix ? planSteps(pos,prefix).show : show) : initial?.show??show;
      playing=sync=false;
      stamp=0;
      transport();
      openModeDesk({
        original:show,base,selection:selection && !/^\d/.test(selection)
          ? fixtureNumbers(base.fixtures.filter(f=>selection==='all'||f.group===selection).map(f=>f.id),base.fixtures).replaceAll(' ','')
          : selection??String(base.fixtures[fixture-1]?fixture:1),key,maxSlots,keepFine,
        at,camera:camera.value,music,
        check(choice,line) {
          current();
          const text=[prefix,line].filter(Boolean).join('\n');
          const checked=planSteps(pos,text);
          verifyModeDraft(base,checked.show,choice);
          return {show:checked.show,stage(time) {
            current();
            setDraft(text);
            if (followup) followup.checked=true;
            previewPlan(checked);
            if (plan===checked) seekOutput(true,time);
          }};
        },
      });
    } catch(e) { lightStatus(e instanceof Error?e.message:String(e),true); }
  }
  action('modes').onclick=()=>compareModes();
  action('colors').onclick = () => {
    if (controller || (!plan && lines.value.trim())) return lightStatus('Finish or preview the current draft first.', true);
    const initial = plan, base = plan?.show ?? show, previous = lines.value;
    const first = lightChoices[targets.selectedIndex]?.ids[0] ?? lightIndex;
    const generation = editGeneration;
    const current = () => {
      if (!dialog.open || controller || previous !== lines.value || plan !== initial || generation !== editGeneration ||
          (sourceCurrent && !sourceCurrent())) throw Error('The project changed. Open Audition colors again.');
    };
    playing = sync = false;
    stamp = 0;
    transport();
    openColorDesk({
      original: show, base, cue:first+1, music, meters:meters(),
      ai:launcher ? { style:$<HTMLSelectElement>('light-style').value as ArcStyle,
        brief:lightWords.value.trim(), enabled:!!$('light-options').querySelector('input[value="palette"]:checked') } : undefined,
      check(cue,palette,line) {
        current();
        const text = [previous.trimEnd(),line].filter(Boolean).join('\n');
        const checked = planSteps(pos,text);
        confirmColor(base,checked.show,cue,palette);
        return { show:checked.show, stage(time,frame,wallMusic) {
          current();
          const first=cue-1;
          setDraft(text,undefined,{prompt:'',scope:{label:'Audition colors',ids:[first]},first,
            summary:'Cue '+cue+' · '+arcPalettes[palette]});
          if (followup) followup.checked = true;
          previewPlan(checked);
          if (plan===checked) {
            seekOutput(true,time);
            parked={ show:visible, time:at, frame, wallMusic };
          }
        }};
      },
    });
  };
  action('balance').onclick = () => {
    if (controller) return lightStatus('Finish or cancel the other draft first.',true);
    if (!plan && lines.value.trim()) return lightStatus('Preview or clear the current steps first.',true);
    const initial = plan, base = plan?.show ?? show, previous = lines.value;
    const selection = lightChoices[targets.selectedIndex]?.ids.map(i => i+1);
    if (!selection?.length) return lightStatus('Select a cue to measure.',true);
    const allowed = (key: string) => !!$('light-options').querySelector('input[value="'+key+'"]:checked');
    const current = () => {
      if (!dialog.open || plan !== initial || previous !== lines.value || controller)
        throw Error('The working draft changed. Close Balance cues and measure again.');
    };
    playing = sync = false;
    stamp = 0;
    transport();
    openCueBalance({
      base, original:show, selection, music, meters:meters(),
      ai: launcher ? { style:$<HTMLSelectElement>('light-style').value as ArcStyle,
        brief:lightWords.value.trim(), level:allowed('level'), palette:allowed('palette') } : undefined,
      validate(rows) {
        current();
        const edited = rows.filter(r => r.line), ids = edited.map(r => r.cue-1);
        const text = [previous.trimEnd(), ...edited.map(r => r.line)].filter(Boolean).join('\n');
        const checked = planSteps(pos,text);
        confirmBalance(base, checked.show, rows);
        return { show:checked.show, stage() {
          current();
          const summary = edited.map(r => 'Cue '+r.cue+' '+r.delta.toFixed(2)+' pt').join(' · ');
          setDraft(text,undefined,{ prompt:'', scope:{label:'Balanced cues',ids}, first:ids[0], summary });
          if (followup) followup.checked = true;
          previewPlan(checked);
        }};
      },
    });
  };
  lightWords.oninput = () => { lightTask?.abort(); lightStatus(''); };
  lightWords.onkeydown = e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void directLights(false);
    }
  };
  $('looks').querySelectorAll<HTMLButtonElement>('[data-look]').forEach(b =>
    b.onclick = () => directLights(false, b.dataset.look));
  action('light-review').onclick = () => area.scrollIntoView({ block: 'start' });
  action('light-revise').onclick = () => {
    const prior = lastLight;
    if (!prior) return;
    recall(drafts, future);
    selectLighting(prior.scope.ids[0], prior.scope);
    lightWords.value = prior.prompt;
    lightWords.focus();
    lightWords.select();
  };
  function refreshSet(index?: number) {
    const staged = plan?.show ?? show;
    const pending = !plan && !!lines.value.trim();
    const pieces = pending ? [] : staged.set ?? [];
    const n = index ?? setFocus(staged, lines.value);
    const p = pieces[n];
    piece.replaceChildren(
      new Option(pending ? 'Preview steps first' : pieces.length ? 'Choose a piece' : 'Empty set', '-1'),
      ...pieces.map((item, k) => new Option(k + 1 + ' · ' + item.name, String(k))),
    );
    piece.value = String(p ? n : -1);
    piece.disabled = !pieces.length;
    action('direct-edit').disabled = pending;
    if (launcher) action('direct-ai').disabled = !p;
    const numbers = (...values: number[]) => values.map(v => +v.toFixed(3)).join(' × ');
    $('geometry').textContent = p
      ? `${p.kind} · ${numbers(p.width, p.height, p.depth)} m (W × H × D)\n${p.fixtureId ? 'Fixture offset' : 'Center'} · ${numbers(p.x, p.y, p.z)} m (X × Y × Z)${p.hung ? ' · Attached lights ' + p.hung.length : ''}`
      : pending ? 'Preview your edited steps below to update the set.'
      : `Stage · ${numbers(staged.venue.width, staged.venue.height, staged.venue.depth)} m. Add a piece or select one to adjust.`;
    const starters = p
      ? [['Raise', 'Move it up another 0.5 m'], ['Resize', 'Make it 1 m wider'], ['Center', 'Center it'], ['Ground', 'Ground it'], ['Copy', 'Duplicate it then move it 2 m right']]
      : [['Truss', 'Add an 8 m truss'], ['Riser', 'Add a riser then resize it to 4 by 0.5 by 3 m'], ['Wall', 'Add a wall then align it to the back'], ['House', 'Add a house then fit it to the stage']];
    if (p?.hung) starters.unshift(['Detach', 'Detach all from it']);
    if (p && !p.fixtureId && staged.fixtures.length) {
      const members = new Set(p.hung);
      const used = new Set(pieces.flatMap((part) => part.hung ?? []));
      const lights = staged.fixtures.flatMap((f,i) => (p.hung ? members.has(f.id) : !used.has(f.id)) ? [i+1] : []);
      const scope = p.hung ? 'all' : 'fixtures ' + lights.slice(0, 6).join(',');
      if (lights.length) starters.unshift(
        [p.hung ? 'Space' : 'Hang', 'Hang ' + scope + ' on it with ' + Math.min(0.5, +(p.width * 0.1).toFixed(3)) + ' m inset and 0.5 m drop'],
      );
    }
    $('starts').replaceChildren(...starters.map(([label, prompt]) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = label;
      chip.title = prompt;
      chip.disabled = pending;
      chip.onclick = () => {
        cancelDirection();
        direction.value = prompt;
        direction.focus();
        direction.select();
      };
      return chip;
    }));
    direction.placeholder = p ? 'Move that piece up another 0.5 m' : 'Add an 8 m truss then move it up 50 cm';
  }
  function turn(message: string, error = false) {
    $('turn').textContent = message;
    $('turn').classList.toggle('sa-failed', error);
  }
  function cancelDirection() {
    controller?.abort();
    controller = undefined;
    turn('');
    if (launcher) action('direct-ai').innerHTML = icon('Sparkles') + 'Ask AI';
  }
  async function direct(ai: boolean) {
    if (controller) {
      cancelDirection();
      if (ai) return;
    }
    const prompt = direction.value.trim();
    if (!prompt) {
      direction.focus();
      return turn('Describe the edit or choose a suggestion above.', true);
    }
    if (/^(undo|redo)( (?:that|it|last edit))?$/i.test(prompt)) {
      const undo = /^undo/i.test(prompt);
      if (!(undo ? drafts : future).length) return turn('No more drafts in that direction.');
      direction.value = '';
      action(undo ? 'restore' : 'redo').click();
      return;
    }
    const base = plan?.show ?? show;
    const task = (controller = new AbortController());
    const wasDisabled = applyBtn.disabled;
    if (ai) {
      action('direct-ai').textContent = 'Stop drafting';
      applyBtn.disabled = true;
      task.signal.addEventListener('abort', () => { applyBtn.disabled = wasDisabled; }, { once: true });
      turn('Drafting with the selected model…');
    }
    try {
      const commands = ai ? await suggestSet(base, +piece.value, prompt, task.signal)
        : directSet(base, +piece.value, prompt);
      if (task.signal.aborted || !dialog.open) return;
      const text = [lines.value.trimEnd(), ...commands].filter(Boolean).join('\n');
      const result = planSteps(pos, text);
      setDraft(text, { prompt, index: +piece.value, ai });
      if (followup) followup.checked = true;
      previewPlan(result);
      direction.value = '';
      direction.focus({ preventScroll: true });
      lines.scrollTop = lines.scrollHeight;
      turn(`Previewing ${stepCount(commands.length, 'new step')}. Continue or review the draft.`);
    } catch (e) {
      if (task.signal.aborted) return;
      cancelDirection();
      turn(e instanceof Error ? e.message : 'Check your direction.', true);
    }
  }
  set.ontoggle = () => {
    if (controller) {
      if (set.open) update();
      else cancelDirection();
    }
    if (launcher) $('model').hidden = set.open;
    if (set.open) {
      refreshSet();
      stageView();
      direction.focus({ preventScroll: true });
    }
  };
  piece.onchange = () => {
    cancelDirection();
    refreshSet(+piece.value);
  };
  direction.oninput = cancelDirection;
  direction.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      action('direct-edit').click();
    }
  };
  action('direct-edit').onclick = () => direct(false);
  action('direct-review').onclick = () => area.scrollIntoView({ block: 'start' });
  if (launcher) action('direct-ai').onclick = () => direct(true);
  const file = $<HTMLInputElement>('file');
  action('open').onclick = () => {
    file.value = '';
    file.click();
  };
  file.onchange = async () => {
    const loaded = file.files?.[0];
    if (!loaded) return;
    if (/\.json$/i.test(loaded.name)) {
      await versions.receiveFile(loaded);
      return;
    }
    update();
    try {
      if (loaded.size > 24576) throw Error('Use a small text file with up to 24 steps.');
      const text = await loaded.text();
      if (!dialog.open || !file.isConnected || file.files?.[0] !== loaded) return;
      if (!text.trim() || text.includes('\0')) throw Error('Choose a saved steps file.');
      setDraft(text.trim());
      if (followup) followup.checked = true;
      previewPlan();
      if (plan && plan.steps.some(s => /^rescore\s/i.test(s.line))) {
        const notice = document.createElement('p');
        notice.className = 'sa-notice';
        notice.textContent = 'This steps file uses the current show and music. Check section timing and the stage preview before applying. Use a versions file to verify the original analysis.';
        area.querySelector('ol')?.before(notice);
      }
    } catch (e) {
      if (file.isConnected) warning(e instanceof Error ? e.message : 'The steps file could not be read.');
    }
  };
  action('clear').onclick = () => {
    setDraft('');
    reanchor(originalPosition);
    update();
    checkpoint();
    setExamples(true);
    lines.focus();
    if (followup) followup.checked = false;
  };
  action('backup').onclick = () => {
    try {
      download(show.name + '.show.json', serializeTourShow(show));
    } catch (e) {
      warning(e instanceof Error ? e.message : String(e));
    }
  };
  action('download').onclick = () =>
    download(show.name + '.steps.txt', lines.value, 'text/plain;charset=utf-8');
  action('recipes').onclick = () => setExamples(Boolean($('examples').hidden));
  action('before').onclick = () => display(false);
  action('after').onclick = () => display(true);
  action('play').onclick = () => {
    playing = !playing;
    sync = false;
    stamp = 0;
    transport();
  };
  if (frozen) action('sync').hidden = true;
  action('sync').onclick = () => {
    sync = !sync;
    playing = true;
    stamp = 0;
    transport();
  };
  pick.onchange = () => {
    const index = Number(pick.value);
    jump(index);
    refreshIndex(index);
    targetCue(index);
  };
  dialog.querySelectorAll<HTMLButtonElement>('[data-kind]').forEach((b, i) => (b.onclick = () => tab(i)));
  lines.onbeforeinput = () => { if (plan) saveDraft(); };
  lines.oninput = () => {
    lastRequest = undefined;
    lastLight = undefined;
    future.length = 0;
    historyButtons();
    update();
  };
  lines.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      previewPlan();
    }
  };
  review.onclick = () => previewPlan();
  applyBtn.onclick = () => {
    if (!plan || controller || applyBtn.disabled || !dialog.open) return;
    if (needsLightPreview()) {
      explanation.close();
      display(true, lastLight!.first);
      return;
    }
    try {
      const index = proposed ? current : cueAt(plan.show.cues, at);
      const indexLayer = index === plan.position.cue ? plan.position.layer : 0;
      const saved = apply(plan, { ...plan.position, cue: index, layer: indexLayer });
      if (saved) versions.discard();
      closePanel();
    } catch (e) {
      explanation.close();
      outputs.close();
      warning(e instanceof Error ? e.message : 'Could not apply changes.');
    }
  };
  if (launcher) {
    const ask = action('ask');
    brief.onkeydown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        ask.click();
      }
    };
    brief.oninput = () => {
      if (controller) update();
    };
    ask.onclick = async () => {
      if (controller) {
        update();
        return;
      }
      if (!brief.value.trim()) {
        brief.focus();
        return warning('Describe the changes first.');
      }
      clearPlan();
      const task = (controller = new AbortController());
      ask.textContent = 'Stop drafting';
      review.disabled = true;
      $('ready').textContent = 'Drafting with AI…';
      try {
        const text = await suggestPlan(
          brief.value,
          show,
          pos,
          followup.checked ? lines.value : '',
          task.signal,
        );
        if (task.signal.aborted || !dialog.open) return;
        controller = undefined;
        setDraft(text);
        followup.checked = true;
        previewPlan();
      } catch (e) {
        if (task.signal.aborted) return;
        update();
        warning(
          (e instanceof Error ? e.message : 'AI is unavailable.') + ' You can still edit the steps directly.',
        );
      }
    };
    followup.onchange = () => {
      if (controller) update();
    };
  }
  document.body.classList.add('sa-open');
  display(false, pos.cue);
  tab(0);
  transport();
  clearPlan();
  refreshLighting();
  if (!dialog.open) dialog.showModal();
  lightWords.focus({ preventScroll: true });
  if (explainAt !== undefined) inspect(explainAt,inspectSelection);
  if (incomingStep) {
    // Leave recovery intact until the operator asks for a preview.
    append(incomingStep);
    lines.select();
  }
  if (outputGuide) void versions.ready.then(() => {
    // Do not replace a recovered tab or input entered while the shelf loaded.
    if (!lines.isConnected || !dialog.open || !$('recovery').hidden || lines.value || plan ||
      controller || lightWords.value || direction.value || brief?.value) return;
    lines.value = 'cue 7 pixels strip-rim orbit ember level 82 speed 92\ncue 7 layer 4 level 24%';
    previewPlan();
    if (!plan) return;
    outputs.guide();
  });
  return (now: number, track: number): Preview => {
    if (sync) at = clamp(track * visible.duration, 0, visible.duration - 0.00001);
    else if (playing && stamp) {
      const index = cueAt(visible.cues, at);
      const end = visible.cues[index + 1]?.time ?? visible.duration;
      at += Math.max(0, Math.min(0.1, (now - stamp) / 1000));
      if (at >= end) at = visible.cues[index].time;
    }
    stamp = now;
    const index = cueAt(visible.cues, at);
    refreshIndex(index);
    if (now - lastTime > 50) {
      lastTime = now;
      outputs.cursor(at);
      const cue = visible.cues[index];
      scrub.value = String(
        (at - cue.time) / ((visible.cues[index + 1]?.time ?? visible.duration) - cue.time),
      );
      scrub.style.setProperty('--pct', Number(scrub.value) * 100 + '%');
      scrub.setAttribute('aria-valuetext', clock(at, true));
      $('time').textContent = clock(at, true);
      const needle = $('ribbon').querySelector('i')!;
      needle.style.left = Number(scrub.value) * 100 + '%';
    }
    const inspected = explanation.selected();
    if (playing || sync || parked?.time !== at || parked.show !== visible) parked = undefined;
    return {
      show: visible,
      at,
      index,
      camera: camera.value,
      fixture: inspected ? inspected.fixture-1 : (previewWallShot || plan?.steps.at(-1)?.sectionWall || /^wall\s/i.test(plan?.steps.at(-1)?.line ?? '')) ? -1 :
        proposed ? plan!.position.fixture : pos.fixture,
      inspectedCell: inspected?.cell,
      inspectedFrame: inspected && !playing ? explanation.frame(visible,at) : parked?.frame,
      music: inspected ? undefined : parked?.wallMusic,
      running: playing,
      executor,
      executorStep,
      replayTake: requestedSlot === -1,
      previewHeads: inspected ? undefined : outputs.isolation(),
    };
  };
}
