import { channelPanel } from './cadChannelPanel';
import { callLabel } from './callNumbers';
import type { FrameChannelRequest, FrameChannelResult } from './frameChannelSample';
import { clock, esc, icon } from './ui';
import './frameChannels.css';

type Review = FrameChannelRequest & { beforeName: string; afterName: string };
function stamp(time: number) {
  const ms = Math.round(time * 1000);
  return clock(ms / 1000) + '.' + String(ms % 1000).padStart(3, '0');
}

export function openFrameChannels({ beforeName, afterName, ...request }: Review) {
  const { before, after, playback, time } = request;
  const view = document.createElement('dialog');
  view.className = 'frame-channels';
  view.setAttribute('aria-labelledby', 'fc-title');
  view.innerHTML = `
    <header>
      <h2 id="fc-title">Inspect DMX</h2>
      <span>${stamp(time)}</span>
      <button type="button" id="fc-close" aria-label="Back to comparison" title="Back to comparison">${icon('X')}</button>
    </header>
    <section>
      <div class="fc-sides"><b>A &nbsp;${esc(beforeName)}</b><b>B &nbsp;${esc(afterName)}</b></div>
      <p>${
        playback
          ? 'Player replay from ' +
            stamp(playback.start) +
            ' · ' +
            playback.frames.toLocaleString() +
            ' frames at ' +
            playback.rate +
            ' Hz' +
            (playback.beforeTake || playback.afterTake ? ' · Includes recorded actions' : '')
          : 'Cue stack · Direct seek with fades and tracking · Excludes recorded actions and motor history'
      }</p>
      <details id="fc-channels"></details>
      <small>Simulated DMX values use the programmed motor targets. Stage previews can include simulated aim and video. No equipment output.</small>
    </section>`;
  let worker: Worker | undefined;
  const host = view.querySelector<HTMLDetailsElement>('#fc-channels')!;
  const panel = channelPanel(host, inspect, () => {}, 'fc');
  host.querySelector('summary')!.hidden = true;
  function stop() {
    worker?.terminate();
    worker = undefined;
  }
  function fail(text: string) {
    stop();
    panel.clear(text);
  }
  function inspect() {
    if (!view.open) return;
    stop();
    panel.clear('Comparing encoded channels…');
    try {
      const job = new Worker(new URL('./frameChannels.worker.ts', import.meta.url), { type: 'module' });
      worker = job;
      job.onmessage = ({ data }: MessageEvent<FrameChannelResult>) => {
        if (job !== worker || !view.open) return;
        if ('error' in data) return fail(data.error);
        if ('done' in data) {
          panel.clear(
            'Replaying ' + data.done.toLocaleString() + ' of ' + data.total.toLocaleString() + ' frames…',
          );
          return;
        }
        stop();
        const { beforeIndex, afterIndex, packet, signal } = data.sample;
        const cue = after.cues[afterIndex];
        const history = playback
          ? 'Playback from ' +
            stamp(playback.start) +
            ' · ' +
            playback.frames +
            ' frames at ' +
            playback.rate +
            ' Hz'
          : 'Cue stack';
        panel.show({
          before,
          after,
          packet,
          beforeIndex,
          age: packet.at - cue.time,
          sides: { before: beforeName, after: afterName },
          row: { index: afterIndex, name: 'Cue ' + callLabel(cue, afterIndex) + ' · ' + cue.name },
          proposal:
            beforeName +
            ' cue ' +
            callLabel(before.cues[beforeIndex], beforeIndex) +
            ' → ' +
            afterName +
            ' cue ' +
            callLabel(cue, afterIndex) +
            ' · ' +
            signal +
            ' · ' +
            history,
        });
      };
      job.onmessageerror = job.onerror = () => {
        if (job === worker) fail('Could not run DMX comparison. Return to the frame and try again.');
      };
      job.postMessage(request);
    } catch {
      fail('Could not start the DMX comparison worker.');
    }
  }
  view.querySelector<HTMLButtonElement>('#fc-close')!.onclick = () => view.close();
  view.onkeydown = (event) => event.stopPropagation();
  view.onclose = () => {
    stop();
    panel.clear();
    view.remove();
  };
  document.body.append(view);
  view.showModal();
  host.open = true;
}
