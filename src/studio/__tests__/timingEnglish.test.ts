import { describe, expect, it } from 'vitest';
import { draftTiming } from '../timingEnglish';
import { editTiming } from '../timingPlan';
import { createShow } from '../presets';

describe('Offline English timing drafts', () => {
  it.each([
    ['Use a four beat fade, sweep from left to right with 40 percent stagger', 'fade 4 beats\nwave left 40'],
    [
      'Move first, then bring up intensity over two seconds',
      'fade 2 seconds\nlane position 0 50 smooth\nlane up 50 100 smooth',
    ],
    [
      'Delay color until 60 percent, snap the beam at 75 percent',
      'lane color 60 100 smooth\nlane beam 75 75 hold',
    ],
    ['Bring side towers in over the last half', 'group wings 50 100'],
    ['Design a gentle 8 beat transition for the breakdown', 'preset drift\nfade 8 beats'],
    ['Set position from 20 to 80 percent, smooth', 'lane position 20 80 smooth'],
    ['Use a two-beat fade, sweep from center out with 35% stagger', 'fade 2 beats\nwave center 35'],
    [
      'Set color from 0 to 65%, then bring side towers in over the last half',
      'lane color 0 65 smooth\ngroup wings 50 100',
    ],
    ['Please set the fade to 2.125 seconds.', 'fade 2.125 seconds'],
    ['Sweep from right to left by 22.5%', 'wave right 22.5'],
    ['Delay colour until 0.125%, use the bloom preset', 'preset bloom\nlane color 0.125 100 smooth'],
    ['Use a half beat fade and finish intensity down by 45%', 'fade 0.5 beats\nlane down 0 45 smooth'],
    ['Set pan and tilt from 25% to 100%, ease out', 'lane position 25 100 out'],
    ['Set zoom and gobo from 20 to 60 linear; wave edges in', 'lane beam 20 60 linear\nwave edges 40'],
    [
      'Start center stage at 20%, bring footlights in over the first quarter',
      'group center 20 100\ngroup floor 0 25',
    ],
    ['Stagger in reverse order by 80%', 'wave reverse 80'],
    ['Fade over four beats', 'fade 4 beats'],
    ['Make a two second fade', 'fade 2 seconds'],
    ['Set the crossfade to 1.5secs', 'fade 1.5 seconds'],
  ])('translates %s into valid editable commands', (phrase, expected) => {
    const commands = draftTiming(phrase);
    expect(commands).toBe(expected);
    expect(() => editTiming(createShow(), [0, 1], commands)).not.toThrow();
  });

  it('leaves the tempo-specific limit and cue selection to the desk', () => {
    const s = createShow();
    s.bpm = 40;
    expect(() => editTiming(s, [1], draftTiming('Fade over 81 beats'))).toThrow(/120 seconds/);
    const next = editTiming(s, [2], draftTiming('Fade over 4 beats'));
    expect(next.cues[2].fade).toBe(6);
    expect(next.cues[1]).toBe(s.cues[1]);
  });

  it('fails closed on unknown clauses, conflicts, altered scope and invalid numbers', () => {
    for (const phrase of [
      '',
      ' '.repeat(50),
      'x'.repeat(1601),
      'the weather',
      'do not fade over two seconds',
      'Use a two beat fade, trigger cue 5',
      'set color from 10 to 100 on cue 3',
      'set intensity from 10 to 80',
      'set level from 0 to 80',
      'delay color until 50% and change the hue',
      'Move first then bring up intensity then fire flash',
      'Fade over 1 second and fade over 2 beats',
      'preset drift, use a sweep preset',
      'sweep left to right, sweep right to left',
      'delay color until 20% and snap colour at 80%',
      'set the wings from 0 to 50, bring side towers in over the last half',
      'snap beam at 60%, smooth',
      'set position from 80% to 10%',
      'set color from 0 to 101%',
      'delay color until -20%',
      'delay color until 20.12345%',
      'stagger from right to left by 91%',
      'set position from NaN to 50%',
      'wave together 35',
      'wave random 35',
      'fade 121 seconds',
      'fade 481 beats',
      'fade 4% beats',
      'set floor from 0 to 100, smooth',
      'use a two beat fade on the first cue',
      'fade 2 seconds and',
    ])
      expect(() => draftTiming(phrase), phrase).toThrow();
  });
});
