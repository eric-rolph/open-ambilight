import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { CueStack } from '../cueStack';
import { createShow } from '../presets';
import type { SetRun } from '../setRun';

afterEach(() => vi.unstubAllGlobals());

// Use the actual monitor with text-only test elements. No popup or timers.
async function monitor() {
  const body = { innerHTML: '', toggleAttribute: vi.fn() };
  const nodes = new Map<string, { textContent: string; style: { width: string }; hidden: boolean }>();
  const field = (id: string) => {
    if (!nodes.has(id)) nodes.set(id, { textContent: '', style: { width: '' }, hidden: false });
    return nodes.get(id)!;
  };
  const doc = { body, head: { insertAdjacentHTML: vi.fn() }, getElementById: field, hidden: false };
  const popup = { document: doc, closed: false, close: vi.fn() };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { open: () => popup });
  const { CueMonitor } = await import('../desk');
  const display = new CueMonitor();
  display.open();
  const s = createShow('strip120');
  s.cues = s.cues.slice(0, 3);
  s.cues[0].notes = '<operator>\nOnly text';
  s.cues[0].fade = 2;
  s.cues[1].trigger = { kind: 'time', value: 2 };
  s.cues[1].notes = 'Walk on';
  s.cues[2].trigger = { kind: 'hit', signal: 'kick', value: 60 };
  const stack = new CueStack(s.cues);
  let now = 0;
  const render = (black = false, run?: SetRun) =>
    display.update((now += 100), s, 1, 35, true, black, 0, '', run, stack);
  return { body, field, s, display, stack, render, text: (id: string) => field(id).textContent };
}

describe('Second-screen cue monitor', () => {
  it('shows first GO, target notes, countdown, held fade and blackout independently of timeline or queue', async () => {
    const { body, field, stack, render, text } = await monitor();
    render();
    expect(text('state')).toContain('Program · Live stack');
    expect(text('cue')).toContain('01  Intro');
    expect(text('notes')).toBe('<operator>\nOnly text');
    expect(body.innerHTML).not.toContain('<operator>');
    expect(text('standby')).toContain('GO 01');
    expect(text('until')).toBe('Manual GO');
    stack.go(0);
    stack.tick(500, 120);
    render();
    expect(text('standby')).toContain('Auto 02');
    expect(text('nextNotes')).toBe('Walk on');
    expect(text('until')).toContain('1.50 s left');
    expect(field('fill').style.width).toBe('25%');
    stack.pause();
    render(true);
    expect(text('state')).toContain('Paused');
    expect(text('state')).toContain('Fade 25%');
    expect(field('black').hidden).toBe(false);
    stack.hold();
    render();
    expect(field('black').hidden).toBe(true);
    expect(text('until')).toBe('Manual GO');
  });
  it('reports threshold and input, then clears the standby at the end without wrapping', async () => {
    const { field, stack, render, text } = await monitor();
    stack.go(0, 1);
    stack.tick(100, 120, { ...EMPTY_AUDIO_ANALYSIS, active: true, kickOnset: 0.3 });
    render();
    expect(text('state')).toContain('Listening');
    expect(text('until')).toBe('Kick 60% · 30% input');
    expect(field('fill').style.width).toBe('50%');
    stack.tick(200, 120, { ...EMPTY_AUDIO_ANALYSIS, active: true, kickOnset: 0.7 });
    render();
    expect(text('cue')).toContain('03');
    expect(text('next')).toBe('End of stack');
    expect(text('nextNotes')).toBe('');
    expect(text('until')).toBe('');
  });
  it('preserves song notes and distinguishes stack end from the next song and ordinary timeline cues', async () => {
    const { stack, render, text, display, s } = await monitor();
    const run = {
      index: 0,
      list: { items: [{}, {}] },
      item: { name: 'Opener', notes: 'House down' },
      standby: 1,
      nextItem: { name: 'Outro', notes: 'Finale' },
      transition: 'Auto next',
    } as SetRun;
    render(false, run);
    expect(text('show')).toContain('01 / 02');
    expect(text('notes')).toBe('House down\n<operator>\nOnly text');
    stack.go(0, 2);
    render(false, run);
    expect(text('standby')).toBe('Standby song');
    expect(text('next')).toBe('02  Outro');
    expect(text('nextNotes')).toBe('Finale');
    expect(text('until')).toBe('Manual GO');
    display.update(500, s, 0, 0, true, false);
    expect(text('state')).toContain('Following track');
    expect(text('standby')).toBe('Next cue');
    expect(text('nextNotes')).toBe('Walk on');
  });
});
