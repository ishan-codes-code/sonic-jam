import { useEffect, useState } from "react";
import TrackPlayer from "@rntp/player";
import { usePlaybackStore } from "../store/usePlaybackStore";
import { useSmartQueueStore } from "../store/useSmartQueueStore";
import {
  getSkipNextState,
  type SkipNextState,
} from "../utils/skipAvailability";

/**
 * Live next-button availability. Recomputes on queue revisions, active-item
 * changes, repeat / queue-type flips, and smart-queue updates — never on
 * progress ticks. The active identity matters because track transitions
 * (auto-advance, Previous, row taps) never bump the queue revision.
 * Starts optimistic (enabled) so the button never flashes disabled on open.
 */
export function useSkipNextState(): SkipNextState {
  const queueRevision = usePlaybackStore((s) => s.queueRevision);
  const activeSongId = usePlaybackStore((s) => s.currentSong?.id);
  const repeatMode = usePlaybackStore((s) => s.repeatMode);
  const queueType = usePlaybackStore((s) => s.queueType);
  const smartTracks = useSmartQueueStore((s) => s.tracks);
  const [state, setState] = useState<SkipNextState>("enabled");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const queue = await TrackPlayer.getQueue();
        const activeIndex = await TrackPlayer.getActiveMediaItemIndex();
        if (cancelled) return;
        const next = getSkipNextState({
          activeIndex,
          queueLength: queue.length,
          repeatMode,
          queueType,
          smartTracks,
        });
        setState((prev) => (prev === next ? prev : next));
      } catch {
        // Keep the previous state when the native read fails.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [queueRevision, activeSongId, repeatMode, queueType, smartTracks]);

  return state;
}
