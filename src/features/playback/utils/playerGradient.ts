// --------------------------------------------------------------------------
// Pure player-gradient math: raw vibrant color → Spotify-style wash stops,
// crossfade blending, and control tinting. No React Native imports — only
// tinycolor2 — so the node:test suite next to it executes the EXACT
// functions the player runs.
//
// The wash derives from the RAW vibrant base (not the darkened service
// primary, which muddies): saturated hues keep their hue with boosted
// saturation in a mid-dark lightness band, near-greys stay neutral.
// Readability is non-negotiable: every stop is alpha composited over black
// and checked against white text at 4.5:1, and any stop that fails is
// darkened (hue and saturation preserved) until it passes.
// --------------------------------------------------------------------------

import tinycolor from "tinycolor2";

/** What the builder needs — the raw vibrant color. Callers pass the full
 *  palette through; only `base` feeds the wash now that the darkened
 *  primary/secondary no longer drive any output. */
export type PlayerPaletteInput = {
  base: string;
} | null;

export type PlayerGradient = {
  /** Per-stop colors with alpha baked in (8-digit hex), top to bottom. */
  colors: [string, string, string];
  locations: [number, number, number];
};

/** Pre-clamp HSL derivation of the wash, so tests can pin richness
 *  separately from the contrast guarantee. */
export type WashStops = {
  top: string;
  mid: string;
};

// Design: near-full-alpha primary wash up top reaching past halfway, an
// analogous mid-tone for depth, and an opaque black base so the controls
// zone is always near-black.
const TOP_ALPHA = 0xeb; // 0.92
const MID_ALPHA = 0x73; // 0.45
const LOCATIONS: [number, number, number] = [0, 0.55, 1];
const MIN_CONTRAST = 4.5;

// Wash band: saturated hues land here; dark inputs rise to the floor and
// light inputs are pulled to the ceiling.
const BAND_LO = 0.28;
const BAND_HI = 0.38;
const SAT_LO = 0.5;
const SAT_HI = 0.8;
// Below this input saturation the wash stays neutral instead of tinting.
const GREY_THRESHOLD = 0.12;
// Analogous mid-tone hue shift, in degrees.
const MID_HUE_SHIFT = 18;

// No-colors fallback: same dark neutral the extraction service falls back to.
const FALLBACK_BASE = "#121212";

function toHexByte(value: number): string {
  return Math.round(value).toString(16).padStart(2, "0");
}

function sanitize(color: unknown): string {
  return typeof color === "string" && tinycolor(color.trim()).isValid()
    ? color.trim()
    : FALLBACK_BASE;
}

/**
 * Derive the wash stops from a raw vibrant color in HSL. Saturated inputs
 * keep their hue with saturation boosted into [0.5, 0.8] and lightness
 * banded to [0.28, 0.38]; near-greys keep zero saturation; the mid stop
 * shifts the hue +18° for depth at the same saturation and lightness.
 */
export function deriveWash(base: string): WashStops {
  const { h, s, l } = tinycolor(sanitize(base)).toHsl();
  const saturation = s < GREY_THRESHOLD ? 0 : Math.min(SAT_HI, Math.max(SAT_LO, s));
  const lightness = Math.min(BAND_HI, Math.max(BAND_LO, l));
  return {
    top: tinycolor({ h, s: saturation, l: lightness }).toHexString(),
    mid: tinycolor({
      h: (h + MID_HUE_SHIFT) % 360,
      s: saturation,
      l: lightness,
    }).toHexString(),
  };
}

/**
 * Composite a built (alpha-baked) stop over black — what white text
 * actually sits on. Used by the tint guard and the contrast sweep.
 */
export function compositeBuiltStop(stop: string): string {
  const { r, g, b, a } = tinycolor(stop).toRgb();
  return tinycolor({
    r: Math.round(r * a),
    g: Math.round(g * a),
    b: Math.round(b * a),
  }).toHexString();
}

/**
 * Darken a stop color until white text over its black-composite reaches
 * 4.5:1. Returns the darkened color (alpha applied separately), so the
 * rendered composite is exactly the checked one. Hue and saturation are
 * preserved — clamped stops go deep, never muddy. Terminates: the composite
 * of black at any alpha is black (21:1).
 */
function clampStop(color: string, alphaByte: number): string {
  let current = tinycolor(color);
  for (let i = 0; i < 25; i++) {
    const { r, g, b } = current.toRgb();
    const a = alphaByte / 255;
    const composite = tinycolor({
      r: Math.round(r * a),
      g: Math.round(g * a),
      b: Math.round(b * a),
    }).toHexString();
    if (tinycolor.readability("#FFFFFF", composite) >= MIN_CONTRAST) {
      return current.toHexString();
    }
    current = current.darken(4);
  }
  return "#000000";
}

export function buildPlayerGradient(
  palette: PlayerPaletteInput,
): PlayerGradient {
  const wash = deriveWash(palette?.base ?? FALLBACK_BASE);
  const top = clampStop(wash.top, TOP_ALPHA) + toHexByte(TOP_ALPHA);
  const mid = clampStop(wash.mid, MID_ALPHA) + toHexByte(MID_ALPHA);
  // 8-digit throughout so crossfade blends round-trip exactly.
  return { colors: [top, mid, "#000000ff"], locations: LOCATIONS };
}

/**
 * Mix two built gradients stop-by-stop at t (0 → from, 1 → to). Used when a
 * new palette lands mid-crossfade so the fade continues from exactly what's
 * on screen. Locations are design constants shared by every gradient.
 */
export function blendPlayerGradients(
  from: PlayerGradient,
  to: PlayerGradient,
  t: number,
): PlayerGradient {
  const clamped = Math.min(1, Math.max(0, t));
  const mix = (a: string, b: string): string =>
    tinycolor.mix(a, b, clamped * 100).toHex8String();
  return {
    colors: [
      mix(from.colors[0], to.colors[0]),
      mix(from.colors[1], to.colors[1]),
      mix(from.colors[2], to.colors[2]),
    ],
    locations: LOCATIONS,
  };
}

/** Contrast guard: keep the tint only if it reads against the backdrop. */
export function guardControlTint(tint: string, backdrop: string): string {
  return tinycolor.readability(tint, backdrop) >= MIN_CONTRAST
    ? tinycolor(tint).toHexString()
    : "#FFFFFF";
}

/**
 * Light accent tint for the seek bar and active toggles, in the base hue
 * family and guarded against the mid-stop composite — the brightest the
 * backdrop gets anywhere near the controls — falling back to white.
 */
export function controlTintFor(palette: PlayerPaletteInput): string {
  const gradient = buildPlayerGradient(palette);
  const backdrop = compositeBuiltStop(gradient.colors[1]);
  const { h, s } = tinycolor(sanitize(palette?.base)).toHsl();
  const tint = tinycolor({
    h,
    s: s < GREY_THRESHOLD ? 0 : Math.min(0.6, Math.max(0.25, s)),
    l: 0.8,
  }).toHexString();
  return guardControlTint(tint, backdrop);
}

/** Soft palette tint for the artwork glow, in the base hue family. */
export function glowTintFor(palette: PlayerPaletteInput): string {
  const { h, s } = tinycolor(sanitize(palette?.base)).toHsl();
  return tinycolor({
    h,
    s: s < GREY_THRESHOLD ? 0 : Math.min(0.65, Math.max(0.3, s)),
    l: 0.55,
  }).toHexString();
}

/**
 * Mix two glow tints at t (0 → from, 1 → to): the single-color version of
 * blendPlayerGradients, so a mid-fade palette retrigger continues the glow
 * crossfade from exactly what's on screen.
 */
export function blendTints(from: string, to: string, t: number): string {
  const clamped = Math.min(1, Math.max(0, t));
  return tinycolor.mix(from, to, clamped * 100).toHexString();
}
