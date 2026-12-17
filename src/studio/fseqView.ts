import { Stage } from './stage';
import { ShowEngine, type Frame } from './engine';
import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { cueAt, type Show } from './model';
import { mapSequence, stripFrame, type Packing } from './fseqPatch';
import type { Fseq } from './fseq';
import { esc, icon } from './ui';
import { cabinetMonitor } from './fseqWallView';

export const viewport = `<div class="fq-view">
<canvas id="fq-stage" aria-label="Isolated stage preview"></canvas>
<canvas hidden id="fq-strip" aria-label="File pixels in row order"></canvas>
<canvas hidden id="fq-wall-preview" aria-label="Decoded LED cabinets. Choose a cell to see its red channel or use Inspect fixture."></canvas>
<button hidden type="button" id="fq-wall-inspect" aria-pressed="false" class="box">LED wall</button>
<span hidden id="fq-wall-hint">Pick an LED to inspect its channels</span>
<div class="fq-overlay"><span id="fq-badge">Studio · Cue preview</span><span id="fq-point"></span></div></div>`;

export const mappingControls = `<div class="fq-line">
<label>File layout<select id="fq-layout"><option value="universe">512 per universe</option><option value="packed">Fixture order</option><option value="pixels">Raw pixels</option></select></label>
<label>First channel<input id="fq-base" type="number" value="1" min="1" step="1"></label>
</div>
<div id="fq-raw" hidden class="fq-line"><label>Color order<select id="fq-order"><option>RGB</option><option>GRB</option><option>BGR</option><option>RGBW</option><option>GRBW</option></select></label><label>Pixels<input type="number" id="fq-count" min="1"></label></div>
<p id="fq-status"></p>
<div id="fq-address">
<label>Inspect fixture<select id="fq-fixture"></select></label>
<div id="fq-bank"></div>
<div class="fq-row"><button type="button" id="fq-prev" aria-label="Previous channel bank">${icon('SkipBack', 13)}</button><span id="fq-slot"></span><button type="button" id="fq-next" aria-label="Next channel bank">${icon('SkipForward', 13)}</button></div>
</div>`;

export function sequenceView(
  root: HTMLElement,
  show: Show,
  at: number,
  changed: () => void,
  error: (e: unknown) => void,
) {
  const get = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>('#fq-' + key)!;
  const input = (id: string) => get<HTMLInputElement>(id);
  const canvas = get<HTMLCanvasElement>('stage'),
    strip = get<HTMLCanvasElement>('strip');
  let last: Frame | undefined,
    shot = show,
    time = at * 1000,
    redraw = 0,
    disposed = false;
  let source: Fseq | undefined, mapping: ReturnType<typeof mapSequence> | undefined;
  let autoCount = true;
  input('count').oninput = () => {
    autoCount = !input('count').value;
  };
  let pixels = false,
    bytes: Uint8Array | undefined,
    selected = 1,
    index = 0;
  const schedule = () => {
    if (disposed || redraw) return;
    redraw = requestAnimationFrame(() => {
      redraw = 0;
      try {
        draw();
      } catch (e) {
        error(e);
      }
    });
  };
  const stage = new Stage(canvas, schedule);
  const front = get<HTMLCanvasElement>('wall-preview'),
    toggle = get<HTMLButtonElement>('wall-inspect');
  let mask: Uint8Array | undefined,
    frameIndex = 0;
  const monitor = cabinetMonitor(show, front, (no, slot) => {
    select(no, slot);
    changed();
    schedule();
  });
  function badge() {
    const mode = pixels ? 'Raw pixels' : front.hidden ? 'Decoded rig' : 'LED wall';
    get('badge').textContent =
      mode + (mask && !pixels ? (mask[frameIndex] ? ' · Wall picture' : ' · Lighting only') : '');
  }
  function overlay(on: boolean) {
    front.hidden = !on;
    get('wall-hint').hidden = !on;
    toggle.setAttribute('aria-pressed', String(on));
    toggle.textContent = on ? 'Stage view' : 'LED wall';
    badge();
  }
  toggle.onclick = () => {
    overlay(!!front.hidden);
    schedule();
  };
  stage.gpu.layer.id = 'fq-gl';
  stage.gpu.marker.id = 'fq-selection';
  stage.prepare(show.fixtures);
  const size = new ResizeObserver(schedule);
  size.observe(canvas.parentElement!);
  function draw() {
    if (!front.hidden && last) return monitor.draw(last, selected, index);
    if (pixels && bytes) {
      const rgb = stripFrame(
        bytes,
        input('base').valueAsNumber,
        input('count').valueAsNumber,
        input('order').value,
      );
      const n = rgb.length / 3;
      const aspect = strip.clientWidth / Math.max(1, strip.clientHeight);
      const cols = Math.min(n, Math.max(1, Math.ceil(Math.sqrt(n * aspect))));
      const rows = Math.ceil(n / cols);
      const unit = n > 6000 ? 1 : 12;
      strip.width = cols * unit;
      strip.height = rows * unit;
      const g = strip.getContext('2d')!;
      const data = g.createImageData(cols, rows);
      for (let i = 0; i < n; i++) {
        data.data[4 * i] = rgb[3 * i];
        data.data[4 * i + 1] = rgb[3 * i + 1];
        data.data[4 * i + 2] = rgb[3 * i + 2];
        data.data[4 * i + 3] = 255;
      }
      g.putImageData(data, 0, 0);
      if (unit > 1) {
        g.imageSmoothingEnabled = false;
        g.drawImage(strip, 0, 0, cols, rows, 0, 0, strip.width, strip.height);
        g.strokeStyle = '#141624';
        g.beginPath();
        for (let i = 0; i <= cols; i++) {
          g.moveTo(i * unit, 0);
          g.lineTo(i * unit, strip.height);
        }
        for (let i = 0; i <= rows; i++) {
          g.moveTo(0, i * unit);
          g.lineTo(strip.width, i * unit);
        }
        g.stroke();
      }
    } else if (last) stage.render(shot, last, '', false, time);
  }
  function preview() {
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    const cue = show.cues[cueAt(show.cues, at)];
    last = engine.render({
      show,
      cue,
      mix: 1,
      time: at,
      blackout: false,
      audio: EMPTY_AUDIO_ANALYSIS,
      suppressMarks: true,
    });
    get('point').textContent = cue.name;
    schedule();
  }
  type Slot = ReturnType<ReturnType<typeof mapSequence>['inspect']>;
  let fixture: Slot | undefined,
    buttons: HTMLButtonElement[] = [];
  function bank() {
    fixture = mapping?.inspect(selected);
    if (!fixture) return;
    const start = Math.floor(index / 8) * 8;
    const bank = get('bank');
    bank.innerHTML = '';
    buttons = [];
    const f = fixture;
    for (let j = start; j < Math.min(start + 8, f.channels); j++) {
      const address = f.slot(j);
      const button = document.createElement('button');
      button.type = 'button';
      button.title =
        address.name + ' · file channel ' + address.channel + ' · U' + address.universe + '/' + address.slot;
      button.setAttribute('aria-label', button.title);
      button.innerHTML = `<b>–</b><small>${j + 1}</small>`;
      button.disabled = !address.stored;
      button.onclick = () => {
        index = j;
        meters();
        if (!front.hidden) schedule();
      };
      buttons.push(button);
      bank.append(button);
    }
    input('prev').disabled = start === 0;
    input('next').disabled = start + 8 >= f.channels;
    meters();
  }
  function meters() {
    if (!fixture || !bytes || !mapping || !source) return;
    const slot = fixture.slot(index);
    const first = index - (index % 8);
    for (let i = 0; i < buttons.length; i++) {
      const b = buttons[i],
        level = bytes[fixture.slot(first + i).channel - 1];
      b.setAttribute('aria-pressed', String(first + i === index));
      b.firstElementChild!.textContent = b.disabled ? '–' : String(level);
      b.style.setProperty('--value', (b.disabled ? 0 : level / 2.55) + '%');
    }
    const message = fixture.entry.disabled
      ? 'Disabled'
      : fixture.entry.missing
        ? 'Incomplete'
        : mapping.unresolved.get(fixture.fixture.id);
    get('slot').textContent = [
      message,
      slot.name,
      slot.stored ? 'Ch ' + slot.channel + ' · U' + slot.universe + '/' + slot.slot : 'Absent',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  function render(frame: number) {
    if (!source) return;
    last = undefined;
    bytes = undefined;
    try {
      bytes = source.frame(frame);
    } catch (e) {
      get('point').textContent = 'Unreadable frame';
      front.width = front.width;
      get('status').textContent = 'Frame ' + (frame + 1) + ' could not be read.';
      stage.gpu.fallback();
      strip.width = strip.width;
      canvas.width = canvas.width;
      for (const button of buttons) {
        button.firstElementChild!.textContent = '–';
        button.style.setProperty('--value', '0%');
      }
      throw e;
    }
    time = frame * source.stepMs;
    frameIndex = frame;
    badge();
    const status = get('status');
    if (mapping) {
      last = mapping.decode(bytes);
      const disabled = mapping.entries.length - mapping.complete.length - mapping.missing.length;
      status.textContent = `${mapping.complete.length} covered · ${mapping.missing.length} incomplete · ${disabled} disabled · ${mapping.unresolved.size} unknown states`;
      status.classList.toggle('fq-warning', !!(mapping.missing.length || mapping.unresolved.size));
      meters();
    } else if (pixels) {
      status.textContent =
        'Pixel preview only. Check the channel order or choose a matching fixture layout for cue capture.';
      status.classList.remove('fq-warning');
    }
    get('point').textContent = (time / 1000).toFixed(3) + ' s';
    draw();
  }
  function configure() {
    if (!source) return;
    mapping = undefined;
    last = undefined;
    bytes = undefined;
    fixture = undefined;
    get('status').textContent = '';
    get('slot').textContent = '';
    get('bank').replaceChildren();
    const layout = input('layout').value;
    const base = input('base').valueAsNumber;
    pixels = layout === 'pixels';
    strip.hidden = get('raw').hidden = !pixels;
    get('address').hidden = canvas.hidden = pixels;
    stage.gpu.fallback();
    canvas.width = canvas.width;
    strip.width = strip.width;
    overlay(false);
    toggle.hidden = true;
    const max = Math.min(250000, Math.floor((source.channels - base + 1) / input('order').value.length));
    const count = input('count');
    count.max = String(max);
    if (autoCount) count.value = String(Math.max(1, max));
    if (pixels) return;
    mapping = mapSequence(show, source, layout as Packing, base);
    monitor.cover(mapping.complete.map((entry) => entry.fixture));
    toggle.hidden = !monitor.available;
    shot = mapping.rig;
    if (mapping.entries.length) bank();
  }
  function load(file: Fseq, imported: boolean, applied?: Uint8Array) {
    mask = applied;
    source = file;
    input('fixture').innerHTML = show.fixtures
      .map(
        (f, i) => `<option value="${i + 1}">${i + 1} · ${esc(f.name)}${f.enabled ? '' : ' (off)'}</option>`,
      )
      .join('');
    input('base').max = String(file.channels);
    const layout = input('layout');
    layout.value = 'universe';
    try {
      configure();
    } catch (e) {
      if (!imported || file.channels < 3) throw e;
    }
    // A short home sequence can line up with a handful of unrelated moving heads.
    // Do not interpret it as an arena patch on first open.
    if (
      imported &&
      file.channels >= 3 &&
      (!mapping?.complete.length || mapping.complete.length * 4 < mapping.missing.length)
    ) {
      layout.value = 'pixels';
      configure();
    }
    if (mapping?.complete[0]) select(mapping.complete[0].fixture);
  }
  function select(no: number, slot = 0) {
    selected = no;
    index = slot;
    input('fixture').value = String(no);
    bank();
    if (!front.hidden) schedule();
  }
  function locate(ch: number) {
    for (const e of mapping?.entries ?? []) {
      const pos = e.positions.find((p) => ch >= p.first && ch <= p.last);
      if (pos) {
        select(e.fixture, pos.relative + ch - pos.first);
        return;
      }
    }
  }
  input('fixture').onchange = () => {
    select(+input('fixture').value);
    changed();
  };
  input('prev').onclick = () => {
    index -= (index % 8) + 8;
    bank();
    if (!front.hidden) schedule();
  };
  input('next').onclick = () => {
    index += 8 - (index % 8);
    bank();
    if (!front.hidden) schedule();
  };
  return {
    preview,
    load,
    configure,
    render,
    locate,
    get mapping() {
      return mapping;
    },
    get frame() {
      return last;
    },
    get selected() {
      return selected;
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(redraw);
      size.disconnect();
      stage.gpu.destroy();
    },
  };
}
