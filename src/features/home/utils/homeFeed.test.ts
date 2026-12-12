// --------------------------------------------------------------------------
// Tests for the home-section pure mappers: mix identities never fall back to
// externalId playback, covers cap at 4 images, and because-you-played rows
// only keep items carrying a youtubeId (as source 'ytm').
//
// Run (no test runner in this repo; uses the installed tsc + node's runner):
//   npx tsc -p tsconfig.test.json --outDir /tmp/sonic-test-build
//   node --test /tmp/sonic-test-build/src/features/home/utils/homeFeed.test.js
//
// These files are never imported by app code, so Metro never bundles them.
// --------------------------------------------------------------------------

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildHomePlayPayload,
    mixCoverImages,
    homeSectionStorageKey,
    mixTrackId,
    toYtmSearchResult,
    toYtmSearchResults,
} from './homeFeed';
import type { HomeSectionItem } from '../types';

function makeItem(overrides: Partial<HomeSectionItem> = {}): HomeSectionItem {
    return {
        songId: null,
        youtubeId: null,
        trackKey: null,
        trackName: 'Track One',
        artistName: 'Artist One',
        image: null,
        duration: null,
        ...overrides,
    };
}

describe('mixTrackId', () => {
    test('prefers songId, then youtubeId, then trackKey', () => {
        assert.equal(
            mixTrackId(makeItem({ songId: 's1', youtubeId: 'y1', trackKey: 'k1' })),
            's1',
        );
        assert.equal(mixTrackId(makeItem({ youtubeId: 'y1', trackKey: 'k1' })), 'y1');
        assert.equal(mixTrackId(makeItem({ trackKey: 'k1' })), 'k1');
        assert.equal(mixTrackId(makeItem()), null);
    });
});

describe('buildHomePlayPayload', () => {
    test('server songs play by songId only', () => {
        assert.deepEqual(
            buildHomePlayPayload(makeItem({ songId: 's1', youtubeId: 'y1' })),
            { songId: 's1' },
        );
    });

    test('youtube items play by youtubeId, never externalId', () => {
        const payload = buildHomePlayPayload(
            makeItem({ youtubeId: 'y1', trackKey: 'k1', image: 'img', duration: 200 }),
        );
        assert.deepEqual(payload, {
            trackName: 'Track One',
            artistName: 'Artist One',
            image: 'img',
            duration: 200,
            youtubeId: 'y1',
        });
        assert.equal(payload && 'externalId' in payload, false);
    });

    test('trackKey-only items play by trackKey, never externalId', () => {
        const payload = buildHomePlayPayload(makeItem({ trackKey: 'k1' }));
        assert.deepEqual(payload, {
            trackName: 'Track One',
            artistName: 'Artist One',
            image: undefined,
            duration: undefined,
            trackKey: 'k1',
        });
    });

    test('items with no identity cannot play', () => {
        assert.equal(buildHomePlayPayload(makeItem()), null);
    });
});

describe('mixCoverImages', () => {
    test('collects up to 4 non-null images in order', () => {
        const items = [
            makeItem({ image: 'a' }),
            makeItem({ image: null }),
            makeItem({ image: 'b' }),
            makeItem({ image: 'c' }),
            makeItem({ image: 'd' }),
            makeItem({ image: 'e' }),
        ];
        assert.deepEqual(mixCoverImages(items), ['a', 'b', 'c', 'd']);
        assert.deepEqual(mixCoverImages([]), []);
    });
});

describe('toYtmSearchResult', () => {
    test('maps youtube items as source ytm rows', () => {
        const row = toYtmSearchResult(
            makeItem({ youtubeId: 'y1', image: 'img', duration: 185 }),
        );
        assert.deepEqual(row, {
            id: 'y1',
            title: 'Track One',
            artist: 'Artist One',
            album: '',
            artwork: 'img',
            preview: '',
            duration: '3:05',
            durationSec: 185,
            year: '',
            genre: 'Music',
            type: 'song',
            source: 'ytm',
            youtubeId: 'y1',
        });
    });

    test('skips items without a youtubeId', () => {
        assert.equal(toYtmSearchResult(makeItem({ songId: 's1' })), null);
        assert.equal(toYtmSearchResult(makeItem({ trackKey: 'k1' })), null);
        assert.deepEqual(
            toYtmSearchResults([
                makeItem({ youtubeId: 'y1' }),
                makeItem({ songId: 's1' }),
                makeItem({ youtubeId: 'y2' }),
            ]).map((row) => row.id),
            ['y1', 'y2'],
        );
    });
});

describe('homeSectionStorageKey', () => {
    test('scopes the key by server, user, and section', () => {
        assert.equal(
            homeSectionStorageKey('https://a.example.com', 'u1', 'on-repeat'),
            'home-sections:v1:https%3A%2F%2Fa.example.com:u1:on-repeat',
        );
        assert.notEqual(
            homeSectionStorageKey('https://a.example.com', 'u1', 'on-repeat'),
            homeSectionStorageKey('https://a.example.com', 'u2', 'on-repeat'),
        );
        assert.notEqual(
            homeSectionStorageKey('https://a.example.com', 'u1', 'on-repeat'),
            homeSectionStorageKey('https://b.example.com', 'u1', 'on-repeat'),
        );
        assert.notEqual(
            homeSectionStorageKey('https://a.example.com', 'u1', 'on-repeat'),
            homeSectionStorageKey('https://a.example.com', 'u1', 'rediscover'),
        );
    });
});
