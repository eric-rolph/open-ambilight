import { describe, expect, it } from 'vitest';
import { computeFixtureLedCoords, createStagePreset, renderStageFixtures } from '../stageDesigner';
import {
  AI_PROVIDER_CATALOG,
  buildCompactCuePrompt,
  buildOfflineCueSheet,
  normalizeCueSheet,
  selectActiveAiCue,
} from '../aiShowDirector';
import {
  buildOfflinePromptDesign,
  HOLIDAY_DESIGNS,
  normalizePromptedDesign,
  renderHolidayDesignOnStage,
} from '../holidayDesigner';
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
  it('keeps prompt compact (~500 tokens) for free-tier AI quotas', () => {
    const prompt = buildCompactCuePrompt('A Moment Apart', 'ODESZA');
    expect(prompt.length).toBeLessThan(2600);
    expect(prompt).toContain('A Moment Apart');
    expect(prompt).toContain('ODESZA');
  });

  it('normalizes bespoke AI hex palettes, continuous Lighting DNA, transitions & smart texture pairing', () => {
    const sheet = normalizeCueSheet(
      {
        genre: 'classical_cinematic',
        palette: 'arctic_beam',
        customPalette: ['#FFC107', '#B2FFFC', '#4CAF50'],
        bpm: 112,
        storyArc: 'Cathedral build into golden apex',
        cues: [
          {
            atSec: 0,
            section: 'breakdown',
            label: 'Intro',
            wash: 'canyon_wash',
            phaser: 'orchestral_swell',
            accent: 'none',
            texture: 'none',
            symmetry: 'linear',
            transition: 'smooth_fade',
            sparkle: 0.65,
            strobe: 0.0,
            contrast: 0.7,
            speed: 0.6,
            decay: 0.75,
          },
          {
            atSec: 40,
            section: 'drop',
            label: 'Apex',
            wash: 'velvet_void',
            phaser: 'dnb_razor_scan',
            accent: 'blinders',
            texture: 'none',
            symmetry: 'center_wings',
            transition: 'blackout_slam',
            sparkle: 0.2,
            strobe: 0.85,
            speed: 1.5,
          },
        ],
      },
      'Time',
      'Hans Zimmer',
      'cloudflare'
    );
    expect(sheet.customPalette).toEqual(['#ffc107', '#b2fffc', '#4caf50']);
    expect(sheet.cues[0].texture).toBe('fairy_twinkle'); // auto-paired from high sparkle!
    expect(sheet.cues[0].transition).toBe('smooth_fade');
    expect(sheet.cues[1].texture).toBe('camera_pop_strobe'); // auto-paired from high strobe on drop!
    expect(sheet.cues[1].transition).toBe('blackout_slam');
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

describe('v4.3 Architectural House Designer, 16-Show Holiday Package & Prompt Pre-Viz', () => {
  it('computes valid 2D coordinates for all 3 exterior House presets (gable, window, tree, pathway)', () => {
    for (const preset of ['classic_house', 'modern_home', 'holiday_yard']) {
      const fixtures = createStagePreset(preset);
      expect(fixtures.length).toBeGreaterThanOrEqual(7);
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

  it('renders all 16 Holiday & Festival designs cleanly onto Classic House with hardware primaryPixels', () => {
    expect(HOLIDAY_DESIGNS.length).toBeGreaterThanOrEqual(16);
    const house = createStagePreset('classic_house');
    for (const design of HOLIDAY_DESIGNS) {
      const res = renderHolidayDesignOnStage(house, design, 1.5);
      expect(res.rendered).toHaveLength(house.length);
      expect(res.primaryPixels.length).toBeGreaterThan(50);
      const maxVal = res.primaryPixels.reduce((m, [r, g, b]) => Math.max(m, r, g, b), 0);
      expect(maxVal).toBeGreaterThan(0.05);
    }
  });

  it('synthesizes multi-zone holiday & architectural designs from natural-language prompts and sanitizes AI JSON', () => {
    const spooky = buildOfflinePromptDesign(
      'Spooky Halloween mansion with purple eaves and white lightning flashes on the roof'
    );
    expect(spooky.holidayTag).toBe('Halloween');
    expect(spooky.motion).toBe('lightning_storm');
    expect(spooky.zones?.truss?.motion).toBe('lightning_storm');

    const xmas = buildOfflinePromptDesign(
      'Victorian Christmas house with warm gold eaves and icy blue icicles dripping on columns'
    );
    expect(xmas.zones?.rim?.motion).toBe('icicle_drip');
    expect(xmas.zones?.center?.motion).toBe('architectural_pools');

    const normalized = normalizePromptedDesign(
      {
        name: 'Diwali Gold Manor',
        palette: ['#ff9f1c', 'bad-hex', '#e11d74'],
        motion: 'flicker_hearth',
        speed: 99,
        zones: { truss: { palette: ['#ffd166'], motion: 'twinkle' } },
      },
      'Diwali gold',
      'cloudflare'
    );
    expect(normalized.palette).toEqual(['#ff9f1c', '#e11d74']);
    expect(normalized.speed).toBe(2.5);
    expect(normalized.zones?.truss?.motion).toBe('twinkle');
  });
});
