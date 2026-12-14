// --------------------------------------------------------------------------
// Pure list-queue helpers (zero runtime imports).
//
// Single source of truth for list-mode (albums, remote collections, mixes)
// playback decisions: resolving a list row into a `/song/play` payload,
// and planning a list tap from a live queue snapshot. Ordering itself reuses
// playOrder.ts (start/toggle/tap plans, insert positions, background picks)
// — this module only covers what lists add: metadata identity (rows carry
// no stream URL) and run-coverage taps ("from that song onwards").
//
// Mix rows resolve by songId/youtubeId/trackKey only — never externalId.
// Remote rows fall back to their iTunes id as externalId, like search rows.
// This module stays dependency-free (one erased type import) so the
// node:test suite next to it executes the EXACT decisions the player runs.
// --------------------------------------------------------------------------

import type { PlaySongDto } from "../types";

/** Minimal row shape the helpers need — `CollectionTrack` satisfies it. */
export interface ListQueueTrack {
  title: string;
  artist: string;
  album?: string;
  artwork?: string;
  /** Raw duration string (seconds). Empty string if unknown. */
  duration: string;
  songId?: string;
  youtubeId?: string;
  externalId?: string;
  trackKey?: string;
}

/**
 * `/song/play` payload for a list row, or null when the row carries no
 * usable identity (unplayable: skipped always, never resolved, never tapped
 * into). Priority is server id first, then YouTube id, then track key;
 * remote rows fall back to their iTunes id as externalId. Mix callers pass
 * `allowExternalId: false` so a mix row can never resolve as external —
 * mix rows always carry one of the first three (the mix mapper drops rows
 * without any), so the flag only bites on malformed input.
 */
export function buildListTrackPayload(
  track: ListQueueTrack,
  opts?: { allowExternalId?: boolean },
): PlaySongDto | null {
  if (track.songId) return { songId: track.songId };
  const allowExternalId = opts?.allowExternalId ?? true;
  const identity =
    track.youtubeId ||
    track.trackKey ||
    (allowExternalId ? track.externalId : undefined);
  if (!identity) return null;
  const seconds = Number(track.duration);
  const base = {
    trackName: track.title,
    artistName: track.artist,
    image: track.artwork,
    duration:
      Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
    albumName: track.album ?? undefined,
  };
  if (track.youtubeId) return { ...base, youtubeId: track.youtubeId };
  if (track.trackKey) return { ...base, trackKey: track.trackKey };
  return { ...base, externalId: identity };
}

export type ListTapAction =
  /** No joinable run covers the tap: start the list from the tapped song. */
  | { action: "rebuild" }
  /** The tapped song's resolved copy is live: skip to it by identity. */
  | { action: "skip-live"; songId: string }
  /** Join (or start) the entry pipeline, then skip to the inserted copy. */
  | { action: "resolve-then-skip"; listIndex: number }
  /** The row carries no playable identity: toast, touch nothing. */
  | { action: "unplayable" };

/** Entry states the tap planner reads — the store's status or "no entry". */
export type ListTapEntryStatus =
  | "waiting"
  | "resolving"
  | "inserting"
  | "ready"
  | "failed"
  | null;

/**
 * Where a list tap goes. `runCovers` is false when no joinable run for this
 * list exists, when the run belongs to another list, or when the tapped
 * index lies outside the run's covered range (lists play from the tapped
 * song onwards, so earlier songs are not in the run). A ready entry whose
 * resolved song left the live queue (manual removal) rebuilds from the tap;
 * any other non-ready entry resolves first, then skips.
 */
export function planListTap(args: {
  runCovers: boolean;
  resolvable: boolean;
  entryStatus: ListTapEntryStatus;
  listIndex: number;
  liveSongIds: readonly (string | null)[];
  songId: string | null;
}): ListTapAction {
  const { runCovers, resolvable, entryStatus, listIndex, liveSongIds, songId } =
    args;
  if (!runCovers) return { action: "rebuild" };
  if (!resolvable) return { action: "unplayable" };
  if (entryStatus === "ready") {
    if (songId !== null && liveSongIds.includes(songId)) {
      return { action: "skip-live", songId };
    }
    return { action: "rebuild" };
  }
  if (entryStatus === null) return { action: "rebuild" };
  return { action: "resolve-then-skip", listIndex };
}
