import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { randomBytes } from 'node:crypto';
import {
  unpackPlayer,
  PLAYER_LIMIT,
  buildPatch,
  parseRoutePlan,
  parseArtClock,
  patchPorts,
  targetsFor,
} from './playerRuntime.mjs';
import { servePair, pairReview } from './playerPair.mjs';
import { reviewClock } from './playerTimecode.mjs';
import { PlayerHost, reviewRoutes } from './playerHost.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: 'string', default: '5194' },
    single: { type: 'boolean' },
    standby: { type: 'boolean' },
    'takeover-ms': { type: 'string' },
    pair: { type: 'string' },
    'pair-tls': { type: 'string' },
    tickets: { type: 'string' },
    journal: { type: 'string' },
    bridge: { type: 'string' },
    routes: { type: 'string' },
    timecode: { type: 'string' },
    review: { type: 'string' },
    inspect: { type: 'boolean' },
    open: { type: 'boolean' },
    help: { type: 'boolean' },
  },
});
const file = positionals[0],
  port = Number(values.port);
const address = '127.0.0.1:' + port,
  origin = 'http://' + address;
const studio = 'http://127.0.0.1:5191';
const nonce = () => randomBytes(32).toString('hex');
let session = nonce(),
  host,
  loading = false,
  shutting = false;
if (values.help) {
  console.log(
    'npm run player -- [snapshot.oap] [--port 5194] [--single] [--open] [--inspect] [--journal new.jsonl]\n' +
      'Rehearsal by default. Only a named file can use --bridge http://127.0.0.1:8091 --review <snapshot SHA-256>.\n' +
      'For timeline chase add --timecode timecode.json. For routed output add --routes routes.json.\n' +
      'For operator takeover add --standby with --timecode and synchronized sACN --routes. GO stays silent.\n' +
      'For automatic takeover see automatic-standby.md. Use --pair authority --tickets <new-folder> or --pair <ticket.json>.\n' +
      'Paired chase uses --takeover-ms 250 by default. Review --takeover-ms 125 separately for low-jitter links.\n' +
      'For a direct private link add --pair-tls <role.pair-tls.json> on each host. Players use --bridge https://<authority-ip>:<port>.\n' +
      'Supply the same options to --inspect and playback. For bridge output use --review <reviewSha256>.',
  );
  process.exit(0);
}
if (
  positionals.length > 1 ||
  (values['pair-tls'] !== undefined && (!values.pair || !values['pair-tls'])) ||
  (values.pair !== undefined && (!values.pair || !values.routes || !values.timecode || values.single || values.standby)) ||
  (values['takeover-ms'] !== undefined && (!values.pair || !['125','250'].includes(values['takeover-ms']))) ||
  (values.pair === 'authority' && (values.open || values.journal || (!values.inspect && !values.tickets))) ||
  (values.tickets !== undefined && values.pair !== 'authority') ||
  (values.standby && (!values.timecode || !values.routes || values.single)) ||
  !Number.isInteger(port) ||
  port < 1024 ||
  port > 65535 ||
  (values.timecode !== undefined && (!values.timecode || !file)) ||
  (values.routes !== undefined && (!values.routes || !file || (!values.inspect && !values.bridge))) ||
  (!file && (values.bridge || values.review || values.inspect || values.journal)) ||
  !!values.review !== !!values.bridge
)
  throw Error('Invalid player arguments. Use npm run player -- --help.');

async function loadRoutes(path) {
  const f = await stat(path);
  if (!f.isFile() || f.size > 65536) throw Error('Choose a routes JSON file up to 64 KiB.');
  const bytes = await readFile(path);
  return parseRoutePlan(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
}
async function loadClock(path) {
  const f = await stat(path);
  if (!f.isFile() || f.size > 4096) throw Error('Choose a timecode JSON file up to 4 KiB.');
  return parseArtClock(
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(path)),
  );
}
const timecode = values.timecode ? await loadClock(values.timecode) : undefined;
const routePlan = values.routes ? await loadRoutes(values.routes) : undefined;
const template = await readFile(new URL('./player-console.html', import.meta.url), 'utf8');
const welcome = await readFile(new URL('./player-open.html', import.meta.url), 'utf8');
async function install(bytes) {
  const target = await PlayerHost.create(bytes, { ...values, routePlan, timecode, reload: !file });
  if (shutting) {
    await target.stop();
    throw Error('Player closing.');
  }
  host = target;
  session = nonce();
  console.log(
    (host.standby
      ? 'Standby • GO follows timecode without output'
      : host.bridge
        ? 'Bridge selected'
        : 'Rehearsal') +
      '  ' +
      host.info.name +
      '  ' +
      host.info.fixtures +
      ' fixtures',
  );
  console.log('SHA-256  ' + host.info.digest + '\nJournal  ' + host.journal);
  if (timecode)
    console.log(
      `ArtTimeCode  ${timecode.source} → ${timecode.bind}:6454 · stream ${timecode.stream} · ${timecode.rate} · ${timecode.start}`,
    );
  if (host.info.reviewSha256) console.log('Review SHA-256  ' + host.info.reviewSha256);
}
if (file) {
  const f = await stat(file);
  if (!f.isFile() || f.size > PLAYER_LIMIT) throw Error('Select a valid .oap file.');
  const bytes = await readFile(file);
  if (values.inspect) {
    const { plan, digest } = await unpackPlayer(bytes);
    let routing;
    if (routePlan) {
      const patch = buildPatch(plan.show.fixtures);
      routing = reviewRoutes(digest, patch.universes, routePlan);
      routing.ports = patchPorts(patch).map((port) => ({
        ...port,
        targets: targetsFor(routePlan, port.universe),
      }));
    }
    console.log(
      JSON.stringify(
        {
          sha256: digest,
          ...routing,
          ...(timecode
            ? values.pair
              ? pairReview(digest, plan.mode, plan.show.duration, timecode, routing, values['takeover-ms'])
              : reviewClock(digest, plan.mode, plan.show.duration, timecode, routing, values.standby)
            : {}),
          mode: plan.mode,
          audio: plan.audio,
          name: plan.show.name,
          master: plan.show.master,
          duration: plan.show.duration,
          cues: plan.show.cues.length,
          fixtures: plan.show.fixtures.map((f) => ({
            name: f.name,
            enabled: f.enabled,
            universe: f.dmxUniverse,
            channel: f.dmxChannel,
            profile: f.profile,
            pixels: f.ledCount,
            personality: f.personality,
          })),
        },
        null,
        2,
      ),
    );
    // Let stdout drain before exiting, including large reports redirected to a file.
    await new Promise((resolve) => process.stdout.write('', resolve));
    process.exit(routing?.coverage.missing.length ? 1 : 0);
  }
  if (values.pair === 'authority')
    await servePair(bytes, { ...values, routePlan, timecode }, reviewRoutes);
  else await install(bytes);
}

async function read(req, limit) {
  const n = Number(req.headers['content-length']);
  if (!Number.isInteger(n) || n <= 0 || n > limit || req.headers['transfer-encoding'])
    throw Error('Invalid request length.');
  const body = Buffer.allocUnsafe(n);
  let offset = 0;
  for await (const b of req) {
    if (offset + b.length > n) throw Error('Unexpected data.');
    b.copy(body, offset);
    offset += b.length;
  }
  if (offset !== n) throw Error('Truncated request.');
  return body;
}

const server = createServer(
  { maxHeaderSize: 8192, requestTimeout: 15000, headersTimeout: 5000 },
  async (req, res) => {
    const reply = (status, data, html = false) => {
      res.setHeader('Content-Type', html ? 'text/html; charset=utf-8' : 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
      );
      res.writeHead(status);
      res.end(html ? data : JSON.stringify(data));
    };
    const deny = () => reply(403, { error: 'Check the console address or reopen the current player.' });
    try {
      if (shutting || req.headers.host !== address || req.socket.remoteAddress !== '127.0.0.1') return deny();
      const source = req.headers.origin;
      const handoff = !file && req.url === '/api/load' && source === studio;
      if (source && source !== origin && !handoff) return deny();
      if (handoff) {
        res.setHeader('Access-Control-Allow-Origin', studio);
        res.setHeader('Vary', 'Origin');
        if (req.method === 'OPTIONS') {
          res.setHeader('Access-Control-Allow-Methods', 'POST');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Studio-Player');
          res.writeHead(204);
          res.end();
          return;
        }
      }
      if (req.method === 'GET' && req.url === '/') {
        const html = !host || (!file && host.closed) ? welcome : template;
        return reply(
          200,
          html
            .replaceAll('__PLAYER_KEY__', session)
            .replace('<head>', '<head><meta name="player-key" content="' + session + '">'),
          true,
        );
      }
      if (handoff ? req.headers['x-studio-player'] !== 'rehearsal' : req.headers['x-player-key'] !== session)
        return deny();
      if (req.method === 'POST' && source === (handoff ? studio : origin)) {
        if (!file && req.url === '/api/load' && req.headers['content-type'] === 'application/octet-stream') {
          if (loading || (host && !host.closed))
            return reply(409, {
              error: 'The player already has a show. Stop it there before sending another.',
            });
          loading = true;
          try {
            await install(await read(req, PLAYER_LIMIT));
            return reply(200, { digest: host.info.digest });
          } finally {
            loading = false;
          }
        }
        if (req.url === '/api/command' && host && req.headers['content-type'] === 'application/json') {
          const current = host,
            key = session;
          const cmd = JSON.parse((await read(req, 1024)).toString('utf8'));
          if (current !== host || session !== key) return deny();
          return reply(200, await current.command(cmd));
        }
      }
      if (host && req.method === 'GET' && req.url === '/api/show') return reply(200, host.info);
      if (host && req.method === 'GET' && req.url === '/api/state') return reply(200, host.status());
      reply(404, { error: 'Unknown player action.' });
    } catch (e) {
      reply(400, { error: String(e.message || e).slice(0, 500) });
    }
  },
);
server.maxConnections = 32;
async function finish(reason) {
  if (shutting) return;
  shutting = true;
  server.close();
  if (host) await host.stop(reason);
  server.closeAllConnections();
}
server.on('error', (e) => {
  console.error(e.message);
  process.exitCode = 1;
  void finish('Player listener failed.');
});
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.once(sig, () => void finish());
if (values.pair !== 'authority') server.listen(port, '127.0.0.1', () => {
  console.log('Open Ambilight player ready at ' + origin + '/');
  if (values.open) {
    // Only a fixed loopback origin and validated numeric port enter the browser command.
    const app =
      process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const child = spawn(app, [origin + '/'], { stdio: 'ignore', windowsHide: true });
    child.on('error', () => console.log('Open the address above in your browser.'));
    child.unref();
  }
});
