// --------------------------------------------------------------------------
// Pure playlist-detail share decision (zero imports).
//
// Decides what the collection screen's Share affordances (header button +
// More-drawer item) do for a LOCAL playlist. Remote collections are always
// albums and mixes are read-only, so neither ever reaches this helper —
// callers guard those out. System playlists (Favorites) get no Share at
// all; everyone else resolves to a sheet, a publish dialog, or a guard
// toast. node:test executes the EXACT decision the hook runs.
// --------------------------------------------------------------------------

export interface PlaylistShareInput {
  /** Viewing user owns the playlist. */
  isOwner: boolean;
  /** System playlist (Favorites): never shareable. */
  isSystem: boolean;
  /** Published (needs ≥1 song — enforced before any call). */
  isPublic: boolean;
  /** Public share id when published, else nullish. */
  shareId: string | null | undefined;
  /** Track count (publishing with none is rejected). */
  trackCount: number;
}

export type PlaylistShareAction =
  /** No Share affordance (system playlists). */
  | { kind: 'hide' }
  /** Open the native sheet with the public link (owner or reshare). */
  | { kind: 'sheet'; shareId: string }
  /** Owner + private (or stale): confirm publishing first. */
  | { kind: 'dialog' }
  /** Zero songs: toast "Add a song first", no call. */
  | { kind: 'empty' }
  /** Non-owner + nothing public to share: keep the legacy toast. */
  | { kind: 'unavailable' };

export function playlistShareAction(
  input: PlaylistShareInput,
): PlaylistShareAction {
  if (input.isSystem) return { kind: 'hide' };
  if (input.trackCount <= 0) return { kind: 'empty' };
  if (input.isPublic && input.shareId) {
    return { kind: 'sheet', shareId: input.shareId };
  }
  if (input.isOwner) return { kind: 'dialog' };
  return { kind: 'unavailable' };
}
