// Incoming Universal Real Time SysEx, MIDI Show Control (RP-002).
// Directed, numbered lighting commands on the selected cue list.
// This decoder has no port access, callbacks, state, or transport side effects.

export function validMSCList(list: string): boolean {
  return typeof list === 'string' && list.length <= 24 && (!list || /^\d+(?:\.\d+)*$/.test(list));
}

export function encodeMSC(cue: number, device: number, list = '', command: 1 | 2 | 3 = 1) {
  if (
    !Number.isInteger(cue) ||
    cue < 0 ||
    cue >= 999999 ||
    !Number.isInteger(device) ||
    device < 0 ||
    device > 111 ||
    !validMSCList(list) ||
    ![1, 2, 3].includes(command)
  )
    throw Error('Check the MSC cue, command, list and device ID.');
  const address = String(cue + 1) + (list ? '\0' + list : '');
  return Uint8Array.of(0xf0, 0x7f, device, 2, 1, command, ...new TextEncoder().encode(address), 0xf7);
}

/** STOP and RESUME may only address a numbered cue in the preview. */
export function readMSCCommand(data: Uint8Array, device: number, count: number, list = '') {
  const code = data[5];
  if ((code !== 1 && code !== 2 && code !== 3) || data.length > 48) return;
  const go = data.slice();
  go[5] = 1;
  const hit = parseMSC(go, device, count, list);
  if (hit) return { ...hit, command: code === 1 ? 'go' : code === 2 ? 'stop' : 'resume' };
}

export function parseMSC(
  data: Uint8Array,
  deviceId: number,
  cueCount: number,
  list = '',
): { cue: number; format: 'general' | 'moving' } | undefined {
  // 00–6F are individual devices. Do not respond to groups, all-call IDs,
  // "all types", sound, machinery, macros, or unaddressed GO-next commands.
  if (
    !Number.isInteger(deviceId) ||
    deviceId < 0 ||
    deviceId > 0x6f ||
    !Number.isSafeInteger(cueCount) ||
    cueCount < 1 ||
    !validMSCList(list) ||
    data.length < 8 ||
    data.length > 48 ||
    data[0] !== 0xf0 ||
    data[1] !== 0x7f ||
    data[2] !== deviceId ||
    data[3] !== 0x02 ||
    (data[4] !== 0x01 && data[4] !== 0x02) ||
    data[5] !== 0x01 ||
    data[data.length - 1] !== 0xf7
  )
    return;

  // Accept console labels like 4.000, never truncate 4.001 to cue 4.
  // The optional list is an exact address. A path or trailing NUL is not
  // equivalent to the default list, and unknown bytes cannot become digits.
  const payload = String.fromCharCode(...data.subarray(6, -1));
  const [label, destination, ...path] = payload.split('\0');
  if (path.length || destination !== (list || undefined) || !/^\d{1,6}(?:\.0{1,3})?$/.test(label)) return;
  const number = Number(label);
  if (number >= 1 && number <= cueCount)
    return { cue: number - 1, format: data[4] === 0x01 ? 'general' : 'moving' };
}
