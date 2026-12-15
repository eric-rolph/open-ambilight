# Signals · Rehearse interactive lighting and video

[Try the Nightfall stage](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=signals&at=42) · [Try Wall Studio](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&panel=signals&at=42) · [Max patch](interaction-max.md) · [TouchDesigner sender](interaction-touchdesigner.md)

Both links open paused. **Playback includes flashing lights.** Drag on the pad to explore the paused look. Move horizontally to shift color and vertically to scale intensity. Release to fade back to the cue. Keyboard users can focus the pad, hold Space or Enter and use the arrow keys.

Signals is a rehearsal tool. Stage changes the viewport while the panel is open. It leaves cues, motor commands and physical lighting output untouched. In Wall Studio, a separately enabled clean video publisher includes the committed Signals mix. The draft monitor and the Original / Revision comparison remain local. The song clock is shared, so a seek, **Play pass** or a playback change still affects that feed. Review all clips before enabling it. Disconnect lighting output and stop other console inputs and rehearsals before opening **Live → Signals** in Studio. In Wall Studio choose the **Signals** tab.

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
2. Pick a **Control**. Stage has hue, intensity, pan, tilt, beam zoom, iris and diffusion. Choose all groups or one group. Motion and optics affect enabled heads and spots in the simulation. Pan and tilt center at 50%. Zoom maps 0–100% to the fixture's modeled range. Wall Studio has hue, intensity, pattern blend, detail, musical response and media mix. Load a media source for mix. White and black remain neutral under hue shifts. Intensity scales the cue and cannot raise a blackout.
3. Use **Input range** to calibrate a sensor. If it only reaches 20–75%, set those endpoints as its minimum and maximum. Set **From** and **To** for the result. Reverse them to dim a look as a hand moves closer.
4. Choose **Follow** for a continuous curve. **Gate** switches to the high endpoint at the trigger and closes at the lower rearm value. **One shot** holds a crossing for a fixed interval. The input must fall to rearm and cross again after the cooldown. Attack and release smooth transitions. **Touch gate** is held while the pad is pressed.
5. Later active routes take priority for the same group and control. When one releases, a still-active lower route can take over. Note-off and lifting your finger return control. A controller or OSC level of zero is a real value and selects the low endpoint. OSC expires after 500 ms without fresh data, followed by the configured release.

Stage music routes use the active audio analysis. Wall Studio reads its time-aligned music data, including the other stem where available or a mid/high estimate. The traces show the live input. Use **Record** to retain mapped results. **Bypass** compares with the underlying look. Closing Signals stops its input listeners.

## Perform and edit

1. Open **Live → Signals** or **Wall Studio → Signals** on a song. Choose a preset, select **Record**, then **Play**. Perform on the pad, the morph fader, or a connected controller. The song clock places the keys. Pausing, seeking backward, a jump over half a second or changing the track layout ends a running pass.
2. Open **Keys** and select a track. Zoom in, drag a point, double-click to insert, or enter exact time, value, influence (**Mix**) and interpolation. **Hue arc** takes the shortest path across the red boundary. Mix at zero returns control to the base look. Toggle the track to mute it. **New** makes a blank take for drawing.
3. **Play take** auditions the recorded passage once when the song is seekable. **Take** uses the recorded controls during their span and live routes elsewhere. Turn it off to perform over the same passage. A recorded pass works without the sensor. **Undo** in Keys can recover a replaced pass.
4. Recording samples the rendered control values at about 30 Hz when frames are available and preserves sharp changes before simplifying the curves. A take holds up to 16 tracks, 120,000 keys and 12 MiB. Saving the session finalizes any open pass. The timeline stores seconds, independent of tempo changes.

### Add a pass or fix a section

In **Keys → Overdub & punch in**, choose a record mode, live input, In and Out times in seconds, and an optional count-in of up to eight beats. The count-in is limited by the start of the song. Try 42–46 seconds on Nightfall. **Blend each end** defaults to **Cut** for precise hits. Choose 260 ms for a smoother entrance and exit. Fades are capped at half the range and become editable keys. Use **Minimize** to watch the show as you perform.

- **New take** uses the regular Record button and replaces the take. Undo restores the previous one.
- **Overdub** adds active inputs as tracks while the original plays. Select one input to isolate a move. A silent pass leaves the take alone.
- **Punch in** replaces the selected track only inside the range. Choose a live input with the same destination and group. Curves crossing the boundaries retain their original easing outside the punch. Split curves can include an optional `phase` pair in the saved keys. Older builds may reject these files.
- Stopping a bounded pass early, seeking backward or jumping more than half a second cancels it. The previous take remains available. **Snap** places individual edits on the song grid using its beat offset. Snap off preserves free timing.

### Compare a take with an AI edit

Open **Keys → AI refine** after recording or loading a take. Start with one selected track. Check any others you want to edit. Try “Smooth this 60% and shift it 80 ms earlier”. **Ask AI** sends the brief, surface, tempo and summaries of selected tracks to the configured model through the local launcher. Each summary contains an index, destination, group, key count, range, mean influence and duration. Audio, keyframes and sensor samples stay on the machine. The model proposes bounded adjustments. The browser generates the actual keys.

**Draft offline** recognizes simple controls on the checked tracks. Try “25% softer”, “snap 75%” or “offset +10 points”. For different treatment on different tracks, select one at a time or use the per-track sliders. **Influence** scales the recorded mix. **Smooth** damps local changes while retaining holds and gaps. **Timing** moves up to one second and tapers near a song boundary when needed. **Grid pull** attracts keys to sixteenth notes. **Value offset** changes the level in percentage points or rotates hue in degrees.

The upper plot shows value and the lower plot shows influence. Use **Original** and **Revision** during **Play pass** to compare. **Minimize** leaves those controls on screen. **Keep edits** makes one undoable edit. **Discard** leaves the original untouched. **Save session** during review always stores the committed take.

## Design an interaction

In **AI design**, write one direction per line. For the Nightfall stage, try this brief.

> Bass shifts side tower hue from -25 to 90 degrees.
>
> Hand height changes overhead zoom from 20 to 65%.
>
> Audience applause via OSC scales a kick pulse on backline intensity.

**Draft offline** runs keyword rules in the browser, including GitHub Pages. **Ask AI** uses the local Studio launcher and its active model connection. The default is LM Studio. A configured cloud route may send direction text, available group IDs and parameter constraints to a provider. The request excludes song data, clips and input samples. Recognized explicit choices are fixed before the model fills the remaining fields. An invalid response leaves the routing unchanged.

Choose **Revise existing** to change part of a design. Check the routes to lock and try “Route 2, slower with a 1.2 second release”. A timing edit retains existing graph connections. Specify a new input to rewire that route. Review source, target, range, group and timing before applying. If the route list changes underneath the draft, reopen the designer.

**Audition** runs the draft on the stage or wall. The **Draft monitor** shows the resulting controls. Simulate a missing sensor by checking **OSC level** and moving the fader. For a multiplied input, also start the song or simulate **Kick**. Separate MIDI channels and controller numbers have separate faders. **Stop audition**, editing a field, bypassing or closing the editor clears the temporary inputs. Simulations never become recorded data or saved routes. Apply the mappings first to record a performance with the actual sources.

Review up to eight mappings, edit ranges and timing, remove a suggestion or multiply two inputs. **Add to routes** preserves existing wiring. **Replace routes** starts a fresh design. **Use mappings** applies the reviewed draft and pauses morph and take playback. To test the audience example with no external sensor, change the OSC modifier to **Touch X**, play, then hold and move on the pad. The real crowd input needs an external analyzer feeding OSC or MIDI. Hand height maps to Touch Y unless you connect a different source. No camera analysis starts automatically.

## Shape a transition

Open **Morph**. Choose a preset or edit up to eight controls. A and B are endpoints per parameter. **Capture A** and **Capture B** copy recent route values for matching controls, adding new ones where space permits. The morph takes priority over matching live controls. Other routes keep running. Hue takes the short arc, and intensity scales the cue.

Drag the fader or choose **← A** or **B →**. The duration is for full travel, so reversing partway preserves the travel rate. **Hold** pauses a timed fade. **Fader only** keeps the view clear for performing a take. In Wall Studio, **Pattern blend** mixes two animated looks on the GPU. Choose **Follow score** for an endpoint that changes with the song. Media, flash exposure and the master level are applied once after mixing.

## Wire the optional graph

Open **Nodes**. Add an input and a transformation. Click or drag from a right socket to a left socket, then connect the result to a route. You can also select a card and choose each connection from a list. Try **Bass → Envelope → Invert → Intensity**. Use **Arrange** to lay out the graph. Selecting a different direct source in a route detaches that route from its node.

A graph can hold 32 nodes with normalized values. Add and Maximum accept either available input when both sockets are wired. Multiply and Crossfade require both inputs to be active. Gate has a threshold. Envelope supplies attack and release. Constant works without a live source. Missing connections are silent, and cyclic wiring is rejected. An unconnected route uses its direct input.

## Save and reopen

Choose **Export Max patch** for a local calibration instrument with direct routes. Graph connections and pattern pairs require a Signals session. Morph settings and takes stay in the session. **Open** also accepts these edited patches. See [Edit Signals routes in Max](max-exchange.md) for the supported controls and import checks.

Use the panel's undo and redo buttons to compare edits. **Save session** downloads a separate `open-ambilight/signals-2` JSON file with routes, graph, morph settings and the current take. Earlier `signals-1` routes still open. Use **Keys → Save** for a standalone `open-ambilight/gestures-1` take. Sessions are specific to Stage or Wall Studio. They remain in memory across panel changes within the same show. Save it before replacing the song, show or browser session. **Open** checks the surface, ranges and available groups. A successful import disconnects external inputs and starts in bypass. Review the routes, choose **Resume** and explicitly enable any inputs. No MIDI port, OSC connection or device authorization is stored in the file.

## What to take from TouchDesigner and Max

[TouchDesigner channel exports](https://derivative.ca/UserGuide/CHOP_Export) let a changing value drive a visual parameter. [Trigger CHOP](https://derivative.ca/UserGuide/Trigger_CHOP) shows why repeated events need timing and rearming. Signals exposes these ideas as inspectable routes. A designer can answer “what is moving this parameter?” without reading a whole program. Keep generative video and sensor processing in TouchDesigner and send a normalized value through [OSC Out DAT](https://derivative.ca/UserGuide/OSC_Out_DAT).

In Max, [notein](https://docs.cycling74.com/reference/notein/) and [udpsend](https://docs.cycling74.com/reference/udpsend/) let the same performance shape an instrument and send a control message. Glass keys uses that approach so the synth level and visual response can be adjusted independently. The two companions share one OSC path. Use one sender at a time. OSC is sampled through the monitor, with no delivery or frame-timing guarantee.

### External graphics

[Share a Spout or Syphon feed](gpu-sharing.md) under **Wall Studio → Sources**. The local bridge receives one named source or publishes a clean wall from a separate process. The browser portion uses JPEG over loopback. Windows Spout has a synthetic sender and receiver test. The macOS Metal adapter is experimental.

External motion and animatronics would require a separate, qualified control system. There is no hardware motion, laser, pyrotechnic or cue-trigger target in Signals.

## Verification

Run `npm test`, then `npm run build`. With Playwright and Chrome installed and local ports 5191 and 5199 free, run `python scripts/smoke_signals.py`. It uses an isolated loopback OSC sender and synthetic Web MIDI. With the local Studio launcher running, use `python scripts/smoke_gestures.py http://127.0.0.1:5191/` for recording, editing, audition, file exchange and mobile checks. Run `python scripts/smoke_gesture_overdub.py http://127.0.0.1:5191/` for punch continuity, count-in, undo and overdub. Run `python scripts/smoke_interaction_design.py http://127.0.0.1:5191/` for locked routes, audition, simulated inputs, take comparisons, saved sessions and an intercepted video publisher. See the companion guides for native Max and video bridge checks.
