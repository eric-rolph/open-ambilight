import { AppMode, AppSettings, AudioVisualizerStyle, ConnectionStatus, SceneMeta } from '../types';
import {
  clampLedCount,
  clampStartOffset,
  normalizeHexColor,
} from './settings';
import {
  filterScenesByCategory,
  getModeHeroTitle,
  MODE_PANEL_IDS,
  MOOD_PRESETS,
} from './presets';
import { describeConnectionStatus, TransportController } from './transportController';
import { CaptureController } from './captureController';
import { FrameLoopController, FrameTelemetry } from './frameLoop';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface AppDomElements {
  stripCanvasContainer: HTMLElement;
  connectBtn: HTMLButtonElement;
  connectionPill: HTMLElement;
  pwaInstallBtn: HTMLButtonElement;
  activeSceneTitle: HTMLElement;
  fpsBadge: HTMLElement;
  ledCountBadge: HTMLElement;
  playlistProgressBar: HTMLElement;
  playlistCurrentNum: HTMLElement;
  playPauseBtn: HTMLElement;
  playPauseIcon: HTMLElement;
  playPauseText: HTMLElement;
  prevSceneBtn: HTMLElement;
  nextSceneBtn: HTMLElement;
  brightnessInput: HTMLInputElement;
  brightnessValue: HTMLElement;
  ledCountInput: HTMLInputElement;
  colorOrderSelect: HTMLSelectElement;
  baudRateSelect: HTMLSelectElement;
  gammaToggle: HTMLInputElement;
  sceneDurInput: HTMLInputElement;
  sceneDurValue: HTMLElement;
  crossfadeInput: HTMLInputElement;
  crossfadeValue: HTMLElement;
  solidColorInput: HTMLInputElement;
  solidHexInput: HTMLInputElement;
  moodPresetsGrid: HTMLElement;
  scenesGrid: HTMLElement;
  toggleScreenBtn: HTMLButtonElement;
  perimeterLayoutSelect: HTMLSelectElement;
  screenSmoothInput: HTMLInputElement;
  screenSmoothValue: HTMLElement;
  toggleAudioBtn: HTMLButtonElement;
  toggleSystemAudioBtn: HTMLButtonElement;
  audioStyleSelect: HTMLSelectElement;
  audioSensInput: HTMLInputElement;
  audioSensValue: HTMLElement;
  previewLayoutBtn: HTMLButtonElement;
  protocolBadge: HTMLElement;
  startOffsetInput: HTMLInputElement;
  startOffsetValue: HTMLElement;
  reverseStripToggle: HTMLInputElement;
  wbRInput: HTMLInputElement;
  wbGInput: HTMLInputElement;
  wbBInput: HTMLInputElement;
  wbRValue: HTMLElement;
  wbGValue: HTMLElement;
  wbBValue: HTMLElement;
}

function requireElement<T extends HTMLElement = HTMLElement>(doc: Document, id: string): T {
  const el = doc.getElementById(id);
  if (!el) {
    throw new Error(`Required DOM element #${id} not found`);
  }
  return el as T;
}

export function queryAppDom(doc: Document = document): AppDomElements {
  return {
    stripCanvasContainer: requireElement(doc, 'stripCanvasContainer'),
    connectBtn: requireElement<HTMLButtonElement>(doc, 'connectBtn'),
    connectionPill: requireElement(doc, 'connectionPill'),
    pwaInstallBtn: requireElement<HTMLButtonElement>(doc, 'pwaInstallBtn'),
    activeSceneTitle: requireElement(doc, 'activeSceneTitle'),
    fpsBadge: requireElement(doc, 'fpsBadge'),
    ledCountBadge: requireElement(doc, 'ledCountBadge'),
    playlistProgressBar: requireElement(doc, 'playlistProgressBar'),
    playlistCurrentNum: requireElement(doc, 'playlistCurrentNum'),
    playPauseBtn: requireElement(doc, 'playPauseBtn'),
    playPauseIcon: requireElement(doc, 'playPauseIcon'),
    playPauseText: requireElement(doc, 'playPauseText'),
    prevSceneBtn: requireElement(doc, 'prevSceneBtn'),
    nextSceneBtn: requireElement(doc, 'nextSceneBtn'),
    brightnessInput: requireElement<HTMLInputElement>(doc, 'brightnessInput'),
    brightnessValue: requireElement(doc, 'brightnessValue'),
    ledCountInput: requireElement<HTMLInputElement>(doc, 'ledCountInput'),
    colorOrderSelect: requireElement<HTMLSelectElement>(doc, 'colorOrderSelect'),
    baudRateSelect: requireElement<HTMLSelectElement>(doc, 'baudRateSelect'),
    gammaToggle: requireElement<HTMLInputElement>(doc, 'gammaToggle'),
    sceneDurInput: requireElement<HTMLInputElement>(doc, 'sceneDurInput'),
    sceneDurValue: requireElement(doc, 'sceneDurValue'),
    crossfadeInput: requireElement<HTMLInputElement>(doc, 'crossfadeInput'),
    crossfadeValue: requireElement(doc, 'crossfadeValue'),
    solidColorInput: requireElement<HTMLInputElement>(doc, 'solidColorInput'),
    solidHexInput: requireElement<HTMLInputElement>(doc, 'solidHexInput'),
    moodPresetsGrid: requireElement(doc, 'moodPresetsGrid'),
    scenesGrid: requireElement(doc, 'scenesGrid'),
    toggleScreenBtn: requireElement<HTMLButtonElement>(doc, 'toggleScreenBtn'),
    perimeterLayoutSelect: requireElement<HTMLSelectElement>(doc, 'perimeterLayoutSelect'),
    screenSmoothInput: requireElement<HTMLInputElement>(doc, 'screenSmoothInput'),
    screenSmoothValue: requireElement(doc, 'screenSmoothValue'),
    toggleAudioBtn: requireElement<HTMLButtonElement>(doc, 'toggleAudioBtn'),
    toggleSystemAudioBtn: requireElement<HTMLButtonElement>(doc, 'toggleSystemAudioBtn'),
    audioStyleSelect: requireElement<HTMLSelectElement>(doc, 'audioStyleSelect'),
    audioSensInput: requireElement<HTMLInputElement>(doc, 'audioSensInput'),
    audioSensValue: requireElement(doc, 'audioSensValue'),
    previewLayoutBtn: requireElement<HTMLButtonElement>(doc, 'previewLayoutBtn'),
    protocolBadge: requireElement(doc, 'protocolBadge'),
    startOffsetInput: requireElement<HTMLInputElement>(doc, 'startOffsetInput'),
    startOffsetValue: requireElement(doc, 'startOffsetValue'),
    reverseStripToggle: requireElement<HTMLInputElement>(doc, 'reverseStripToggle'),
    wbRInput: requireElement<HTMLInputElement>(doc, 'wbRInput'),
    wbGInput: requireElement<HTMLInputElement>(doc, 'wbGInput'),
    wbBInput: requireElement<HTMLInputElement>(doc, 'wbBInput'),
    wbRValue: requireElement(doc, 'wbRValue'),
    wbGValue: requireElement(doc, 'wbGValue'),
    wbBValue: requireElement(doc, 'wbBValue'),
  };
}

export interface UIControllerDeps {
  dom: AppDomElements;
  settings: AppSettings;
  scenes: readonly SceneMeta[];
  transport: TransportController;
  capture: CaptureController;
  frameLoop: FrameLoopController;
  onLedCountChange: (ledCount: number) => void;
  onLayoutChange: (layout: AppSettings['previewLayout'], fourSided: boolean) => void;
  onSaveSettings: (settings: AppSettings) => void;
  doc?: Document;
  win?: Window;
}

const ACTIVE_TAB_CLASS =
  'mode-tab px-4 py-2 rounded-lg font-medium text-sm transition-all bg-cyan-500 text-black shadow-lg shadow-cyan-500/20 cursor-pointer';
const INACTIVE_TAB_CLASS =
  'mode-tab px-4 py-2 rounded-lg font-medium text-sm transition-all text-slate-300 hover:text-white hover:bg-white/5 cursor-pointer';

export class UIController {
  private readonly dom: AppDomElements;
  private readonly settings: AppSettings;
  private readonly scenes: readonly SceneMeta[];
  private readonly transport: TransportController;
  private readonly capture: CaptureController;
  private readonly frameLoop: FrameLoopController;
  private readonly onLedCountChange: (ledCount: number) => void;
  private readonly onLayoutChange: (layout: AppSettings['previewLayout'], fourSided: boolean) => void;
  private readonly onSaveSettings: (settings: AppSettings) => void;
  private readonly doc: Document;
  private readonly win: Window;

  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private activeSceneCategory = 'all';

  constructor(deps: UIControllerDeps) {
    this.dom = deps.dom;
    this.settings = deps.settings;
    this.scenes = deps.scenes;
    this.transport = deps.transport;
    this.capture = deps.capture;
    this.frameLoop = deps.frameLoop;
    this.onLedCountChange = deps.onLedCountChange;
    this.onLayoutChange = deps.onLayoutChange;
    this.onSaveSettings = deps.onSaveSettings;
    this.doc = deps.doc ?? document;
    this.win = deps.win ?? window;
  }

  public init(): void {
    this.renderSceneCards('all');
    this.renderMoodPresets();
    this.syncControlsFromSettings();
    this.bindModeAndFilterControls();
    this.bindHardwareControls();
    this.bindCalibrationControls();
    this.bindPlaylistControls();
    this.bindSolidColorControls();
    this.bindCaptureControls();
    this.bindConnectionControls();
    this.bindPwaInstallPrompt();
    this.setMode(this.settings.activeMode, false);
  }

  public updateTelemetry(telemetry: FrameTelemetry): void {
    if (telemetry.fps !== null) {
      this.dom.fpsBadge.textContent = `${telemetry.fps} FPS`;
    }
    if (telemetry.title !== null) {
      this.dom.activeSceneTitle.textContent = telemetry.title;
    }
    if (telemetry.statusText !== null) {
      this.dom.playlistCurrentNum.textContent = telemetry.statusText;
    }
    if (telemetry.progressPercent !== null) {
      this.dom.playlistProgressBar.style.width = `${telemetry.progressPercent}%`;
    }
  }

  public updateConnectionStatus(status: ConnectionStatus, message?: string): void {
    const view = describeConnectionStatus(status, message);
    this.dom.connectionPill.className = view.pillClassName;

    const dot = this.doc.createElement('span');
    dot.className = view.dotClassName;
    const text = this.doc.createElement('span');
    text.id = 'connectionText';
    text.textContent = view.statusLabel;

    this.dom.connectionPill.replaceChildren(dot, text);

    if (view.buttonText !== null) {
      this.dom.connectBtn.textContent = view.buttonText;
    }
    if (view.buttonClassName !== null) {
      this.dom.connectBtn.className = view.buttonClassName;
    }
    if (view.alertMessage) {
      this.win.alert(view.alertMessage);
    }
  }

  public setMode(mode: AppMode, persist = true): void {
    this.settings.activeMode = mode;

    this.doc.querySelectorAll('.mode-tab').forEach((tab) => {
      const m = tab.getAttribute('data-mode');
      tab.className = m === mode ? ACTIVE_TAB_CLASS : INACTIVE_TAB_CLASS;
    });

    this.doc.querySelectorAll('.mode-panel').forEach((panel) => panel.classList.add('hidden'));
    const targetId = MODE_PANEL_IDS[mode];
    if (targetId) {
      this.doc.getElementById(targetId)?.classList.remove('hidden');
    }

    const heroTitle = getModeHeroTitle(mode, this.settings, this.scenes);
    if (heroTitle !== null) {
      this.dom.activeSceneTitle.textContent = heroTitle;
    }

    if (persist) {
      this.onSaveSettings(this.settings);
    }
  }

  public setSolidColor(hex: string, persist = true): void {
    const normalized = normalizeHexColor(hex, this.settings.solidColor);
    this.settings.solidColor = normalized;
    this.dom.solidColorInput.value = normalized;
    this.dom.solidHexInput.value = normalized.toUpperCase();
    if (this.settings.activeMode === 'solid') {
      this.dom.activeSceneTitle.textContent = `Static Solid Color: ${normalized.toUpperCase()}`;
    }
    if (persist) {
      this.onSaveSettings(this.settings);
    }
  }

  public renderSceneCards(category = this.activeSceneCategory): void {
    this.activeSceneCategory = category;
    this.syncSceneFilterPills(category);
    const filtered = filterScenesByCategory(this.scenes, category);

    const cards = filtered.map((scene, idx) => {
      const isSelected = this.settings.selectedSceneId === scene.id;
      const card = this.doc.createElement('div');
      card.dataset.id = scene.id;
      card.className = `scene-card p-4 rounded-xl border transition-all cursor-pointer ${
        isSelected
          ? 'bg-cyan-950/40 border-cyan-500/80 shadow-lg shadow-cyan-500/10'
          : 'bg-black/30 border-white/5 hover:border-white/20'
      }`;

      const header = this.doc.createElement('div');
      header.className = 'flex items-center justify-between mb-1.5';

      const meta = this.doc.createElement('span');
      meta.className = 'text-xs font-mono text-cyan-400';
      meta.textContent = `#${idx + 1} • ${scene.category}`;
      header.appendChild(meta);

      if (scene.badge) {
        const badge = this.doc.createElement('span');
        badge.className = 'text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-slate-300 font-mono';
        badge.textContent = scene.badge;
        header.appendChild(badge);
      }

      const title = this.doc.createElement('h4');
      title.className = 'font-bold text-sm text-white mb-1';
      title.textContent = scene.name;

      const description = this.doc.createElement('p');
      description.className = 'text-xs text-slate-400 leading-relaxed';
      description.textContent = scene.description;

      card.append(header, title, description);
      card.addEventListener('click', () => {
        this.settings.selectedSceneId = scene.id;
        this.setMode('scene');
        this.renderSceneCards(category);
      });
      return card;
    });

    this.dom.scenesGrid.replaceChildren(...cards);
  }

  private syncSceneFilterPills(category: string): void {
    this.doc.querySelectorAll('.scene-filter').forEach((pill) => {
      const isActive = (pill.getAttribute('data-cat') || 'all') === category;
      pill.classList.toggle('bg-cyan-500', isActive);
      pill.classList.toggle('text-black', isActive);
      pill.classList.toggle('bg-white/5', !isActive);
      pill.classList.toggle('text-slate-300', !isActive);
    });
  }

  private renderMoodPresets(): void {
    const buttons = MOOD_PRESETS.map((preset) => {
      const btn = this.doc.createElement('button');
      btn.dataset.hex = preset.hex;
      btn.className =
        'mood-btn p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 flex items-center space-x-2 text-left cursor-pointer transition-all';

      const swatch = this.doc.createElement('span');
      swatch.className = 'w-4 h-4 rounded-full border border-white/20 shadow-sm';
      swatch.style.backgroundColor = preset.hex;

      const label = this.doc.createElement('span');
      label.className = 'text-xs font-medium text-slate-200';
      label.textContent = preset.name;

      btn.append(swatch, label);
      btn.addEventListener('click', () => {
        this.setSolidColor(preset.hex);
      });
      return btn;
    });

    this.dom.moodPresetsGrid.replaceChildren(...buttons);
  }

  private syncControlsFromSettings(): void {
    const { dom, settings } = this;
    const brightnessPct = Math.round(settings.brightness * 100);
    dom.brightnessInput.value = String(brightnessPct);
    dom.brightnessValue.textContent = `${brightnessPct}%`;
    dom.ledCountInput.value = String(settings.ledCount);
    dom.ledCountBadge.textContent = `${settings.ledCount} LEDs`;
    dom.colorOrderSelect.value = settings.colorOrder;
    dom.baudRateSelect.value = String(settings.baudRate);
    dom.protocolBadge.textContent = `Adalight ${settings.baudRate}`;
    dom.gammaToggle.checked = settings.applyGamma;
    dom.sceneDurInput.value = String(settings.sceneDuration);
    dom.sceneDurValue.textContent = `${settings.sceneDuration} seconds`;
    dom.crossfadeInput.value = String(settings.crossfadeDuration);
    dom.crossfadeValue.textContent = `${settings.crossfadeDuration} seconds`;
    dom.solidColorInput.value = settings.solidColor;
    dom.solidHexInput.value = settings.solidColor.toUpperCase();
    dom.perimeterLayoutSelect.value = settings.fourSidedMonitor ? '4' : '3';
    const smoothPct = Math.round(settings.screenSmoothing * 100);
    dom.screenSmoothInput.value = String(smoothPct);
    dom.screenSmoothValue.textContent = `${smoothPct}%`;
    dom.audioStyleSelect.value = settings.audioStyle;
    dom.audioSensInput.value = String(settings.audioSensitivity);
    dom.audioSensValue.textContent = `${settings.audioSensitivity.toFixed(1)}x`;
    dom.startOffsetInput.max = String(Math.max(0, settings.ledCount - 1));
    dom.startOffsetInput.value = String(settings.startOffset);
    dom.startOffsetValue.textContent = String(settings.startOffset);
    dom.reverseStripToggle.checked = settings.reverseStrip;
    dom.wbRInput.value = String(Math.round(settings.whiteBalance[0] * 100));
    dom.wbGInput.value = String(Math.round(settings.whiteBalance[1] * 100));
    dom.wbBInput.value = String(Math.round(settings.whiteBalance[2] * 100));
    dom.wbRValue.textContent = `${dom.wbRInput.value}%`;
    dom.wbGValue.textContent = `${dom.wbGInput.value}%`;
    dom.wbBValue.textContent = `${dom.wbBInput.value}%`;
    this.onLayoutChange(settings.previewLayout, settings.fourSidedMonitor);
    dom.previewLayoutBtn.textContent =
      settings.previewLayout === 'monitor' ? 'View: Monitor Halo' : 'View: Linear Strip';
  }

  private bindModeAndFilterControls(): void {
    this.doc.querySelectorAll('.mode-tab').forEach((tab) => {
      tab.addEventListener('click', (e) => {
        const mode = (e.currentTarget as HTMLElement).getAttribute('data-mode') as AppMode | null;
        if (mode) {
          this.setMode(mode);
        }
      });
    });

    this.doc.querySelectorAll('.scene-filter').forEach((pill) => {
      pill.addEventListener('click', (e) => {
        const el = e.currentTarget as HTMLElement;
        const cat = el.getAttribute('data-cat') || 'all';
        this.renderSceneCards(cat);
      });
    });
  }

  private bindHardwareControls(): void {
    const { dom, settings } = this;

    dom.previewLayoutBtn.addEventListener('click', () => {
      settings.previewLayout = settings.previewLayout === 'monitor' ? 'strip' : 'monitor';
      this.onLayoutChange(settings.previewLayout, settings.fourSidedMonitor);
      dom.previewLayoutBtn.textContent =
        settings.previewLayout === 'monitor' ? 'View: Monitor Halo' : 'View: Linear Strip';
      this.onSaveSettings(settings);
    });

    dom.brightnessInput.addEventListener('input', () => {
      settings.brightness = parseInt(dom.brightnessInput.value, 10) / 100;
      dom.brightnessValue.textContent = `${dom.brightnessInput.value}%`;
      this.onSaveSettings(settings);
    });

    dom.ledCountInput.addEventListener('change', () => {
      const count = clampLedCount(dom.ledCountInput.value);
      settings.ledCount = count;
      dom.ledCountInput.value = String(count);
      this.onLedCountChange(count);
      dom.ledCountBadge.textContent = `${count} LEDs`;
      dom.startOffsetInput.max = String(count - 1);
      settings.startOffset = clampStartOffset(settings.startOffset, count);
      dom.startOffsetInput.value = String(settings.startOffset);
      dom.startOffsetValue.textContent = String(settings.startOffset);
      this.onSaveSettings(settings);
    });

    dom.colorOrderSelect.addEventListener('change', () => {
      settings.colorOrder = dom.colorOrderSelect.value as AppSettings['colorOrder'];
      this.onSaveSettings(settings);
    });

    dom.baudRateSelect.addEventListener('change', () => {
      settings.baudRate = parseInt(dom.baudRateSelect.value, 10);
      dom.protocolBadge.textContent = `Adalight ${settings.baudRate}`;
      this.onSaveSettings(settings);
    });

    dom.gammaToggle.addEventListener('change', () => {
      settings.applyGamma = dom.gammaToggle.checked;
      this.onSaveSettings(settings);
    });
  }

  private bindCalibrationControls(): void {
    const { dom, settings } = this;

    dom.startOffsetInput.addEventListener('input', () => {
      settings.startOffset = clampStartOffset(dom.startOffsetInput.value, settings.ledCount);
      dom.startOffsetValue.textContent = String(settings.startOffset);
      this.onSaveSettings(settings);
    });

    dom.reverseStripToggle.addEventListener('change', () => {
      settings.reverseStrip = dom.reverseStripToggle.checked;
      this.onSaveSettings(settings);
    });

    const updateWhiteBalance = () => {
      settings.whiteBalance = [
        parseInt(dom.wbRInput.value, 10) / 100,
        parseInt(dom.wbGInput.value, 10) / 100,
        parseInt(dom.wbBInput.value, 10) / 100,
      ];
      dom.wbRValue.textContent = `${dom.wbRInput.value}%`;
      dom.wbGValue.textContent = `${dom.wbGInput.value}%`;
      dom.wbBValue.textContent = `${dom.wbBInput.value}%`;
      this.onSaveSettings(settings);
    };

    dom.wbRInput.addEventListener('input', updateWhiteBalance);
    dom.wbGInput.addEventListener('input', updateWhiteBalance);
    dom.wbBInput.addEventListener('input', updateWhiteBalance);

    dom.perimeterLayoutSelect.addEventListener('change', () => {
      settings.fourSidedMonitor = dom.perimeterLayoutSelect.value === '4';
      this.onLayoutChange(settings.previewLayout, settings.fourSidedMonitor);
      this.onSaveSettings(settings);
    });

    dom.screenSmoothInput.addEventListener('input', () => {
      settings.screenSmoothing = parseInt(dom.screenSmoothInput.value, 10) / 100;
      dom.screenSmoothValue.textContent = `${dom.screenSmoothInput.value}%`;
      this.onSaveSettings(settings);
    });
  }

  private bindPlaylistControls(): void {
    const { dom, settings } = this;

    dom.sceneDurInput.addEventListener('input', () => {
      settings.sceneDuration = parseInt(dom.sceneDurInput.value, 10);
      dom.sceneDurValue.textContent = `${settings.sceneDuration} seconds`;
      this.onSaveSettings(settings);
    });

    dom.crossfadeInput.addEventListener('input', () => {
      settings.crossfadeDuration = parseFloat(dom.crossfadeInput.value);
      dom.crossfadeValue.textContent = `${settings.crossfadeDuration} seconds`;
      this.onSaveSettings(settings);
    });

    dom.playPauseBtn.addEventListener('click', () => {
      const paused = this.frameLoop.togglePause();
      dom.playPauseIcon.textContent = paused ? '▶' : '⏸';
      dom.playPauseText.textContent = paused ? 'Play' : 'Pause';
    });

    const handleStep = (delta: -1 | 1) => {
      const { modeChangedToScene } = this.frameLoop.stepScene(delta);
      if (modeChangedToScene) {
        this.setMode('scene');
        this.renderSceneCards('all');
      }
    };

    dom.prevSceneBtn.addEventListener('click', () => handleStep(-1));
    dom.nextSceneBtn.addEventListener('click', () => handleStep(1));
  }

  private bindSolidColorControls(): void {
    this.dom.solidColorInput.addEventListener('input', () => {
      this.setSolidColor(this.dom.solidColorInput.value);
    });
    this.dom.solidHexInput.addEventListener('change', () => {
      this.setSolidColor(this.dom.solidHexInput.value);
    });
  }

  private bindCaptureControls(): void {
    const { dom, settings } = this;

    const syncScreenButton = (active = this.capture.isScreenRunning()) => {
      dom.toggleScreenBtn.textContent = active ? 'Stop Screen Capture' : 'Start Screen Capture';
      dom.toggleScreenBtn.className = active
        ? 'px-6 py-2.5 rounded-lg font-semibold bg-red-500 hover:bg-red-400 text-white transition-all cursor-pointer shadow-lg shadow-red-500/20'
        : 'px-6 py-2.5 rounded-lg font-semibold bg-cyan-500 hover:bg-cyan-400 text-black transition-all cursor-pointer shadow-lg shadow-cyan-500/20';
    };

    this.capture.setOnScreenStateChange((active) => {
      syncScreenButton(active);
    });

    dom.toggleScreenBtn.addEventListener('click', async () => {
      try {
        await this.capture.toggleScreenCapture();
      } finally {
        syncScreenButton(this.capture.isScreenRunning());
      }
    });

    const syncAudioButtons = (active = this.capture.isAudioRunning()) => {
      dom.toggleAudioBtn.textContent = active ? 'Stop Audio Visualizer' : 'Activate Microphone';
      dom.toggleAudioBtn.className = active
        ? 'px-5 py-2.5 rounded-lg font-semibold bg-red-500 hover:bg-red-400 text-white transition-all cursor-pointer shadow-lg shadow-red-500/20'
        : 'px-5 py-2.5 rounded-lg font-semibold bg-fuchsia-500 hover:bg-fuchsia-400 text-black transition-all cursor-pointer shadow-lg shadow-fuchsia-500/20';
    };

    this.capture.setOnAudioStateChange((active) => {
      syncAudioButtons(active);
    });

    dom.toggleAudioBtn.addEventListener('click', async () => {
      try {
        await this.capture.toggleMicrophoneAudio();
      } finally {
        syncAudioButtons(this.capture.isAudioRunning());
      }
    });

    dom.toggleSystemAudioBtn.addEventListener('click', async () => {
      try {
        await this.capture.startSystemAudioCapture();
      } finally {
        syncAudioButtons(this.capture.isAudioRunning());
      }
    });

    dom.audioStyleSelect.addEventListener('change', () => {
      settings.audioStyle = dom.audioStyleSelect.value as AudioVisualizerStyle;
      this.onSaveSettings(settings);
    });

    dom.audioSensInput.addEventListener('input', () => {
      settings.audioSensitivity = parseFloat(dom.audioSensInput.value);
      dom.audioSensValue.textContent = `${settings.audioSensitivity.toFixed(1)}x`;
      this.onSaveSettings(settings);
    });
  }

  private bindConnectionControls(): void {
    this.transport.setOnError((error, operation) => {
      if (operation === 'sendFrame') {
        console.warn('Hardware frame send failed:', error);
        return;
      }
      const message =
        error instanceof Error && error.message
          ? error.message
          : `Failed to ${operation} USB strip.`;
      this.updateConnectionStatus('error', message);
    });

    this.dom.connectBtn.addEventListener('click', async () => {
      try {
        await this.transport.toggleConnection(this.settings.baudRate);
      } catch (error) {
        const message =
          error instanceof Error && error.message
            ? error.message
            : 'Unexpected hardware connection error.';
        this.updateConnectionStatus('error', message);
      }
    });
  }

  private bindPwaInstallPrompt(): void {
    this.win.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredPrompt = e as BeforeInstallPromptEvent;
      this.dom.pwaInstallBtn.classList.remove('hidden');
    });

    this.win.addEventListener('appinstalled', () => {
      this.deferredPrompt = null;
      this.dom.pwaInstallBtn.classList.add('hidden');
    });

    this.dom.pwaInstallBtn.addEventListener('click', async () => {
      const promptEvent = this.deferredPrompt;
      if (!promptEvent) return;
      try {
        await promptEvent.prompt();
        await promptEvent.userChoice;
      } catch {
        // ignore dismissed or aborted install prompt errors
      } finally {
        this.deferredPrompt = null;
        this.dom.pwaInstallBtn.classList.add('hidden');
      }
    });
  }
}
