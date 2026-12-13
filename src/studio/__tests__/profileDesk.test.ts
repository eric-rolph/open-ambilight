import { afterEach, expect, it, vi } from 'vitest';
import type { Show } from '../model';
import { fixture } from '../presets';
import { applyPersonality } from '../personalities';
import { touringModes } from '../touring';

vi.mock('lucide', async (importOriginal) => ({
  ...(await importOriginal<typeof import('lucide')>()),
  createElement: () => ({ outerHTML: '<svg></svg>' }),
}));
afterEach(() => vi.unstubAllGlobals());

it('shows actual addresses, role and roll, and blocks review of an uninitialized mixed rig', async () => {
  const dialog = { innerHTML: '', setAttribute: vi.fn(), showModal: vi.fn() };
  vi.stubGlobal('document', { getElementById: () => dialog });
  const { reviewOutput } = await import('../profileDesk');
  const mode = touringModes().find((p) => p.catalog === 'x4-bar-20-89')!;
  const bar = applyPersonality(
    fixture('strip', 'truss', 0.5, 0.25, 0.8, {
      rotation: -90,
      name: '<Rig & Track>',
      dmxUniverse: 11,
      dmxChannel: 424,
    }),
    mode,
    true,
  );
  const mover = fixture('moving_head', 'truss', 0.5, 0.2, 0.4, { enabled: false });
  const show = { fixtures: [bar, mover] } as Show;
  reviewOutput(show);
  const html = dialog.innerHTML;
  expect(html).toContain('all 512 slots');
  expect(html).toContain('U11.424–512');
  expect(html).toContain('U1.1–8');
  expect(html).toContain('Mode 1 · GLP');
  expect(html).toContain('Generic HEAD');
  expect(html).toContain('&lt;Rig &amp; Track&gt; · -90° roll');
  expect(html).not.toContain('<Rig & Track>');
  expect(html).toContain('muted fixtures #2');
  expect(html).toMatch(/data-act="verifiedConnect"[^>]*disabled/);
  mover.enabled = true;
  reviewOutput(show);
  expect(dialog.innerHTML).not.toContain('disabled');
});
