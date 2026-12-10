// --------------------------------------------------------------------------
// Pure player-gradient math: palette → gradient stops, crossfade blending,
// and control tinting. No React Native imports — only tinycolor2 — so the
// node:test suite next to it executes the EXACT functions the player runs.
//
// Readability is non-negotiable: every stop the builder emits is alpha
// composited over black and checked against white text at 4.5:1, and any
// stop that fails is darkened until it passes (black always passes, so the
// clamp always terminates).
// --------------------------------------------------------------------------

import tinycolor from "tinycolor2";

/** What the builder needs — a subset of ArtworkColors (kept local so this
 *  module never imports the RN-dependent color service). */
export type PlayerPaletteInput = {
  primary: string;
  secondary: string;
} | null;

export type PlayerGradient = {
  /** Per-stop colors with alpha baked in (8-digit hex), top to bottom. */
  colors: [string, string, string];
  locations: [number, number, number];
};

// Design: a strong primary wash up top, a soft secondary mid-tone, and an
// opaque black base so the controls zone is always near-black.
const TOP_ALPHA = 0xd9; // 0.85
const MID_ALPHA = 0x73; // 0.45
const LOCATIONS: [number, number, number] = [0, 0.5, 1];
const MIN_CONTRAST = 4.5;

// No-colors fallback: same dark neutral the extraction service falls back to.
const FALLBACK_PRIMARY = "#121212";
const FALLBACK_SECONDARY = "#2b2b2b";

function toHexByte(value: number): string {
  return Math.round(value).toString(16).padStart(2, "0");
}

function sanitize(color: unknown, fallback: string): string {
  return typeof color === "string" && tinycolor(color.trim()).isValid()
    ? color.trim()
    : fallback;
}

/** Alpha-composite a stop color over the black gradient base. */
function compositeOverBlack(color: string, alphaByte: number): string {
  const rgb = tinycolor(color).toRgb();
  const a = alphaByte / 255;
  return tinycolor({
    r: Math.round(rgb.r * a),
    g: Math.round(rgb.g * a),
    b: Math.round(rgb.b * a),
  }).toHexString();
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
 * rendered composite is exactly the checked one. Terminates: the composite
 * of black at any alpha is black (21:1).
 */
function clampStop(color: string, alphaByte: number): string {
  let current = tinycolor(color);
  for (let i = 0; i < 25; i++) {
    const composite = compositeOverBlack(current.toHexString(), alphaByte);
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
  const primary = sanitize(palette?.primary, FALLBACK_PRIMARY);
  const secondary = sanitize(palette?.secondary, FALLBACK_SECONDARY);
  const top = clampStop(primary, TOP_ALPHA) + toHexByte(TOP_ALPHA);
  const mid = clampStop(secondary, MID_ALPHA) + toHexByte(MID_ALPHA);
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
    tinycolor.mix(a, b, clamped * 100).toHex8String() as string;
  return {
    colors: [
      mix(from.colors[0], to.colors[0]),
      mix(from.colors[1], to.colors[1]),
      mix(from.colors[2], to.colors[2]),
    ],
    locations: LOCATIONS,
  };
}

/**
 * Light accent tint for the seek bar and active toggles, derived from the
 * palette's secondary. Guarded against the mid-stop composite — the brightest
 * the backdrop gets anywhere near the controls — falling back to white.
 */
export function controlTintFor(palette: PlayerPaletteInput): string {
  const gradient = buildPlayerGradient(palette);
  const backdrop = compositeBuiltStop(gradient.colors[1]);
  const secondary = sanitize(palette?.secondary, FALLBACK_SECONDARY);
  const tint = tinycolor(secondary).lighten(18).toHexString();
  return tinycolor.readability(tint, backdrop) >= MIN_CONTRAST
    ? tint
    : "#FFFFFF";
}

/** Soft palette tint for the artwork glow. Kept modest: a lifted secondary. */
export function glowTintFor(palette: PlayerPaletteInput): string {
  const secondary = sanitize(palette?.secondary, FALLBACK_SECONDARY);
  return tinycolor(secondary).lighten(20).toHexString();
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
