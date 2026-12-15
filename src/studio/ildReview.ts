import { type IldSequence, type IldPlane, visitIldFrame, writeIldRange } from './ilda';
import { download, esc } from './ui';

export function sourceView() {
  return `<div id="pj-source" hidden>
    <div class="pj-tools"><strong>Source frames</strong><span class="pj-spacer"></span>
    <select id="pj-plane" aria-label="Source view"><option>XY</option><option>XZ</option><option>YZ</option></select>
    <output id="pj-counter"></output></div>
    <canvas width="840" height="840" aria-label="Original ILDA frame"></canvas>
    <div class="pj-tools"><button id="pj-step" type="button">Play frames</button>
      <input id="pj-scrub" aria-label="Source frame" type="range" min="1" step="1">
      <select id="pj-rate" aria-label="Preview speed">${[1, 6, 12, 24, 30]
        .map((n) => '<option value="' + n + '" ' + (n === 12 ? 'selected' : '') + '>' + n + ' fps</option>')
        .join('')}</select>
    </div>
    <small>Preview speed is local. ILDA files do not contain a playback clock.</small>
  </div>`;
}

export function mountIldReview(host: HTMLElement, sequence: IldSequence) {
  const frames = sequence.frames;
  const box = host.querySelector<HTMLElement>('#pj-source')!;
  const q = <T extends HTMLElement = HTMLInputElement>(id: string) => host.querySelector<T>('#pj-' + id)!;
  const canvas = box.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const scrub = q('scrub'),
    step = q('step'),
    plane = q<HTMLSelectElement>('plane'),
    rate = q<HTMLSelectElement>('rate');
  const panel = q('edit');
  const range = (id: string, label: string, n: number) =>
    '<label>' +
    label +
    '<input id="pj-' +
    id +
    '" type="number" min="1" max="' +
    frames.length +
    '" step="1" value="' +
    n +
    '"></label>';
  panel.innerHTML = `<strong>ILDA sequence · ${frames.length} frames</strong>
    <label>Source frame<select id="pj-ildframe">${frames.map((f, i) => '<option value="' + i + '">' + (i + 1) + ' · ' + esc(f.name || 'Untitled') + ' · P' + f.projector + '</option>').join('')}</select></label>
    <p id="pj-ildmeta"></p>
    ${sequence.padding ? '<p class="pj-caution">' + (sequence.inferredEnd ? 'Legacy padding with no EOF. Export a range to add an end marker.' : 'Legacy zero padding removed in range exports.') + '</p>' : ''}
    <div class="pj-pair">${range('from', 'First frame', 1) + range('to', 'Last frame', frames.length)}</div>
    <div class="pj-tools"><button id="pj-cut" type="button">Export range</button><button id="pj-original" type="button">Save original</button></div>
    <small>Frame exports retain source colors, depth and blanking. For offline exchange only.</small>
    <hr><strong>Copy to the stage</strong>
    <label>XY stroke<select id="pj-ildstroke"></select></label>
    <div id="pj-ildpreview"></div>
    <div class="pj-tools"><button type="button" class="primary" data-pj="ilduse">Use stroke</button>
      <button type="button" data-pj="ildcancel">Cancel import</button></div>`;
  const select = q<HTMLSelectElement>('ildframe'),
    strokes = q<HTMLSelectElement>('ildstroke');
  const use = panel.querySelector<HTMLButtonElement>('[data-pj="ilduse"]')!;
  let timer: number | undefined;
  const pause = () => {
    window.clearTimeout(timer);
    timer = undefined;
    step.textContent = 'Play frames';
  };
  const current = () => frames[select.selectedIndex];
  const selected = () => current().strokes[strokes.selectedIndex];
  const showStroke = () => {
    const s = selected();
    use.disabled = !s;
    const points = s?.art.map((p) => [p.x * 96 + 2, p.y * 96 + 2].join(',')).join(' ');
    const shape = s?.closed ? 'polygon' : 'polyline';
    q('ildpreview').innerHTML = s
      ? `<svg aria-label="Selected XY stroke" role="img" viewBox="0 0 100 100">
      <${shape} fill="none" stroke="${s.color || '#86f6e4'}" stroke-width="2" points="${points}"/></svg>
      <p>${s.vertices === s.art.length ? s.vertices + ' nodes' : 'Reduced from ' + s.vertices + ' to ' + s.art.length + ' nodes'} · ${s.closed ? 'Closed' : 'Open'}. Keeps timeline colors.</p>`
      : '<p>No continuous XY stroke in this frame.</p>';
  };
  const draw = (i: number) => {
    const f = frames[i];
    select.selectedIndex = i;
    scrub.value = String(i + 1);
    q('counter').textContent = i + 1 + ' / ' + frames.length;
    if (!f.flattened) plane.value = 'XY';
    plane.disabled = !f.flattened;
    ctx.clearRect(0, 0, 840, 840);
    let previous = false,
      x0 = 0,
      y0 = 0;
    ctx.lineWidth = 2.7;
    ctx.lineCap = 'round';
    visitIldFrame(f, plane.value as IldPlane, (a, b, color) => {
      const x = 12 + ((a + 32768) / 65535) * 816,
        y = 12 + ((32767 - b) / 65535) * 816;
      if (color) {
        if (previous && (x !== x0 || y !== y0)) {
          ctx.beginPath();
          ctx.strokeStyle = color;
          ctx.moveTo(x0, y0);
          ctx.lineTo(x, y);
          ctx.stroke();
        } else {
          ctx.fillStyle = color;
          ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
        }
      }
      x0 = x;
      y0 = y;
      previous = !!color;
    });
    q('ildmeta').textContent = [
      'IDTF ' + f.format,
      f.flattened ? '3D' : '2D',
      f.format < 2 ? 'Indexed' : 'True color',
      f.section[24] * 256 + f.section[25] + ' points',
      f.strokes.length + (f.strokes.length === 1 ? ' XY stroke' : ' XY strokes'),
      f.unknownColors ? 'Missing palette entries shown in mint' : '',
      f.isolated ? f.isolated + ' isolated points outside the outline' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    strokes.innerHTML =
      f.strokes
        .map(
          (s, j) =>
            '<option value="' +
            j +
            '">' +
            (j + 1) +
            ' · ' +
            s.vertices +
            ' nodes · ' +
            (s.closed ? 'Closed' : 'Open') +
            '</option>',
        )
        .join('') || '<option>No outline</option>';
    strokes.disabled = !f.strokes.length;
    showStroke();
  };
  const play = () => {
    if (!host.isConnected || document.hidden || box.hidden || !host.closest('dialog')?.open) return pause();
    draw((select.selectedIndex + 1) % frames.length);
    timer = window.setTimeout(play, 1000 / Number(rate.value));
  };
  step.onclick = () => {
    if (timer !== undefined) return pause();
    step.textContent = 'Pause';
    play();
  };
  scrub.max = String(frames.length);
  scrub.disabled = step.disabled = frames.length === 1;
  scrub.oninput = () => {
    pause();
    draw(scrub.valueAsNumber - 1);
  };
  select.onchange = () => {
    pause();
    draw(select.selectedIndex);
  };
  select.onfocus = pause;
  plane.onchange = () => {
    pause();
    const i = strokes.selectedIndex;
    draw(select.selectedIndex);
    strokes.selectedIndex = i;
    showStroke();
  };
  strokes.onfocus = pause;
  strokes.onchange = () => {
    pause();
    showStroke();
  };
  use.onpointerdown = pause;
  use.onfocus = pause;

  q('original').onclick = () => {
    pause();
    download('Source.ild', sequence.source, 'application/octet-stream');
  };
  q('cut').onclick = () => {
    pause();
    const start = q('from').valueAsNumber,
      end = q('to').valueAsNumber;
    try {
      q('error').textContent = '';
      download(
        'Frames-' + start + '-' + end + '.ild',
        writeIldRange(sequence, start - 1, end - 1),
        'application/octet-stream',
      );
    } catch (e) {
      q('error').textContent = (e as Error).message;
    }
  };
  box.hidden = false;
  q('apply').disabled = true;
  draw(0);
  return {
    selected,
    close() {
      pause();
      box.hidden = true;
      q('apply').disabled = false;
      ctx.clearRect(0, 0, 840, 840);
      step.onclick = scrub.oninput = plane.onchange = null;
    },
  };
}
