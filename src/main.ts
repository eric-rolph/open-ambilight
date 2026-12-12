import './style.css';
import { WebSerialDriver } from './driver/webSerial';
import { ScreenCaptureDriver } from './driver/screenCapture';
import { AudioReactiveDriver } from './driver/audioReactive';
import { AnimationEngine, SCENE_METADATA } from './engine/engine';
import { VirtualStrip } from './components/VirtualStrip';
import { loadSettings, saveSettings } from './app/settings';
import { TransportController } from './app/transportController';
import { CaptureController } from './app/captureController';
import { FrameLoopController } from './app/frameLoop';
import { queryAppDom, UIController } from './app/uiController';

function bootstrap(): void {
  const validSceneIds = SCENE_METADATA.map((scene) => scene.id);
  const settings = loadSettings(undefined, validSceneIds);
  const dom = queryAppDom();

  const engine = new AnimationEngine(settings.ledCount);
  const virtualStrip = new VirtualStrip(dom.stripCanvasContainer);

  let uiController: UIController | null = null;
  const serialDriver = new WebSerialDriver((status, message) => {
    uiController?.updateConnectionStatus(status, message);
  });

  const transport = new TransportController(serialDriver);
  const capture = new CaptureController(new ScreenCaptureDriver(), new AudioReactiveDriver());

  const frameLoop = new FrameLoopController({
    settings,
    sources: {
      engine,
      scenes: SCENE_METADATA,
      sampleScreenFrame: (ledCount, smoothing, fourSided) =>
        capture.sampleScreenFrame(ledCount, smoothing, fourSided),
      sampleAudioFrame: (ledCount, sensitivity, t, style) =>
        capture.sampleAudioFrame(ledCount, sensitivity, t, style),
    },
    preview: virtualStrip,
    transport,
    onTelemetry: (telemetry) => {
      uiController?.updateTelemetry(telemetry);
    },
  });

  uiController = new UIController({
    dom,
    settings,
    scenes: SCENE_METADATA,
    transport,
    capture,
    frameLoop,
    onLedCountChange: (count) => engine.setLedCount(count),
    onLayoutChange: (layout, fourSided) => virtualStrip.setLayout(layout, fourSided),
    onSaveSettings: (current) => {
      saveSettings(current);
    },
  });

  uiController.init();
  frameLoop.start();
}

bootstrap();
