// Incoming Universal Real Time SysEx, MIDI Show Control (RP-002).
// Deliberately only a directed, numbered lighting GO on the selected cue list.
// This decoder has no port access, callbacks, state, or transport side effects.

export function validMSCList(list: string): boolean {
  return typeof list === 'string' && list.length <= 24 && (!list || /^\d+(?:\.\d+)*$/.test(list));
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
