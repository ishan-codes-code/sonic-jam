import { useEffect } from "react";
import { InteractionManager } from "react-native";
import {
  extractArtworkColors,
  getCachedArtworkColors,
} from "@/features/artwork-colors";
import { usePlaybackStore } from "../store/usePlaybackStore";
import { getCachedQueueSnapshot } from "../utils/queueSnapshotCache";
import { songArtworkUri } from "../utils/songArtworkUri";

// In-flight extractions: skipped while pending, deleted on settle. Completed
// results live in the service cache, which is the other half of the
// idempotency check — so a URL is never extracted twice at once, and a
// warmed URL is never re-extracted.
const inFlight = new Set<string>();

/**
 * Keeps neighbor artwork colors warm: on every track change or queue
 * rebuild, extracts (into the shared cache) the previous item and the next
 * two queue items, so the player and miniplayer recolor in step with the
 * swap instead of after extraction. Reads only the snapshot cache and store
 * data — no native reads. Idle-only with cancellation, mirroring the queue
 * snapshot prewarm.
 */
export function useColorPrewarm(): void {
  const queueRevision = usePlaybackStore((s) => s.queueRevision);
  const activeIndex = usePlaybackStore((s) => s.activeIndex);

  useEffect(() => {
    let cancelled = false;
    const task = InteractionManager.runAfterInteractions(() => {
      if (cancelled) return;
      const snapshot = getCachedQueueSnapshot();
      if (!snapshot) return;
      const { queue, activeIndex: snapIndex } = snapshot;
      const { trackMap } = usePlaybackStore.getState();
      for (const i of [snapIndex - 1, snapIndex + 1, snapIndex + 2]) {
        const item = queue[i];
        if (!item?.mediaId) continue;
        // Songs come from the track map (same refs the player renders);
        // snapshot items carry no song payload beyond the media id.
        const url = songArtworkUri(trackMap[item.mediaId]?.song);
        if (!url || inFlight.has(url) || getCachedArtworkColors(url)) continue;
        inFlight.add(url);
        void extractArtworkColors(url).finally(() => {
          inFlight.delete(url);
        });
      }
    });
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [queueRevision, activeIndex]);
}
