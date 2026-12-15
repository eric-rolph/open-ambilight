# Followspot

[In Studio](https://eric-rolph.github.io/open-ambilight/?show=followspot) · [Standalone](https://eric-rolph.github.io/open-ambilight/follow.html) · [Local relay and OSC format](follow-osc.md)

## Rehearse a pickup

1. Open Followspot from the Studio project menu or use the standalone desk. Sample starts with three moving performers and output disabled. In Studio choose **3D rig** to see the actual show fixtures. The standalone desk uses a floor plan and a practice rig.
2. Type **Follow 2** or pick a performer. Try **Group 1 and 3** to frame two people in one pool of light. Choose **Split** for independent pools in selection order. **Solo** points all assigned heads at one performer.
3. Use **Beam 3.2 m**, **Level 70%** or the sliders. Adjust height, edge exclusion and zoom. These are local controls with a small command vocabulary. Camera images stay on the device. In Studio, the underlying cue limits available intensity.
4. Choose **Take by hand** and drag the target. Use **Fade out** to keep the position while dark. **Release** returns Studio control to the cue. Check the underlying cue before releasing.
5. Use **Setup** to download the configuration as JSON. Load it with the folder button. A setup never grants live control. Recheck dimensions, fixture numbers and calibration after loading.

## Record a crossing

1. In preview, choose **Solo** or **Group**. Pick the performer or take the focus by hand. Start with the sample to rehearse without a camera.
2. Choose **Record path**, move across the stage, then **Stop path**. Keep each performer in view. A lost pickup or a sampling gap over 250 ms stops the take. The desk keeps the usable section if it lasts at least a quarter second.
3. Review the plan and the largest distance between a sample and the fitted curve. This compares the curve with its input. Camera calibration and physical pointing error require separate checks.
4. In Studio, **Edit path** opens a draft on its own layer. Compare it with the original cue and check the selected heads before applying. The standalone desk offers **Download path**. Choose **Import** in [Focus paths](https://eric-rolph.github.io/open-ambilight/?show=paths) to use it in Studio.

A take contains times and positions. You can exchange it as JSON without sharing camera footage, identities, a patch or beam settings. Split pickups need separate passes.

## Use a camera or local rehearsal video

Use a fixed, elevated audience-side view of a single flat deck with all four corners and performers' feet visible. Set the measured stage dimensions. Choose **Camera** or **Video file**. Mark the four **floor** corners as viewed from the audience, in order from far left to far right, near right and near left. Compare several known marks against the plan. Use **Mark floor** again if the camera, framing or deck changes.

The first use downloads a checksum-verified 5.8 MB model from Google. The browser can cache it locally. Rehearse on the show computer before going offline. [MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js) runs in a worker with a maximum of six poses. It estimates floor contacts from visible ankles. A perspective transform converts these to floor positions. There is no face identification. **Stop input** ends the stream.

Track numbers are temporary. A missing observation holds for 0.35 s, then fades over 0.65 s. Select a new track after loss. Overlapping people can exchange identities. Stairs, jumps, long costumes, darkness, haze and occlusion can invalidate the estimate. Aim height is an operator setting. Use manual coverage when the view is unreliable.

## Output and operating limits

The hosted standalone page is for preview. For a separate console, run the [optional local OSC relay](follow-osc.md). The receiver must map its five fields and handle loss of packets. In Studio, connect an independently checked patch in Live mode. Use a calibrated camera or manual pickup, verify the routing and choose **Take control**. Sample and video playback are for rehearsal. Keep an operator on hand with independent control. An edge margin on a floor plan cannot guarantee beam clearance.

Testing covered the sample, a synthetic camera stream with a full-body photograph, loss of frames, setup round trips and local OSC. The browser check is `python scripts/smoke_follow.py http://localhost:5191/ --pose path/to/test.jpg` against a running build. Field accuracy, live audience conditions, network dropout at venue scale and actual motor response remain unverified.

## Design references

- On Broadway, [Stranger Things used operator-guided SpotMe tracking](https://en.soundlightup.com/news/robert-juliats-spotme-drives-lighting-for-broadways-stranger-things-the-first-shadow.html). The operator chooses whom to cover. Multiple luminaires can share a position.
- [Janet Jackson’s Together Again tour](https://www.zactrack.com/post/janet-jackson-and-zactrack-on-together-again-tour) used zactrack automation and zoom. Open Ambilight offers selectable group coverage and manual takeover. A single camera cannot match the coverage of a surveyed multi-sensor system.
- [Vectorworks MVR exchange](https://app-help.vectorworks.net/2026/eng/VW2026_Guide/Export/Exporting_MVR%20files.htm) and [ETC fixture position estimation](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/19_Augment3d/03_Fixtures_in_Augment3d/FPE/Fixture_Position_Estimation_%28FPE%29.htm) illustrate separate steps for drawing exchange and fixture alignment. The camera calibration here solves the deck plane only. A [historic Red Rocks guide](https://d36mrdjqgt2aup.cloudfront.net/wp-content/uploads/2019/11/Red-Rocks-Venue-Guide-2019.pdf#page=29) illustrates a venue grid. Obtain current measurements for a show.

The desk uses Google MediaPipe Tasks Vision under the [Apache License 2.0](../public/Apache-2.0.txt). The pose model is fetched separately on demand.

ETC · [Trademark and patent info: etcconnect.com/IP](https://www.etcconnect.com/IP/)
