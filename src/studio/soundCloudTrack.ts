// SoundCloud's embedded player owns playback. Use its Widget API messages,
// keeping third-party JavaScript inside the cross-origin player only.
// https://developers.soundcloud.com/docs/api/html5-widget
const origin = 'https://w.soundcloud.com';
const song = 'https://soundcloud.com/eric-rolph-420853742/who-else-did-you-tell';
const events = ['play', 'playProgress', 'pause', 'seek', 'finish', 'error'];

export class SoundCloudTrack {
  private readonly panel = document.createElement('div');
  private readonly frame = document.createElement('iframe');
  private position = 0;
  private sampledAt = 0;
  private awaitingSeek = false;
  private started = false;
  private timeout = 0;
  private resolve?: () => void;
  private reject?: (error: Error) => void;
  private pausedByStudio = false;
  playing = false;
  loop = false;

  constructor(
    private readonly duration: number,
    private readonly refresh: () => void,
    private readonly error: (message: string) => void,
  ) {}

  open() {
    this.panel.id = 'concert-player';
    this.panel.popover = 'auto';
    this.panel.innerHTML =
      '<button type="button" popovertarget="concert-player" popovertargetaction="hide">Hide player</button>';
    this.frame.title = 'Who Else Did You Tell · Eric Rolph on SoundCloud';
    this.frame.allow = 'autoplay; encrypted-media';
    this.frame.width = '100%';
    this.frame.height = '166';
    const source = new URL('/player/', origin);
    source.search = new URLSearchParams({
      url: song,
      auto_play: 'false',
      show_comments: 'false',
      color: '#7151c3',
      show_reposts: 'false',
      show_teaser: 'false',
      visual: 'false',
    }).toString();
    return new Promise<void>((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
      this.timeout = window.setTimeout(() => this.fail('SoundCloud did not respond.'), 12000);
      window.addEventListener('message', this.receive);
      this.frame.src = source.href;
      this.panel.append(this.frame);
      document.body.append(this.panel);
    });
  }

  private send(method: string, value?: string | number | null) {
    this.frame.contentWindow?.postMessage(JSON.stringify({ method, value }), origin);
  }

  private receive = (event: MessageEvent) => {
    if (
      event.origin !== origin ||
      event.source !== this.frame.contentWindow ||
      typeof event.data !== 'string'
    )
      return;
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    const { method, value } = message ?? {};
    if (method === 'ready') {
      for (const name of events) this.send('addEventListener', name);
      this.send('getDuration', null);
      return;
    }
    if (method === 'error') return this.fail('SoundCloud could not play the recording.');
    if (method === 'getDuration' && this.resolve) {
      if (!Number.isFinite(value) || Math.abs(value / 1000 - this.duration) > 0.1)
        return this.fail('SoundCloud did not return the full recording for this show.');
      window.clearTimeout(this.timeout);
      this.resolve();
      this.resolve = this.reject = undefined;
      return;
    }
    if (this.resolve) return;
    if (method === 'finish') {
      this.playing = false;
      this.position = this.duration;
      this.awaitingSeek = false;
      this.refresh();
      if (this.loop) this.play();
      return;
    }
    if (!events.includes(method) || !Number.isFinite(value?.currentPosition)) return;
    const position = Math.min(this.duration, Math.max(0, value.currentPosition / 1000));
    // The widget resets itself after FINISH. Hold the last cue until replay.
    if (!this.playing && this.position === this.duration && method === 'seek' && position === 0) return;
    // A seek or pause can race the iframe's last progress reports. Never
    // rewind to an old frame while a new position is being acknowledged.
    if (method === 'play') {
      if (this.pausedByStudio && !this.panel.matches(':popover-open')) {
        this.send('pause');
        return;
      }
      this.playing = true;
      this.pausedByStudio = false;
    }
    if (this.awaitingSeek && Math.abs(position - this.position) > 0.5) return;
    if (method === 'playProgress' && !this.playing) return;
    this.awaitingSeek = false;
    if (method === 'pause') this.playing = false;
    window.clearTimeout(this.timeout);
    this.position = position;
    this.started = true;
    this.sampledAt = performance.now();
    if (!this.playing) this.refresh();
  };

  get time() {
    // Interpolate only short gaps between actual player reports. During
    // startup, seeking or a stalled stream, never free-run through the score.
    if (!this.playing || !this.started || this.awaitingSeek) return this.position;
    const elapsed = (performance.now() - this.sampledAt) / 1000;
    return Math.min(this.duration, this.position + Math.min(0.12, Math.max(0, elapsed)));
  }

  private watchStart() {
    window.clearTimeout(this.timeout);
    this.timeout = window.setTimeout(() => {
      this.pause();
      this.panel.showPopover();
      this.error('Press Play in SoundCloud, or reopen the demo with a local copy.');
    }, 7000);
  }

  play() {
    if (this.position >= this.duration) this.seek(0);
    this.pausedByStudio = false;
    this.playing = true;
    this.started = false;
    this.watchStart();
    this.send('play');
    if (this.awaitingSeek) this.send('seekTo', Math.round(this.position * 1000));
  }

  pause() {
    this.position = this.time;
    this.pausedByStudio = true;
    this.playing = false;
    window.clearTimeout(this.timeout);
    this.send('pause');
  }

  seek(time: number) {
    const next = Math.max(0, Math.min(this.duration, time));
    if (next === this.position && !this.playing) return;
    this.position = next;
    this.awaitingSeek = true;
    // The widget may start playback on seek. Queue a paused scrub until Play.
    if (!this.playing) return;
    this.watchStart();
    this.send('seekTo', Math.round(next * 1000));
  }

  setMuted(muted: boolean) {
    this.send('setVolume', muted ? 0 : 100);
  }

  private fail(message: string) {
    if (this.reject) {
      this.reject(Error(message));
      this.dispose();
    } else {
      this.pause();
      this.error(message + ' Reopen the demo to retry or choose a local file.');
    }
  }

  dispose() {
    window.removeEventListener('message', this.receive);
    window.clearTimeout(this.timeout);
    this.panel.remove();
    this.reject?.(Error('Cancelled'));
    this.resolve = this.reject = undefined;
  }
}
