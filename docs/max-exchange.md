# Edit Signals routes in Max

[Open Stage Signals](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=signals&at=42) or [Wall Studio Signals](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&panel=signals&at=42). The new patch is a local calibration instrument. It has no audio, MIDI port, lighting output, scripts or network objects. The existing [Glass keys companion](interaction-max.md) remains a separate choice for live input.

## Rehearse a mapping

1. Start with **Note bloom**. Assign the first route to a group on the stage, or try a wall control in Wall Studio. Choose **Export Max patch**.
2. Open the downloaded `.maxpat` in Max. Move a purple slider to simulate a source. The green meter shows the shaped response and the number box shows degrees for hue or percent for other controls. For note mappings, play the [on-screen keyboard](https://docs.cycling74.com/reference/kslider/). A pitch can drive multiple routes across all channels.
3. Switch from presentation to patching view and unlock the patch. Each column represents one route. Try changing the lower [scale](https://docs.cycling74.com/reference/scale/) box from `scale 0. 1. 12. 100.` to `scale 0. 1. 25. 90.`. Lock the patch and move the slider again. The mapped value now spans 25–90%.
4. Save a copy in Max. Choose **Open** in the originating Signals panel and select the copy. Existing external inputs disconnect and the preview starts in bypass. Review the controls and select **Resume**. Use **Undo** to restore the previous routes. Export again to refresh the presentation labels after editing.
5. Save the Signals JSON separately to retain the data independently of the Max patch. Neither format includes show cues, patch addresses or device permissions.

## What comes back

Studio reads the actual named mapping boxes and verifies their connections. No hidden show backup is required. Keep the scripting names, graph structure, route count and decimal points intact. Use whole numbers in the same notation as the original boxes.

| Box in a route column | Editable values |
| --- | --- |
| `Route note gain all follow 1 1 pitch` | The comment stores the source, target, group, shape, enabled flag, MIDI channel and CC number or the word `pitch`. For note routes, change the pitch in the [route](https://docs.cycling74.com/reference/route/) object. Use Signals to change shape or input type if it requires different wiring. |
| `scale 20. 85. 0. 1.` | The upper scale sets sensor calibration in percent. Keep endpoints ordered between 0 and 100. The graph clips the normalized result. |
| `loadmess 55 32 180 350` | Trigger and rearm levels in percent, then hold and cooldown in milliseconds. Reload to apply new startup values. Gate uses separate high and low crossings. One shot adds [onebang](https://docs.cycling74.com/reference/onebang/) and delay timers. |
| `expr $f1` | Use one of the generated [expressions](https://docs.cycling74.com/reference/expr/) for linear, slow, fast or smooth response. Arbitrary expressions are unsupported. |
| Two `pack` boxes before [line](https://docs.cycling74.com/reference/line/) | The left time controls attack, the right controls release. Both use milliseconds. |
| Lower `scale` | Set the output endpoints. Ranges can descend. Hue allows −180 to 180, other controls allow 0 to 100. |

The patch previews individual mappings, including muted routes. Max uses linear ramps, independent sliders and a shared keyboard. Studio applies its own exponential smoothing, route priorities, source timeouts, note release and base look. Captions in presentation view are snapshots. The meters, mapping boxes and imported settings reflect edits.

## Scope and checks

File exchange inventories other Max patches, including embedded patchers and common MIDI, UDP, scripting, Jitter and audio objects. These are approximate categories based on object names. External files are never resolved. Inventory does not authorize a patch to run or verify its safety in Max. Only the supported Signals graph becomes editable routes. Inputs are bounded to 5 MiB, 12,000 boxes, 24,000 cords and 24 levels of subpatchers.

The parser was checked with [Cycling ’74’s Node for Max example](https://github.com/Cycling74/n4m-examples/blob/master/echo/n4m.echo.maxpat), [cv.jit example](https://github.com/Cycling74/cv.jit/blob/master/patchers/cv.jit.elongation.maxpat) and 777 local Max 9 example patches. The local inventory counted 62,196 objects and 58,951 cords, flagging three files with detached endpoints. None of the third-party examples was treated as a Signals route patch. These inventory checks read JSON only.

The generated two-route Stage patch opened in the installed Max 9 on Windows with no console errors. Moving Touch X returned about +74° and then −135°. Touch Y settled at 99.9966% near the top of its range. No physical device was connected. The Max title bar reported saving disabled, so the return test edited a scale directly in the patch JSON and verified the changed values on import and re-export in Chrome. A native Max save and reopening of that saved copy remain unverified.

Run `npm test -- src/interaction` to repeat the graph, bounds, response and route tests. A browser check also exercised downloads, edited imports, bypass and undo on both surfaces.
