// --------------------------------------------------------------------------
// Tests for app-owned playlist shuffle planning: start order, toggle on/off,
// tap reshuffle, move planning, occurrence resolution, and play-order slot
// preservation for still-downloading tracks.
//
// Run (no test runner in this repo; uses the installed tsc + node's runner):
//   npx tsc -p tsconfig.test.json --outDir /tmp/sonic-test-build
//   node --test /tmp/sonic-test-build/src/features/playback/utils/playOrder.test.js
//
// These files are never imported by app code, so Metro never bundles them.
// --------------------------------------------------------------------------

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStartOrder,
  classifyPlayOrderItems,
  countEnqueuedBeforeInPlayOrder,
  countOccurrence,
  findNthOccurrence,
  firstReadyInPlayOrder,
  isManualSource,
  isPlaylistOrderValid,
  mirrorPlayOrder,
  planMoves,
  planTapReshuffle,
  planToggleOff,
  planToggleOn,
  randomStartIndex,
  resolvePlaylistIndices,
  shuffleArray,
  type PlayOrderItem,
  type PlayOrderMove,
} from './playOrder';

// Fisher-Yates with rand() === 0 always swaps with position 0 (deterministic);
// with rand() just under 1 it always picks j === i (identity).
const randZero = () => 0;
const randOne = () => 0.9999999;

/** Playlist song: live occurrence k of songId at playlist index. */
function pl(songId: string, occurrence: number, playlistIndex: number): PlayOrderItem {
  return { key: `${songId}::${occurrence}`, manual: false, playlistIndex };
}

/** Manual pick (playNext / addToQueue). */
function man(key: string): PlayOrderItem {
  return { key: `man-${key}`, manual: true, playlistIndex: null };
}

/**
 * Independent native-rule simulator: splice-remove + splice-insert at `to`
 * (final index on every platform), active index tracked through the move.
 * Returns the final key order and active index.
 */
function applyMoves(
  keys: readonly string[],
  activeIndex: number,
  moves: readonly PlayOrderMove[],
): { keys: string[]; activeIndex: number } {
  const simulated = [...keys];
  let active = activeIndex;
  for (const move of moves) {
    assert.ok(move.from >= 0 && move.from < simulated.length, 'from in bounds');
    assert.ok(move.to >= 0 && move.to < simulated.length, 'to in bounds');
    assert.notEqual(move.from, move.to, 'moves do work');
    assert.notEqual(move.from, active, 'never moves the active item');
    const [moved] = simulated.splice(move.from, 1);
    simulated.splice(move.to, 0, moved!);
    if (move.from < active) active--;
    if (move.to <= active) active++;
  }
  return { keys: simulated, activeIndex: active };
}

describe('randomStartIndex', () => {
  test('picks uniformly across the playlist', () => {
    assert.equal(randomStartIndex(4, () => 0), 0);
    assert.equal(randomStartIndex(4, () => 0.5), 2);
    assert.equal(randomStartIndex(4, () => 0.9999999), 3);
  });

  test('clamps a degenerate rand() === 1 and empty playlists', () => {
    assert.equal(randomStartIndex(4, () => 1), 3);
    assert.equal(randomStartIndex(0, () => 0.5), 0);
  });
});

describe('shuffleArray', () => {
  test('returns a permutation without touching the input', () => {
    const input = ['a', 'b', 'c', 'd'];
    const shuffled = shuffleArray(input, randZero);
    assert.deepEqual([...shuffled].sort(), ['a', 'b', 'c', 'd']);
    assert.deepEqual(input, ['a', 'b', 'c', 'd']);
  });

  test('is deterministic for a fixed rand', () => {
    assert.deepEqual(shuffleArray(['a', 'b', 'c', 'd'], randZero), [
      'b',
      'c',
      'd',
      'a',
    ]);
    assert.deepEqual(shuffleArray(['a', 'b', 'c'], randOne), ['a', 'b', 'c']);
  });
});

describe('buildStartOrder', () => {
  test('unshuffled starts keep playlist order', () => {
    assert.deepEqual(buildStartOrder(4, 0, false, randZero), [0, 1, 2, 3]);
    assert.deepEqual(buildStartOrder(4, 2, false, randZero), [0, 1, 2, 3]);
    assert.deepEqual(buildStartOrder(0, 0, false, randZero), []);
  });

  test('tapped song plays first, the rest follow shuffled', () => {
    // randZero shuffles [0,1,3] -> [1,3,0]: deterministic pin.
    assert.deepEqual(buildStartOrder(4, 2, true, randZero), [2, 1, 3, 0]);
    const order = buildStartOrder(5, 3, true, randOne);
    assert.equal(order[0], 3);
    assert.deepEqual([...order].sort((a, b) => a - b), [0, 1, 2, 3, 4]);
  });

  test('header Play with shuffle on starts on a random song', () => {
    const start = randomStartIndex(5, () => 0.5);
    const order = buildStartOrder(5, start, true, randOne);
    assert.equal(order[0], 2);
    assert.deepEqual([...order].sort((a, b) => a - b), [0, 1, 2, 3, 4]);
  });

  test('single-song playlist starts on its only song either way', () => {
    assert.deepEqual(buildStartOrder(1, 0, false, randZero), [0]);
    assert.deepEqual(buildStartOrder(1, 0, true, randZero), [0]);
  });
});

describe('firstReadyInPlayOrder', () => {
  test('scans play ranks, skipping the failed start rank', () => {
    const playOrder = [2, 0, 3, 1];
    assert.equal(firstReadyInPlayOrder(playOrder, [true, true, false, true]), 0);
    assert.equal(
      firstReadyInPlayOrder(playOrder, [false, false, false, true]),
      3,
    );
    assert.equal(
      firstReadyInPlayOrder(playOrder, [false, false, false, false]),
      -1,
    );
    // fromRank skips rank 0 (the failed tapped track).
    assert.equal(
      firstReadyInPlayOrder(playOrder, [true, true, true, true], 1),
      0,
    );
  });
});

describe('isManualSource', () => {
  test('only playNext/addToQueue picks read manual', () => {
    assert.equal(isManualSource('playNext'), true);
    assert.equal(isManualSource('addToQueue'), true);
    assert.equal(isManualSource('playlist'), false);
    assert.equal(isManualSource('play'), false);
    assert.equal(isManualSource(undefined), false);
  });
});

describe('countOccurrence and findNthOccurrence', () => {
  test('counts 1-based occurrences, duplicates included', () => {
    const ids = ['a', 'b', 'a', 'a'];
    assert.equal(countOccurrence(ids, 0), 1);
    assert.equal(countOccurrence(ids, 1), 1);
    assert.equal(countOccurrence(ids, 2), 2);
    assert.equal(countOccurrence(ids, 3), 3);
    assert.equal(countOccurrence(ids, -1), 0);
    assert.equal(countOccurrence(ids, 4), 0);
  });

  test('finds the nth match from the head, played songs included', () => {
    const ids = ['a', 'b', 'a'];
    assert.equal(findNthOccurrence(ids, 'a', 1), 0);
    assert.equal(findNthOccurrence(ids, 'a', 2), 2);
    assert.equal(findNthOccurrence(ids, 'b', 1), 1);
    assert.equal(findNthOccurrence(ids, 'a', 3), -1);
    assert.equal(findNthOccurrence(ids, 'gone', 1), -1);
    assert.equal(findNthOccurrence(ids, 'a', 0), -1);
  });
});

describe('resolvePlaylistIndices', () => {
  test('maps unique songs to their playlist index', () => {
    assert.deepEqual(
      resolvePlaylistIndices(['a', 'b', 'c'], ['a', 'b', 'c']),
      [0, 1, 2],
    );
    assert.deepEqual(
      resolvePlaylistIndices(['c', 'a'], ['a', 'b', 'c']),
      [2, 0],
    );
  });

  test('k-th live occurrence maps to k-th playlist occurrence', () => {
    // Playlist [A, B, A], shuffled live [A, A, B].
    assert.deepEqual(
      resolvePlaylistIndices(['a', 'a', 'b'], ['a', 'b', 'a']),
      [0, 2, 1],
    );
  });

  test('unknown or surplus copies yield null', () => {
    assert.deepEqual(resolvePlaylistIndices(['x'], ['a']), [null]);
    assert.deepEqual(resolvePlaylistIndices([null], ['a']), [null]);
    // Two live copies, one playlist copy: the second is unmapped.
    assert.deepEqual(resolvePlaylistIndices(['a', 'a'], ['a', 'b']), [0, null]);
  });
});

describe('classifyPlayOrderItems', () => {
  test('builds unique keys and keeps mapped playlist items', () => {
    const items = classifyPlayOrderItems(['a', 'b', 'a'], [false, false, false], [
      'a',
      'b',
      'a',
    ]);
    assert.deepEqual(
      items.map((item) => [item.key, item.manual, item.playlistIndex]),
      [
        ['a::1', false, 0],
        ['b::1', false, 1],
        ['a::2', false, 2],
      ],
    );
  });

  test('flagged manuals and unmapped songs stay put with the manuals', () => {
    const items = classifyPlayOrderItems(
      ['a', 'x', 'b'],
      [false, false, true],
      ['a', 'b'],
    );
    assert.deepEqual(
      items.map((item) => [item.key, item.manual, item.playlistIndex]),
      [
        ['a::1', false, 0],
        ['x::1', true, null],
        ['b::1', true, null],
      ],
    );
  });
});

describe('countEnqueuedBeforeInPlayOrder', () => {
  test('identity order matches playlist-index counting', () => {
    const enqueued = [true, false, true, false, true];
    assert.equal(
      countEnqueuedBeforeInPlayOrder(enqueued, [0, 1, 2, 3, 4], 1),
      1,
    );
    assert.equal(
      countEnqueuedBeforeInPlayOrder(enqueued, [0, 1, 2, 3, 4], 3),
      2,
    );
    assert.equal(countEnqueuedBeforeInPlayOrder([false, false], [0, 1], 0), 0);
  });

  test('shuffled order counts enqueued entries ranked before', () => {
    // Play order [C, A, D, B]: D slots after C and A when both are enqueued.
    assert.equal(
      countEnqueuedBeforeInPlayOrder(
        [true, false, true, false],
        [2, 0, 3, 1],
        3,
      ),
      2,
    );
    assert.equal(
      countEnqueuedBeforeInPlayOrder(
        [false, false, true, false],
        [2, 0, 3, 1],
        3,
      ),
      1,
    );
  });
});

describe('isPlaylistOrderValid', () => {
  test('accepts permutations of [0, total)', () => {
    assert.equal(isPlaylistOrderValid([0, 1, 2], 3), true);
    assert.equal(isPlaylistOrderValid([2, 0, 1], 3), true);
    assert.equal(isPlaylistOrderValid([], 0), true);
  });

  test('rejects anything else', () => {
    assert.equal(isPlaylistOrderValid([0, 1], 3), false);
    assert.equal(isPlaylistOrderValid([0, 1, 1], 3), false);
    assert.equal(isPlaylistOrderValid([0, 1, 3], 3), false);
    assert.equal(isPlaylistOrderValid([0, 1, -1], 3), false);
    assert.equal(isPlaylistOrderValid([0, 1, 1.5], 3), false);
    assert.equal(isPlaylistOrderValid(undefined, 3), false);
  });
});

describe('mirrorPlayOrder', () => {
  test('refills live slots in the new live order', () => {
    assert.deepEqual(mirrorPlayOrder([0, 1, 2], [2, 0, 1]), [2, 0, 1]);
  });

  test('pending and removed slots keep their place', () => {
    // Play order [C, A, D-pending, B]: reshuffling live [A, B, C] to [B, C, A]
    // refills ranks 0, 1, 3 — D keeps rank 2.
    assert.deepEqual(mirrorPlayOrder([2, 0, 3, 1], [1, 2, 0]), [1, 2, 3, 0]);
    // Removed-from-queue slot 1 keeps its place while live [A, C] swap.
    assert.deepEqual(mirrorPlayOrder([0, 1, 2], [2, 0]), [2, 1, 0]);
  });

  test('drawer tap: the moved song takes the rank after the active one', () => {
    // Live [A, B(active), C, D], tap D -> [A, B, D, C].
    assert.deepEqual(mirrorPlayOrder([0, 1, 2, 3], [0, 1, 3, 2]), [0, 1, 3, 2]);
  });

  test('throws rather than duplicating a song or slotting an unknown one', () => {
    assert.throws(() => mirrorPlayOrder([0, 1, 2], [0, 1, 1]), /duplicate/);
    assert.throws(() => mirrorPlayOrder([0, 1, 2], [0, 1, 5]), /live slots/);
  });
});

describe('planMoves', () => {
  test('no-op order emits no moves', () => {
    assert.deepEqual(planMoves(['a', 'b'], 0, ['a', 'b']), []);
  });

  test('adjacent upcoming swap emits one backward move', () => {
    assert.deepEqual(planMoves(['a', 'b', 'c', 'd'], 1, ['a', 'c', 'b', 'd']), [
      { from: 2, to: 1 },
    ]);
  });

  test('active shifts right as items move before it', () => {
    const moves = planMoves(['a', 'b', 'c'], 0, ['b', 'c', 'a']);
    assert.deepEqual(moves, [
      { from: 1, to: 0 },
      { from: 2, to: 1 },
    ]);
    const final = applyMoves(['a', 'b', 'c'], 0, moves);
    assert.deepEqual(final.keys, ['b', 'c', 'a']);
    assert.equal(final.activeIndex, 2);
  });

  test('active shifts left as items move past it, untouched itself', () => {
    const moves = planMoves(
      ['p1', 'p2', 'a', 'b'],
      2,
      ['a', 'p1', 'p2', 'b'],
    );
    assert.deepEqual(moves, [
      { from: 0, to: 2 },
      { from: 0, to: 1 },
      { from: 2, to: 1 },
    ]);
    const final = applyMoves(['p1', 'p2', 'a', 'b'], 2, moves);
    assert.deepEqual(final.keys, ['a', 'p1', 'p2', 'b']);
    assert.equal(final.activeIndex, 0);
  });

  test('pinned permutations land exactly, active identity preserved', () => {
    const cases: { live: string[]; active: number; desired: string[] }[] = [
      { live: ['a', 'b', 'c', 'd', 'e'], active: 2, desired: ['e', 'd', 'c', 'b', 'a'] },
      { live: ['a', 'b', 'c', 'd', 'e'], active: 0, desired: ['b', 'c', 'd', 'e', 'a'] },
      { live: ['a', 'b', 'c', 'd', 'e'], active: 4, desired: ['e', 'a', 'b', 'c', 'd'] },
      { live: ['a', 'b', 'c', 'd', 'e', 'f'], active: 3, desired: ['c', 'a', 'f', 'd', 'b', 'e'] },
      { live: ['x'], active: 0, desired: ['x'] },
    ];
    for (const { live, active, desired } of cases) {
      const moves = planMoves(live, active, desired);
      const final = applyMoves(live, active, moves);
      assert.deepEqual(final.keys, desired);
      assert.equal(final.keys[final.activeIndex], live[active]);
    }
  });

  test('throws on caller bugs instead of a wrong order', () => {
    assert.throws(() => planMoves(['a'], 0, ['a', 'b']), /length/);
    assert.throws(() => planMoves(['a', 'b'], 0, ['a', 'c']), /permutation/);
    assert.throws(() => planMoves(['a', 'a'], 0, ['a', 'a']), /duplicate/);
    assert.throws(() => planMoves(['a'], 1, ['a']), /active index/);
    assert.throws(() => planMoves(['a'], -1, ['a']), /active index/);
  });
});

describe('planToggleOn', () => {
  test('played songs stay; upcoming playlist songs reshuffle', () => {
    const items = [pl('a', 1, 0), pl('b', 1, 1), pl('c', 1, 2), pl('d', 1, 3)];
    const plan = planToggleOn({
      items,
      activeIndex: 1,
      playOrder: [0, 1, 2, 3],
      rand: randZero,
    });
    // randZero shuffles [c, d] -> [d, c].
    const final = applyMoves(
      items.map((item) => item.key),
      1,
      plan.moves,
    );
    assert.deepEqual(final.keys, ['a::1', 'b::1', 'd::1', 'c::1']);
    assert.equal(final.activeIndex, 1);
    assert.deepEqual(plan.playOrder, [0, 1, 3, 2]);
    for (const move of plan.moves) {
      assert.ok(move.to > 1, 'no move touches the played prefix');
    }
  });

  test('upcoming manuals stay first in their order', () => {
    const items = [
      pl('a', 1, 0),
      pl('b', 1, 1),
      man('1'),
      pl('c', 1, 2),
      man('2'),
      pl('d', 1, 3),
    ];
    const plan = planToggleOn({
      items,
      activeIndex: 1,
      playOrder: [0, 1, 2, 3],
      rand: randOne,
    });
    const final = applyMoves(
      items.map((item) => item.key),
      1,
      plan.moves,
    );
    assert.deepEqual(final.keys, [
      'a::1',
      'b::1',
      'man-1',
      'man-2',
      'c::1',
      'd::1',
    ]);
    assert.deepEqual(plan.playOrder, [0, 1, 2, 3]);
  });

  test('nothing upcoming means no moves and an untouched order', () => {
    const items = [pl('a', 1, 0), pl('b', 1, 1)];
    const plan = planToggleOn({
      items,
      activeIndex: 1,
      playOrder: [0, 1],
      rand: randZero,
    });
    assert.deepEqual(plan.moves, []);
    assert.deepEqual(plan.playOrder, [0, 1]);
  });

  test('single-song playlist toggles on silently', () => {
    const items = [pl('a', 1, 0)];
    const plan = planToggleOn({
      items,
      activeIndex: 0,
      playOrder: [0],
      rand: randZero,
    });
    assert.deepEqual(plan.moves, []);
    assert.deepEqual(plan.playOrder, [0]);
  });

  test('still-downloading songs shuffle with the same rules as ready ones', () => {
    // Live [A(active), B, C], D@3 still downloading at rank 3.
    const items = [pl('a', 1, 0), pl('b', 1, 1), pl('c', 1, 2)];
    const plan = planToggleOn({
      items,
      activeIndex: 0,
      playOrder: [0, 1, 2, 3],
      rand: randZero,
    });
    // Ranks 1..3 ([1, 2, 3]) shuffle to [2, 3, 1]: live upcoming by rank is
    // [C, B] and D takes rank 2.
    const final = applyMoves(
      items.map((item) => item.key),
      0,
      plan.moves,
    );
    assert.deepEqual(final.keys, ['a::1', 'c::1', 'b::1']);
    assert.deepEqual(plan.playOrder, [0, 2, 3, 1]);
    // D inserts after the enqueued entries ranked before it.
    assert.equal(
      countEnqueuedBeforeInPlayOrder([true, true, true, false], plan.playOrder, 3),
      2,
    );
  });

  test('toggle on with a manual song playing pins the played prefix ranks', () => {
    // Playlist [A, B, C], live [A, M(active), B, C].
    const items = [pl('a', 1, 0), man('1'), pl('b', 1, 1), pl('c', 1, 2)];
    const plan = planToggleOn({
      items,
      activeIndex: 1,
      playOrder: [0, 1, 2],
      rand: randZero,
    });
    // No rank for the manual current: rank 0 (A) pins, ranks 1..2 shuffle
    // to [2, 1], upcoming playlist by rank is [C, B].
    const final = applyMoves(
      items.map((item) => item.key),
      1,
      plan.moves,
    );
    assert.deepEqual(final.keys, ['a::1', 'man-1', 'c::1', 'b::1']);
    assert.equal(final.activeIndex, 1);
    assert.deepEqual(plan.playOrder, [0, 2, 1]);
  });

  test('planners reject a play order that is not a permutation', () => {
    const items = [pl('a', 1, 0), pl('b', 1, 1)];
    assert.throws(
      () =>
        planToggleOn({
          items,
          activeIndex: 0,
          playOrder: [0, 0],
          rand: randZero,
        }),
      /permutation/,
    );
    assert.throws(
      () => planToggleOff({ items, activeIndex: 0, playOrder: [0, 0] }),
      /permutation/,
    );
    assert.throws(
      () =>
        planTapReshuffle({
          items,
          activeIndex: 0,
          playOrder: [1],
          rand: randZero,
        }),
      /permutation/,
    );
  });
});

describe('planToggleOff', () => {
  test('shuffled upcoming songs return to original order around current', () => {
    const items = [pl('a', 1, 0), pl('b', 1, 2), pl('c', 1, 1)];
    const plan = planToggleOff({ items, activeIndex: 1, playOrder: [0, 2, 1] });
    assert.deepEqual(plan.moves, [{ from: 2, to: 1 }]);
    const final = applyMoves(
      items.map((item) => item.key),
      1,
      plan.moves,
    );
    assert.deepEqual(final.keys, ['a::1', 'c::1', 'b::1']);
    assert.equal(final.activeIndex, 2);
    assert.deepEqual(plan.playOrder, [0, 1, 2]);
  });

  test('already-ordered queue toggles off silently', () => {
    const items = [pl('a', 1, 0), pl('b', 1, 1), pl('c', 1, 2)];
    const plan = planToggleOff({ items, activeIndex: 1, playOrder: [0, 1, 2] });
    assert.deepEqual(plan.moves, []);
    assert.deepEqual(plan.playOrder, [0, 1, 2]);
  });

  test('upcoming manuals stay first; played manuals stay ahead of earlier songs', () => {
    const items = [
      man('0'),
      pl('c', 1, 2),
      pl('b', 1, 1),
      man('1'),
      pl('a', 1, 0),
    ];
    const plan = planToggleOff({ items, activeIndex: 2, playOrder: [2, 1, 0] });
    const final = applyMoves(
      items.map((item) => item.key),
      2,
      plan.moves,
    );
    // Earlier [A] lands after the played manual (Previous walks the playlist),
    // upcoming manual stays first.
    assert.deepEqual(final.keys, ['man-0', 'a::1', 'b::1', 'man-1', 'c::1']);
    assert.deepEqual(plan.playOrder, [0, 1, 2]);
  });

  test('current manual anchors on the last playlist song before it', () => {
    const items = [pl('a', 1, 0), man('1'), pl('b', 1, 2), pl('c', 1, 1)];
    const plan = planToggleOff({ items, activeIndex: 1, playOrder: [0, 2, 1] });
    const final = applyMoves(
      items.map((item) => item.key),
      1,
      plan.moves,
    );
    assert.deepEqual(final.keys, ['a::1', 'man-1', 'c::1', 'b::1']);
    assert.equal(final.activeIndex, 1);
    assert.deepEqual(plan.playOrder, [0, 1, 2]);
  });

  test('current manual with no playlist song before it pushes all after', () => {
    // Index 1 is pending (not live); the order still covers all songs.
    const items = [man('0'), man('1'), pl('b', 1, 2), pl('a', 1, 0)];
    const plan = planToggleOff({ items, activeIndex: 1, playOrder: [2, 0, 1] });
    const final = applyMoves(
      items.map((item) => item.key),
      1,
      plan.moves,
    );
    assert.deepEqual(final.keys, ['man-0', 'man-1', 'a::1', 'b::1']);
    assert.deepEqual(plan.playOrder, [0, 1, 2]);
  });

  test('shuffled start with a pending song, toggle off, it resolves into its original place', () => {
    // Playlist [A, B, C, D], D still downloading; shuffled start on B.
    const start = buildStartOrder(4, 1, true, randZero);
    assert.deepEqual(start, [1, 2, 3, 0]);
    // Live queue mirrors it: [B(active), C, A], D pending.
    const live = classifyPlayOrderItems(
      ['b', 'c', 'a'],
      [false, false, false],
      ['a', 'b', 'c', 'd'],
    );
    const off = planToggleOff({
      items: live,
      activeIndex: 0,
      playOrder: start,
    });
    const final = applyMoves(
      live.map((item) => item.key),
      0,
      off.moves,
    );
    // Anchor B@1: earlier [A] before it, later [C] after it.
    assert.deepEqual(final.keys, ['a::1', 'b::1', 'c::1']);
    assert.deepEqual(off.playOrder, [0, 1, 2, 3]);
    // D resolves after A, B, C are enqueued: original place.
    assert.equal(
      countEnqueuedBeforeInPlayOrder([true, true, true, false], off.playOrder, 3),
      3,
    );
  });

  test('duplicate songs split around the anchor by playlist index', () => {
    // Playlist [A, B, A], live [A#1, A#2(active), B#1].
    const items = [pl('a', 1, 0), pl('a', 2, 2), pl('b', 1, 1)];
    const plan = planToggleOff({ items, activeIndex: 1, playOrder: [0, 2, 1] });
    const final = applyMoves(
      items.map((item) => item.key),
      1,
      plan.moves,
    );
    assert.deepEqual(final.keys, ['a::1', 'b::1', 'a::2']);
    assert.deepEqual(plan.playOrder, [0, 1, 2]);
  });

  test('single-song playlist toggles off silently', () => {
    const items = [pl('a', 1, 0)];
    const plan = planToggleOff({ items, activeIndex: 0, playOrder: [0] });
    assert.deepEqual(plan.moves, []);
    assert.deepEqual(plan.playOrder, [0]);
  });

  test('on-then-off round-trips the live order with a download in flight', () => {
    const live = [pl('a', 1, 0), pl('b', 1, 1), pl('c', 1, 2)];
    const keys = live.map((item) => item.key);
    const on = planToggleOn({
      items: live,
      activeIndex: 0,
      playOrder: [0, 1, 2, 3],
      rand: randZero,
    });
    const shuffled = applyMoves(keys, 0, on.moves);
    assert.deepEqual(shuffled.keys, ['a::1', 'c::1', 'b::1']);
    assert.deepEqual(on.playOrder, [0, 2, 3, 1]);
    // Re-resolve occurrences in the shuffled live order (k-th live <-> k-th).
    const relived = classifyPlayOrderItems(
      ['a', 'c', 'b'],
      [false, false, false],
      ['a', 'b', 'c', 'd'],
    );
    const off = planToggleOff({
      items: relived,
      activeIndex: shuffled.activeIndex,
      playOrder: on.playOrder,
    });
    const restored = applyMoves(shuffled.keys, shuffled.activeIndex, off.moves);
    assert.deepEqual(restored.keys, keys);
    assert.deepEqual(off.playOrder, [0, 1, 2, 3]);
  });
});

describe('manual copy of a playlist song', () => {
  test('only the added copy is manual; the playlist copy keeps its slot', () => {
    // Playlist [A, B]; Play Next added a second B under a unique media id.
    const items = classifyPlayOrderItems(
      ['a', 'b::manual-1', 'b'],
      [false, true, false],
      ['a', 'b'],
    );
    assert.deepEqual(
      items.map((item) => [item.key, item.manual, item.playlistIndex]),
      [
        ['a::1', false, 0],
        ['b::manual-1::1', true, null],
        ['b::1', false, 1],
      ],
    );
  });

  test('toggle on keeps the playlist copy slotted behind the manual one', () => {
    // Playlist [A, B, C], live [A(active), B-manual, B, C].
    const live = classifyPlayOrderItems(
      ['a', 'b::manual-1', 'b', 'c'],
      [false, true, false, false],
      ['a', 'b', 'c'],
    );
    const plan = planToggleOn({
      items: live,
      activeIndex: 0,
      playOrder: [0, 1, 2],
      rand: randZero,
    });
    // Ranks 1..2 shuffle to [2, 1]: manual first, then C, B by rank.
    const final = applyMoves(
      live.map((item) => item.key),
      0,
      plan.moves,
    );
    assert.deepEqual(final.keys, ['a::1', 'b::manual-1::1', 'c::1', 'b::1']);
    assert.deepEqual(plan.playOrder, [0, 2, 1]);
  });

  test('toggle off with the added song playing anchors on the playlist before it', () => {
    // Playlist [A, B, C], shuffled live [A, B-manual(active), C, B].
    const live = classifyPlayOrderItems(
      ['a', 'b::manual-1', 'c', 'b'],
      [false, true, false, false],
      ['a', 'b', 'c'],
    );
    const plan = planToggleOff({
      items: live,
      activeIndex: 1,
      playOrder: [0, 2, 1],
    });
    // Anchor A@0: earlier [A], later [B, C]; the manual copy stays current
    // while the playlist copy returns to its original place.
    const final = applyMoves(
      live.map((item) => item.key),
      1,
      plan.moves,
    );
    assert.deepEqual(final.keys, ['a::1', 'b::manual-1::1', 'b::1', 'c::1']);
    assert.equal(final.activeIndex, 1);
    assert.deepEqual(plan.playOrder, [0, 1, 2]);
  });
});

describe('planTapReshuffle', () => {
  test('tapped song plays; every other playlist song reshuffles after it', () => {
    // Post-skip live: [A, B(active, tapped), C, D].
    const items = [pl('a', 1, 0), pl('b', 1, 1), pl('c', 1, 2), pl('d', 1, 3)];
    const plan = planTapReshuffle({
      items,
      activeIndex: 1,
      playOrder: [0, 1, 2, 3],
      rand: randZero,
    });
    // randZero shuffles others [A, C, D] -> [C, D, A].
    const final = applyMoves(
      items.map((item) => item.key),
      1,
      plan.moves,
    );
    assert.deepEqual(final.keys, ['b::1', 'c::1', 'd::1', 'a::1']);
    assert.equal(final.activeIndex, 0);
    assert.deepEqual(plan.playOrder, [1, 2, 3, 0]);
  });

  test('upcoming manuals stay right after the tapped song', () => {
    const items = [
      pl('x', 1, 0),
      man('0'),
      pl('b', 1, 1),
      man('1'),
      pl('c', 1, 2),
    ];
    const plan = planTapReshuffle({
      items,
      activeIndex: 2,
      playOrder: [0, 1, 2],
      rand: randZero,
    });
    const final = applyMoves(
      items.map((item) => item.key),
      2,
      plan.moves,
    );
    assert.deepEqual(final.keys, ['man-0', 'b::1', 'man-1', 'c::1', 'x::1']);
    assert.deepEqual(plan.playOrder, [1, 2, 0]);
  });

  test('tapping the current song only reshuffles the upcoming list', () => {
    const items = [pl('a', 1, 0), pl('b', 1, 1), pl('c', 1, 2)];
    const tap = planTapReshuffle({
      items,
      activeIndex: 0,
      playOrder: [0, 1, 2],
      rand: randZero,
    });
    const toggle = planToggleOn({
      items,
      activeIndex: 0,
      playOrder: [0, 1, 2],
      rand: randZero,
    });
    assert.deepEqual(tap, toggle);
  });

  test('duplicate taps keep both copies, one current', () => {
    // Playlist [A, B, A], tapped the second A (post-skip active).
    const items = [pl('a', 1, 0), pl('a', 2, 2), pl('b', 1, 1)];
    const plan = planTapReshuffle({
      items,
      activeIndex: 1,
      playOrder: [0, 1, 2],
      rand: randOne,
    });
    const final = applyMoves(
      items.map((item) => item.key),
      1,
      plan.moves,
    );
    assert.equal(final.keys[final.activeIndex], 'a::2');
    assert.deepEqual([...final.keys].sort(), ['a::1', 'a::2', 'b::1']);
  });
});
