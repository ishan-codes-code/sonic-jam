// Synced-line text opacities over the immersive player backdrop.
//
// At 26sp bold the lines are WCAG AA Large Text (3.0:1 minimum), not normal
// text. Against the worst-case hero backdrop (pure-white artwork over the
// brightest wash top, 0.55 overlay) the pure minimum is 0.574; 0.59 is the
// sweep-pinned value with a small compositing margin, so inactive lines
// read clearly dimmer than the full-white active line. Verified by the
// suite next to this file, which sweeps every base through the
// playerGradient helpers.

export const LYRICS_ACTIVE_OPACITY = 1;
export const LYRICS_INACTIVE_OPACITY = 0.59;
