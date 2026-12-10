// --------------------------------------------------------------------------
// Tests for the song share-link helpers: per-source id validation, URL
// building/encoding, and identity picking (youtubeId wins, else the iTunes
// id, else no identity so the caller hides Share).
//
// Run (no test runner in this repo; uses the installed tsc + node's runner):
//   npx tsc src/features/song/utils/shareLink.test.ts \
//     --outDir /tmp/sonic-test-build --rootDir . \
//     --module commonjs --target es2022 --moduleResolution node \
//     --resolveJsonModule --esModuleInterop --skipLibCheck
//   node --test /tmp/sonic-test-build/src/features/song/utils/shareLink.test.js
//
// These files are never imported by app code, so Metro never bundles them.
// --------------------------------------------------------------------------

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SHARE_LINK_BASE,
  buildShareUrl,
  isValidShareId,
  pickShareIdentity,
} from './shareLink';

describe('isValidShareId', () => {
  test('accepts iTunes track ids (digits)', () => {
    assert.equal(isValidShareId('itunes', '1440833098'), true);
  });

  test('rejects non-digits for itunes, including backend UUIDs and video ids', () => {
    assert.equal(
      isValidShareId('itunes', '550e8400-e29b-41d4-a716-446655440000'),
      false,
    );
    assert.equal(isValidShareId('itunes', 'dQw4w9WgXcQ'), false);
    assert.equal(isValidShareId('itunes', '123abc'), false);
    assert.equal(isValidShareId('itunes', ''), false);
    assert.equal(isValidShareId('itunes', '   '), false);
  });

  test('accepts 11-char YouTube video ids', () => {
    assert.equal(isValidShareId('ytm', 'dQw4w9WgXcQ'), true);
    assert.equal(isValidShareId('ytm', 'aB3-xy_Z012'), true);
  });

  test('rejects wrong-length or bad-char video ids', () => {
    assert.equal(isValidShareId('ytm', 'dQw4w9WgXc'), false);
    assert.equal(isValidShareId('ytm', 'dQw4w9WgXcQ1'), false);
    assert.equal(isValidShareId('ytm', 'dQw4w9WgXc!'), false);
    assert.equal(isValidShareId('ytm', '1440833098'), false);
  });

  test('rejects non-strings and trims whitespace', () => {
    assert.equal(isValidShareId('ytm', null), false);
    assert.equal(isValidShareId('ytm', undefined), false);
    assert.equal(isValidShareId('ytm', 123), false);
    assert.equal(isValidShareId('itunes', '  1440833098  '), true);
    assert.equal(isValidShareId('ytm', '  dQw4w9WgXcQ  '), true);
  });
});

describe('buildShareUrl', () => {
  test('builds the itunes and ytm link shapes', () => {
    assert.equal(
      buildShareUrl('itunes', '1440833098'),
      `${SHARE_LINK_BASE}/song/1440833098?source=itunes`,
    );
    assert.equal(
      buildShareUrl('ytm', 'dQw4w9WgXcQ'),
      `${SHARE_LINK_BASE}/song/dQw4w9WgXcQ?source=ytm`,
    );
  });

  test('trims and encodes the id', () => {
    assert.equal(
      buildShareUrl('itunes', '  1440833098  '),
      `${SHARE_LINK_BASE}/song/1440833098?source=itunes`,
    );
    assert.equal(
      buildShareUrl('ytm', 'a b'),
      `${SHARE_LINK_BASE}/song/a%20b?source=ytm`,
    );
  });
});

describe('pickShareIdentity', () => {
  test('prefers a valid youtubeId over the iTunes id', () => {
    assert.deepEqual(
      pickShareIdentity({
        youtubeId: 'dQw4w9WgXcQ',
        externalId: '1440833098',
      }),
      { source: 'ytm', id: 'dQw4w9WgXcQ' },
    );
  });

  test('falls back to the iTunes id when youtubeId is missing or invalid', () => {
    assert.deepEqual(
      pickShareIdentity({ externalId: '1440833098' }),
      { source: 'itunes', id: '1440833098' },
    );
    assert.deepEqual(
      pickShareIdentity({
        youtubeId: 'too-short',
        externalId: '1440833098',
      }),
      { source: 'itunes', id: '1440833098' },
    );
    assert.deepEqual(
      pickShareIdentity({ youtubeId: '', externalId: '1440833098' }),
      { source: 'itunes', id: '1440833098' },
    );
  });

  test('returns null when nothing usable exists (caller hides Share)', () => {
    assert.equal(pickShareIdentity({}), null);
    assert.equal(
      pickShareIdentity({ youtubeId: null, externalId: null }),
      null,
    );
    assert.equal(pickShareIdentity({ youtubeId: '', externalId: '' }), null);
    // A backend UUID is not a shareable identity on either source.
    assert.equal(
      pickShareIdentity({
        externalId: '550e8400-e29b-41d4-a716-446655440000',
      }),
      null,
    );
    assert.equal(
      pickShareIdentity({ youtubeId: 'not a video id!!!' }),
      null,
    );
  });

  test('trims the winning id', () => {
    assert.deepEqual(
      pickShareIdentity({ youtubeId: '  dQw4w9WgXcQ  ' }),
      { source: 'ytm', id: 'dQw4w9WgXcQ' },
    );
  });
});
