# Red Rocks terrain study

Open Nightfall's Red Rocks mix and choose the house overview, mix position or a seat. Try the [wide bowl](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&house=bowl&zoom=.73&crowd=seated&at=32&paused=1) and [standing in row 36](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&row=36&seat=94&eye=standing&crowd=seated&at=32&paused=1) at the same musical instant. The generic festival, Showcase and free design cameras retain their original scenery. The real slope would bury the low front design camera.

## Data and registration

The underlying surface comes from the [USGS 3DEP one-meter bare-earth DEM](https://data.usgs.gov/datacatalog/data/USGS%3A77ae0551-c61e-4979-aedd-d797abdcde0e), [CO_DRCOG_2020_B20 tile 13 x48 y440](https://www.sciencebase.gov/catalog/item/620de536d34e6c7e83baa07a). The bundled grid is an offline derivative of public-domain USGS elevation data. [National Map imagery](https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer) provided a visual check on orientation. No imagery is bundled.

The venue's [architectural history](https://www.redrocksonline.com/our-story/architecture/) identifies Creation Rock to the north, Ship Rock to the south and Stage Rock to the east. The stage registration is a visual estimate from the terrain and overhead view. The downstage center is at easting 482398 m, northing 4390656 m in NAD83 UTM 13N (EPSG 26913), with a reference deck elevation of 1933 m NAVD88. Upstage (+Z) points 78 degrees clockwise from grid north. Audience right (+X) points toward Ship Rock. Renderer Y increases downward. The implementation keeps a common metric scale across the site.

The height field spans 480 by 408 m. It uses 2 m spacing around the venue and 6–8 m spacing on the outskirts. Bilinear samples are quantized to 0.1 m for storage. These spacings and increments do **not** describe surveyed accuracy. The virtual stage and seating cut down the ground under their footprints with a 5 m blend back to the sampled heights. The rock shader uses slope, height and procedural bands to suggest sandstone. Scenic colors, seating, booth, roof, trusses and lighting positions are illustrative.

This is a sightline and lighting design study. A single elevation per ground point cannot reproduce overhangs, vegetation or building facades. Ground classification may smooth cliff faces. The stage alignment has no measured error bound. Use current venue drawings and qualified review for placement, engineering or audience safety.

## Reproducing the mesh

With Python, NumPy and rasterio installed, run the following from the repository root.

```sh
python scripts/red_rocks_terrain.py --check
npx vitest run src/studio/__tests__/redRocksTerrain.test.ts src/studio/__tests__/bowlMesh.test.ts
```

The generator reads a 640 × 640 window of the [USGS GeoTIFF](https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/CO_DRCOG_2020_B20/TIFF/USGS_1M_13_x48y440_CO_DRCOG_2020_B20.tif). A local copy of that tile can be passed as a positional argument. Omit `--check` to regenerate `src/studio/gpu/redRocksHeight.json`. The file records the source, SHA-256 of the uncompressed elevation window, transform, axes and 17,255 signed delta samples. The tests check reference heights, mesh normals, valid indices, camera scope, empty bowl triangle budget and representative sightlines. The runtime makes no requests to a mapping service.
