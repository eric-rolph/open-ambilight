# Show files and recovery

Open the show menu and select **Show files & recovery**, or [try the Nightfall workspace](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=showFiles). Disconnect output and stop active playback, external chase, rehearsals and show sharing before replacing a design.

## Compare before opening

1. Review a Studio file or a recovery copy. Choose **Compare with current** to see your workspace on the left and the candidate on the right.
2. To compare two saved versions, choose **Pin as A**, then review the second copy and choose **Compare A and B**. A stays pinned until you replace or clear it or close the file panel. Studio rechecks both sources before comparison. Review again if a file, checkpoint or the workspace changed.
3. Use [Play, In and Out](show-assistant.md#compare-frames) to rehearse a transition. Pause and inspect **DMX** to compare channel values. **Back to review** keeps that position for the next comparison. Escape leaves the review time alone. Neither action opens the candidate or writes to disk.

Both sides stop at the shorter running time. If the stage dimensions differ or either design uses one strip, comparison starts in **Fixture pixels**. Rows line up by fixture ID. Unrelated recordings use elapsed time and neutral audio. Two linked Nightfall projects can share the bundled analysis even in a different workspace.

## Save an editable show

1. Choose **Save as…** and select a local `.show.json` destination. Studio validates the show, writes it and reads it back. The panel displays the linked filename after verification.
2. To write later edits, choose **Update file** and confirm the destination. If an external editor has changed the file, Studio stops. Save a separate copy or reopen the changed file to review it. There is no automatic merge.
3. Choose **Open show** and inspect the title, length, cue count and fixture count. **Open & link** loads that design. Undo returns to the previous workspace if the design changed. Replacing a show, using Undo or Redo, or reloading Studio releases the link. Only an explicit save writes a linked file.

**Download copy** and the usual export shortcut keep working without a link. Browsers without a [native save picker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showSaveFilePicker) offer a download and a standard file input. Use the main **Open show** entry for third-party documents such as vendor `.show` files. Renaming a vendor file does not convert it.

A Studio show contains editable programming and the patch. Carry media, external resources and hardware configuration separately. A single show file has a 16 MiB UTF-8 limit. For larger exchanges, see [production packages](production-exchange.md). This disk workflow requests [exclusive writing](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable) and rechecks the disk contents and timestamp before committing. External programs can still race the final write. Coordinate edits with collaborators and retain an independent backup.

## When Apply cannot save

Studio checks the workspace it read at startup before accepting a reviewed drawing, assistant draft, tracking edit, file comparison or peer revision. It checks again before retrying a compressed save. If browser storage is blocked or full, the previous show, undo and redo history, linked file and recovery point stay in place. Restore access or free space and retry the open review. A rehearsal peer receives an adoption receipt only after a changed proposal saves.

If another tab saved the show, export any work you need to keep and reopen the latest version before reviewing again. Browser storage has no lock across the final read and write. Use one editing tab per workspace. For ordinary direct edits, Studio can still retain an unsaved change in memory and request a browser fallback copy.

## Recover a version

Expanded Studio history is separate from the ordinary workspace autosave. Every validated change, undo and redo schedules a browser-local IndexedDB copy from the history image. **Checkpoint** creates a copy even when no values changed. A new version and its retention cleanup are in one [IndexedDB transaction](https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/transaction). **Refresh** lists completed writes.

- **Review** opens a summary. **Download copy** preserves a version without changing the current design. **Open copy** restores a validated snapshot in the current workspace.
- **All Studio workspaces** includes other demos and ordinary projects in this browser profile on the same origin. The hosted app and a local launcher use separate browser stores.
- **Browser fallback** identifies a revision that could not fit in ordinary workspace storage. Check for it after a restart. Studio never silently replaces the loaded design with a fallback.
- The newest versions share rolling limits of 16 copies per workspace, 64 across Studio and 128 MiB of estimated text. A checkpoint counts toward those limits and can expire. A browser quota, clearing site data, private browsing or a crash during a pending write can remove a version or prevent it from saving. Keep an exported copy before a show.

## Rehearsal checks

Run `python scripts/smoke_show_files.py http://127.0.0.1:5374/` against local Studio. The Chrome exercise substitutes origin-private browser handles for operating-system file dialogs. It writes a 400-fixture show, verifies a linked update and external change refusal, forces a localStorage error, recovers the IndexedDB revision after reload and checks the download and standard file-input paths. It does not test a physical removable drive or OS permission dialogs.
