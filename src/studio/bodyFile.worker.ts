import { listEquipmentModes, readEquipment } from './equipmentRead';
self.onmessage = async ({ data }: { data: { file: File; mode?: string } }) => {
  try {
    if (data.file.size > 128 * 1024 * 1024) throw Error('Choose a fixture file up to 128 MiB.');
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    if (data.mode !== undefined) self.postMessage({ body: readEquipment(bytes, data.mode) });
    else self.postMessage({ modes: listEquipmentModes(bytes) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not open this fixture.' });
  }
};
