import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CleanedSearchResult } from '../types';
import {
  applyHydratedValue,
  applyUserValue,
  createHydrationState,
  type HydrationState,
} from '../utils/hydration';

// Search caches (recent songs + YouTube Music toggle) held synchronously in
// memory so the focus screen never renders an empty state first. Hydrated
// once from AsyncStorage when the search tab page mounts; writes update
// state synchronously and persist exactly as the old per-hook code did.

const RECENT_SONGS_KEY = '@sonic_recent_songs';
const MAX_RECENT_SONGS = 20; // can be adjusted via user settings
const YTM_SEARCH_ENABLED_KEY = '@sonic_search_ytm_enabled';

type SearchPrefsState = {
  recents: HydrationState<CleanedSearchResult[]>;
  ytm: HydrationState<boolean>;
  hydrate: () => Promise<void>;
  addSong: (song: CleanedSearchResult) => Promise<void>;
  removeSong: (id: string) => Promise<void>;
  clearRecent: () => Promise<void>;
  setYtmEnabled: (enabled: boolean) => Promise<void>;
};

let hydrationStarted = false;

async function readStoredRecents(): Promise<CleanedSearchResult[] | undefined> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_SONGS_KEY);
    if (!raw) return undefined;
    return JSON.parse(raw) as CleanedSearchResult[];
  } catch (e) {
    console.error('Failed to load recent songs', e);
    return undefined;
  }
}

async function readStoredYtm(): Promise<boolean | undefined> {
  try {
    const stored = await AsyncStorage.getItem(YTM_SEARCH_ENABLED_KEY);
    if (stored === null) return undefined;
    return JSON.parse(stored) === true;
  } catch (err) {
    console.error('Failed to load YouTube Music search preference', err);
    return undefined;
  }
}

export const useSearchPrefsStore = create<SearchPrefsState>((set, get) => ({
  recents: createHydrationState<CleanedSearchResult[]>([]),
  ytm: createHydrationState(false),

  hydrate: async () => {
    if (hydrationStarted) return;
    hydrationStarted = true;
    const [storedRecents, storedYtm] = await Promise.all([
      readStoredRecents(),
      readStoredYtm(),
    ]);
    // Applied inside set() so a user write that landed while the reads were
    // in flight is observed (userTouched) and the stale stored value dropped.
    set((s) => ({
      recents: applyHydratedValue(s.recents, storedRecents),
      ytm: applyHydratedValue(s.ytm, storedYtm),
    }));
  },

  addSong: async (song) => {
    const { recents } = get();
    const filtered = recents.value.filter((item) => item.id !== song.id);
    const updated = [song, ...filtered].slice(0, MAX_RECENT_SONGS);
    set({ recents: applyUserValue(recents, updated) });
    try {
      await AsyncStorage.setItem(RECENT_SONGS_KEY, JSON.stringify(updated));
    } catch (e) {
      console.error('Failed to persist recent songs', e);
    }
  },

  removeSong: async (id) => {
    const { recents } = get();
    const updated = recents.value.filter((item) => item.id !== id);
    set({ recents: applyUserValue(recents, updated) });
    try {
      await AsyncStorage.setItem(RECENT_SONGS_KEY, JSON.stringify(updated));
    } catch (e) {
      console.error('Failed to persist recent songs', e);
    }
  },

  clearRecent: async () => {
    try {
      await AsyncStorage.removeItem(RECENT_SONGS_KEY);
    } catch (e) {
      console.error('Failed to clear recent songs', e);
    }
    const { recents } = get();
    set({ recents: applyUserValue(recents, []) });
  },

  setYtmEnabled: async (enabled) => {
    const { ytm } = get();
    set({ ytm: applyUserValue(ytm, enabled) });
    try {
      await AsyncStorage.setItem(YTM_SEARCH_ENABLED_KEY, JSON.stringify(enabled));
    } catch (err) {
      console.error('Failed to save YouTube Music search preference', err);
    }
  },
}));
