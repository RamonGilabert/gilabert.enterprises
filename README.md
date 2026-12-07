# Gilabert Enterprises

Christmas invitation at https://gilabert.enterprises/christmas/.

Static HTML, CSS, and JavaScript. Publish the `main` branch root with GitHub Pages. No build or package installation is required.

## Motion

`christmas/renderer.js` caches each distinct glyph in a padded atlas with six Gaussian blur levels. On each frame, a single batch adds the letters' blurred ink contributions into a shared field; a second GPU pass forms the final edge. Overlapping glyphs merge before the edge is formed, with no vertical ownership regions to crop the bleed. Glyph positions never warp.

- Rendering stops when paused, hidden, or scrolled out of view.
- The drawing surface is capped at 2.2 million pixels, with DPR up to 2.
- Reduced-motion preferences start with animation paused.
- Native text remains accessible and is the fallback if WebGL fails.
- Texture overlays, Hard Mix controls, and image requests are removed.

The address animates two shifting blocks of 5–9 letters with soft edges, using 1.9× blur and 1.5× spread. Headline letters have independent timing and exact-zero resting intervals; resting text uses the sharp original raster. Mouse proximity or a primary touch adds a gentle bleed; each letter eases out slowly as the pointer moves away. Poster text is non-selectable and uses a pointer cursor. Both page backgrounds and the favicon use `#CD2C20`. The initial 2.6-second reveal grows ink along the letter strokes through the animated ink contour, with sharp edges, then settles into the continuous bleed; reduced motion shows the type immediately. Only the mobile layout changes: type is measured to fill the available width, with roughly 18px side margins and 14px top/bottom margins, a larger footer, and 28% less bleed (including touch). Desktop spacing and type proportions remain unchanged.

Controls are hidden by default. Space pauses, C toggles the panel; there are no visible launch buttons. Drag the panel by its header. Double-click a slider to reset it. Settings persist locally and can be downloaded as JSON.

## Assets

DaVinci Medium, Medium Italic, and Semibold are embedded in the CSS from the supplied installed trial fonts.
