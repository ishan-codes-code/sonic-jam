// --------------------------------------------------------------------------
// Tests for the pure queue-drawer helpers the drawer runs (live-queue row
// lookup by song identity, stable row keys, adding-more footer visibility).
//
// Run (no test runner in this repo; uses the installed tsc + node's runner):
//   npx tsc src/features/playback/utils/queueDrawerHelpers.test.ts \
//     --outDir /tmp/sonic-test-build --rootDir . \
//     --module commonjs --target es2022 --moduleResolution node \
//     --esModuleInterop --skipLibCheck
//   node --test /tmp/sonic-test-build/src/features/playback/utils/queueDrawerHelpers.test.js
//
// These files are never imported by app code, so Metro never bundles them.
// --------------------------------------------------------------------------

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRowKey,
  findRowIndexAfterActive,
  getDrawerItemId,
  getOccurrenceInList,
  getUpcomingRowKey,
  shouldShowAddingMore,
} from './queueDrawerHelpers';

describe('getDrawerItemId', () => {
  test('prefers mediaId, then song id, then title', () => {
    assert.equal(
      getDrawerItemId({ mediaId: 'm', song: { id: 's' }, title: 't' }),
      'm',
    );
    assert.equal(getDrawerItemId({ song: { id: 's' }, title: 't' }), 's');
    assert.equal(getDrawerItemId({ title: 't' }), 't');
    assert.equal(getDrawerItemId({}), '');
  });
});

describe('getOccurrenceInList', () => {
  const item = (mediaId: string) => ({ mediaId });

  test('counts 1-based occurrences within the list head', () => {
    const items = [item('a'), item('b'), item('a')];
    assert.equal(getOccurrenceInList(items, 0), 1);
    assert.equal(getOccurrenceInList(items, 1), 1);
    assert.equal(getOccurrenceInList(items, 2), 2);
  });

  test('returns 0 for out-of-range indices', () => {
    const items = [item('a')];
    assert.equal(getOccurrenceInList(items, -1), 0);
    assert.equal(getOccurrenceInList(items, 1), 0);
    assert.equal(getOccurrenceInList([], 0), 0);
  });
});

describe('buildRowKey and getUpcomingRowKey', () => {
  const item = (mediaId: string) => ({ mediaId });

  test('keys are mediaId plus occurrence, not list index', () => {
    assert.equal(buildRowKey('song-a', 1), 'song-a::1');
    assert.equal(buildRowKey('song-a', 2), 'song-a::2');

    const upcoming = [item('a'), item('b'), item('a')];
    assert.equal(getUpcomingRowKey(upcoming, 0), 'a::1');
    assert.equal(getUpcomingRowKey(upcoming, 1), 'b::1');
    assert.equal(getUpcomingRowKey(upcoming, 2), 'a::2');
  });

  test('unique songs keep their keys when the head shifts', () => {
    // Active advances past the first upcoming row: the rest keep order, so
    // occurrence-1 keys are unchanged where index-based keys would all move.
    const before = [item('a'), item('b'), item('c')];
    const after = [item('b'), item('c')];
    assert.equal(getUpcomingRowKey(before, 1), 'b::1');
    assert.equal(getUpcomingRowKey(after, 0), 'b::1');
    assert.equal(getUpcomingRowKey(before, 2), 'c::1');
    assert.equal(getUpcomingRowKey(after, 1), 'c::1');
  });
});

describe('findRowIndexAfterActive', () => {
  const item = (mediaId?: string | null) => ({ mediaId });

  test('finds the song strictly after the active item', () => {
    const queue = [item('a'), item('b'), item('c')];
    assert.equal(findRowIndexAfterActive(queue, 0, 'b', 1), 1);
    assert.equal(findRowIndexAfterActive(queue, 0, 'c', 1), 2);
    // The active item itself never matches, nor anything before it.
    assert.equal(findRowIndexAfterActive(queue, 1, 'a', 1), -1);
    assert.equal(findRowIndexAfterActive(queue, 1, 'b', 1), -1);
  });

  test('matches the row’s occurrence among duplicates', () => {
    const queue = [item('x'), item('a'), item('b'), item('a')];
    assert.equal(findRowIndexAfterActive(queue, 0, 'a', 1), 1);
    assert.equal(findRowIndexAfterActive(queue, 0, 'a', 2), 3);
    assert.equal(findRowIndexAfterActive(queue, 0, 'a', 3), -1);
    // A removed first duplicate drops the second occurrence: gone, refresh.
    const trimmed = [item('x'), item('b'), item('a')];
    assert.equal(findRowIndexAfterActive(trimmed, 0, 'a', 2), -1);
    assert.equal(findRowIndexAfterActive(trimmed, 0, 'a', 1), 2);
  });

  test('returns -1 when the song is gone', () => {
    const queue = [item('a'), item('b')];
    assert.equal(findRowIndexAfterActive(queue, 0, 'gone', 1), -1);
    assert.equal(findRowIndexAfterActive(queue, 1, 'b', 1), -1);
    assert.equal(findRowIndexAfterActive([], 0, 'a', 1), -1);
  });

  test('searches from the head when nothing is active', () => {
    const queue = [item('a'), item('b')];
    assert.equal(findRowIndexAfterActive(queue, null, 'a', 1), 0);
    assert.equal(findRowIndexAfterActive(queue, undefined, 'b', 1), 1);
  });

  test('rejects invalid occurrences', () => {
    const queue = [item('a')];
    assert.equal(findRowIndexAfterActive(queue, null, 'a', 0), -1);
    assert.equal(findRowIndexAfterActive(queue, null, 'a', -1), -1);
  });
});

describe('shouldShowAddingMore', () => {
  const track = (status: string) => ({ status });

  test('shows in radio mode while upcoming is short and work remains', () => {
    assert.equal(
      shouldShowAddingMore({
        queueType: 'radio',
        upcomingCount: 0,
        smartTracks: [track('resolving')],
      }),
      true,
    );
    assert.equal(
      shouldShowAddingMore({
        queueType: 'radio',
        upcomingCount: 6,
        smartTracks: [track('failed'), track('ready')],
      }),
      true,
    );
    assert.equal(
      shouldShowAddingMore({
        queueType: 'radio',
        upcomingCount: 3,
        smartTracks: [track('enriching'), track('failed')],
      }),
      true,
    );
  });

  test('hides outside radio mode', () => {
    for (const queueType of ['manual', 'playlist', '']) {
      assert.equal(
        shouldShowAddingMore({
          queueType,
          upcomingCount: 0,
          smartTracks: [track('resolving')],
        }),
        false,
      );
    }
  });

  test('hides once 7 songs are upcoming, pending work or not', () => {
    // Pending tracks alone must not keep the line on.
    assert.equal(
      shouldShowAddingMore({
        queueType: 'radio',
        upcomingCount: 7,
        smartTracks: [track('enriching'), track('resolving')],
      }),
      false,
    );
    assert.equal(
      shouldShowAddingMore({
        queueType: 'radio',
        upcomingCount: 12,
        smartTracks: [track('ready')],
      }),
      false,
    );
  });

  test('hides when no non-failed tracks remain', () => {
    assert.equal(
      shouldShowAddingMore({
        queueType: 'radio',
        upcomingCount: 2,
        smartTracks: [track('failed'), track('failed')],
      }),
      false,
    );
    assert.equal(
      shouldShowAddingMore({
        queueType: 'radio',
        upcomingCount: 0,
        smartTracks: [],
      }),
      false,
    );
  });
});
