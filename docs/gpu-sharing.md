# Local texture sharing in Wall Studio

Use a running app on **this computer** to send pictures to the Sources deck, or give another app the clean wall picture. On Windows the native process uses [Spout](https://github.com/leadedge/Spout2) through [SpoutGL](https://github.com/jlai/Python-SpoutGL). On macOS the experimental Metal adapter uses [Syphon](https://syphon.github.io/) through [syphon-python](https://github.com/cansik/syphon-python). TouchDesigner calls its corresponding operators [Syphon Spout Out TOP](https://docs.derivative.ca/Syphon_Spout_Out_TOP) and [Syphon Spout In TOP](https://docs.derivative.ca/Syphon_Spout_In_TOP).

Only the native part shares a texture. Browser transport converts frames to opaque JPEG over loopback. Allow for CPU readback, compression loss, dropped frames and variable latency. This path supports rehearsal pictures. It carries no alpha, HDR metadata, audio, timecode, project files or device control. No frame-rate or sync guarantee applies.

## Setup

Use a fresh Python virtual environment outside the checkout. Run these commands from the repository root. Windows PowerShell with 64-bit Python 3.13 was exercised locally.

```powershell
py -3.13 -m venv "$HOME\oa-wall-venv"
$bridgePython = "$HOME\oa-wall-venv\Scripts\python.exe"
& $bridgePython -I -m pip --isolated install --require-virtualenv SpoutGL==0.1.2 Pillow==13.0.0
& $bridgePython -I scripts/shared_gpu.py --list
```

On macOS with Python 3.11 or newer, use the Metal binding instead.

```sh
python3 -m venv "$HOME/oa-wall-venv"
bridgePython="$HOME/oa-wall-venv/bin/python"
"$bridgePython" -I -m pip --isolated install --require-virtualenv syphon-python==0.2.0 Pillow==13.0.0
"$bridgePython" -I scripts/shared_gpu.py --list
```

The following examples use PowerShell. In a macOS terminal substitute `"$bridgePython"` for `& $bridgePython` and use the UUID from `--list` for the source identifier.

## Preview a sender

1. In the sending app, publish a named texture. For example, wire the last image into a Syphon Spout Out TOP. Run `--list` to check discovery. Choose an exact name or UUID. The browser receives no directory of other senders.
2. Start the receiver with `& $bridgePython -I scripts/shared_gpu.py --sender "Your sender"`.
3. Open [Wall Studio → Sources](https://eric-rolph.github.io/open-ambilight/walls.html?panel=sources), expand **Spout / Syphon**, paste the printed code and choose **Preview**. If your browser asks, allow access to local devices for this site. Check the transfer label, colors and orientation before pressing **Take**.
4. Remove the clip to stop requesting frames. Quit the bridge with Ctrl+C to invalidate the code immediately. The receiver exits after ten idle minutes. A disconnected source requires an explicit new preview. A sender that stops updating but remains registered can leave its last frame visible.

The default browser origin is `https://eric-rolph.github.io`. To use a local build add, for example, `--origin http://127.0.0.1:5173` to each bridge command. Match the address bar's scheme, host and port exactly. Use one origin without a trailing slash or path. The bridge binds to `127.0.0.1` on a randomly selected port. Requests require the matching Host and Origin plus a temporary bearer token. Codes are cleared from the input, excluded from timeline exports and never placed in the URL. Keep them private. The authorized origin includes all paths on that host. Use trusted local software and a dedicated local build when working with sensitive feeds.

A source is limited to 4,096 pixels per edge and 4,096 × 2,160 total pixels. Use 8-bit RGBA or BGRA on Syphon. The receiver scales to fit 1,920 × 1,080 and drops alpha. The transfer label reports GL/DX, Metal or CPU fallback on the native side. Use `--flip` if a picture is inverted. The `--fps` ceiling accepts 10, 15, 24 (default) or 30. The browser allows one in-flight frame per direction and a 4 MiB limit per JPEG. On browsers with OffscreenCanvas, a worker encodes the published frames. Older browsers use a canvas fallback. The publisher stops if an encode stalls for four seconds. During Signals auditions the feed uses the committed mix. Simulated values and unsaved AI revisions stay in the editor. Song transport and seeks still affect both views.

## Publish the clean wall

1. Start a **separate process** with `& $bridgePython -I scripts/shared_gpu.py --publish`. It prints a new pairing code and a randomized `OA-wall-…` name. No texture is advertised before the first valid frame arrives.
2. Review the wall and all upcoming clips. **Any compatible local receiver can see that sender**, including camera or screen-share sources when they go on the wall. Avoid feedback loops. The code authorizes the browser bridge only.
3. Under **Sources → Publish wall** paste the new code and choose **Start publishing**. In the other app select the displayed name. For TouchDesigner use a Syphon Spout In TOP. The output is a fixed 1,280 × 640 view of the wall. It excludes the stage camera and controls. **Cut wall** sends a black wall while keeping the sender active.
4. Choose **Stop publishing** on the preview to end the session. Switching tabs so the page is hidden, changing shows or losing the WebGL context also stops publication. A publisher receiving no frames for five seconds after its first frame exits. Restart the process and use the new code to publish again. Other applications may retain the last picture after disconnecting.

## Rehearsal evidence

The Windows test publishes a unique synthetic cyan and rose pattern with a moving white bar. For a manual check, start `& $bridgePython -I scripts/shared_gpu.py --test-sender` in another terminal and use the printed sender name in the preview steps. Stop it with Ctrl+C.

For the automated check serve a local production build, replace the example URL below with that build's origin and use a test interpreter with Playwright, Pillow and Chrome available. The native subprocesses use the isolated bridge interpreter. This test creates visible synthetic senders on the local machine, so run it away from production receivers.

```powershell
python -m unittest discover -s tests -p test_shared_gpu.py
node_modules\.bin\vitest.cmd run src/walls/sharedGpu.test.ts src/walls/inputs.test.ts
python -X utf8 scripts/smoke_shared_gpu.py http://127.0.0.1:4173/ --python $bridgePython
```

The Windows loopback check exercised native GL/DX, Chrome RGB preview at 640 × 360, Take, source release and loss, narrow-screen form sizing, direction checks, and an independent native receiver reading the clean wall at 1,280 × 640 before, during and after a cut. The test also checks that the publisher exits. The macOS adapter, third-party hosts, protected media, sustained throughput and physical venue outputs remain unverified.
