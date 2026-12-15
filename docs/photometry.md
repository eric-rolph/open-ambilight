# Open-white photometry

Open [Equipment](https://eric-rolph.github.io/open-ambilight/?show=equipment), select a single-emitter moving head or spot and expand **Photometry**. The test meter works before you change the show. The stage uses a fit only after you opt in. Photometry never changes patch values, cue levels or physical output.

## Check the reference

Select a Rivale Profile in either catalog mode. Enter a **20°** test beam, **20 m** slant throw, **100%** dimmer, **0°** off axis and **0°** incidence. Expect **963 lx** and a **7.05 m** beam diameter. Change either the incidence to 60° or the off-axis angle to 10° and expect **481.5 lx**. Enter an independent meter reading in **Observed lx** to compare. A positive difference means the prediction is brighter. The gold marker follows the chosen angle on the angular intensity plot.

The starting data come from the [Ayrton Rivale Profile S specification sheet, Stage mode, p. 9](https://www.ayrton.eu/wp-content/uploads/2024/04/RivaleProfileS-Specification-Sheet-V8-1.pdf#page=9). The 10 m centre readings are 27,625 lx at 4°, 3,852 lx at 20° and 434 lx at 52°. Studio treats the nominal openings as beam angles and **estimates** field angles at 1.25 times the opening. The sheet does not establish this ratio or the dimmer curve. Verify the hardware variant and operating mode independently of the DMX channel count. Other models can load a synthetic example.

## Use fixture measurements

1. Identify the instrument or source report, date, lens and operating mode. Keep the open-white configuration and throw constant. Use centre readings with the receiver facing the lamp, ambient light accounted for and the fixture stabilized.
2. Enter up to 24 rows in order of increasing beam angle. Use full included angles at [50% of maximum intensity for beam](https://ies.org/definitions/beam-angle/) and [10% for field](https://ies.org/definitions/field-angle/). **Full lx** is the centre reading at full dimmer. **50% lx** is the centre reading with the dimmer set to half. If omitted, Studio assumes a linear dimmer.
3. Test intermediate settings and throws against separate readings. The meter declines to extrapolate outside the supplied zoom range or past half the field angle. One sample covers exactly one opening. Keep the slant distance independent of incidence, which is measured from the receiving surface normal.
4. Check **Use this fit in the stage preview**. Optionally copy the current readings to other heads of the same catalog mode without a fit. This takes a snapshot of the rows in the draft. Edits and removal then affect only the selected head. Choose **Apply** to commit the draft or close without saving. Test inputs and comparison readings are temporary.

The source and readings travel with show JSON, Studio fixture CSV, the rig bundle, Equipment review JSON and a Studio-specific extension in MVR. Third-party MVR applications can drop the extension. A changed catalog mode disables the original fit. Imported profiles are matched by name, manufacturer, mode, kind, cell count and channel count. Recheck a profile if its optics change under the same identity.

## Model and limits

The fit interpolates field angle and centre readings linearly with opening. It interpolates dimmer response between zero, half and full. For an axially symmetric lamp, centre candela equals centre lux times measured distance squared. The angular multiplier is `2^(-(2 × offAxis / beam)^k)` where `k = ln(ln(10) / ln(2)) / ln(field / beam)`. This passes through both angular anchors. The [CIE photometric distance law](https://cie.co.at/eilvterm/17-25-104) gives incident lux as directional candela times cosine of incidence divided by slant distance squared. It assumes point-source behavior at sufficiently long throws. Closer test points show a reminder. Diameters describe a plane perpendicular to the lamp axis at the target's axial depth.

WebGL computes direct light attenuation per surface point. Canvas approximates incidence at the beam centre. Both normalize brightness relative to 100,000 cd and soften the fringe past the 10% field boundary. Near-field brightness limits, exposure, scene materials and haze affect the picture. Use the numeric meter for lux estimates. Colored looks use peak RGB as a dimmer approximation. Filter spectra, asymmetric distributions, color mixing losses, atmosphere and drift require separate measurements. Framing, prism and gobo patterns, iris closure, frost, angle-changing accessories and out-of-range zoom use the ordinary stage simulation. A transmission-only accessory scales the preview. Rehearsal estimates do not qualify physical equipment or establish exposure clearance.

## Reproduce the software checks

With the project's Node environment, Python Playwright, Pillow and Chrome installed, use a local build.

```sh
npx vitest run src/studio/__tests__/photometry.test.ts
npx vite build
python scripts/smoke_photometry.py dist
```

The unit tests compare the fitted reference against 12 manufacturer table entries, allowing for whole-lux rounding, and check angular response, interpolation, invalid data, persistence and unchanged DMX frames. The isolated browser test checks the meter and batch edit, then loads three synthetic white-light levels on the same rig. It requires increasing image brightness in both WebGL and Canvas. This checks renderer response. Physical readings require separate verification.
