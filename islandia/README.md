# Islàndia

The public page is https://gilabert.enterprises/islandia/. Links to the old /viatge/ address redirect here.

Several folds of green light appear over 3.35 seconds. The first shooting star crosses 4.5 seconds after opening. Later crossings vary in angle, speed and brightness, with 4–10 seconds between them. The sky has roughly one star per 420 square CSS pixels, with 360 to 5,200 stars.

The countdown sits at the bottom center, above the safe area. The type is 16 px on desktop and 14 px on phones, with less space below it on phones. It targets 29 December 2026 at 08:00 in Barcelona (07:00 UTC).

The digits fade in place until 80 ms before the first tick, which falls on the first whole second after 1.5 seconds of page time. The opening shows the value due just before that tick. Two persistent layers in each fixed-width Futura Medium digit slot blur in and out as a damped spring moves them vertically. Changes start from the right, 60 ms apart. Reduced motion skips the reveal and shows the current value immediately.

## Interaction

Drag the mouse or a finger to draw an aurora. The tip follows your hand. Earlier folds ease into the slow drift of the surrounding sky. You can pause and turn back without tugging the light you have already drawn. Hold still for a moment to see the light move behind your fingertip. Cross a bright fold and a little of its light follows the next bend. Try turning back into dark sky or crossing a curtain you drew a moment ago.

When you lift, the last few rays join the drift already in progress. The edge breaks up in patches as nearby folds pick up its light. The last glow fades within 18 seconds of release.

Move the pointer to brighten existing strands. Tap or click a lit area to send light through the strands already there, including those you drew. Tap dark sky to grow a new curtain. A tap allows 12 CSS pixels of movement. Six taps can be active at once, each for up to ten seconds. The original auroras continue to move on their own. The stars and meteors keep their own timing.

Focus the sky to use the arrow keys. Press and release Enter to tap, or hold it while using the arrows to draw. Space pauses or resumes the sky. Pausing freezes existing curtains and prevents new ones. Local brightening still works.

## Rendering

- One full-screen triangle renders the sky. A single point draw renders the starfield. Each active meteor reuses the same 192 points in the static star buffer.
- The main aurora folds back on itself in three branches. The banks on either side roll at their own pace. Every fold, tap and stroke contributes density to the same magnetic field. The shader calculates colour and fine rays once per pixel after combining those contributions. The fine structure softens as the light thins out. The airglow and the lower folds taper independently and continue beyond the visible edge.
- Both WebGL shader stages use the same projection into the aurora’s magnetic field. The vertex shader projects the current contact and two smoothed samples of its recent path. The fragment shader uses strand density to control the response. Hovering leaves the sky’s geometry alone.
- The renderer resamples a drag by distance and fits one smooth curve to at most 960 segments. For the first 150 ms, each segment can use later contacts to round a bend. Weighting by distance and time keeps a change of direction from shifting the established curve. The fit compensates for the lack of samples ahead of the tip. The taper added on release leaves earlier points in place. Each segment has its own age. Segments in a stroke share a release time and phase.
- A second version of the sky shader samples only new contact points. It includes the ambient folds, tap curtains and earlier drawings. The current stroke, pointer response, sky background and stars are excluded. The GPU stores brightness, colour balance, distance and elapsed time in a 64 × 16 texture. The tapered ends never sample the sky.
- The vertex shader looks back up to 48 contacts along the same stroke. A bright crest travels forward, followed by a softer veil. Path length and time both limit the reach, so even a quick turn or a pause preserves the order of the gesture. If vertex texture sampling or this framebuffer is unavailable, drawing still works without the travelling crest.
- Each segment gradually joins the current as the pointer moves past it. The path records how far the hand has moved and when it covered that distance. This keeps the tip anchored through a pause. Lifting frees the remaining tip without changing the motion of the earlier rays.
- The vertex shader tracks the same point on nearby folds at two moments in time, then blends their movement across the drawing. The drift starts gradually and the sampled time span stays bounded through a long hold. A single slow swell shapes the edge. Finer variations mostly affect brightness and ray height. Bright patches travel through the upper rays with the same current as the ambient sky.
- The shader also samples the six ambient folds to estimate how much light surrounds each segment. Where the folds overlap, the new rim dissolves sooner and the existing strands brighten.
- Each point along a stroke contributes one continuous plume to a four-channel texture. The channels describe the bright edge, body, high rays and energy available to nearby folds. The last channel spreads over a wider area and fades more slowly. When a stroke crosses another, their shared density softens the edge. A new stroke samples earlier ones before contributing to the same texture.
- The texture is 512 × 320 on desktop and 384 × 320 on touch devices. Where WebGL supports linear filtering and rendering into a half-float texture, the renderer accumulates faint contributions at that precision. It falls back to an 8-bit texture when either extension or the framebuffer is unavailable. Idle frames skip the field and contact passes. If both texture formats fail, the ambient sky, hover and tap still work.
- After drawing the auroras and before adding stars, the renderer copies a 2 × 2 patch under each tap into a 12 × 2 texture. The sky shader checks its green light without reading pixels back to the CPU. A tap in light briefly increases emission in nearby strands. In dark sky it anchors a new curtain whose ends spread and fade at different speeds.
- The shader spreads the luminous edge where projection compresses a steep fold. It also softens the brightest part of that edge on narrow screens.
- The aurora has a budget of 950,000 pixels on desktop and 520,000 on touch devices. At higher display resolutions a separate texture holds the current sky. After scaling it to the screen, the renderer draws pinpoints directly at device resolution, up to 3× and 8.4 million pixels on desktop or 4.25 million on touch devices. Under sustained load, only the aurora resolution drops. Matching resolutions skip the texture pass. If the sky framebuffer is unavailable, both layers use the lower resolution.
- When the sky needs enlarging, the shader stores the brightness lost in rounding in the texture’s alpha channel. The display pass interpolates that correction with the colour and restores it before drawing the stars. Both rendering paths stagger the final rounding of red, green and blue by a fraction of a colour step. The pattern stays fixed in display pixels as the light moves.
- A centered viewport keeps the composition and touch coordinates aligned. The canvas extends into the side insets and the document margins above and below the viewport so Safari can show the sky behind its translucent bars.
- Rendering is capped near 60 fps, suspends when hidden/offscreen, and restores WebGL resources after context loss.
- Reduced motion skips the opening, shooting stars and tap curtains. The ambient sky drifts more slowly. Dragging draws a dimmer curtain in place, with no animated growth. It fades within five seconds.
- If WebGL is unavailable, a still of the shader fills the viewport.

Run `node islandia/verify.cjs` for scheduling, gestures, motion during a drag, tip alignment, steady turns after a hold, continuity at release, fade timing, stroke isolation, contact history, tap sampling, stroke texture fallbacks, rendering budgets and resource checks. These use a strict mock GL context. Check the actual page in a browser to verify rendering on the GPU.

## Every visual update

Keep this route and update the existing page. Render the 1200 × 630 sharing image at the end of the opening (u_time = 12, u_intro = 1, u_touch.z = 0, no active seeds, drawn strokes or meteor). Use the first 12 characters of the SHA-256 hash of sky.js for `og-islandia-<shader-hash>.jpg` and `sky.js?v=<shader-hash>`. Update all three sharing metadata URLs and the CSS fallback. Commit the source, image and metadata together.

The sharing image contains only the shader, with no typography or interface elements.
