import { lens, projectedName } from './heads';
import type { Frame } from './engine';
import { frameArea } from './framing';
import type { Show } from './model';
import type { DetailLane } from './transition';
import { nameOf } from './timingDesk';

const degrees = (v: number) => v.toFixed(1) + '°';
const percent = (v: number) => Math.round(100 * v) + '%';

/** Inspect actual rendered values. The lane progress bar alone cannot tell
 * whether two endpoints differ, or a fixture is dark during the transition. */
export function readTimingProbe(show: Show, index: number, frame: Frame, black: boolean) {
  const out = document.getElementById('it-live'),
    fixture = show.fixtures[index];
  if (!out || out.hidden || !fixture) return;
  const lane = out.dataset.lane as DetailLane;
  const aim = frame.aim.get(fixture.id);
  const rgb = frame.rgb.get(fixture.id);
  const k = Math.max(0, Math.min(fixture.ledCount - 1, Number(out.dataset.pixel) || 0)) * 3;
  const r = rgb?.[k] ?? 0,
    g = rgb?.[k + 1] ?? 0,
    b = rgb?.[k + 2] ?? 0;
  const axis = () => {
    if (black) return 'Blackout';
    if (!fixture.enabled) return 'Muted';
    if (!show.master || !show.levels[fixture.group]) return 'Master down';
    if (lane === 'color') return 'RGB ' + r + ' / ' + g + ' / ' + b;
    if (lane === 'up' || lane === 'down') return 'Peak ' + percent(Math.max(r, g, b) / 255);
    if (!aim) return 'No beam';
    switch (lane) {
      case 'pan':
      case 'tilt':
        return nameOf(lane) + ' ' + degrees(aim[lane]);
      case 'position':
        return 'Pan ' + degrees(aim.pan) + ' · Tilt ' + degrees(aim.tilt);
      case 'framing':
        return 'Frame ' + percent(aim.framing ? frameArea(aim.framing) : 1) + ' open';
      case 'gobo':
        return 'Gobo · ' + projectedName(aim.gobo);
      case 'zoom':
        return 'Zoom ' + degrees(aim.zoom ?? lens(fixture));
      case 'iris':
        return 'Iris ' + percent(aim.iris ?? 1);
      case 'frost':
        return 'Frost ' + percent(aim.frost ?? 0);
      case 'beam':
        return 'Iris ' + percent(aim.iris ?? 1) + ' · Frost ' + percent(aim.frost ?? 0);
    }
  };
  out.querySelector('i')!.style.backgroundColor = `rgb(${r},${g},${b})`;
  const value = axis();
  const label = '#' + (index + 1) + (fixture.ledCount > 1 ? ' · Pixel ' + (k / 3 + 1) : '');
  const number = out.querySelector('span')!,
    reading = out.querySelector('b')!;
  if (number.textContent !== label) number.textContent = label;
  if (reading.textContent !== value) reading.textContent = value;
}
