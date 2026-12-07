// --------------------------------------------------------------------------
// Pure queue-drawer helpers (zero imports).
//
// Single source of truth for three drawer behaviours: finding a tapped row
// in the live native queue by song identity (not list position), stable row
// keys across queue shifts, and the quiet "Adding more songs…" footer. This
// module stays dependency-free so the node:test suite next to it executes
// the EXACT predicates the drawer runs.
// --------------------------------------------------------------------------

/** Minimal shape the helpers need — RNTP `MediaItem` + `PlaybackTrack` satisfy it. */
export interface DrawerQueueItem {
  mediaId?: string | null;
  song?: { id?: string | null } | null;
  title?: string | null;
}

/**
 * Stable song identity for keys and live-queue lookup: the native mediaId,
 * falling back to the attached song id, then the title. Never a list index,
 * so keys survive queue shifts.
 */
export function getDrawerItemId(item: DrawerQueueItem): string {
  return item.mediaId ?? item.song?.id ?? item.title ?? "";
}

/**
 * 1-based occurrence of `items[index]`'s id within `items[0..index]`: the
 * first A is 1, the second A is 2. Returns 0 for an out-of-range index.
 */
export function getOccurrenceInList(
  items: readonly DrawerQueueItem[],
  index: number,
): number {
  if (index < 0 || index >= items.length) return 0;
  const id = getDrawerItemId(items[index]);
  let count = 0;
  for (let i = 0; i <= index; i++) {
    if (getDrawerItemId(items[i]) === id) count++;
  }
  return count;
}

/**
 * Stable row key: song identity plus its occurrence number. Two rows for the
 * same song differ by occurrence; shifts that keep the order keep the keys.
 */
export function buildRowKey(id: string, occurrence: number): string {
  return `${id}::${occurrence}`;
}

/**
 * Key for `upcoming[index]`, where `upcoming` is the drawer's rendered
 * upcoming list (everything after the active item). Occurrence is counted
 * within that list, so head shifts that drop the first row keep the rest.
 */
export function getUpcomingRowKey(
  upcoming: readonly DrawerQueueItem[],
  index: number,
): string {
  if (index < 0 || index >= upcoming.length) return `::${index}`;
  return buildRowKey(
    getDrawerItemId(upcoming[index]),
    getOccurrenceInList(upcoming, index),
  );
}

/**
 * Live index of the row's song strictly AFTER the active item: the
 * `occurrence`-th (1-based) match of `mediaId` at indices above
 * `activeIndex`. A null/undefined active index searches from the head.
 * Returns -1 when the song (or that occurrence) is gone — the caller does
 * nothing and refreshes instead of acting on a stale position.
 */
export function findRowIndexAfterActive(
  queue: readonly DrawerQueueItem[],
  activeIndex: number | null | undefined,
  mediaId: string,
  occurrence: number,
): number {
  if (occurrence < 1) return -1;
  const start = (activeIndex ?? -1) + 1;
  let seen = 0;
  for (let i = start; i < queue.length; i++) {
    if (getDrawerItemId(queue[i]) === mediaId) {
      seen++;
      if (seen === occurrence) return i;
    }
  }
  return -1;
}

/** Minimal shape the footer predicate needs — `SmartQueueTrack` satisfies it. */
export interface SmartTrackStatus {
  status: string;
}

/**
 * Quiet "Adding more songs…" footer: radio mode only, while fewer than 7
 * songs are upcoming and the smart queue still holds a non-failed track.
 * Pending tracks alone never keep it on — a full upcoming list hides it no
 * matter how many tracks are still resolving.
 */
export function shouldShowAddingMore(args: {
  queueType: string;
  upcomingCount: number;
  smartTracks: readonly SmartTrackStatus[];
}): boolean {
  if (args.queueType !== "radio") return false;
  if (args.upcomingCount >= 7) return false;
  return args.smartTracks.some((track) => track.status !== "failed");
}
