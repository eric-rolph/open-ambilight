# MVR interoperability tests

Use the portable plot for exchanging a rig with a collaborator. It includes a [GDTF](https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md) planning profile per distinct exported fixture description. An [MVR](https://github.com/mvrdevelopment/spec/blob/main/mvr-spec.md#node-definition-fixture) carries the profile links, patch, fixture identity and placement. Where included, scenery travels as GLB geometry. Keep the original [Studio production](production-exchange.md) for editable cues, media decisions, fixture settings and scenery. Use **Update MVR plot** with the original external file to preserve a vendor's profiles, resources and layout.

## Nightfall at Red Rocks

The test uses two versions of the same simulated show. These are study rigs. No venue survey, physical fixture or live output was used.

| Version | Fixtures | Profiles | Pixels in Studio | Universes | Occupied slots | Scenic objects |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Extended | 400 | 7 | 9,600 | 101 | 40,440 | 21 |
| Compact | 400 | 7 | 9,600 | 93 | 37,344 | 21 |

The plot includes 96 overhead fixtures, 48 on side towers, 24 rock washes, 24 floor beams, 48 pixel rails, 128 wall tiles and 32 apron units. The automated checks cover two distinct paths.

1. **Studio round trip.** Export and import the actual archive, verify every fixture against its source, then simulate a 250 mm move. Test preservation of the pixel feed, accessory, authored controls, personality and patch. Check custom deck height separately. **Update XYZ** matches all 400 fixture UUIDs, changes one and leaves cues and the original patch intact.
2. **Independent round trip.** Read every exported UUID, DMX break, start and linked mode footprint using pymvr and pygdtf. Use pymvr to move one fixture 250 mm and write a new scene without Studio's private data. Copy all resources back unchanged. Check the revised plot independently and reopen in Studio. Both rigs retained all expected addresses, channel counts and fixture origins, including the edited position. Studio read all 21 scenic objects and kept the returned fixtures disabled. This test compares object counts, not mesh equivalence.

When an editor retains Studio metadata, the importer recomputes each generated GDTF and compares its complete bytes, mode and filename before restoring the Studio personality. Changed or even recompressed profiles go through external fixture review. Missing or ambiguous links block patch import. This is a consistency check, not a signature. Only open trusted files and review channel assignments independently. Generated profiles represent patch occupancy. Slots marked **NoFeature** reserve addresses without describing a hardware function.

## Vendor archives

The offline regression also read an MA Demostage file and eight [Vectorworks Vision samples](https://university.vectorworks.net/mod/page/view.php?id=5792). Six contained fixtures. Each received one 250 mm position revision with all other archive resources checked byte for byte after decompression. The independent readers agreed with Studio on all 164 fixture IDs, breaks, starts and slot widths across the original and revised files. Counts refer to file entries. The examples can share equipment.

| Source | Fixtures | Occupied slots |
| --- | ---: | ---: |
| MA Demostage | 119 | 7,508 |
| Vision Motion Demo 2 | 17 | 697 |
| Curtain Pipe | 12 | 492 |
| DS Truss | 8 | 328 |
| Spiral Truss Hi | 4 | 164 |
| Spiral Truss Lo | 4 | 164 |

The other three Vision archives contained scenery only. Studio opened 16, 4 and 4 scenic placements respectively. See [the console and CAD study](console-study.md#results-from-actual-exchange-files) for more detail. These results do not establish successful loading by a specific vendor application. Check on the actual recipient version in an offline workspace before delivery.

## Repeat the checks

Run from a checkout with project dependencies installed. The Python comparison needs two optional libraries. The generated Nightfall tests do not require any vendor files.

```sh
npm test -- src/studio/__tests__/mvrTouring.test.ts
python -m pip install pymvr==1.0.7 pygdtf==1.4.5
python scripts/check_portable_mvr.py
```

To test a trusted local fixture plot with linked profiles, use `python scripts/cross_read_mvr.py "Plot.mvr"`. This additional test requires a movable fixture and verifies the original vendor resources and one Studio revision in memory. Sample archives are excluded from the repository.
