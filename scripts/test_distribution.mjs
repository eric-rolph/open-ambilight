import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const native =
  /\.(?:vwx|vwxp|vwxw|mcd|esf(?:2|3d?)?|ascshow|ma2|ma3|show|swatchlib|mvr|gdtf|3ds|dwg|dxf|fbx|glb|gltf|obj|dll|msi|exe|vwlibrary|zip|7z|rar|dmg|pkg|ipa|deb|appimage|pdb|ghidra|gpr|i64|idb)$/i;
const branding =
  /(?:\bgrandMA[23]?\b|\bMAtricks\b|\bMA3\b|\bVectorworks\b|\bAugment3d\b|\bETC\s+Eos\b|\bEos\s+Family\b|\bETCnomad\b|\bMA Lighting\b)/i;
// Check packaged filenames plus all tracked project files. A new licensed
// exception needs a reviewed source, distribution terms and attribution.
function reviewFile(path) {
  return (
    native.test(path) ||
    (/\.(?:svg|webp|bmp|png|gif|jpe?g|ico|pdf|mp4|mov)$/i.test(path) &&
      branding.test(path.replace(/[_-]/g, ' ')))
  );
}
test('vendor installers, production archives and recognizable brand assets need a provenance review', () => {
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0');
  const shipped = readdirSync(join(root, 'public'), { recursive: true });
  assert.deepEqual([...tracked, ...shipped].filter(reviewFile), []);
  for (const path of [
    'test.MVR',
    'Rig.GDTF',
    'concert.esf3d',
    'trial.vwx',
    'static/ma_lighting-logo.svg',
    'ETC_Eos.pdf',
    'library.zip',
  ])
    assert.ok(reviewFile(path), path);
  assert.ok(!reviewFile('src/studio/mvr.ts'));
});

test('project titles, scene choices and AI style presets use independent names', () => {
  for (const file of [
    'index.html',
    'walls.html',
    'classic.html',
    'follow.html',
    'public/manifest.json',
    'src/engine/concertRig.ts',
    'src/engine/theatricalScenes.ts',
    'src/engine/aiShowDirector.ts',
  ]) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const source = readFileSync(path, 'utf8');
    assert.doesNotMatch(
      source,
      branding,
      file + ' — place product references in documented adapters and comparison notes.',
    );
  }
});
