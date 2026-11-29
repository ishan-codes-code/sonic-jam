# Contract: Authentication

Implementation: `src/features/auth/api/auth.api.ts`, `src/features/auth/api/auth.types.ts`,
`src/features/auth/store/authStore.ts`. Types below are the client types (all **[Confirmed]** as
client expectations; backend field names beyond these are unverified).

## `POST /auth/signup` — **[Confirmed]**

- Body: `{ name: string, email: string, password: string, setupToken?: string }` (client trims
  name/email, lowercases email, trims the token; the token key is omitted unless its field is
  shown — never an empty string, which the backend rejects with 400 "Invalid setup token.").
- Client validation first: name required, valid email, password ≥ 8 chars (`validation.ts`); a
  shown-but-blank token is an error, never a silent normal signup. The token field is hidden by
  default behind a "Have an admin token?" toggle (hiding clears it); hiding/showing never clears
  the rest of the form.
- Response consumed as `{ message: string }`. Client does NOT auto-login; it stays `unauthenticated`,
  routes to `/login`, and shows the server's message in ONE success toast (the interceptor skips it —
  see `src/api/requestPolicy.ts`). A wrong token shows the server's error in-form, values kept.
- Errors: `response.data.message` string/array shown in-form only (no error toast — the form owns
  display); request carries no auth token.

## `POST /auth/login` — **[Confirmed]**

- Body: `{ email: string, password: string }` (email trimmed + lowercased; password ≥ 6 client-side).
- Response: `{ accessToken: string, refreshToken: string }`. Both are persisted to SecureStore,
  then the client calls `GET /auth/me` before marking the session `authenticated`.
- Errors: a 401 SKIPS the refresh flow (`shouldSkipRefresh` — login carries no session yet, so
  refreshing would replace the server's error) and the server's message renders in-form with no
  error toast — exactly once. A pending user with the right password gets 401 "Waiting for admin
  approval. Ask your server admin."

## `POST /auth/refresh` — **[Confirmed]**

- Body: `{ refreshToken: string }`. Response: `{ accessToken, refreshToken }` (rotation).
- Used by: boot `checkAuth()`, the 401 interceptor (direct `axios.post`, bypassing interceptors,
  for every 401 EXCEPT `/auth/login`), and the pre-flight `ensureFreshToken()` (`fetch`). All three
  persist the rotated pair and push the new access token into the native progress-sync headers.
- Failure: no token or a refresh the server answers with an error status clears tokens +
  `resetAuth()` → `unauthenticated`. A network-level failure (no HTTP response: backend restart,
  outage, client timeout — `isNetworkRefreshError()`) PRESERVES the session instead, so a backend
  restart never logs the user out; the failed request rejects retryably.

## `POST /auth/logout` — **[Partial]**

- Body: `{ refreshToken: string }`. Response shape is untyped in the client (`r.data` ignored).
- Best-effort: server failure still clears local tokens and ends the session.

## `GET /auth/me` — **[Confirmed]**

- Auth: Bearer access token required. Response: `{ user: User }`.
- `User`: `{ id: string, name?: string, email: string, createdAt: string, favoritesPlaylistId: string, role?: "user" | "admin" }`.
  A missing `role` (older backends) always means a non-admin: admin UI (Settings → Storage, Manage
  Songs, Users) stays hidden.
- Called after login, after boot refresh, and never cached in React Query (lives in `useAuthStore`).
  `refreshUser()` re-reads it quietly on Settings focus and after an admin 403 so a promotion or
  demotion updates admin UI without a restart: any failure is swallowed (never logs out, unlike
  `checkAuth()`), and a response that lands after a session/server change is discarded.
- Without a token the backend answers `401` + JSON (`{ statusCode: 401, … }`, verified live
  2026-11-21). The server-setup validator previously depended on this identity probe; it now
  validates via `GET /health` (see `docs/contracts/server-health.md`).

## Session notes

- Token storage keys: `sonic_access_token`, `sonic_refresh_token` (SecureStore). No other session
  persistence exists; the refresh token alone rehydrates the session at boot.
- Access tokens are JWTs with an `exp` claim — the client decodes it for pre-flight refresh with a
  60s buffer. Undecodable tokens are trusted as-is (graceful degradation).
