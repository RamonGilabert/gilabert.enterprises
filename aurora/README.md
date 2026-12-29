# Aurora

At `/aurora/`, Iceland takes shape from drifting points of light. The particles rise where conditions favour seeing the northern lights. The page is static and needs no build or API keys. Serve the repository over HTTP and open `/aurora/`.

## Explore

The opening selects the half-hour with the highest mean viewing estimate over land. The forecast spans 48 hours starting at the current UTC hour. The date and time at the bottom use Iceland’s local time, UTC year-round.

- Iceland opens at a 41° elevation. Drag up to see the auroras in profile or down to look straight down at the island. North stays at the top. With the map focused, the up and down arrow keys adjust the angle.
- Tap a location to see its forecast at 2×, or double-tap to move closer. Tapping a bright green curtain selects the place it rises from, even if the light appears over a different part of the island. For an exact ground location, tilt the island all the way overhead. The pin stays at the selected coordinates as you scrub. Its label appears above the pin when the light there is less dense. Tap another location to shift focus. The wheel, a two-finger pinch and the + and − keys adjust magnification from 1× to 4×. Return cycles through ten towns.
- Tap the underlined place name or coordinates to open the pin in Apple Maps. The link uses the original coordinates even when the label names a nearby town.
- Tap the sea, the selected pin or the top-right button to restore the opening view. Escape and 0 also reset the angle and zoom.
- Drag across the bottom edge to scrub, or drag vertically along either side. Right and up move forward in time. Holding or dragging reveals a thin line spanning nearly the full width beneath the stationary clock. A ripple follows the gesture across the visible region and fades as the particles settle into the selected forecast.
- Tap the date or time to play or pause. Double-tap it to pause at the current minute in Iceland. Home does the same with the clock focused. Scrubbing pauses playback. Space also toggles playback. With the time slider focused, use the arrows for 15-minute steps, Page Up and Page Down for hours, or Home and End for the limits.

Silver particles turn emerald and rise in folds as the local viewing estimate increases. Some stay on the ground, tracing the coast and tinting the land below the lights. A scattering of grains over the fjords blends the shore into the sky. The upward glow of the brighter particles shortens as the view approaches overhead.

The sky extends behind mobile browser controls. Nearby particles move more than distant ones as the island tilts and grow faster as you zoom in. Both WebGL 2 and Canvas 2D draw them separately from the glow to keep them sharp. Reduced motion makes tilt and zoom immediate and disables drift, the ripple and animated transitions. The sharing image is also the static fallback.

## What height means

This is a relative estimate for comparing locations and times. The five viewing levels are qualitative. The percentage in the location readout measures forecast cloud cover. The forecast does not model local obstructions, moonlight or artificial light.

The pin and the particles sample the same local estimate as the forecast changes. Very low and low estimates stay close to the surface in silver. Moderate estimates gradually turn green, and high and very high estimates produce the brightest curtains. A nearby clear patch can have a higher rating than a cloudy location at the pin.

- [NOAA SWPC OVATION](https://www.swpc.noaa.gov/products/aurora-30-minute-forecast) provides a single short-range aurora grid. The page samples the [latest grid](https://services.swpc.noaa.gov/json/ovation_aurora_latest.json) over Iceland through its forecast time, then blends it out over the next hour.
- For later times, or when OVATION is unavailable, the page uses the [NOAA planetary Kp forecast](https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json). If that feed skips a three-hour block, the page checks [NOAA’s three-day bulletin](https://services.swpc.noaa.gov/text/3-day-forecast.txt) for the corresponding UTC date and interval. The mapping from Kp and latitude to relative activity in `forecast.js` is an artistic heuristic. NOAA does not issue the local viewing estimates.
- The page multiplies activity by the clear fraction of the sky and a darkness factor. The latter rises smoothly from zero at a solar elevation of −3° to one at −12°. Solar position uses the [NOAA approximation](https://gml.noaa.gov/grad/solcalc/solareqns.PDF).
- [Open-Meteo](https://open-meteo.com/) hourly cloud cover is sampled at 77 locations, interpolated in time and across the grid, and redistributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The public API is for [noncommercial use](https://open-meteo.com/en/terms). A single multi-location request counts as 77 locations.

A successful response is cached locally for up to 30 minutes or the next hour boundary. If the required feeds fail, the last saved forecast remains explorable. A first visit can use `archive.json`, a compact snapshot from the same feeds captured on 28 December 2026 at 08:44 UTC. Saved forecasts are marked **Arxiu** and retain their original dates.

## Geography

`iceland.png` is a one-bit land mask of Iceland from the public-domain [Natural Earth 1:10m land polygons](https://www.naturalearthdata.com/downloads/10m-physical-vectors/). It has 1160 columns from 24.8° W to 13.2° W and 810 rows from 66.7° N to 63.1° N. The mask is used only to place particles. There is no terrain layer.

## Verify

Run `node aurora/verify.mjs` from the repository root with Node 22.7 or later. These offline checks cover UTC boundaries, incomplete feeds, OVATION expiry, geographic interpolation, daylight, cloud cover, light and colour transitions, vertical tilt, sky and map zoom, label placement, pin alignment and reversible scrubbing at different frame rates.

For the sharing images, load the bundled forecast with reduced motion, hide the controls, and capture the default view at 1200 × 630, 1080 × 1080 and 1200 × 600. Use the first twelve characters of each JPEG’s SHA-256 digest in its filename and metadata. The 1200 × 630 image is also the CSS fallback. The touch icon uses the same scene at 180 × 180. Render the SVG favicon at 16, 32 and 48 pixels for the ICO and use the two smaller sizes for standalone PNGs.

For resources with a `?v=` suffix, use the first twelve characters of the file’s SHA-256 digest. Update imported files first, followed by `cloud.js`, `aurora.js` and `index.html`, so returning visitors load matching versions.
