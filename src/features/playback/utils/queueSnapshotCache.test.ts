// --------------------------------------------------------------------------
// Tests for the queue snapshot cache: the drawer seeds first paint from the
// last-known native queue and reconciles on mount; session end clears it so
// a new login never sees the previous session's queue.
//
// Run (no test runner in this repo; uses the installed tsc + node's runner):
//   npx tsc src/features/playback/utils/queueSnapshotCache.test.ts \
//     --outDir /tmp/sonic-test-build --rootDir . \
//     --module commonjs --target es2022 --moduleResolution node \
//     --resolveJsonModule --esModuleInterop --skipLibCheck
//   node --test /tmp/sonic-test-build/src/features/playback/utils/queueSnapshotCache.test.js
//
// These files are never imported by app code, so Metro never bundles them.
// --------------------------------------------------------------------------

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearCachedQueueSnapshot,
  getCachedQueueSnapshot,
  setCachedQueueSnapshot,
} from './queueSnapshotCache';

const SNAP_A = {
  queue: [{ mediaId: 'a' }, { mediaId: 'b' }],
  activeIndex: 1,
};
const SNAP_B = { queue: [{ mediaId: 'c' }], activeIndex: 0 };

describe('queueSnapshotCache', () => {
  test('starts empty', () => {
    clearCachedQueueSnapshot();
    assert.equal(getCachedQueueSnapshot(), null);
  });

  test('round-trips the last snapshot set', () => {
    clearCachedQueueSnapshot();
    setCachedQueueSnapshot(SNAP_A);
    assert.deepEqual(getCachedQueueSnapshot(), SNAP_A);
  });

  test('a newer snapshot overwrites the old one', () => {
    clearCachedQueueSnapshot();
    setCachedQueueSnapshot(SNAP_A);
    setCachedQueueSnapshot(SNAP_B);
    assert.deepEqual(getCachedQueueSnapshot(), SNAP_B);
  });

  test('clear empties the cache (session end)', () => {
    setCachedQueueSnapshot(SNAP_A);
    clearCachedQueueSnapshot();
    assert.equal(getCachedQueueSnapshot(), null);
  });
});
