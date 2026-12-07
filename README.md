# Gilabert Enterprises

Christmas invitation at https://gilabert.enterprises/christmas/.

Static HTML, CSS, and JavaScript. Publish the `main` branch root with GitHub Pages. No build or package installation is required.

## Motion

`christmas/renderer.js` rasterizes the installed DaVinci typefaces once per layout change. It prepares six Gaussian blur levels from an antialiased mask pyramid, then renders the animated ink field with one GPU draw per text block per frame. Uniform updates control blur, spread, feathering, and independent timing. Textures and fonts are local; no third-party runtime requests.

- Rendering stops when paused, hidden, or scrolled out of view.
- The drawing surface is capped at 2.2 million pixels, with DPR up to 2.
- Reduced-motion preferences start with animation paused.
- Native text remains accessible and is the fallback if WebGL fails.

Hard Mix converts the original grayscale texture through the Photoshop document’s U.S. Web Coated (SWOP) v2 profile, blends in CMYK, then converts the binary CMYK result back to display RGB. The original 7952 × 5304 JPEG is preserved unchanged. The address animates at most three letters at once with a slightly stronger bleed; headline letters have individual timing. Mouse proximity or a primary touch increases blur and spread per whole glyph using the cached blur textures, without moving glyphs or shifting sample coordinates. Each letter eases out slowly when the pointer moves away, is released, or leaves the page; reduced motion responds directly. The original 4096 × 4096 Streaky JPEG is preserved byte-for-byte and stretched over the poster. A static RGB Darker Color / Color Burn composite is cached on resize or paper-colour change and applied as a multiply ratio over the background and type; Overlay strength controls its opacity. No texture processing runs in the animation loop. Poster text is non-selectable and uses a pointer cursor. The favicon is solid red.

Controls are hidden by default. Space pauses, C toggles the panel; there are no visible launch buttons. Drag the panel by its header. Double-click a slider to reset it. Settings persist locally and can be downloaded as JSON.

## Assets

DaVinci Medium, Medium Italic, and Semibold are embedded in the CSS from the supplied installed trial fonts.
