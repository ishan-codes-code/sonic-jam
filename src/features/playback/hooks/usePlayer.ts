import TrackPlayer from "@rntp/player";
import { useCallback, useRef } from "react";
import { recreatePlayer, setupPlayer } from "../services/playerSetup";
import { isNativePlayerDead, waitForNativeQueue } from "../services/nativeSync";
import { resolveStream } from "../api/playbackApi";
import { sendTasteSignal } from "../api/recommendationApi";
import { RepeatManager } from "../services/repeatManager";
import {
  cancelSmartQueueWork,
  ensureSmartQueueActive,
  reseedRadioForIntentChange,
  resetSmartQueueRadio,
  startSmartQueueRadio,
  trimTailForSongTap,
} from "../services/smartQueueService";
import { usePlaybackStore } from "../store/usePlaybackStore";
// Leaf store import (never the lyrics barrel): the barrel pulls in the
// lyrics components, which import this hook — that cycle must not form.
import { useLyricsViewStore } from "../../lyrics/store/useLyricsViewStore";
import { useJobStore } from "../store/useJobStore";
import type {
  PlaySongDto,
  PlaybackTrack,
  PlaylistTrack,
  Song,
  TrackSource,
} from "../types";
import { createPlaybackTrack } from "../utils/playbackHelpers";
import {
  formatManualMediaId,
  freshTapTarget,
  hasUsableStreamUrl,
  nearestReadyIndex,
  normalizeJobId,
  partitionPlaylistTracks,
} from "../utils/streamHelpers";
import {
  cancelPlaylistResolution,
  ensurePlaylistEntryInserted,
  getActivePlaylistRun,
  getPlaylistEntryState,
  isPlaylistRunCurrent,
  isPlaylistRunJoinable,
  markPlaylistEntryReady,
  markPlaylistRunJoinable,
  resolvePlaylistEntry,
  resolvePlaylistEntriesInBackground,
  setPlaylistPlayOrder,
  startPlaylistRun,
  withPlaylistInsertChain,
  type PlaylistPendingDeps,
  type PlaylistRun,
} from "../services/playlistPendingService";
import {
  buildStartOrder,
  classifyPlayOrderItems,
  firstReadyInPlayOrder,
  isManualSource,
  planTapReshuffle,
  planToggleOff,
  planToggleOn,
  shuffleArray,
  type PlayOrderItem,
  type PlayOrderPlan,
} from "../utils/playOrder";
import { resolveJob } from "../services/jobResolver";
import {
  clearCachedQueueSnapshot,
  setCachedQueueSnapshot,
} from "../utils/queueSnapshotCache";
import { ensureFreshToken } from "@/features/auth/utils/tokenManager";
import { toastImperative } from "@/features/Toast/utils/toastSingleton";
import {
  cancelAllJobPolling,
  isJobPollingCancelled,
} from "../services/pollingResolver";

// Production effects for playlist pending-track pipelines: the shared job
// poller, job registration, track building, track-map mirror + queue
// revision, and the live queue snapshot/insert calls.
const playlistPendingDeps: PlaylistPendingDeps<Song, PlaybackTrack> = {
  pollJob: (jobId, shouldAbort) => resolveJob(jobId, undefined, shouldAbort),
  registerJob: (jobId, songId) =>
    useJobStore.getState().addJob(jobId, { payload: { songId } }),
  createTrack: (song, playbackToken) =>
    createPlaybackTrack(song, playbackToken),
  addTrackToMap: (track) => usePlaybackStore.getState().addTrackToMap(track),
  getLiveQueueSnapshot: async () => {
    const [queue, activeIndex] = await Promise.all([
      TrackPlayer.getQueue(),
      TrackPlayer.getActiveMediaItemIndex(),
    ]);
    const { trackMap } = usePlaybackStore.getState();
    return {
      items: (queue as PlaybackTrack[]).map((item) => ({
        songId: item.mediaId ?? item.song?.id ?? null,
        manual: isManualSource(
          item.mediaId ? trackMap[item.mediaId]?.source : undefined,
        ),
      })),
      activeIndex: activeIndex ?? null,
    };
  },
  insertNativeTrack: async (position, track) => {
    await TrackPlayer.insertMediaItem(position, track as any);
  },
  notifyQueueUpdate: () => usePlaybackStore.getState().notifyQueueUpdate(),
};

// ── Mutex: serialize playNext / addToQueue ops ──────────────────────
// Module-level: every song card calls usePlayer() itself, so a per-hook
// ref would give each card its own lock and taps on different cards would
// not serialize. Each op chains onto the previous one via .current.
const queueOpLock = { current: Promise.resolve() };

// ── Ticket chain: order manual inserts by tap order ─────────────────
// Module-level like the lock above: playNext and addToQueue share one
// chain across all hook instances. Each op takes the current tail before
// resolving, then awaits it after resolving, so inserts run in tap order
// even when a later tap resolves first. Resolves stay parallel.
const manualTicketTail = { current: Promise.resolve() };

// ── Manual media ids ────────────────────────────────────────────
// Play Next / Add to Queue copies carry unique media ids (format owned by
// streamHelpers, defined once), so a manual copy never shares its trackMap
// entry with a playlist copy of the same song: only the added copy reads
// manual, and the playlist copy keeps its play-order slot. The queue is
// in-memory per app start, so a module counter is unique enough.
let manualMediaIdSeq = 0;

function nextManualMediaId(songId: string): string {
  manualMediaIdSeq += 1;
  return formatManualMediaId(songId, manualMediaIdSeq);
}

// ── Play order: live-queue snapshot for the shuffle planners ────────
// Song identity mirrors the drawer's live lookup (mediaId, then the attached
// song id); manuals are playNext/addToQueue picks by trackMap source. Songs
// the run never listed (appended outside the playlist, or manual picks under
// unique ids) classify as manual through classifyPlayOrderItems, so they
// stay put instead of joining a permutation they have no slot in.
function liveQueueSongIds(queue: readonly PlaybackTrack[]): (string | null)[] {
  return queue.map((item) => item.mediaId ?? item.song?.id ?? null);
}

function classifyLiveQueue(
  queue: readonly PlaybackTrack[],
  trackMap: Record<string, PlaybackTrack>,
  songIds: readonly string[],
): PlayOrderItem[] {
  const manualFlags = queue.map((item) => {
    const source = item.mediaId ? trackMap[item.mediaId]?.source : undefined;
    return isManualSource(source);
  });
  return classifyPlayOrderItems(liveQueueSongIds(queue), manualFlags, songIds);
}

// Module-scope lock runner so the reorder core below (not a hook) serializes
// with the manual ops: same chain, same never-rejects guarantee.
async function runWithQueueOpLock(op: () => Promise<void>): Promise<void> {
  const run = queueOpLock.current.then(op);
  queueOpLock.current = run.then(
    () => undefined,
    () => undefined,
  );
  await run;
}

// ── Play order: apply a reorder plan to the live native queue ───────
// Shared core for shuffle toggles and tap reshuffles. Holds the queue-op
// lock AND the run's insert chain (strictly in that order — entry pipelines
// take the insert chain only, manual ops the queue lock only — so no cycle),
// re-reads the live queue inside both, plans from that snapshot, and applies
// moveMediaItem steps only. The active item is never selected (its index may
// shift as other items move around it); a superseding play/stop/switch aborts
// via the per-move currency check before any step can land in a replaced
// queue. A null plan (shuffle flipped back while queued) bails silently. An
// empty native queue republishes the run's order with no moves when the
// caller passes an empty-queue plan (toggles).
async function applyPlaylistReorder<S, T>(
  run: PlaylistRun<S, T>,
  plan: (
    items: PlayOrderItem[],
    activeIndex: number,
    playOrder: readonly number[],
  ) => PlayOrderPlan | null,
  label: string,
  emptyQueuePlan?: () => number[] | null,
): Promise<void> {
  await runWithQueueOpLock(async () => {
    await withPlaylistInsertChain(run, async () => {
      const queue = (await TrackPlayer.getQueue()) as PlaybackTrack[];
      const activeIndex = await TrackPlayer.getActiveMediaItemIndex();
      if (!isPlaylistRunCurrent(run)) return;
      if (
        queue.length === 0 ||
        activeIndex === null ||
        activeIndex === undefined
      ) {
        // Empty native queue on a joinable run (toggled before anything
        // resolved, or everything removed): no moves possible, but the
        // run's order still follows the setting so pending inserts and
        // background picks resolve in the order asked for. Only callers
        // passing an empty-queue plan (toggles) republish here; anything
        // else bails silently, as before.
        if (
          queue.length === 0 &&
          emptyQueuePlan &&
          isPlaylistRunJoinable(run) &&
          usePlaybackStore.getState().queueType === "playlist"
        ) {
          let next: number[] | null;
          try {
            next = emptyQueuePlan();
          } catch (error) {
            console.warn(
              `[usePlayer] ${label}: cannot plan empty-queue order:`,
              error,
            );
            return;
          }
          if (next && !setPlaylistPlayOrder(run, next)) {
            console.warn(`[usePlayer] ${label}: rejected empty-queue order`);
          }
        }
        return;
      }
      const store = usePlaybackStore.getState();
      if (store.queueType !== "playlist") return;
      const items = classifyLiveQueue(queue, store.trackMap, run.songIds);
      let reorder: PlayOrderPlan | null;
      try {
        reorder = plan(items, activeIndex, run.playOrder);
      } catch (error) {
        console.warn(`[usePlayer] ${label}: cannot plan reorder:`, error);
        return;
      }
      if (!reorder) return;
      for (const move of reorder.moves) {
        if (!isPlaylistRunCurrent(run)) return;
        await TrackPlayer.moveMediaItem(move.from, move.to);
      }
      // Always mirrored (even with no moves): a no-op toggle still heals any
      // slot drift by re-deriving live slots from the live queue.
      setPlaylistPlayOrder(run, reorder.playOrder);
      if (!isPlaylistRunCurrent(run)) return;
      // Publish the new live queue and index together: iOS emits no
      // transition for reorders (Android may), so skip availability, the
      // drawer seed, and the list follow from here, not from an event.
      let liveActive: number | null = null;
      try {
        const [freshQueue, rawActive] = await Promise.all([
          TrackPlayer.getQueue(),
          TrackPlayer.getActiveMediaItemIndex(),
        ]);
        if (typeof rawActive === "number") {
          liveActive = rawActive;
          store.setActiveIndex(rawActive);
          setCachedQueueSnapshot({
            queue: freshQueue,
            activeIndex: rawActive,
          });
        }
      } catch {
        // Best-effort: the drawer re-reads the live queue on open.
      }
      // A track sleep timer targets an absolute index, and moves across the
      // active item (toggle-off reordering earlier songs before it) shift
      // which item that index points at — re-arm on the settled current
      // item. Time timers are unaffected. The timer type reads fresh: the
      // trigger event may have cleared it mid-reorder.
      if (usePlaybackStore.getState().sleepTimer?.type === "track") {
        try {
          TrackPlayer.sleepAfterMediaItemAtIndex(
            liveActive === null ? undefined : liveActive,
          );
        } catch (error) {
          console.warn(
            `[usePlayer] ${label}: failed to re-arm track sleep timer:`,
            error,
          );
        }
      }
      store.notifyQueueUpdate();
    });
  });
}

export function usePlayer() {
  const isSettingUp = useRef(false);

  // Monotonic play-op id: play()/playPlaylist()/stop() bump it so a newer
  // op (or stop) invalidates in-flight retry loops, which then bail instead
  // of writing stale state.
  const playOpRef = useRef(0);

  // ── Helper: Get Store ───────────────────────────────────────────
  const getStore = () => usePlaybackStore.getState();

  // ── Setup ────────────────────────────────────────────────────────
  const ensureSetup = useCallback(async (): Promise<boolean> => {
    if (isSettingUp.current) return false;
    try {
      isSettingUp.current = true;
      const ok = await setupPlayer();
      return ok;
    } finally {
      isSettingUp.current = false;
    }
  }, []);

  // ── Helper: Swallowed loader ───────────────────────────────────
  // A loader throw counts as a dead queue, not a crash: warn and fall
  // through so the queue check / recreate flow decides. Never throws.
  const tryRebuild = useCallback(
    async (rebuild: () => Promise<void>): Promise<void> => {
      try {
        await rebuild();
      } catch (error) {
        console.warn("[usePlayer] native load failed:", error);
      }
    },
    [],
  );

  // ── Helper: Dead-player wait + recreate ──────────────────────────
  // Thin wiring around waitForNativeQueue (see nativeSync.ts): waits for
  // the queue to land before any recreate, then one rebuild per recreate.
  // isCurrent bails the waits as soon as a newer op (or stop) takes over.
  // True = the native queue is non-empty. Callers show the error + bail
  // on false.
  const ensureNativeQueue = useCallback(
    async (
      rebuild: () => Promise<void>,
      isCurrent: () => boolean,
    ): Promise<boolean> => {
      const sleep = (ms: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, ms));
      return waitForNativeQueue({
        getQueueLength: async () => (await TrackPlayer.getQueue()).length,
        recreate: () => recreatePlayer(),
        rebuild: () => tryRebuild(rebuild),
        isCurrent,
        sleep,
      });
    },
    [tryRebuild],
  );

  // ── Core: Enqueue ──────────────────────────────────────────────
  const enqueue = useCallback(
    async (
      payload: PlaySongDto,
      options?: { silent?: boolean; isManualAdd?: boolean },
    ): Promise<PlaybackTrack | undefined> => {
      const store = getStore();
      try {
        const ok = await ensureSetup();
        if (!ok) {
          if (!options?.silent) store.setError("Player setup failed");
          return undefined;
        }

        const { song, playbackToken } = await resolveStream(payload, {
          onJob: (jobId) => {
            useJobStore.getState().addJob(jobId, { payload });
            toastImperative.show({
              type: "info",
              text1: "Preparing your track...",
            });
          },
        });

        const track = await createPlaybackTrack(song, playbackToken, {
          isManualAdd: options?.isManualAdd ?? false,
        });

        store.addTrackToMap(track);
        await TrackPlayer.addMediaItem(track as any);

        const queue = await TrackPlayer.getQueue();
        if (queue.length === 1) {
          store.setCurrentSong(song, track);
          store.setDuration(song.duration);
          // The actual backend stream URL — never a guessed path.
          store.setStream(song.streamUrl);
        }

        store.notifyQueueUpdate();
        return track;
      } catch (error: any) {
        // Server switch cancelled the resolve: the session was already reset,
        // so there is no error to report and no toast to show.
        if (isJobPollingCancelled(error)) return undefined;
        if (!options?.silent) {
          console.error("[usePlayer] enqueue error:", error);
          store.setError(error?.message ?? "Failed to add track");
        }
        return undefined;
      }
    },
    [ensureSetup],
  );

  // ── Helper: Resolve & Create Track ──────────────────────────────
  // Both callers are manual ops (Play Next / Add to Queue): their copies
  // carry unique media ids so they never share a trackMap entry with a
  // playlist copy of the same song. Any other source keeps the song id.
  const resolveAndCreateTrack = useCallback(
    async (payload: PlaySongDto, source?: TrackSource) => {
      const store = getStore();
      const { song, playbackToken } = await resolveStream(payload);
      const track = await createPlaybackTrack(song, playbackToken, {
        isManualAdd: true,
        source,
        mediaId: isManualSource(source)
          ? nextManualMediaId(song.id)
          : undefined,
      });
      store.addTrackToMap(track);
      return { song, track };
    },
    [],
  );

  // ── Mutex: serialize manual queue inserts ────────────────────────
  // Two quick adds must not compute the same insert index: without this,
  // two addToQueue taps both land at one index and the second jumps ahead
  // of the first (LIFO). Lock scope is compute + insert only — resolves
  // stay parallel outside the lock, and retries re-acquire per attempt,
  // so nothing can deadlock. The chain itself never rejects: a failed op
  // must not wedge later ops (the caller still sees its own error).
  const withQueueLock = useCallback(
    async (op: () => Promise<void>): Promise<void> => {
      await runWithQueueOpLock(op);
    },
    [],
  );

  // ── Helper: addToQueue insert index ──────────────────────────────
  // First index AFTER the contiguous manual block following the current
  // song, so the new item lands below earlier manual adds but above
  // radio/playlist items. Falls back to currentIndex + 1 when no manual
  // block exists. Sources come from trackMap (native items lose custom
  // props). Reads the live queue, live active index, and live trackMap at
  // call time — call it after the resolve finishes, inside the queue lock.
  const findAddToQueueInsertIndex = useCallback(async (): Promise<number> => {
    const queue = await TrackPlayer.getQueue();
    const currentIndex = (await TrackPlayer.getActiveMediaItemIndex()) ?? -1;
    const { trackMap } = usePlaybackStore.getState();

    let index = currentIndex + 1;
    for (let i = currentIndex + 1; i < queue.length; i++) {
      const mediaId = queue[i].mediaId;
      const source = mediaId ? trackMap[mediaId]?.source : undefined;
      if (source !== "playNext" && source !== "addToQueue") break;
      index = i + 1;
    }
    return index;
  }, []);

  // Play Next — drop immediately after current song
  const playNext = useCallback(
    async (payload: PlaySongDto, source: TrackSource = "playNext") => {
      const store = getStore();
      // No bump — only play()/playPlaylist()/stop() own the op id. A newer
      // op aborts our retry loop instead of running it stale.
      const opId = playOpRef.current;
      const isCurrent = () => playOpRef.current === opId;
      try {
        const ok = await ensureSetup();
        if (!ok) {
          store.setError("Player setup failed");
          return;
        }

        // Ticket before the resolve (resolves stay parallel): the insert
        // below awaits the previous ticket so taps land in tap order. The
        // published tail depends on the previous ticket AND this op's own
        // completion, so a failed op releasing early still waits behind
        // unresolved earlier tickets instead of letting later taps bypass
        // them. Neither promise ever rejects, so the chain can't wedge.
        const prevTicket = manualTicketTail.current;
        let releaseTicket: () => void = () => undefined;
        const ownTicket = new Promise<void>((resolve) => {
          releaseTicket = resolve;
        });
        manualTicketTail.current = prevTicket.then(() => ownTicket);

        // A failed resolve releases its ticket (rethrowing to the handler
        // below) so it never blocks later taps.
        const { song, track } = await resolveAndCreateTrack(
          payload,
          source,
        ).catch((error) => {
          releaseTicket();
          throw error;
        });

        // Re-reads the live index so the retry (after a recreate the queue
        // is empty) degrades to add + play by itself. Serialized with other
        // manual inserts so quick taps land in tap order (newest first).
        const loadNext = async () => {
          await withQueueLock(async () => {
            const currentIndex = await TrackPlayer.getActiveMediaItemIndex();
            if (currentIndex === null || currentIndex === undefined) {
              await TrackPlayer.addMediaItem(track as any);
              await TrackPlayer.play();
            } else {
              await TrackPlayer.insertMediaItem(currentIndex + 1, track as any);
            }
          });
        };

        await prevTicket;
        try {
          await tryRebuild(loadNext);
          if (!(await ensureNativeQueue(loadNext, isCurrent))) {
            console.warn(
              "[usePlayer] playNext: native queue still empty after recreate retries",
            );
            store.setError(
              "Couldn't start playback. Tap the song to try again.",
            );
            return;
          }
        } finally {
          releaseTicket();
        }
        toastImperative.show({
          type: "info",
          text1: "Playing next...",
        });
        store.notifyQueueUpdate();
        // Manual intent only: other sources (if any) never seed the radio.
        if (source === "playNext") {
          const signal = sendTasteSignal(song.id, "play_next");
          reseedRadioForIntentChange(signal, "play_next");
        }
      } catch (error: any) {
        if (isJobPollingCancelled(error)) return;
        console.error("[usePlayer] playNext error:", error);
        store.setError(error?.message ?? "Failed to play next");
      }
    },
    [
      ensureSetup,
      ensureNativeQueue,
      resolveAndCreateTrack,
      tryRebuild,
      withQueueLock,
    ],
  );

  // Add to Queue — insert after the manual block (FIFO among manual adds),
  // above radio/playlist items, on every queue type
  const addToQueue = useCallback(
    async (payload: PlaySongDto, source: TrackSource = "addToQueue") => {
      const store = getStore();
      // No bump — only play()/playPlaylist()/stop() own the op id. A newer
      // op aborts our retry loop instead of running it stale.
      const opId = playOpRef.current;
      const isCurrent = () => playOpRef.current === opId;
      try {
        const ok = await ensureSetup();
        if (!ok) {
          store.setError("Player setup failed");
          return;
        }

        // Ticket before the resolve (resolves stay parallel): the insert
        // below awaits the previous ticket so taps land in tap order. The
        // published tail depends on the previous ticket AND this op's own
        // completion, so a failed op releasing early still waits behind
        // unresolved earlier tickets instead of letting later taps bypass
        // them. Neither promise ever rejects, so the chain can't wedge.
        const prevTicket = manualTicketTail.current;
        let releaseTicket: () => void = () => undefined;
        const ownTicket = new Promise<void>((resolve) => {
          releaseTicket = resolve;
        });
        manualTicketTail.current = prevTicket.then(() => ownTicket);

        // A failed resolve releases its ticket (rethrowing to the handler
        // below) so it never blocks later taps.
        const { song, track } = await resolveAndCreateTrack(
          payload,
          source,
        ).catch((error) => {
          releaseTicket();
          throw error;
        });

        // Index is computed live, after the resolve, inside the queue lock,
        // so quick taps queue up in tap order instead of colliding.
        const loadAppend = async () => {
          await withQueueLock(async () => {
            const index = await findAddToQueueInsertIndex();
            const queue = await TrackPlayer.getQueue();
            if (index >= queue.length) {
              await TrackPlayer.addMediaItem(track as any);
            } else {
              await TrackPlayer.insertMediaItem(index, track as any);
            }

            const after = await TrackPlayer.getQueue();
            if (after.length === 1) {
              // Was empty, start playing
              await TrackPlayer.play();
            }
          });
        };

        await prevTicket;
        try {
          await tryRebuild(loadAppend);
          if (!(await ensureNativeQueue(loadAppend, isCurrent))) {
            console.warn(
              "[usePlayer] addToQueue: native queue still empty after recreate retries",
            );
            store.setError(
              "Couldn't start playback. Tap the song to try again.",
            );
            return;
          }
        } finally {
          releaseTicket();
        }
        toastImperative.show({
          type: "info",
          text1: "Added to queue",
        });
        store.notifyQueueUpdate();
        // Manual intent only: other sources (if any) never seed the radio.
        if (source === "addToQueue") {
          const signal = sendTasteSignal(song.id, "manual_queue");
          reseedRadioForIntentChange(signal, "manual_queue");
        }
      } catch (error: any) {
        if (isJobPollingCancelled(error)) return;
        console.error("[usePlayer] addToQueue error:", error);
        store.setError(error?.message ?? "Failed to add to queue");
      }
    },
    [
      ensureSetup,
      ensureNativeQueue,
      findAddToQueueInsertIndex,
      resolveAndCreateTrack,
      tryRebuild,
      withQueueLock,
    ],
  );

  // ── Queue: Remove from Queue ──────────────────────────────────
  const removeFromQueue = useCallback(async (index: number) => {
    try {
      const queue = await TrackPlayer.getQueue();
      if (index < 0 || index >= queue.length) return;

      await TrackPlayer.removeMediaItem(index);
      getStore().notifyQueueUpdate();
    } catch (error) {
      console.error("[usePlayer] removeFromQueue error:", error);
    }
  }, []);

  // ── Queue: Remove by Song Id ──────────────────────────────────
  // Identity-based removal so playlist edits (which shift positions) can sync
  // the native queue without trusting a stale index. Reads the live queue at
  // call time. Never removes the active item — dropping what is playing would
  // stop/break playback. Manual picks carry unique media ids, so they never
  // match: only the playlist copy goes.
  const removeFromQueueBySongId = useCallback(
    async (songId: string) => {
      try {
        const queue = await TrackPlayer.getQueue();
        const activeIndex = await TrackPlayer.getActiveMediaItemIndex();
        const index = queue.findIndex(
          (t) =>
            (t as PlaybackTrack).mediaId === songId ||
            (t as PlaybackTrack).song?.id === songId,
        );
        if (index === -1) return;
        if (
          activeIndex !== null &&
          activeIndex !== undefined &&
          index === activeIndex
        )
          return;
        await removeFromQueue(index);
      } catch (error) {
        console.error("[usePlayer] removeFromQueueBySongId error:", error);
      }
    },
    [removeFromQueue],
  );

  // ── Extended: Auto-fill ────────────────────────────────────────
  const extendQueue = useCallback(async () => { }, []);

  // ── Core: Play ───────────────────────────────────────────────
  const play = useCallback(
    async (
      payload: PlaySongDto,
      options?: { preserveQueue?: boolean },
    ): Promise<PlaybackTrack | undefined> => {
      const store = getStore();
      const opId = ++playOpRef.current;
      const isCurrent = () => playOpRef.current === opId;
      try {
        const optimisticSong: any = {
          id: "songId" in payload ? payload.songId : `temp_${Date.now()}`,
          trackName: "trackName" in payload ? payload.trackName : "Loading...",
          artists:
            "artistName" in payload ? [{ name: payload.artistName }] : [],
          image: "image" in payload ? payload.image : null,
          duration: "duration" in payload ? payload.duration : 0,
        };
        store.setOptimisticSong(optimisticSong);
        store.setPendingJobId("resolving");

        const shouldPreserveQueue = options?.preserveQueue ?? true;
        const isPlaylistActive =
          store.queueType === "playlist" || store.playlistMeta !== null;
        const forceQueueReplacement = !shouldPreserveQueue || isPlaylistActive;

        if (forceQueueReplacement) {
          resetSmartQueueRadio();
          store.setQueueType("radio");
          store.clearPlaylistMeta();
          // Stop playlist pending-track resolutions: the queue they would
          // insert into is gone, and their tracks belong to no live run.
          cancelPlaylistResolution();
          // ✅ Clear the lock too so stale ops don't run after a hard reset
          queueOpLock.current = Promise.resolve();

          try {
            await TrackPlayer.clear();
          } catch { }
        }

        const ok = await ensureSetup();
        if (!ok) {
          store.setPendingJobId(null);
          store.setError("Player setup failed");
          return undefined;
        }

        if (forceQueueReplacement) {
          store.clearPlaylistMeta();
        }

        const { song, playbackToken } = await resolveStream(payload, {
          onJob: (jobId) => {
            useJobStore.getState().addJob(jobId, { payload });
            store.setPendingJobId(jobId);
            toastImperative.show({
              type: "info",
              text1:
                "Whoops, we don't have this one. Magically resolving the audio stream for you...",
              visibilityTime: 4000,
            });
          },
        });

        store.setPendingJobId(null);
        const track = await createPlaybackTrack(song, playbackToken, {
          isManualAdd: true,
        });

        // Set by loadTrack when the tapped song is already the active item:
        // assigned (not just set) on every run so a recreate retry, which
        // reloads into an empty queue, observably unsets it. resumeMediaId
        // carries the live active copy's media id for currentTrack below.
        let tappedActiveSong = false;
        let resumeMediaId: string | null = null;

        // Re-runnable: on retry after a recreate the queue is empty, so
        // the insert path degrades to setMediaItems by itself. A stale run
        // changes nothing — not even play().
        const loadTrack = async () => {
          if (forceQueueReplacement) {
            if (!isCurrent()) return;
            store.addTrackToMap(track);
            await TrackPlayer.setMediaItems([track]);
          } else {
            // Same module-level lock as manual adds: a tap racing playNext /
            // addToQueue must not compute its position against a shifting
            // queue. Retries re-acquire per attempt like the manual ops do.
            await withQueueLock(async () => {
              if (!isCurrent()) return;
              const queue = await TrackPlayer.getQueue();
              const activeIndex = await TrackPlayer.getActiveMediaItemIndex();
              const target = freshTapTarget(queue, activeIndex, song.id);
              tappedActiveSong = target.action === "resume";
              resumeMediaId =
                tappedActiveSong &&
                activeIndex !== null &&
                activeIndex !== undefined
                  ? (queue[activeIndex]?.mediaId ?? null)
                  : null;
              // Publish here, right before the native load, so retries
              // republish the entry (nothing between the resolve and this
              // load reads it).
              store.addTrackToMap(track);
              if (target.action === "set") {
                await TrackPlayer.setMediaItems([track]);
              } else if (target.action === "resume") {
                // Already playing: no insert — the play() below resumes.
              } else if (target.action === "append") {
                await TrackPlayer.insertMediaItem(queue.length, track as any);
                await TrackPlayer.skipToIndex(queue.length);
              } else {
                await TrackPlayer.insertMediaItem(target.index, track as any);
                await TrackPlayer.skipToIndex(target.index);
              }
            });
            if (!isCurrent()) return;
          }

          await TrackPlayer.play();
        };

        await tryRebuild(loadTrack);
        if (!(await ensureNativeQueue(loadTrack, isCurrent))) {
          // Stale: a newer op (or stop) owns the store — stay silent.
          if (!isCurrent()) return undefined;
          console.warn(
            "[usePlayer] play: native queue still empty after recreate retries",
          );
          store.setError("Couldn't start playback. Tap the song to try again.");
          return undefined;
        }

        // A fresh song tap starts a fresh radio: kill the old session BEFORE
        // trimming, so its in-flight work (including an in-flight re-seed
        // trim, whose claim the reset releases) cannot write into the trim
        // or the new session. Then drop the old upcoming tail (manual picks
        // stay put) and start anchored on the tapped song. Only while
        // current — a failed or superseded tap leaves the old radio
        // untouched, and two quick taps leave only the second song's radio.
        // The playlist path cleared the queue up front, so there is no tail
        // to trim; tapping the active song resumes without touching the
        // queue or the radio session.
        if (!forceQueueReplacement && !tappedActiveSong && isCurrent()) {
          await withQueueLock(async () => {
            // Re-check inside: a newer tap may have superseded us while we
            // waited for the lock.
            if (!isCurrent()) return;
            cancelSmartQueueWork();
            resetSmartQueueRadio();
            try {
              await trimTailForSongTap();
            } catch (error) {
              // The song is already playing: a failed trim must not fail
              // the tap, it just leaves the old tail behind.
              console.warn("[usePlayer] song-tap trim failed:", error);
            }
          });
        }

        if (isCurrent()) {
          // Resume path with a manual copy playing: keep ITS track (unique
          // media id) as currentTrack, not the freshly built one carrying
          // the plain song id — exact-identity highlight and transitions
          // follow currentTrack. The map reads fresh: store writes since the
          // top captured a newer state object than the one held there.
          const currentTrack =
            tappedActiveSong && resumeMediaId
              ? (usePlaybackStore.getState().trackMap[resumeMediaId] ?? track)
              : track;
          store.setCurrentSong(song, currentTrack);
          store.setDuration(song.duration);
        }
        store.notifyQueueUpdate();
        if (isCurrent() && !tappedActiveSong) {
          if (forceQueueReplacement) {
            // No kill-block ran above on this path (the queue was cleared
            // up front instead): cancel + reset here, exactly once per
            // path. Both calls: reset alone does not bump
            // radioGeneration, so in-flight work from the old session
            // could otherwise write into the new one.
            cancelSmartQueueWork();
            resetSmartQueueRadio();
          }
          void startSmartQueueRadio(undefined, song.id);
        }
        if (isCurrent() && tappedActiveSong) {
          // Resume path: the session stays untouched — no cancel, no reset.
          // Just retry radio when it went inactive or starved; with a
          // healthy radio this only tops up the window.
          void ensureSmartQueueActive();
        }

        return track;
      } catch (error: any) {
        if (isJobPollingCancelled(error)) return undefined;
        console.error("[usePlayer] play error:", error);
        store.setPendingJobId(null);
        store.setError(error?.message ?? "Failed to play song");
        toastImperative.show({
          type: "error",
          text1: error?.message ?? "Failed to magically steal the song.",
          visibilityTime: 4000,
        });
        return undefined;
      }
    },
    [ensureSetup, ensureNativeQueue, tryRebuild, withQueueLock],
  );

  // ── Playlist: Play ───────────────────────────────────────────
  // Pending-track aware: ready tracks enqueue immediately in play order
  // (playlist order, or tapped/random first + shuffled rest when shuffle
  // started on) while missing-file tracks (streamUrl '' + jobId) resolve
  // through the shared job poller — the start track awaited, the rest in the
  // background — and slot into the native queue at their play-order positions
  // as they complete. Empty URLs never enter the native queue. Playlists
  // without pending tracks (all R2 playlists) follow the pre-existing path
  // exactly.
  const playPlaylist = useCallback(
    async (
      songs: PlaylistTrack[],
      startIndex: number = 0,
      playlistId: string,
      playbackToken?: string,
    ) => {
      if (!songs.length) return;

      const store = getStore();
      const opId = ++playOpRef.current;
      const isCurrent = () => playOpRef.current === opId;
      const clampedIndex = Math.max(0, Math.min(startIndex, songs.length - 1));
      // Shuffle is read once, up front: a toggle landing mid-load only flips
      // the setting (the incoming queue is not playing yet) and is applied
      // once the run is joinable below.
      const shuffleStart = store.shuffleEnabled;

      // Partition once: playlist positions stay stable for the whole run.
      const partition = partitionPlaylistTracks(songs);
      const readyAt = new Array(songs.length).fill(false);
      for (const entry of partition.ready) readyAt[entry.index] = true;

      // The start position stays in playlist coordinates even when the tapped
      // track is pending: it resolves first, then playback begins there.
      let effectiveStart = clampedIndex;
      const firstSong = songs[clampedIndex];

      try {
        store.setOptimisticSong({
          id: firstSong.id,
          trackName: firstSong.trackName,
          artists: firstSong.artists,
          image: firstSong.image,
          duration: firstSong.duration,
        } as any);
        store.setStatus("loading");

        resetSmartQueueRadio();
        store.setQueueType("playlist");
        store.setPlaylistMeta({ playlistId, total: songs.length });
        // ✅ Clear lock on hard reset
        queueOpLock.current = Promise.resolve();

        const ok = await ensureSetup();
        if (!ok) {
          store.setError("Player setup failed");
          return;
        }

        // Track the run from here: every background resolution below aborts
        // when another playlist (or a single play/stop/switch) supersedes it.
        // The run publishes for tap-joining only once the initial queue has
        // settled (see markPlaylistRunJoinable below).
        const run = startPlaylistRun(
          playlistId,
          songs.length,
          partition.pending.map((entry) => ({
            playlistIndex: entry.index,
            jobId: normalizeJobId(entry.track.jobId) ?? "",
            songId: entry.track.id,
          })),
          playlistPendingDeps,
          {
            songIds: songs.map((song) => song.id),
            // Provisional: tapped start first, the rest shuffled when shuffle
            // started on. Republished from the settled start below (a failed
            // start track falls back to another song).
            playOrder: buildStartOrder(
              songs.length,
              clampedIndex,
              shuffleStart,
              Math.random,
            ),
          },
        );
        const isRunCurrent = () => isPlaylistRunCurrent(run) && isCurrent();

        let token = playbackToken ?? "";
        if (!token && partition.ready.length > 0) {
          try {
            // Any ready track yields the shared playlist token instantly —
            // prefer the start track when it is ready.
            const tokenSong = readyAt[effectiveStart]
              ? songs[effectiveStart]
              : partition.ready[0].track;
            const resolved = await resolveStream({ songId: tokenSong.id });
            token = resolved.playbackToken;
          } catch (e) {
            // Cancellation (e.g. a server switch tore down the queue) must
            // stop the playlist immediately: continuing would rebuild and play
            // stale tracks with an empty token after the reset.
            if (isJobPollingCancelled(e)) return;
            console.warn(
              "[playPlaylist] Could not pre-resolve first track token:",
              e,
            );
          }
        }
        if (!isRunCurrent()) return;

        const resolveRestInBackground = () => {
          resolvePlaylistEntriesInBackground(
            run,
            partition.pending
              .map((entry) => entry.index)
              .filter((index) => index !== effectiveStart),
          );
        };

        // Resolve-then-play when the start track is pending: the queue cannot
        // start on a track with no URL. Failures fall back to the nearest
        // ready track instead of failing the whole playlist.
        let startSong: Song = songs[effectiveStart];
        let startTrack: PlaybackTrack | null = null;
        if (!readyAt[effectiveStart]) {
          const startJobId = normalizeJobId(songs[effectiveStart].jobId);
          if (!startJobId) {
            // Unplayable (no URL, no job): fall back without polling.
            // Shuffled starts fall back in play order (past the failed
            // rank-0 start); unshuffled starts keep today's fallback exactly.
            const fallback = shuffleStart
              ? firstReadyInPlayOrder(run.playOrder, readyAt, 1)
              : nearestReadyIndex(readyAt, effectiveStart + 1);
            if (fallback === -1) {
              // Nothing will load: publish so taps join the background work
              // instead of rebuilding into the same state. A toggle that
              // landed mid-load only flipped the setting, so rebuild the play
              // order from the current setting before the background queue
              // starts resolving in it.
              markPlaylistRunJoinable(run);
              setPlaylistPlayOrder(
                run,
                buildStartOrder(
                  songs.length,
                  effectiveStart,
                  getStore().shuffleEnabled,
                  Math.random,
                ),
              );
              resolveRestInBackground();
              store.setError(
                "This playlist has no playable tracks right now.",
              );
              return;
            }
            effectiveStart = fallback;
            startSong = songs[effectiveStart];
          } else {
            store.setPendingJobId(startJobId);
            toastImperative.show({
              type: "info",
              text1: "Downloading track...",
            });
            try {
              const resolved = await resolvePlaylistEntry(run, effectiveStart);
              if (!isRunCurrent()) return;
              startSong = resolved.song;
              startTrack = await createPlaybackTrack(
                resolved.song,
                resolved.playbackToken,
              );
              if (!isRunCurrent()) return;
              store.addTrackToMap(startTrack);
              // The entry marks ready only after the initial queue lands
              // (see below): until setMediaItems succeeds it is still
              // resolving, never ready.
            } catch (e) {
              if (!isPlaylistRunCurrent(run) || isJobPollingCancelled(e)) {
                return;
              }
              console.warn(
                "[playPlaylist] Start track failed, falling back:",
                e,
              );
              // Shuffled starts fall back in play order (past the failed
              // rank-0 start); unshuffled starts keep today's fallback exactly.
              const fallback = shuffleStart
                ? firstReadyInPlayOrder(run.playOrder, readyAt, 1)
                : nearestReadyIndex(readyAt, effectiveStart + 1);
              if (fallback === -1) {
                store.setPendingJobId(null);
                store.setError(
                  "Couldn't download this track. Try again in a bit.",
                );
                toastImperative.show({
                  type: "error",
                  text1: "Couldn't download this track.",
                });
                // The rest keep resolving in the background; the user can tap
                // them once they land. A toggle that landed while the start
                // track was downloading only flipped the setting, so rebuild
                // the play order from the current setting before the
                // background queue starts resolving in it. The failed start
                // keeps rank 0 — on retry it still lands first.
                markPlaylistRunJoinable(run);
                setPlaylistPlayOrder(
                  run,
                  buildStartOrder(
                    songs.length,
                    effectiveStart,
                    getStore().shuffleEnabled,
                    Math.random,
                  ),
                );
                resolveRestInBackground();
                return;
              }
              effectiveStart = fallback;
              startSong = songs[effectiveStart];
              toastImperative.show({
                type: "error",
                text1:
                  "Couldn't download that track — playing the next available one.",
              });
            } finally {
              if (isCurrent()) store.setPendingJobId(null);
            }
          }
        }
        if (!isRunCurrent()) return;

        // The start settled (tapped, random, or fallback): publish the final
        // play order — settled start first, the rest shuffled when shuffle
        // started on. Identity otherwise, so the order below is today's.
        if (shuffleStart) {
          setPlaylistPlayOrder(
            run,
            buildStartOrder(songs.length, effectiveStart, true, Math.random),
          );
        }

        // Assemble the native queue in play order: ready tracks plus the
        // resolved start track. Unplayable and still-pending tracks stay out.
        const ordered: { playlistIndex: number; track: PlaybackTrack }[] = [];
        for (const entry of partition.ready) {
          const track = await createPlaybackTrack(entry.track, token);
          if (!isRunCurrent()) return;
          store.addTrackToMap(track);
          ordered.push({ playlistIndex: entry.index, track });
        }
        if (startTrack) {
          ordered.push({ playlistIndex: effectiveStart, track: startTrack });
        }
        const playRank = new Map<number, number>(
          run.playOrder.map((playlistIndex, rank) => [playlistIndex, rank]),
        );
        ordered.sort((a, b) => {
          const rankA = playRank.get(a.playlistIndex);
          const rankB = playRank.get(b.playlistIndex);
          return (
            (rankA === undefined ? a.playlistIndex : rankA) -
            (rankB === undefined ? b.playlistIndex : rankB)
          );
        });
        const tracks = ordered.map((item) => item.track);
        const nativeStartIndex = ordered.findIndex(
          (item) => item.playlistIndex === effectiveStart,
        );

        const loadPlaylist = async () => {
          await TrackPlayer.setMediaItems(tracks, nativeStartIndex);
          await TrackPlayer.play();
        };

        await tryRebuild(loadPlaylist);
        if (!(await ensureNativeQueue(loadPlaylist, isCurrent))) {
          // Stale: a newer op (or stop) owns the store — stay silent.
          if (!isCurrent()) return;
          console.warn(
            "[usePlayer] playPlaylist: native queue still empty after recreate retries",
          );
          store.setError("Couldn't start playback. Tap the song to try again.");
          return;
        }

        if (isCurrent()) {
          store.setCurrentSong(startSong, tracks[nativeStartIndex] as any);
          store.setDuration(startSong.duration);
          // The actual backend stream URL — never a guessed path.
          store.setStream(startSong.streamUrl);
        }
        // The initial queue landed: a resolved start track is truly ready
        // now, and taps may join entry pipelines instead of rebuilding.
        // Both calls no-op on a superseded run.
        if (startTrack) markPlaylistEntryReady(run, effectiveStart);
        markPlaylistRunJoinable(run);
        store.notifyQueueUpdate();

        // Pending tracks resolve without blocking playback; each one slots
        // into the native queue (and queue traversal) as it completes.
        resolveRestInBackground();

        // A toggle that landed mid-load — including while the start track was
        // downloading — only flipped the setting (the incoming queue was not
        // playing yet). Apply it now that the run is joinable and the queue
        // has settled. The setting is re-checked inside the reorder locks so
        // a toggle racing this apply wins deterministically instead of
        // diverging setting from order.
        if (isRunCurrent() && getStore().shuffleEnabled !== shuffleStart) {
          try {
            await applyPlaylistReorder(
              run,
              (items, activeIndex, playOrder) => {
                const enabled = getStore().shuffleEnabled;
                if (enabled === shuffleStart) return null;
                return enabled
                  ? planToggleOn({
                      items,
                      activeIndex,
                      playOrder,
                      rand: Math.random,
                    })
                  : planToggleOff({ items, activeIndex, playOrder });
              },
              "delayed shuffle",
            );
          } catch (error) {
            console.error("[playPlaylist] delayed shuffle error:", error);
          }
        }
      } catch (error) {
        if (isJobPollingCancelled(error)) return;
        console.error("[playPlaylist]", error);
        store.setError("Failed to play playlist");
      }
    },
    [ensureSetup, ensureNativeQueue, tryRebuild],
  );

  const pause = useCallback(() => {
    try {
      TrackPlayer.pause();
    } catch (error) {
      console.warn("[usePlayer] pause error:", error);
    }
  }, []);

  const resume = useCallback(async () => {
    try {
      await TrackPlayer.play();
    } catch (error) {
      console.warn("[usePlayer] resume error:", error);
    }
    // Dead service: play() above was a silent no-op. Recreate and reset
    // the now-false UI to idle instead of leaving the button stuck.
    if (await isNativePlayerDead()) {
      await recreatePlayer();
      const store = getStore();
      store.clearCurrentSong();
      store.clearStream();
      store.setStatus("idle");
    }
  }, []);

  const seek = useCallback(async (seconds: number): Promise<boolean> => {
    // Commits immediately: no debug reads, no artificial settle delay —
    // tap-to-seek lyrics and the seek bar both need the new position now.
    // Returns whether the seek landed so callers can react to failure
    // (PlayerSeek only installs its post-release hold on a real seek).
    try {
      await TrackPlayer.seekTo(Math.max(0, seconds));
      return true;
    } catch (error) {
      if (__DEV__) console.warn('[player] seek failed', error);
      return false;
    }
  }, []);

  const stop = useCallback(() => {
    // Invalidate in-flight play retry loops so they bail silently instead
    // of writing stale state after the reset.
    playOpRef.current++;
    // The shuffle setting outlives the session: kept until turned off or the
    // app restarts — the next playlist starts shuffled when it is on.
    const shuffleEnabled = getStore().shuffleEnabled;
    cancelPlaylistResolution();
    // Session end (logout calls stop via AuthGuard): invalidate in-flight
    // smart-queue work and clear its store (tracks, consumedIds) together
    // with the native queue, like server switch and admin reset already do.
    cancelSmartQueueWork();
    resetSmartQueueRadio();
    // Invalidate in-flight job polls (e.g. a correction resolving): without
    // this a poll that completes after the reset passes the worker's
    // generation check and writes trackMap + toasts into the dead session.
    // Same call the server-switch reset makes; idempotent.
    cancelAllJobPolling();
    // Session-owned drawer seed dies with the native queue: a new session
    // must never paint the previous session's queue on first open.
    clearCachedQueueSnapshot();
    // Lyrics-view visibility is session state too: it must never survive
    // logout or a server switch into the next session's player.
    useLyricsViewStore.getState().setVisible(false);
    try {
      TrackPlayer.stop();
      TrackPlayer.clear();
      getStore().reset();
      if (shuffleEnabled) getStore().setShuffleEnabled(true);
    } catch { }
  }, []);

  const skipToNext = useCallback(async () => {
    try {
      TrackPlayer.skipToNext();
    } catch { }
  }, []);

  const skipToPrevious = useCallback(async () => {
    try {
      TrackPlayer.skipToPrevious();
    } catch { }
  }, []);

  // ── Miniplayer swipe: Previous item, always ─────────────────────
  // skipToPrevious() restarts the current item on iOS/web past ~3s, which
  // would animate a swipe that changes nothing. The swipe needs a guaranteed
  // move, so it targets the explicit previous index instead — no play() call,
  // so a paused player stays paused. The full-player controls and lock screen
  // keep the native restart behavior above.
  const skipToPreviousItem = useCallback(async () => {
    try {
      await ensureSetup();
      const queue = await TrackPlayer.getQueue();
      if (queue.length === 0) return;
      const activeIndex = await TrackPlayer.getActiveMediaItemIndex();
      if (activeIndex == null) return;
      // Computed and dispatched with no await in between, so the live queue
      // cannot shift under the target. At the head only queue-repeat wraps
      // to the tail (same rule as getSkipPreviousState, single-item queues
      // included); anything else is a no-op — never a restart.
      const target =
        activeIndex > 0
          ? activeIndex - 1
          : getStore().repeatMode === "queue" && queue.length > 1
            ? queue.length - 1
            : -1;
      if (target < 0) return;
      await TrackPlayer.skipToIndex(target);
    } catch (e) {
      console.error("[usePlayer] skipToPreviousItem error:", e);
    }
  }, [ensureSetup]);

  const skipToIndex = useCallback(
    async (index: number) => {
      try {
        await ensureSetup();
        await TrackPlayer.skipToIndex(index);
        await TrackPlayer.play();
      } catch (e) {
        console.error("[usePlayer] skipToIndex error:", e);
      }
    },
    [ensureSetup],
  );

  // ── Playlist: Skip to a playlist position ──────────────────────
  // Resolution-aware skip for playlists with pending tracks (and shuffled
  // playlists generally), where playlist positions and native queue indices
  // diverge. Ready tracks skip by song identity + occurrence (live queue
  // read — robust against shifts and duplicate songs); pending tracks join
  // the entry's in-flight pipeline (never a duplicate poll or insertion) and
  // skip once it lands; failed tracks retry. With shuffle on, the tapped
  // song plays and every other playlist song is reshuffled after it. Falls
  // back to a full playlist rebuild when the live queue no longer belongs to
  // this playlist run, or the run's initial queue has not settled yet.
  const skipToPlaylistIndex = useCallback(
    async (
      songs: PlaylistTrack[],
      playlistIndex: number,
      playlistId: string,
      playbackToken?: string,
    ) => {
      const store = getStore();
      const target = songs[playlistIndex];
      if (!target) return;

      const run = getActivePlaylistRun<Song, PlaybackTrack>();
      if (
        !run ||
        run.playlistId !== playlistId ||
        !isPlaylistRunJoinable(run)
      ) {
        await playPlaylist(songs, playlistIndex, playlistId, playbackToken);
        return;
      }

      // Playlist songs are unique (backend unique index): the tapped song
      // has exactly one playlist copy in the queue. Manual copies carry
      // unique media ids, so they never match this lookup.
      const skipToLiveSong = async (songId: string): Promise<boolean> => {
        try {
          const queue = (await TrackPlayer.getQueue()) as PlaybackTrack[];
          const nativeIndex = liveQueueSongIds(queue).findIndex(
            (id) => id === songId,
          );
          if (nativeIndex === -1) return false;
          await ensureSetup();
          await TrackPlayer.skipToIndex(nativeIndex);
          await TrackPlayer.play();
          return true;
        } catch (e) {
          console.error("[skipToPlaylistIndex] skip error:", e);
          return false;
        }
      };

      // Shuffle-on tap follow-up: the tapped song is current now — reshuffle
      // every other playlist song after it (manuals stay right after it).
      // Shuffle-off taps keep today's order untouched. The setting is
      // re-checked inside the reorder locks so a toggle racing the tap wins
      // deterministically instead of diverging setting from order.
      const reshuffleAfterTap = async () => {
        // Fresh read: `store` was captured at tap entry, before the awaits
        // above — a toggle racing the tap must not be missed here (the
        // callback below re-checks inside the locks as the final word).
        if (!usePlaybackStore.getState().shuffleEnabled) return;
        try {
          await applyPlaylistReorder(
            run,
            (items, activeIndex, playOrder) =>
              usePlaybackStore.getState().shuffleEnabled
                ? planTapReshuffle({
                    items,
                    activeIndex,
                    playOrder,
                    rand: Math.random,
                  })
                : null,
            "tap reshuffle",
          );
        } catch (error) {
          console.error("[skipToPlaylistIndex] reshuffle error:", error);
        }
      };

      try {
        const entryState = getPlaylistEntryState(run, playlistIndex);
        if (hasUsableStreamUrl(target.streamUrl) || entryState === "ready") {
          // Ready now (or resolved since): skip by identity. A miss means
          // the queue drifted (manual removal) — rebuild from here.
          if (await skipToLiveSong(target.id)) {
            await reshuffleAfterTap();
            return;
          }
          await playPlaylist(songs, playlistIndex, playlistId, playbackToken);
          return;
        }

        if (!normalizeJobId(target.jobId)) {
          toastImperative.show({
            type: "info",
            text1: "This track isn't available right now.",
          });
          return;
        }

        // Pending, resolving, inserting, or failed: join the entry pipeline
        // (a tap racing the background work awaits the same operation — one
        // poll, one insertion), then skip to the inserted track.
        store.setPendingJobId(normalizeJobId(target.jobId));
        toastImperative.show({
          type: "info",
          text1:
            entryState === "failed"
              ? "Retrying download..."
              : "Downloading track...",
        });
        try {
          const track = await ensurePlaylistEntryInserted(run, playlistIndex);
          if (!isPlaylistRunCurrent(run)) return;
          if (!(await skipToLiveSong(track.song.id))) {
            await playPlaylist(songs, playlistIndex, playlistId, playbackToken);
          } else {
            await reshuffleAfterTap();
          }
        } finally {
          // Ours to clear only while the run still owns the store — a
          // superseding playlist may have set its own pending job.
          if (isPlaylistRunCurrent(run)) store.setPendingJobId(null);
        }
      } catch (error) {
        if (isJobPollingCancelled(error)) return;
        console.error("[skipToPlaylistIndex]", error);
        if (isPlaylistRunCurrent(run)) store.setPendingJobId(null);
        toastImperative.show({
          type: "error",
          text1: "Couldn't download this track.",
        });
      }
    },
    [ensureSetup, playPlaylist],
  );

  // ── Shuffle: app-owned play order ──────────────────────────────
  // One setting (shuffleEnabled) shared by the playlist header button and the
  // queue drawer button; kept until turned off or the app restarts (stop()
  // preserves it). Native shuffle is never used: the app decides the order
  // and the native queue is kept in that order, so the drawer shows what
  // really plays next. Toggling with no playlist playing only flips the
  // setting; mid-playlist it reorders the items already queued (moveMediaItem
  // steps only — the active item is never touched) and mirrors the result
  // into the run's play order for pending inserts.
  const toggleShuffle = useCallback(async () => {
    const store = getStore();
    const nextState = !store.shuffleEnabled;
    store.setShuffleEnabled(nextState);
    if (store.queueType !== "playlist" || !store.playlistMeta) return;
    const run = getActivePlaylistRun<Song, PlaybackTrack>();
    if (
      !run ||
      run.playlistId !== store.playlistMeta.playlistId ||
      !isPlaylistRunJoinable(run)
    ) {
      return;
    }
    try {
      await applyPlaylistReorder(
        run,
        (items, activeIndex, playOrder) =>
          nextState
            ? planToggleOn({
                items,
                activeIndex,
                playOrder,
                rand: Math.random,
              })
            : planToggleOff({ items, activeIndex, playOrder }),
        nextState ? "shuffle on" : "shuffle off",
        // Empty native queue: no moves — but the order still follows the
        // flip (a full shuffle, with nothing to anchor on, or identity) so
        // pending inserts and background picks resolve in the order asked
        // for. Serialized with the moves above: last toggle wins.
        () => {
          const identity = Array.from(
            { length: run.playOrder.length },
            (_, i) => i,
          );
          return nextState ? shuffleArray(identity, Math.random) : identity;
        },
      );
    } catch (error) {
      console.error("[usePlayer] toggleShuffle reorder error:", error);
    }
  }, []);

  const toggleRepeatMode = useCallback(async () => {
    await RepeatManager.toggleRepeatMode();
  }, []);

  const syncSleepTimer = useCallback(() => {
    const store = getStore();
    const timer = TrackPlayer.getSleepTimer?.();
    if (!timer) {
      store.setSleepTimer(null);
      return null;
    }

    if (timer.type === "mediaItem") {
      const timerData = { type: "track" as const };
      store.setSleepTimer(timerData);
      return timerData;
    }

    const currentStoreTimer = store.sleepTimer;
    let originalSeconds =
      currentStoreTimer?.type === "time"
        ? currentStoreTimer.seconds
        : undefined;

    if (!originalSeconds && timer.remainingSeconds !== undefined) {
      const standardSeconds = [300, 600, 900, 1800, 2700, 3600];
      const matched = standardSeconds.find((s) => s >= timer.remainingSeconds);
      if (matched) originalSeconds = matched;
    }

    const timerData = {
      type: "time" as const,
      seconds: originalSeconds,
      remainingSeconds: timer.remainingSeconds,
    };
    store.setSleepTimer(timerData);
    return timerData;
  }, []);

  return {
    play,
    playPlaylist,
    enqueue,
    playNext,
    addToQueue,
    removeFromQueue,
    removeFromQueueBySongId,
    extendQueue,
    pause,
    resume,
    seek,
    stop,
    skipToNext,
    skipToPrevious,
    skipToPreviousItem,
    skipToIndex,
    skipToPlaylistIndex,
    toggleShuffle,
    toggleRepeatMode,
    syncSleepTimer,
  };
}
