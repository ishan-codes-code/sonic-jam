// --------------------------------------------------------------------------
// Tests for getSkipNextState: the exact next-disabled rule (real next item,
// repeat modes, radio refill states, empty queue).
//
// Run (no test runner in this repo; uses the installed tsc + node's runner):
//   npx tsc src/features/playback/utils/skipAvailability.test.ts \
//     --outDir /tmp/sonic-test-build --rootDir . \
//     --module commonjs --target es2022 --moduleResolution node \
//     --esModuleInterop --skipLibCheck
//   node --test /tmp/sonic-test-build/src/features/playback/utils/skipAvailability.test.js
//
// These files are never imported by app code, so Metro never bundles them.
// --------------------------------------------------------------------------

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { getSkipNextState } from './skipAvailability';

const base = {
  queueLength: 5,
  repeatMode: 'off',
  queueType: 'manual',
  smartTracks: [],
} as const;

describe('getSkipNextState', () => {
  test('mid-queue is enabled', () => {
    assert.equal(
      getSkipNextState({ ...base, activeIndex: 1 }),
      'enabled',
    );
  });

  test('end of queue with repeat off and no radio is disabled', () => {
    assert.equal(
      getSkipNextState({ ...base, activeIndex: 4 }),
      'disabled',
    );
  });

  test('any repeat mode keeps the end alive', () => {
    for (const repeatMode of ['queue', 'track', 'once'] as const) {
      assert.equal(
        getSkipNextState({ ...base, activeIndex: 4, repeatMode }),
        'enabled',
      );
    }
  });

  test('radio refill in flight shows loading at the end', () => {
    assert.equal(
      getSkipNextState({
        ...base,
        activeIndex: 4,
        queueType: 'radio',
        smartTracks: [{ status: 'resolving' }, { status: 'failed' }],
      }),
      'loading',
    );
    assert.equal(
      getSkipNextState({
        ...base,
        activeIndex: 4,
        queueType: 'radio',
        smartTracks: [{ status: 'enriching' }],
      }),
      'loading',
    );
  });

  test('radio with only resolved tracks awaiting append is enabled', () => {
    assert.equal(
      getSkipNextState({
        ...base,
        activeIndex: 4,
        queueType: 'radio',
        smartTracks: [{ status: 'ready' }, { status: 'failed' }],
      }),
      'enabled',
    );
  });

  test('radio with failed-only or no tracks is disabled at the end', () => {
    assert.equal(
      getSkipNextState({
        ...base,
        activeIndex: 4,
        queueType: 'radio',
        smartTracks: [{ status: 'failed' }],
      }),
      'disabled',
    );
    assert.equal(
      getSkipNextState({
        ...base,
        activeIndex: 4,
        queueType: 'radio',
        smartTracks: [],
      }),
      'disabled',
    );
  });

  test('empty queue is disabled', () => {
    assert.equal(
      getSkipNextState({ ...base, queueLength: 0, activeIndex: null }),
      'disabled',
    );
  });

  test('null active index with items is treated as before-the-head', () => {
    assert.equal(
      getSkipNextState({ ...base, activeIndex: null }),
      'enabled',
    );
  });
});
