import { dialog, open, clock, esc, download, toast } from './ui';
import { type Show } from './model';
import { serializeTourShow } from './tourShow';
import { compareRehearsals, rehearsalCsv } from './changeBook';
import {
  snapshot,
  description,
  Receiver,
  reviewConflict,
  checkReview,
  parseRevision,
  sendRevision,
  type Received,
  type Revision,
  type Clock,
} from './roomRevision';
import './rehearsalRoom.css';

type Desk = { read: () => Show; apply: (next: Show) => void; clock: () => Clock };
type Peer = {
  id: number;
  pc: RTCPeerConnection;
  channel: RTCDataChannel;
  code?: string;
  clock?: Clock;
  at?: number;
  pending?: Received;
  sent?: string;
  acknowledged?: string;
  busy?: boolean;
};
const key = (hash: string) => hash.slice(0, 12);
const button = (id: string, label: string, primary = false) =>
  '<button type="button" id="rr-' +
  id +
  '" class="' +
  (primary ? 'primary' : 'box') +
  '">' +
  esc(label) +
  '</button>';
const q = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#rr-' + id)!;
const label = 'oa-room/1';

// Use one negotiated channel per station. Credentials are exchanged manually.
// A host publishes complete revisions. A peer can propose against an adopted
// revision, but no data channel message invokes a desk action.
export class RehearsalRoom {
  private peers: Peer[] = [];
  private next = 1;
  private host = false;
  private ancestor?: Revision;
  private timer?: number;
  private review?: Peer;
  private error = '';
  private message = '';
  private busy = false;
  private auto?: Show;
  private due = 0;
  private root?: HTMLElement;
  constructor(private desk: Desk) {}
  get active() {
    return !!this.peers.length;
  }

  // Pin consent to both the current document object and current peers.
  // Undo, opening another show or changing the station roster ends it.
  committed(show: Show) {
    if (!this.auto) return;
    if (this.auto !== show) {
      this.stopSharing();
      return;
    }
    this.due = performance.now() + 700;
  }
  private stopSharing() {
    if (this.auto) toast('Automatic sharing stopped. Review the show and stations before sharing again.');
    this.auto = undefined;
    this.due = 0;
  }

  open() {
    if (!globalThis.RTCPeerConnection || !crypto.subtle)
      throw Error('Use Studio over HTTPS or localhost in a browser with WebRTC.');
    open(
      'Rehearsal room',
      `<div id="rr-room">
      <p>Pair trusted stations on the same network. A paired station sees the cue number and clock while you work. Use Send to share the whole show including notes. Media and output settings stay local.</p>
      <div id="rr-status" role="status"></div><div id="rr-main"></div>
      <p>Close keeps the room connected for editing. Leave before connecting lighting output.</p>
      <div class="rr-actions">${button('leave', 'Leave room')}${button('back', 'Back to Studio')}</div></div>`,
      true,
    );
    this.root = q('room');
    this.review = undefined;
    this.draw();
    q('leave').onclick = () => {
      this.peers.slice().forEach((peer) => this.remove(peer));
      this.error = '';
      this.message = 'Room closed.';
      this.draw();
    };
    q('back').onclick = () => dialog.close();
    dialog.addEventListener(
      'close',
      () => {
        this.review = undefined;
        this.root = undefined;
      },
      { once: true },
    );
  }

  private get visible() {
    return this.root?.isConnected && dialog.open;
  }
  private status() {
    if (!this.visible) return;
    q('status').textContent = this.error || this.message;
    q('status').classList.toggle('warn', !!this.error);
  }
  private fail(error: unknown) {
    this.error = error instanceof Error ? error.message : String(error);
    this.status();
  }
  private action(id: string, run: () => void | Promise<void>) {
    q(id).onclick = async () => {
      if (this.busy) return;
      this.busy = true;
      this.error = this.message = '';
      try {
        await run();
      } catch (e) {
        this.fail(e);
      } finally {
        this.busy = false;
        this.status();
      }
    };
  }
  private draw() {
    if (!this.visible || this.review) return;
    this.status();
    q('leave').hidden = !this.active;
    const el = q('main');
    if (!this.active) {
      el.innerHTML = `<div class="rr-card"><h3>Host a rehearsal</h3><p>Make a separate invitation for each station. Exchange codes privately. They include network addresses.</p>
      ${button('invite', 'Create invitation', true)}</div>
      <div class="rr-card"><h3>Join as a programmer</h3><textarea id="rr-input" aria-label="Host invitation" spellcheck="false" maxlength="32768" placeholder="Paste invitation"></textarea>
      ${button('join', 'Create reply')}</div>`;
      this.action('invite', () => this.pair());
      this.action('join', () => this.pair(q<HTMLTextAreaElement>('input').value));
      return;
    }
    const waiting = this.peers.find((peer) => peer.code);
    const ready = this.peers.filter((p) => p.channel.readyState === 'open');
    el.innerHTML = `<div class="rr-heading"><b>${this.host ? 'Host' : 'Programmer'} · ${ready.length} connected</b>
    <span>${this.ancestor ? 'Shared base · ' + key(this.ancestor.hash) : 'No shared base'}</span></div>
    ${this.peers
      .map(
        (
          peer,
        ) => `<div class="rr-card"><div class="rr-heading"><b>${this.host ? 'Station ' + peer.id : 'Host'}</b>
    <span id="rr-clock${peer.id}"></span></div>
    <div class="rr-actions">${peer.pending ? button('review' + peer.id, 'Review ' + key(peer.pending.hash), true) : ''}
    ${button('drop' + peer.id, 'Disconnect')}${peer.sent ? '<small>' + (peer.acknowledged === peer.sent ? 'Adopted' : 'Queued') + ' · ' + key(peer.sent) + '</small>' : ''}</div></div>`,
      )
      .join('')}
    ${
      waiting
        ? `<div class="rr-card"><h3>${this.host ? 'Give this invitation to one station' : 'Return this reply to the host'}</h3>
    <textarea id="rr-code" aria-label="Pairing code" readonly spellcheck="false">${esc(waiting.code)}</textarea>
    ${button('copy', 'Copy code')}
    ${
      this.host
        ? `<textarea id="rr-input" aria-label="Station reply" placeholder="Paste station reply" maxlength="32768" spellcheck="false"></textarea>
    ${button('answer', 'Connect station', true)}`
        : ''
    }</div>`
        : ''
    }
    <div class="rr-actions">${this.host && !waiting && this.peers.length < 4 ? button('invite', 'Add station') : ''}
    ${ready.length && (this.host || this.ancestor) ? button('send', this.host ? 'Send show to all' : 'Send proposal', true) : ''}</div>
    ${this.host && this.ancestor && ready.length === this.peers.length ? `<label class="rr-auto"><input type="checkbox" id="rr-auto" ${this.auto ? 'checked' : ''}> Send subsequent edits to these stations automatically. Replacing the show or changing stations stops sharing.</label>` : ''}`;
    this.refreshClocks();
    if (q('auto'))
      this.action('auto', () => {
        const box = q<HTMLInputElement>('auto');
        if (!box.checked) {
          this.stopSharing();
          return;
        }
        box.checked = false;
        const show = this.desk.read();
        if (!this.ancestor || serializeTourShow(show) !== this.ancestor.text)
          throw Error('Send the current revision before enabling automatic sharing.');
        this.auto = show;
        box.checked = true;
      });
    this.peers.forEach((p) => {
      this.action('drop' + p.id, () => this.remove(p));
      if (p.pending) this.action('review' + p.id, () => this.inspect(p));
    });
    if (q('invite')) this.action('invite', () => this.pair());
    if (q('send')) this.action('send', () => this.send(ready));
    if (waiting) {
      this.action('copy', async () => {
        q<HTMLTextAreaElement>('code').select();
        if (!navigator.clipboard) throw Error('Copy the selected code manually.');
        await navigator.clipboard.writeText(waiting.code!);
        this.message = 'Code copied. Share privately with the other station.';
      });
      if (this.host)
        this.action('answer', async () => {
          await waiting.pc.setRemoteDescription(description(q<HTMLTextAreaElement>('input').value, 'answer'));
          waiting.code = undefined;
          this.draw();
        });
    }
  }

  private refreshClocks() {
    if (!this.visible || this.review) return;
    for (const peer of this.peers) {
      const cell = q('clock' + peer.id);
      if (!cell) continue;
      cell.textContent =
        peer.channel.readyState !== 'open'
          ? 'Pairing'
          : !peer.clock
            ? 'Connected'
            : performance.now() - peer.at! > 3000
              ? 'Clock stale'
              : 'Cue ' +
                peer.clock.cue +
                ' · ' +
                clock(peer.clock.seconds, true) +
                ' · ' +
                (peer.clock.playing ? 'Playing' : 'Held');
    }
  }
  private tick() {
    if (this.auto && this.due && performance.now() >= this.due && !this.review && !this.busy) {
      this.due = 0;
      this.busy = true;
      void this.send(this.peers.slice(), this.auto)
        .catch((e) => {
          this.stopSharing();
          this.fail(e);
          this.draw();
        })
        .finally(() => {
          this.busy = false;
        });
    }
    const c = this.desk.clock();
    if (!Number.isFinite(c.seconds)) return;
    const packet = JSON.stringify(c);
    for (const p of [...this.peers]) {
      if (p.channel.readyState !== 'open' || p.channel.bufferedAmount > 0 || p.busy) continue;
      try {
        p.channel.send(packet);
      } catch {
        this.remove(p);
      }
    }
    this.refreshClocks();
  }
  private remove(peer: Peer) {
    if (!this.peers.includes(peer)) return;
    this.stopSharing();
    this.peers = this.peers.filter((p) => p !== peer);
    if (peer === this.review) this.review = undefined;
    peer.channel.close();
    peer.pc.close();
    if (!this.active) {
      window.clearInterval(this.timer);
      this.timer = undefined;
      this.ancestor = undefined;
    }
    this.draw();
  }
  private async pair(invite?: string) {
    this.stopSharing();
    const offer = invite === undefined ? undefined : description(invite, 'offer');
    if (this.peers.length >= 4 || (this.active && (offer || !this.host)))
      throw Error('Leave the current room first.');
    this.host = !offer;
    const pc = new RTCPeerConnection({ iceServers: [] });
    const channel = pc.createDataChannel(label, { negotiated: true, id: 0, ordered: true });
    channel.binaryType = 'arraybuffer';
    const peer: Peer = { pc, channel, id: this.next++ };
    this.peers.push(peer);
    this.timer ??= window.setInterval(() => this.tick(), 500);
    const receiver = new Receiver(this.host, (c) => {
      peer.clock = c;
      peer.at = performance.now();
    });
    const lost = (e: unknown) => {
      if (!this.peers.includes(peer)) return;
      this.remove(peer);
      this.fail(e);
    };
    channel.onmessage = async (e) => {
      try {
        if (typeof e.data === 'string' && /^adopted:[a-f0-9]{64}$/.test(e.data)) {
          peer.acknowledged = e.data.slice(8);
          this.draw();
          return;
        }
        const result = await receiver.accept(e.data);
        if (!result || !this.peers.includes(peer)) return;
        peer.pending = result;
        this.message = 'Incoming revision · ' + key(result.hash);
        if (this.visible) this.draw();
        else toast('Rehearsal room · Revision ready for review.');
      } catch (e) {
        lost(e);
      }
    };
    channel.onopen = () => {
      peer.code = undefined;
      this.draw();
    };
    channel.onclose = () => lost(Error('Station disconnected.'));
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed')
        lost(Error('Connection failed. Check the network and pair again.'));
    };
    this.draw();
    try {
      if (offer) await pc.setRemoteDescription(offer);
      await pc.setLocalDescription(offer ? await pc.createAnswer() : await pc.createOffer());
      if (pc.iceGatheringState !== 'complete')
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(Error('Pairing timed out. Try again.')), 8000);
          pc.onicegatheringstatechange = () => {
            if (pc.iceGatheringState === 'complete') {
              clearTimeout(timer);
              resolve();
            }
          };
        });
      if (!this.peers.includes(peer)) return;
      const local = pc.localDescription!;
      const code = JSON.stringify({ format: label, type: local.type, sdp: local.sdp });
      description(code, offer ? 'answer' : 'offer');
      peer.code = code;
      this.draw();
    } catch (e) {
      lost(e);
    }
  }

  private async send(ready: Peer[], automatic?: Show) {
    const source = this.desk.read();
    if (automatic && (this.auto !== automatic || automatic !== source))
      throw Error('The show changed. Review before sharing again.');
    const rev = await snapshot(source);
    if (
      (automatic ? this.auto !== automatic : !this.visible) ||
      serializeTourShow(this.desk.read()) !== rev.text ||
      ready.some((p) => !this.peers.includes(p))
    )
      throw Error('Room or show changed. Check the stations and send again.');
    if (!this.host && (!this.ancestor || (ready[0].pending && ready[0].pending.hash !== this.ancestor.hash)))
      throw Error('Review the host revision before proposing edits.');
    if (automatic && rev.text === this.ancestor?.text) return;
    if (this.host) this.ancestor = rev;
    this.message = 'Sending revision · ' + key(rev.hash);
    this.status();
    const results = await Promise.allSettled(
      ready.map(async (p) => {
        p.busy = true;
        try {
          await sendRevision(p.channel, rev, this.host ? '' : this.ancestor!.hash);
          p.sent = rev.hash;
        } catch (e) {
          this.remove(p);
          throw e;
        } finally {
          p.busy = false;
        }
      }),
    );
    this.message =
      results.filter((r) => r.status === 'fulfilled').length +
      ' of ' +
      ready.length +
      ' queued · Ask stations to verify ' +
      key(rev.hash) +
      '.';
    this.draw();
  }

  private inspect(peer: Peer) {
    const incoming = peer.pending!;
    const current = this.desk.read(),
      text = serializeTourShow(current);
    const next = parseRevision(incoming.text);
    const report = compareRehearsals(current, next);
    const conflict = reviewConflict(this.host, this.ancestor, text, incoming);
    this.review = peer;
    q('main').innerHTML = `<div class="rr-card"><h3>${esc(next.name)} · ${key(incoming.hash)}</h3>
    <p>${next.fixtures.length} fixtures · ${next.cues.length} cues · ${next.bpm} BPM · ${report.rows.length} listed changes</p>
    ${report.issues.map((v) => '<p class="warn">' + esc(v) + '</p>').join('')}
    ${
      report.rows.length
        ? `<div class="rr-diff"><table><thead><tr><th>Item</th><th>Local</th><th>Incoming</th></tr></thead><tbody>
    ${report.rows
      .slice(0, 25)
      .map(
        (row) =>
          `<tr><td>${esc(row.item)} · ${esc(row.field)}</td><td>${esc(row.before)}</td><td>${esc(row.after)}</td></tr>`,
      )
      .join('')}
    </tbody></table></div>`
        : ''
    }
    <p>Up to 25 changes shown. Review the full show JSON for additional fields. Applying replaces this project in one undo step. Relink media locally.</p>
    ${conflict ? '<p class="warn">' + esc(conflict) + '</p>' : ''}
    <div class="rr-actions">${button('cancel', 'Back')}${button('local', 'Save local')}${button('save', 'Save incoming')}${button('csv', 'Changes CSV')}
    ${conflict ? '' : button('apply', text === incoming.text ? 'Confirm match' : 'Apply revision', true)}</div></div>`;
    this.action('local', () => download(current.name + '.show.json', text));
    this.action('save', () => download(next.name + '.show.json', incoming.text));
    this.action('csv', () => download('revision.csv', rehearsalCsv(report), 'text/csv'));
    this.action('cancel', () => {
      this.review = undefined;
      this.draw();
    });
    if (!conflict)
      this.action('apply', () => {
        const approved = checkReview(
          this.host,
          this.ancestor,
          this.desk.read(),
          text,
          incoming,
          peer.pending,
        );
        if (text !== incoming.text) this.desk.apply(approved);
        this.ancestor = incoming;
        if (peer.channel.readyState === 'open') peer.channel.send('adopted:' + incoming.hash);
        peer.pending = undefined;
        this.review = undefined;
        this.message =
          'Revision adopted · ' + key(incoming.hash) + (this.host ? ' · Send show to all to publish.' : '');
        this.draw();
      });
  }
}
