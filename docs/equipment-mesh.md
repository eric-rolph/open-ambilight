# Embedded fixture models

The fixture reader treats a body as separate parts. Each part keeps its authored pivot so that the yoke turns around its bearing and the head tilts around its axle. The [GDTF 1.2 model definition](https://gdtf-development.com/help/developers/gdtf_1_2/file-format-definition/index.html) sets length along X, width along Y and height along Z. Each positive dimension scales its own axis about the pivot before the geometry placement is applied. Studio retains the source extent for a missing or zero dimension. A flat surface with a positive requested thickness cannot be scaled into a solid and fails the mesh check.

## Geometry limits

- A [glTF 2.0](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#coordinate-system-and-units) GLB enters as a static triangle mesh in metres. The conversion from glTF to the hanging fixture frame maps (X, Y, Z) to (X, −Z, Y). Mesh transformations and mirrored winding are handled before conversion. A double-sided material keeps the whole part visible from either side. The reader requires embedded buffers and excludes skins, morph targets, compressed primitives and sparse accessors.
- The 3DS reader uses [editor mesh coordinates](https://fileformats.org/3d/mesh/3ds/mesh/) and the [MVR millimetre convention](https://gdtf-share.com/help/developers/mvr_1_6/file-format-definition/index.html) with a positive master scale. A 3DS editor mesh already contains world coordinates within the part. Reapplying its local reference frame could displace it. Separate meshes keep local index tables. Empty objects, unreferenced points and degenerate triangles contribute no surface.
- The per-file ceilings are 12 MiB and 24,000 triangles before dropping degenerate faces. The 3DS reader also limits the file to 72,000 declared vertices and 65,536 visited chunks. Extra payloads such as material names and texture references stay opaque. The reader makes no network requests. Source animation tracks, 3DS keyframer transforms and materials are outside this check. Fixture movement depends on the supplied GDTF axes.

## Checks on local files

The installed grandMA3 onPC 2.5.1 demo MVR contained seven fixture types. Five referenced model files. Two used primitives. The following numbers count each embedded source part once, before placement or repetition.

| Fixture profile | Files | Triangles | Largest difference between raw and declared extents |
| --- | ---: | ---: | ---: |
| Martin MAC Ultra Performance | 3 × 3DS | 2,100 | 0.0005 mm |
| Martin MAC Aura XB | 3 × 3DS | 1,588 | 0.473 mm |
| Robe Robin SuperSpikie | 3 × GLB | 1,797 | 12.468 mm |
| Prolights Sunrise2IP | 3 × 3DS | 3,500 | 0.0002 mm |
| Prolights EclFresnel2KTW | 3 × 3DS | 1,762 | 0.0005 mm |

All 45 part extents matched their declared values to within 0.000001 mm after scaling. The seven schematic GLB parts in the Nightfall revision 3 touring MVR also passed, covering 1,028 source triangles. These measurements check file decoding. Physical dimensions, travel, clearances, materials and lens characteristics still require independent verification.

Run `npx vitest run equipmentMesh mvrMesh` from the project root to repeat the synthetic tests for axes, scale, malformed inputs, mesh boundaries and winding. The original vendor files remain private.
