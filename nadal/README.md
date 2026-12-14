# Soparet de Nadal · Wind in the Fir

[gilabert.enterprises/nadal/](https://gilabert.enterprises/nadal/)

The opening starts black. Over 7.2 seconds, points appear near their branches and the surrounding sky fills in. The tree turns 45 degrees between 1.8 and 9 seconds, slowing to a stop after the branches have formed. Most points stay crisp, with a softer edge on a few needles and nearby motes. A touch or click takes over the turn immediately while the points keep forming. The page opens with small CS Abuela Regular lettering above and below the tree. Each letter comes into focus independently. Solid lettering settles at 90% opacity. Phone layouts use a 9% larger tree and 4.5% larger lettering than the base design. On short screens the tree scale is capped to protect the title and date. The mobile document includes extra moving sky above and below the frame so translucent controls can sit over it. The browser determines which parts of the page are visible behind its controls. There are no visible controls.

The [sharing image](og-nadal.png) is a 1200 × 630 render of just the background particles, enlarged for small previews. The title and event time are in the page metadata. The [touch icon](apple-touch-icon.png) uses a separate 180 × 180 render of the tree.

## Play

| Gesture | Effect |
| --- | --- |
| Move the pointer through the tree | Stir the particles like wind |
| Drag horizontally or vertically | Turn or tilt the tree |
| Flick and release | Let it spin freely |
| Flick again in the same direction | Add momentum until the branches spread into a swirl |
| Drag against the spin | Slow or reverse the rotation |
| Click and release without dragging | Brake the trunk while the particles coast |
| 1 | Original three-line Graphik Condensed layout |
| 2 | Four corner labels |
| 3 | Two lines on either side of the fir, paired at the top on narrow screens |
| 4 | Centered title and date above and below a smaller fir with a full-viewport sky (default) |
| T | Toggle the larger tree with its roots at the bottom of the viewport |
| P | Toggle moving particle lettering in the current layout |
| Space | Pause or resume |
| F | Toggle full screen where supported |

Layouts 2–4 share CS Abuela Regular artwork for the four lines, including the capitalization used in the corners. Both the solid and particle treatments use these outlines. Switching layouts keeps the tree and the sky in motion.

If your system prefers reduced motion, the page skips the entrance and starts paused. The framing and lettering toggles still work. Press **Space** to play.

## Edit and rebuild

Edit the files in **src/**. From the folder containing this README, run the following command and refresh the browser.

```sh
python3 build.py
```

The build uses only the Python 3 standard library and replaces **index.html**. Use `python3 build.py --check` to verify that the page matches the source without writing anything. On Windows, you can use `py -3` in place of `python3`.

## Source guide

| File | What to change |
| --- | --- |
| [src/frame.html](src/frame.html) | Page layouts, licensed Graphik webfont, CSS and shared math helpers |
| [src/cloud.js](src/cloud.js) | Trunk, branch tiers, particle density, ground and background |
| [src/wind.js](src/wind.js) | Spring forces, angular momentum, air currents and pointer wind |
| [src/paint.js](src/paint.js) | WebGL 2 circular particles with antialiased edges and particle gathering |
| [src/software.js](src/software.js) | Canvas 2D rendering when WebGL 2 is unavailable |
| [src/labels.js](src/labels.js) | Outlined invitation labels and positioning for the letter reveal |
| [src/intro.js](src/intro.js) | Particle origins, Canvas 2D gathering and independent letter animations |
| [src/lettering.js](src/lettering.js) | Particle typography and local breeze |
| [src/stage.js](src/stage.js) | Drag and flick handling, sizing, keyboard controls and animation timing |

For the spin, start with `throwSpeed()` in **stage.js**. In **wind.js**, `turnStep()` slows the trunk, `stir()` transfers motion to the air, and `advanceFlow()` updates each particle. Neighboring points on a twig share a wind calculation while keeping individual positions, light and flutter. The heavier air solver sleeps after a turn settles. Drawing follows the browser’s native animation clock.

The Graphik Condensed Regular webfont is licensed for this website only and is embedded with its copyright notice in the page. Use a separate license for other domains.
