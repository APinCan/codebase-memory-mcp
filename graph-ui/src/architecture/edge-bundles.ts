/**
 * Connection bundles: every relationship between two parts of the map as one line.
 *
 * Two folders are often linked by several kinds of relationship at once (calls, imports,
 * usage), in both directions. One line per kind gave the overview about a hundred thin
 * lines of equal weight, though one pair of folders shared 2,917 relationships and another
 * 11. A bundle is the single line for a pair: its thickness says how many relationships it
 * carries, its label and the relationship buttons say which kinds.
 */
import type { SemanticEdge } from './semantic-graph';

export interface EdgeBundle {
    /** "a↔b": both part ids in sorted order, so a → b and b → a share one bundle. */
    id: string;
    a: string;
    b: string;
    /** Relationships in both directions together. */
    count: number;
    /** Relationships from a to b. */
    forward: number;
    /** Relationships from b to a. */
    backward: number;
    /** Each kind with its count, busiest first: [['CALLS', 196], ['IMPORTS', 57]]. */
    kinds: [string, number][];
    /** The underlying edges, busiest first; selecting the bundle selects the first. */
    edges: SemanticEdge[];
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const busiestFirst = (x: { count: number; id: string }, y: { count: number; id: string }) => y.count - x.count || compare(x.id, y.id);

/** The bundle id of a pair of parts, the same whichever way round they are given. */
export const pairId = (one: string, other: string) => one < other ? `${one}↔${other}` : `${other}↔${one}`;

/** Relationship counts per kind, busiest first: [['CALLS', 4210], ['IMPORTS', 980]]. */
export function countKinds(edges: readonly SemanticEdge[]): [string, number][] {
    const counts = new Map<string, number>();
    for (const edge of edges) counts.set(edge.type, (counts.get(edge.type) ?? 0) + edge.count);
    return [...counts].sort((x, y) => y[1] - x[1] || compare(x[0], y[0]));
}

/** One bundle per pair of parts, busiest pair first. */
export function bundleEdges(edges: readonly SemanticEdge[]): EdgeBundle[] {
    const bundles = new Map<string, EdgeBundle>();
    for (const edge of edges) {
        const id = pairId(edge.source, edge.target);
        const bundle = bundles.get(id) ?? { id, a: edge.source < edge.target ? edge.source : edge.target,
            b: edge.source < edge.target ? edge.target : edge.source, count: 0, forward: 0, backward: 0, kinds: [], edges: [] };
        bundle.count += edge.count;
        if (edge.source === bundle.a) bundle.forward += edge.count; else bundle.backward += edge.count;
        bundle.edges.push(edge);
        bundles.set(id, bundle);
    }
    for (const bundle of bundles.values()) {
        bundle.edges.sort(busiestFirst);
        bundle.kinds = countKinds(bundle.edges);
    }
    return [...bundles.values()].sort(busiestFirst);
}

/** Line thickness steps: a bundle gets thicker at 100 and again at 1,000 relationships. */
export const BUNDLE_STEPS = [100, 1_000] as const;

/** 0 below 100 relationships, 1 from 100, 2 from 1,000. */
export function bundleWeight(count: number): number {
    return BUNDLE_STEPS.filter(step => count >= step).length;
}

/** How many of the busiest bundles the map draws clearly while nothing is in focus; the others stay faint. */
export const CLEAR_BUNDLES = 15;

/** "CALLS" → "calls", "DATA_FLOWS" → "data flows". */
export const relationName = (type: string) => type.replaceAll('_', ' ').toLowerCase();

/** The kinds of a bundle in words: "calls 196 · imports 57 · usage 13", the busiest few only. */
export function kindsText(bundle: EdgeBundle, limit = 3): string {
    const shown = bundle.kinds.slice(0, limit).map(([type, count]) => `${relationName(type)} ${count.toLocaleString()}`);
    if (bundle.kinds.length > limit) shown.push(`+${bundle.kinds.length - limit} more`);
    return shown.join(' · ');
}

/**
 * The two ends in reading order: the busier direction runs left to right, and the arrow
 * is ↔ when relationships run both ways.
 */
export function bundleEnds(bundle: EdgeBundle): { from: string; to: string; arrow: '→' | '↔' } {
    const reversed = bundle.backward > bundle.forward;
    return { from: reversed ? bundle.b : bundle.a, to: reversed ? bundle.a : bundle.b, arrow: bundle.forward && bundle.backward ? '↔' : '→' };
}
