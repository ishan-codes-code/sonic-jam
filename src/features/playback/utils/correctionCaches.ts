// --------------------------------------------------------------------------
// Cache keys invalidated after a song-audio correction completes. Narrow
// prefix invalidations (same discipline as invalidateAdminSongCaches):
// only keys that can hold this song's backend DTO with its stream fields.
//
// Not invalidated, deliberately:
// - search/genre-feed/home-top keys hold iTunes/YTM rows (CleanedSearchResult),
//   never backend stream URLs;
// - userPlaylists/playlistIdsBySong hold membership, which a correction
//   does not change;
// - search recents persist CleanedSearchResult rows in AsyncStorage (no
//   stream fields to go stale);
// - the native player cache is URL-keyed: the new stream URL misses the old
//   entry, so no native call is needed.
// --------------------------------------------------------------------------

export type InvalidationClient = {
  invalidateQueries: (args: { queryKey: string[] }) => void;
};

export function invalidateFixedSongCaches(
  queryClient: InvalidationClient,
): void {
  queryClient.invalidateQueries({ queryKey: ["collection"] });
  queryClient.invalidateQueries({ queryKey: ["playlistSongs"] });
  queryClient.invalidateQueries({ queryKey: ["listening-history"] });
  queryClient.invalidateQueries({ queryKey: ["genreSongs"] });
}
