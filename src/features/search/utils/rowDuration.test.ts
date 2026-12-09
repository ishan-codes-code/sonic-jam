// --------------------------------------------------------------------------
// Tests for formatRowDuration: exact durationSec wins, display-string
// fallback for legacy rows, undefined when nothing is worth rendering.
//
// Run (no test runner in this repo; uses the installed tsc + node's runner):
//   npx tsc src/features/search/utils/rowDuration.test.ts \
//     --outDir /tmp/sonic-test-build --rootDir . \
//     --module commonjs --target es2022 --moduleResolution node \
//     --resolveJsonModule --esModuleInterop --skipLibCheck
//   node --test /tmp/sonic-test-build/src/features/search/utils/rowDuration.test.js
//
// These files are never imported by app code, so Metro never bundles them.
// --------------------------------------------------------------------------

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRowDuration } from './rowDuration';
import type { CleanedSearchResult } from '../types';

const base: CleanedSearchResult = {
  id: '1',
  title: 't',
  artist: 'a',
  album: '',
  artwork: undefined,
  preview: '',
  duration: '',
  year: '',
  genre: '',
  type: 'song',
};

describe('formatRowDuration', () => {
  test('formats a valid durationSec as m:ss', () => {
    assert.equal(formatRowDuration({ ...base, durationSec: 225, duration: '3:45' }), '3:45');
  });

  test('pads single-digit seconds', () => {
    assert.equal(formatRowDuration({ ...base, durationSec: 61 }), '1:01');
  });

  test('formats over an hour as h:mm:ss', () => {
    assert.equal(formatRowDuration({ ...base, durationSec: 3723 }), '1:02:03');
  });

  test('floors fractional seconds', () => {
    assert.equal(formatRowDuration({ ...base, durationSec: 225.9 }), '3:45');
  });

  test('falls back to the display string for legacy rows without durationSec', () => {
    assert.equal(formatRowDuration({ ...base, duration: '4:12' }), '4:12');
  });

  test('passes through an over-an-hour display string', () => {
    assert.equal(formatRowDuration({ ...base, duration: '1:02:03' }), '1:02:03');
  });

  test('passes through an unknown-but-nonempty display string', () => {
    assert.equal(formatRowDuration({ ...base, duration: 'Unknown' }), 'Unknown');
  });

  test('zero durationSec with the 0:00 sentinel renders nothing', () => {
    assert.equal(formatRowDuration({ ...base, durationSec: 0, duration: '0:00' }), undefined);
  });

  test('empty duration renders nothing', () => {
    assert.equal(formatRowDuration({ ...base, duration: '' }), undefined);
  });

  test('the 0:00 sentinel alone renders nothing', () => {
    assert.equal(formatRowDuration({ ...base, duration: '0:00' }), undefined);
  });

  test('non-finite durationSec falls back to the display string', () => {
    assert.equal(formatRowDuration({ ...base, durationSec: NaN, duration: '2:30' }), '2:30');
    assert.equal(formatRowDuration({ ...base, durationSec: Infinity, duration: '' }), undefined);
  });
});
