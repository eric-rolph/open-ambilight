"""Rebuild the bundled Nightfall monitor envelopes with NumPy and ffmpeg.

Reads the published gapless MP3 only. No original recording or user path is needed.
At 50 Hz the same small table covers muted, paused and audible preview, including seeks.
"""
import base64
import hashlib
import json
from pathlib import Path
import subprocess

import numpy as np

studio = Path(__file__).resolve().parents[1] / "src" / "studio"
track = studio / "nightfall-extended.mp3"
pcm = subprocess.check_output([
    "ffmpeg", "-v", "error", "-i", str(track), "-f", "f32le", "-ar", "48000", "-ac", "2", "-"
])
audio = np.frombuffer(pcm, dtype="<f4").reshape(-1, 2)
if len(audio) != 8770560:
    raise ValueError("Expected the 182.720 s Nightfall master.")

# Center the Hann window on the displayed time. Sum stereo power to retain wide pads.
hz, size = 50, 2048
hop = 48000 // hz
padded = np.pad(audio, ((size // 2, size // 2), (0, 0)))
frames = np.lib.stride_tricks.sliding_window_view(padded, size, axis=0)[::hop]
freq = np.fft.rfftfreq(size, 1 / 48000)
edges = np.searchsorted(freq, [20, 85, 180, 700, 3300, 16000])
power = []
for batch in np.array_split(frames, 80):
    spectrum = (abs(np.fft.rfft(batch * np.hanning(size))) ** 2).sum(axis=1)
    power.append([spectrum[:, lo:hi].sum(axis=1) for lo, hi in zip(edges, edges[1:])])
bands = np.sqrt(np.concatenate(power, axis=1).T)
rms = np.linalg.norm(bands, axis=1)
energy = np.column_stack((bands, rms))
# Absolute floor keeps the room quiet on the decay. Short releases smooth the
# interval between note attacks without carrying a hit through the next rest.
def normalize(x):
    return np.minimum(1, x / np.maximum(1e-6, np.quantile(x, 0.995, axis=0)))

def envelope(x, release):
    out = x.copy()
    decay = np.exp(-1 / (release * hz))
    for i in range(1, len(x)):
        out[i] = np.maximum(out[i], out[i - 1] * decay)
    return out

flux = np.maximum(0, np.diff(bands[:, 3:], axis=0, prepend=0))
features = np.column_stack((envelope(normalize(energy) ** 0.72, 0.105), envelope(normalize(flux), 0.075)))
peaks = normalize(np.array([abs(chunk).max() for chunk in np.array_split(audio, 1024)]))

def encode(values):
    return base64.b64encode(np.rint(values * 255).astype(np.uint8)).decode("ascii")

data = {
    "sha256": hashlib.sha256(track.read_bytes()).hexdigest(),
    "hz": hz, "peaks": encode(peaks), "envelopes": encode(features)
}
(studio / "nightfallFeatures.json").write_text(json.dumps(data, indent=2) + "\n", encoding="ascii", newline="\n")
print(len(frames), "frames,", len(peaks), "waveform peaks,", data["sha256"])
