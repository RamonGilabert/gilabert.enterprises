# Gilabert Enterprises

Christmas invitation at https://gilabert.enterprises/christmas/.

Static HTML, CSS, and JavaScript. Publish the `main` branch root with GitHub Pages. No build or package installation is required.

## Motion

`christmas/renderer.js` rasterizes the installed DaVinci typefaces once per layout change. It prepares six Gaussian blur levels, then renders the animated ink field with one GPU draw per text block per frame. Uniform updates control blur, spread, feathering, and independent timing. Textures and fonts are local; no third-party runtime requests.

- Rendering stops when paused, hidden, or scrolled out of view.
- The drawing surface is capped at 2.2 million pixels, with DPR up to 2.
- Static grain uses compressed original Photoshop textures.
- Reduced-motion preferences start with animation paused.
- Native text remains accessible and is the fallback if WebGL fails.

Controls: Space pauses, H hides the panel. Drag the panel by its header. Double-click a slider to reset it. Settings persist locally and can be downloaded as JSON.

## Assets

DaVinci Medium, Medium Italic, and Semibold are embedded in the CSS from the supplied installed trial fonts. Original texture assets: Texturelabs Paper 176XL and Overlayers 26 Streaky, optimized to WebP.
