import { describe, expect, it, vi } from 'vitest';
import type { GraphData, GraphNode } from '../galaxy/types';
import type { ArchitectureHotspot } from '../core/intelligence-provider';
import { buildHotspotGraph, collectHotspots } from './hotspot-map';
import { callAreas, hotspotCallQuery, loadHotspotCalls, readCallRows, relationsText, withHotspotCalls } from './hotspot-calls';
import { nodeRole } from './part-roles';

const node = (id: number, name: string, file: string): GraphNode => ({ id, name, qualified_name: `project.${name}`, label: 'Function', file_path: file, start_line: 10, x: 0, y: 0, z: 0, size: 1, color: '' });
const graph: GraphData = { nodes: [node(1, 'make_temp', 'src/foundation/compat.c'), node(2, 'open_store', 'src/store/store.c')], edges: [], total_nodes: 2 };
const findings: ArchitectureHotspot[] = [{ name: 'make_temp', qualifiedName: 'project.make_temp', filePath: 'src/foundation/compat.c', fanIn: 854 },
    { name: 'open_store', qualifiedName: 'project.open_store', filePath: 'src/store/store.c', fanIn: 200 }];
const hotspots = () => buildHotspotGraph(graph, collectHotspots(findings, graph));

describe('the callers and callees of a selected hotspot', () => {
    it('asks the index for the calls of exactly that definition, counted per file of the other end', () => {
        expect(hotspotCallQuery('callers', 'project.make_temp', 'src/foundation/compat.c')).toBe(
            'MATCH (s)-[r:CALLS|IMPORTS|USAGE|INHERITS|IMPLEMENTS|DATA_FLOWS]->(t) WHERE t.qualified_name = "project.make_temp" AND t.file_path = "src/foundation/compat.c" RETURN s.file_path AS file, type(r) AS kind, count(s) AS calls');
        expect(hotspotCallQuery('callees', 'project.say "hi"')).toBe(
            'MATCH (s)-[r:CALLS|IMPORTS|USAGE|INHERITS|IMPLEMENTS|DATA_FLOWS]->(t) WHERE s.qualified_name = "project.say \\"hi\\"" RETURN t.file_path AS file, type(r) AS kind, count(t) AS calls');
    });
    it('reads both directions, busiest file first, and drops rows without a file', async () => {
        const queryRows = vi.fn(async (_project: string, query: string) => query.includes('t.qualified_name')
            ? [{ file: 'tests/test_a.c', calls: '3' }, { file: 'tests/test_b.c', calls: '12' }, { file: '', calls: '4' }]
            : [{ file: 'src/foundation/str.c', calls: '1' }]);
        const calls = await loadHotspotCalls('p', { qualified_name: 'project.make_temp', file_path: 'src/foundation/compat.c' }, { client: { queryRows } });
        expect(calls.callers).toEqual([{ file: 'tests/test_b.c', count: 12 }, { file: 'tests/test_a.c', count: 3 }]);
        expect(calls.callees).toEqual([{ file: 'src/foundation/str.c', count: 1 }]);
        expect(readCallRows([{ file: 'a.c', calls: 'many' }])).toEqual([]);
    });
    it('keeps the other kinds apart from the calls, for the panel, in a fixed order', async () => {
        const queryRows = vi.fn(async (_project: string, query: string) => query.includes('t.qualified_name')
            ? [{ file: 'tests/test_a.c', kind: 'CALLS', calls: '3' }, { file: 'src/b.h', kind: 'USAGE', calls: '2' }, { file: 'src/a.c', kind: 'IMPORTS', calls: '1' }]
            : [{ file: 'src/base.c', kind: 'INHERITS', calls: '1' }]);
        const calls = await loadHotspotCalls('p', { qualified_name: 'project.make_temp' }, { client: { queryRows } });
        expect(calls.callers).toEqual([{ file: 'tests/test_a.c', count: 3 }]);
        expect(calls.callees).toEqual([]);
        expect(calls.other).toEqual([
            { side: 'callers', kind: 'IMPORTS', files: [{ file: 'src/a.c', count: 1 }] },
            { side: 'callers', kind: 'USAGE', files: [{ file: 'src/b.h', count: 2 }] },
            { side: 'callees', kind: 'INHERITS', files: [{ file: 'src/base.c', count: 1 }] },
        ]);
    });
    it('sums the whole-index counts in one sentence, and says so when there are none', () => {
        expect(relationsText({ callers: [{ file: 'a.c', count: 2 }, { file: 'b.c', count: 1 }], callees: [{ file: 'c.c', count: 5 }],
            other: [{ side: 'callers', kind: 'IMPORTS', files: [{ file: 'd.c', count: 1 }] }] }))
            .toBe('Whole index: called 3 times from 2 files, calls into 1 file, 1 other relationship.');
        expect(relationsText({ callers: [], callees: [], other: [] })).toBe('No calls, imports, usage or inheritance in the whole index.');
    });
    it('groups the files by area, and folds the quieter areas into one box past eight', () => {
        const files = Array.from({ length: 10 }, (_, index) => ({ file: `src/part${index}/x.c`, count: 10 - index }));
        const areas = callAreas('callers', [...files, { file: 'src/part0/y.c', count: 5 }]);
        expect(areas).toHaveLength(8);
        expect(areas[0]).toMatchObject({ area: 'src/part0', calls: 15, files: [{ file: 'src/part0/x.c', count: 10 }, { file: 'src/part0/y.c', count: 5 }] });
        // part7, part8 and part9 share the last box: 3 + 2 + 1 calls.
        expect(areas[7]).toMatchObject({ folded: 3, calls: 6 });
        expect(areas[7].area).toBeUndefined();
    });
    it('puts the areas that call the hotspot on its left and the areas it calls on its right, each with one line', () => {
        const map = hotspots();
        const focus = map.nodes.find(item => item.label === 'make_temp')!;
        const drawn = withHotspotCalls(map, focus.id, {
            callers: [{ file: 'tests/test_a.c', count: 700 }, { file: 'src/store/store.c', count: 4 }],
            callees: [{ file: 'src/foundation/str.c', count: 2 }] });
        const left = Math.min(...map.nodes.map(item => item.position[0]));
        const right = Math.max(...map.nodes.map(item => item.position[0]));
        const callers = drawn.nodes.filter(item => item.calls?.side === 'callers');
        const callees = drawn.nodes.filter(item => item.calls?.side === 'callees');
        expect(callers.map(item => item.label)).toEqual(['tests', 'src/store']);
        expect(callers.every(item => item.position[0] < left)).toBe(true);
        expect(callees.map(item => item.label)).toEqual(['src/foundation']);
        expect(callees[0].position[0]).toBeGreaterThan(right);
        expect(drawn.edges).toEqual(expect.arrayContaining([
            expect.objectContaining({ source: 'callers:tests', target: focus.id, type: 'CALLS', count: 700 }),
            expect.objectContaining({ source: focus.id, target: 'callees:src/foundation', type: 'CALLS', count: 2 })]));
        expect(drawn.platforms?.map(platform => platform.label)).toEqual(expect.arrayContaining(['Called from', 'Calls into']));
        expect(callers[0].detail).toBe('700 calls to the selected symbol from 1 file');
        // A caller box is coloured by the area its calls come from.
        expect(nodeRole(callers[0])).toBe('tests');
        expect(nodeRole(callers[1])).toBe('product');
        // The selection keeps its scope, so selecting a box keeps the hotspot's calls on the map.
        expect(drawn.scopeKey).toBe(map.scopeKey);
    });
    it('leaves the map as it is for a hotspot that is not on it or has no calls', () => {
        const map = hotspots();
        expect(withHotspotCalls(map, 'hotspot:404', { callers: [{ file: 'a/b.c', count: 1 }], callees: [] })).toBe(map);
        expect(withHotspotCalls(map, map.nodes[0].id, { callers: [], callees: [] })).toBe(map);
    });
});
