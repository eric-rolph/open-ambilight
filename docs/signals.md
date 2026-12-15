# Signals · Rehearse interactive lighting and video

[Try the Nightfall stage](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=signals&at=42) · [Try Wall Studio](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&panel=signals&at=42) · [Max patch](interaction-max.md) · [TouchDesigner sender](interaction-touchdesigner.md)

Both links open paused. **Playback includes flashing lights.** Drag on the pad to explore the paused look. Move horizontally to shift color and vertically to scale intensity. Release to fade back to the cue. Keyboard users can focus the pad, hold Space or Enter and use the arrow keys.

Signals is a rehearsal tool. It changes the viewport while the panel is open. It leaves the show's cues, equipment output, movement, special effects and saved video decisions untouched. Disconnect lighting output and stop other console inputs and rehearsals before opening **Live → Signals** in Studio. In Wall Studio choose the **Signals** tab.

## Start with a gesture

| Preset | Try this | Result |
| --- | --- | --- |
| Touch duet | Drag to the upper right, then return to the center. Try assigning the hue route to **Side towers** on Nightfall. | Only those fixtures change hue. The intensity route still covers every group. |
| Rhythm & color | Play a passage with a steady kick. Inspect each route's trace, then try Bypass. | Bass bends the palette. Kick accents scale the stage intensity or change wall detail. |
| Note bloom | Enable MIDI under **MIDI & OSC** and select an input. Play MIDI note 60 on channel 1. | Velocity sets both color and brightness. Select **Learn MIDI** and play a note or move a controller to change the selected route. Repeat for the second route if needed. |
| OSC wash | Run the [local show monitor](show-control.md) and use the [Max](interaction-max.md) or [TouchDesigner](interaction-touchdesigner.md) instructions. Enable **Preview OSC**. | One control drives hue and either stage intensity or wall response. |

Browser MIDI support and permission are required for external MIDI. The local OSC reader works only in the launcher at http://127.0.0.1:5191/. Start it from a built checkout with `python scripts/launch_studio.py --show-control`. The published site offers the two companion downloads under **MIDI & OSC**. It does not open a connection to your monitor.

## Tune a route

1. Select a row to inspect its input and response. The green trace shows the raw input and the purple trace shows the normalized response including the fade. The readout shows the mapped value. Add up to eight routes. Uncheck a row to hear the music and see the look without that route.
2. Pick a **Control**. Stage targets are hue and intensity, for all groups or one group in the rig. Wall targets also include pattern detail, musical response and media mix. Load a media source for mix. White and black remain neutral under hue shifts. Intensity scales the cue and cannot raise a blackout.
3. Use **Input range** to calibrate a sensor. If it only reaches 20–75%, set those endpoints as its minimum and maximum. Set **From** and **To** for the result. Reverse them to dim a look as a hand moves closer.
4. Choose **Follow** for a continuous curve. **Gate** switches to the high endpoint at the trigger and closes at the lower rearm value. **One shot** holds a crossing for a fixed interval. The input must fall to rearm and cross again after the cooldown. Attack and release smooth transitions. **Touch gate** is held while the pad is pressed.
5. Later active routes take priority for the same group and control. When one releases, a still-active lower route can take over. Note-off and lifting your finger return control. A controller or OSC level of zero is a real value and selects the low endpoint. OSC expires after 500 ms without fresh data, followed by the configured release.

Stage music routes use the active audio analysis. Wall Studio reads its time-aligned music data, including the other stem where available or a mid/high estimate. The traces are visual feedback, not a recording. **Bypass** compares with the underlying look. Closing Signals stops its input listeners.

## Save and reopen

Choose **Export Max patch** to make a local calibration instrument for the current routes. **Open** also accepts these edited patches. See [Edit Signals routes in Max](max-exchange.md) for the supported controls and import checks.

Use the panel's undo and redo buttons to compare edits. **Save routes** downloads a separate `open-ambilight/signals-1` JSON file for Stage or Wall Studio. Save it before replacing the song, show or browser session. **Open** checks the surface, ranges and available groups. A successful import disconnects external inputs and starts in bypass. Review the routes, choose **Resume** and explicitly enable any inputs. No MIDI port, OSC connection or device authorization is stored in the file.

## What to take from TouchDesigner and Max

[TouchDesigner channel exports](https://derivative.ca/UserGuide/CHOP_Export) let a changing value drive a visual parameter. [Trigger CHOP](https://derivative.ca/UserGuide/Trigger_CHOP) shows why repeated events need timing and rearming. Signals exposes these ideas as inspectable routes. A designer can answer “what is moving this parameter?” without reading a whole program. Keep generative video and sensor processing in TouchDesigner and send a normalized value through [OSC Out DAT](https://derivative.ca/UserGuide/OSC_Out_DAT).

In Max, [notein](https://docs.cycling74.com/reference/notein/) and [udpsend](https://docs.cycling74.com/reference/udpsend/) let the same performance shape an instrument and send a control message. Glass keys uses that approach so the synth level and visual response can be adjusted independently. The two companions share one OSC path. Use one sender at a time. OSC is sampled through the monitor, with no delivery or frame-timing guarantee.

### Recommended next additions

| Priority | Design opportunity | Rehearsal that would prove it |
| --- | --- | --- |
| 1 | Record a gesture against the song clock and reduce it to editable keyframes. Let the director propose a shorter or softer variation for review. | Record an eight-bar color gesture, edit one peak, seek and replay it without the input attached. |
| 2 | Recall and blend compatible parameter snapshots, inspired by [Max parameter storage](https://docs.cycling74.com/reference/pattrstorage/). | Crossfade two looks while leaving unrelated controls and source assignments alone. |
| 3 | Add local GPU video exchange for procedural visuals, inspired by [TouchDesigner's Syphon Spout output](https://derivative.ca/UserGuide/Syphon_Spout_Out_TOP). | Compare latency with capture, interrupt the sender, show a fallback and recover without dropping the cue clock. |

External motion and animatronics would require a separate, qualified control system. There is no hardware motion, laser, pyrotechnic or cue-trigger target in Signals.

## Verification

Run `npm test`, then `npm run build`. With Playwright and Chrome installed and local ports 5191 and 5199 free, run `python scripts/smoke_signals.py`. It uses an isolated loopback OSC sender and synthetic Web MIDI. See the companion guides for the native Max check and TouchDesigner test limits.
