# Manual haze and fog

Studio can request a brief manual output from **one** of the units below through the local DMX bridge. The operator must opt in at the bridge and hold a control in Studio. This feature is separate from the visual effects timeline. A fog or haze clip has no physical output.

## Supported units

| Bridge ID | Manufacturer mode | Channels in order | Highest start |
| --- | --- | --- | --- |
| `haze-2dx` | [CHAUVET DJ Hurricane Haze 2DX, manual rev. 2, page 8](https://www.chauvetdj.com/wp-content/uploads/2025/12/Hurricane_Haze_2DX_UM_Rev2.pdf#page=11) | Fan, haze output | 511 |
| `fog-1600` | [CHAUVET DJ Hurricane 1600, manual rev. 2, page 8](https://www.chauvetdj.com/wp-content/uploads/2015/12/Hurricane_1600_UM_Rev2.pdf#page=11) | Fog output | 512 |

Both charts list 0–5 as inactive. Studio sends zero for off. A positive percentage selects a position in the documented 6–255 range. The output control is capped at 25% of this range. The 2DX also requires a positive fan setting, up to 100%. These percentages do not measure airborne concentration or actual flow. Do not substitute other models, including the Haze 4D.

## Before connecting

Confirm venue approval, the machine model and mode, manufacturer instructions, fluid, ventilation and a local means to stop output. Verify how the machine and DMX receiver behave on signal loss. Disable unattended timers or other sources of output. Read the manual for the actual unit before use.

Reserve an **entire separate universe** for this one unit. Do not add it to the show as a dimmer, a fixed byte, an imported profile or an LED fixture. Keep it separate from other controllers and merged universes. The bridge rejects even a muted lighting fixture on the reserved universe.

Use local Studio and an updated bridge with `--studio-dmx` and exactly one configured Art-Net or sACN destination. Add `--studio-atmosphere MODE:UNIVERSE:CHANNEL` only after review. For example, `--studio-atmosphere haze-2dx:25:1` reserves Studio universe 25 with the fan on channel 1 and haze on channel 2. The equivalent one-channel selection is `--studio-atmosphere fog-1600:25:1`. Choose one. The bridge adds the logical universe minus one to its configured protocol starting universe. Check that offset at the receiver.

Without the opt-in flag, the bridge provides ordinary lighting output only and reserves no atmosphere universe. The optional reservation uses one of the bridge’s 4,096 universe slots. Keep the physical machine isolated if switching to an older bridge or another controller.

## Operator hold

1. Select Nightfall and pause playback. Stop Director, timecode, MIDI and media. Keep master above zero and blackout off. Verify the lighting look before connecting since the ordinary lights can be live.
2. Connect patched DMX, then reopen **Live output**. Check the displayed model and address. If the manual section is absent, do not substitute a lighting channel.
3. Select positive levels and complete the verification check. Press and hold the manual button with a mouse or touch pointer. Release to stop. Each hold lasts at most one second before automatic release, followed by a rest and a required new press.
4. Disconnect when finished. Close the bridge and remove the opt-in flag to end this configuration. No level, hold or approval is stored in the show.

## Limits of software control

The browser cancels on release, lost pointer capture, focus loss, a hidden tab or a closed dialog. Blackout, zero master and automated playback also cancel manual permission. Each active frame consumes a single-use authorization. The bridge expires it after 200 ms without renewal, checks the hard one-second limit and attempts redundant zero frames on release or disconnect. Scheduling and network delays can affect delivery.

**A software stop is a request.** DMX through UDP cannot confirm that the machine stopped. A process crash, cable failure, receiver hold mode or independent controller can prevent a stop from taking effect. Keep a local operator and an independent shutoff available. The implementation has been tested with simulated transports only.
