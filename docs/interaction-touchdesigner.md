# TouchDesigner to Signals

Use a TouchDesigner channel to change the color of a running preview in Open Ambilight. One channel can drive several visual parameters. The [Execute DAT snippet](../public/extras/touchdesigner_level.py) uses existing operators and leaves network settings under your control.

## First rehearsal on one PC

1. From a built Studio checkout run `python scripts/launch_studio.py --show-control`. At [Show monitor](http://127.0.0.1:5199/) set OSC to UDP port **9000** and choose **Listen**. Keep the default loopback interface and source.
2. Open the [local wall](http://127.0.0.1:5191/walls.html) or [local Studio](http://127.0.0.1:5191/) in Live. In **Signals** choose **OSC wash** and turn on **Preview OSC**. Keep the preview visible. Public Pages can supply the snippet, but only the local launcher reads the monitor.
3. In one TouchDesigner network, add a Constant CHOP called `oa_source`. Name its first channel `level` and set the value to 0. Create an [OSC Out DAT](https://derivative.ca/UserGuide/OSC_Out_DAT) called `oa_out`. Set Protocol to **Messaging (UDP)**, Network Address to `127.0.0.1`, Port to `9000`, Shared Connection off and Active on.
4. Add an [Execute DAT](https://derivative.ca/UserGuide/Execute_DAT) alongside both operators. Replace its text with the snippet, select Python and enable only **Frame Start** and **Exit**. Turn on Active. The script creates no operators and never enables a network connection.
5. Move `level` from 0 to 0.5 to 1 and back. Check the values in Show monitor. The preview should change hue and the selected secondary parameter. Set the value to 0 before stopping the DAT. Turn off Preview OSC and stop the listener to end the rehearsal.

For file-based rehearsal, [exchange a Table DAT cue sheet](touchdesigner-table.md) with Studio. This path works without the local monitor.

## Make the signal expressive

Use a touch surface coordinate for continuous hue or a touch gate for a one-shot accent. For music, feed an envelope into a [Math CHOP](https://derivative.ca/UserGuide/Math_CHOP) and remap its observed range to 0–1. Send the result through a Null CHOP named `oa_source` with a `level` channel. Adjust attack and release in Signals, or use a [Lag CHOP](https://derivative.ca/UserGuide/Lag_CHOP) upstream and reduce downstream smoothing. Avoid driving this control with raw audio samples.

## Signal behavior

The script reads the [current channel value](https://derivative.ca/UserGuide/Channel_Class), clamps finite values to 0–1 and calls [sendOSC](https://docs.derivative.ca/OscoutDAT_Class) with a single float32 at `/open-ambilight/preview/level`. Messages are unbundled. Changes are sampled once per frame. A held value refreshes about every 100 ms while frames run. A missing or invalid channel produces one zero after a valid signal, then transmission stops. Exit requests a zero if the configured sender remains available. Zero maps to the low end of a route. It is not a blackout command.

Preview OSC ages out readings after 500 ms without fresh data. If Show monitor stays empty, check that the DAT is cooking, its siblings have the exact names above and the sender uses unicast UDP. If the monitor updates but Signals does not, keep the local page visible and re-enable Preview OSC. Use one sender for this path.

The automated check uses simulated TouchDesigner operators and Open Ambilight's OSC decoder and monitor. It makes no network calls. Run `python -m unittest discover -s tests -p test_touchdesigner_level.py`. Native TouchDesigner operation still needs a rehearsal on the installed version.
