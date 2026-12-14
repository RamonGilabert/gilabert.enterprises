# Viatge

Public page: https://gilabert.enterprises/viatge/

A full-screen atmospheric WebGL study. It animates immediately, has no visible controls or labels, and combines broad drifting color with three independently travelling ribbons. Mouse movement and finger drags deposit light into a persistent field that advects, diffuses and fades. Multiple strokes overlap naturally.

## Rendering

- One full-screen triangle for the sky; a second pass runs only while gesture light remains.
- The two feedback textures are capped at 512 pixels on their longest side. Density uses two channels for smooth decay without 8-bit quantization sticking.
- The visible canvas is capped at 950,000 pixels on desktop and 520,000 on touch devices, with a further adaptive reduction under sustained load.
- Rendering is capped near 60 fps, suspends when hidden/offscreen, and restores WebGL resources after context loss.
- Reduced motion slows the default drift; keyboard Space can pause ambient motion without exposing interface chrome. Arrow keys draw light when the canvas has focus.
- No libraries, fonts, image downloads, per-frame object allocations, or network requests are required by the effect.

Run `node viatge/verify.cjs` for scheduling, pointer, resource and rendering-budget checks. These use a strict mock GL context; inspect the actual page for GPU/browser verification.

## Every visual update

Keep this route and update the existing page. Regenerate the 1200 × 630 shader sharing image from the updated effect. Give it a new `og-viatge-<shader-hash>.jpg` filename and update **all three** image metadata URLs together. Update the `sky.js?v=<shader-hash>` URL too. Never reuse an old preview image after changing the effect. Commit the source, image and metadata in the same update.

The sharing image contains only the shader, with no typography or interface elements.
