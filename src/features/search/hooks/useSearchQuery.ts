import { useQuery } from '@tanstack/react-query';
import { searchItunes } from '../api/itunes.api';
import { searchYtm } from '../api/ytmSearch.api';
import { searchWithFallback } from '../utils/searchWithFallback';
import { getActiveQuery } from '../utils/activeQuery';
import { useState, useEffect } from 'react';

export const useSearchQuery = (query: string, source: 'itunes' | 'ytm' = 'itunes') => {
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

    return useQuery({
        queryKey: ['search', source, activeQuery],
        queryFn: ({ signal }) =>
            source === 'ytm'
                ? searchYtm(activeQuery, signal)
                : searchWithFallback(activeQuery, signal, searchItunes, searchYtm),
        enabled: activeQuery.trim().length > 0,
        staleTime: 1000 * 60 * 5, // 5 minutes
    });
};
