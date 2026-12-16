# Prepare Studio for offline use

Use the built Studio over HTTPS or localhost. Each browser profile and site address has its own saved app. The development server has no installable cache.

1. Open Studio on the computer and in the browser profile you will use. Open **Show file** and keep the tab open until **Offline ready** appears. The file count and size vary by release. Allow room for two builds during an update.
2. Before rehearsal, select **Offline ready → Verify and repair**. Studio checks the SHA-256 digest of every saved app file. If files have disappeared or become unreadable, it tries to restore the exact missing version. Wait for **Verified** or **Repaired**. Run this check between performances because reading the cache and repairing files consume storage and CPU.
3. Export the show and retain local copies of media and any imported design or profile sources. Browser storage can be evicted. Keep the extracted Operator kit or another tested installation on disk as a fallback.
4. Disconnect the computer from the internet during a rehearsal. Reopen Studio, check the project, load the required media from disk and run the intended controls with physical outputs disconnected. Test the actual browser profile before traveling.

## What travels

The cache includes Studio and its built-in fixture definitions, the programmer, lazy panels, worker scripts, fonts, bundled WebAssembly runtimes, Wall Studio, Followspot, software notices and Nightfall. The bundled song supports seeking offline.

The cache excludes project files, remote streams, system APIs, hardware endpoints, provider credentials and responses from AI models. Classic has a separate website. The optional camera pose model downloads on first use and has its own storage. Run that mode online once and verify it separately offline. Server-based features still require the corresponding service.

## Updating deliberately

**Update ready** means another revision is staged. Export your work, then close every Studio, Wall Studio and Followspot window on that site, including any installed app windows. Reopen Studio and verify the new cache. An active session keeps its matching set of code and workers while the next revision downloads. Stored browser projects have a separate lifecycle.

For **Check offline files**, reconnect and verify again. If the server has moved to a new release, a missing file from your current build might no longer be available. Save the show first, allow the new version to install and close all Studio windows before reopening. If the initial installation failed, free storage and choose **Retry installation**. Avoid clearing site data until all browser projects and associated files are backed up.

## Reproduce the offline test from source

After a clean production build, use Node 22, Python with Playwright and local Chrome.

```text
npm run build
node --test scripts/test_studio_precache.mjs
python scripts/smoke_offline_studio.py dist
```

The smoke test runs an isolated site under a subdirectory. It tests a cold install, corruption and repair, a 400-fixture programmer deep link, audio byte ranges, 4,800 simulation frames in a worker, the 44 Hz preview desk, Wall Studio and Followspot, rejection of a broken update, and activation after closing the last controlled tab. It never connects to equipment.
