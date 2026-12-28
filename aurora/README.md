# Aurora

A full-screen point cloud of Iceland at `/aurora/`. The coastline stays fixed while green and violet points rise where conditions favour seeing the northern lights. The page is static and needs no build or API keys. Serve the repository over HTTP and open `/aurora/`.

## Explore

The opening selects the half-hour with the highest mean viewing estimate over land. The strip spans 48 hours starting at the current UTC hour. Each tick represents half an hour. Taller ticks indicate better conditions on average. Iceland uses UTC year-round.

- Drag the strip to scrub, or use Play to advance through the forecast. Space toggles playback. Focus the strip and use the arrows for 15-minute steps, Page Up and Page Down for hours, or Home and End for the limits.
- Tap a location to follow it while scrubbing. Tap the sea or press Escape to clear it. With the map focused, Return cycles through ten towns.
- Drag the map or use the arrow keys to turn and tilt. Pinch, scroll, or use + and − to zoom. Double-tap or press Home with the map focused to reset the view.

The opening and ambient motion respect reduced motion. The renderer uses instanced WebGL 2 points and falls back to Canvas 2D with the same samples. The sharing image is also the static fallback.

## What height means

This is a relative estimate for comparing locations and times. The five viewing levels are qualitative. The percentage in the location readout measures forecast cloud cover. The forecast does not model local obstructions, moonlight or artificial light.

- [NOAA SWPC OVATION](https://www.swpc.noaa.gov/products/aurora-30-minute-forecast) provides a single short-range aurora grid. The page samples the [latest grid](https://services.swpc.noaa.gov/json/ovation_aurora_latest.json) over Iceland through its forecast time, then blends it out over the next hour.
- For later times, or when OVATION is unavailable, the page uses the [NOAA planetary Kp forecast](https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json). The mapping from Kp and latitude to relative activity in `forecast.js` is an artistic heuristic. NOAA does not issue the local viewing estimates.
- The page multiplies activity by the clear fraction of the sky and a darkness factor. The latter rises smoothly from zero at a solar elevation of −3° to one at −12°. Solar position uses the [NOAA approximation](https://gml.noaa.gov/grad/solcalc/solareqns.PDF).
- [Open-Meteo](https://open-meteo.com/) hourly cloud cover is sampled at 77 locations, interpolated in time and across the grid, and redistributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The public API is for [noncommercial use](https://open-meteo.com/en/terms). A single multi-location request counts as 77 locations.

A successful response is cached locally for up to 30 minutes or the next hour boundary. If the required feeds fail, the last saved forecast remains explorable. A first visit can use `archive.json`, a compact snapshot from the same feeds captured on 28 December 2026 at 08:44 UTC. Saved forecasts are marked **Arxiu** and retain their original dates.

## Terrain and credits

`iceland.png` is a 1160 × 810 geographic height grid from 24.8° W to 13.2° W and 66.7° N to 63.1° N. Zero denotes water. Land values store one plus elevation in eight-metre increments. The relief is exaggerated for legibility.

The mask uses the public-domain [Natural Earth 1:10m land polygons](https://www.naturalearthdata.com/downloads/10m-physical-vectors/). Elevations were resampled from zoom 8 Terrarium tiles of [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), accessed on 28 December 2026. [Terrain source credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) include the following.

- ArcticDEM terrain data DEM(s) were created from DigitalGlobe, Inc., imagery and funded under National Science Foundation awards 1043681, 1559691, and 1542736.
- Europe terrain data produced using Copernicus data and information funded by the European Union – EU-DEM layers.
- Global ETOPO1 terrain data by the U.S. National Oceanic and Atmospheric Administration.
- Global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey.

## Verify

Run `node aurora/verify.mjs` from the repository root with Node 22.7 or later. These offline checks cover UTC boundaries, incomplete feeds, OVATION expiry, geographic interpolation, daylight, cloud cover and reversible scrubbing.

For the 1200 × 630 sharing image, load the bundled forecast with reduced motion, hide the controls, and capture the default view. Use the first twelve characters of the JPEG’s SHA-256 digest in its filename, metadata and CSS. The touch icon uses the same scene at 180 × 180.
