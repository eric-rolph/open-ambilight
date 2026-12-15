import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const noticesFile = 'third-party-notices.txt';

function read(path) {
  const text = readFileSync(path, 'utf8');
  if (!text.trim()) throw Error('Empty notice source ' + path);
  return text;
}

// Include all declared browser dependencies, even those reached through workers,
// dynamic imports and CSS. Build helpers can also contribute runtime code.
export function notices(root) {
  const app = JSON.parse(read(join(root, 'package.json')));
  const packages = [...Object.keys(app.dependencies), 'vite'].sort();
  const parts = [app.name + ' ' + app.version + '  /  Software notices', read(join(root, 'LICENSE'))];
  for (const name of packages) {
    const dir = join(root, 'node_modules', name);
    const pkg = JSON.parse(read(join(dir, 'package.json')));
    if (pkg.name !== name || !pkg.version) throw Error('Check package identity for ' + name);
    const files = readdirSync(dir)
      .filter((f) => /^(?:licen[cs]e|notice|copying|third[-_ ]party)(?:[. -]|$)/i.test(f))
      .sort();
    parts.push('='.repeat(70) + '\n' + name + ' ' + pkg.version);
    if (
      !files.some((f) => /^(?:licen[cs]e|copying)/i.test(f)) &&
      !(name === '@mediapipe/tasks-vision' && pkg.license === 'Apache-2.0')
    )
      throw Error('Review missing license for ' + name);
    for (const file of files) parts.push(read(join(dir, file)));
    if (name === 'hls.js') {
      // The package LICENSE covers Brightcove. Three additional notices live
      // in source comments that the minified browser build does not preserve.
      for (const file of ['cea-608-parser.ts', 'utf8-utils.ts', 'vttcue.ts']) {
        const source = read(join(dir, 'src/utils', file));
        const block = source.match(/\/\*[\s\S]*?\*\//g)?.find((s) => /copyright/i.test(s));
        if (!block) throw Error('Review hls.js source notice for ' + file);
        parts.push('hls.js / src/utils/' + file + '\n' + block);
      }
    }
  }
  // MediaPipe declares Apache-2.0 without a license file. hls.js includes
  // its own attribution but also calls for the complete Apache license text.
  const apache = read(join(root, 'public/Apache-2.0.txt'));
  if (!apache.includes('END OF TERMS AND CONDITIONS')) throw Error('Check Apache-2.0.txt');
  parts.push('Apache License 2.0  /  @mediapipe/tasks-vision and hls.js', apache);
  return parts.join('\n\n') + '\n';
}
