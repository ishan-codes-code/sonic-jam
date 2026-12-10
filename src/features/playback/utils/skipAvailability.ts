// --------------------------------------------------------------------------
// Pure skip-next availability for the player controls. The next button is
// disabled only when there is truly nothing to advance to: a real next item,
// any native repeat mode, or pending radio continuation all keep it alive.
// Dependency-free and unit-tested; useSkipNextState() feeds it live values.
// --------------------------------------------------------------------------

import type { ExtendedRepeatMode, QueueType } from "../types";

export type SkipNextState = "enabled" | "loading" | "disabled";

export function getSkipNextState(args: {
  /** Null when nothing is active (treated as before-the-head). */
  activeIndex: number | null | undefined;
  queueLength: number;
  repeatMode: ExtendedRepeatMode;
  queueType: QueueType;
  smartTracks: readonly { status: string }[];
}): SkipNextState {
  const { queueLength, repeatMode, queueType, smartTracks } = args;
  if (queueLength <= 0) return "disabled";

  const activeIndex = args.activeIndex ?? -1;
  // A real next item sits after the active one.
  if (activeIndex < queueLength - 1) return "enabled";

  // Any native repeat mode handles the end of the queue (queue wraps;
  // track/one-shot repeat still advance on a manual next — native behavior
  // the client cannot observe, so the button stays alive).
  if (repeatMode !== "off") return "enabled";

  // Radio may still deliver: resolving tracks show a loading state, tracks
  // already resolved (awaiting append) behave as available. Failed-only or
  // empty means the refill is exhausted.
  if (queueType === "radio") {
    let hasReady = false;
    for (const track of smartTracks) {
      if (track.status === "enriching" || track.status === "resolving") {
        return "loading";
      }
      if (track.status === "ready") hasReady = true;
    }
    if (hasReady) return "enabled";
  }

  return "disabled";
}
