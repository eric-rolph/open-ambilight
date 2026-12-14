import { strToU8, unzipSync, zipSync } from 'fflate';
import { validateArtClock, validateChaseDuration, type ArtClockConfig } from './artTimeCode';
import type { Show } from './model';
import { getClock } from './syncClock';
import { syncCsv } from './syncDesk';
import { parseCode } from './timecode';

export function clockSnapshot(show: Show, input: ArtClockConfig): Show {
  const clock = validateArtClock(input);
  validateChaseDuration(show.duration, clock.rate);
  return {
    ...show,
    timecode: { ...getClock(show), rate: clock.rate, origin: parseCode(clock.start, clock.rate) },
  };
}

export function isPractice(clock: ArtClockConfig) {
  return clock.bind === '127.0.0.1' && clock.source === '127.0.0.1';
}

// Only copy known files from the application's own distribution. A user-supplied
// clock or show can never specify executable code, paths or launch arguments.
const distribution = [
  'player.mjs',
  'playerRuntime.mjs',
  'playerHost.mjs',
  'playerWorker.mjs',
  'playerBridge.mjs',
  'playerTimecode.mjs',
  'player-console.html',
  'player-open.html',
  'LICENSE',
  'LICENSE-xmldom.txt',
  'clockPractice.mjs',
  'clock-practice.html',
];
const launch = (command: string) =>
  strToU8(
    [
      '@echo off',
      'setlocal',
      'cd /d "%~dp0"',
      'echo Open Ambilight - Timecode rehearsal. Keep this window open. Press Ctrl+C to exit.',
      'node -e "process.exit(Number(process.versions.node.split(\x27.\x27)[0]) >= 22 ? 0 : 1)"',
      'if errorlevel 1 (',
      '  echo Install Node.js 22 or newer from https://nodejs.org/ and try again.',
      '  pause',
      '  exit /b 1',
      ')',
      'node ' + command + ' --open',
      'if errorlevel 1 pause',
      '',
    ].join('\r\n'),
  );

const playerCommand = 'player.mjs Show.oap --timecode timecode.json';
const practiceCommand = 'clockPractice.mjs timecode.json --show Show.oap';

export function makeClockKit(show: Show, bytes: Uint8Array, config: ArtClockConfig, portable?: Uint8Array) {
  const timecode = validateArtClock(config);
  const snapshot = clockSnapshot(show, timecode);
  const practice = isPractice(timecode);
  const files: Record<string, Uint8Array> = {
    'Show.oap': bytes,
    'timecode.json': strToU8(JSON.stringify(timecode, null, 2) + '\n'),
    'cue-times.csv': strToU8(syncCsv(snapshot)),
  };
  if (portable) {
    const available = unzipSync(portable, {
      filter: (f) => distribution.includes(f.name) && f.originalSize <= 4 * 1024 * 1024,
    });
    for (const name of distribution) {
      if (!available[name]?.length)
        throw Error(
          'The player download is incomplete. Refresh Studio or turn off Include player and download it separately.',
        );
      files[name] = available[name];
    }
    files['1 - Start desk.cmd'] = launch(playerCommand);
    if (practice) files['2 - Start practice clock.cmd'] = launch(practiceCommand);
  }
  files['Start here.txt'] = strToU8(`OPEN AMBILIGHT    /    TIMECODE REHEARSAL

Extract this ZIP. Use Node.js 22 or newer from https://nodejs.org/
${portable ? '' : 'Extract the Open Ambilight Player ZIP into this same folder first.\nhttps://eric-rolph.github.io/open-ambilight/Open-Ambilight-Player.zip\n'}
1. Start the desk
${portable ? 'On Windows double-click 1 - Start desk.cmd or run the following command.' : 'Run the following command from the extracted folder.'}
node ${playerCommand} --open

2. Start the timecode source
${practice ? (portable ? 'On Windows double-click 2 - Start practice clock.cmd or use a second terminal.\n' : 'Use a second terminal.\n') + 'node ' + practiceCommand + ' --open\n\nPress Play on the practice clock. Only the local computer receives the timing packets.' : 'Send ArtTimeCode from ' + timecode.source + ' to ' + timecode.bind + ' on UDP 6454.'}
Stream ${timecode.stream}    Rate ${timecode.rate}    Show start ${timecode.start}

3. Watch the incoming code on the desk. Once locked, press GO.
During pre-roll the stage stays dark. Compare the incoming label with cue-times.csv.
Pause the source for a second to see the desk hold. Restart the source,
check the incoming cue and confirm Resume. A jump requires the same check.
Press Stop on the desk, then Ctrl+C in each terminal to finish.

These steps run a lighting rehearsal without a bridge. Monitor audio is off.
The timecode file contains local addressing. Keep it with the venue operator.
Show.oap contains the timeline and its clock origin. Use Open show in Studio
to edit the snapshot. Export a fresh kit after editing.

https://github.com/eric-rolph/open-ambilight/blob/main/docs/independent-player.md
`);
  return zipSync(files, { level: 0 });
}

export async function portablePlayer(signal: AbortSignal) {
  const res = await fetch('./Open-Ambilight-Player.zip', { signal, redirect: 'error', cache: 'no-cache' });
  if (!res.ok)
    throw Error('Could not fetch the player. Turn off Include player to save the files separately.');
  return new Uint8Array(await res.arrayBuffer());
}
