import { describe, expect, it } from 'vitest';
import { computeFixtureLedCoords, createStagePreset, renderStageFixtures } from '../stageDesigner';
import {
  AI_PROVIDER_CATALOG,
  buildCompactCuePrompt,
  buildOfflineCueSheet,
  selectActiveAiCue,
} from '../aiShowDirector';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ConcertRigConfig, RGB } from '../../types';

describe('v4.0 2D Stage & Object Designer Engine', () => {
  it('computes valid normalized 2D (x,y) coordinates for all 6 fixture kinds across all 4 presets', () => {
    for (const preset of ['5x24_desk', 'red_rocks_stage', 'smart_living_room', 'dj_booth']) {
      const fixtures = createStagePreset(preset);
      expect(fixtures.length).toBeGreaterThanOrEqual(5);
      for (const fix of fixtures) {
        const coords = computeFixtureLedCoords(fix);
        expect(coords).toHaveLength(fix.ledCount);
        for (const pt of coords) {
          expect(pt.x).toBeGreaterThanOrEqual(0);
          expect(pt.x).toBeLessThanOrEqual(1);
          expect(pt.y).toBeGreaterThanOrEqual(0);
          expect(pt.y).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('respects AI Fixture Group masking on the 2D stage and outputs 120 primary LEDs for 5x24 desk', () => {
    const fixtures = createStagePreset('5x24_desk');
    const white: RGB[] = Array.from({ length: 120 }, () => [1, 1, 1] as RGB);
    const rig: ConcertRigConfig = {
      genre: 'edm_redrocks',
      palette: 'red_rocks',
      wash: 'canyon_wash',
      phaser: 'squeeze_fanout',
      accent: 'none',
      symmetry: 'center_wings',
      autoEvolve: false,
      evolveBeats: 16,
      useSectionDirector: true,
      negativeSpaceScaling: true,
      pitchSynesthesia: true,
    };

    const res = renderStageFixtures(fixtures, white, EMPTY_AUDIO_ANALYSIS, rig, ['center'], 1.0);
    expect(res.primaryPixels).toHaveLength(120);
    const centerFix = res.rendered.find((r) => r.fixture.group === 'center')!;
    const floorFix = res.rendered.find((r) => r.fixture.group === 'floor')!;
    expect(centerFix.pixels[0][0]).toBeGreaterThan(0.9);
    expect(floorFix.pixels[0][0]).toBeLessThan(0.2);
  });
});

describe('v4.0 Ultra-Low-Token AI Song-to-Cue-Sheet Director', () => {
  it('keeps prompt compact (~400 tokens) for free-tier AI quotas', () => {
    const prompt = buildCompactCuePrompt('A Moment Apart', 'ODESZA');
    expect(prompt.length).toBeLessThan(1900);
    expect(prompt).toContain('A Moment Apart');
    expect(prompt).toContain('ODESZA');
  });

  it('builds genre-authentic cue sheets offline for Lo-Fi, Rock, House, ODESZA & EDM', () => {
    expect(buildOfflineCueSheet('Lofi Rain Study', 'ChilledCow').genre).toBe('lofi_acoustic');
    expect(buildOfflineCueSheet('Enter Sandman', 'Metallica').genre).toBe('rock_metal');
    expect(buildOfflineCueSheet('Around the World', 'Daft Punk').genre).toBe('house_club');
    expect(buildOfflineCueSheet('A Moment Apart', 'ODESZA').palette).toBe('odesza_gold');
    expect(buildOfflineCueSheet('Bass Canyon', 'Excision').genre).toBe('edm_redrocks');
  });

  it('selects cues by timeline when audio is idle, and locks directly to live song sections with 16-beat phrase rotation when active', () => {
    const sheet = buildOfflineCueSheet('A Moment Apart', 'ODESZA');
    // Without live audio: steps by elapsed seconds
    expect(selectActiveAiCue(sheet, 5).cueIndex).toBe(0);
    expect(selectActiveAiCue(sheet, 40).cueIndex).toBe(1);

    // With live audio: locks directly to matching breakdown/verse/build/drop cue regardless of timestamp
    expect(selectActiveAiCue(sheet, 120, 'breakdown', 0).cue.section).toBe('breakdown');
    expect(selectActiveAiCue(sheet, 5, 'verse', 0).cue.section).toBe('verse');
    expect(selectActiveAiCue(sheet, 5, 'build', 0).cue.section).toBe('build');

    const dropPhrase1 = selectActiveAiCue(sheet, 5, 'drop', 0);
    const dropPhrase2 = selectActiveAiCue(sheet, 5, 'drop', 16);
    expect(dropPhrase1.cue.section).toBe('drop');
    expect(dropPhrase2.cue.section).toBe('drop');
    expect(dropPhrase2.cueIndex).not.toBe(dropPhrase1.cueIndex);
  });

  it('supports flexible style directives, compactness budgets & custom prompt templates across 6 AI providers', () => {
    expect(AI_PROVIDER_CATALOG[0].id).toBe('cloudflare');
    expect(AI_PROVIDER_CATALOG.map((p) => p.id)).toContain('openai_compat');

    const withDir = buildCompactCuePrompt('Levels', 'Avicii', 'festival', 'Heavy lasers and pyro', 'rich');
    expect(withDir).toContain('Heavy lasers and pyro');
    expect(withDir).toContain('6 cues');

    const custom = buildCompactCuePrompt(
      'Strobe',
      'Deadmau5',
      '',
      'Slow build',
      'compact',
      'CUSTOM {{track}} by {{artist}} | {{directive}}'
    );
    expect(custom).toBe('CUSTOM Strobe by Deadmau5 | Slow build');
  });
});
