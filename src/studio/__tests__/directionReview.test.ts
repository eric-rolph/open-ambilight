import { describe, expect, it } from 'vitest';
import { directionReview } from '../directionReview';
import { builtIn, chapters, validateConcept } from '../score';

function sample() {
  const looks = builtIn('prism').looks;
  const gestures = ['wash', 'mirror', 'fan', 'impact'] as const;
  const bodies = ['#ff0000', '#00ff00', '#0000ff', '#ff0000', '#00ff00'];
  for (const [i, look] of looks.entries()) {
    look.colors = ['#000000', bodies[i % 5], '#ffffff'];
    if (i % 5 >= 3) look.colors[2] = '#998866';
    look.effect = gestures[i % 4];
    look.lead = i % 2 ? 'center' : 'truss';
  }
  looks[6].lead = 'wings';
  return looks;
}

describe('Director design review', () => {
  it('accepts four gestures, five palettes and three visible body hues at the threshold', () => {
    const looks = sample();
    const original = structuredClone(looks);
    expect(directionReview(looks, 3, 'Vivid')).toEqual([]);
    expect(looks).toEqual(original);
    for (const look of looks) {
      if (look.effect === 'impact') look.effect = 'mirror';
      if (look.scene === 'suspense') look.colors[2] = '#FFFFFF';
    }
    expect(directionReview(looks, 3, 'Vivid')).toEqual([
      expect.stringMatching(/four gestures/),
      expect.stringMatching(/five distinct section palettes/),
    ]);
  });

  it('counts only visible body hues on colorful briefs and respects a restricted palette', () => {
    const looks = sample();
    for (const look of looks) {
      look.colors[0] = look.colors[1];
      look.colors[1] = look.scene === 'intro' ? '#777777' : '#ff0011';
    }
    looks[1].colors[1] = '#ff1100';
    looks[2].colors[1] = '#00ff00';
    for (const brief of ['VIVID contrast', 'colorful', 'colourful', 'spectrum', 'rainbow']) {
      expect(directionReview(looks, 3, brief)).toEqual([expect.stringMatching(/three lead hues/)]);
    }
    for (const brief of ['', 'intimate', 'vivid neutral', 'monochrome spectrum', 'monochromatic rainbow']) {
      expect(directionReview(looks, 3, brief)).toEqual([]);
    }
  });

  it('requires a handoff only on a rig with alternatives and separate peak leads at three groups', () => {
    const looks = sample();
    for (const look of looks) look.lead = 'center';
    expect(directionReview(looks, 1, '')).toEqual([]);
    expect(directionReview(looks, 2, '')).toEqual([expect.stringMatching(/every section/)]);
    looks[1].lead = 'truss';
    expect(directionReview(looks, 2, '')).toEqual([]);
    expect(directionReview(looks, 3, '')).toEqual([expect.stringMatching(/share a lead/)]);
  });

  it('catches repeated peak designs regardless of order and hex letter case', () => {
    const looks = sample();
    looks[6].effect = looks[4].effect;
    looks[6].colors = ['#000000', '#00FF00', '#998866'];
    expect(directionReview(looks.reverse(), 3, '')).toEqual([
      expect.stringMatching(/repeat a gesture/),
      expect.stringMatching(/repeat a palette/),
    ]);
  });
});

describe('Generated section contract', () => {
  it('orders all eight sections and rejects omissions, duplicate, extra and unknown sections', () => {
    const score = { ...builtIn('prism'), model: 'mock-model' };
    const looks = sample();
    expect(validateConcept({ ...score, looks: [...looks].reverse() }).looks.map((look) => look.scene)).toEqual(chapters);
    for (const malformed of [
      looks.slice(1),
      [...looks, looks[0]],
      [...looks, { ...looks[0], scene: 'bonus' }],
      [looks[1], ...looks.slice(1)],
      [{ ...looks[0], scene: 'bonus' }, ...looks.slice(1)],
    ]) {
      expect(() => validateConcept({ ...score, looks: malformed })).toThrow(/eight distinct chapters/);
    }
  });

  it('validates leads against the actual patch and rejects sparse color triples', () => {
    const score = { ...builtIn('prism'), model: 'mock-model', looks: sample() };
    expect(validateConcept(score, ['center', 'truss', 'wings']).looks).toEqual(score.looks);
    expect(() => validateConcept(score, ['truss', 'center'])).toThrow(/unavailable lead group.*wings/);
    expect(() => validateConcept(score, [])).toThrow(/unavailable lead group/);
    score.looks[0].colors = new Array(3) as [string, string, string];
    expect(() => validateConcept(score)).toThrow(/Invalid intro/);
  });
});
