import React, { useEffect, useMemo, useCallback, useState } from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { BottomSheetFlatList } from "@gorhom/bottom-sheet";
import Animated, { FadeIn } from "react-native-reanimated";
import { usePlaybackStore, usePlayer } from "@/features/playback";
import TrackPlayer, { Event } from "@rntp/player";
import { useSmartQueueStore } from "../store/useSmartQueueStore";
import { useBottomSheet } from "@/features/drawer";
import { Shuffle, Timer } from "lucide-react-native";
import type { PlaybackTrack } from "../types";
import { RNTPQueueItem } from "./PlayerQueueItem";
import { RNTPQueueHeader } from "./PlayerQueueHeader";
import { RNTPQueueFooter } from "./PlayerQueueFooter";
import { SleepTimerDrawer } from "./SleepTimerDrawer";
import {
  buildUpcomingRowModels,
  findRowIndexAfterActive,
  hasSameQueueDisplaySequence,
  shouldShowAddingMore,
  type UpcomingRowModel,
} from "../utils/queueDrawerHelpers";
import {
  getCachedQueueSnapshot,
  setCachedQueueSnapshot,
} from "../utils/queueSnapshotCache";

// --- Main Drawer Component ---

// Static placeholder while the list defers past the sheet animation's first
// frames: same row geometry, no images, no subscriptions. Eight rows cover
// the ~62%-snap body on phones up to ~1000dp, so the skeleton-to-list swap
// never shows a gap or flashes the "Nothing up next" empty state.
const SKELETON_ROWS = [0, 1, 2, 3, 4, 5, 6, 7];

function QueueListSkeleton() {
  return (
    <View className="flex-1 px-4 pt-2" pointerEvents="none">
      {SKELETON_ROWS.map((row) => (
        <View key={row} className="flex-row items-center py-2">
          <View className="mr-3 h-12 w-12 rounded-md bg-white/5" />
          <View className="flex-1">
            <View className="h-3.5 w-2/3 rounded bg-white/5" />
            <View className="mt-2 h-3 w-1/3 rounded bg-white/5" />
          </View>
        </View>
      ))}
    </View>
  );
}

export const PlayerQueueDrawer = React.memo(function PlayerQueueDrawer() {
  const currentSong = usePlaybackStore((s) => s.currentSong);
  const currentTrack = usePlaybackStore((s) => s.currentTrack);
  const queueRevision = usePlaybackStore((s) => s.queueRevision);
  const trackMap = usePlaybackStore((s) => s.trackMap);
  const queueType = usePlaybackStore((s) => s.queueType);
  const sleepTimer = usePlaybackStore((s) => s.sleepTimer);

  const smartTracks = useSmartQueueStore((s) => s.tracks);
  const { toggleShuffle } = usePlayer();
  const { open } = useBottomSheet();
  const isShuffleEnabled = usePlaybackStore((state) => state.shuffleEnabled);

  const handleOpenSleepTimer = useCallback(() => {
    open(<SleepTimerDrawer />, ["62%"]);
  }, [open]);

  // Song-identity tap: find this row's song in the LIVE queue after the
  // active item (nth occurrence for duplicates). Gone means stale — refresh
  // instead of acting on a shifted position.
  const handlePressTrack = useCallback(
    async (mediaId: string, occurrence: number) => {
      try {
        const liveQueue = await TrackPlayer.getQueue();
        const liveActiveIndex =
          await TrackPlayer.getActiveMediaItemIndex();
        const liveIndex = findRowIndexAfterActive(
          liveQueue,
          liveActiveIndex,
          mediaId,
          occurrence,
        );
        if (liveIndex === -1) {
          usePlaybackStore.getState().notifyQueueUpdate();
          return;
        }
        if (liveActiveIndex === null || liveActiveIndex === undefined) {
          await TrackPlayer.skipToIndex(liveIndex);
          await TrackPlayer.play();
          return;
        }
        if (liveIndex === liveActiveIndex + 1) {
          // skipToIndex, not skipToNext: shuffle must not redirect to a
          // different song than the tapped row.
          await TrackPlayer.skipToIndex(liveIndex);
          await TrackPlayer.play();
        } else {
          const destinationIndex = liveActiveIndex + 1;
          await TrackPlayer.moveMediaItem(liveIndex, destinationIndex);
          await TrackPlayer.skipToIndex(destinationIndex);
          await TrackPlayer.play();
        }
      } catch (e) {
        console.error("[PlayerQueueDrawer] Failed to skip/move track:", e);
      }
    },
    [],
  );

  // Seeded from the last-known snapshot: first paint already shows the
  // queue and the mount fetch below reconciles silently (same display
  // sequence → hasSameQueueDisplaySequence keeps the array, no re-render,
  // no pop-in).
  const [queue, setQueue] = useState<PlaybackTrack[]>(
    () => (getCachedQueueSnapshot()?.queue as PlaybackTrack[] | undefined) ?? [],
  );
  // First fetch settled: until then the empty list is "unknown", not "empty",
  // so the empty state stays hidden on a cold open (no wrong flash).
  const [hasFetched, setHasFetched] = useState(false);
  const [activeIndex, setActiveIndex] = useState(
    () => getCachedQueueSnapshot()?.activeIndex ?? 0,
  );

  // The list mounts two frames after open so the sheet animation's first
  // frames stay clean; header + footer paint immediately. Double rAF (not
  // InteractionManager, which would wait out the whole sheet spring).
  const [listReady, setListReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (!cancelled) setListReady(true);
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, []);

  // Song-identity remove: same live lookup as tap. Gone means stale.
  const handleRemoveTrack = useCallback(
    async (mediaId: string, occurrence: number) => {
      try {
        const liveQueue = await TrackPlayer.getQueue();
        const liveActiveIndex =
          await TrackPlayer.getActiveMediaItemIndex();
        const liveIndex = findRowIndexAfterActive(
          liveQueue,
          liveActiveIndex,
          mediaId,
          occurrence,
        );
        if (liveIndex === -1) {
          usePlaybackStore.getState().notifyQueueUpdate();
          return;
        }
        await TrackPlayer.removeMediaItem(liveIndex);
        usePlaybackStore.getState().notifyQueueUpdate();
      } catch (e) {
        console.error("[PlayerQueueDrawer] Failed to remove track:", e);
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    const fetchQueue = async () => {
      try {
        // Independent bridge calls — one round trip, not two.
        const [q, rawIdx] = await Promise.all([
          TrackPlayer.getQueue(),
          TrackPlayer.getActiveMediaItemIndex(),
        ]);
        const idx = rawIdx ?? 0;
        if (cancelled) return;
        // Seed the next open before adopting: the cache always holds the
        // freshest fetched snapshot.
        setCachedQueueSnapshot({ queue: q, activeIndex: idx });
        setActiveIndex(idx);
        // A refetch that yields the same song sequence with the same
        // artwork keeps the previous array identity: no state change, no
        // memo invalidation, no row re-renders. New thumbnails (e.g. after
        // a correction swaps youtubeId-derived artwork) adopt the new array.
        setQueue((prev) =>
          hasSameQueueDisplaySequence(prev, q) ? prev : (q as PlaybackTrack[]),
        );
      } finally {
        // Attempted (success or failure): an empty list is now really empty.
        if (!cancelled) setHasFetched(true);
      }
    };
    fetchQueue();

    const sub = TrackPlayer.addEventListener(
      Event.MediaItemTransition,
      fetchQueue,
    );

    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [queueRevision]);

  const nextQueue = useMemo(() => {
    return queue.slice(activeIndex);
  }, [queue, activeIndex]);

  const queueHeaderTrack = useMemo(
    () => nextQueue[0] ?? currentTrack,
    [nextQueue, currentTrack],
  );
  const upcomingQueue = useMemo(() => nextQueue.slice(1), [nextQueue]);

  // Leading manual block (playNext/addToQueue picks) within the upcoming
  // queue. Native items lose custom props, so sources come from trackMap by
  // mediaId — no native calls, one memo over the already-fetched queue.
  const manualCount = useMemo(() => {
    let count = 0;
    for (const item of upcomingQueue) {
      const source = item.mediaId ? trackMap[item.mediaId]?.source : undefined;
      if (source !== "playNext" && source !== "addToQueue") break;
      count++;
    }
    return count;
  }, [upcomingQueue, trackMap]);

  const isRadio = queueType === "radio";
  // Shuffle keeps today's behaviour: one "shuffling from" list, never split
  // into manual/radio — native order decides what plays next.
  const showShuffleHeader = isShuffleEnabled && upcomingQueue.length > 0;
  const showManualHeader =
    !isShuffleEnabled && isRadio && manualCount > 0;
  const showRadioHeader =
    !isShuffleEnabled &&
    isRadio &&
    manualCount < upcomingQueue.length &&
    upcomingQueue.length > 0;
  const showUpNextHeader =
    !isShuffleEnabled && !isRadio && upcomingQueue.length > 0;

  const showAddingMore = useMemo(
    () =>
      shouldShowAddingMore({
        queueType,
        upcomingCount: upcomingQueue.length,
        smartTracks,
      }),
    [queueType, upcomingQueue.length, smartTracks],
  );

  const ListHeaderComponent = useMemo(
    () => <RNTPQueueHeader currentTrack={queueHeaderTrack} />,
    [queueHeaderTrack],
  );

  const ListFooterComponent = useMemo(
    () => <RNTPQueueFooter visible={showAddingMore} />,
    [showAddingMore],
  );

  const ListEmptyComponent = useMemo(
    () =>
      !hasFetched || showAddingMore ? null : (
        <Text className="py-3 text-center text-xs text-white/40">
          Nothing up next
        </Text>
      ),
    [hasFetched, showAddingMore],
  );

  // --- Memoized Render Functions for FlatList ---

  // Row models (key, identity, occurrence, section label) built in one pass.
  // Stable unless the upcoming list, the manual count, or a header flag
  // actually changes — renderItem/keyExtractor below never see the queue.
  const rowModels = useMemo(
    () =>
      buildUpcomingRowModels(upcomingQueue, {
        showShuffleHeader,
        showManualHeader,
        showRadioHeader,
        showUpNextHeader,
        manualCount,
      }),
    [
      upcomingQueue,
      showShuffleHeader,
      showManualHeader,
      showRadioHeader,
      showUpNextHeader,
      manualCount,
    ],
  );

  const renderRNTPItem = useCallback(
    ({ item: model }: { item: UpcomingRowModel<PlaybackTrack> }) => (
      <RNTPQueueItem
        model={model}
        shuffleLabel={showShuffleHeader}
        onPressTrack={handlePressTrack}
        onRemoveTrack={handleRemoveTrack}
      />
    ),
    [handlePressTrack, handleRemoveTrack, showShuffleHeader],
  );

  const rntpQueueKeyExtractor = useCallback(
    (model: UpcomingRowModel<PlaybackTrack>) => model.key,
    [],
  );

  return (
    <View className="flex-1 bg-[#121214]">
      {/* Header Section */}
      <View className="px-5 pt-3 pb-2 flex-row items-center justify-between">
        <Text className="text-[22px] font-bold tracking-tight text-white py-1">
          Queue
        </Text>
      </View>

      {/* Content Section: the list mounts two frames after open (see
          listReady) with a short fade; the skeleton holds its place so the
          sheet never shows a blank or a wrong empty state mid-animation.
          No getItemLayout: rows vary in height (section labels). */}
      <View className="flex-1">
        {listReady ? (
          <Animated.View entering={FadeIn.duration(200)} className="flex-1">
            <BottomSheetFlatList
              className="flex-1"
              data={rowModels}
              keyExtractor={rntpQueueKeyExtractor}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16 }}
              showsVerticalScrollIndicator={false}
              ListHeaderComponent={ListHeaderComponent}
              ListFooterComponent={ListFooterComponent}
              ListEmptyComponent={ListEmptyComponent}
              renderItem={renderRNTPItem}
              initialNumToRender={8}
              maxToRenderPerBatch={6}
              windowSize={5}
            />
          </Animated.View>
        ) : (
          <QueueListSkeleton />
        )}
      </View>

      {/* Footer Action Bar */}
      {(currentSong || nextQueue.length > 0) && (
        <View className="flex-row gap-3 border-t border-white/10 p-4 pb-6 bg-[#121214]">
          <TouchableOpacity
            onPress={toggleShuffle}
            activeOpacity={0.8}
            className={`flex-1 flex-row items-center justify-center gap-2.5 rounded-xl h-[52px] bg-white/5`}
          >
            <Shuffle size={20} color={isShuffleEnabled ? "#facc15" : "white"} />
            <Text
              className={`text-[15px] font-semibold ${isShuffleEnabled ? "text-yellow-400" : "text-white"}`}
            >
              Shuffle
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleOpenSleepTimer}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Open sleep timer"
            className="flex-1 flex-row items-center justify-center gap-2.5 rounded-xl h-[52px] bg-white/5"
          >
            <Timer size={20} color={sleepTimer ? "#facc15" : "white"} />
            <Text
              className={`text-[15px] font-semibold ${sleepTimer ? "text-yellow-400" : "text-white"}`}
            >
              Timer
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
});
