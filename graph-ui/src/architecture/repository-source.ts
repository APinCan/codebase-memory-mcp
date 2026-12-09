import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ExternalKind, ExternalLink, FileLink, GraphData, GraphNode, GraphEdge } from '../galaxy/types';

export interface RepositorySnapshot extends GraphData {
    generation: string;
    indexedAt: string;
    nodesTruncated: boolean;
    edgesTruncated: boolean;
}
const object = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
const string = (value: unknown): string => typeof value === 'string' ? value : '';
const number = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : 0;

/** Reuse symbol identity with the 3D graph. Coordinates are deliberately unused
 * in this logical map; loading more architecture evidence never expands WebGL. */
export function readRepositorySnapshot(value: unknown): RepositorySnapshot {
    const raw = object(value);
    if (!Array.isArray(raw.nodes) || !Array.isArray(raw.edges) || typeof raw.generation !== 'string') {
        throw new Error('Repository map response has no graph snapshot metadata.');
    }
    const nodes: GraphNode[] = raw.nodes.map(value => {
        const row = object(value);
        if (!Number.isSafeInteger(row.id)) throw new Error('Repository map contains an invalid source identity.');
        return { id: number(row.id), name: string(row.name), label: string(row.label),
            file_path: string(row.file_path) || undefined, qualified_name: string(row.qualified_name),
            start_line: number(row.start_line) || undefined, end_line: number(row.end_line) || undefined,
            status: row.is_entry === true ? 'entry' : row.is_test === true ? 'test'
                : row.is_exported === true ? 'exported' : undefined,
            in_calls: 0, out_calls: 0,
            documentation: string(row.docstring), x: 0, y: 0, z: 0, size: 1, color: '',
            package_name: string(row.package_name),
        };
    });
    const edges: GraphEdge[] = raw.edges.map(value => {
        const row = object(value);
        if (!Number.isSafeInteger(row.source) || !Number.isSafeInteger(row.target) || typeof row.type !== 'string') throw new Error('Repository map contains an invalid edge.');
        return { source: number(row.source), target: number(row.target), type: row.type,
            id: number(row.id) || undefined, line: number(row.line) || undefined,
            strategy: string(row.strategy) || undefined,
            confidence: typeof row.confidence === 'number' && Number.isFinite(row.confidence) ? row.confidence : undefined };
    });
    countCalls(nodes, edges);
    const fileLinks = readFileLinks(raw);
    const externalLinks = readExternalLinks(raw);
    return { nodes, edges, total_nodes: number(raw.total_nodes), generation: raw.generation,
        indexedAt: string(raw.indexed_at), nodesTruncated: raw.nodes_truncated !== false,
        edgesTruncated: raw.edges_truncated !== false, ...(fileLinks ? { file_links: fileLinks } : {}),
        ...(externalLinks ? { external_links: externalLinks } : {}) };
}

/** Sets each node's in_calls and out_calls from the CALLS edges among the loaded nodes. */
function countCalls(nodes: GraphNode[], edges: readonly GraphEdge[]): void {
    const byId = new Map(nodes.map(node => [node.id, node]));
    for (const node of nodes) { node.in_calls = 0; node.out_calls = 0; }
    for (const edge of edges) {
        if (edge.type !== 'CALLS') continue;
        const source = byId.get(edge.source); const target = byId.get(edge.target);
        if (source) source.out_calls = (source.out_calls ?? 0) + 1;
        if (target) target.in_calls = (target.in_calls ?? 0) + 1;
    }
}

/**
 * The server's file-to-file table: rows of [source file, target file, kind, count].
 * A partial table would undercount some pairs, so it is used only when marked complete.
 */
function readFileLinks(raw: Record<string, unknown>): FileLink[] | undefined {
    if (raw.file_links_complete !== true || !Array.isArray(raw.file_links)) return undefined;
    const links: FileLink[] = [];
    for (const row of raw.file_links) {
        if (!Array.isArray(row) || row.length !== 4) return undefined;
        const [source, target, type, count] = row as unknown[];
        if (typeof source !== 'string' || typeof target !== 'string' || typeof type !== 'string'
            || !Number.isSafeInteger(count) || (count as number) < 1) return undefined;
        links.push({ source, target, type, count: count as number });
    }
    return links;
}

const EXTERNAL_KINDS: readonly string[] = ['program', 'env', 'request', 'image', 'library'];

/**
 * The server's table of outside connections: rows of [source file, kind, name, count].
 * Like the file-to-file table, it is used only when marked complete and every row is valid.
 */
function readExternalLinks(raw: Record<string, unknown>): ExternalLink[] | undefined {
    if (raw.external_links_complete !== true || !Array.isArray(raw.external_links)) return undefined;
    const links: ExternalLink[] = [];
    for (const row of raw.external_links) {
        if (!Array.isArray(row) || row.length !== 4) return undefined;
        const [source, kind, name, count] = row as unknown[];
        if (typeof source !== 'string' || !source || typeof kind !== 'string' || !EXTERNAL_KINDS.includes(kind)
            || typeof name !== 'string' || !name || !Number.isSafeInteger(count) || (count as number) < 1) return undefined;
        links.push({ source, kind: kind as ExternalKind, name, count: count as number });
    }
    return links;
}

/** Numeric IDs and source locations may change on reindexing. */
export function resolveRepositorySelection(selected: GraphNode | undefined, snapshot?: RepositorySnapshot, selectedIn?: string): GraphNode | undefined {
    if (!selected || !snapshot) return selected;
    const current = snapshot.nodes.find(candidate => selected.qualified_name
        ? candidate.qualified_name === selected.qualified_name && candidate.file_path === selected.file_path
        : candidate.id === selected.id && candidate.name === selected.name && candidate.file_path === selected.file_path);
    // A symbol picked from the whole index (an opened area or file, a search match) need not be
    // in the sample. It stays valid while the index it was picked from is still the current one.
    return current ?? (selectedIn && selectedIn === snapshotIndex(snapshot) ? selected : undefined);
}

/** Which index a snapshot was read from: equal text means the same index, a reindex changes it. */
export function snapshotIndex(snapshot: RepositorySnapshot | undefined): string {
    return snapshot ? `${snapshot.generation}@${snapshot.indexedAt}` : '';
}

/**
 * The panel shown under a selected symbol: ready-made, or made from the graph the map draws.
 * The second form lets the panel read an opened area's symbols and relationships, which the
 * repository sample may not hold.
 */
export type SelectionPanel = ReactNode | ((graph: GraphData | undefined) => ReactNode);
export const showSelectionPanel = (panel: SelectionPanel, graph: GraphData | undefined): ReactNode =>
    typeof panel === 'function' ? panel(graph) : panel;

/** A cold daemon or interrupted large response can recover without a page reload. */
export async function fetchRepositorySnapshot(project: string, signal: AbortSignal, onRetry?: (attempt: number) => void): Promise<RepositorySnapshot> {
    for (let attempt = 0; ; attempt++) {
        let raw: unknown;
        try {
            const response = await fetch(`/api/repository-map?${new URLSearchParams({ project })}`, { signal });
            if (!response.ok) {
                const error = new Error(`Repository map returned HTTP ${response.status}.`);
                if (![408, 429, 502, 503, 504].includes(response.status)) throw Object.assign(error, { permanent: true });
                throw error;
            }
            raw = await response.json();
        } catch (error) {
            if (signal.aborted || attempt >= 2 || (error instanceof Error && 'permanent' in error)) throw error;
            onRetry?.(attempt + 1);
            await new Promise<void>((resolve, reject) => {
                const abort = () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); };
                const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, 750 * (attempt + 1));
                signal.addEventListener('abort', abort, { once: true });
                if (signal.aborted) abort();
            });
            continue;
        }
        // Invalid graph identities are a data error; retries cannot establish their meaning.
        return readRepositorySnapshot(raw);
    }
}

export function useRepositorySnapshot(project: string, revision: number) {
    const [reading, setReading] = useState<{ project: string; snapshot?: RepositorySnapshot; error?: string; loading: boolean }>({ project: '', loading: false });
    useEffect(() => {
        if (!project) return;
        const controller = new AbortController();
        setReading({ project, loading: true });
        void fetchRepositorySnapshot(project, controller.signal, attempt => {
            if (!controller.signal.aborted) setReading({ project, loading: true, error: `Repository connection interrupted. Retrying (${attempt}/2)…` });
        }).then(snapshot => { if (!controller.signal.aborted) setReading({ project, snapshot, loading: false }); })
            .catch((error: unknown) => { if (!controller.signal.aborted) setReading({ project, loading: false, error: error instanceof Error ? error.message : String(error) }); });
        return () => controller.abort();
    }, [project, revision]);
    return reading.project === project ? reading : { project, loading: Boolean(project) };
}

/**
 * Everything the index holds under one opened area or file:
 * GET /api/repository-map?project=…&path=src/ui. The answer has the same shape as the
 * repository sample: the symbols under the path, every relation touching one of them and
 * the symbol at its other end; total_nodes counts the symbols under the path.
 */
export async function fetchRepositoryPath(project: string, path: string, signal: AbortSignal): Promise<RepositorySnapshot> {
    const response = await fetch(`/api/repository-map?${new URLSearchParams({ project, path })}`, { signal });
    if (!response.ok) throw new Error(`The map of ${path} returned HTTP ${response.status}.`);
    return readRepositorySnapshot(await response.json());
}

/**
 * The repository sample with an opened path's answer added: every node and edge of both,
 * once. Totals and the whole-index count tables (file_links, external_links) stay the
 * sample's; the call counts are taken again over the merged edges.
 */
export function withOpenedPath<T extends GraphData>(base: T, opened: GraphData): T {
    const nodes = new Map(base.nodes.map(node => [node.id, { ...node }]));
    for (const node of opened.nodes) if (!nodes.has(node.id)) nodes.set(node.id, { ...node });
    const edgeKey = (edge: GraphEdge) => edge.id !== undefined ? `#${edge.id}` : `${edge.source}:${edge.type}:${edge.target}`;
    const edges = new Map(base.edges.map(edge => [edgeKey(edge), edge]));
    for (const edge of opened.edges) if (!edges.has(edgeKey(edge))) edges.set(edgeKey(edge), edge);
    const merged = [...nodes.values()];
    countCalls(merged, [...edges.values()]);
    return { ...base, nodes: merged, edges: [...edges.values()] };
}

/** What the map knows about the opened area or file. */
export interface OpenedPathReading {
    /** The graph to draw: the sample, with the opened path's answer once it has arrived. */
    graph: GraphData;
    /**
     * whole: the sample already holds every symbol, nothing to load; loading; complete: every
     * symbol under the path and its relations are loaded; partial: the answer reached a limit;
     * failed: the sample is shown, `error` says why.
     */
    state: 'whole' | 'loading' | 'complete' | 'partial' | 'failed';
    /** The symbols under the path in the index, once known. */
    total?: number;
    error?: string;
}

/**
 * Loads the opened area or file from the whole index while the map shows it.
 * A repository small enough to fit the sample is never asked again. The last answers
 * are kept, so going back to an area does not load it twice.
 */
export function useOpenedPath(project: string, generation: string | undefined, base: GraphData, path: string | undefined, active: boolean): OpenedPathReading {
    const answers = useRef(new Map<string, RepositorySnapshot>());
    const [reading, setReading] = useState<{ key: string; snapshot?: RepositorySnapshot; error?: string }>();
    const sampled = base.total_nodes > base.nodes.length;
    const key = path && sampled ? JSON.stringify([project, generation ?? '', path]) : undefined;
    useEffect(() => {
        if (!key || !path || !active) return;
        const kept = answers.current.get(key);
        if (kept) { setReading({ key, snapshot: kept }); return; }
        const controller = new AbortController();
        setReading({ key });
        void fetchRepositoryPath(project, path, controller.signal).then(snapshot => {
            if (controller.signal.aborted) return;
            if (answers.current.size >= 4) answers.current.delete(answers.current.keys().next().value!);
            answers.current.set(key, snapshot);
            setReading({ key, snapshot });
        }).catch((error: unknown) => {
            if (!controller.signal.aborted) setReading({ key, error: error instanceof Error ? error.message : String(error) });
        });
        return () => controller.abort();
    }, [key, path, project, active]);
    const current = reading?.key === key ? reading : undefined;
    const snapshot = current?.snapshot;
    const graph = useMemo(() => snapshot ? withOpenedPath(base, snapshot) : base, [base, snapshot]);
    if (!key) return { graph: base, state: 'whole' };
    if (current?.error) return { graph: base, state: 'failed', error: current.error };
    if (!snapshot) return { graph: base, state: 'loading' };
    return { graph, state: snapshot.nodesTruncated || snapshot.edgesTruncated ? 'partial' : 'complete', total: snapshot.total_nodes };
}
