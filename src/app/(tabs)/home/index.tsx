import HomeFeedScreen from "@/features/home/screens/HomeFeedScreen";
import React, { useCallback } from "react";
import { CleanedSearchResult } from "@/features/search/types";
import { buildPlayPayload } from "@/features/search/utils/playPayload";
import { usePlayer } from "@/features/playback";

export default function FeedTab() {
    const { play } = usePlayer();

    const handleSongPress = useCallback((song: CleanedSearchResult) => {
        play(buildPlayPayload(song));
    }, [play]);

    return <HomeFeedScreen onSongPress={handleSongPress} />;
}
