import { strToU8, unzipSync, Zip, ZipPassThrough, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { replaceScene } from '../mvrArchive';

const XML = 'GeneralSceneDescription.xml';
const old = strToU8('<GeneralSceneDescription><Scene/></GeneralSceneDescription>');
const scene = strToU8('<GeneralSceneDescription><Scene><Layers/></Scene></GeneralSceneDescription>');
const MiB = 1024 * 1024;

describe('MVR resource preservation', () => {
  it('only changes the root scene, preserving stored and deflated resources and the source', () => {
    const profile = zipSync({ 'description.xml': strToU8('<GDTF/>') });
    const mesh = new Uint8Array([255, 4, 0, 23, 98, 44]);
    const input = zipSync({
      'Fixture Maker@Spot 2.gdtf': profile,
      [XML]: old,
      'Décor.glb': [mesh, { level: 0 }],
      'vendor.bin': new Uint8Array(),
    });
    const before = input.slice();
    const output = replaceScene(input, scene);
    expect(input).toEqual(before);
    expect(unzipSync(output)).toEqual({ ...unzipSync(before), [XML]: scene });
  });

  it('requires exactly one nonempty scene with the exact filename', () => {
    const invalid: Record<string, Uint8Array>[] = [
      { 'model.glb': old },
      { [XML.toLowerCase()]: old },
      { [XML]: new Uint8Array() },
    ];
    for (const files of invalid)
      expect(() => replaceScene(zipSync(files), scene)).toThrow(/scene/i);
    expect(() => replaceScene(zipSync({ [XML]: old }), new Uint8Array())).toThrow(/non-empty/);
    const duplicate = zipSync({ [XML]: old, [XML.toLowerCase()]: old });
    expect(() => replaceScene(duplicate, scene)).toThrow(/duplicate/i);
    // Make the second entry byte-identical in both headers, bypassing JS object key uniqueness.
    const name = strToU8(XML.toLowerCase());
    for (let i = 0; i < duplicate.length; i++)
      if (name.every((b, j) => duplicate[i + j] === b)) duplicate.set(strToU8(XML), i);
    expect(() => replaceScene(duplicate, scene)).toThrow(/duplicate/i);
  });

  it.each([
    '../asset', 'folder/mesh.glb', 'a\\b', '/abs', 'A:file', 'bad\0name', '..', 'foo.',
    '__proto__', 'prototype', 'constructor', 'toString', 'NUL.bin',
  ])('refuses an unsafe resource %j', (name) => {
    expect(() => replaceScene(zipSync({ [XML]: old, [name]: old }), scene)).toThrow(/unsafe/i);
  });

  it('rejects resource collisions and symbolic links', () => {
    const collision = zipSync({ [XML]: old, 'é.glb': old, 'e\u0301.GLB': old });
    expect(() => replaceScene(collision, scene)).toThrow(/duplicate/i);
    const link = zipSync({ [XML]: old, 'link.bin': [old, { os: 3, attrs: 0xa1ff0000 }] });
    expect(() => replaceScene(link, scene)).toThrow(/regular files/i);
  });

  it('bounds the source, replacement and entry count', () => {
    const original = zipSync({ [XML]: old });
    expect(() => replaceScene(new Uint8Array(128 * MiB + 1), scene)).toThrow(/128 MiB/);
    expect(() => replaceScene(original, new Uint8Array(32 * MiB + 1))).toThrow(/32 MiB/);
    const many: Record<string, Uint8Array> = { [XML]: old };
    for (let i = 0; i < 8192; i++) many[i + '.bin'] = new Uint8Array();
    expect(() => replaceScene(zipSync(many, { level: 0 }), scene)).toThrow(/8192/);
  });

  it('checks expanded sizes before allocating memory for resources', () => {
    const bytes = zipSync({ [XML]: old, 'a.glb': new Uint8Array(200000) }, { level: 0 });
    const view = new DataView(bytes.buffer);
    const first = view.getUint32(bytes.length - 22 + 16, true);
    const second = first + 46 + XML.length;
    view.setUint32(second + 24, 1, true);
    expect(() => replaceScene(bytes, scene)).toThrow(/invalid MVR file size/i);
    // Declare a deflated payload within the ZIP expansion ratio but over the total budget.
    view.setUint16(second + 10, 8, true);
    view.setUint32(second + 24, 192 * MiB - old.length, true);
    expect(() => replaceScene(bytes, scene)).toThrow(/192 MiB/);
    view.setUint32(second + 24, 192 * MiB, true);
    expect(() => replaceScene(bytes, old)).toThrow(/192 MiB/);
  });

  it('refuses a deflated resource shorter than its declared size', () => {
    const bytes = zipSync({ 'mesh.glb': old, [XML]: old });
    const view = new DataView(bytes.buffer);
    const first = view.getUint32(bytes.length - 22 + 16, true);
    view.setUint32(first + 24, old.length + 1, true);
    expect(() => replaceScene(bytes, scene)).toThrow(/incomplete/i);
  });

  it('rejects a changed resource even when its length is intact', () => {
    const mesh = Uint8Array.of(1, 2, 3, 4);
    const bytes = zipSync({ 'mesh.glb': [mesh, { level: 0 }], [XML]: old });
    bytes[30 + 'mesh.glb'.length] ^= 1;
    expect(unzipSync(bytes)['mesh.glb']).toHaveLength(mesh.length);
    expect(() => replaceScene(bytes, scene)).toThrow(/checksum.*mesh\.glb/i);
  });

  it('accepts streamed entries whose local headers omit the checksum', () => {
    const chunks: Uint8Array[] = [];
    const zip = new Zip((error, chunk) => {
      if (error) throw error;
      chunks.push(chunk);
    });
    const file = new ZipPassThrough(XML);
    zip.add(file);
    file.push(old, true);
    zip.end();
    const bytes = Uint8Array.from(chunks.flatMap((chunk) => [...chunk]));
    expect(unzipSync(replaceScene(bytes, scene))[XML]).toEqual(scene);
  });

  it('checks the original scene as well as the resources, including entries after ZIP comments', () => {
    const bytes = zipSync({ 'font.bin': [old, { comment: 'Vendor data' }], [XML]: old });
    const view = new DataView(bytes.buffer);
    const first = view.getUint32(bytes.length - 22 + 16, true);
    const second = first + 46 + 'font.bin'.length + 'Vendor data'.length;
    bytes[second + 16] ^= 1;
    expect(() => replaceScene(bytes, scene)).toThrow(/checksum.*GeneralSceneDescription/i);
  });
});
