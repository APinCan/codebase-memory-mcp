import { describe, expect, it } from 'vitest';
import type { GraphData, GraphNode } from '../galaxy/types';
import { buildSemanticGraph, type SemanticEdge } from './semantic-graph';
import { bundleEdges, bundleEnds, bundleWeight, kindsText, pairId } from './edge-bundles';

const edge = (source: string, target: string, type: string, count: number): SemanticEdge =>
    ({ id: `${source}→${type}→${target}`, source, target, type, count, evidence: [] });

describe('connection bundles: one line per pair of parts', () => {
    it('joins every kind and both directions of a pair into one bundle, busiest pair first', () => {
        const bundles = bundleEdges([
            edge('area:src/ui', 'area:src/foundation', 'CALLS', 196),
            edge('area:src/ui', 'area:src/foundation', 'IMPORTS', 57),
            edge('area:src/foundation', 'area:src/ui', 'USAGE', 13),
            edge('area:tests', 'area:src/ui', 'CALLS', 58),
        ]);
        expect(bundles.map(bundle => [bundle.id, bundle.count])).toEqual([
            ['area:src/foundation↔area:src/ui', 266],
            ['area:src/ui↔area:tests', 58],
        ]);
        const [ui] = bundles;
        expect([ui!.forward, ui!.backward]).toEqual([13, 253]);
        expect(ui!.kinds).toEqual([['CALLS', 196], ['IMPORTS', 57], ['USAGE', 13]]);
        // A click on the line selects its busiest relationship.
        expect(ui!.edges[0]!.type).toBe('CALLS');
        expect(kindsText(ui!)).toBe('calls 196 · imports 57 · usage 13');
        expect(kindsText(ui!, 1)).toBe('calls 196 · +2 more');
    });
    it('names the ends in the busier direction, with ↔ when relationships run both ways', () => {
        const [both] = bundleEdges([edge('b', 'a', 'CALLS', 9), edge('a', 'b', 'CALLS', 2)]);
        expect(bundleEnds(both!)).toEqual({ from: 'b', to: 'a', arrow: '↔' });
        const [one] = bundleEdges([edge('a', 'b', 'IMPORTS', 4)]);
        expect(bundleEnds(one!)).toEqual({ from: 'a', to: 'b', arrow: '→' });
        expect(pairId('b', 'a')).toBe(pairId('a', 'b'));
    });
    it('steps the thickness at 100 and 1,000 relationships', () => {
        expect([1, 99, 100, 999, 1_000, 2_917].map(bundleWeight)).toEqual([0, 0, 1, 1, 2, 2]);
    });
    it('caps the map by pairs, keeps every kind of a kept pair, and counts each kind before the cap', () => {
        const node = (id: number, path: string, name = `f${id}`): GraphNode => ({ id, label: 'Function', name, qualified_name: `${path}:${name}`, file_path: path, x: 0, y: 0, z: 0, size: 1, color: '' });
        // a ↔ b share three kinds; c and d hang on a with one call each.
        const graph: GraphData = { nodes: [node(1, 'a/x.ts'), node(2, 'b/x.ts'), node(3, 'c/x.ts'), node(4, 'd/x.ts')], total_nodes: 4, edges: [
            { source: 1, target: 2, type: 'CALLS' }, { source: 1, target: 2, type: 'IMPORTS' }, { source: 2, target: 1, type: 'USAGE' },
            { source: 3, target: 1, type: 'CALLS' }, { source: 4, target: 1, type: 'CALLS' },
        ] };
        const model = buildSemanticGraph(graph, { view: 'overview', maxEdges: 2 });
        const pairs = bundleEdges(model.edges);
        expect(pairs).toHaveLength(2);
        expect(pairs[0]!.kinds.map(([type]) => type).sort()).toEqual(['CALLS', 'IMPORTS', 'USAGE']);
        // The third pair is not drawn, but kept for the connection lists, not omitted.
        expect(model.undrawnEdges?.map(edge => [edge.type, edge.count])).toEqual([['CALLS', 1]]);
        expect(model.omittedEdges).toBe(0);
        expect(model.relationCounts).toEqual({ CALLS: 3, IMPORTS: 1, USAGE: 1 });
    });
});
