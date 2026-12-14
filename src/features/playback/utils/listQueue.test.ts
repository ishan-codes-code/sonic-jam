// --------------------------------------------------------------------------
// Tests for the pure list-queue helpers the player runs (row → `/song/play`
// payload, list-tap planning).
//
// Run (no test runner in this repo; uses the installed tsc + node's runner):
//   npx tsc -p tsconfig.test.json --outDir /tmp/sonic-test-build
//   node --test /tmp/sonic-test-build/src/features/playback/utils/listQueue.test.js
//
// These files are never imported by app code, so Metro never bundles them.
// --------------------------------------------------------------------------

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildListTrackPayload,
  planListTap,
  type ListQueueTrack,
} from './listQueue';

function makeTrack(overrides: Partial<ListQueueTrack> = {}): ListQueueTrack {
  return {
    title: 'Title',
    artist: 'Artist',
    duration: '187',
    ...overrides,
  };
}

describe('buildListTrackPayload', () => {
  test('server rows resolve by songId only', () => {
    assert.deepEqual(
      buildListTrackPayload(
        makeTrack({ songId: 's1', youtubeId: 'y1', trackKey: 'k1' }),
      ),
      { songId: 's1' },
    );
  });

  test('youtubeId wins over trackKey and externalId', () => {
    const payload = buildListTrackPayload(
      makeTrack({ youtubeId: 'y1', trackKey: 'k1', externalId: 'e1' }),
    );
    assert.deepEqual(payload, {
      trackName: 'Title',
      artistName: 'Artist',
      image: undefined,
      duration: 187,
      albumName: undefined,
      youtubeId: 'y1',
    });
  });

  test('trackKey is used when youtubeId is missing, never as externalId', () => {
    const payload = buildListTrackPayload(
      makeTrack({ trackKey: 'k1', externalId: 'e1' }),
    ) as Record<string, unknown>;
    assert.equal(payload['trackKey'], 'k1');
    assert.ok(!('externalId' in payload));
    assert.ok(!('youtubeId' in payload));
  });

  test('remote rows fall back to externalId', () => {
    const payload = buildListTrackPayload(
      makeTrack({ externalId: 'e1' }),
    ) as Record<string, unknown>;
    assert.equal(payload['externalId'], 'e1');
  });

  test('mix rows never resolve as externalId', () => {
    assert.equal(
      buildListTrackPayload(makeTrack({ externalId: 'e1' }), {
        allowExternalId: false,
      }),
      null,
    );
    // …but keep their own identities.
    assert.deepEqual(
      buildListTrackPayload(makeTrack({ trackKey: 'k1' }), {
        allowExternalId: false,
      }),
      {
        trackName: 'Title',
        artistName: 'Artist',
        image: undefined,
        duration: 187,
        albumName: undefined,
        trackKey: 'k1',
      },
    );
  });

  test('rows without any identity are unplayable', () => {
    assert.equal(buildListTrackPayload(makeTrack()), null);
  });

  test('blank and junk durations are dropped, never NaN', () => {
    for (const duration of ['', '  ', 'abc']) {
      const payload = buildListTrackPayload(
        makeTrack({ duration, youtubeId: 'y1' }),
      ) as Record<string, unknown>;
      assert.equal(payload['duration'], undefined);
    }
    const payload = buildListTrackPayload(
      makeTrack({ duration: '0', youtubeId: 'y1' }),
    ) as Record<string, unknown>;
    assert.equal(payload['duration'], undefined);
  });

  test('artwork and album ride along when present', () => {
    const payload = buildListTrackPayload(
      makeTrack({ youtubeId: 'y1', artwork: 'art', album: 'alb' }),
    ) as Record<string, unknown>;
    assert.equal(payload['image'], 'art');
    assert.equal(payload['albumName'], 'alb');
  });
});

describe('planListTap', () => {
  const live = ['s0', 's1', 's2'];

  test('no covering run rebuilds from the tap', () => {
    assert.deepEqual(
      planListTap({
        runCovers: false,
        resolvable: true,
        entryStatus: 'ready',
        listIndex: 1,
        liveSongIds: live,
        songId: 's1',
      }),
      { action: 'rebuild' },
    );
  });

  test('unresolvable rows are unplayable', () => {
    assert.deepEqual(
      planListTap({
        runCovers: true,
        resolvable: false,
        entryStatus: null,
        listIndex: 3,
        liveSongIds: live,
        songId: null,
      }),
      { action: 'unplayable' },
    );
  });

  test('ready + live skips by identity', () => {
    assert.deepEqual(
      planListTap({
        runCovers: true,
        resolvable: true,
        entryStatus: 'ready',
        listIndex: 1,
        liveSongIds: live,
        songId: 's1',
      }),
      { action: 'skip-live', songId: 's1' },
    );
  });

  test('ready but removed from the queue rebuilds', () => {
    assert.deepEqual(
      planListTap({
        runCovers: true,
        resolvable: true,
        entryStatus: 'ready',
        listIndex: 1,
        liveSongIds: ['s0', 's2'],
        songId: 's1',
      }),
      { action: 'rebuild' },
    );
  });

  test('waiting, resolving, inserting, and failed resolve then skip', () => {
    for (const entryStatus of [
      'waiting',
      'resolving',
      'inserting',
      'failed',
    ] as const) {
      assert.deepEqual(
        planListTap({
          runCovers: true,
          resolvable: true,
          entryStatus,
          listIndex: 2,
          liveSongIds: live,
          songId: null,
        }),
        { action: 'resolve-then-skip', listIndex: 2 },
      );
    }
  });

  test('a resolvable row with no entry rebuilds defensively', () => {
    assert.deepEqual(
      planListTap({
        runCovers: true,
        resolvable: true,
        entryStatus: null,
        listIndex: 2,
        liveSongIds: live,
        songId: null,
      }),
      { action: 'rebuild' },
    );
  });
});
