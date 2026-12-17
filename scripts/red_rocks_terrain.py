"""Sample the Red Rocks visual study from the public USGS lidar DEM.

Usage: python scripts/red_rocks_terrain.py [local-copy.tif] [--check]
Dependencies for regeneration only: numpy, rasterio.
"""
import argparse
import base64
import hashlib
import json
from pathlib import Path

import numpy as np
import rasterio
from rasterio.windows import Window

SOURCE = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/CO_DRCOG_2020_B20/TIFF/USGS_1M_13_x48y440_CO_DRCOG_2020_B20.tif"
TARGET = Path(__file__).resolve().parents[1] / "src/studio/gpu/redRocksHeight.json"
# Estimated centre of the downstage edge, in EPSG:26913. Use a single rigid
# registration rather than stretching the canyon to the width of each rig.
APRON = [482398, 4390656, 1933]
BEARING = 78  # +Z grid bearing, clockwise from north


def sample(source):
    # When given a URL, GDAL reads only the COG blocks overlapping this window.
    area = Window(2048, 9040, 640, 640)
    with rasterio.open(source) as dem:
        if dem.crs.to_epsg() != 26913 or dem.res != (1, 1):
            raise ValueError("Expected the USGS 1 m UTM 13N DEM.")
        heights = dem.read(1, window=area, masked=True)
        if heights.shape != (640, 640) or heights.mask.any() or not np.isfinite(heights).all():
            raise ValueError("Missing elevation data.")
        transform = dem.window_transform(area)

    # Preserve steep faces at 2 m and gradually coarsen outside the venue.
    x = [*range(-240, -112, 8), *range(-112, 112, 2), *range(112, 241, 8)]
    z = [*range(-208, -112, 8), *range(-112, 50, 2), *range(50, 201, 6)]
    right, upstage = np.meshgrid(x, z)
    theta = np.deg2rad(BEARING)
    east = APRON[0] + np.sin(theta) * upstage + np.cos(theta) * right
    north = APRON[1] + np.cos(theta) * upstage - np.sin(theta) * right
    # Transform pixel corners to pixel centres before bilinear sampling.
    col, row = ~transform * (east, north)
    col, row = col - .5, row - .5
    if min(col.min(), row.min()) < 0 or max(col.max(), row.max()) >= 639:
        raise ValueError("Terrain extends beyond the source window.")
    i, j = np.floor(col).astype(int), np.floor(row).astype(int)
    dx, dy = col - i, row - j
    y = heights.data
    z0 = y[j, i] * (1 - dx) + y[j, i + 1] * dx
    z1 = y[j + 1, i] * (1 - dx) + y[j + 1, i + 1] * dx
    decimetres = np.rint(10 * (z0 * (1 - dy) + z1 * dy - APRON[2]))
    if np.max(np.abs(decimetres)) > 32767:
        raise ValueError("Unexpected relief.")
    # One-dimensional signed deltas improve compression in the Studio bundle.
    delta = np.diff(decimetres.ravel(), prepend=0).astype("<i2")
    return dict(
        source=SOURCE,
        windowSha256=hashlib.sha256(y.astype("<f4").tobytes()).hexdigest(),
        epsg=26913,
        apron=APRON,
        bearing=BEARING,
        x=x, z=z,
        deltaDm=base64.b64encode(delta.tobytes()).decode("ascii"),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", nargs="?", default=SOURCE)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    patch = sample(args.source)
    if args.check:
        if json.loads(TARGET.read_text()) != patch:
            raise SystemExit("Elevation data or registration changed.")
    else:
        TARGET.write_text(json.dumps(patch, separators=(",", ":")) + "\n", encoding="ascii")
    print(len(patch["x"]) * len(patch["z"]), "samples,", patch["windowSha256"])
