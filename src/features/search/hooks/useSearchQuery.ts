import { useQuery } from '@tanstack/react-query';
import { searchItunes, searchItunesAlbums, searchItunesArtists } from '../api/itunes.api';
import { searchYtm } from '../api/ytmSearch.api';
import { searchWithFallback } from '../utils/searchWithFallback';
import { getActiveQuery } from '../utils/activeQuery';
import { useState, useEffect } from 'react';
import type { SearchEntity } from '../types';

export const useSearchQuery = (
    query: string,
    source: 'itunes' | 'ytm' = 'itunes',
    entity: SearchEntity = 'song',
) => {
    const [debouncedQuery, setDebouncedQuery] = useState(query);

    useEffect(() => {
        const handler = setTimeout(() => {
            setDebouncedQuery(query);
        }, 300);

        return () => {
            clearTimeout(handler);
        };
    }, [query]);

    const activeQuery = getActiveQuery(query, debouncedQuery);

    // The backend /search endpoint only returns songs, so a YTM source always
    // resolves to song results even while the (hidden) type filter is set.
    const effectiveEntity: SearchEntity = source === 'ytm' ? 'song' : entity;

    return useQuery({
        queryKey: ['search', source, effectiveEntity, activeQuery],
        queryFn: ({ signal }) => {
            if (source === 'ytm') {
                return searchYtm(activeQuery, signal);
            }
            // Albums and artists come straight from iTunes: YTM returns
            // songs only, so there is nothing to fall back to.
            if (effectiveEntity === 'album') {
                return searchItunesAlbums(activeQuery, signal);
            }
            if (effectiveEntity === 'artist') {
                return searchItunesArtists(activeQuery, signal);
            }
            return searchWithFallback(activeQuery, signal, searchItunes, searchYtm);
        },
        enabled: activeQuery.trim().length > 0,
        staleTime: 1000 * 60 * 5, // 5 minutes
    });
};
