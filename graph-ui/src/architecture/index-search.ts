/**
 * The map filter, asked of the whole index as well.
 *
 * The Architecture map holds a sample of the repository's symbols, so its filter only finds
 * what the sample happens to hold. While a filter is typed, the same words also go to the
 * server's search (search_graph, the one the Galaxy search box uses), and the panel lists the
 * symbols it finds anywhere in the index. Picking one opens its file and selects it there; the
 * opened file is loaded from the whole index (useOpenedPath), so the symbol is always on that map.
 */
import { useEffect, useState } from 'react';
import { RpcIntelligenceClient } from '../provider/rpc-client';
import type { SearchGraphHit } from '../provider/rpc-schemas';

/** Labels the map draws as symbols; other hits (documents, variables, routes) are left out. */
const MAP_SYMBOLS = new Set(['Function', 'Method', 'Class', 'Interface', 'Struct', 'Enum']);
/** How many hits one page asks for; "More" asks again for one page more. */
export const INDEX_SEARCH_PAGE = 20;
/** A filter is sent once it has this many characters and the typing has paused this long. */
const MIN_CHARACTERS = 2;
const PAUSE_MS = 250;

/** A symbol the index holds for the filter: enough to open its file and find it there. */
export interface IndexHit { name: string; qualifiedName: string; label: string; filePath: string; line?: number }

/** The hits that can be opened on the map: a symbol with a name, a qualified name and a file. */
export function indexHits(hits: readonly SearchGraphHit[]): IndexHit[] {
    return hits.flatMap(hit => hit.qualified_name && hit.file_path && MAP_SYMBOLS.has(hit.label ?? '')
        ? [{ name: hit.name, qualifiedName: hit.qualified_name, label: hit.label!, filePath: hit.file_path, line: hit.start_line }]
        : []);
}

export interface IndexSearchReading {
    /** The filter these hits answer; undefined while nothing was asked. */
    query?: string;
    hits: IndexHit[];
    /** Whether the server may hold more hits than were asked for (the page was full). */
    more: boolean;
    loading: boolean;
    error?: string;
}

/**
 * Searches the whole index for `filter` while `enabled`, `limit` hits at most.
 * Each change of the filter waits for a pause in the typing, and drops the answer to the
 * previous one, so the list always belongs to what the box says now.
 */
export function useIndexSearch(project: string, filter: string | undefined, enabled: boolean, limit: number): IndexSearchReading {
    const query = filter?.trim() ?? '';
    const asks = enabled && Boolean(project) && query.length >= MIN_CHARACTERS;
    const key = asks ? JSON.stringify([project, query, limit]) : undefined;
    const [reading, setReading] = useState<{ key: string; query: string; hits?: IndexHit[]; more?: boolean; error?: string }>();
    useEffect(() => {
        if (!key) return;
        const controller = new AbortController();
        const timer = setTimeout(() => {
            const client = new RpcIntelligenceClient({ signal: controller.signal });
            void client.searchGraph(project, { query, limit, signal: controller.signal }).then(result => {
                if (!controller.signal.aborted) setReading({ key, query, hits: indexHits(result.results), more: result.results.length >= limit });
            }).catch((error: unknown) => {
                if (!controller.signal.aborted) setReading({ key, query, error: error instanceof Error ? error.message : String(error) });
            });
        }, PAUSE_MS);
        return () => { clearTimeout(timer); controller.abort(); };
        // `key` carries project, query and limit.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    if (!key) return { hits: [], more: false, loading: false };
    const current = reading?.key === key ? reading : undefined;
    // While the next page loads, the hits of the same words stay on screen.
    const shown = current ?? (reading?.query === query ? reading : undefined);
    return { query, hits: shown?.hits ?? [], more: shown?.more ?? false, loading: !current, ...(current?.error ? { error: current.error } : {}) };
}
