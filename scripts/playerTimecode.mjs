import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { ArtClock, validateArtClock, validateChaseDuration } from './playerRuntime.mjs';

// The timing input changes when the lighting will run. Bind a live review to
// that choice as well as the snapshot (and ordered routes, when present).
export function reviewClock(digest, mode, duration, value, routing, standby = false) {
  if (mode !== 'timeline')
    throw Error('ArtTimeCode needs a timeline snapshot. GO stacks use the local clock.');
  const timecode = validateArtClock(value);
  validateChaseDuration(duration, timecode.rate);
  if (standby) {
    const plan = routing?.routePlan;
    if (
      plan?.version !== 2 ||
      !plan.transport.sacnSync ||
      plan.routes.some((route) => route.protocol !== 'sacn')
    )
      throw Error('Standby needs a reviewed v2 sACN-only plan with synchronization.');
  }
  const reviewSha256 =
    routing && !routing.reviewSha256
      ? undefined
      : createHash('sha256')
          .update(
            (standby ? 'Open Ambilight manual standby v1\n' : 'Open Ambilight ArtTimeCode v1\n') +
              (routing?.reviewSha256 ?? digest) +
              '\n' +
              JSON.stringify(timecode),
          )
          .digest('hex');
  return { timecode, reviewSha256, ...(standby ? { standby: true } : {}) };
}

// Receive only. No socket exists for --inspect or for ordinary player sessions.
export async function listenClock(timecode, duration, failed) {
  const clock = new ArtClock(timecode, duration);
  const socket = createSocket('udp4');
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    try {
      socket.close();
    } catch (e) {
      if (e.code !== 'ERR_SOCKET_DGRAM_NOT_RUNNING') throw e;
    }
  }
  try {
    socket.bind({ address: timecode.bind, port: 6454, exclusive: true });
    await once(socket, 'listening');
  } catch (e) {
    close();
    throw Error('Cannot receive ArtTimeCode on ' + timecode.bind + ':6454. ' + e.message);
  }
  socket.on('error', (e) => {
    if (!closed) failed(e);
  });
  socket.on('message', (bytes, info) => {
    if (closed) return;
    try {
      clock.receive(bytes, info.address, performance.now());
    } catch (e) {
      failed(e);
    }
  });
  return { sample: (now) => clock.sample(now), close };
}
