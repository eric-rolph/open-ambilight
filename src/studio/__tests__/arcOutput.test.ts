import { describe, expect, it, vi } from 'vitest';
import { gradientOf } from '../arcGraph';
import { arcColors, neutralArc } from '../arcLook';
import { exportCueCsv } from '../exchange';
import { fxSections, scoreFx } from '../fxScore';
import { cueDetails } from '../paper';
import { createShow, makeLayer } from '../presets';
import { designSongPage } from '../songPlaybacks';

vi.mock('../ui', () => ({ pad: vi.fn(), clock: vi.fn() }));

function score(keepColor: boolean) {
  const s = createShow('arena');
  s.cues[1].name = 'Groove';
  s.cues[3].name = 'Drop';
  for (const c of s.cues) {
    c.notes = '';
    c.arc = { ...neutralArc(), palette: 'glacier' };
    c.layers = [
      makeLayer({ name: 'Muted', enabled: false }),
      makeLayer({
        name: 'Lead · Water',
        effect: 'pixels',
        colors: ['#ee7711', '#dd2288', '#1166aa'],
        ...(keepColor ? { keepColor: true } : {}),
      }),
      makeLayer({ name: 'Muted upper', enabled: false }),
    ];
  }
  return s;
}

describe('Song arc colors beyond the cue editor', () => {
  it.each([false, true])(
    'carries visible lead colors into the ribbon, paper, effects and playback copies (keep color %s)',
    (keep) => {
      const s = score(keep);
      const before = structuredClone(s);
      const cue = s.cues[3];
      const [shadow, body, accent] = arcColors('glacier')!;
      const colors = keep ? [...cue.layers[1].colors] : [body, accent, shadow];
      expect(gradientOf(cue)).toContain(colors.join(','));
      const sheet = cueDetails(s)[3];
      expect(sheet.palettes).toEqual([colors]);
      expect(exportCueCsv(s)).toContain(colors.join(' '));
      expect(fxSections(s)[3].accent).toBe(colors[1]);
      expect(scoreFx(s, 'winter').find((c) => c.kind === 'confetti' && c.start === cue.time)?.color).toBe(
        colors[1],
      );

      const { executors } = designSongPage(s, 1);
      const impact = executors.find((x) => x.name === 'First impact')!.steps[0];
      expect(impact.layers[0].colors).toEqual(colors);
      expect(impact.arc).toBeUndefined();
      const relay = executors.find((x) => x.name === 'Stereo relay')!;
      expect(relay.steps[1].layers[0].colors).toEqual([colors[1], colors[2], colors[0]]);
      expect(executors.find((x) => x.name === 'Hold back')!.steps[0].layers[0].colors).toEqual(
        Array(3).fill('#000000'),
      );
      impact.layers[0].colors[0] = '#ffffff';
      sheet.palettes[0][0] = '#ffffff';
      expect(s).toEqual(before);
    },
  );

  it('leaves silent cues without printed colors and preserves the fallback FX accent', () => {
    const s = score(false);
    s.cues[0].layers[1].enabled = false;
    expect(cueDetails(s)[0].palettes).toHaveLength(0);
    expect(fxSections(s)[0].accent).toBe('#70ddff');
  });
});
