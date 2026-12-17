import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
let bundle;
async function compile() {
  const result = await build({
    root, configFile: false, publicDir: false, envFile: false, logLevel: 'silent',
    build: {
      write: false, target: 'es2023', minify: false, copyPublicDir: false,
      lib: { entry: 'scripts/mcp/renderEntry.ts', name: 'StudioFrames', formats: ['iife'] },
    },
  });
  const chunks = [result].flat().flatMap(x => x.output.filter(y => y.type === 'chunk'));
  if (chunks.length !== 1 || chunks[0].imports.length || chunks[0].dynamicImports.length)
    throw Error('The isolated renderer must be self-contained.');
  return chunks[0].code;
}

let busy = false;
export async function renderReview(request, caller) {
  if (busy) throw Error('Another preview is rendering. Wait for it to finish.');
  busy = true;
  let browser;
  const close = () => browser?.close().catch(() => {});
  // Replaying both complete rigs at 40 Hz takes longer than isolated seeks.
  const seconds = request.audition || request.replay?.start !== undefined ? 180 : 45;
  const timeout = AbortSignal.timeout(seconds * 1000);
  const signal = AbortSignal.any([caller, timeout]);
  signal.addEventListener('abort', close, { once: true });
  try {
    signal.throwIfAborted();
    bundle ??= await compile();
    signal.throwIfAborted();
    try {
      browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true,
        args: ['--mute-audio', '--disable-background-networking'], timeout: 15000 });
    } catch {
      throw Error('Headless Chrome unavailable. Install Google Chrome on this computer to render or use compare_output.');
    }
    signal.throwIfAborted();
    const page = await browser.newPage({ serviceWorkers: 'block', offline: true, acceptDownloads: false });
    await page.route('**/*', route => route.abort());
    await page.setContent('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; img-src data: blob:">');
    await page.addScriptTag({ content: bundle });
    // Pass only validated serialized show data as arguments. Never interpolate
    // a name, a command or a show into JavaScript, a path or the document.
    const result = await page.evaluate(async args => {
      try {
        return await window.StudioFrames.render(args);
      } catch (error) {
        return { error: error instanceof Error ? error.message : 'Could not render the score.' };
      }
    }, request);
    signal.throwIfAborted();
    if ('error' in result) throw Error(result.error);
    if (result.images.some(image => image.length > 1500000)) throw Error('Preview image exceeds the allowed size.');
    return result;
  } catch (error) {
    if (timeout.aborted) throw Error(`Rendering exceeded ${seconds} seconds. Try fewer cues or a shorter interval.`);
    if (caller.aborted) throw Error('Rehearsal canceled.');
    // Playwright diagnostics may contain installation paths and call logs.
    const message = error instanceof Error ? error.message.split(/[\r\n]/, 1)[0] : '';
    throw Error(message && !/^(?:page|browser|browserType)\./.test(message)
      ? message : 'Chrome could not complete the rehearsal. Try the pixels view or compare_output.');
  } finally {
    signal.removeEventListener('abort', close);
    await close();
    busy = false;
  }
}
