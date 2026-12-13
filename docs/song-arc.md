# Song arc

Press **A** in Studio with outputs disconnected and timecode stopped. Song arc shapes the light, movement, width and color of existing cues. The cue starts, fades and original layers stay in place.

Choose **Strongest hit** to jump to the highest-ranked drop or finale. Studio ranks energy, bass, attack density and rise with weights of 4, 3, 2 and 1. Ties favor the later cue. Without recorded measurements this uses cue estimates. A request such as “Save rainbow for the biggest climax” ranks only finales when the show has them. This is a cue choice. The Music tab’s Hit control locates an attack within that cue.

## Score your own track

In the Windows launcher, open **AI Director** and choose **Quick**. Enter a short brief such as “Keep the opening icy and still. Widen each return. Save gold for the final drop.” Choose **Music file**. When the analysis finishes, the Director starts with a section design and uses the local model to score the individual cues. **Model scope → Sections only** skips the second pass. Detailed mode uses the detailed model for sections and the quick model for individual cues.

- Watch for **AI arc** in the cue count. Click the color strips under the story to audition the opening and peaks. Click **Song arc** to edit, then **Apply** to keep the result in Studio.
- Generate a new variation or open **Song arc → AI** for a specific correction. Try “Leave the rest unchanged. Make the first drop glacier strike at 96% light with 85% motion.” In **Edit**, set **Width** to 72 for a tighter entrance.
- Studio sends the section model the track label, brief, fixture groups and musical information. The cue pass uses the brief, style, settings and measurements. Neither prompt includes the audio. The model scores up to 16 cues per pass. Studio validates all passes before replacing a finished score. **Stop scoring** retains the last complete version, or the current section design on a first run.
- The website generates a browser score using musical rules. Local model controls require the launcher. Live PC listening follows the incoming sound and can keep the performance for editing. A recorded music file lets Studio plan future returns before they happen.

## Try two contrasting drops

1. Open the [festival stage](https://eric-rolph.github.io/open-ambilight/?show=arc&cue=9) or the [120-pixel strip](https://eric-rolph.github.io/open-ambilight/?show=arc&cue=9&rig=strip). Both open at cue 9.
2. Choose **Around cue** and click Play to loop the entrance. In **Edit**, set **Palette** to **Glacier** and **Envelope** to **Strike**. Compare **Original** and **Draft**.
3. Select cue 8. Set **Light** to 15 and **Width** to 25. Play through the change into cue 9. The darker, narrower pause gives the first hit more contrast.
4. Select cue 19. Set **Gold** and **Width** 100 for the final answer. Try **Full song** to hear both passages in context. Use the speaker button to monitor audio when available.

## Shape the whole song

Pick **This cue**, **Whole song**, a **Cue range** or a musical group. Shift-click another cue to span a range. **Related phrases** groups detected returns and saved phrase families. Check the editable count before scoring. Use the lock beside a cue or **Lock selection** to protect finished work.

Choose **Direct** on the website or **AI** in the local launcher. Pick an art direction such as **Acoustic** or **Full spectrum**, then choose **Score**. This uses browser rules on the unlocked cues in scope. Every result remains editable.

| Control | What changes |
| --- | --- |
| Light | Scales the cue's programmed output. **Envelope** shapes brightness within the cue. Try **Rise** for a build or **Echo** for a fading pulse. |
| Motion | Scales the pace of effects. Audio response can still vary with the recording. |
| Width | Narrows supported zoom beams or draws the lit area toward the center of a strip. 100 preserves the programmed width. |
| Palette | Recolors the cue. **Source** restores its layer colors. **Reset** removes the arc from unlocked cues in scope. |

Choose **Light**, **Motion** or **Width** above the graph. Drag vertically to adjust one cue. **Draw** changes every unlocked cue the stroke crosses, even outside a previous selection. One stroke takes one undo. For a timed gradient within a selection, use **Edit → Ramp across cues**. Drag the music lane to seek, use the wheel to zoom and drag **Overview** to pan.

## Keep the lead in its own colors

Suppose the first drop turns the stage blue and the lead should stay amber. Select the drop, set **Palette → Glacier**, then open **Layers**. Each row compares the programmed swatches on the left with the draft on the right.

- Choose **Keep color** on the amber layer. It keeps its own swatches or linked color palette through future scores. Light, envelope, motion and width still apply. Choose **Follow arc** to let the cue palette color it again.
- For several cues, choose **Drops & finales**, then **Across the selection → Lead layer in each cue → Keep colors**. Check the editable count. You can also target linked color palettes, fixture groups or layers with picked fixtures.
- Use the cue lock once the entire arc is right. Scoring, drawing and the **Layers** tab skip locked cues. Unlock one cue beside its name to revise it. Direct layer edits in Studio remain available.

Changing a layer’s swatches or linked color palette while a cue palette is active automatically keeps that layer’s color. **Source** and **Reset** preserve the keep/follow choices for your next palette. Multiply masks and dark rests keep their programmed behavior.

## Give directions

On the website, choose **Whole song → Direct**, paste these lines into **Cue directions** and choose **Preview directions**.

```text
Builds rise motion 72 width 45
Cue 8 moon fall level 15
First drop glacier strike level 95
Last drop gold strike width 100
```

Use up to 32 lines and 1,600 characters. Percentages are whole numbers from 0 to 100. Try `Selected motion 40` or `Cues 3-5 lagoon breathe`. Each line acts within the chosen scope. **First drop** and **Last drop** include contiguous passages and finales. Here they target cues 9–10 and 18–19 respectively. Choose **Cue 19** to edit only the last entrance. A rejected line leaves the draft unchanged.

With the local launcher, choose **AI**, set the scope to **Drops & finales**, then try “Keep the first drop icy blue. Widen each return and save gold for the last cue.” Choose **Draft with AI**. The model gets your brief, style and compact cue measurements and settings. Audio stays out of the prompt. Review the proposal, adjust individual cues in **Edit** and lock the ones you want to keep before trying another pass.

## Listen live

In the Windows launcher, open **AI Director → Spotify** to follow Spotify Desktop on this computer. Start playback in Spotify. If Studio shows **Waiting for sound**, check that the desktop app is playing here. For a streaming tab, use **PC audio** and enable tab audio. When the cue count starts rising, use **Song arc → Keep cues and edit** to take the live cue history into the editor.

**Live input** identifies a saved summary of the signal Studio heard during the cue. It includes relative levels, transient activity, a sustain estimate and the strongest observed hit when available. Studio keeps these numbers with the show. They can guide a new score even after the input stops. They contain no playable audio. The hit uses Studio’s incoming signal clock. Capture latency and frame rate limit its precision.

The Music tab and CSV label the source of each cue. If you change a cue boundary, Studio ignores summaries for the affected intervals and labels the estimates. Linking a music file starts a fresh analysis of the recording.

## Read the music

For a local track, open [Show Director](https://eric-rolph.github.io/open-ambilight/#director), choose **Music file**, wait for the score and press **A**. Open **Music** and wait for **Recording**. Studio analyzes each channel locally.

- **Energy** compares the cue's level with louder passages in the song. **Bass** and **Air** describe low and high frequency content.
- **Attacks** reflects how often distinct hits occur. **Tone** favors sustained pitched material. A positive **Trend** suggests a build and a negative value suggests a fall.
- **Hit** seeks to the strongest measured attack. It can land inside a cue. Use [Timecode Studio](timecode-studio.md) to move the cue itself.
- **Cue** jumps to a likely earlier phrase based on pitch, rhythm and tone color. Short cues, tempo changes and dense mixes can obscure matches. Listen before reusing a look.

**Nightfall mix** uses the stereo demo rendered on your computer, even with monitoring muted. **Demo estimates**, **Director estimates** and **Cue estimates** use available song moments or programmed looks. They provide no measured hit times. For live PC audio, **Keep cues and edit** ends Director and saves the cues heard so far. Keeping the cues is a separate undo step.

## Save or hand off

**Apply** saves the draft to the project. Project **Undo** restores the prior show. The top download saves a complete `.show.json` draft. Keep the audio file separately.

Under **Music**, **Cue sheet** exports measurements and settings as CSV. **Save arc** downloads a `.arc.json` file for the whole song. **Open** accepts up to 24 MiB and requires the same duration, cue count and cue starts. Only selected, unlocked cues receive the saved settings and locks.

New files restore both **Keep color** and **Follow arc**. Where the file specifies kept layers, their cue needs the same layer IDs in the same order. The receiving show supplies the swatches and palette links. Older files without color choices leave the receiving layers’ settings alone.

In a [set list](set-lists.md#score-existing-songs-and-refine-the-draft), **Save to set** changes the selected entry. During a proposal, **Update draft** returns your edit for review before **Apply to set**. Use **Preview recorded playbacks** to check how separate playback actions affect the result.
