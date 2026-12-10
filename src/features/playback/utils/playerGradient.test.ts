// --------------------------------------------------------------------------
// Tests for the player gradient math: every stop of every swept palette,
// alpha-composited over black, keeps white text at 4.5:1 or better. The
// sweep covers hostile inputs (white, saturated primaries) that force the
// builder's darken clamp, plus blending endpoints and the tint guard.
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
  glowTintFor,
  type PlayerPaletteInput,
} from './playerGradient';

const MIN_CONTRAST = 4.5;

const SWEEP: { name: string; palette: PlayerPaletteInput }[] = [
  { name: 'white artwork', palette: { primary: '#ffffff', secondary: '#ffffff' } },
  { name: 'very bright artwork', palette: { primary: '#f5f5f5', secondary: '#e0e0e0' } },
  { name: 'near-greyscale', palette: { primary: '#808080', secondary: '#909090' } },
  { name: 'pure black', palette: { primary: '#000000', secondary: '#000000' } },
  { name: 'saturated yellow', palette: { primary: '#ffff00', secondary: '#ffea00' } },
  { name: 'saturated cyan', palette: { primary: '#00ffff', secondary: '#00e5ff' } },
  { name: 'saturated red', palette: { primary: '#ff0000', secondary: '#ff5252' } },
  { name: 'typical dark palette', palette: { primary: '#3a5f8a', secondary: '#4a6f9a' } },
  { name: 'no-colors fallback', palette: null },
];

describe('buildPlayerGradient', () => {
  for (const { name, palette } of SWEEP) {
    test(`${name}: every composited stop keeps white text at 4.5:1`, () => {
      const gradient = buildPlayerGradient(palette);
      assert.equal(gradient.colors.length, 3);
      assert.deepEqual(gradient.locations, [0, 0.5, 1]);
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

  test('hostile palettes are clamped, not passed through', () => {
    const gradient = buildPlayerGradient({
      primary: '#ffffff',
      secondary: '#ffffff',
    });
    // The strong top stop cannot survive as white: 0.85 alpha over black
    // would composite to ~#d9d9d9 (1.4:1), so the builder must darken it.
    assert.ok(
      tinycolor(gradient.colors[0]).toHexString() !== '#ffffff',
      `top stop ${gradient.colors[0]} was clamped off white`,
    );
    // The soft mid stop needs no clamp: white at 0.45 alpha already
    // composites to ~#737373 (4.7:1) over black.
    assert.equal(
      tinycolor(gradient.colors[1]).toHexString(),
      '#ffffff',
    );
  });

  test('malformed palette input falls back instead of throwing', () => {
    const gradient = buildPlayerGradient({
      primary: 'not-a-color',
      secondary: '',
    });
    for (const stop of gradient.colors) {
      const ratio = tinycolor.readability(
        '#FFFFFF',
        compositeBuiltStop(stop),
      );
      assert.ok(ratio >= MIN_CONTRAST);
    }
  });
});

describe('blendPlayerGradients', () => {
  const from = buildPlayerGradient({
    primary: '#ff0000',
    secondary: '#00ff00',
  });
  const to = buildPlayerGradient({
    primary: '#0000ff',
    secondary: '#ffff00',
  });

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

describe('controlTintFor', () => {
  test('readable tints keep their hue, dark ones fall back to white', () => {
    const tinted = controlTintFor({
      primary: '#3a5f8a',
      secondary: '#9fc3e8',
    });
    assert.notEqual(tinted, '#FFFFFF');
    assert.ok(tinycolor(tinted).isValid());

    const fallback = controlTintFor({
      primary: '#101010',
      secondary: '#101010',
    });
    assert.equal(fallback, '#FFFFFF');
  });

  test('null palette falls back to white', () => {
    assert.equal(controlTintFor(null), '#FFFFFF');
  });
});

describe('blendTints', () => {
  test('endpoints reproduce their inputs, midpoint mixes', () => {
    assert.equal(blendTints('#ff0000', '#0000ff', 0), '#ff0000');
    assert.equal(blendTints('#ff0000', '#0000ff', 1), '#0000ff');
    assert.equal(blendTints('#ff0000', '#0000ff', 0.5), '#800080');
  });
});

describe('glowTintFor', () => {
  test('returns a valid lifted hex for palettes and null', () => {
    for (const palette of [
      { primary: '#3a5f8a', secondary: '#4a6f9a' },
      null,
    ] as PlayerPaletteInput[]) {
      const tint = glowTintFor(palette);
      assert.ok(tinycolor(tint).isValid());
      assert.match(tint, /^#[0-9a-f]{6}$/);
    }
  });
});
