# Playback monitor

Open [Nightfall with 400 fixtures](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=workerDesk) or [a 120-pixel strip](https://eric-rolph.github.io/open-ambilight/?show=strip&panel=workerDesk). Both start dark. Playback contains flashing lights. A public link can only open the monitor in preview.

## Rehearse

1. In **Show file** or **Output routing**, choose **Playback monitor**. Stop other transports, release programmer values and disconnect hardware and live inputs first.
2. Choose **Timeline** for time-based playback or **Cue stack** for manual calls and programmed triggers. The cue selector locates the timeline or loads the next stack call. Press **GO**. **Listen** follows the timeline when a compatible local audio source is available. Audio monitoring runs in the browser window and can lag the lighting clock. The score and analysis for the bundled recording work muted.
3. Choose a universe. The grid has 16 rows of 32 slots. Move the pointer or use the arrow keys to inspect the address, fixture, channel name, current byte and peak. Click to pin. Peaks cover samples displayed since selecting this universe or clearing the peaks. A short transient between previews may be absent. Values are calculated commands. Fixture feedback and delivery confirmation require separate checks.
4. Ride the grand master, or set a BPM on one of eight speed masters linked to [programmed step effects](programmer.md). This leaves song tempo unchanged. For a saved executor bank, select a handle and use GO, the fader or Off. Assert is available on tracked handles. A recorded timeline take owns its handles during replay.
5. **B** toggles blackout and freezes playback. Moving fixtures can retain nonzero position bytes in the dark. **Reset** ends any bridge session, clears overrides and reloads the snapshot. Changing clock or mode also resets the preview. **Escape** exits to the editor with the original programming and audio position paused.

The monitor owns a copy of the current show. Changes made here are temporary. Use the editor to change the patch, cues or recordings. The monitor does not capture fresh MIDI, incoming timecode, system audio, camera feeds, external video, interactive mappings or a live AI session. Those workflows remain in Studio. Shows with live hit triggers need a compatible audio analysis for stack playback. A beat grid supplies timing only.

## Find a missed beat

Expand **Timing history** in the Output inspector. The worker records the **first frame after** the longest scheduling gap and each interruption that skipped one or more ticks. A gap can exceed 25 ms at 40 Hz without losing a full tick. The next callback can still arrive before the following deadline. The clock discards expired frames instead of replaying a burst.

- Select a timestamp to see the cue, playback state, gap and time spent on the preceding frame. This includes worker processing and messaging. Browser scheduling, system load and frame work can all affect gaps. These numbers cannot establish network delivery or a cause.
- Pause Timeline in **Preview only** and choose **Locate in preview**. A paused timeline stays paused. After the end, Locate returns to ready in blackout. Use GO to rehearse. Locate never operates a connected session or cue stack. It recalls the show time. Manual rides, motor history and the scheduling delay itself are not replayed.
- Use **Save JSON** before resetting or switching mode or rate. The report contains the rate, tick count, skipped deadlines, longest gap, last 64 interruptions, number of older interruptions omitted and a cue index with show call numbers. Timing covers the worker session, including idle frames and pauses, even while the display cannot refresh. The file includes cue and show names. It contains no audio, fixture bytes or bridge credentials.

## Supervised local output

The 44 Hz setting is for inspection. The local [Studio bridge](show-network.md) caps complete groups at 40 Hz. On localhost, choose **40 Hz**, reset to ready, then choose **Review output**. Check the route plan and each physical mode, occupied address and movement area. Use a dedicated lighting destination. Confirm both checks to connect in blackout. GO is a separate action. No link or saved file arms output. The worker rejects mixed manual atmosphere sessions. Specialist effects stay in simulation.

The monitor keeps at most one outstanding bridge request. A busy receiver can lower the effective rate. Compare **Worker**, **Max gap**, **Skipped** and the bridge acknowledgments per second. Acknowledgments measure receipt by the local bridge. They cannot verify gateway output or fixture response.

The page sends a supervisory heartbeat every 180 ms. A hidden window, lost heartbeat for 950 ms, transport error, disconnect or close requests a stop. The bridge has its own timeout. A suspended browser, dropped network, lost USB device or failed bridge can prevent blackout delivery. Keep independent control available. Physical operation requires separate equipment and venue qualification. Use the [independent player](independent-player.md) for a separate playback process. [Direct Web Serial USB Pro](usb-pro.md) is a separate foreground path for a single universe.

## Why this architecture

| Layer | Studio implementation |
| --- | --- |
| Editor | TypeScript and the existing UI, programmer, tracking, command and revision models. No duplicate state tree. |
| Playback | A [dedicated browser worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers) runs the same PlayerCore, cue stack, phasers, fixture encoder and playback arbitration as the independent player. Its monotonic deadlines skip stale ticks. It has no hard real-time guarantee. |
| Stage | The existing WebGL2 renderer draws the latest sampled RGB, volume and preview positions. The worker accepts a returned buffer before posting another preview. Simulated poses stay separate from output aims. |
| Transport | One binary OAD frame carries all occupied universes and hold information through the existing authenticated loopback HTTP session. This retains routing checks, acknowledgments and explicit release. The inspector can run without a bridge. |
| Storage | [File handles and IndexedDB recovery](show-files.md) supplement show downloads. [Verified offline assets](offline-studio.md) cover the release and default libraries. Keep independent media and project backups. |
| Exchange | The existing archive reader uses fflate. See [GDTF planning](gdtf-planning.md) and [MVR exchange](mvr-interoperability.md) for scope. |

Measure missed deadlines and processor cost before moving individual math kernels into WebAssembly. A framework migration would not by itself isolate output timing. The independent worker leaves the editor and interactive playback available as separate choices.

## Repeatable checks

After a production build, start the local preview on port 5302. The scripts require Chrome and Python Playwright. The bridge test only uses loopback HTTP. Its Art-Net and sACN senders write to memory.

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 5302 --strictPort
```

In a second terminal, run these checks.

```sh
npm test -- src/studio/__tests__/playbackClock.test.ts src/studio/__tests__/dmx.test.ts
python scripts/smoke_worker_desk.py http://127.0.0.1:5302/
python scripts/smoke_worker_bridge.py http://127.0.0.1:5302/
python scripts/smoke_usb_pro.py http://127.0.0.1:5302/
python scripts/smoke_show_files.py http://127.0.0.1:5302/
python scripts/smoke_offline_studio.py dist
```

The worker test forces a 110 ms clock interruption in Preview, verifies the export and paused return to its timestamp, then checks that connected and stack sessions cannot jump to it. It also blocks the UI for 400 ms and checks for changing frames, then blocks it beyond the supervision limit and checks for a stop without automatic reconnection. The bridge test checks the 101-universe touring patch, both protocol encoders, dark startup, movement, restoration, 864 held pan and tilt bytes and release. The timing samples are short local measurements. They do not establish sustained venue throughput.
