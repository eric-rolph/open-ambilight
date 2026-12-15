# Open an Eos intensity study

Use this when you have an Eos CSV and want to compare recorded levels before choosing a rig. A study replaces the current Studio project with a separate stack of disabled dimmers. **Save your current show first and keep live outputs disconnected.**

1. Open **File exchange**, choose the original CSV and select **Intensity looks**.
2. Choose **Study all looks**. Check the look names, counts of channels above zero and any exclusions. **Replace with rehearsal show** opens the reference project.
3. Inspect each cue's tracking values. Use the fixture names to check the source channel numbers. The stage stays dark because the fixtures are disabled.
4. Save a **Production ZIP** to keep the editable stack. To revise the CSV itself, use the [intensity exchange](eos-levels.md) with the original file.

## What transfers

Each eligible submaster, preset or fully recorded cue gets five seconds on the Studio timeline. These times are for browsing. Look identities, labels and available cue notes accompany the recorded intensities. The study imports no desk actions, fades, motion, color, fader behavior, tracking history or effects. Targets with unsupported level data are excluded as a whole. Targets without level records contribute no snapshots.

The grid contains only channels found in eligible looks, sorted by Eos number. For example, if Sub 1 records channel 12 at 70% and Sub 2 records channel 24 at 85%, the second snapshot explicitly sets channel 12 to zero. This keeps each preview independent. A missing channel in the original submaster remains unrecorded there. A cue must already specify every exported channel to qualify.

Studio needs unique addresses to store fixtures. Disabled dimmers get temporary slots in ascending order, ending in universe 32768. Their numbers identify Eos channels, independent of these slots. No hardware addresses or positions are inferred. USITT ASCII export omits the placeholder patch. Other patch formats can expose those temporary slots. Never use a study as a venue patch.

## Try a look on an existing rig

For an exercise, choose **Practice levels** in File exchange. This generates two subs and a preset from your fixtures' groups and positions. **Center pool** emphasizes overhead fixtures near the middle, **Wing silhouettes** brings up the edges and **Broken skyline** staggers bright columns. The practice CSV contains only intensity levels and target labels with notes.

For a real file, select **Intensity looks** and pick the destination cue. Channel matching uses numeric MVR fixture IDs when available and falls back to Studio fixture order starting at 1. Confirm the identity of each fixture even when the slot counts agree. Explicit widths are checked against the current patch. The transfer leaves Studio addresses unchanged. Missing fixtures, protected levels, active cell overrides and unsupported profiles appear under **Needs review**.

Choose **Use tracked values** to load recorded Studio levels into selected rows. Adjust individual percentages or reduce all selected levels with **Scale**. **Apply to cue** changes Studio. **Save edited CSV** writes the selected values into a copy of the source look. Unchecked channels keep their previous values in each destination. Disabled fixtures remain disabled.

## Limits and checks

One study can contain up to 512 looks, 8,192 distinct channels and 200,000 level instructions including inserted zeroes. The production JSON must fit 32 MiB. A large study can exceed browser autosave space. Save the ZIP before leaving Studio.

- The [512-channel Eos sample](eos-levels.md#file-checks) yielded 12 subs and seven presets across 86 channels. Subs 30–32 contained effects and were excluded. An independent CSV check after reopening the ZIP matched all 274 recorded levels and 1,360 inserted zeroes.
- The synthetic 400-fixture Nightfall CSV retained 800 intensities across two looks. A separate stress test reopened 500 looks on 400 channels with 200,000 explicit levels.
- Run `npm test -- eosStudy` for snapshot isolation, editable levels, disabled output encoding across two universes, autosave serialization, ZIP restoration and rejection tests. These checks exercise local files and memory only. Native console playback and physical equipment remain unverified.
