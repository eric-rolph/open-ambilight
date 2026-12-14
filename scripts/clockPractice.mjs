// A local test source for exercising the independent player without a timecode console.
import { parseArgs } from 'node:util';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createSocket } from 'node:dgram';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  parseArtClock,
  codeDigits,
  formatCode,
  parseCode,
  cadence,
  unpackPlayer,
  PLAYER_LIMIT,
} from './playerRuntime.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: 'string', default: '5196' },
    show: { type: 'string' },
    open: { type: 'boolean' },
    help: { type: 'boolean' },
  },
});
const port = Number(values.port);
if (values.help || positionals.length !== 1 || !Number.isInteger(port) || port < 1024 || port > 65535) {
  console.log(
    'node clockPractice.mjs timecode.json [--show Show.oap] [--port 5196] [--open]\nUse 127.0.0.1 for both addresses. The clock starts paused.',
  );
  process.exit(values.help ? 0 : 1);
}

const local = '127.0.0.1',
  address = local + ':' + port,
  origin = 'http://' + address;
const file = positionals[0];
const info = await stat(file);
if (!info.isFile() || info.size > 4096) throw Error('Choose a timecode JSON file up to 4 KiB.');
const config = parseArtClock(
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(file)),
);
if (config.bind !== local || config.source !== local)
  throw Error('Clock practice requires both bind and source to be 127.0.0.1.');
const key = randomBytes(32).toString('hex');
const page = (await readFile(new URL('./clock-practice.html', import.meta.url), 'utf8')).replace(
  '__CLOCK_KEY__',
  key,
);
const [n, d] = cadence(config.rate);
const frameMs = (1000 * d) / n;
const start = parseCode(config.start, config.rate);
async function readIndex(path) {
  if (path === undefined) return null;
  const f = await stat(path);
  if (!f.isFile() || f.size > PLAYER_LIMIT) throw Error('Select a valid .oap snapshot.');
  const { plan } = await unpackPlayer(await readFile(path));
  if (plan.mode !== 'timeline') throw Error('Choose a timeline snapshot.');
  const show = plan.show;
  // Take the first label at or after a cue, so a snapped position does
  // not start the rehearsal on the outgoing look.
  function point(name, at) {
    const index = Math.ceil((at * n) / d);
    return { name, at: (index * d) / n, code: formatCode(start + index, config.rate) };
  }
  return {
    name: show.name,
    markers: (show.timecode?.markers ?? []).map((m) => point(m.name, m.at)).sort((a, b) => a.at - b.at),
    cues: show.cues.map((c, i) => point(i + 1 + ' · ' + c.name, c.time)),
  };
}
const index = await readIndex(values.show);
const type = ['24', '25', '29.97df', '30'].indexOf(config.rate);
const udp = createSocket('udp4');
udp.bind({ address: local, port: 0, exclusive: true });
await once(udp, 'listening');

let frame = -Math.round((5 * n) / d),
  playing = false,
  closed = false,
  anchor = 0,
  first = 0,
  timer;
let sent = 0,
  skipped = 0;
function status() {
  return {
    playing,
    position: (frame * d) / n,
    code: formatCode(start + frame, config.rate),
    sent,
    skipped,
    start: config.start,
    stream: config.stream,
    rate: config.rate,
  };
}

// Each frame is reconstructed from the fixed wire type and a legal SMPTE
// label. No destination, packet bytes or port are supplied by HTTP clients.
function tick() {
  if (!playing || closed) return;
  const now = performance.now();
  const due = first + Math.floor((now - anchor) / frameMs);
  if (due > frame) {
    skipped += due - frame - 1;
    frame = due;
    const [hh, mm, ss, ff] = codeDigits(start + frame, config.rate);
    const data = Buffer.from([
      65,
      114,
      116,
      45,
      78,
      101,
      116,
      0,
      0,
      151,
      0,
      14,
      0,
      config.stream,
      ff,
      ss,
      mm,
      hh,
      type,
    ]);
    udp.send(data, 6454, local, (error) => {
      if (closed) return;
      if (error) finish(error);
      else sent++;
    });
  }
  const next = anchor + (frame - first + 1) * frameMs;
  timer = setTimeout(tick, Math.max(1, Math.ceil(next - performance.now())));
}

function play(target) {
  clearTimeout(timer);
  first = target;
  frame = first - 1;
  anchor = performance.now();
  playing = true;
  tick();
}

function command(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('Choose a clock action.');
  const { action, value } = body;
  const count = Object.keys(body).length;
  if (action === 'locate' && count === 2) {
    if (!Number.isFinite(value) || Math.abs(value) > 86398)
      throw Error('Enter seconds between −86398 and 86398.');
    frame = Math.round((value * n) / d);
    if (playing) play(frame);
  } else if (action === 'play' && count === 1) {
    if (!playing) play(frame);
  } else if (action === 'pause' && count === 1) {
    playing = false;
    clearTimeout(timer);
  } else throw Error('Choose Play, Pause or Locate.');
  return status();
}

const server = createServer(
  { maxHeaderSize: 8192, requestTimeout: 10000, headersTimeout: 5000 },
  async (req, res) => {
    const reply = (code, data, html = false) => {
      res.writeHead(code, {
        'Content-Type': html ? 'text/html; charset=utf-8' : 'application/json',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
      });
      res.end(html ? data : JSON.stringify(data));
    };
    const deny = () => reply(403, { error: 'Check the clock address or reopen the practice page.' });
    try {
      if (
        closed ||
        req.headers.host !== address ||
        req.socket.remoteAddress !== local ||
        (req.headers.origin && req.headers.origin !== origin)
      )
        return deny();
      if (req.method === 'GET' && req.url === '/') return reply(200, page, true);
      if (req.headers['x-clock-key'] !== key) return deny();
      if (req.method === 'GET' && req.url === '/api/marks') return reply(200, index);
      if (req.method === 'GET' && req.url === '/api/state') return reply(200, status());
      if (req.method === 'POST' && req.url === '/api/command') {
        if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json')
          return deny();
        const length = Number(req.headers['content-length']);
        if (!Number.isInteger(length) || length < 1 || length > 256 || req.headers['transfer-encoding'])
          throw Error('Invalid command length.');
        let bytes = 0;
        const parts = [];
        for await (const part of req) {
          bytes += part.length;
          if (bytes > length) throw Error('Invalid command length.');
          parts.push(part);
        }
        if (closed || bytes !== length) return deny();
        return reply(200, command(JSON.parse(Buffer.concat(parts).toString('utf8'))));
      }
      reply(404, { error: 'Unknown clock action.' });
    } catch (e) {
      reply(400, { error: String(e.message || e).slice(0, 160) });
    }
  },
);

function finish(error) {
  if (closed) return;
  closed = true;
  playing = false;
  clearTimeout(timer);
  udp.close();
  server.close();
  server.closeAllConnections();
  if (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
server.maxConnections = 16;
for (const signal of ['SIGTERM', 'SIGINT', 'SIGBREAK']) process.once(signal, () => finish());
server.on('error', finish);
udp.on('error', finish);
server.listen(port, local, () => {
  console.log('Practice clock paused at ' + origin + '/ · ArtTimeCode only · 127.0.0.1:6454');
  if (values.open) {
    const app =
      process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const child = spawn(app, [origin + '/'], { stdio: 'ignore', windowsHide: true });
    child.on('error', () => console.log('Open the clock address above in your browser.'));
    child.unref();
  }
});
