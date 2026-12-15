# Glass keys · Max 9 to Signals

[Download the Max patch](https://eric-rolph.github.io/open-ambilight/extras/Interaction.maxpat) or open [Interaction.maxpat](../public/extras/Interaction.maxpat) from your checkout. Save the file with its .maxpat extension if your browser shows JSON. It uses stock Max objects. Audio starts muted. MIDI input and OSC sending start off.

## Play a touch instrument

1. Open the patch in Max 9. Hold a key on the onscreen keyboard. **Gesture** shows the input level. Release the key to return the level to zero. The [touchscreen keyboard](https://docs.cycling74.com/reference/kslider/) supports touch and mouse release.
2. For sound, check that logical outputs 1 and 2 go to the intended computer audio device in [Max’s audio settings](https://docs.cycling74.com/reference/dac~/). Set your monitoring level low, turn on Max audio processing and raise **Sound level** slowly. The patch glides between notes. Playing harder brings out two slightly detuned upper partials. Audio can stay muted while testing lights.
3. For a controller, choose **Enable MIDI**. The patch uses [notein](https://docs.cycling74.com/reference/notein/) on Max’s enabled input ports and channels. Try a quiet note followed by a loud one. The most recent note owns the voice. Releasing an earlier note leaves that voice playing. Releasing the newest note ends the voice. Older notes do not resume. The same pitch on the same channel across two ports shares one identity. Use one controller for this exercise.
4. Press **Release** to stop a held gesture. The patch also releases a gesture eight seconds after the last accepted note-on. Changing MIDI input state clears the current gesture. The playable sound range is MIDI 36–84. Notes outside that range still send their velocity.

## Connect a local preview

1. From a built Studio checkout run `python scripts/launch_studio.py --show-control`. At [Show monitor](http://127.0.0.1:5199/) listen for OSC on UDP port **9000** using the default loopback interface and source.
2. Open [local Studio](http://127.0.0.1:5191/) in Live or [local Wall Studio](http://127.0.0.1:5191/walls.html). Choose **Signals → OSC wash**, turn on **Preview OSC** and keep the page visible. Hosted Pages offers the file for download. Reading the monitor requires the local launcher.
3. In Max choose **Send preview** and play a key. Check the incoming float in Show monitor, then verify the hue and secondary response in Signals. Adjust the visual mapping there. **Sound level** controls the computer sound independently.
4. Release the key, turn off **Sending preview** and **Preview OSC**, then stop the listener. Use one sender at a time for this path.

The [UDP sender](https://docs.cycling74.com/reference/udpsend/) targets only `127.0.0.1:9000`. Each message carries one normalized float at `/open-ambilight/preview/level`. A held gesture repeats at 10 Hz. Release and send-off request zero. UDP delivery is unacknowledged. The receiver expires stale levels after 500 ms. The patch sends no cue commands, device control or audio over OSC.

## Rebuild and check

Run `python scripts/interaction_max.py` to regenerate the patch and `python -m unittest discover -s tests -p test_interaction_max.py` to verify its graph, output gates, presentation bounds and the OSC codec for all 128 velocities. Those checks run offline. A separate native Max 9.0.8 rehearsal opened this patch on Windows. An on-screen key sent velocity 20/127 and release as two OSC floats. Both Studio previews responded through the local monitor. Audio was muted. Physical MIDI, audible DSP and sustained note timing remain unverified.
