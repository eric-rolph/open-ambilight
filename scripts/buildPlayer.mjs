import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'vite';
import { strToU8, zipSync } from 'fflate';

const root = fileURLToPath(new URL('../', import.meta.url));
const { output } = await build({
  root,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  ssr: { noExternal: true },
  build: {
    ssr: 'src/studio/playerRuntime.ts',
    write: false,
    target: 'node22',
    minify: false,
    rollupOptions: { output: { format: 'es' } },
  },
});
const runtime = output[0];
if (
  output.length !== 1 ||
  runtime.type !== 'chunk' ||
  runtime.imports.some((name) => !name.startsWith('node:')) ||
  runtime.dynamicImports.length
)
  throw Error('The portable player must run without external dependencies.');
const sources = Object.keys(runtime.modules).filter(
  (name) => name.includes('node_modules') && !name.includes('/node_modules/@xmldom/xmldom/'),
);
if (sources.length) throw Error('Review third party licensing before packaging ' + sources.join(', '));

const files = { 'playerRuntime.mjs': strToU8(runtime.code) };
for (const f of [
  'player.mjs',
  'playerHost.mjs',
  'playerWorker.mjs',
  'playerBridge.mjs',
  'playerPair.mjs',
  'playerTls.mjs',
  'provision_pair.py',
  'playerTimecode.mjs',
  'clockPractice.mjs',
  'clock-practice.html',
  'player-console.html',
  'player-open.html',
]) {
  files[f] = new Uint8Array(await readFile(resolve(root, 'scripts', f)));
}
files['automatic-standby.md'] = new Uint8Array(await readFile(resolve(root, 'docs/automatic-standby.md')));
files['LICENSE-xmldom.txt'] = new Uint8Array(
  await readFile(resolve(root, 'node_modules/@xmldom/xmldom/LICENSE')),
);
files['LICENSE'] = new Uint8Array(await readFile(resolve(root, 'LICENSE')));
files['Start player.cmd'] = strToU8(
  [
    '@echo off',
    'setlocal',
    'cd /d "%~dp0"',
    'echo Open Ambilight - Local rehearsal',
    'echo Keep this window open. Press Ctrl+C to close the player after stopping playback.',
    'node -e "process.exit(Number(process.versions.node.split(\x27.\x27)[0]) >= 22 ? 0 : 1)"',
    'if errorlevel 1 (',
    '  echo Install Node.js 22 or newer from https://nodejs.org/ and try again.',
    '  pause',
    '  exit /b 1',
    ')',
    'node player.mjs --open',
    'if errorlevel 1 pause',
    '',
  ].join('\r\n'),
);
files['Read me.txt'] = strToU8(`Open Ambilight · Local lighting player

Use Node.js 22 or newer. Extract the entire ZIP before starting.
For cross-host automatic standby, read automatic-standby.md before setup.
Direct mutual TLS uses provision_pair.py with Python and cryptography for provisioning only.
Windows — double-click Start player.cmd.
Mac or Linux — open a terminal in this folder and run node player.mjs --open
The local desk opens at http://127.0.0.1:5194/

In https://eric-rolph.github.io/open-ambilight/ click the show name.
Choose Live prep, Independent player, then Save player file.
Select the .oap file in the desk. Press GO to rehearse. The player renders
lighting only. To hear a matched recording in the rehearsal tab, choose
Link original song and select the exact music file used for export.
To edit, use Open show in Studio and select the .oap file. Export a fresh
snapshot after editing. A running copy stays unchanged.

The default player sends no fixture output. Keep the terminal open.
Closing a browser tab leaves playback running. Reopen the desk to reconnect.
Press Stop on the desk, confirm, then press Ctrl+C in the terminal to exit.
Local journals are in .open-ambilight/player under your home folder.

External clock rehearsal
Extract your ArtTimeCode kit here. Run node player.mjs Show.oap --timecode timecode.json --open
For a loopback kit, open a second terminal here and run node clockPractice.mjs timecode.json --show Show.oap --open
Click Play at the clock, check lock on the desk, then press GO. Stop the desk before closing.

Automatic takeover is opt-in. Read automatic-standby.md for setup and limits.

Full guide and limits
https://github.com/eric-rolph/open-ambilight/blob/main/docs/independent-player.md
`);
const zip = zipSync(files, { level: 7, mtime: new Date(2026, 0, 1) });
await mkdir(resolve(root, 'dist'), { recursive: true });
await writeFile(resolve(root, 'dist', 'Open-Ambilight-Player.zip'), zip);
console.log('Local player packaged · ' + Math.ceil(zip.length / 1024) + ' KiB');
