"""Local file -> measured stem envelopes and learned structural landmarks. No transport code."""
import argparse
import base64
import hashlib
import json
import os
import tempfile
from pathlib import Path

HZ = 50
MAX_SECONDS = 900
MAX_BYTES = 160 * 1024 * 1024
MODEL = "htdemucs+harmonix-all"


def pack(stems, structure, seconds, sha):
    import numpy as np
    import soundfile as sf
    from scipy.signal import butter, sosfilt

    frames = int(np.ceil(seconds * HZ))
    bands = []
    for name in ("drums", "bass", "vocals", "other"):
        samples, sr = sf.read(stems / (name + ".wav"), dtype="float32", always_2d=True)
        if abs(len(samples) / sr - seconds) > 0.06 or not np.isfinite(samples).all():
            raise ValueError("Invalid stem or duration mismatch.")
        # RMS per stereo channel. Summing the waveforms cancels out-of-phase material.
        def envelope(signal):
            frames_at = np.minimum(len(signal), np.arange(frames + 1) * sr // HZ)
            power = np.mean(np.square(signal), axis=1)
            total = np.cumsum(power, dtype=np.float64)
            energy = np.diff(np.r_[0, total[frames_at[1:] - 1]])
            return np.sqrt(np.maximum(0, energy) / np.maximum(1, np.diff(frames_at)))

        if name == "drums":
            # A separate low-passed drum lane protects kick assignment from sustained bass.
            bands.append(envelope(sosfilt(butter(3, 145, fs=sr, output="sos"), samples, axis=0)))
        bands.append(envelope(samples))
        del samples
    data = np.column_stack(bands)
    # One scale for all stems, with a floor for silence. Do not normalize vocal bleed
    # up to the level of a soloist on an instrumental song.
    peak = max(0.003, float(np.percentile(data, 99.95)))
    payload = np.rint(np.sqrt(np.clip(data / peak, 0, 1)) * 255).astype(np.uint8)
    def times(seq):
        return [round(float(x), 4) for x in seq if 0 <= x < seconds]
    return {
        "version": 1, "model": MODEL, "sha256": sha, "seconds": seconds, "hz": HZ,
        "levels": base64.b64encode(payload.tobytes()).decode("ascii"),
        "beats": times(structure.beats), "downbeats": times(structure.downbeats),
        "sections": [[round(float(s.start), 4), s.label] for s in structure.segments if s.start < seconds],
    }


def analyze(path, work):
    import soundfile as sf

    if not 0 < path.stat().st_size <= MAX_BYTES:
        raise ValueError("Use a recording up to 160 MiB.")
    info = sf.info(path)
    if info.channels not in (1, 2) or not 8000 <= info.samplerate <= 192000 or not 5 <= info.duration <= MAX_SECONDS:
        raise ValueError("Use mono or stereo audio from 5 seconds to 15 minutes.")
    with path.open("rb") as fp:
        digest = hashlib.file_digest(fp, "sha256").hexdigest()
    # Decode once to a private, predictable WAV. Only the model weights are fetched.
    wave = work / "mix.wav"
    with sf.SoundFile(path) as src, sf.SoundFile(wave, "w", info.samplerate, info.channels, subtype="PCM_24") as dst:
        for block in src.blocks(blocksize=65536, dtype="float32"):
            dst.write(block)
    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    import allin1_infer
    import torch
    torch.manual_seed(42)
    import random
    random.seed(42)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    print("HTDemucs + All-In-One on", device, flush=True)
    result = allin1_infer.analyze(
        wave, demix_dir=work / "demix", spec_dir=work / "spec", model="harmonix-all",
        device=device, multiprocess=False, keep_byproducts=True, overwrite=True,
    )
    return pack(work / "demix" / "htdemucs" / "mix", result, info.duration, digest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    target = args.output or args.recording.with_suffix(".music.json")
    if target.exists():
        parser.error("Choose a new output path.")
    with tempfile.TemporaryDirectory(prefix="stems-") as folder:
        study = analyze(args.recording, Path(folder))
    encoded = json.dumps(study, separators=(",", ":"), allow_nan=False)
    with target.open("x", encoding="utf-8") as output:
        output.write(encoded + "\n")
    print(len(study["beats"]), "beats,", len(study["sections"]), "sections")


if __name__ == "__main__":
    main()
