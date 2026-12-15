# How Studio assembles a GDTF fixture

Inspect the mode used on the actual patch. Different modes can reference different parts and emitters in the same file. Geometry, programming and output permissions remain separate. A plausible picture does not validate control channels, optical performance or physical clearances.

## What follows the model

The reader uses the [GDTF geometry hierarchy](https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md#geometry-collect) and the selected DMX mode. It fits the [embedded GLB or 3DS parts](equipment-mesh.md) to the declared dimensions in metres. Each position matrix places the local part relative to its parent. Mirrored parts retain their face orientation. A geometry reference can replace the root model while retaining its children.

A moving head rotates around its own pivots. Studio resolves the geometry targets of Pan and Tilt, even in files that use general geometry nodes for these parts. In the hanging fixture frame, pan starts on local Z and tilt on local X. Rotating a parent rotates its child axes too. A virtual motor channel without an offset represents manual adjustment. Multiple unresolved hinges and conflicting shared pivots remain at rest.

The [beam definition](https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md#geometry-type-beam) locates each aperture. The rest direction is local negative Z. A Glow or None source illuminates its face only. A positive identification of a cell requires the reference's break, DMX offset and channel declaration to agree with the light's imported channel map. Document order alone cannot identify a pixel. Directly addressed beams and beams beneath a reference can inherit the nearest verified binding inside their own instance. Nested names retain the full reference path. The fixture inspector reports separately mapped cells for [independent DMX breaks](gdtf-breaks.md). Each break numbers its cells locally. A multi-break assembly remains an inspection model and cannot be bound to just one fixture row in the stage renderer.

## Review the limits

- Default model files take priority over low and high detail alternatives. At each detail level, GLB takes priority over 3DS. The reader uses only embedded files and checks the description and selected mesh checksums.
- The reader approximates named primitives, circular apertures and unmeasured housing details. It keeps limited passive geometry for unsupported devices and omits specialist emitters. Missing parts and unsupported relationships need review.
- One assembly can have up to 1,024 parts, 1,024 apertures and 48,000 triangles. The reader bounds references to 64 levels and 8,192 visits. A GDTF can contain up to 128 modes and 4,096 files. Each description or individual model can expand to 12 MiB, with a 32 MiB aggregate limit for the selected models. Stage rendering has its own budget.
- The geometry inspection does not evaluate rigging, play device macros or alter the channel map.

## Rehearsal evidence

All 24 modes across the seven GDTF types in the locally installed grandMA3 onPC 2.5.1 demo MVR yielded geometry. In the Generic LED Wall, 100 individual emitters matched 100 distinct cells. In the dual-source Sunrise2IP Basic mode, the first emitter in the file matched the second cell. The MagicDot SX geometry includes a rotated tilt axis. The Robin SuperSpikie lens centre was 0.694 m below the base origin, matching the sum of its three declared offsets.

The seven earlier Nightfall V3 GDTF profiles yielded static schematic bodies. Both modes of the Robin BMFL Spot in a Vectorworks Vision sample and four generic Vectorworks 2027 lamp profiles also yielded geometry. Three Showcase control profiles had no usable shape attached to their mode. Studio reported the missing geometry. These checks used private local inputs and verified parsing, positions and cell assignments.

Run `npm test -- src/studio/__tests__/equipmentRead.test.ts src/studio/__tests__/equipmentMesh.test.ts` for the synthetic geometry, pixel-order, corrupt-file and Nightfall exercises.
