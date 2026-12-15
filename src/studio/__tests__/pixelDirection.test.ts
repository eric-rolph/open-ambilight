import { describe, expect, it } from 'vitest';
import { exactPixels, pixelFields } from '../pixelDirection';

describe('Keeping exact pixel controls in AI drafts', () => {
  it('recognizes a spoken absolute speed and simultaneous assignments', () => {
    expect(exactPixels('Set the pattern to Blades at exactly 92 speed. Keep the wall intact.',1,pixelFields))
      .toEqual({speed:92});
    expect(exactPixels('Speed to exactly −200, level = 0%, detail=8 and music response at exactly 64%.',1,pixelFields))
      .toEqual({speed:-200,level:0,detail:8,response:64});
  });

  it('respects protected fields and limits across a selection', () => {
    expect(exactPixels('Speed=100, level=20',1,['level'])).toEqual({level:20});
    expect(exactPixels('Detail=9, speed=-210, response=101%',1,pixelFields)).toEqual({});
    expect(exactPixels('Set speed=50 on cue 2.',3,pixelFields)).toEqual({});
    expect(exactPixels('All selected cues, speed=50.',32,pixelFields)).toEqual({speed:50});
  });

  it.each(["Don’t use speed=50", 'Not exactly 92 speed', 'Speed=30 or 60', 'Speed=20 to 50', 'Speed=20-50',
    'Speed=30.5', 'Level=75% faster', 'Speed=40, speed=80', 'Level at most 20%', 'Detail 5', 'Start at speed=30 then slow'])
  ('leaves ambiguous or relative directions to the model (%s)', text => {
    expect(exactPixels(text,1,pixelFields)).toEqual({});
  });
});
