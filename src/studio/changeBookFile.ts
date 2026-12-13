import { readBundle } from './bundle';
import { maxJson, nativeShow, validateBundle } from './bundleData';
import { validateShow, type Show } from './model';

export async function readRehearsal(file: Blob): Promise<Show> {
  const bytes = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (bytes[0] !== 80 || bytes[1] !== 75) {
    if (file.size > maxJson) throw Error('Use show JSON up to 32 MiB or a production ZIP up to 64 MiB.');
    let data;
    try {
      data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
    } catch {
      throw Error('Unable to read this file. Choose a Studio show or production ZIP.');
    }
    if (data?.format === 'open-ambilight/6') return validateShow(data);
    if (data?.kind === 'show') return nativeShow(data, validateBundle(data));
    throw Error(
      'Choose a complete Studio show or production ZIP. Individual modules and set lists contain different records.',
    );
  }
  const bundle = await readBundle(file);
  if (bundle.kind !== 'show') throw Error('Use a ZIP saved from a complete show.');
  return nativeShow(bundle, validateBundle(bundle));
}
