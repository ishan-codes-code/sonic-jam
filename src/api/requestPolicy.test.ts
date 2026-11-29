// --------------------------------------------------------------------------
// Tests for the apiClient request policy (login 401 refresh skip + toast
// suppression for the inline-error screens).
//
// Run (no test runner in this repo; uses the installed tsc + node's runner):
//   npx tsc src/api/requestPolicy.test.ts \
//     --outDir /tmp/sonic-test-build --rootDir . \
//     --module commonjs --target es2022 --moduleResolution node \
//     --esModuleInterop --skipLibCheck
//   node --test /tmp/sonic-test-build/src/api/requestPolicy.test.js
//
// These files are never imported by app code, so Metro never bundles them.
//
// NOTE: this suite executes the EXACT predicates the interceptor runs, but
// not the interceptor wiring itself — apiClient imports axios + SecureStore,
// which do not load under node:test. The wiring (one call per predicate) is
// verified by reading `src/api/apiClient.ts`.
// --------------------------------------------------------------------------

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isAdminUsersRequest,
  isLoginRequest,
  isSignupRequest,
  shouldSkipRefresh,
  shouldSuppressErrorToast,
  shouldSuppressSuccessToast,
} from './requestPolicy';

describe('request matching', () => {
  test('matches login relatively and absolutely', () => {
    assert.equal(isLoginRequest('/auth/login'), true);
    assert.equal(
      isLoginRequest('https://sonic.example.com/auth/login'),
      true,
    );
    assert.equal(isLoginRequest(undefined), false);
    assert.equal(isLoginRequest('/auth/signup'), false);
    assert.equal(isLoginRequest('/auth/refresh'), false);
    assert.equal(isLoginRequest('/auth/me'), false);
  });

  test('matches signup relatively and absolutely', () => {
    assert.equal(isSignupRequest('/auth/signup'), true);
    assert.equal(
      isSignupRequest('https://sonic.example.com/auth/signup'),
      true,
    );
    assert.equal(isSignupRequest(undefined), false);
    assert.equal(isSignupRequest('/auth/login'), false);
  });

  test('matches the admin users list and per-user actions, nothing else', () => {
    assert.equal(isAdminUsersRequest('/admin/users'), true);
    assert.equal(isAdminUsersRequest('/admin/users/abc/approve'), true);
    assert.equal(
      isAdminUsersRequest('https://sonic.example.com/admin/users'),
      true,
    );
    assert.equal(isAdminUsersRequest(undefined), false);
    assert.equal(isAdminUsersRequest('/admin/songs'), false);
    assert.equal(isAdminUsersRequest('/admin/storage'), false);
    assert.equal(isAdminUsersRequest('/auth/me'), false);
  });
});

describe('401 refresh skip', () => {
  test('login 401s skip refresh so the server error reaches the screen', () => {
    assert.equal(shouldSkipRefresh('/auth/login'), true);
    assert.equal(
      shouldSkipRefresh('https://sonic.example.com/auth/login'),
      true,
    );
  });

  test('every other 401 still refreshes', () => {
    assert.equal(shouldSkipRefresh('/auth/me'), false);
    assert.equal(shouldSkipRefresh('/auth/refresh'), false);
    assert.equal(shouldSkipRefresh('/auth/signup'), false);
    assert.equal(shouldSkipRefresh('/admin/users'), false);
    assert.equal(shouldSkipRefresh('/playlists'), false);
    assert.equal(shouldSkipRefresh(undefined), false);
  });
});

describe('toast suppression', () => {
  test('signup + admin users skip the success toast (shown once elsewhere)', () => {
    assert.equal(shouldSuppressSuccessToast('/auth/signup'), true);
    assert.equal(shouldSuppressSuccessToast('/admin/users/x/approve'), true);
    assert.equal(shouldSuppressSuccessToast('/auth/login'), false);
    assert.equal(shouldSuppressSuccessToast('/playlists'), false);
    assert.equal(shouldSuppressSuccessToast(undefined), false);
  });

  test('inline-error screens skip the error toast (no duplicate messages)', () => {
    assert.equal(shouldSuppressErrorToast('/auth/login'), true);
    assert.equal(shouldSuppressErrorToast('/auth/signup'), true);
    assert.equal(shouldSuppressErrorToast('/admin/users'), true);
    assert.equal(
      shouldSuppressErrorToast('/admin/users/x/remove-admin'),
      true,
    );
  });

  test('other endpoints keep the global error toast', () => {
    assert.equal(shouldSuppressErrorToast('/auth/me'), false);
    assert.equal(shouldSuppressErrorToast('/auth/refresh'), false);
    assert.equal(shouldSuppressErrorToast('/admin/songs'), false);
    assert.equal(shouldSuppressErrorToast('/admin/storage'), false);
    assert.equal(shouldSuppressErrorToast('/playlists'), false);
    assert.equal(shouldSuppressErrorToast(undefined), false);
  });
});
