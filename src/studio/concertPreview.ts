import { gradientOf } from './arcGraph';
import { StudioAudio } from './audio';
import type { Show } from './model';
import { SoundCloudTrack } from './soundCloudTrack';
import { byId, clock, dialog, esc, icon, open, toast } from './ui';
import wave from './whoElseWave.json';
import './concertPreview.css';

const title = 'Who Else Did You Tell';

/** The public waveform describes only the shape of the recording. SoundCloud owns
 * the online playback clock. A user-selected file gets its own waveform and FFT. */
export function concertPreview(
  show: Show,
  clockDeck: StudioAudio,
  refresh: () => void,
  use: (deck: StudioAudio) => void,
) {
  const report = (message: string) => toast(message, 7000);
  clockDeck.title = title;
  clockDeck.peaks = Float32Array.from(wave.samples, (n) => n / wave.height);
  const strip = show.cues
    .map((cue, i) => {
      const size = (show.cues[i + 1]?.time ?? show.duration) - cue.time;
      return `<i style="flex:${size};background:${gradientOf(cue)}" title="${clock(cue.time)} · ${esc(cue.name)}"></i>`;
    })
    .join('');
  open(
    title,
    `<div class="concert-artist"><strong>Eric Rolph</strong><span>${clock(show.duration)} · ${show.cues.length} cues · ${show.fixtures.length} fixtures</span></div>
    <div class="concert-colors" aria-label="Cue colors">${strip}</div>
    <p class="concert-warning">${icon('Zap', 17)}<span>This show includes <strong>flashing strobes and simulated lasers</strong>. It opens in Preview with output disconnected.</span></p>
    <p id="concert-state" role="status">Play the recording through SoundCloud or use your local copy. This show saves edits separately.</p>
    <button type="button" id="concert-play" class="primary">${icon('Play')} Play with SoundCloud</button>
    <div class="concert-actions">
      <button type="button" id="concert-local" class="box">${icon('FileMusic')} Use local audio</button>
      <input hidden type="file" id="concert-file" accept="audio/*">
      <button type="button" id="concert-silent" class="box">${icon('VolumeX')} Lights only</button>
    </div>`,
  );
  dialog.className = 'concert-preview';
  const status = byId('concert-state');
  const play = byId<HTMLButtonElement>('concert-play');
  const local = byId<HTMLButtonElement>('concert-local');
  const file = byId<HTMLInputElement>('concert-file');
  const silent = byId<HTMLButtonElement>('concert-silent');
  let accepted = false;
  let stream: SoundCloudTrack | undefined;
  let deck: StudioAudio | undefined;
  const busy = (loading: boolean, message: string) => {
    status.textContent = message;
    play.disabled = loading;
    local.disabled = loading && !stream;
  };
  const cancel = () => {
    stream?.dispose();
    stream = undefined;
    deck?.dispose();
    deck = undefined;
  };
  const begin = (track: StudioAudio) => {
    if (!dialog.open) return;
    accepted = true;
    dialog.close();
    use(track);
    void track.play();
  };
  // Closing or dismissing the notice never arms the transport.
  dialog.addEventListener(
    'close',
    () => {
      if (accepted) return;
      cancel();
      location.replace('./');
    },
    { once: true },
  );
  silent.onclick = () => {
    cancel();
    begin(clockDeck);
  };
  local.onclick = () => file.click();
  file.onchange = async () => {
    const recording = file.files?.[0];
    if (!recording) return;
    file.value = '';
    cancel();
    busy(true, 'Checking recording length and building waveform…');
    const selected = new StudioAudio(report);
    deck = selected;
    try {
      await selected.standby('file', show.duration, show.bpm, show.beatOffset ?? 0, recording);
      if (!dialog.open || selected !== deck) return;
      selected.title = title;
      selected.seek(clockDeck.time);
      selected.setMuted(false);
      begin(selected);
    } catch {
      if (selected !== deck) return;
      cancel();
      busy(
        false,
        'Choose a playable ' + clock(show.duration) + ' copy of “' + title + '” or try SoundCloud.',
      );
    }
  };
  play.onclick = async () => {
    const player = new SoundCloudTrack(show.duration, refresh, report);
    stream = player;
    busy(true, 'Connecting to SoundCloud…');
    try {
      await player.open();
      if (!dialog.open || stream !== player) return;
      clockDeck.attachStream(player);
      begin(clockDeck);
    } catch (error) {
      if (stream !== player) return;
      cancel();
      busy(
        false,
        (error instanceof Error ? error.message : 'SoundCloud unavailable.') +
          ' Try again, use local audio or preview the lights only.',
      );
    }
  };
}
