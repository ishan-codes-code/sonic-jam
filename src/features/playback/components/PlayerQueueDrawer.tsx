import React, { useMemo, useCallback } from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { BottomSheetFlatList } from "@gorhom/bottom-sheet";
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
  findRowIndexAfterActive,
  getDrawerItemId,
  getOccurrenceInList,
  getUpcomingRowKey,
  shouldShowAddingMore,
} from "../utils/queueDrawerHelpers";

// --- Main Drawer Component ---

const SECTION_LABEL_CLASS =
  "text-xs font-extrabold tracking-widest text-white/40";
const SHUFFLE_LABEL_CLASS =
  "text-xs font-extrabold tracking-widest italic text-white/60";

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

  const [queue, setQueue] = React.useState<PlaybackTrack[]>([]);
  const [activeIndex, setActiveIndex] = React.useState(0);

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

  React.useEffect(() => {
    let cancelled = false;
    const fetchQueue = async () => {
      const q = await TrackPlayer.getQueue();
      const idx = (await TrackPlayer.getActiveMediaItemIndex()) ?? 0;
      if (!cancelled) {
        setActiveIndex(idx);
        setQueue(q as PlaybackTrack[]);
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
      showAddingMore ? null : (
        <Text className="py-3 text-center text-xs text-white/40">
          Nothing up next
        </Text>
      ),
    [showAddingMore],
  );

  // --- Memoized Render Functions for FlatList ---

  const renderRNTPItem = useCallback(
    ({ item, index }: { item: PlaybackTrack; index: number }) => {
      const mediaId = getDrawerItemId(item);
      const occurrence = getOccurrenceInList(upcomingQueue, index);
      let sectionLabel: string | null = null;
      if (index === 0) {
        if (showShuffleHeader) sectionLabel = "SHUFFLING FROM";
        else if (showManualHeader) sectionLabel = "NEXT IN QUEUE";
        else if (showRadioHeader) sectionLabel = "NEXT FROM RADIO";
        else if (showUpNextHeader) sectionLabel = "UP NEXT";
      } else if (
        index === manualCount &&
        showRadioHeader &&
        manualCount > 0
      ) {
        sectionLabel = "NEXT FROM RADIO";
      }
      return (
        <View>
          {sectionLabel && (
            <View className="pt-3 pb-1">
              <Text
                className={
                  showShuffleHeader
                    ? SHUFFLE_LABEL_CLASS
                    : SECTION_LABEL_CLASS
                }
              >
                {sectionLabel}
              </Text>
            </View>
          )}
          <RNTPQueueItem
            item={item}
            onPress={() => handlePressTrack(mediaId, occurrence)}
            onRemove={() => handleRemoveTrack(mediaId, occurrence)}
          />
        </View>
      );
    },
    [
      handlePressTrack,
      handleRemoveTrack,
      manualCount,
      showManualHeader,
      showRadioHeader,
      showShuffleHeader,
      showUpNextHeader,
      upcomingQueue,
    ],
  );

  const rntpQueueKeyExtractor = useCallback(
    (_item: PlaybackTrack, index: number) =>
      getUpcomingRowKey(upcomingQueue, index),
    [upcomingQueue],
  );

  return (
    <View className="flex-1 bg-[#121214]">
      {/* Header Section */}
      <View className="px-5 pt-3 pb-2 flex-row items-center justify-between">
        <Text className="text-[22px] font-bold tracking-tight text-white py-1">
          Queue
        </Text>
      </View>

      {/* Content Section */}
      <View className="flex-1">
        <BottomSheetFlatList
          className="flex-1"
          data={upcomingQueue}
          keyExtractor={rntpQueueKeyExtractor}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16 }}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={ListHeaderComponent}
          ListFooterComponent={ListFooterComponent}
          ListEmptyComponent={ListEmptyComponent}
          renderItem={renderRNTPItem}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={5}
        />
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
