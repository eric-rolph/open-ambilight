import { cadStageControls } from './cadStagePanel';

export function auditionControls(scoreChoice: string, practice = false) {
  return `<details id="mi-audition" ${practice ? 'open' : 'hidden'}>
      <summary id="mi-impact"></summary>
      <div class="mi-rehearse">
        <select id="mi-cue" aria-label="Affected cue or playback"></select>
        <input type="range" min="0" max="1000" value="${practice ? 0 : 350}" id="mi-age" aria-label="Cue progress">
        <output id="mi-seconds" for="mi-age"></output>
      </div>
      <div class="mi-review-clock">
        <div id="mi-transport" hidden>
          <button type="button" id="mi-start" class="box">Cue start</button>
          <button type="button" id="mi-play" aria-pressed="false">Play cue</button>
          <button type="button" id="mi-step" title="Advance both views 25 ms" class="box">+25 ms</button>
        </div>
        <button id="mi-history" hidden type="button" class="box" aria-pressed="false" title="Rebuild both rigs from the start of the show on each seek. This takes longer.">Replay from show start</button>
        <div id="mi-loop" hidden></div>
        <span id="mi-signal"></span>
      </div>
      <label id="mi-simulate" hidden><input type="checkbox" id="mi-virtual"> Rehearse replacement fixtures virtually. Previews and DMX differences reflect the simulation. Apply keeps replacements muted.</label>
      <label id="mi-simulate-add" hidden><input id="mi-virtual-add" type="checkbox"> Include new units in the virtual preview and DMX comparison. Apply keeps them muted.</label>
      <p id="mi-highlight" role="status"></p>
      ${cadStageControls}
      <div id="mi-plots" class="mi-pair">
        <figure><figcaption>Studio</figcaption><canvas id="mi-before" aria-label="Current cue"></canvas></figure>
        <figure><figcaption id="mi-proposed-label">Proposed</figcaption><canvas id="mi-after" aria-label="Revised cue"></canvas></figure>
      </div>
      <p id="mi-delta"></p>
      <details id="mi-beam" hidden></details>
      <details id="mi-channels"></details>
      <div id="mi-dependencies" hidden></div>
      ${scoreChoice}
      <p id="mi-reference"></p>
      <small id="mi-caption"></small>
      <small id="mi-plot-note">Plots show the brightest cell and beam axis inside the venue. Verify focus and obstructions on site.</small>
    </details>`;
}
