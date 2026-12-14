# Islàndia

The public page is https://gilabert.enterprises/islandia/. Links to the old /viatge/ address redirect here.

The sky, stars and a single ribbon of aurora fade in over 3.35 seconds. One shooting star crosses about six seconds after opening. Each crossing is followed by 14–29 seconds of stillness in the starfield. The sky has roughly one star per 960 square CSS pixels, with 175 to 2,200 stars.

The countdown sits at the bottom center, above the safe area. The type is 16 px on desktop and 14 px on phones, with less space below it on phones. It targets 29 December 2026 at 08:00 in Barcelona (07:00 UTC).

The digits fade in place until 80 ms before the first tick, which falls on the first whole second after 1.5 seconds of page time. The opening shows the value due just before that tick. Two persistent layers in each fixed-width Futura Medium digit slot blur in and out as a damped spring moves them vertically. Changes start from the right, 60 ms apart. Reduced motion skips the reveal and shows the current value immediately.

## Rendering

- One full-screen triangle renders the aurora. A single point draw renders the starfield. Each active meteor reuses the same 192 points in the static star buffer.
- Mouse and finger movement gently displace the existing light by at most 1.7% of the shorter screen dimension. The displacement settles on its own. There is no stroke history or feedback texture.
- The visible canvas is capped at 950,000 pixels on desktop and 520,000 on touch devices, with a further adaptive reduction under sustained load.
- A centered viewport keeps the composition and touch coordinates aligned. The canvas extends into the side insets and the document margins above and below the viewport so Safari can show the sky behind its translucent bars.
- Rendering is capped near 60 fps, suspends when hidden/offscreen, and restores WebGL resources after context loss.
- Reduced motion skips the opening and shooting stars, slows the sky, and reduces the displacement. Space toggles ambient motion and arrow keys nudge the glow when the canvas has focus.
- If WebGL is unavailable, a still of the shader fills the viewport.

Run `node islandia/verify.cjs` for scheduling, pointer, resource and rendering-budget checks. These use a strict mock GL context; inspect the actual page for GPU/browser verification.

## Every visual update

Keep this route and update the existing page. Render the 1200 × 630 sharing image at the end of the opening (u_time = 12, u_intro = 1, zero displacement, no meteor). Use the first 12 characters of the SHA-256 hash of sky.js for `og-islandia-<shader-hash>.jpg` and `sky.js?v=<shader-hash>`. Update all three sharing metadata URLs and the CSS fallback. Commit the source, image and metadata together.

The sharing image contains only the shader, with no typography or interface elements.
