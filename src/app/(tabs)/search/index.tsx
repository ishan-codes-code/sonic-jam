import { SearchFocusScreen, SearchScreen } from "@/features/search";
import { useSearchPrefsStore } from "@/features/search/store/searchPrefsStore";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

export default function SearchPage() {
    const [searchFocus, setSearchFocus] = useState(false);
    const [focusMounted, setFocusMounted] = useState(false);

    // Pre-hydrate recents + toggle once so the focus screen reads them
    // synchronously on first open instead of flashing an empty state.
    useEffect(() => {
        void useSearchPrefsStore.getState().hydrate();
    }, []);

    // Lazily mount the focus screen on first open; afterwards it stays
    // mounted and is only hidden, so closing never remounts the genre grid.
    useEffect(() => {
        if (searchFocus) setFocusMounted(true);
    }, [searchFocus]);

    // If the mount-time hydration failed for a slice, retry when search opens.
    useEffect(() => {
        if (!searchFocus) return;
        const { recents, ytm, hydrate } = useSearchPrefsStore.getState();
        if (!recents.hydrated || !ytm.hydrated) {
            void hydrate();
        }
    }, [searchFocus]);

    return (
        <View style={styles.root}>
            <SearchScreen searchFocus={searchFocus} setSearchFocus={setSearchFocus} />
            {focusMounted && (
                <View style={[styles.overlay, !searchFocus && styles.hidden]}>
                    <SearchFocusScreen searchFocus={searchFocus} setSearchFocus={setSearchFocus} />
                </View>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1 },
    overlay: { ...StyleSheet.absoluteFillObject },
    hidden: { display: 'none' },
});
