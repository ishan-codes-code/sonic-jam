import TrackPlayer from "@rntp/player";
import { resolveStream } from "../api/playbackApi";
import { usePlaybackStore } from "../store/usePlaybackStore";
import { useJobStore } from "../store/useJobStore";
import { useListQueueStore } from "../store/useListQueueStore";
import type { ListEntryStatus } from "../store/useListQueueStore";
import { createPlaybackTrack } from "../utils/playbackHelpers";
import {
  isManualSource,
  isPlaylistOrderValid,
  nextBackgroundPick,
  pendingInsertPosition,
} from "../utils/playOrder";
import {
  applyQueueReorder,
  syncQueuePlayOrderAfterDrawerMove,
  type QueueReorderRun,
} from "./playlistReorder";
import type { PlayOrderPlan, PlayOrderItem } from "../utils/playOrder";
import {
  isJobPollingCancelled,
  JobPollingCancelledError,
} from "./jobCancellation";
import type {
  PlaybackTrack,
  PlaySongDto,
  Song,
} from "../types";

// --------------------------------------------------------------------------
// List-mode resolve-ahead playback (albums, remote collections, mixes).
//
// A list's rows carry metadata but no stream URL, so each one resolves
// through the SAME single-song pipeline radio uses (`resolveStream`, then
// `createPlaybackTrack`) — but as a list mode that is not radio: no iTunes
// enrichment (row metadata is already there), no re-seed, no tail trim, and
// unplayed list songs are never dropped. The start track resolves first and
// plays immediately; the rest resolve one at a time in current play order
// and slot into the native queue at their live-derived play-order positions
// as they complete. List order holds even when a later song resolves first
// (a tap resolving ahead of the background chain): every commit positions
// from the live queue, never from completion order. A failed song is
// skipped — recorded on its entry, retried when tapped.
//
// Module-level run state (not per-hook), mirroring playlistPendingService:
// a playList()/play()/playPlaylist()/stop() from ANY component — or a
// server switch — invalidates in-flight resolutions before they can touch a
// replaced queue. Entry lifecycle: waiting → resolving → inserting → ready,
// with failed for terminal failures. Statuses live in useListQueueStore (so
// skip availability and the drawer footer stay reactive); pipeline
// ownership lives on the run (taps join in-flight work — one resolve, one
// insertion per entry).
//
// Shuffle reuses the playOrder.ts planners through the shared reorder core
// (applyQueueReorder): queued songs move, waiting songs follow the
// republished play order, the current song is never touched.
// --------------------------------------------------------------------------

export interface ListRun {
  runId: number;
  listId: string;
  /** Covered range is [startIndex, total): lists play from the tap onwards. */
  startIndex: number;
  total: number;
  /** `/song/play` payload per list index (length total; null = unplayable). */
  payloads: (PlaySongDto | null)[];
  /** Resolved song id per list index ("" until resolved) for live→slot mapping. */
  songIds: string[];
  /** List indices in current play order (length total; identity when unshuffled). */
  playOrder: number[];
  /**
   * True once the initial queue has settled (loaded, or definitively
   * unloadable with background work kicked off). Taps join entry pipelines
   * only on joinable runs; anything earlier rebuilds the list instead of
   * inserting into a queue that is about to be replaced.
   */
  joinable: boolean;
  /**
   * Tail of the per-run insertion chain (same handoff as the playlist runs):
   * each insert phase awaits the previous one, so positions always derive
   * from a live snapshot no other insert is shifting.
   */
  insertChain: Promise<void>;
  /**
   * Owned resolve→insert pipelines by list index. Claimed synchronously:
   * joiners await them instead of starting their own. Cleared on terminal
   * failure so a retry starts fresh; kept once fulfilled so late joiners
   * reuse the track.
   */
  pipelines: Map<number, Promise<PlaybackTrack>>;
}

let listRunId = 0;
let activeListRun: ListRun | null = null;

/**
 * Start tracking a list load, superseding any previous run. The run starts
 * non-joinable: taps rebuild until markListRunJoinable publishes the
 * settled queue.
 */
export function startListRun(
  listId: string,
  total: number,
  startIndex: number,
  payloads: readonly (PlaySongDto | null)[],
  playOrder: readonly number[],
): ListRun {
  const run: ListRun = {
    runId: ++listRunId,
    listId,
    startIndex: Math.max(0, Math.min(startIndex, Math.max(0, total - 1))),
    total,
    payloads: [...payloads],
    songIds: new Array(total).fill(""),
    playOrder: isPlaylistOrderValid(playOrder, total)
      ? [...playOrder]
      : Array.from({ length: total }, (_, i) => i),
    joinable: false,
    insertChain: Promise.resolve(),
    pipelines: new Map(),
  };
  activeListRun = run;
  return run;
}

export function getActiveListRun(): ListRun | null {
  return activeListRun;
}

export function isListRunCurrent(run: ListRun | null | undefined): boolean {
  return !!run && activeListRun?.runId === run.runId;
}

/** True when taps may join this run's entry pipelines. */
export function isListRunJoinable(run: ListRun | null | undefined): boolean {
  if (!run) return false;
  return isListRunCurrent(run) && run.joinable;
}

/** True when the run covers `listIndex` for resolution and taps. */
export function listRunCoversIndex(run: ListRun, listIndex: number): boolean {
  return (
    listIndex >= run.startIndex &&
    listIndex < run.total &&
    listIndex < run.payloads.length
  );
}

/**
 * Publish the run for tap-joining once its initial queue has settled.
 * No-op on a superseded run. Never throws.
 */
export function markListRunJoinable(run: ListRun): void {
  if (!isListRunCurrent(run)) return;
  run.joinable = true;
}

/**
 * Invalidate the active run. Runs synchronously inside
 * play()/playPlaylist()/playList()/stop() and the session resets. Never
 * throws. (The waiting-track store resets separately via resetListQueue,
 * mirroring radio's cancel/reset pair.)
 */
export function cancelListQueueWork(): void {
  listRunId++;
  activeListRun = null;
}

/** Clear the waiting-track store (entries + active flag) together with the run. */
export function resetListQueue(): void {
  useListQueueStore.getState().reset();
}

/**
 * Mark a list entry ready with its resolved song id, without inserting: the
 * start-track path calls this once the initial queue lands (its track is
 * already in the queue). No-op on a superseded run or an unknown index.
 */
export function markListEntryReady(
  run: ListRun,
  listIndex: number,
  songId: string,
): void {
  if (!isListRunCurrent(run)) return;
  if (listIndex < 0 || listIndex >= run.total) return;
  run.songIds[listIndex] = songId;
  useListQueueStore.getState().updateEntryStatus(listIndex, "ready");
}

/**
 * Reassign the run's play order after a reorder (shuffle toggle, tap
 * reshuffle, drawer move). Anything but a permutation of the run's indices,
 * or a superseded run, is rejected — the previous order stays. Returns
 * whether the order was taken.
 */
export function setListPlayOrder(
  run: ListRun,
  playOrder: readonly number[],
): boolean {
  if (!isListRunCurrent(run)) return false;
  if (!isPlaylistOrderValid(playOrder, run.playOrder.length)) return false;
  run.playOrder = [...playOrder];
  return true;
}

/**
 * Run a native-queue reorder serialized with the run's background inserts
 * (same link handoff as the entry pipelines): a toggle can never compute
 * moves against a queue an insert is shifting, and an insert can never land
 * mid-reorder at a stale position. In-flight downloads are neither
 * cancelled nor restarted — they simply wait their turn. Resolves false
 * when the run went stale before acquiring. Never blocks across runs.
 */
export async function withListInsertChain(
  run: ListRun,
  op: () => Promise<void>,
): Promise<boolean> {
  const previousInsert = run.insertChain;
  let releaseInsert!: () => void;
  run.insertChain = new Promise<void>((resolve) => {
    releaseInsert = resolve;
  });
  await previousInsert;
  try {
    if (!isListRunCurrent(run)) return false;
    await op();
    return true;
  } finally {
    releaseInsert();
  }
}

function setEntryStatus(run: ListRun, listIndex: number, status: ListEntryStatus): void {
  if (!isListRunCurrent(run)) return;
  useListQueueStore.getState().updateEntryStatus(listIndex, status);
}

/**
 * Resolve one list entry through the shared single-song pipeline (ready or
 * job-poll, busy retries and timeouts included). A failed entry retries on
 * the next call. Throws the resolve error, or JobPollingCancelledError when
 * the run was superseded or the server switched. Touches no queue state —
 * the start-track path inserts the result into the initial queue itself,
 * while background and tap paths go through ensureListEntryInserted.
 * `isCurrent` (the starting op's currency check) gates the pending-job
 * pointer: background resolutions register their jobs for the Processing
 * tab but never touch it. `onJob` lets the start path toast the download.
 */
export async function resolveListEntry(
  run: ListRun,
  listIndex: number,
  opts?: { isCurrent?: () => boolean; onJob?: (jobId: string) => void },
): Promise<{ song: Song; playbackToken: string }> {
  const payload = run.payloads[listIndex];
  if (!payload) {
    throw new Error("List entry has no playable identity");
  }
  if (!isListRunCurrent(run)) {
    throw new JobPollingCancelledError();
  }
  const store = useListQueueStore.getState();
  const entry = store.entries.find((item) => item.listIndex === listIndex);
  if (entry && (entry.status === "waiting" || entry.status === "failed")) {
    store.updateEntryStatus(listIndex, "resolving");
  }
  try {
    const resolved = await resolveStream(payload, {
      // NOTE: onJob fires synchronously right after resolveStream's own
      // generation check, so the job registration below can only ever run
      // while fresh — no check needed. The pending-job pointer belongs to
      // the starting op only (see opts).
      onJob: (jobId) => {
        useJobStore.getState().addJob(jobId, { payload });
        if (opts?.isCurrent?.()) {
          usePlaybackStore.getState().setPendingJobId(jobId);
        }
        opts?.onJob?.(jobId);
      },
    });
    if (!isListRunCurrent(run)) {
      throw new JobPollingCancelledError();
    }
    return resolved;
  } catch (error) {
    if (!isListRunCurrent(run) || isJobPollingCancelled(error)) {
      throw error;
    }
    setEntryStatus(run, listIndex, "failed");
    throw error;
  }
}

/**
 * Resolve one list entry and insert it at its play-order position, joining
 * the in-flight pipeline when one exists. The claim is synchronous: the
 * first caller owns the pipeline while every later caller (background
 * chain, tap, double tap) awaits the same promise — one resolve per entry,
 * one native insertion per entry, no competing rebuilds. The entry reads
 * ready only after the insertion succeeds; terminal failure releases
 * ownership so a retry starts fresh. Throws the resolve/insert error, or
 * JobPollingCancelledError when the run was superseded or the server
 * switched (stale work never inserts into, marks, or notifies a replaced
 * queue). Callers join joinable runs only (see isListRunJoinable).
 */
export function ensureListEntryInserted(
  run: ListRun,
  listIndex: number,
  opts?: { isCurrent?: () => boolean; onJob?: (jobId: string) => void },
): Promise<PlaybackTrack> {
  if (!run.payloads[listIndex]) {
    return Promise.reject(new Error("List entry has no playable identity"));
  }
  if (!isListRunCurrent(run)) {
    return Promise.reject(new JobPollingCancelledError());
  }
  const inFlight = run.pipelines.get(listIndex);
  if (inFlight) return inFlight;
  const status = useListQueueStore
    .getState()
    .entries.find((item) => item.listIndex === listIndex)?.status;
  if (status === "ready") {
    // Only the start-track path marks ready without a pipeline, and its
    // track is already in the queue: reject loudly rather than inserting a
    // duplicate. (The tap path skips ready entries before reaching here.)
    return Promise.reject(new Error("List entry is already inserted"));
  }
  const pipeline = runListEntryPipeline(run, listIndex, opts);
  run.pipelines.set(listIndex, pipeline);
  // Release ownership on terminal failure so a retry starts fresh (clearing
  // a dead run's entry is harmless). Fulfilled pipelines stay: late joiners
  // reuse the inserted track. This branch also guarantees the rejection is
  // always handled, even with no joiners.
  void pipeline.then(undefined, () => {
    if (run.pipelines.get(listIndex) === pipeline) {
      run.pipelines.delete(listIndex);
    }
  });
  return pipeline;
}

async function runListEntryPipeline(
  run: ListRun,
  listIndex: number,
  opts?: { isCurrent?: () => boolean; onJob?: (jobId: string) => void },
): Promise<PlaybackTrack> {
  try {
    const resolved = await resolveListEntry(run, listIndex, opts);
    if (!isListRunCurrent(run)) {
      throw new JobPollingCancelledError();
    }
    // Serialize the insert phase per run: the link handoff is synchronous,
    // so exactly one pipeline inserts at a time and each position derives
    // from a live snapshot that already includes every earlier insertion.
    // Stale waiters pass through, then throw at the currency check below.
    const previousInsert = run.insertChain;
    let releaseInsert!: () => void;
    run.insertChain = new Promise<void>((resolve) => {
      releaseInsert = resolve;
    });
    await previousInsert;
    try {
      if (!isListRunCurrent(run)) {
        throw new JobPollingCancelledError();
      }
      setEntryStatus(run, listIndex, "inserting");
      const track = await createPlaybackTrack(
        resolved.song,
        resolved.playbackToken,
      );
      if (!isListRunCurrent(run)) {
        throw new JobPollingCancelledError();
      }
      usePlaybackStore.getState().addTrackToMap(track);
      const [queue, activeIndex] = await Promise.all([
        TrackPlayer.getQueue(),
        TrackPlayer.getActiveMediaItemIndex(),
      ]);
      if (!isListRunCurrent(run)) {
        throw new JobPollingCancelledError();
      }
      const { trackMap } = usePlaybackStore.getState();
      // Live-derived position: before the first live list item ranked after
      // this entry in play order (else at the end), never ahead of the
      // upcoming manual picks. Removed songs are simply not live.
      const position = pendingInsertPosition({
        liveItems: (queue as PlaybackTrack[]).map((item) => ({
          songId: item.mediaId ?? item.song?.id ?? null,
          manual: isManualSource(
            item.mediaId ? trackMap[item.mediaId]?.source : undefined,
          ),
        })),
        activeIndex: activeIndex ?? null,
        playlistSongIds: run.songIds,
        playOrder: run.playOrder,
        playlistIndex: listIndex,
      });
      await TrackPlayer.insertMediaItem(position, track as any);
      if (!isListRunCurrent(run)) {
        throw new JobPollingCancelledError();
      }
      run.songIds[listIndex] = resolved.song.id;
      setEntryStatus(run, listIndex, "ready");
      usePlaybackStore.getState().notifyQueueUpdate();
      return track;
    } finally {
      releaseInsert();
    }
  } catch (error) {
    if (!isListRunCurrent(run) || isJobPollingCancelled(error)) {
      throw error;
    }
    setEntryStatus(run, listIndex, "failed");
    throw error;
  }
}

/**
 * Fire-and-forget background resolution of several entries, strictly one at
 * a time in current play order: each entry's resolve starts only after the
 * previous entry has fully landed (or terminally failed), so queued entries
 * never burn their poll timeout while waiting, and one failed download
 * never starves the rest of the list. The next entry is re-picked from the
 * CURRENT play order after every entry settles, so a toggle that lands
 * mid-download redirects the rest of the queue; the in-flight entry is
 * never cancelled. Taps bypass the queue — ensure() starts (or joins)
 * immediately — and the chain simply joins tap-owned pipelines when it
 * reaches them. Stops silently on a superseded run. Never throws.
 */
export function resolveListEntriesInBackground(
  run: ListRun,
  listIndices: readonly number[],
): void {
  const remaining = new Set(listIndices);
  void (async () => {
    while (remaining.size > 0) {
      if (!isListRunCurrent(run)) return;
      const next = nextBackgroundPick(remaining, run.playOrder);
      if (next === null) return;
      remaining.delete(next);
      try {
        await ensureListEntryInserted(run, next);
      } catch (error) {
        if (!isListRunCurrent(run) || isJobPollingCancelled(error)) return;
        // Recorded on the entry (tap retries); continue with the next one.
      }
    }
  })();
}

function listRunAdapter(run: ListRun): QueueReorderRun {
  return {
    getSongIds: () => run.songIds,
    getPlayOrder: () => run.playOrder,
    isCurrent: () => isListRunCurrent(run),
    isJoinable: () => isListRunJoinable(run),
    setPlayOrder: (next) => setListPlayOrder(run, next),
    withChain: (op) => withListInsertChain(run, op),
  };
}

/**
 * Move-only reorder for list mode, through the shared reorder core: same
 * lock + insert-chain discipline, per-move currency checks, track sleep
 * timer re-arm, and joint queue+index publish as the playlist path.
 */
export async function applyListReorder(
  run: ListRun,
  plan: (
    items: PlayOrderItem[],
    activeIndex: number,
    playOrder: readonly number[],
  ) => PlayOrderPlan | null,
  label: string,
  emptyQueuePlan?: () => number[] | null,
): Promise<void> {
  await applyQueueReorder(listRunAdapter(run), "list", plan, label, emptyQueuePlan);
}

/** Drawer-move play-order sync for list mode (no-op unless a list run is active). */
export async function syncListPlayOrderAfterDrawerMove(): Promise<void> {
  await syncQueuePlayOrderAfterDrawerMove("list", () => {
    const run = getActiveListRun();
    if (!run) return null;
    return listRunAdapter(run);
  });
}
