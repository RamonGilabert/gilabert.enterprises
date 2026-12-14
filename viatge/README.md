# Viatge

Public page: https://gilabert.enterprises/viatge/

The sky, stars and soft folds of the aurora fade in over 3.35 seconds. The first shooting star crosses about six seconds after opening. Subsequent crossings are spaced 14–29 seconds apart, with varying direction and angle.

The centered countdown targets 29 December 2026 at 08:00 in Barcelona (07:00 UTC). Each Futura Medium numeral has a fixed position. The opening fades in individual slots independently of the clock. Afterward, only digits that change roll, with a 60 ms offset from right to left. Reduced motion shows each value immediately.

## Rendering

- One full-screen triangle renders the sky. A single point draw renders the stars, including the occasional meteor, from a static buffer.
- Mouse and finger movement gently displace the existing light by at most 1.7% of the shorter screen dimension. The displacement settles on its own. There is no stroke history or feedback texture.
- The visible canvas is capped at 950,000 pixels on desktop and 520,000 on touch devices, with a further adaptive reduction under sustained load.
- Rendering is capped near 60 fps, suspends when hidden/offscreen, and restores WebGL resources after context loss.
- Reduced motion skips the opening and shooting stars, slows the sky, and reduces the displacement. Space toggles ambient motion and arrow keys nudge the glow when the canvas has focus.
- If WebGL is unavailable, a still of the shader fills the viewport.

Run `node viatge/verify.cjs` for scheduling, pointer, resource and rendering-budget checks. These use a strict mock GL context; inspect the actual page for GPU/browser verification.

## Every visual update

Keep this route and update the existing page. Render the 1200 × 630 sharing image at the end of the opening (u_time = 12, u_intro = 1, zero displacement, no meteor). Use the first 12 characters of the SHA-256 hash of sky.js for `og-viatge-<shader-hash>.jpg` and `sky.js?v=<shader-hash>`. Update all three sharing metadata URLs and the CSS fallback. Commit the source, image and metadata together.

The sharing image contains only the shader, with no typography or interface elements.
