// Synced-line text opacities over the immersive player backdrop.
//
// The 0.55 spec value does NOT hold 4.5:1 against the worst-case hero
// backdrop (pure-white artwork over the brightest wash top, 0.55 overlay):
// it reads 2.9:1. 0.85 is the minimum passing value — verified by the suite
// next to this file, which sweeps every base through the playerGradient
// helpers. Active lines stay full white.

export const LYRICS_ACTIVE_OPACITY = 1;
export const LYRICS_INACTIVE_OPACITY = 0.85;
