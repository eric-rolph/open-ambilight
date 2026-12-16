import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Public files are deliberately named. Never glob a distribution or operator folder.
// New executable/resource types must also pass the operator kit's distribution review.
const shell = [
  'index.html',
  'classic.html',
  'walls.html',
  'follow.html',
  'reference-review.html',
  'manifest.json',
  'studio.svg',
  'icons.svg',
  'assets/favicon.svg',
  'favicon.svg',
  'Apache-2.0.txt',
  'third-party-notices.txt',
  'extras/Interaction.maxpat',
  'extras/touchdesigner_level.py',
];
const generated = /^assets\/(?:[a-zA-Z0-9_.-]+\.(?:css|js|woff2|wasm)|nightfall-extended-[\w-]+\.mp3)$/;
const digest = (bytes) => createHash('sha256').update(bytes);

export function precacheIndex(files, read) {
  const paths = new Set(shell);
  for (const file of files) {
    if (!paths.has(file) && !generated.test(file)) throw Error('Review new offline resource ' + file);
    paths.add(file);
  }
  const assets = {};
  for (const name of [...paths].sort()) {
    const bytes = read(name);
    if (!bytes.length) throw Error('Empty offline resource ' + name);
    assets[name] = { size: bytes.length, integrity: 'sha256-' + digest(bytes).digest('base64') };
  }
  const revision = digest(read('sw.js')).update(JSON.stringify(assets)).digest('hex');
  return { revision, assets };
}

export function writePrecache(folder, files) {
  // Hash final output, including copied public files and every generated worker.
  const result = precacheIndex(files, (path) => readFileSync(join(folder, path)));
  writeFileSync(
    join(folder, 'studio-precache.js'),
    'self.studioPrecache = ' + JSON.stringify(result) + ';\n',
  );
}
