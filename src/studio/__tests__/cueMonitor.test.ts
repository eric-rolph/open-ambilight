import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { CueStack } from '../cueStack';
import { createShow } from '../presets';
import type { SetRun } from '../setRun';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Use the actual monitor with text-only test elements. No popup or timers.
async function monitor() {
  const body = { innerHTML: '', toggleAttribute: vi.fn() };
  const nodes = new Map<string, { textContent: string; style: { width: string }; hidden: boolean; setAttribute: ReturnType<typeof vi.fn> }>();
  const field = (id: string) => {
    if (!nodes.has(id)) nodes.set(id, { textContent: '', style: { width: '' }, hidden: false, setAttribute: vi.fn() });
    return nodes.get(id)!;
  };
  const doc = { body, documentElement: { lang: '' }, head: { insertAdjacentHTML: vi.fn() }, getElementById: field, hidden: false };
  let watch: () => void;
  const popup = {
    document: doc, closed: false, close: vi.fn(), focus: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    setInterval: (cb: () => void) => { watch = cb; return 42; }, clearInterval: vi.fn(),
  };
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
  return { body, field, s, display, stack, render, popup, tick: () => watch(), text: (id: string) => field(id).textContent };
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
    display.update(400, s, 2, 119, true, false, undefined, 'LTC locked', run, undefined, {
      playing: false, output: false, source: 'external', locked: true,
    });
    expect(text('until')).toBe('Timecode hold');
    display.update(500, s, 0, 0, true, false);
    expect(text('state')).toContain('Following track');
    expect(text('standby')).toBe('Next cue');
    expect(text('nextNotes')).toBe('Walk on');
  });
  it('reports transport separately from output, frozen clock, queued launches and manual standby', async () => {
    const { s, display, text, field } = await monitor();
    const paused = { playing: false, output: false, source: 'timeline' } as const;
    s.cues[0].callNumber = 0.25;
    s.cues[1].time = 4.456;
    display.update(0, s, 0, 2, true, false, undefined, '', undefined, undefined, paused);
    expect(text('cue')).toBe('0.25  Intro');
    expect(text('output')).toBe('Preview');
    expect(text('transport')).toBe('Paused');
    expect(text('until')).toBe('00:02.46');
    display.update(100, s, 0, 2, false, true, undefined, '', undefined, undefined, { ...paused, playing: true, output: true });
    expect(text('output')).toBe('Output connected');
    expect(text('transport')).toContain('Cue held');
    expect(text('until')).toBe('Manual GO');
    expect(field('black').hidden).toBe(false);
    display.update(200, s, 0, 2, false, false, 2, '', undefined, undefined, { ...paused, queuedAt: 705 });
    expect(text('standby')).toBe('Queued cue');
    expect(text('next')).toContain(s.cues[2].name);
    expect(text('until')).toBe('00:00.51');
    display.update(300, s, 0, 2, true, false, undefined, 'LTC held', undefined, undefined, { ...paused, source: 'external', locked: false });
    expect(text('until')).toBe('Awaiting clock');
    expect(text('state')).toContain('LTC held');
    display.update(400, s, 0, 2, true, false, undefined, 'MTC 25', undefined, undefined, { ...paused, source: 'external', locked: true });
    expect(text('transport')).toBe('Clock locked');
    expect(text('until')).toBe('00:02.46');
  });
  it('never invents an end, cue number, elapsed progress or advance time for live input', async () => {
    const { s, display, text, field } = await monitor();
    s.cues = [s.cues[0]];
    const status = { playing: true, output: false, source: 'director', liveDirector: true } as const;
    display.update(0, s, 0, 20, true, false, undefined, 'AI Director', undefined, undefined, status);
    expect(text('cue')).toBe('Intro');
    expect(text('next')).toBe('Following live music');
    expect(text('sequence')).toBe('');
    expect(text('until')).toBe('');
    expect(field('fill').style.width).toBe('0%');
    display.update(100, s, 0, 20, false, false, undefined, 'Held', undefined, undefined, status);
    expect(text('next')).toBe('Look held');
    display.update(200, s, 0, 20, true, false, undefined, '', undefined, undefined, { ...status, liveDirector: false });
    expect(text('next')).toBe('End of cue list');
    display.update(300, s, 0, 0, true, false, undefined, 'Read-only preview', undefined, undefined, {
      playing: false, output: false, source: 'console',
    });
    expect(text('next')).toBe('Listening to console');
    expect(text('clock')).toBe('');
    expect(field('palette').hidden).toBe(true);
  });
  it('hides an outdated feed, resumes on a fresh frame, and never creates playback on its timer', async () => {
    const { s, display, text, field, tick, popup } = await monitor();
    const now = vi.spyOn(performance, 'now').mockReturnValue(500);
    display.update(100, s, 0, 3, true, false);
    const until = text('until');
    now.mockReturnValue(2499);
    tick();
    expect(field('board').hidden).toBe(false);
    now.mockReturnValue(2500);
    tick();
    expect(field('board').hidden).toBe(true);
    expect(text('warningTitle')).toContain('delayed');
    now.mockReturnValue(6500);
    tick();
    expect(text('warningTitle')).toContain('disconnected');
    expect(text('until')).toBe(until);
    display.update(7000, s, 1, 20, true, true);
    expect(field('warning').hidden).toBe(true);
    expect(field('board').hidden).toBe(false);
    expect(field('black').hidden).toBe(false);
    display.open();
    expect(popup.focus).toHaveBeenCalledOnce();
    display.close();
    expect(popup.clearInterval).toHaveBeenCalledWith(42);
    expect(popup.close).toHaveBeenCalledOnce();
  });
  it('does not write into a navigated window, handles a blocked popup and permits recovery', async () => {
    const { popup, display, render, text } = await monitor();
    popup.document = { ...popup.document };
    render();
    expect(text('cue')).toBe('');
    display.close();
    expect(popup.close).not.toHaveBeenCalled();
    vi.stubGlobal('window', { open: () => null });
    expect(() => display.open()).toThrow(/Allow a second window/);
    vi.stubGlobal('window', { open: () => popup });
    display.open();
    render();
    expect(text('cue')).toContain('Intro');
  });
});
