// Pure recents rules for the Search screen's mixed recents list.
//
// Recents hold songs, albums and artists together (most-recent first,
// capped). Identity is (type, id), not id alone: an album and a song can
// share a numeric id, and neither may evict the other. Rows persisted
// before albums/artists were stored may carry no `type` at runtime; those
// are songs (the historical default). No RN imports so the node:test suite
// beside this file can pin the rules.

export const MAX_RECENT_ITEMS = 20;

type RecentLike = {
  id: string;
  type?: string | null;
};

/** Entity type of a recents row; legacy rows without one are songs. */
export function effectiveRecentType(item: RecentLike): string {
  return item.type && item.type.length > 0 ? item.type : 'song';
}

/** Stable list key / identity for a recents row: `${type}:${id}`. */
export function recentItemKey(item: RecentLike): string {
  return `${effectiveRecentType(item)}:${item.id}`;
}

/**
 * Inserts `item` at the front, dropping any existing entry with the same
 * (type, id) and capping the list at `maxItems` (oldest fall off).
 */
export function addRecentItem<T extends RecentLike>(
  list: readonly T[],
  item: T,
  maxItems: number = MAX_RECENT_ITEMS,
): T[] {
  const key = recentItemKey(item);
  return [item, ...list.filter((entry) => recentItemKey(entry) !== key)].slice(
    0,
    maxItems,
  );
}

/**
 * Removes entries by id. When `type` is given only the matching
 * (type, id) entry goes; omitted (legacy callers) removes by id alone.
 */
export function removeRecentEntry<T extends RecentLike>(
  list: readonly T[],
  id: string,
  type?: string | null,
): T[] {
  return list.filter((entry) => {
    if (entry.id !== id) return true;
    if (type === undefined || type === null) return false;
    return effectiveRecentType(entry) !== type;
  });
}
