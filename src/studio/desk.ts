import { cueDuration } from './transition';
import type { SetRun } from './setRun';
import type { CueStack } from './cueStack';
import type { AudioAnalysisFrame } from '../types';
import { triggerLabel, type Cue, type Show } from './model';
import { clock, pad } from './ui';

export const launchModes = { now: 'Immediate', beat: 'Next beat', bar: 'Next bar' };
export type Launch = keyof typeof launchModes;
export function launchDelay(launch: Launch, a: AudioAnalysisFrame, bpm: number) {
  if (launch === 'now') return 0;
  const span = launch === 'bar' ? 4 : 1;
  const within = (launch === 'bar' ? (a.barBeat ?? 0) : 0) + (a.beatPhase ?? 0);
  return (Math.max(0, span - within) * 60000) / Math.max(40, bpm || 120);
}

function stackCountdown(stack: CueStack, next: Cue) {
  if (!stack.automatic) return 'Manual GO';
  const label = triggerLabel(next.trigger);
  if (next.trigger?.kind === 'hit') return label + ' · ' + Math.round(stack.signalLevel * 100) + '% input';
  const left = stack.remaining;
  if (left === null) return label;
  const countdown = left < 60 ? (Math.ceil(left * 100) / 100).toFixed(2) + ' s' : clock(Math.ceil(left));
  return label + ' · ' + countdown + ' left';
}

// The second display never opens a device or runs its own clock. The primary desk pushes
// plain text and progress to it, so show files cannot inject operator-window markup.
export class CueMonitor {
  private window: Window | null = null;
  private last = 0;
  open() {
    if (this.window && !this.window.closed) {
      this.window.focus();
      return;
    }
    const w = window.open('', '_blank', 'popup,width=940,height=610');
    if (!w) throw Error('Allow a second window for the cue monitor.');
    this.window = w;
    w.document.title = 'Open Ambilight · Cue monitor';
    w.document.head.insertAdjacentHTML(
      'beforeend',
      `<style>
      *{box-sizing:border-box}body{margin:0;background:#101117;color:#f6f7fe;font:500 clamp(16px,2.3vw,32px) system-ui;display:grid;gap:4vh;padding:5vw;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
      header,footer{display:flex;align-items:baseline;justify-content:space-between;gap:1vh 2vw;color:#abaebd;flex-wrap:wrap}
      #clock{color:#fff;font-size:1.5em}h1,h2,p{margin:.14em 0}
      h1{font-size:2.75em;line-height:1.1}h2{font-size:1.6em}
      #notes{font-size:1.32em;color:#d5d8e9;white-space:pre-wrap;margin:2vh 0}
      #state{color:#bca4ff}#nextNotes{color:#bbc0d5;white-space:pre-wrap}
      #standby{font-weight:700;color:#a9e0d4}#until{color:#e2e4f6}
      body[data-paused] #state,body[data-paused] #standby{color:#f7cb83}
      body[data-paused] #fill{background:#f7cb83}
      @media(max-height:640px){body{gap:3vh;padding:3vw}h1{font-size:2.4em}#notes{font-size:1.15em}}
      #progress{height:7px;background:#30303b}#fill{height:100%;background:#ab9afe}
      #black{background:#742332;border-radius:6px;padding:.2em .6em;font-weight:bold}
    </style>`,
    );
    w.document.body.innerHTML = `<header><span id="show"></span><b id="black" hidden>Blackout</b><span id="clock"></span></header>
    <section><span id="state"></span><h1 id="cue"></h1><p id="notes"></p></section><div id="progress"><div id="fill"></div></div>
    <section><footer><span id="standby">Next cue</span><span id="until"></span></footer><h2 id="next"></h2><p id="nextNotes"></p></section>`;
  }
  update(
    now: number,
    s: Show,
    i: number,
    t: number,
    follow: boolean,
    black: boolean,
    queued?: number,
    externalClock = '',
    run?: SetRun,
    stack?: CueStack,
  ) {
    const w = this.window;
    if (!w || w.closed || now - this.last < 55) return;
    this.last = now;
    try {
      const doc = w.document;
      const label = (key: string, value: string) => {
        const el = doc.getElementById(key)!;
        if (el.textContent !== value) el.textContent = value;
      };
      const index = stack?.current ?? i,
        c = s.cues[index],
        j = stack?.next ?? queued ?? index + 1,
        n = s.cues[j]; // Stack uses -1 for the end. Never wrap to the final cue.
      const nextSong = n ? undefined : run?.nextItem;
      doc.body.toggleAttribute('data-paused', !!stack?.paused);
      label(
        'show',
        run ? pad(run.index + 1) + ' / ' + pad(run.list.items.length) + '  ·  ' + run.item.name : s.name,
      );
      label('clock', clock(stack?.time ?? t, true));
      label('cue', pad(c.callNumber ?? index + 1) + '  ' + c.name);
      label('notes', [run?.item.notes, c.notes].filter(Boolean).join('\n'));
      let progress = 1;
      if (stack) {
        const phase = stack.paused || stack.remaining === null ? stack.status : clock(stack.age, true);
        const fade = stack.mix < 1 ? ' · Fade ' + Math.floor(stack.mix * 100) + '%' : '';
        label(
          'state',
          'Program · Live stack · ' + phase + ' · ' + Math.round(stack.rate * 100) + '% rate' + fade,
        );
        label(
          'standby',
          n
            ? 'Standby · ' + (stack.automatic ? 'Auto' : 'GO') + ' ' + pad(n.callNumber ?? j + 1)
            : run
              ? 'Standby song'
              : 'Stack complete',
        );
        label('until', n ? stackCountdown(stack, n) : nextSong ? 'Manual GO' : '');
        progress = stack.automatic ? stack.progress : stack.mix;
      } else {
        label(
          'state',
          (externalClock?.startsWith('MSC ') ? externalClock : follow ? externalClock || 'Following track' : 'Manual hold') +
            ' · ' +
            cueDuration(c).toFixed(2) +
            ' s fade',
        );
        label('standby', n || !run ? 'Next cue' : 'Standby song');
        const handoff =
          nextSong &&
          run &&
          (externalClock
            ? 'MIDI hold'
            : run.transition === 'Auto next' && (!follow || black || document.hidden)
              ? 'Manual GO'
              : run.transition);
        label(
          'until',
          queued != null
            ? 'Queued'
            : n && follow
              ? clock(Math.max(0, n.time - t))
              : handoff
                ? handoff +
                  (handoff === 'Auto next' ? ' · ' + clock(Math.ceil(Math.max(0, s.duration - t))) : '')
                : '',
        );
        if (follow) progress = Math.min(1, Math.max(0, (t - c.time) / ((n?.time ?? s.duration) - c.time)));
      }
      label(
        'next',
        n
          ? pad(n.callNumber ?? j + 1) + '  ' + n.name
          : nextSong
            ? pad(run!.standby + 1) + '  ' + nextSong.name
            : run
              ? 'End of set'
              : stack
                ? 'End of stack'
                : 'End of cue list',
      );
      label('nextNotes', n?.notes ?? (nextSong ? nextSong.notes : ''));
      doc.getElementById('black')!.hidden = !black;
      doc.getElementById('fill')!.style.width = progress * 100 + '%';
    } catch {
      this.window = null;
    }
  }
  close() {
    this.window?.close();
    this.window = null;
  }
}
