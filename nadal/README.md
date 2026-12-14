# Wind in the Fir

Open **index.html** in a desktop browser. It contains the entire interactive tree and works offline. You can move that file anywhere on its own.

## Play

| Gesture | Effect |
| --- | --- |
| Move the pointer through the tree | Stir the particles like wind |
| Drag horizontally or vertically | Turn or tilt the tree |
| Flick and release | Let it spin freely |
| Flick again in the same direction | Add momentum until the branches spread into a swirl |
| Drag against the spin | Slow or reverse the rotation |
| Click and release without dragging | Brake the trunk while the particles coast |
| Space | Pause or resume |
| F | Toggle full screen where supported |

If your system prefers reduced motion, the page starts paused. Press **Space** to play.

## Edit and rebuild

Edit the files in **src/**. From the folder containing this README, run the following command and refresh the browser.

```sh
python3 build.py
```

The build uses only the Python 3 standard library and replaces **index.html**. Use `python3 build.py --check` to verify that the page matches the source without writing anything. On Windows, you can use `py -3` in place of `python3`.

## Source guide

| File | What to change |
| --- | --- |
| [src/frame.html](src/frame.html) | Page layout, CSS, playback controls and shared math helpers |
| [src/cloud.js](src/cloud.js) | Trunk, branch tiers, particle density, ground and background |
| [src/wind.js](src/wind.js) | Spring forces, angular momentum, air currents and pointer wind |
| [src/paint.js](src/paint.js) | WebGL 2 shaders, particle light and motion blur |
| [src/software.js](src/software.js) | Canvas 2D rendering when WebGL 2 is unavailable |
| [src/stage.js](src/stage.js) | Drag and flick handling, sizing, keyboard controls and animation timing |

For the spin, start with `throwSpeed()` in **stage.js**. In **wind.js**, `turnStep()` slows the trunk, `stir()` transfers motion to the air, and `advanceFlow()` updates each particle. The same points stay in motion as the branches stretch out and gather again.
