# Shared palettes in Studio

A shared palette lets several layers follow one setting. Change a chorus color once and the linked cues and playback steps follow. A layer can use one palette of each type, so the same color can appear in a slow wash and a fast chase.

Press **P**, choose **Show file → Shared palettes**, or click a linked palette name in the Design inspector. Disconnect output and stop timecode chase before editing. Finish playback recording or replay first.

## Compare two arrangements

The two studies share a 128 BPM score, 400 fixtures, 40 playback slots and 83 recorded actions. Each has a separate save. Open either show and press **P** to inspect its palette links.

| Look | First drop at 00:45 | Finale at 01:45 |
| --- | --- | --- |
| Copper sky | [Amber opening fan](https://eric-rolph.github.io/open-ambilight/?show=copper&at=45.1) | [Daybreak with crossing beams](https://eric-rolph.github.io/open-ambilight/?show=copper&at=105.1) |
| Glacial bloom | [Cyan tilt wave](https://eric-rolph.github.io/open-ambilight/?show=glacial&at=45.1) | [Last light with a spectrum release](https://eric-rolph.github.io/open-ambilight/?show=glacial&at=105.1) |

To review the individual edits, start with the [original color study](https://eric-rolph.github.io/open-ambilight/?show=palettes&at=45.3). Close the palette panel. Choose **Assistant → Examples → Palettes** and select one arrangement. Edit any line and choose **Preview steps**. Undo the first arrangement before loading the second. The examples assume the original layer order, effects and palette names.

## Try it in Nightfall

1. Choose **Show file → Explore linked palettes**. The **Nightfall · Color study** demo opens its palette editor. It has a separate browser save. If you have used the demo before, it opens your saved version.
2. Select **Electric horizon**. In the original demo its five linked layers span cues 6 and 11 and playback slots 7 and 38. Two layers in cue 6 share this color.
3. Under **Linked layers**, choose the **Q06** lead layer. Move **Base hue** or change a swatch. Compare **Original** with **Draft**. Pause and drag the time bar to compare the same moment.
4. Select **P07 · 01** in the linked list. That means playback slot 7, step 1. Check how the same colors look there. Select **Q11** to inspect the other cue.
5. Use **Cancel** to leave the demo unchanged, or **Apply changes** to save the edits together. Studio's Undo can restore the previous looks and links.

On smaller screens, use **Palettes**, **Settings** and **Link layers** to move between the three parts of the editor. The camera menu also offers **Pixels** and **Plan** for checking strips and fixture selections.

## Store a setting and share it

1. Choose **Source**. Use **Timeline** for a cue or select a programmed playback slot for its steps. Pick a numbered cue or step, then check **Layer**. Changing cues selects the lead layer automatically.
2. In **Store from the selected layer**, choose the palette type and click **Store**. This makes a new palette and links the selected layer to it. Give it a descriptive name such as *Chorus amber*. Names must be unique within their type, ignoring case. A show holds up to 256 palettes.
3. Choose another cue or playback step and the layer you want to change. Keep **Apply to** on **Selected layer**. Select the palette and choose **Try here** to audition it on that layer without creating a link. **Draft** shows edits already made in the panel. **Original** shows the show as it was when the panel opened.
4. Check the number beside **Link**. **Replace** counts existing links of the same type that will be replaced. Click **Link**, review the draft, then **Apply changes**. Trying a palette alone does not save it on the destination.

**Editing a palette affects every layer already linked to it.** The **Apply to** and **Match** choices limit the Link and Unlink actions. They do not limit changes to a palette's settings. For a variation on just one chorus, duplicate the palette, link that chorus to the copy, then edit the copy.

## What each type controls

| Type | Shared settings | Practical use |
| --- | --- | --- |
| Color | Three swatches, editable by picker, hex value, collection or hue and harmony | Match the chorus across effects. A solid layer uses its first swatch. |
| Movement | Path, speed, travel and phase | Coordinate sweeps. Speed also affects the layer effect. House paths stay in the visualizer. |
| Beam | Angle and pattern | Give specials a common shape or inherit each fixture's angle and pattern. Check the fixture mode before relying on the preview. |
| Intensity | Level, music source and response | Share a kick response while keeping each layer's colors independent. Rehearse with the intended audio input. |
| Group | A fixed list of fixture IDs | Reuse a selection across cues and playback steps. An empty group selects nothing. |
| Focus | A position within the venue | Move a shared vocal mark across multiple cues. Check for recorded cue focus and fixture movement limits. |

Layer names, effects, blending, enabled state and cue timing stay local. Individual playback levels and chase timing also stay independent.

## Choose the right layers

Start with **Selected layer**. Wider scopes add a **Match** filter. Jumping to a linked layer or choosing another cue, source or layer resets the scope to **Selected layer**. Check **Apply to**, the match count and the linked count before clicking **Link** or **Unlink**.

| Apply to | Where Studio looks |
| --- | --- |
| Current cue or stack | Layers of the selected timeline cue, or all steps of the selected playback slot |
| Cue range | Timeline cues from **First** through **Last**, inclusive, counting from 1 |
| Same section | Timeline cues with the same section label. Studio uses the leading Director tag before ` · ` in the first line of notes, falling back to the cue name. |
| Timeline | All timeline cues |
| Playback bank | All programmed slots on every page |
| Entire show | Timeline cues and programmed playback steps |

**Same values** compares only the chosen palette's settings. **Lead layer** uses the first layer named with the `Lead ·` or `Gather ·` prefix, falling back to the first layer. **Same name** ignores case and surrounding spaces. **Same layer number** matches position in the layer list. **Same target** compares group roles or identical explicit fixture lists in the same order. **All layers** includes muted layers.

For example, to give only the lead layers in cues 4–8 a new color, choose a Color palette, **Cue range**, **First 4**, **Last 8** and **Lead layer**. Expect five matches. If two already use the palette, **Link 3** changes the remaining three.

**Collect repeats** scans the whole production for repeated, unlinked settings in the selected palette category. **All** scans across categories. It can reuse an existing palette and handles up to 36 repeated sets per pass. It leaves dynamic group roles alone. Review the new links before applying, since matching settings may have been intended to evolve separately.

## Make a local exception

- **Unlink** retains the current values on matching layers. Later changes to that palette no longer reach them. Other palette types remain linked.
- A direct layer edit in Design detaches the type whose saved settings changed. Changing speed detaches Movement, including its path, travel and phase. The current values stay in place. To share them again, link the layer back to the palette.
- **Update palette from selected layer** copies that layer's current settings into the palette and updates its linked layers. The source gains no new link. Choose **Draft** first to inspect the stored source values.
- **Duplicate palette** creates an independent copy with no links. **Remove palette** keeps the current looks and removes the links to that entry.
- The panel's Undo and Redo buttons work on the draft. Check **Linked layers** before applying. The count measures layers, so one cue can appear several times.

## Fixture groups and focus marks

**Group** captures the current membership of a selection. A layer aimed at the Wings role can follow new fixtures added to Wings. Storing it as a Group freezes the current list. Unlinking keeps that list. To follow the role again, set the layer's **Target** back to Wings.

Enter fixture numbers such as `1-8, 17, 25` and click **Set list**, or use the fixture checkboxes. **Build from group** narrows the source for **All**, **Odd**, **Even**, **Left** and **Right**. These buttons replace the list. Odd and even count positions within the chosen group in patch order. Left and right split the stage at its midpoint. Search narrows the displayed checklist. **None** empties the selection.

In the demo, open **Vocal mark** and compare the **Vocal special** layers in cues 1 and 8. Drag the mark or enter **Across**, **Up** and **Back** in metres from the front left of the deck. **Center** adjusts across and back while keeping the height. **Deck** sets height to zero. A new Focus palette on a layer without a mark starts at center stage on the deck.

Studio stores the point relative to venue dimensions. Check it again after resizing or changing venues. Recorded fixture focus in a cue takes priority. Auto holds the mark and compatible movement paths can move around it. Check the playback's movement setting, fixture range and physical aim if the preview differs from what you expect. **Clear focus** in the layer inspector removes the layer mark and its link.

## Edit one palette by request

Click **Quick edit** on the hosted site or **Edit with AI or a command** in the Windows launcher. Use **Try edit** to change the draft. The controls reflect the change immediately. Adjust them to taste, compare at the same point in the song, then apply or cancel.

| Palette | Example for Try edit |
| --- | --- |
| Color | `teal, triadic` |
| Movement | `opening fan, half speed` |
| Beam | `zoom 8, gobo bars` |
| Intensity | `85%, signal kick, amount 60%` |
| Group | `fixtures 1-4,7` |
| Focus | `downstage 1.5` |

For relative focus moves use metres. Left and right follow the plot as viewed from the audience. Upstage and downstage move away from or toward the audience. Up and down change elevation. A move outside the venue is rejected.

On the local launcher, choose **Draft with AI** to translate a request such as “Move 1.5 meters downstage” into an editable command. Check the numbers before **Try edit**. This field edits just the selected palette. Use the Show assistant for links, more than one palette or a sequence of edits.

## Use the Show assistant

Open **Show assistant** with **Ctrl+K** or **⌘+K** and choose **Examples → Palettes**. Quick commands work in the browser. With the Windows launcher and a local model, **Draft with AI** can propose editable steps. Review the selected layers, replacement links and values in **Preview steps** before applying.

Try this on the original Nightfall demo. It gives the lead in cue 6 and the first layer of playback 7 a shared kick response.

```text
palette level store Chorus lift from cue 6 layer lead
palette last level 85%, signal kick, amount 60%
palette last link cue 6 layer lead
palette last link executor 7 step 1 layer 1
```

The assistant's `store` command saves values without linking the source. The panel's **Store** button links the source immediately. Commands use `color`, `move`, `beam`, `level`, `group` and `point`. Use the palette's position in the full library or `last`. Both `1` and the panel label `01` select the first palette. Double quotes address a unique name, as in `palette "Vocal mark" point upstage 2`. A local AI request can say “Move palette \"Vocal mark\" 2 meters upstage.” Numbers can change after removal. An `unlink` command without a layer selection removes every link to that palette.

Wait for Director to finish generating a file score. Applying palette changes keeps that score and returns to Design. For live audio, choose **Keep listening** to continue recording or **Keep cues and edit** to end Director and keep what you have heard so far. That step has its own Undo. Cancelling the palette editor leaves those saved cues in place.

## Handoff

Use **Show file → Production exchange → Palette library** to export all saved entries. Cue and playback modules include just the palettes they use. **Palette CSV** lists saved settings and links for the crew. **Append independent copies** protects existing links. **Update matching IDs** can change many existing layers at once. Check the review counts and see [Production exchange](production-exchange.md#sharing-palettes) for the matching rules.
