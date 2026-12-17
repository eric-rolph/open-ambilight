import { openEdit } from '../../walls/playback';
import { clubEdit } from '../../walls/director';
import { arrange, type Score } from '../../walls/score';
import type { Stage } from '../stage';
import { icon, byId, range, select, field, btn, esc, toast, download } from '../ui';
import { modes, remember, statistics, defaults } from './quality';

export class PreviewPanel {
  hasWall = () => false;
  canEditWall = () => false;
  pixelCues = () => 0;
  savedCuts = () => 0;
  clearPreview() {
    this.editRevision++;
    this.wallEdit = undefined;
    this.editTitle = '';
    this.cancel('Test stopped because the wall edit changed.');
    this.invalidate();
  }
  wallEdit?: Score;
  private editRevision = 0;
  private editTitle = '';
  private chooseWall(edit?: Score, title = '') {
    this.editRevision++;
    this.wallEdit = edit;
    this.editTitle = title;
    if (this.wall === 'off') this.wall = 'steady';
    this.cancel('Test stopped because the wall edit changed.');
    this.content();
    this.invalidate();
  }
  private scenic(): Score {
    return { format: 'open-ambilight/walls-1', scenes: arrange('scenic'), mesh: false, mask: 0, mix: 0 };
  }
  private club() {
    this.chooseWall(
      { format: 'open-ambilight/walls-1', scenes: clubEdit(), mesh: false, mask: 0, mix: 0 },
      'Club',
    );
  }
  wall = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'steady' : 'full';
  private panel = document.createElement('section');
  private run?: {
    start: number;
    prev: number;
    intervals: number[];
    signature: string;
    total: number;
    warm: number;
    quality: string;
    scales: Set<string>;
  };
  private result?: ReturnType<typeof statistics> & {
    renderer: string;
    profile: string;
    frameSizes: string[];
    scene: string;
    viewport: string;
  };
  private lastStamp = 0;
  private fpsText = '…';
  constructor(
    private stage: Stage,
    private invalidate: () => void,
  ) {
    this.stage.fog = !!this.stage.gpu.settings.haze;
    const cut = new URLSearchParams(location.search).get('cut');
    if (cut === 'scenic') {
      this.wallEdit = this.scenic();
      this.editTitle = 'Scenery';
    } else if (cut === 'club') {
      this.wallEdit = { format: 'open-ambilight/walls-1', scenes: clubEdit(), mesh: false, mask: 0, mix: 0 };
      this.editTitle = 'Club';
    }
    this.panel.id = 'render-options';
    this.panel.hidden = true;
    this.panel.setAttribute('aria-label', 'Preview rendering');
    byId('stage').append(this.panel);
    document.addEventListener('pointerdown', (e) => {
      if (
        !this.panel.hidden &&
        e.target instanceof Element &&
        !e.target.closest('#render-options,[data-act="graphics"]')
      )
        this.close();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.cancel('Test stopped. Keep Studio in the foreground.');
    });
  }
  button() {
    return `<button data-act="graphics" class="graphics" aria-label="Preview rendering and performance" title="Preview rendering and performance" aria-expanded="${!this.panel.hidden}">${icon('Gauge', 15)}<span id="gpu-label">${this.mode()}</span><span id="fps">${this.fpsText}</span></button>`;
  }
  private mode() {
    const g = this.stage.gpu;
    return g.active
      ? g.settings.quality === 'auto'
        ? 'GPU Auto'
        : 'GPU ' + modes[g.settings.quality]
      : '2D';
  }
  private content() {
    const g = this.stage.gpu,
      v = g.settings;
    const stats = this.result;
    this.panel.innerHTML = `<div class="bar"><h2>${icon('Aperture')}Rendering</h2>${btn('graphics', 'X', '', 'Close rendering panel')}</div>
      <div class="options-body">
      ${
        stats
          ? `<div class="test-values">
        <b>${stats.fps.toFixed(1)} fps</b><span>${stats.p95.toFixed(1)} ms p95</span>
        <small>${esc(stats.scene)}<br>Over 20 ms · ${stats.late} of ${stats.frames} · ${stats.frameSizes.length === 1 ? esc(stats.renderer.split(' · ').slice(0, 2).join(' · ')) : 'Mixed quality'}</small>
        ${btn('benchSave', 'Download', 'Save result', 'Download performance result', 'text')}
      </div>`
          : ''
      }
      ${field('Preview quality', select('preview.quality', modes, v.quality, 'Preview quality'))}
      ${
        this.hasWall()
          ? field(
              this.savedCuts() ? 'Project wall' : 'Demo wall',
              select(
                'preview.wall',
                {
                  full: 'Visuals + wall flashes',
                  steady: 'Visuals only',
                  off: 'Fixture view',
                },
                this.wall,
                'Demo wall',
              ),
            ) +
            '<small><a href="./walls.html?view=stage&amp;panel=looks" target="_blank" rel="noopener">Direct video and lasers in Wall Studio ↗</a></small>'
          : ''
      }
      ${
        this.canEditWall()
          ? `${this.pixelCues() ? '<small>Programmed matrix cues take priority over video edits. Choose Assistant → Pixel design → Use layers to restore the video on selected cues.</small>' : ''}
        <div class="wall-edits" role="group" aria-label="Nightfall wall edit">
        <button class="box" id="wall-clear" type="button" aria-pressed="${!this.wallEdit}">${this.savedCuts() ? 'Saved track' : 'Patterns'}</button>
        <button class="box" id="wall-scenic" type="button" aria-pressed="${!!this.wallEdit && this.editTitle === 'Scenery'}">Scenery</button>
        <button class="box" id="wall-club" type="button" aria-pressed="${!!this.wallEdit && this.editTitle === 'Club'}">Club cut</button>
        <button class="box" id="wall-open" type="button">Open edit</button>
        <input type="file" accept=".edl,.json" hidden id="wall-file">
      </div>
      <small id="wall-summary">${
        this.wallEdit
          ? this.editTitle +
            ' · ' +
            this.wallEdit.scenes.length +
            ' cuts · Preview only' +
            (this.wallEdit.scenes.some((c) => c.slot) ? '. Offline media slots use their generator.' : '')
          : this.savedCuts() ? this.savedCuts()+' shots saved in this show.' : 'Preview a Nightfall wall score or 30 fps cut list. Patterns active.'
      }</small>`
          : ''
      }
      ${this.hasWall() ? btn('wallTrack','Clapperboard',this.canEditWall() && this.wallEdit ? 'Review & save this preview' : 'Edit wall track', 'Edit the video wall track','box') : ''}
      <small id="gpu-status">${esc(g.details)}</small>
      <div class="preview-controls" ${!g.active ? 'hidden' : ''}>
        ${range('preview.room', v.room, 'Venue ambient light')}
        ${range('preview.exposure', v.exposure, 'Exposure', 2, ' EV', -2, 0.05)}
        ${range('preview.haze', this.stage.fog ? v.haze : 0, 'Haze density')}
        ${range('preview.bloom', v.bloom, 'Bloom')}
        ${range('preview.reflection', v.reflection, 'Floor reflections')}
      </div>
      <small id="gpu-tip"></small>
      <div class="row">${btn('bench', 'Activity', this.run ? 'Cancel test' : 'Test 10 seconds', 'Test preview frame rate', 'box')}${btn('previewReset', 'RotateCcw', 'Reset', 'Restore preview defaults', 'text')}</div>
      </div>`;
    const file = this.panel.querySelector<HTMLInputElement>('#wall-file');
    if (file) {
      byId('wall-scenic').onclick = () => this.chooseWall(this.scenic(), 'Scenery');
      byId('wall-club').onclick = () => this.club();
      byId('wall-open').onclick = () => file.click();
      byId('wall-clear').onclick = () => this.chooseWall();
      file.onchange = async () => {
        const chosen = file.files?.[0];
        file.value = '';
        if (!chosen) return;
        const version = ++this.editRevision;
        try {
          const edit = await openEdit(chosen);
          if (version === this.editRevision && this.canEditWall())
            this.chooseWall(edit, chosen.name.toLowerCase().endsWith('.edl') ? 'EDL' : 'Wall score');
        } catch {
          toast('Choose a Nightfall wall score or a compatible 30 fps EDL.');
        }
      };
    }
    this.sync();
  }
  sync() {
    const g = this.stage.gpu;
    const label = byId('gpu-label');
    if (label && label.textContent !== this.mode()) label.textContent = this.mode();
    if (this.panel.hidden) return;
    byId('gpu-status').textContent = g.details;
    this.panel.querySelector<HTMLElement>('.preview-controls')!.hidden = !g.active;
    const info = byId('gpu-tip');
    if (!g.active)
      info.textContent = g.details.startsWith('Strip')
        ? 'The strip magnifier uses 2D. GPU settings apply to the venue view.'
        : g.settings.quality === 'canvas'
          ? '2D compatibility preview.'
          : 'Using the 2D fallback. Reset to retry WebGL.';
    else if (g.details.includes('Performance'))
      info.textContent = 'Ray-traced beams. Floor reflections are disabled for performance.';
    else
      info.textContent =
        g.settings.quality === 'auto'
          ? 'Adapts resolution and ray sampling to target 60 fps. These controls affect preview only.'
          : 'Fixed quality. These controls affect preview only.';
    const reflect = this.panel.querySelector<HTMLInputElement>('[data-key="preview.reflection"]')!;
    reflect.disabled = g.details.includes('Performance');
  }
  close() {
    if (this.panel.hidden) return false;
    this.panel.hidden = true;
    document.querySelector('[data-act="graphics"]')?.setAttribute('aria-expanded', 'false');
    return true;
  }
  toggle() {
    if (this.close()) return;
    this.panel.hidden = false;
    document.querySelector('[data-act="graphics"]')?.setAttribute('aria-expanded', 'true');
    this.content();
    this.panel.scrollTop = 0;
  }
  change(key: string, value: number | string, final: boolean) {
    if (key === 'wall' && typeof value === 'string' && ['full', 'off', 'steady'].includes(value)) {
      this.wall = value;
      this.cancel('Test stopped because preview settings changed.');
      this.invalidate();
      return;
    }
    const gpu = this.stage.gpu;
    if (!Object.hasOwn(gpu.settings, key)) return;
    this.cancel('Test stopped because preview settings changed.');
    if (key === 'quality' && typeof value === 'string' && Object.hasOwn(modes, value)) {
      Object.assign(gpu.settings, { quality: value });
      gpu.retry();
    } else if (typeof value === 'number') {
      Object.assign(gpu.settings, { [key]: value });
      if (key === 'haze') this.stage.fog = value > 0;
    }
    if (final) remember(gpu.settings);
    this.invalidate();
  }
  toggleHaze() {
    const gpu = this.stage.gpu;
    if (!gpu.settings.haze) {
      gpu.settings.haze = defaults.haze;
      this.stage.fog = true;
      remember(gpu.settings);
    } else this.stage.fog = !this.stage.fog;
    this.invalidate();
  }
  reset() {
    this.cancel('Test stopped.');
    this.stage.gpu.reset();
    this.editRevision++;
    this.wallEdit = undefined;
    this.stage.fog = true;
    this.content();
    this.invalidate();
  }
  start(playing: boolean) {
    if (this.run) {
      this.cancel('Test stopped.');
      this.content();
      return;
    }
    if (!playing) {
      toast('Press Play first, then run the frame test.');
      return;
    }
    this.close();
    const now = performance.now();
    this.run = {
      start: 0,
      prev: 0,
      intervals: [],
      signature: '',
      total: 0,
      warm: now + 5050,
      quality: this.stage.gpu.settings.quality,
      scales: new Set(),
    };
    byId('camera').classList.add('testing');
  }
  private cancel(message: string) {
    if (!this.run) return;
    this.run = undefined;
    byId('camera').classList.remove('testing');
    toast(message);
  }
  save() {
    if (this.result) download('studio-render-test.json', JSON.stringify(this.result, null, 2));
  }
  update(now: number, count: number, playing: boolean, fixtures: number, pixels: number) {
    const tag = byId('fps');
    tag.dataset.frames = String(count);
    const details = this.stage.gpu.details;
    if (tag.title !== details) {
      tag.title = details;
      this.sync();
    }
    const run = this.run;
    if (!run) return;
    if (!playing || this.stage.view !== 'stage' || !this.stage.viewportSize) {
      this.cancel('Frame test needs active stage playback.');
      return;
    }
    const viewport =
      window.innerWidth +
      '×' +
      window.innerHeight +
      ' @' +
      window.devicePixelRatio +
      ' · stage ' +
      this.stage.viewportSize;
    const scene = fixtures + ' fixtures · ' + pixels + ' pixels';
    const signature = scene + ' / ' + viewport + ' / ' + this.stage.gpu.active;
    if (!run.signature) run.signature = signature;
    if (run.signature !== signature) {
      this.cancel('Scene, window or renderer changed. Restart the test.');
      return;
    }
    if (now >= run.warm) {
      if (!run.start) run.start = now;
      if (run.prev) run.intervals.push(now - run.prev);
      run.prev = now;
      run.scales.add(details);
      run.total = now - run.start;
    }
    if (now - this.lastStamp > 200) {
      this.lastStamp = now;
      tag.textContent = run.start ? `Test ${Math.ceil((10000 - run.total) / 1000)} s` : 'Warmup';
    }
    if (run.total >= 10000) {
      const stats = statistics(run.intervals);
      this.result = {
        ...stats,
        renderer: details,
        profile: run.quality,
        frameSizes: [...run.scales],
        scene: fixtures.toLocaleString() + ' fixtures · ' + pixels.toLocaleString() + ' pixels',
        viewport,
      };
      this.run = undefined;
      byId('camera').classList.remove('testing');
      this.rate(stats.fps.toFixed(1) + ' fps');
      if (!document.querySelector('dialog[open]')) {
        this.close();
        this.toggle();
      }
    }
  }
  rate(value: string) {
    this.fpsText = value;
    if (!this.run) byId('fps').textContent = value;
    this.sync();
  }
  idle() {
    if (this.run) this.cancel('Frame test needs active stage playback.');
  }
}
