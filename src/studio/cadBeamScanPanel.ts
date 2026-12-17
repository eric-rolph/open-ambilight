import type { BeamScanInput, BeamScan, BeamScanMessage, BeamScanSide, BeamMoment } from './cadBeamScan';
export const scanMarkup = `<section id="mi-beam-review" hidden aria-label="Whole cue rehearsal">
<div class="bm-actions"><button id="mi-beam-scan" type="button" class="box">Scan whole cue</button>
<span id="mi-beam-scan-status" role="status"></span>
<button id="mi-beam-scan-jump" type="button" class="box" hidden></button>
<button id="mi-beam-scan-save" type="button" class="box" hidden>Save report</button></div>
<small id="mi-beam-unheld" hidden>Draft excluded. Hold the target to include it in the scan.</small>
<div id="mi-beam-scan-result" hidden>
<div class="bm-traces"><div>Original<br>Receiver</div><canvas width="1280" height="64" tabindex="0" role="slider" aria-label="Cue scan. Use arrow keys to review intervals" aria-valuemin="1"></canvas></div>
<small class="bm-key">Red · blocked center　 Amber · shadow samples　 Purple · lit mismatch　 Mint · both centers reach deck　 Gray · no pair</small>
<div class="bm-traces" id="mi-beam-gap-trace" hidden><span>Center gap<br><span id="mi-beam-scale"></span></span><canvas width="1280" height="84" aria-label="Maximum distance between centers by interval"></canvas></div>
<div class="bm-traces" id="mi-beam-width-trace" hidden><span>Width gap<br><span id="mi-beam-width-scale"></span></span><canvas width="1280" height="84" aria-label="Maximum diameter difference by interval"></canvas></div>
<div id="mi-beam-findings"></div><small id="mi-beam-stats"></small>
<div class="bm-actions bm-follow"><button type="button" class="box" id="mi-beam-peak" hidden></button><button type="button" id="mi-beam-follow">Follow original motion</button>
<small id="mi-beam-fit-note"></small></div>
<div class="bm-actions bm-follow"><button type="button" class="box" id="mi-beam-peak-width" hidden></button>
<button type="button" id="mi-beam-follow-width">Follow motion + width</button>
<small id="mi-beam-lens-fit"></small></div></div>
</section>`;
function side(label: string, s: BeamScanSide) {
  const obstacles = s.objects.filter((o) => o.strikes).map((o) => o.name);
  const names = obstacles.slice(0, 3).join(', ') + (obstacles.length > 3 ? '…' : '');
  const clipped = s.shaded ? ' · shadow samples in ' + s.shaded + ' frames' : '';
  return (
    label +
    ' · ' +
    s.strikes +
    ' blocked' +
    (names ? ' by ' + names : '') +
    clipped +
    ' · ' +
    s.clear +
    ' unblocked centers / ' +
    s.onDeck +
    ' on deck' +
    (s.missing.length ? ' · ' + s.missing.length + ' pieces excluded' : '')
  );
}
function problem(r: BeamScan) {
  const first = (a?: BeamMoment, b?: BeamMoment) => (!a ? b : !b ? a : a.tick < b.tick ? a : b);
  const strike = first(r.before.firstStrike, r.after.firstStrike);
  const shade = first(r.before.firstShade, r.after.firstShade);
  if (strike) return { label: 'First block', tick: strike.tick };
  if (r.firstMismatch) return { label: 'Light mismatch', tick: r.firstMismatch.tick };
  if (shade) return { label: 'First shadow', tick: shade.tick };
  if (r.peakGap && r.peakGap.value > 0.001) return { label: 'Largest gap', tick: r.peakGap.tick };
  if (r.peakDiameter && r.peakDiameter.value > 0.001)
    return { label: 'Width difference', tick: r.peakDiameter.tick };
  if (r.peakDrive && r.peakDrive.value > 0) return { label: 'RGB difference', tick: r.peakDrive.tick };
}
export function cueScan(
  root: HTMLElement,
  jump: (tick: number) => void,
  onFit: (r: BeamScan, width: boolean) => void,
) {
  const el = (id: string) => root.querySelector<HTMLElement>('#mi-beam-' + id)!;
  const review = el('review'),
    status = el('scan-status'),
    result = el('scan-result');
  const scan = el('scan') as HTMLButtonElement,
    go = el('scan-jump') as HTMLButtonElement,
    save = el('scan-save');
  const graph = review.querySelector('canvas')!;
  const centerCurve = el('gap-trace').querySelector('canvas')!;
  const sizeCurve = el('width-trace').querySelector('canvas')!;
  const widthPeak = el('peak-width') as HTMLButtonElement;
  widthPeak.onclick = () => {
    if (report?.peakDiameter && !locked) jump(report.peakDiameter.tick);
  };
  const peak = el('peak') as HTMLButtonElement;
  peak.onclick = () => {
    if (report?.peakGap && !locked) jump(report.peakGap.tick);
  };
  let input: BeamScanInput | undefined, worker: Worker | undefined, report: BeamScan | undefined;
  let age = 0,
    locked = false;
  function stop() {
    worker?.terminate();
    worker = undefined;
    scan.textContent = 'Scan whole cue';
  }
  function clear() {
    stop();
    input = report = undefined;
    review.hidden = result.hidden = go.hidden = save.hidden = true;
    el('findings').textContent = el('stats').textContent = '';
    status.textContent = 'Compare both rigs from cue start.';
  }
  function ceiling(max: number) {
    const step = max <= 0.1 ? 0.01 : max <= 1 ? 0.1 : 0.5;
    return +Math.max(step, Math.ceil(max / step) * step).toFixed(2);
  }
  function draw(r: BeamScan) {
    const g = graph.getContext('2d')!,
      w = graph.width;
    g.clearRect(0, 0, w, 64);
    const scale = w / r.bins.length;
    const color = (strike: boolean, shade: boolean, both: number, mismatch: boolean) =>
      strike ? '#ff837b' : shade ? '#ffca79' : mismatch ? '#bea6ff' : both ? '#51cdb9' : '#3e475e';
    for (const [i, b] of r.bins.entries()) {
      const left = Math.floor(i * scale),
        width = Math.ceil((i + 1) * scale) - left;
      g.fillStyle = color(b.beforeStrike, b.beforeShade, b.clearPairs, b.mismatch);
      g.fillRect(left, 3, width, 25);
      g.fillStyle = color(b.afterStrike, b.afterShade, b.clearPairs, b.mismatch);
      g.fillRect(left, 36, width, 25);
    }
    // Use the same bin edges as the scan. With a non-integral cue
    // length, wall time divided by duration can select the previous bin.
    const bin = Math.max(
      0,
      Math.min(r.bins.length - 1, Math.floor(((age * r.rate + 1e-7) * r.bins.length) / r.frames)),
    );
    const x = Math.max(2, Math.min(w - 3, scale * (bin + 0.5)));
    g.fillStyle = '#131722';
    g.fillRect(x - 4, 0, 8, 64);
    g.fillStyle = '#fff';
    g.fillRect(x - 2, 0, 4, 64);
    for (const [curve, field, peak, fill, stroke] of [
      [centerCurve, 'gap', r.peakGap, '#554c7a', '#c4acff'],
      [sizeCurve, 'diameter', r.peakDiameter, '#245758', '#58ebce'],
    ] as const) {
      if (!peak) continue;
      const c = curve.getContext('2d')!,
        h = curve.height;
      const limit = ceiling(peak.value);
      c.clearRect(0, 0, w, h);
      c.fillStyle = '#2d3544';
      for (let i = 0; i <= 4; i++) c.fillRect(0, Math.floor(((h - 2) * i) / 4), w, 2);
      c.fillStyle = fill;
      for (let i = 0; i < r.bins.length; i++) {
        const d = r.bins[i][field];
        if (d === undefined) continue;
        const y = Math.max(2, ((h - 4) * d) / limit);
        c.fillRect(i * scale, h - y, Math.ceil(scale), y);
        c.fillStyle = stroke;
        c.fillRect(i * scale, h - y, Math.ceil(scale), 3);
        c.fillStyle = fill;
      }
      c.fillStyle = '#fff';
      c.fillRect(x - 2, 0, 4, h);
    }
    graph.setAttribute('aria-valuemax', String(r.bins.length));
    graph.setAttribute('aria-valuenow', String(1 + bin));
    graph.setAttribute('aria-valuetext', '+' + age.toFixed(3) + ' seconds');
  }
  const fit = root.querySelector<HTMLButtonElement>('#mi-beam-follow')!;
  const fitLens = el('follow-width') as HTMLButtonElement;
  let unavailable = '',
    lensUnavailable = '',
    hasPath = false,
    hasWidths = false;
  function motion(r: BeamScan) {
    const m = r.motion;
    const problem = !m ? 'No usable motion.' : 'issue' in m ? m.issue : unavailable;
    fit.disabled = !!problem || locked;
    peak.disabled = widthPeak.disabled = locked;
    const lens = r.lens;
    const reason =
      problem || lensUnavailable || (!lens ? 'No width measurements.' : 'issue' in lens ? lens.issue : '');
    fitLens.disabled = locked || !!reason;
    fitLens.textContent = hasWidths
      ? 'Refit original widths'
      : hasPath
        ? 'Add original widths'
        : 'Follow motion + width';
    fit.textContent = hasPath ? 'Refit original motion' : 'Follow original motion';
    el('lens-fit').textContent =
      reason ||
      (lens && 'keys' in lens
        ? lens.keys.length +
          ' width marks · ' +
          Math.ceil(lens.error * 1000) +
          ' mm estimated on the original fit. ' +
          (hasPath ? 'Keep your position marks. ' : '') +
          (hasWidths ? 'Replace draft widths. ' : '') +
          'Check zoom speed on site.'
        : '');

    el('fit-note').textContent =
      problem ||
      (m && 'keys' in m
        ? m.keys.length +
          ' marks · ' +
          Math.ceil(m.error * 1000) +
          ' mm max estimated fit error. Preview first, then hold and scan to measure the result.'
        : '');
  }
  fit.onclick = () => {
    if (!locked && !fit.disabled && report) onFit(report, false);
  };
  fitLens.onclick = () => {
    if (!locked && !fitLens.disabled && report) onFit(report, true);
  };
  function show(r: BeamScan) {
    motion(r);
    report = r;
    result.hidden = save.hidden = false;
    status.textContent = r.frames + ' frames · ' + r.rate + ' Hz · ' + r.duration.toFixed(3) + ' s' +
      (r.fromStart ? ' · ' + r.historyFrames + ' prior frames' : '');
    const event = problem(r);
    el('gap-trace').hidden = !r.peakGap;
    peak.hidden = !r.peakGap || event?.label === 'Largest gap';
    if (r.peakGap) {
      const mm = Math.round(r.peakGap.value * 1000);
      peak.textContent = 'Largest gap · ' + mm + ' mm';
      centerCurve.setAttribute('aria-label', 'Center gap over time, maximum ' + mm + ' mm');
      el('scale').textContent = '0–' + ceiling(r.peakGap.value) + ' m';
    }
    widthPeak.hidden = el('width-trace').hidden = !r.peakDiameter;
    if (r.peakDiameter) {
      const mm = Math.round(r.peakDiameter.value * 1000);
      widthPeak.textContent = 'Largest width gap · ' + mm + ' mm';
      sizeCurve.setAttribute('aria-label', 'Width gap over time, maximum ' + mm + ' mm');
      el('width-scale').textContent = '0–' + ceiling(r.peakDiameter.value) + ' m';
    }
    if (event) {
      go.hidden = false;
      go.disabled = locked;
      go.textContent = event.label + ' · +' + (event.tick / r.rate).toFixed(3) + ' s';
    }
    el('findings').textContent = side('Original', r.before) + '\n' + side('Receiver', r.after);
    el('stats').textContent = [
      r.peakGap && r.meanGap !== undefined
        ? `${r.clearPairs} comparable frames · max / mean gap ${r.peakGap.value.toFixed(3)} / ${r.meanGap.toFixed(3)} m`
        : 'No unblocked pair on deck',
      r.peakDiameter
        ? 'max / mean Ø change ' + r.peakDiameter.value.toFixed(3) + ' / ' + r.meanDiameter?.toFixed(3) + ' m'
        : '',
      r.zoomLimitDegPerSecond !== undefined
        ? (r.peakMotorRate
            ? 'Peak simulated zoom ' +
              +r.peakMotorRate.value.toFixed(3) +
              '°/s over ' +
              r.zoomSteps +
              ' steps'
            : 'No continuous zoom samples') +
          ' · limit ' +
          r.zoomLimitDegPerSecond +
          '°/s'
        : '',
      r.peakDrive ? 'max RGB change ' + r.peakDrive.value.toFixed(0) + '/255' : '',
      r.litMismatch + ' lit mismatches',
    ]
      .filter(Boolean)
      .join(' · ');
    draw(r);
  }
  function visit(i: number) {
    if (!report || locked) return;
    jump(report.bins[Math.min(report.bins.length - 1, Math.max(0, i))].tick);
  }
  graph.onclick = (e) => {
    if (report) visit(Math.floor((e.offsetX / graph.clientWidth) * report.bins.length));
  };
  for (const [curve, field, tick] of [
    [centerCurve, 'gap', 'gapTick'],
    [sizeCurve, 'diameter', 'diameterTick'],
  ] as const) {
    const sample = (e: MouseEvent) =>
      report?.bins[Math.floor((e.offsetX / curve.clientWidth) * report.bins.length)];
    curve.onclick = (e) => {
      const frame = sample(e)?.[tick];
      if (!locked && frame !== undefined) jump(frame);
    };
    curve.onmousemove = (e) => {
      const row = sample(e),
        frame = row?.[tick],
        v = row?.[field];
      curve.title =
        !report || frame === undefined || v === undefined
          ? 'No pair'
          : Math.round(v * 1000) + ' mm at +' + (frame / report.rate).toFixed(3) + ' s';
    };
  }
  graph.onkeydown = (e) => {
    if (!report || locked) return;
    const i = Number(graph.getAttribute('aria-valuenow')) - 1;
    const next = (
      { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: report.bins.length - 1 } as Record<string, number>
    )[e.key];
    if (typeof next === 'number') {
      e.preventDefault();
      visit(next);
    }
  };
  graph.onmousemove = (e) => {
    if (!report) return;
    const b = report.bins[Math.floor((e.offsetX / graph.clientWidth) * report.bins.length)];
    if (b) graph.title = 'Review +' + (b.tick / report.rate).toFixed(3) + ' s · ' + b.frames + ' frame(s)';
  };
  go.onclick = () => {
    const target = report && problem(report);
    if (target && !locked) jump(target.tick);
  };
  save.onclick = () => {
    if (!report || !input) return;
    const { index, source, to } = input;
    const blob = new Blob(
      [
        JSON.stringify(
          {
            format: 'open-ambilight/beam-scan-1',
            cueIndex: index,
            source,
            to,
            basis:
              (report.fromStart ? 'Virtual motor targets from show start' : 'Virtual motor targets from cue entry') +
              ', before channel rounding. Authored scenery, unmasked samples. RGB drive is not illuminance.',
            ...report,
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'beam-scan-' + (index + 1) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  };
  scan.onclick = () => {
    if (worker) {
      stop();
      status.textContent = 'Scan stopped.';
      return;
    }
    if (!input || locked) return;
    result.hidden = go.hidden = save.hidden = true;
    report = undefined;
    scan.textContent = 'Stop scan';
    status.textContent = 'Rehearsing both rigs…';
    const fail = (s: string) => {
      stop();
      status.textContent = s;
    };
    try {
      const w = (worker = new Worker(new URL('./cadBeamScan.worker.ts', import.meta.url), {
        type: 'module',
      }));
      w.onmessage = ({ data }: MessageEvent<BeamScanMessage>) => {
        if (w !== worker) return;
        if ('progress' in data) {
          status.textContent = 'Scanning · ' + Math.round(data.progress * 100) + '%';
          return;
        }
        stop();
        if ('error' in data) fail(data.error);
        else show(data.result);
      };
      w.onerror = (e) => {
        if (w === worker) fail(e.message || 'Scan failed.');
      };
      w.postMessage(input);
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Could not start scan.');
    }
  };
  clear();
  return {
    clear,
    draft(dirty: boolean) {
      el('unheld').hidden = !dirty;
    },
    update(
      next: BeamScanInput | undefined,
      busy: boolean,
      time: number,
      issue?: string,
      widthIssue?: string,
      path = false,
      widths = false,
    ) {
      lensUnavailable = widthIssue ?? '';
      hasPath = path;
      hasWidths = widths;
      unavailable = issue ?? '';
      if (!next) {
        clear();
        return;
      }
      if (
        !input ||
        input.after !== next.after ||
        input.index !== next.index ||
        input.source !== next.source ||
        input.to !== next.to ||
        input.fromStart !== next.fromStart ||
        input.music !== next.music
      )
        clear();
      if (!input && next.fromStart) status.textContent = 'Carry prior motion into both rigs.';
      input = next;
      age = time;
      locked = busy;
      review.hidden = false;
      scan.disabled = busy && !worker;
      go.disabled = busy;
      graph.setAttribute('aria-disabled', String(busy));
      if (report) {
        motion(report);
        draw(report);
      }
    },
  };
}
