# Aurora

At `/aurora/`, Iceland takes shape from drifting points of light. The particles rise where conditions favour seeing the northern lights. The page is static and needs no build or API keys. Serve the repository over HTTP and open `/aurora/`.

## Explore

The opening selects the half-hour with the highest mean viewing estimate over land. The forecast spans 48 hours starting at the current UTC hour. The date and time at the bottom use Iceland’s local time, UTC year-round.

- Iceland stays in a low, fixed profile. The shoreline and a scattering of inland lights stay in place as the aurora rises vertically. A little north–south depth keeps places at the same longitude distinct.
- Drag across the bottom edge to scrub, or drag vertically along either side. Right and up move forward in time. Holding or dragging reveals a small track beneath the stationary clock. A silver ripple follows the gesture and fades as the particles settle into the selected forecast.
- Tap the date or time to play or pause the forecast. Scrubbing pauses playback. Space also toggles playback. Tab to the time slider and use the arrows for 15-minute steps, Page Up and Page Down for hours, or Home and End for the limits.
- Tap a location to follow it while scrubbing. Tap the sea or press Escape to clear it. With the map focused, Return cycles through ten towns.

The silver particles rise and fade together in folds, picking up a hint of mint as the sky becomes favourable. More particles follow the coastline to keep the fjords recognizable. A separate field of faint particles extends behind mobile browser controls and moves independently of the selected time. Reduced motion disables drift, the ripple and the animated transitions. The WebGL 2 renderer and Canvas 2D fallback use the same particles. The sharing image is also the static fallback.

## What height means

This is a relative estimate for comparing locations and times. The five viewing levels are qualitative. The percentage in the location readout measures forecast cloud cover. The forecast does not model local obstructions, moonlight or artificial light.

- [NOAA SWPC OVATION](https://www.swpc.noaa.gov/products/aurora-30-minute-forecast) provides a single short-range aurora grid. The page samples the [latest grid](https://services.swpc.noaa.gov/json/ovation_aurora_latest.json) over Iceland through its forecast time, then blends it out over the next hour.
- For later times, or when OVATION is unavailable, the page uses the [NOAA planetary Kp forecast](https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json). If that feed skips a three-hour block, the page checks [NOAA’s three-day bulletin](https://services.swpc.noaa.gov/text/3-day-forecast.txt) for the corresponding UTC date and interval. The mapping from Kp and latitude to relative activity in `forecast.js` is an artistic heuristic. NOAA does not issue the local viewing estimates.
- The page multiplies activity by the clear fraction of the sky and a darkness factor. The latter rises smoothly from zero at a solar elevation of −3° to one at −12°. Solar position uses the [NOAA approximation](https://gml.noaa.gov/grad/solcalc/solareqns.PDF).
- [Open-Meteo](https://open-meteo.com/) hourly cloud cover is sampled at 77 locations, interpolated in time and across the grid, and redistributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The public API is for [noncommercial use](https://open-meteo.com/en/terms). A single multi-location request counts as 77 locations.

A successful response is cached locally for up to 30 minutes or the next hour boundary. If the required feeds fail, the last saved forecast remains explorable. A first visit can use `archive.json`, a compact snapshot from the same feeds captured on 28 December 2026 at 08:44 UTC. Saved forecasts are marked **Arxiu** and retain their original dates.

## Geography

`iceland.png` is a one-bit land mask of Iceland from the public-domain [Natural Earth 1:10m land polygons](https://www.naturalearthdata.com/downloads/10m-physical-vectors/). It has 1160 columns from 24.8° W to 13.2° W and 810 rows from 66.7° N to 63.1° N. The mask is used only to place particles. There is no terrain layer.

## Verify

Run `node aurora/verify.mjs` from the repository root with Node 22.7 or later. These offline checks cover UTC boundaries, incomplete feeds, OVATION expiry, geographic interpolation, daylight, cloud cover, vertical motion, fixed pin alignment and reversible scrubbing at different frame rates.

For the sharing images, load the bundled forecast with reduced motion, hide the controls, and capture the default view at 1200 × 630, 1080 × 1080 and 1200 × 600. Use the first twelve characters of each JPEG’s SHA-256 digest in its filename and metadata. The 1200 × 630 image is also the CSS fallback. The touch icon uses the same scene at 180 × 180. Render the SVG favicon at 16, 32 and 48 pixels for the ICO and use the two smaller sizes for standalone PNGs.

For resources with a `?v=` suffix, use the first twelve characters of the file’s SHA-256 digest. Update imported files first, followed by `cloud.js`, `aurora.js` and `index.html`, so returning visitors load matching versions.
