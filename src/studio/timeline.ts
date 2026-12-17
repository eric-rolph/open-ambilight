import { projectWall } from './projectWall';
import { looks } from '../walls/scoreData';
import { cueDuration } from './transition';
import { gradientOf, swatches } from './arcGraph';
import { arcPalettes } from './arcLook';
import { byId, btn, clock, esc, icon, range, pad } from './ui';
import type { StudioAudio } from './audio';
import type { Show } from './model';
import { beatTicks, songGrid } from './songTiming';
import type { AudioAnalysisFrame } from '../types';
const inks = ['#b596ff', '#69aaff', '#53d8cb', '#ff80b1', '#b28eff', '#f5ae65', '#66caff'];
export function controls(audio: StudioAudio, s: Show, follow: boolean, mtc = '', title = audio.title) {
  const play = mtc
    ? btn(mtc.startsWith('LTC') ? 'ltc' : 'midi', null, mtc, 'Manage timecode', 'box active', 'id="mtc"')
    : btn(
        'play',
        audio.playing ? 'Pause' : 'Play',
        '',
        audio.playing ? 'Pause (Space)' : 'Play (Space)',
        'primary',
        'id="play"',
      );

  const source = mtc && audio.seekable ? 'Timecode only' : title;
  const label = source === 'Nightfall · Showcase'
    ? '<span><span class="showcase-song">Nightfall · </span>Showcase</span>'
    : '<span>' + esc(source) + '</span>';
  return `<div class="source"><button type="button" data-act="source" class="audio" title="${esc(source)} · Choose audio source or demo show" aria-label="Choose audio source" aria-haspopup="dialog">${icon('AudioLines')}${label}</button>
    ${btn('muteAudio', audio.muted ? 'VolumeX' : 'Volume2', '', audio.muted ? 'Enable monitor audio' : 'Mute monitor audio', '', audio.seekable && (!audio.silentClock || audio.streaming) && !mtc ? '' : 'disabled')}</div>
    <div class="row transport">
    ${btn('back', 'SkipBack', '', 'Previous cue (Left)')}${play}
    ${btn('next', 'SkipForward', '', 'Next cue (Right)')}${mtc ? '' : btn('loop', 'Repeat2', '', 'Loop', audio.loop ? 'active' : '')}
    </div>
    <button type="button" data-act="sync" class="time show-clock" title="Timecode Studio · Y" aria-label="Timecode Studio"><b id="time">00:00.00</b><small> / ${clock(s.duration)}</small>${s.timecode ? '<span id="sync-clock"></span>' : ''}</button>
    <div class="row tempo">${btn('tempo', null, Math.round(audio.bpm || s.bpm) + ' BPM', 'Edit tempo', '', 'id="bpm"')}${btn('tap', null, 'Tap', 'Tap tempo (T)', 'box')}</div>
    ${btn('follow', follow ? 'ListMusic' : 'CircleStop', follow ? 'Follow' : 'Hold', follow ? 'Follow track cues. Click to hold this cue.' : 'Manual cue. Click to follow track.', 'mode ' + (follow ? 'active' : ''))}
    ${btn('arc', 'ChartSpline', 'Song arc', 'Edit Song arc · A', 'box arc-open-button')}
    <div class="master">${icon('Sun')}${range('master', s.master, 'Master')}</div>`;
}
export function timeline(s: Show, index: number, audio?: StudioAudio) {
  const duration = s.duration;
  const grid = songGrid(s, audio);
  const gridHint = `Beat grid · ${Number((60 / grid.step).toFixed(2))} BPM · ${Math.round(grid.offset * 1000)} ms pickup · Shift-drag a cue edge to snap`;
  const step =
    [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200].find((v) => duration / v < 10) ??
    7200;
  const ticks = Array.from(
    { length: Math.ceil(duration / step) },
    (_, i) => `<span style="left:${(i * step * 100) / duration}%">${clock(i * step)}</span>`,
  ).join('');
  const compact = s.cues.length > 24;
  const currentCue = compact
    ? `<button type="button" data-act="cues" class="cue-now" aria-label="Open cue list" title="Open cue list">${icon('ListVideo')}<span id="cue-now">${pad(s.cues[index].callNumber ?? index + 1)} · ${esc(s.cues[index].name)}</span></button>`
    : btn('cues', 'ListVideo', 'Cues', 'Open cue list');
  const clips = s.cues
    .map((c, i) => {
      const end = s.cues[i + 1]?.time ?? duration;
      const scored = c.arc || c.layers.some((l) => l.keepColor);
      const palette = scored ? gradientOf(c) : '';
      const ink = compact ? swatches(c)[1] : inks[i % inks.length];
      const transitionTime = cueDuration(c);
      const timingHint = c.transition?.parts ? ' · ' + c.transition.parts.length + ' timed parts · I' : ' · Split timing · I';
      return `<button class="clip ${index === i ? 'selected' : ''}" data-cue="${i}" data-act="cue:${i}" style="--ink:${ink};${palette ? '--arc-stripe:' + palette + ';' : ''}width:${((end - c.time) * 100) / duration}%" title="${esc(c.name)} · ${clock(c.time)}${c.arc ? ' · ' + arcPalettes[c.arc.palette] : ''}${transitionTime && c.transition ? timingHint : ''}">${transitionTime && c.transition ? `<em class="tm-ribbon" style="width:${Math.min(100, (transitionTime * 100) / (end - c.time))}%"></em>` : ''}${i ? `<i data-trim="${i}" title="Drag to retime · Shift snaps to beats"></i>` : ''}<span>${pad(c.callNumber ?? i + 1)}</span> ${esc(c.name)}</button>`;
    })
    .join('');
  const fx = s.effects
    ?.map(
      (c, i) =>
        `<i title="FX ${i + 1} · ${esc(c.name)} · ${clock(c.start, true)}" style="left:${(100 * c.start) / duration}%;width:${(100 * c.duration) / duration}%;background:${c.color};opacity:${c.enabled ? 1 : 0.25};bottom:${(i % 2) * 3}px"></i>`,
    )
    .join('');
  const wall = projectWall(s);
  const label = s.wallScore ? (wall ? 'Wall · '+wall.scenes.length : 'Wall offline') : 'Wall';
  const ribbon = wall ? '<div class="wall-ribbon">'+wall.scenes.map((c,i)=>
    '<button type="button" data-act="wallTrack:'+i+'" title="'+esc(clock(c.time,true)+' · '+c.name+' · '+looks[c.look]+(c.pinned?' · Pinned':''))+
    '" aria-label="Edit wall shot '+(i+1)+'" style="width:'+100*((wall.scenes[i+1]?.time ?? duration)-c.time)/duration+'%;--ink:'+c.ink+';--flare:'+c.flare+'"><span>'+
    (c.pinned ? '◆ ' : '')+esc(c.name)+'</span></button>').join('')+'</div>' : '';
  return `<div class="tracks">
    <div class="row">${currentCue}${btn('addCue', 'Plus', '', 'Record cue here')}</div>
    <div class="row ly-audio">${btn('source', 'AudioWaveform', 'Audio', 'Select audio source')}${btn('lyrics','ListMusic','Lyrics','Edit lyric timing and accents (V)','ly-shortcut')}${btn('loadAudio', 'FileMusic', '', 'Load audio file')}</div>${btn('fx', 'Waves', 'FX' + (s.effects?.length ? ' · ' + s.effects.length : ''), 'Effects timeline (E)', 'fx-track')}${btn('wallTrack','Clapperboard', label, 'Edit the video wall track',wall ? 'wt-open saved' : 'wt-open')}</div>
    <div id="lanes"><div id="ruler" style="--step:${(step * 25) / duration}%">${ticks}${s.timecode?.markers.map((m) => `<i class="sync-flag" style="left:${(m.at * 100) / duration}%;border-top-color:${m.color}" title="${esc(m.name)}"></i>`).join('') ?? ''}${fx ? `<div class="fx-stripe">${fx}</div>` : ''}</div><div class="clips${compact ? ' compact-cues' : ''}">${clips}</div>
    ${ribbon}<canvas id="wave" aria-label="Music waveform, drag to seek" title="${gridHint}" data-duration="${duration}" data-offset="${grid.offset}" data-step="${grid.step}"></canvas><div id="head"></div></div>`;
}
export class Wave {
  private live = new Float32Array(512);
  private lastMs = 0;
  private data?: Float32Array;
  private surface?: HTMLCanvasElement;
  draw(audio: StudioAudio, a: AudioAnalysisFrame, ms: number) {
    const canvas = byId<HTMLCanvasElement>('wave');
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const resize = canvas.width !== 2 * w || canvas.height !== 2 * h;
    const live = !audio.peaks.length;
    if (!resize && this.surface === canvas && (live ? ms - this.lastMs < 60 : this.data === audio.peaks))
      return;
    this.surface = canvas;
    if (resize) {
      canvas.width = 2 * w;
      canvas.height = 2 * h;
    }
    if (live) {
      this.live.copyWithin(0, 1);
      this.live[511] = a.overall;
    }
    this.lastMs = ms;
    this.data = audio.peaks;
    const peaks = live ? this.live : audio.peaks,
      g = canvas.getContext('2d')!;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.clearRect(0, 0, w, h);
    const n = Math.floor(w / 2.4);
    const gradient = g.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, '#7558ad');
    gradient.addColorStop(0.5, '#c3a6ff');
    gradient.addColorStop(1, '#674ca4');
    g.fillStyle = gradient;
    for (let i = 0; i < n; i++) {
      const start = Math.floor((i * peaks.length) / n);
      const end = Math.max(start + 1, Math.floor(((i + 1) * peaks.length) / n));
      let peak = 0,
        squares = 0;
      for (let j = start; j < end; j++) {
        peak = Math.max(peak, peaks[j]);
        squares += peaks[j] ** 2;
      }
      const y = Math.max(1, (peak * 0.57 + Math.sqrt(squares / (end - start)) * 0.43) * h * 0.92);
      g.fillRect((w * i) / n, (h - y) * 0.5, 1.65, y);
    }
    // The rolling live window has no fixed origin. Its current right edge
    // represents "now", independent of the saved song's duration.
    if (live || !canvas.dataset.step) return;
    const grid = { offset: Number(canvas.dataset.offset), step: Number(canvas.dataset.step) };
    for (const { x, major } of beatTicks(grid, Number(canvas.dataset.duration), w)) {
      const length = major ? 7 : 3;
      g.fillStyle = major ? '#94e5ce' : '#93a6c9';
      g.fillRect(Math.round(2 * x) / 2, h - length, major ? 1.5 : 1, length);
    }
  }
}
