# Check a rendered FSEQ offline

An FSEQ carries time-stepped channel bytes. Keep the original sequencing project, patch and media for editing. Treat these checks as a comparison of files only. Keep test sequences away from lighting outputs and devices.

## Compare an export

[The standalone Python checker](../scripts/check_fseq.py) reads the [Falcon Player format](https://github.com/FalconChristmas/fpp/blob/master/docs/FSEQ_Sequence_File_Format.txt) independently of Studio. Use Python 3.10 or later in a local environment. Raw and zlib/gzip files need only the standard library. For Zstandard, install `zstandard==0.26.0` in that environment.

```sh
python scripts/check_fseq.py original.fseq --frame 0 --frame 10 --channel 1 --channel 513
python scripts/check_fseq.py original.fseq --compare returned.fseq
python scripts/check_fseq.py original.fseq --compare excerpt.fseq --offset 17
```

- Frame numbers start at zero. Channel numbers start at one. With 512-slot universes, channel 513 corresponds to universe 2, slot 1.
- The JSON report includes version, timing, block and range counts, packed and expanded widths, producer when available, tags and lengths. It omits media filenames. The first, middle and last frames are sampled by default. Repeat `--frame` for other hashes and channel values. Channel minima, maxima, nonzero counts and totals cover the entire source.
- `file_sha256` includes all metadata and compression. `dense_sha256` covers all expanded frame bytes in order, filling sparse gaps with zero. For comparisons the checker compares the bytes directly, including gaps. It also checks time step, expanded width and frame count. To check a shorter excerpt, give its zero-based starting frame with `--offset`. The return determines the excerpt length.
- Run comparisons on unchanged data. A mismatch exits with an error and identifies the first changed frame and channel. An intentionally edited sequence needs an independent expected result. Equal channel values cannot verify fixture identities, motion limits or physical output.

The checker accepts PSEQ 1.0 and 2.0–2.3 headers with the supported layouts. It checks indexed block boundaries, decoded lengths and available stream checksums. Files without checksums still need an independent reference to detect plausible changes. It skips embedded metadata without executing or opening its contents. Limits include 512 MiB each for the file and expanded data, 500,000 frames, 8,388,608 absolute channels and 64 MiB per decoded block. These are checker limits. It can reject unusual padding and extensions.

## Reproduce the rehearsal

The generator writes six original test files. Choose a fresh folder outside the source tree. Existing names are never overwritten. No media, desk connection or project download is needed.

```sh
python scripts/check_fseq.py --generate ../fseq-check
python scripts/check_fseq.py ../fseq-check/home.fseq --compare ../fseq-check/home-zlib.fseq
python scripts/check_fseq.py ../fseq-check/home.fseq --compare ../fseq-check/home-cut.fseq --offset 17
python scripts/check_fseq.py ../fseq-check/arena.fseq --compare ../fseq-check/arena-packed.fseq --frame 600 --channel 9 --channel 512
```

| Test | Frames at 25 ms | Expected expanded SHA-256 |
| --- | ---: | --- |
| 120 RGB pixels, V1 raw, V2 raw and V2 zlib | 240 | `03eb88e19270be0138d72a2b96f487b555da1f420ceca948fe5560191cc56ed5` |
| Home excerpt from frame 17 | 120 | `03c5b635b997187af1731fb88fad0c5bacdaf2d6abe0c7fae10d4c758e9189f8` |
| 400 fixtures, V2 sparse raw and V2 sparse Zstandard | 1,200 | `b06f15c6fd02c142af55263142a3eb6e5690f1e8d0c9c01b2a562dc6cb85fb9e` |

The larger test uses the [Nightfall production bank layout](../src/studio/nightfallRig.ts). It populates 240 dimmer positions and 8,448 RGB pixels on the wall and apron with deterministic ramps. Each frame holds 40,440 packed slots in 101 ranges that expand to 51,584 absolute channels. The Zstandard version has 300 independent blocks, exercising the high count bits. Each has a checksum and no declared content size. All 61,900,800 expanded bytes matched the raw test. The checker rejected a flipped checksum bit, truncation and trailing bytes. A one-byte edit in the RGB test was localized to frame 19, channel 113.

## Independent files

Three uncompressed 200-channel V2.2 files from the [Tesla xLights examples](https://github.com/teslamotors/light-show) were decoded locally. Only the sequence files were inspected. No third-party sequences are included here. Follow the pinned links and use the original raw file to reproduce the checks.

| Source | Producer | Step | Frames | Expanded SHA-256 |
| --- | --- | ---: | ---: | --- |
| [The Arrival, car 1](https://github.com/teslamotors/light-show/blob/9f949512146d881b6eb66d042b22ee3f9e115afb/examples/lightshow_example_3_The_Arrival_5_Car/Car%20%231/LightShow/lightshow.fseq) | xLights 2023.20 | 25 ms | 4,410 | `5b1e9438b58b544a46dfe9c23c79f069874ce300c3efbdb239f9aeb7980e20f2` |
| [The Arrival, car 2](https://github.com/teslamotors/light-show/blob/9f949512146d881b6eb66d042b22ee3f9e115afb/examples/lightshow_example_3_The_Arrival_5_Car/Car%20%232/LightShow/lightshow.fseq) | xLights 2023.20 | 50 ms | 2,205 | `594ef885c0315c8c6d09b27ad93dbd68aa0375265d2b4f71a002b712cac05bc3` |
| [Cyber Symphony, car 1](https://github.com/teslamotors/light-show/blob/9f949512146d881b6eb66d042b22ee3f9e115afb/examples/lightshow_example_5_Cyber_Symphony_4_Car/Car%20%231/LightShow/lightshow.fseq) | xLights 2024.15 | 20 ms | 4,454 | `09913db8b0dffde341deffcf22bfa62e20712870e6d4080c0c3904caccbfce69` |

The compressed and sparse evidence uses generated specimens. Native xLights authoring, Falcon Player playback and hardware behavior remain unverified by these checks.
