// --------------------------------------------------------------------------
// Tests for the player gradient math: every stop of every swept base color,
// alpha-composited over black, keeps white text at 4.5:1 or better; and the
// HSL derivation keeps saturated inputs rich (S >= 0.45, L in the wash
// band) while greys stay neutral (S <= 0.1).
//
// Run (no test runner in this repo; uses the installed tsc + node's runner).
// NODE_PATH is needed because this suite imports tinycolor2 and the /tmp
// build sits outside the workspace's node_modules lookup path:
//   npx tsc -p tsconfig.test.json --outDir /tmp/sonic-test-build
//   NODE_PATH=$PWD/node_modules node --test /tmp/sonic-test-build/src/features/playback/utils/playerGradient.test.js
//
// These files are never imported by app code, so Metro never bundles them.
// --------------------------------------------------------------------------

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import tinycolor from 'tinycolor2';
import {
  blendPlayerGradients,
  blendTints,
  buildPlayerGradient,
  compositeBuiltStop,
  controlTintFor,
  deriveWash,
  glowTintFor,
  guardControlTint,
  type PlayerPaletteInput,
} from './playerGradient';

const MIN_CONTRAST = 4.5;
const BAND_LO = 0.28;
const BAND_HI = 0.38;

const hsl = (h: number, s: number, l: number): string =>
  tinycolor({ h, s, l }).toHexString();

// Hues around the wheel (full saturation, mid lightness), a saturation
// range, a lightness range, greys, black, white, and the null fallback.
const SWEEP: { name: string; palette: PlayerPaletteInput }[] = [
  ...[0, 60, 120, 180, 240, 300].map((h) => ({
    name: `hue ${h}°`,
    palette: { base: hsl(h, 1, 0.5) },
  })),
  ...[0.05, 0.3, 0.7, 1].map((s) => ({
    name: `saturation ${s}`,
    palette: { base: hsl(210, s, 0.5) },
  })),
  ...[0.05, 0.3, 0.5, 0.95].map((l) => ({
    name: `lightness ${l}`,
    palette: { base: hsl(210, 0.7, l) },
  })),
  { name: 'mid grey', palette: { base: '#808080' } },
  { name: 'warm grey', palette: { base: '#8a8580' } },
  { name: 'pure black', palette: { base: '#000000' } },
  { name: 'pure white', palette: { base: '#ffffff' } },
  { name: 'no-colors fallback', palette: null },
];

describe('buildPlayerGradient', () => {
  for (const { name, palette } of SWEEP) {
    test(`${name}: every composited stop keeps white text at 4.5:1`, () => {
      const gradient = buildPlayerGradient(palette);
      assert.equal(gradient.colors.length, 3);
      assert.deepEqual(gradient.locations, [0, 0.55, 1]);
      for (const stop of gradient.colors) {
        assert.ok(tinycolor(stop).isValid(), `stop ${stop} parses`);
        const composite = compositeBuiltStop(stop);
        const ratio = tinycolor.readability('#FFFFFF', composite);
        assert.ok(
          ratio >= MIN_CONTRAST,
          `${name}: stop ${stop} composites to ${composite} (${ratio.toFixed(2)}:1)`,
        );
      }
    });
  }

  test('clamped stops stay colorful: saturated hues keep S >= 0.45', () => {
    for (const h of [0, 60, 120, 180, 240, 300]) {
      const gradient = buildPlayerGradient({ base: hsl(h, 1, 0.5) });
      const { s } = tinycolor(gradient.colors[0]).toHsl();
      assert.ok(
        s >= 0.45,
        `hue ${h}° top stop saturation ${s.toFixed(2)} stays rich`,
      );
    }
  });

  test('malformed base falls back instead of throwing', () => {
    const gradient = buildPlayerGradient({ base: 'not-a-color' });
    for (const stop of gradient.colors) {
      const ratio = tinycolor.readability(
        '#FFFFFF',
        compositeBuiltStop(stop),
      );
      assert.ok(ratio >= MIN_CONTRAST);
    }
  });
});

describe('deriveWash', () => {
  test('saturated inputs land in the wash band', () => {
    const cases = [
      ...[0, 60, 120, 180, 240, 300].map((h) => hsl(h, 1, 0.5)),
      hsl(210, 0.3, 0.5),
      hsl(210, 0.7, 0.05),
      hsl(210, 0.7, 0.95),
    ];
    for (const base of cases) {
      const { top, mid } = deriveWash(base);
      for (const [label, stop] of [
        ['top', top],
        ['mid', mid],
      ] as const) {
        const { s, l } = tinycolor(stop).toHsl();
        assert.ok(
          s >= 0.45,
          `${base} ${label} saturation ${s.toFixed(2)} >= 0.45`,
        );
        assert.ok(
          l >= BAND_LO - 0.005 && l <= BAND_HI + 0.005,
          `${base} ${label} lightness ${l.toFixed(3)} within [${BAND_LO}, ${BAND_HI}]`,
        );
      }
    }
  });

  test('mid stop shifts the hue ~+18° at the same richness', () => {
    const { top, mid } = deriveWash(hsl(200, 0.8, 0.5));
    const topHsl = tinycolor(top).toHsl();
    const midHsl = tinycolor(mid).toHsl();
    const shift = (midHsl.h - topHsl.h + 360) % 360;
    assert.ok(
      shift >= 15 && shift <= 21,
      `hue shift ${shift.toFixed(1)}° within 15–21°`,
    );
    assert.ok(Math.abs(midHsl.s - topHsl.s) < 0.02);
    assert.ok(Math.abs(midHsl.l - topHsl.l) < 0.01);
  });

  test('greys stay neutral', () => {
    for (const base of ['#808080', '#8a8580', '#000000', '#ffffff']) {
      const { top, mid } = deriveWash(base);
      for (const [label, stop] of [
        ['top', top],
        ['mid', mid],
      ] as const) {
        const { s } = tinycolor(stop).toHsl();
        assert.ok(
          s <= 0.1,
          `${base} ${label} saturation ${s.toFixed(3)} <= 0.1`,
        );
      }
    }
  });
});

describe('blendPlayerGradients', () => {
  const from = buildPlayerGradient({ base: '#ff0000' });
  const to = buildPlayerGradient({ base: '#0000ff' });

  test('endpoints reproduce their inputs', () => {
    assert.deepEqual(blendPlayerGradients(from, to, 0).colors, from.colors);
    assert.deepEqual(blendPlayerGradients(from, to, 1).colors, to.colors);
  });

  test('midpoint lands between the inputs', () => {
    const mid = blendPlayerGradients(from, to, 0.5);
    for (let i = 0; i < 3; i++) {
      const channel = (hex: string): number => tinycolor(hex).toRgb().r;
      const lo = Math.min(channel(from.colors[i]), channel(to.colors[i]));
      const hi = Math.max(channel(from.colors[i]), channel(to.colors[i]));
      const value = channel(mid.colors[i]);
      assert.ok(
        value >= lo - 1 && value <= hi + 1,
        `stop ${i} red ${value} within [${lo}, ${hi}]`,
      );
    }
  });
});

describe('blendTints', () => {
  test('endpoints reproduce their inputs, midpoint mixes', () => {
    assert.equal(blendTints('#ff0000', '#0000ff', 0), '#ff0000');
    assert.equal(blendTints('#ff0000', '#0000ff', 1), '#0000ff');
    assert.equal(blendTints('#ff0000', '#0000ff', 0.5), '#800080');
  });
});

describe('guardControlTint', () => {
  test('keeps readable tints, falls back to white', () => {
    assert.equal(guardControlTint('#e8c872', '#1a1a1a'), '#e8c872');
    assert.equal(guardControlTint('#333333', '#1a1a1a'), '#FFFFFF');
  });
});

describe('controlTintFor', () => {
  test('tints follow the base hue; greys and null stay neutral and readable', () => {
    const tinted = controlTintFor({ base: '#b03030' });
    const { h, s } = tinycolor(tinted).toHsl();
    assert.ok(s > 0.2, `tint ${tinted} keeps saturation`);
    // Hue stays in the red family (wrapping around 0°).
    assert.ok(h < 30 || h > 330, `tint ${tinted} keeps the base hue`);

    for (const palette of [{ base: '#808080' }, null] as PlayerPaletteInput[]) {
      const neutral = controlTintFor(palette);
      assert.ok(tinycolor(neutral).toHsl().s <= 0.1);
      const gradient = buildPlayerGradient(palette);
      const backdrop = compositeBuiltStop(gradient.colors[1]);
      assert.ok(tinycolor.readability(neutral, backdrop) >= MIN_CONTRAST);
    }
  });
});

describe('glowTintFor', () => {
  test('returns the base hue family, neutral for greys and null', () => {
    const tint = glowTintFor({ base: '#2255cc' });
    const { h, s } = tinycolor(tint).toHsl();
    assert.ok(h > 180 && h < 260, `glow ${tint} keeps the blue hue`);
    assert.ok(s > 0.2);

    for (const palette of [{ base: '#808080' }, null] as PlayerPaletteInput[]) {
      const neutral = glowTintFor(palette);
      assert.ok(tinycolor(neutral).isValid());
      assert.ok(tinycolor(neutral).toHsl().s <= 0.1);
    }
  });
});
