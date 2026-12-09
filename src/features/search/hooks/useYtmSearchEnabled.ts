import { useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Persists the SearchFocusScreen "YouTube Music" toggle. Same lightweight
// AsyncStorage pattern as useSearchHistory: failures are caught and logged,
// and the toggle renders OFF (the default) when storage is unreadable.

const YTM_SEARCH_ENABLED_KEY = '@sonic_search_ytm_enabled';

type UseYtmSearchEnabledReturn = {
  ytmEnabled: boolean;
  setYtmEnabled: (enabled: boolean) => Promise<void>;
};

export function useYtmSearchEnabled(): UseYtmSearchEnabledReturn {
  const [ytmEnabled, setEnabled] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const stored = await AsyncStorage.getItem(YTM_SEARCH_ENABLED_KEY);
        if (stored !== null) {
          setEnabled(JSON.parse(stored) === true);
        }
      } catch (err) {
        console.error('Failed to load YouTube Music search preference', err);
      }
    })();
  }, []);

  const setYtmEnabled = useCallback(async (enabled: boolean) => {
    setEnabled(enabled);
    try {
      await AsyncStorage.setItem(YTM_SEARCH_ENABLED_KEY, JSON.stringify(enabled));
    } catch (err) {
      console.error('Failed to save YouTube Music search preference', err);
    }
  }, []);

  return { ytmEnabled, setYtmEnabled };
}
