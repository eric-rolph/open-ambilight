#!/usr/bin/env python3
"""
Analyze any live concert video (e.g. Red Rocks Amphitheatre, festival, or arena
headline set) and generate an importable Open Ambilight Studio `open-ambilight/6`
`.show.json` draft tailored to commercial headline rigs.

Features extracted from video frames:
  - Scene & lighting cue boundaries via color-histogram + luminance flux peaks
  - Saturation-weighted 3-color palette [primary, secondary, accent] per cue
  - Strobe / thunder burst detection (high-frequency luminance oscillation)
  - Outdoor golden-hour / sunset / dusk / night sky estimation (venue.sky & twilight)
  - Warm tungsten vs. laser/EDM color-energy classification
  - Automatic headline rig archetype recommendation:
      * rr_transparent    (Transparent V8T wall + rear blow-through beams + lasers)
      * rr_bass_arch      (Curved bass arc truss + concave wall + pyro + strobes)
      * rr_sandstone_jam  (Zero-LED open Red Rocks sandstone + golden twilight + tungsten)
      * arena_kinetic     (Motorized kinetic truss pods + monolith LED faces)
      * festival_halo_holo(Orbital Halo ring truss + 80% HOLO mesh + 360° lasers)

Usage:
  python scripts/analyze_reference_show.py path/to/show.mp4 --out draft.show.json
  python scripts/analyze_reference_show.py path/to/show.mp4 --rig rr_transparent --bpm 128
  python scripts/analyze_reference_show.py --batch local-reference/headline-corpus/videos --out-dir local-reference/headline-corpus/drafts
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
from pathlib import Path
from typing import Any

import cv2
import numpy as np


RIG_ARCHETYPES = (
    "rr_transparent",
    "rr_bass_arch",
    "rr_sandstone_jam",
    "arena_kinetic",
    "festival_halo_holo",
)


def rgb_to_hex(rgb: tuple[float, float, float] | np.ndarray) -> str:
    r, g, b = (max(0, min(255, int(round(float(c))))) for c in rgb)
    return f"#{r:02x}{g:02x}{b:02x}"


def extract_palette(bgr_frames: list[np.ndarray]) -> list[str]:
    """Extract 3 vivid concert lighting colors [primary, secondary, accent]."""
    if not bgr_frames:
        return ["#267aff", "#a55aff", "#ff4fca"]
    samples: list[np.ndarray] = []
    for frame in bgr_frames:
        small = cv2.resize(frame, (96, 54), interpolation=cv2.INTER_AREA)
        hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
        rgb = cv2.cvtColor(small, cv2.COLOR_BGR2RGB)
        sat = hsv[:, :, 1].astype(np.float32) / 255.0
        val = hsv[:, :, 2].astype(np.float32) / 255.0
        mask = (val > 0.22) & ((sat > 0.26) | (val > 0.84))
        pts = rgb[mask]
        if len(pts) > 0:
            samples.append(pts)
    if not samples:
        return ["#2448ff", "#884dff", "#ffd2a6"]
    pixels = np.concatenate(samples, axis=0)
    if len(pixels) > 4000:
        idx = np.linspace(0, len(pixels) - 1, 4000, dtype=np.int32)
        pixels = pixels[idx]

    # Deterministic 3-bin hue + luminance quantization so output is reproducible
    hsv_pts = cv2.cvtColor(pixels.reshape(-1, 1, 3), cv2.COLOR_RGB2HSV).reshape(-1, 3)
    hues = hsv_pts[:, 0].astype(np.int32)
    sats = hsv_pts[:, 1].astype(np.float32) / 255.0
    vals = hsv_pts[:, 2].astype(np.float32) / 255.0
    weights = vals * (0.35 + 1.65 * sats)

    bins = 12
    hist = np.zeros(bins, dtype=np.float64)
    bin_idx = np.clip((hues * bins) // 180, 0, bins - 1)
    for b_i in range(bins):
        hist[b_i] = float(weights[bin_idx == b_i].sum())

    order = list(np.argsort(hist)[::-1])
    chosen: list[str] = []
    chosen_bins: list[int] = []
    for b_i in order:
        if hist[b_i] <= 0:
            continue
        # Encourage hue separation across the 3 palette slots
        if any(min((b_i - c) % bins, (c - b_i) % bins) < 2 for c in chosen_bins) and len(chosen) < 2:
            continue
        pts = pixels[bin_idx == b_i]
        w = weights[bin_idx == b_i]
        mean_rgb = np.average(pts, axis=0, weights=np.maximum(w, 1e-4))
        # Boost dull colors slightly into vivid concert gamut
        mx = float(max(mean_rgb))
        if 15.0 < mx < 210.0:
            mean_rgb = np.clip(mean_rgb * (225.0 / mx), 0, 255)
        chosen.append(rgb_to_hex(mean_rgb))
        chosen_bins.append(int(b_i))
        if len(chosen) == 3:
            break

    # Fill any remaining slots with bright highlight / complementary accent
    if len(chosen) < 3:
        bright_idx = np.argsort(vals * (0.5 + sats))[::-1][: min(64, len(pixels))]
        highlight = rgb_to_hex(pixels[bright_idx].mean(axis=0))
        fallbacks = [highlight, "#ffffff", "#38b6ff"]
        for fb in fallbacks:
            if len(chosen) == 3:
                break
            chosen.append(fb)
    return chosen[:3]


def analyze_video(video_path: Path, sample_fps: float = 4.0, max_cues: int = 12) -> dict[str, Any]:
    """Sample frames and compute concert lighting telemetry + cue segments."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"Could not open video: {video_path}")

    native_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    duration = max(4.0, total_frames / native_fps if total_frames > 0 else 30.0)
    step = max(1, int(round(native_fps / max(1.0, sample_fps))))

    frames: list[np.ndarray] = []
    times: list[float] = []
    luma_series: list[float] = []
    sat_series: list[float] = []
    sky_luma_series: list[float] = []
    warm_ratio_series: list[float] = []
    laser_score_series: list[float] = []
    delta_series: list[float] = []

    prev_small: np.ndarray | None = None
    frame_idx = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        if frame_idx % step == 0:
            t = frame_idx / native_fps
            small = cv2.resize(frame, (160, 90), interpolation=cv2.INTER_AREA)
            hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
            rgb = cv2.cvtColor(small, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0

            val = hsv[:, :, 2].astype(np.float32) / 255.0
            sat = hsv[:, :, 1].astype(np.float32) / 255.0
            hue = hsv[:, :, 0].astype(np.float32)  # 0..179

            luma = float(val.mean())
            mean_sat = float(sat[val > 0.15].mean()) if (val > 0.15).any() else 0.0
            sky_luma = float(val[:22, :].mean())
            # Warm tungsten/amber hue band (0..26 or 165..179 in OpenCV HSV)
            warm_mask = (val > 0.25) & ((hue <= 26) | (hue >= 166))
            cool_mask = (val > 0.25) & (hue >= 75) & (hue <= 145)
            warm_ratio = float(warm_mask.sum()) / max(1.0, float((val > 0.25).sum()))
            # Sharp bright saturated thin edges (lasers & razor beams)
            edges = cv2.Canny(cv2.cvtColor(small, cv2.COLOR_BGR2GRAY), 90, 200)
            laser_score = float(((edges > 0) & (sat > 0.55) & (val > 0.5)).mean())

            if prev_small is not None:
                diff = float(np.abs(small.astype(np.float32) - prev_small.astype(np.float32)).mean() / 255.0)
            else:
                diff = 0.0
            prev_small = small

            frames.append(small)
            times.append(round(t, 3))
            luma_series.append(luma)
            sat_series.append(mean_sat)
            sky_luma_series.append(sky_luma)
            warm_ratio_series.append(warm_ratio)
            laser_score_series.append(laser_score)
            delta_series.append(diff)
        frame_idx += 1
    cap.release()

    if not frames:
        raise RuntimeError(f"Video yielded zero readable frames: {video_path}")

    duration = max(duration, times[-1] + 1.0 / max(1.0, sample_fps))
    luma_arr = np.array(luma_series, dtype=np.float64)
    delta_arr = np.array(delta_series, dtype=np.float64)
    sky_mean = float(np.mean(sky_luma_series))
    warm_mean = float(np.mean(warm_ratio_series))
    laser_mean = float(np.mean(laser_score_series))
    sat_mean = float(np.mean(sat_series))

    # Detect strobe bursts via absolute frame-to-frame luma oscillation
    luma_diff = np.abs(np.diff(luma_arr, prepend=luma_arr[0]))
    strobe_density = float((luma_diff > 0.09).mean())

    # Estimate sky twilight from upper-frame ambient brightness
    if sky_mean > 0.44:
        sky, twilight = "golden", round(min(1.0, (sky_mean - 0.18) * 1.4), 2)
    elif sky_mean > 0.30:
        sky, twilight = "sunset", round(min(0.8, (sky_mean - 0.14) * 1.3), 2)
    elif sky_mean > 0.19:
        sky, twilight = "dusk", round(min(0.45, (sky_mean - 0.10) * 1.1), 2)
    else:
        sky, twilight = "night", 0.0

    # Pick cue cut points from visual flux peaks (min spacing ~3.2s)
    min_gap = max(2.8, duration / max(4, max_cues))
    cut_indices = [0]
    if len(delta_arr) > 4:
        thresh = float(np.percentile(delta_arr, 78))
        for i in range(2, len(delta_arr) - 2):
            if (
                delta_arr[i] >= thresh
                and delta_arr[i] >= delta_arr[i - 1]
                and delta_arr[i] >= delta_arr[i + 1]
                and (times[i] - times[cut_indices[-1]]) >= min_gap
                and (duration - times[i]) >= 1.5
            ):
                cut_indices.append(i)
                if len(cut_indices) >= max_cues:
                    break
    if len(cut_indices) < 3 and duration >= 9.0:
        # Ensure at least 4 evenly spaced cues across the clip
        target_n = min(max_cues, max(4, int(duration // 6)))
        cut_indices = sorted({int(round(k * (len(frames) - 1) / target_n)) for k in range(target_n)})
        if cut_indices[0] != 0:
            cut_indices[0] = 0

    segments: list[dict[str, Any]] = []
    for seg_i, start_idx in enumerate(cut_indices):
        end_idx = cut_indices[seg_i + 1] if seg_i + 1 < len(cut_indices) else len(frames)
        seg_frames = frames[start_idx:end_idx]
        seg_luma = float(np.mean(luma_arr[start_idx:end_idx]))
        seg_flux = float(np.mean(luma_diff[start_idx:end_idx]))
        seg_peak = float(np.max(luma_diff[start_idx:end_idx]))
        seg_warm = float(np.mean(warm_ratio_series[start_idx:end_idx]))
        seg_laser = float(np.mean(laser_score_series[start_idx:end_idx]))
        palette = extract_palette(seg_frames)

        is_thunder = seg_peak > 0.18 and seg_flux > 0.055
        is_strobe = seg_flux > 0.042
        is_tungsten = seg_warm > 0.56 and not is_strobe
        if is_thunder:
            mood = "thunder"
        elif is_strobe:
            mood = "strobe"
        elif is_tungsten:
            mood = "tungsten"
        elif seg_luma > 0.42:
            mood = "peak"
        elif seg_luma < 0.18:
            mood = "breakdown"
        else:
            mood = "build"

        segments.append(
            {
                "index": seg_i,
                "time": 0.0 if seg_i == 0 else round(times[start_idx], 2),
                "endTime": round(times[end_idx - 1] if end_idx < len(times) else duration, 2),
                "energy": round(min(1.0, max(0.15, seg_luma * 1.9)), 3),
                "flux": round(seg_flux, 4),
                "warmRatio": round(seg_warm, 3),
                "laserScore": round(seg_laser, 4),
                "mood": mood,
                "colors": palette,
            }
        )

    # Recommend matching commercial headline rig archetype
    if twilight >= 0.4 or (warm_mean > 0.52 and strobe_density < 0.10 and laser_mean < 0.014):
        recommended_rig = "rr_sandstone_jam"
    elif strobe_density >= 0.16 and warm_mean > 0.30:
        recommended_rig = "rr_bass_arch"
    elif laser_mean >= 0.022 and sat_mean > 0.56:
        recommended_rig = "festival_halo_holo"
    elif sat_mean < 0.40 and sky_mean < 0.18:
        recommended_rig = "arena_kinetic"
    else:
        recommended_rig = "rr_transparent"

    return {
        "source": str(video_path.name),
        "duration": round(duration, 2),
        "framesSampled": len(frames),
        "sky": sky,
        "twilight": twilight,
        "meanLuma": round(float(luma_arr.mean()), 3),
        "meanSaturation": round(sat_mean, 3),
        "warmRatio": round(warm_mean, 3),
        "laserScore": round(laser_mean, 4),
        "strobeDensity": round(strobe_density, 3),
        "recommendedRig": recommended_rig,
        "segments": segments,
    }


def _fixture(
    fid: str,
    name: str,
    kind: str,
    group: str,
    x: float,
    y: float,
    depth: float,
    universe: int,
    channel: int,
    **extra: Any,
) -> dict[str, Any]:
    single = kind in ("moving_head", "spot")
    out: dict[str, Any] = {
        "id": fid,
        "name": name,
        "kind": kind,
        "group": group,
        "x": round(max(0.01, min(0.99, x)), 4),
        "y": round(max(0.01, min(0.99, y)), 4),
        "depth": round(max(0.01, min(0.99, depth)), 4),
        "width": 0.04 if single else 0.05,
        "height": 0.04 if single else 0.015,
        "rotation": 0,
        "enabled": True,
        "ledCount": 1 if single else 12,
        "dmxUniverse": universe,
        "dmxChannel": channel,
        "outputTarget": "primary",
        "profile": "head" if kind == "moving_head" else "rgb",
        "watts": 450 if single else 320,
        "cable": 8,
        "circuit": f"{group.upper()} / 1",
        "focus": "",
        "pan": 0,
        "tilt": 18,
    }
    out.update(extra)
    return out


def _auto_patch(fixtures: list[dict[str, Any]]) -> list[dict[str, Any]]:
    universe = 1
    channel = 1
    for f in fixtures:
        profile = f["profile"]
        leds = int(f["ledCount"])
        width = 8 if profile == "head" else 1 if profile == "dimmer" else leds * (4 if profile == "rgbw" else 3)
        if channel + width - 1 > 512:
            universe += 1
            channel = 1
        f["dmxUniverse"] = universe
        f["dmxChannel"] = channel
        channel += width
    return fixtures


def build_show_draft(analysis: dict[str, Any], rig: str = "auto", title: str | None = None, bpm: float = 128.0) -> dict[str, Any]:
    """Construct a schema-valid `open-ambilight/6` show JSON from video telemetry."""
    chosen_rig = analysis["recommendedRig"] if rig == "auto" else rig
    if chosen_rig not in RIG_ARCHETYPES:
        raise ValueError(f"Unknown rig archetype: {chosen_rig}")

    duration = max(4.0, float(analysis["duration"]))
    is_rock = chosen_rig != "arena_kinetic"
    venue: dict[str, Any] = {
        "width": 42 if chosen_rig == "festival_halo_holo" else 36 if chosen_rig == "arena_kinetic" else 34,
        "height": 17 if chosen_rig == "festival_halo_holo" else 16 if chosen_rig == "arena_kinetic" else 14,
        "depth": 26 if chosen_rig == "festival_halo_holo" else 22 if chosen_rig == "arena_kinetic" else 20,
        "backdrop": "rock" if is_rock else "stage",
        "sky": analysis["sky"],
        "twilight": analysis["twilight"],
    }
    w, h, d = venue["width"], venue["height"], venue["depth"]

    fixtures: list[dict[str, Any]] = []
    set_pieces: list[dict[str, Any]] = []
    wall_surfaces: list[dict[str, Any]] = []
    effects: list[dict[str, Any]] = []
    projection: dict[str, Any] | None = None

    seq = 0

    def add_f(name: str, kind: str, group: str, x: float, y: float, depth: float, **extra: Any) -> str:
        nonlocal seq
        seq += 1
        fid = f"ref-fix-{seq}"
        fixtures.append(_fixture(fid, name, kind, group, x, y, depth, 1, 1, **extra))
        return fid

    # Build physical commercial rig matching the archetype
    pod_ids: list[str] = []
    if chosen_rig == "arena_kinetic":
        for p in range(6):
            cx = 0.15 + 0.7 * (p / 5)
            cz = 0.35 + (p % 2) * 0.22
            hung = [
                add_f(f"Pod {p+1} Beam {k+1}", "moving_head", "truss", cx + (k - 1.5) * 0.025, 0.2, cz, zoom=2.8, pan=(0.5 - cx) * 60)
                for k in range(4)
            ]
            pid = f"ref-pod-{p+1}"
            pod_ids.append(pid)
            set_pieces.append(
                {
                    "id": pid,
                    "name": f"Kinetic Pod {p+1}",
                    "kind": "truss",
                    "color": "#b4c2db",
                    "x": round(cx * w, 3),
                    "y": round(0.8 * h + 0.4, 3),
                    "z": round(cz * d, 3),
                    "width": 4.4,
                    "height": 0.42,
                    "depth": 0.8,
                    "yaw": 0,
                    "pitch": 0,
                    "roll": 0,
                    "hung": hung,
                    "kinetic": {"motion": "wave", "liftRange": 1.3, "tiltRange": 16, "speed": 0.5, "phase": round(p / 6, 3), "maxHoistSpeed": 1.2, "simulatedOnly": True},
                }
            )
            wall_surfaces.append(
                {
                    "id": f"ref-wall-pod-{p+1}",
                    "name": f"Kinetic Pod {p+1} LED Face",
                    "shape": "flat",
                    "role": "accent",
                    "x": round(cx * w, 3),
                    "y": round(0.8 * h + 0.9, 3),
                    "z": round(cz * d - 0.45, 3),
                    "width": 4.3,
                    "height": 1.0,
                    "depth": 0.1,
                    "transparency": 0,
                    "brightness": 1.35,
                    "parentPieceId": pid,
                    "pattern": "monolith",
                }
            )
    elif chosen_rig == "festival_halo_holo":
        hung_halo = []
        for i in range(16):
            a = i * math.tau / 16
            hung_halo.append(
                add_f(f"Halo Cobra {i+1}", "moving_head", "truss", 0.5 + 0.16 * math.cos(a), 0.22, 0.48 + 0.22 * math.sin(a), zoom=0.7)
            )
        pid = "ref-halo-ring"
        pod_ids.append(pid)
        set_pieces.append(
            {
                "id": pid,
                "name": "Orbital Halo Ring",
                "kind": "ringTruss",
                "color": "#cfdcf5",
                "x": round(w / 2, 3),
                "y": round(h * 0.78, 3),
                "z": round(d * 0.48, 3),
                "width": 13.5,
                "height": 0.5,
                "depth": 13.5,
                "yaw": 0,
                "pitch": 0,
                "roll": 0,
                "hung": hung_halo,
                "kinetic": {"motion": "orbit", "liftRange": 1.5, "tiltRange": 20, "speed": 0.6, "phase": 0, "maxHoistSpeed": 1.0, "simulatedOnly": True},
            }
        )
        wall_surfaces.append(
            {
                "id": "ref-wall-holo",
                "name": "HOLO 80% Transparent Mesh",
                "shape": "flat",
                "role": "program",
                "x": round(w / 2, 3),
                "y": 7.2,
                "z": round(d * 0.36, 3),
                "width": 23.0,
                "height": 9.2,
                "depth": 0.08,
                "transparency": 0.8,
                "brightness": 1.55,
                "pattern": "monolith",
            }
        )
    else:
        truss_kind = "arcTruss" if chosen_rig in ("rr_bass_arch", "rr_sandstone_jam") else "truss"
        hung_main = [
            add_f(
                f"Main Aerial {i+1}",
                "moving_head",
                "truss",
                0.14 + 0.72 * (i / 15),
                0.15,
                0.38,
                zoom=0.8 if chosen_rig == "rr_transparent" else 3.2,
                pan=round((0.5 - (0.14 + 0.72 * (i / 15))) * 85, 2),
            )
            for i in range(16)
        ]
        set_pieces.append(
            {
                "id": "ref-main-truss",
                "name": "Main Overhead Truss",
                "kind": truss_kind,
                "color": "#9aa8c4",
                "x": round(w / 2, 3),
                "y": round(h * 0.86, 3),
                "z": round(d * 0.38, 3),
                "width": 24.5,
                "height": 0.45,
                "depth": 4.2 if truss_kind == "arcTruss" else 0.45,
                "yaw": 0,
                "pitch": 0,
                "roll": 0,
                "hung": hung_main,
            }
        )
        if chosen_rig == "rr_transparent":
            wall_surfaces.append(
                {
                    "id": "ref-wall-v8t",
                    "name": "ROE Vanish V8T Wall (50% Transparent)",
                    "shape": "flat",
                    "role": "program",
                    "x": round(w / 2, 3),
                    "y": 5.8,
                    "z": round(d * 0.72, 3),
                    "width": 19.0,
                    "height": 7.6,
                    "depth": 0.14,
                    "transparency": 0.5,
                    "brightness": 1.3,
                    "pattern": "grid",
                }
            )
        elif chosen_rig == "rr_bass_arch":
            wall_surfaces.append(
                {
                    "id": "ref-wall-curved",
                    "name": "Curved Concave Main Wall",
                    "shape": "curved",
                    "role": "program",
                    "x": round(w / 2, 3),
                    "y": 5.6,
                    "z": round(d * 0.78, 3),
                    "width": 20.5,
                    "height": 7.2,
                    "depth": 0.2,
                    "curveDegrees": 70,
                    "transparency": 0,
                    "brightness": 1.25,
                    "pattern": "radial",
                }
            )

    # Common touring wing strobes, rear blow-through/backline, floor rock uplights & blinders
    for i in range(8):
        x = 0.16 + 0.68 * (i / 7)
        add_f(f"Backline Beam {i+1}", "moving_head", "center", x, 0.26, 0.85, zoom=0.9 if chosen_rig == "rr_transparent" else 5.0)
    for side in (-1, 1):
        for i in range(4):
            add_f(
                f"Ladder {'L' if side < 0 else 'R'}{i+1}",
                "strip",
                "wings",
                0.09 if side < 0 else 0.91,
                0.22 + i * 0.16,
                0.44,
                optic="hybrid",
                ledCount=12,
                width=0.022,
                height=0.015,
                pan=45 * (-side),
            )
    for i in range(8):
        x = 0.14 + 0.72 * (i / 7)
        add_f(f"Tilt Bar {i+1}", "strip", "rim", x, 0.93, 0.26, optic="batten", ledCount=16, width=0.055, height=0.012, tilt=-40)
    for i in range(8):
        side = -1 if i < 4 else 1
        k = i % 4
        x = 0.05 + k * 0.04 if side < 0 else 0.95 - k * 0.04
        add_f(f"Rock Uplight {i+1}", "moving_head", "floor", x, 0.92, 0.34 + k * 0.14, zoom=34, tilt=-56, pan=side * -42)
    for i in range(4):
        add_f(
            f"Tungsten Blinder {i+1}",
            "strip",
            "ambient",
            0.22 + i * 0.186,
            0.12,
            0.15,
            optic="tungsten",
            ledCount=8,
            width=0.034,
            height=0.02,
            tilt=50,
        )

    _auto_patch(fixtures)

    # Atmospheric haze + detected laser / pyro bursts
    effects.append(
        {
            "id": "ref-fx-haze",
            "name": "Venue Atmosphere Haze",
            "kind": "haze",
            "start": 0,
            "duration": duration,
            "fadeIn": 0.5,
            "fadeOut": 0.5,
            "intensity": 0.45 if chosen_rig == "rr_sandstone_jam" else 0.56,
            "volume": 0.75,
            "spread": 0.85,
            "speed": 1,
            "color": analysis["segments"][0]["colors"][0],
            "x": 0.5,
            "y": 0.9,
            "depth": 0.78,
            "count": 4,
            "enabled": True,
            "pattern": "wave",
            "seed": 4242,
        }
    )

    laser_clip_ids: list[str] = []
    if chosen_rig != "rr_sandstone_jam" and (analysis["laserScore"] > 0.008 or chosen_rig in ("rr_transparent", "rr_bass_arch", "festival_halo_holo")):
        for seg in analysis["segments"]:
            if seg["mood"] in ("peak", "thunder", "strobe") or seg["laserScore"] > 0.012:
                dur = max(1.0, min(duration - seg["time"], seg["endTime"] - seg["time"]))
                if seg["time"] + dur > duration:
                    dur = max(0.5, duration - seg["time"])
                cid = f"ref-fx-laser-{seg['index']+1}"
                laser_clip_ids.append(cid)
                effects.append(
                    {
                        "id": cid,
                        "name": f"Laser Cue {seg['index']+1}",
                        "kind": "laser",
                        "start": seg["time"],
                        "duration": round(dur, 2),
                        "fadeIn": round(min(0.2, dur * 0.2), 2),
                        "fadeOut": round(min(0.3, dur * 0.2), 2),
                        "intensity": round(min(1.0, 0.72 + seg["energy"] * 0.28), 2),
                        "volume": 0.78,
                        "spread": 0.86,
                        "speed": 1.2,
                        "color": seg["colors"][1],
                        "x": 0.5,
                        "y": 0.26,
                        "depth": 0.78,
                        "count": 8,
                        "enabled": True,
                        "pattern": "matrix" if seg["mood"] == "thunder" else "curtain" if chosen_rig == "festival_halo_holo" else "prismFan",
                        "rays": 15,
                        "opening": 0.86,
                        "divergence": 0.22,
                        "chopRate": 8 if seg["mood"] in ("thunder", "strobe") else 0,
                        "seed": (seg["index"] + 1) * 997,
                    }
                )
        if laser_clip_ids:
            is_ring = chosen_rig == "festival_halo_holo"
            projs = [
                {
                    "name": f"P{i+1:02d}",
                    "x": round(0.5 + 0.34 * math.cos(i * math.tau / 8), 4) if is_ring else round(0.2 + 0.6 * (i / 7), 4),
                    "y": 0.16 if is_ring else 0.34,
                    "z": round(0.52 + 0.3 * math.sin(i * math.tau / 8), 4) if is_ring else -0.65,
                    "phase": round(i / 8, 3),
                }
                for i in range(8)
            ]
            projection = {
                "projectors": projs,
                "zones": [],
                "clipIds": laser_clip_ids,
                "art": [{"x": 0.5, "y": 0.1}, {"x": 0.9, "y": 0.5}, {"x": 0.5, "y": 0.9}, {"x": 0.1, "y": 0.5}],
                "closed": True,
                "path": [{"x": 0.5, "y": 0.38}, {"x": 0.62, "y": 0.44}, {"x": 0.38, "y": 0.44}],
                "depth": 0.12,
                "radius": 0.24,
                "beats": 16,
            }

    # Build extracted Cue stack
    cues: list[dict[str, Any]] = []
    for seg in analysis["segments"]:
        i = seg["index"]
        pal = seg["colors"]
        mood = seg["mood"]
        energy = seg["energy"]
        peak = mood in ("peak", "thunder")
        strobe_hit = mood in ("strobe", "thunder")
        layers: list[dict[str, Any]] = [
            {
                "id": f"ref-c{i}-l1",
                "name": "Main Aerial Rig",
                "target": "truss",
                "effect": "flyout" if peak else "matrixScan" if strobe_hit else "fan",
                "movement": "canopy" if peak else "wavefront" if strobe_hit else "diamond",
                "zoom": 0.75 if chosen_rig == "rr_transparent" else 2.6 if peak else 8.0,
                "colors": pal,
                "level": round(min(1.0, max(0.35, energy)), 2),
                "speed": 1.7 if peak else 1.0,
                "spread": 0.78,
                "enabled": True,
                "signal": "bass",
                "amount": 0.55,
                "blend": "normal",
                "phaser": "vocal_ribbons",
            },
            {
                "id": f"ref-c{i}-l2",
                "name": "Hybrid Strobe / Wash Wings",
                "target": "wings",
                "effect": "thunder" if mood == "thunder" else "strobe" if mood == "strobe" else "mirror",
                "movement": "wavefront",
                "colors": [pal[1], "#ffffff", pal[0]],
                "level": round(min(1.0, 0.96 if strobe_hit else energy * 0.85), 2),
                "speed": 1.8 if strobe_hit else 1.0,
                "spread": 0.72,
                "enabled": True,
                "signal": "kickOnset" if strobe_hit else "snareOnset",
                "amount": 0.6,
                "blend": "normal",
                "phaser": "bpm_chase",
                **(
                    {"strobe": {"mode": "thunder" if mood == "thunder" else "strobe", "rate": 16 if mood == "thunder" else 12, "duty": 0.26, "tube": 0.95}}
                    if strobe_hit
                    else {}
                ),
            },
            {
                "id": f"ref-c{i}-l3",
                "name": "Backline / Blow-Through",
                "target": "center",
                "effect": "tungsten" if mood == "tungsten" else "curtain",
                "movement": "rake",
                "zoom": 1.2 if chosen_rig == "rr_transparent" else 6.0,
                "colors": [pal[2], pal[0], pal[1]],
                "level": round(min(1.0, max(0.3, energy * 0.95)), 2),
                "speed": 1.1,
                "spread": 0.75,
                "enabled": True,
                "signal": "overall",
                "amount": 0.45,
                "blend": "normal",
                "phaser": "vocal_ribbons",
            },
            {
                "id": f"ref-c{i}-l4",
                "name": "Tilt Bars & Sandstone",
                "target": "floor",
                "effect": "aurora",
                "movement": "hold",
                "zoom": 34,
                "colors": [pal[0], pal[1], "#ff7b3b"],
                "level": round(min(1.0, max(0.45, energy)), 2),
                "speed": 0.8,
                "spread": 0.8,
                "enabled": True,
                "signal": "overall",
                "amount": 0.4,
                "blend": "normal",
                "phaser": "vocal_ribbons",
            },
            {
                "id": f"ref-c{i}-l5",
                "name": "Tungsten Blinders",
                "target": "ambient",
                "effect": "tungsten",
                "movement": "hold",
                "colors": ["#ffb261", "#ffe4be", "#fff8eb"],
                "level": 0.88 if (mood == "tungsten" or peak) else 0.14,
                "speed": 0.6,
                "spread": 0.7,
                "enabled": True,
                "signal": "kickOnset" if peak else "off",
                "amount": 0.5,
                "blend": "normal",
                "phaser": "vocal_ribbons",
            },
        ]

        cue: dict[str, Any] = {
            "id": f"ref-cue-{i+1}",
            "name": f"Cue {i+1} · {mood.title()}",
            "time": seg["time"],
            "fade": 0.0 if i == 0 else (0.15 if strobe_hit else 1.2),
            "notes": f"Auto-extracted from {analysis['source']} (energy={energy}, flux={seg['flux']}, mood={mood})",
            "focus": {},
            "layers": layers,
        }
        if pod_ids:
            cue["kinetic"] = {
                pid: {
                    "liftY": round(-2.2 if peak else (-0.8 if i % 2 else 0.4), 2),
                    "pitch": 24 if peak else (-14 if i % 2 else 10),
                    "roll": (16 if idx < len(pod_ids) / 2 else -16) if peak else 0,
                }
                for idx, pid in enumerate(pod_ids)
            }
        cues.append(cue)

    show_name = title or f"Reference · {Path(analysis['source']).stem} ({chosen_rig})"
    show: dict[str, Any] = {
        "format": "open-ambilight/6",
        "name": show_name[:120],
        "fixtures": fixtures,
        "set": set_pieces,
        "wallSurfaces": wall_surfaces,
        "effects": effects,
        "venue": venue,
        "scenic": True,
        "master": 0.9,
        "bpm": max(40.0, min(240.0, float(bpm))),
        "duration": duration,
        "cues": cues,
        "levels": {"truss": 1, "wings": 1, "center": 1, "floor": 1, "rim": 1, "ambient": 1},
    }
    if projection is not None:
        show["projection"] = projection
    return show


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Analyze concert video and generate Open Ambilight Studio .show.json draft.")
    parser.add_argument("video", nargs="?", help="Path to input concert video (.mp4/.mov/.mkv/.webm)")
    parser.add_argument("--batch", help="Directory of concert videos to analyze in batch")
    parser.add_argument("--rig", default="auto", choices=["auto", *RIG_ARCHETYPES], help="Target commercial headline rig archetype")
    parser.add_argument("--bpm", type=float, default=128.0, help="Show BPM (40-240)")
    parser.add_argument("--fps", type=float, default=4.0, help="Frame sampling rate in Hz")
    parser.add_argument("--max-cues", type=int, default=10, help="Maximum extracted cues")
    parser.add_argument("--name", help="Override generated show title")
    parser.add_argument("--out", help="Output .show.json path (single-video mode)")
    parser.add_argument("--out-dir", help="Output directory for batch mode")
    parser.add_argument("--report", help="Optional JSON telemetry summary output path")
    args = parser.parse_args(argv)

    if args.batch:
        src_dir = Path(args.batch)
        out_dir = Path(args.out_dir) if args.out_dir else src_dir.parent / "drafts"
        out_dir.mkdir(parents=True, exist_ok=True)
        videos = sorted(p for p in src_dir.iterdir() if p.suffix.lower() in {".mp4", ".mov", ".mkv", ".webm"})
        summary: list[dict[str, Any]] = []
        for vp in videos:
            analysis = analyze_video(vp, sample_fps=args.fps, max_cues=args.max_cues)
            draft = build_show_draft(analysis, rig=args.rig, bpm=args.bpm)
            target = out_dir / f"{vp.stem}.show.json"
            target.write_text(json.dumps(draft, indent=2), encoding="utf-8")
            summary.append(
                {
                    "video": vp.name,
                    "draft": str(target),
                    "recommendedRig": analysis["recommendedRig"],
                    "sky": analysis["sky"],
                    "twilight": analysis["twilight"],
                    "cues": len(draft["cues"]),
                    "strobeDensity": analysis["strobeDensity"],
                    "laserScore": analysis["laserScore"],
                }
            )
        if args.report:
            Path(args.report).write_text(json.dumps(summary, indent=2), encoding="utf-8")
        print(f"Analyzed {len(summary)} videos -> {out_dir}")
        return 0

    if not args.video:
        parser.error("Provide a video path or --batch <dir>.")

    vp = Path(args.video)
    analysis = analyze_video(vp, sample_fps=args.fps, max_cues=args.max_cues)
    draft = build_show_draft(analysis, rig=args.rig, title=args.name, bpm=args.bpm)
    out_path = Path(args.out) if args.out else vp.with_suffix(".show.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(draft, indent=2), encoding="utf-8")
    if args.report:
        Path(args.report).write_text(json.dumps(analysis, indent=2), encoding="utf-8")
    print(
        f"Generated {out_path} ({len(draft['cues'])} cues, rig={args.rig if args.rig != 'auto' else analysis['recommendedRig']}, "
        f"sky={analysis['sky']} twilight={analysis['twilight']})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
