import { describe, expect, it, vi } from 'vitest';
import { fetchRepositoryPath, fetchRepositorySnapshot, readRepositorySnapshot, resolveRepositorySelection, snapshotIndex, withOpenedPath } from './repository-source';

describe('logical repository snapshot', () => {
    it('retains source-free route identities without inventing a source file and derives call degree only from calls', () => {
        const graph = readRepositorySnapshot({ generation: 'fixture-g1', indexed_at: '2026-09-09', total_nodes: 3,
            nodes_truncated: false, edges_truncated: false,
            nodes: [{ id: 1, label: 'Route', name: '/api/test' },
                { id: 2, label: 'Function', name: 'serve', file_path: 'src/api.ts', is_entry: true, start_line: 12, package_name: 'api' },
                { id: 3, label: 'Function', name: 'test', file_path: 'tests/api.ts', is_test: true }],
            edges: [{ id: 8, source: 3, target: 2, type: 'CALLS', line: 30 }, { id: 9, source: 3, target: 2, type: 'IMPORTS' }] });
        expect(graph.nodes[0].file_path).toBeUndefined();
        expect(graph.nodes[1]).toMatchObject({ status: 'entry', in_calls: 1, package_name: 'api' });
        expect(graph.nodes[2]).toMatchObject({ status: 'test', out_calls: 1 });
        expect(graph.edges[0]).toMatchObject({ id: 8, source: 3, target: 2, type: 'CALLS', line: 30 });
        expect(graph.nodesTruncated).toBe(false);
    });
    it('moves source navigation and documentation together with a stable symbol after reindexing', () => {
        const snapshot = readRepositorySnapshot({ generation: 'new', nodes: [{ id: 12, name: 'serve', qualified_name: 'p.serve', file_path: 'server.ts', start_line: 40, docstring: 'Current docs' }], edges: [] });
        const old = { ...snapshot.nodes[0], id: 3, start_line: 10, documentation: 'Old docs' };
        expect(resolveRepositorySelection(old, snapshot)).toMatchObject({ id: 12, start_line: 40, documentation: 'Current docs' });
        expect(resolveRepositorySelection({ ...old, qualified_name: 'p.removed' }, snapshot)).toBeUndefined();
    });
    it('keeps a symbol picked outside the sample while its index is current, and drops it after a reindex', () => {
        const snapshot = readRepositorySnapshot({ generation: 'g1', indexed_at: 't1', nodes: [], edges: [] });
        const picked = { id: 7, name: 'deep', qualified_name: 'p.deep', label: 'Function', file_path: 'src/deep.ts', x: 0, y: 0, z: 0, size: 1, color: '#999999' };
        expect(snapshotIndex(snapshot)).toBe('g1@t1');
        expect(resolveRepositorySelection(picked, snapshot, 'g1@t1')).toBe(picked);
        expect(resolveRepositorySelection(picked, snapshot, 'g0@t0')).toBeUndefined();
        expect(resolveRepositorySelection(picked, snapshot)).toBeUndefined();
    });
    it('reads the complete file-to-file table, and ignores one that is partial or malformed', () => {
        const base = { generation: 'g', nodes: [], edges: [] };
        const rows = [['src/a.c', 'src/b.c', 'CALLS', 3], ['src/a.c', 'src/b.c', 'IMPORTS', 1]];
        expect(readRepositorySnapshot({ ...base, file_links: rows, file_links_complete: true }).file_links).toEqual([
            { source: 'src/a.c', target: 'src/b.c', type: 'CALLS', count: 3 },
            { source: 'src/a.c', target: 'src/b.c', type: 'IMPORTS', count: 1 }]);
        // A partial table would undercount, so the map keeps its sample counts instead.
        expect(readRepositorySnapshot({ ...base, file_links: rows, file_links_complete: false }).file_links).toBeUndefined();
        expect(readRepositorySnapshot({ ...base, file_links: [['src/a.c', 'src/b.c', 'CALLS', 0]], file_links_complete: true }).file_links).toBeUndefined();
        expect(readRepositorySnapshot(base).file_links).toBeUndefined();
    });
    it('reads the complete table of outside connections, and ignores one that is partial or malformed', () => {
        const base = { generation: 'g', nodes: [], edges: [] };
        const rows = [['scripts/build.py', 'program', 'git', 2], ['src/app.c', 'env', 'HOME', 1], ['src/app.c', 'library', 'stdio.h', 1]];
        expect(readRepositorySnapshot({ ...base, external_links: rows, external_links_complete: true }).external_links).toEqual([
            { source: 'scripts/build.py', kind: 'program', name: 'git', count: 2 },
            { source: 'src/app.c', kind: 'env', name: 'HOME', count: 1 },
            { source: 'src/app.c', kind: 'library', name: 'stdio.h', count: 1 }]);
        expect(readRepositorySnapshot({ ...base, external_links: rows, external_links_complete: false }).external_links).toBeUndefined();
        // A kind this client does not know would be drawn as something it is not.
        expect(readRepositorySnapshot({ ...base, external_links: [['a.c', 'socket', 'x', 1]], external_links_complete: true }).external_links).toBeUndefined();
        expect(readRepositorySnapshot(base).external_links).toBeUndefined();
    });
    it('refuses missing snapshot metadata instead of labeling an empty graph as complete', () => {
        expect(() => readRepositorySnapshot({ nodes: [], edges: [] })).toThrow('snapshot metadata');
        expect(readRepositorySnapshot({ nodes: [], edges: [], generation: 'fixture' }).nodesTruncated).toBe(true);
    });
});

it('recovers from an interrupted response and respects cancellation before retrying', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ ok: true, json: async () => ({ generation: 'reconnected', nodes: [], edges: [] }) });
    vi.stubGlobal('fetch', fetcher);
    try {
        const ready = fetchRepositorySnapshot('actual-project', new AbortController().signal);
        await vi.runAllTimersAsync();
        expect((await ready).generation).toBe('reconnected'); expect(fetcher).toHaveBeenCalledTimes(2);
        fetcher.mockReset().mockRejectedValue(new TypeError('Failed to fetch'));
        const controller = new AbortController();
        const cancelled = fetchRepositorySnapshot('previous-project', controller.signal);
        const assertion = expect(cancelled).rejects.toThrow('Aborted');
        await Promise.resolve(); controller.abort(); await assertion;
        await vi.runAllTimersAsync(); expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); vi.useRealTimers(); }
});

it('does not retry a malformed graph or a permanent server response', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ nodes: [], edges: [] }) })
        .mockResolvedValueOnce({ ok: false, status: 404 });
    vi.stubGlobal('fetch', fetcher);
    try {
        await expect(fetchRepositorySnapshot('p', new AbortController().signal)).rejects.toThrow('snapshot metadata');
        await expect(fetchRepositorySnapshot('p', new AbortController().signal)).rejects.toThrow('HTTP 404');
        expect(fetcher).toHaveBeenCalledTimes(2);
    } finally { vi.unstubAllGlobals(); }
});

describe('an opened area or file read from the whole index', () => {
    const sample = readRepositorySnapshot({ generation: 'g1', total_nodes: 900, nodes_truncated: true, edges_truncated: false,
        nodes: [{ id: 1, label: 'Function', name: 'serve', file_path: 'src/ui/server.c' }],
        edges: [], file_links: [['src/ui/server.c', 'src/store/store.c', 'CALLS', 7]], file_links_complete: true });
    const opened = readRepositorySnapshot({ generation: 'g1', path: 'src/ui', total_nodes: 2, nodes_truncated: false, edges_truncated: false,
        nodes: [{ id: 1, label: 'Function', name: 'serve', file_path: 'src/ui/server.c' },
            { id: 2, label: 'Function', name: 'route', file_path: 'src/ui/routes.c' },
            { id: 3, label: 'Function', name: 'open_store', file_path: 'src/store/store.c' }],
        edges: [{ id: 10, source: 1, target: 2, type: 'CALLS' }, { id: 11, source: 2, target: 3, type: 'CALLS' }] });

    it('adds the symbols and relations under the path to the sample, each once, and keeps the sample totals and count tables', () => {
        const merged = withOpenedPath(sample, opened);
        expect(merged.nodes.map(node => node.id)).toEqual([1, 2, 3]);
        expect(merged.edges.map(edge => edge.id)).toEqual([10, 11]);
        expect(merged.total_nodes).toBe(900);
        expect(merged.file_links).toEqual(sample.file_links);
        // Call counts follow the merged edges; the sample's own nodes are not changed.
        expect(merged.nodes.find(node => node.id === 2)).toMatchObject({ in_calls: 1, out_calls: 1 });
        expect(sample.nodes[0].out_calls).toBe(0);
    });

    it('asks the server for the path, and says which path failed', async () => {
        const fetchMock = vi.fn(async () => new Response(JSON.stringify({ generation: 'g1', nodes: [], edges: [] })));
        vi.stubGlobal('fetch', fetchMock);
        try {
            await fetchRepositoryPath('p', 'src/ui', new AbortController().signal);
            expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe('/api/repository-map?project=p&path=src%2Fui');
            fetchMock.mockResolvedValueOnce(new Response('{}', { status: 500 }));
            await expect(fetchRepositoryPath('p', 'src/ui', new AbortController().signal)).rejects.toThrow('The map of src/ui returned HTTP 500.');
        } finally {
            vi.unstubAllGlobals();
        }
    });
});
