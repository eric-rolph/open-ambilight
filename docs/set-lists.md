# Rehearse and run a set list

Press **L** or choose **Show → Set list**. Each song stores an independent Studio show, its audio choice, operator notes and an end action. You can change the running order without changing the project open in Studio.

Disconnect output and finish any active playback, video, Director session or timecode chase first. A new set starts with a copy of the current show. Reopening the set restores its local running order.

## Try a three-song rehearsal

Open [Nightfall · Live set online](https://eric-rolph.github.io/open-ambilight/?show=setlist&at=45.3) or [use local Studio](http://127.0.0.1:5191/?show=setlist&at=45.3) with the launcher running.

1. Select **Copper sky**. Jump to a drop using the shortcuts under the cue ribbon. Choose the speaker to hear the track.
2. Select **Glacial bloom** and compare the colors at the same musical moment. Both arrangements use the Nightfall demo track. **Interlude** is an 18-second silent changeover driven by the show clock.
3. Select **Copper sky** again. Under **Song**, choose **Hold last cue** for the ending. Select **Load in Live**. The first song loads paused. Press Play when ready.
4. Once **Interlude** is ready in **Up next**, press **GO song** to start it. Let the clock run out to see **Glacial bloom** start automatically. Use **Exit set** to return to the previous project, paused.

## Build the running order

| Starting material | Action |
| --- | --- |
| The open Studio project | Select **Current** to append a copy. |
| Programmed songs | Choose **Add shows** and select Studio `.show.json` files or whole-show `.production.zip` packages. These entries start on **Show clock · silent**. |
| Local recordings | Choose **Score music** or the **Music** tab. Under **Rig and playbacks**, choose Studio or an existing song. Select a lighting direction or **Rotate styles**, then choose music files. |
| A saved set | Use **Open** for a `.setlist.json` file. Opening a set replaces the running order after confirmation. |

Music scoring analyzes beats, sections, drops and repeated phrases locally. Use browser-decodable recordings such as WAV or MP3, one second to two hours each. Studio creates new cues for each file while preserving the base rig, scenery, shared palette library and existing playback programming. The old song’s timed effects and take are omitted. Check the completion message for files that failed.

- **Score visual effects** adds a new effects track for the music. These effects are visual previews.
- **Build a playback page** adds eight playbacks and a timed take on the first completely empty page. If no page is free, clear one in the base show or turn off this option. See [Live playbacks](live-playbacks.md) for cue capture, movement and take rehearsal.

### Rehearse recorded playback actions

When songs contain a take, **Song → Replay takes** lets you include recorded playback actions in the preview and the current set run. This defaults to Off. Turn it on deliberately for each session. The setting is excluded from saved sets. A song without a take plays its main timeline. **GO song** changes to the next song’s actions.

While replay is on, the recorded faders and buttons follow song time. Press **Esc** or choose **Release all** to return to manual playbacks for the remainder of the run. The playback interlock blocks connecting output during replay. Rehearse the transitions and check the take independently of the underlying timeline.

Drag a song or use **Move earlier** and **Move later**. Use **Duplicate** to try a second arrangement. Under **Song**, edit the title, add operator notes and choose **Play** or **Skip**. Skipped songs stay in the list and drop out of the running time and standby order. Choose **Hold last cue** for a spoken introduction or an uncertain changeover. Choose **Auto next** for an uninterrupted sequence.

## Move the set to another rig

1. Open a Studio show with the same source plot as the songs. In **Show → Rig transfer**, choose the destination, check the assignments and select **Save map** to download `Tour-map.json`.
2. Press **L**. Under **Running order**, choose **Rig map** and select the file. On a phone, open **Order** first.
3. Review unmatched fixtures, layers without targets and removed focus positions. Select songs in the running order and switch between **Original** and **Proposed** at the same cue. Skipped songs keep their original rigs, so a spare can use a different plot.
4. Choose **Discard** to leave the set unchanged or **Apply rig map** to update all enabled songs together. One **Undo** restores the previous rigs. Save a new copy of the set and run **Check → Check all songs**.

The transfer keeps song order, media links, offsets, notes, cue timing and playback takes. Every enabled song must match the source fixture order, names, types, groups, pixel counts, positions and modes. Studio checks that the assignments agree and the resulting set shares a valid patch, master and group levels. If a song fails, the whole set stays unchanged.

The map does not carry permission to copy recorded angles to different mounts. Check focus on the new stage before connecting output. Loading a map starts neither music nor output.

## Preview and revise

Choose a camera, **Plan** or **Pixels**. Select a cue on the ribbon, jump to a marked drop or climax, or drag the time slider. Scrubbing pauses the preview. The speaker loads and plays the selected recording from the preview position. Until then, a file-backed song previews cue timing without live analysis of its recording. The silent clock has no music input. Review **Song → Show checks** for patch and cue issues.

Use **Edit in Studio** for detailed work. Confirm to replace the working project with a paused copy of the selected song. To bring the edits back, reopen the set list, choose that entry and select **Replace with Studio show**. This replaces its score and audio choice while keeping its set title, operator notes, skip setting and end action.

## Score existing songs and refine the draft

For one song, select it and choose **Song arc** above the stage. Edit the graph, lock a finished entrance or use **Layers → Keep color** to preserve a lead color. **Save to set** updates that entry directly. The Studio project stays as it was.

For a full pass, open **Assistant → Song arcs** and choose an **Art direction**. Try **Full spectrum** on the three-song rehearsal. Studio measures Copper sky and Glacial bloom separately and leaves the silent Interlude alone. Cue starts, fades, programmed layers and playbacks stay in place.

- **Score set** uses browser rules and the chosen style.
- **Score with AI** in the local launcher uses the style and the **AI direction** brief from [AI connections](ai-connections.md). Try “Open in cool, narrow pools. Pull motion back before each drop. Save the widest gold hit for the last return.” Each song gets its own pass. The model receives cue measurements, timing and settings, with audio staying on this computer.

Both modes skip songs marked **Skip**, silent clocks and locked cues. Kept layer colors carry through. Relink missing files under **Music** first. Cancelling or encountering an error leaves the whole set unchanged.

1. Step through **Edited cue** and compare **Original** with **Proposed** at the same moment.
2. On **Proposed**, select a song and open [Song arc](song-arc.md). For example, narrow the first drop to 72% width. Choose **Update draft** to return to the proposal.
3. Open **Revise draft**. Paste the commands below into **Additional commands**, or use the launcher to ask “Keep the lead layer colors in the first drop of song 1” and choose **Suggest changes**. Review the lines and choose **Add to draft**.
4. Compare again, then choose **Apply to set** or **Discard preview**. One **Undo** restores the entire previous set.

```text
song 1 cue first-drop layer lead keep color
song 3 cue last-drop arc gold strike level 98 width 100
song 3 cue last-drop arc lock
```

**Score set** and **Score with AI** follow the enabled running order. An explicit `song all` command includes skipped entries. Use `song 1,3` to target just the two musical numbers above. See [Song arc commands](show-assistant.md#song-arc-and-layer-colors) for selectors and locks.

### Design matching sections with commands

In **Assistant**, try **Violet surge**, **Northern lights** or **Ember to gold**. These recipes work offline. Each previews a series of editable commands. Try the lead layer on the first drop, a restrained suspension or a wider finale. The commands keep each song’s own timings. A group edit aimed at a musical section passes over any songs without that section and lists their positions. A missing named cue or layer still stops the draft.

```text
song all cue suspense layer all indigo, level 8%, hold still
song all cue drop layer lead violet and gold, opening fan, kick
song all cue breakdown layer lead ice and violet, half speed
song all cue finale layer lead rainbow, tilt wave
```

The local AI also accepts requests like “Give the drops in every song violet and gold, opening fan, kick” or “Make the breakdown in every song dreamy, half speed.” For mood requests it chooses from a set of color combinations. Specify individual colors to direct the result.

### Edit several songs together

Open **Assistant**. In the launcher, **Draft commands** translates your brief into editable lines. For manual edits, enter one command per line and choose **Preview steps**. When cues change, Studio pauses on the first edit. Step through the changes with the arrows next to **Edited cue**. **Original** and **Proposed** keep the same timestamp and song when you reorder the set. New copies have no original of their own. To finish, choose **Apply to set** or **Discard preview**. A failed step leaves the list unchanged. One set-list Undo reverses an applied batch.

```text
setlist name Evening show
song last move 1
song 1 name Opener
song 1 end hold
song 2 notes Wait for the stage manager
song 3 duplicate as Encore
```

Positions start at 1 and follow each edit. Use `song "Opener"` to follow a unique title. Try `song 2 swap 3`, `song 2 skip`, `song 2 restore` or `song 1 clear notes`. Use `all`, a range like `1-3` or a list like `1,3` for group edits. **All includes skipped entries.**

```text
song 1-2 bpm 124
song 1,3 cue 1 layer lead teal and amber, half speed
song 2 cue 1 layer lead 3200K
song all cue 2 fade 0.5
```

BPM edits change the tempo setting and leave cue times in place. Kelvin values from 1000K to 12000K produce approximate RGB colors. Direct layer edits detach any shared controls they change. To revise linked looks instead, try `song all palette "Arctic" color teal and amber`. Each targeted song must have a [shared color palette](shared-palettes.md) named Arctic. Each song resolves the name independently, even if the palettes have different numbers.

The Windows launcher also offers **Draft with AI** for targeted commands. Try “Move the last song to the start” or “Set the song arc on the drops in all songs to glacier with a strike, 96% light, 85% motion, 72% width.” The command planner receives the request, song count, a bounded list of song titles and shared color palette names. Audio, operator notes and file references stay out of the request. The assistant drafts edits only. It cannot start playback or connect outputs.

## Save, transfer and relink

Changes save locally in the browser. If the status reads **Unsaved**, download the set before closing. Use **Save** or Ctrl/⌘+S to create a portable `.setlist.json` file containing the shows, order, notes, timing settings and audio references. A set supports up to 128 songs and 64 MiB of UTF-8 JSON.

Take the original music files with the set. Studio stores a filename, byte count and, where supported, a SHA-256 fingerprint computed locally. Paths and audio stay on your computer. After reloading or moving computers, choose **Music → Relink music files**. Select all the original recordings. Studio checks fingerprints when present and skips different mixes even if names and sizes match. Hashless entries require an unambiguous name and size match. A browser without Web Crypto assigns each selection a separate reference. It cannot check an existing fingerprint. Use **Song → Link file** for a deliberate replacement, then audition it. Loading checks duration within 0.1 seconds.

## Check the entire set

Choose **Check → Check all songs**. Studio runs the patch and cue checks on every enabled song and loads each linked recording silently, one at a time. It flags missing files, decoding and timing problems, different rigs and an automatic ending with no standby song. Open a finding to inspect its song or a flagged cue. **Save report** exports a plain text copy. Editing the list or relinking recordings clears the report. Run the check again after changes.

Two independent exports of an identical rig can have different internal fixture IDs. If the check reports this, choose **Match fixture IDs** to use the first enabled song as the reference. This requires matching fixture names, settings, order, addresses, venue and levels. The operation updates references such as masks, saved focus and attached set pieces, then checks the set again. It keeps skipped songs and all DMX addresses unchanged. Undo restores the previous IDs.

These checks cover show data and local media. Rehearse physical routing and transitions separately.

**Beat offset (s)** shifts the beat grid by 0 to 1.5 seconds and leaves the recording intact. **Run sheet** exports a crew CSV with song positions, planned starts and finishes, sources, tempo, cue counts and notes. Planned times exclude skipped songs and time spent waiting during holds.

## Run the set

**Load in Live** opens a separate session at the selected enabled song. It starts paused with the audio monitor muted. The next enabled entry prepares in the background. **GO song** or Shift+Enter starts the ready standby song immediately, even before the current one ends. It switches songs without a crossfade and releases running playbacks and live looks.

- Open **Cue monitor** for a second window with operator notes and the next cue. On the final cue it shows the standby song and its notes. Press **B** for blackout or restore.
- **MIDI input** can follow external timecode for one song. The countdown follows that clock. Timecode chase or MSC preview holds song changes. Choose **Stop listening** before starting another number. Studio does not synchronize a whole set to one continuous external timecode track.
- **Auto next** advances when the current track ends naturally and the ordered standby is ready. A hidden tab, blackout, pending cue or manual cue hold pauses automatic advancement. Check the status and use **GO song** when ready.
- Choosing another standby song manually changes the transition to **Manual GO**. **End of set** leaves no song queued.
- If a transition is held, close open dialogs, finish any take rehearsal or external chase and let any connection attempt finish. For **Missing audio**, exit the set, relink the file and load again.
- Disconnect output and choose **Exit set** to restore the previous project, paused. Patch editing and capture are unavailable during a set. Make lasting edits in the set editor or in Studio and replace the relevant entry.

**Output requires a compatible set and a separate manual connection.** Every enabled song must share the venue, ordered fixture settings, master and group levels, plus the exact patch layout including fixture identities and addresses. The master and group faders carry across song changes in a compatible set. A mismatch limits the set to preview.

Houseward aerial movement stays in the visualizer. Physical movement retains the programmed stage focus for those paths. A playback with **Drive movement** off cannot override aim, zoom or gobo, even when those controls are linked to a palette.
