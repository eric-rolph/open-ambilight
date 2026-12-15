# Touring lab meter comparison

Use this bench to check independent lux readings against [the open-white fit on each fixture](photometry.md). The comparison is offline and read-only. It uses the supplied test conditions, independently of any cue, master or playback position. It sends no lighting data.

## Prepare the test

1. In **Equipment → Photometry**, apply a sourced fit to each single-emitter spot or moving head in the test. Confirm the mode, lens and operating conditions. An unused catalog reference does not qualify as a fit. The synthetic example is excluded. Use the unmodified open-white configuration without a lens accessory.
2. Keep the show and patch revision with the test record. The fixture number is the **one-based Studio patch row**, including any disabled entries in the count. Each target must be enabled. Add the optional final column `fixtureId` to check the persistent ID against that numbered row. Use IDs when sharing files so a reorder cannot silently compare another unit.
3. Collect independent, ambient-corrected readings and choose the tolerance before reviewing the result. Record source, instrument, date, uncertainty, optical configuration and geometry alongside the CSV. Use the same fixture settings as the fit and separate measurements for the comparison.
4. Import the CSV against that same show. Resolve any import error before interpreting a result. Each repeat is retained as its own comparison.

## Try an example

The following reading is illustrative. For the [Equipment rehearsal](https://eric-rolph.github.io/open-ambilight/?show=equipment) with fixture 1's Rivale reference explicitly enabled, the nominal prediction is 963 lx. This synthetic observation is 5 lx lower, or about 0.52% from the prediction. The example tolerance is 5%. Choose tolerances for each actual test independently.

```csv
fixture,zoomDeg,throwM,dimmerPct,offAxisDeg,incidenceDeg,measuredLux,tolerancePct
1,20,20,100,0,0,958,5
```

The reader accepts UTF-8 text up to 2 MiB with 1–8,192 samples, quoted cells and comma, tab or semicolon separators. Keep the headings in the order shown. Use a decimal point and omit unit suffixes.

| Field | Meaning |
| --- | --- |
| `fixture` | Studio patch row, starting at 1 |
| `zoomDeg` | Full beam angle within the supplied fit |
| `throwM` | Slant distance in metres from the fixture to the receiver, 0.1–10,000 |
| `dimmerPct` | Dimmer setting above 0% through 100% |
| `offAxisDeg` | Angular distance from beam centre, from 0° to half the field angle |
| `incidenceDeg` | Angle between the receiving surface normal and the direction to the source, 0° to below 90° |
| `measuredLux` | Independent illuminance reading in lux, zero allowed |
| `tolerancePct` | Inclusive allowed absolute percentage error, 0 to below 100 |
| `fixtureId` | Optional final column containing the Studio fixture ID for every row |

## Read the results

`compareMeter(show, csv)` returns the row number, fixture identity, address, fit source, test conditions and comparison for each sample. The signed `deltaLux` is measured minus expected. The absolute `percentError` is 100 times the magnitude of that difference divided by expected. Zero predictions cannot be compared by percentage. The test rejects such rows, missing or incompatible fits, inactive targets, invalid patches, malformed values and out-of-range conditions. It never returns a partial success.

`review` is true if any sample exceeds its tolerance. `failed` counts failing samples. `closerThanReference` flags shorter throws where the far-field assumption needs independent verification. `interpolated` identifies an opening between supplied samples. `manufacturerReference` identifies the unmodified built-in fit, whose 10% field width is estimated.

A passing result only describes the supplied measurements relative to the chosen model and tolerances. It cannot verify the identity of a physical fixture, qualify hardware, certify venue operation or establish exposure clearance. Keep independent physical inspection and specialist review separate.

Run `npx vitest run src/studio/__tests__/labMeter.test.ts` to reproduce the software tests.
