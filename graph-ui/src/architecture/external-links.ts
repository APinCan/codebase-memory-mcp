/**
 * What the code reaches outside the repository, as parts of the source map.
 *
 * The index records five kinds of outside connection: libraries the code imports (react,
 * stdio.h), programs it runs (git, make), environment variables it reads (HOME), network
 * addresses it requests (/api/users) and container images it builds on (ubuntu). None of
 * them has a file of its own, so the folder map never showed them. Here each kind becomes one box in an "External" lane, and each part
 * of the map that reaches it gets one line to that box. Selecting a box or a line lists the
 * names behind it with how many places in the code use each.
 *
 * The rows come from the server, counted over the whole index (GraphData.external_links).
 */
import type { ExternalKind, ExternalLink } from '../galaxy/types';
import type { SemanticEdge, SemanticNode } from './semantic-graph';

interface KindText {
    /** The box's name in the inspector and tooltip. */
    label: string;
    /** The box's name on its chip, which is too narrow for the full name. */
    short: string;
    /** The relationship of a line from a part to the box: "runs", "reads env". */
    edgeType: string;
    /** What one name is: ['program', 'programs']. */
    noun: [string, string];
    /** The index relationships the counts come from, for readers who query the index. */
    indexed: string;
    /** What one count is: a place in the code, or for a library one file importing it. */
    unit: [string, string];
}

const PLACES: [string, string] = ['place', 'places'];

export const EXTERNAL_KINDS: Record<ExternalKind, KindText> = {
    library: { label: 'Libraries imported', short: 'Libraries', edgeType: 'IMPORTS_LIBRARY', noun: ['library', 'libraries'],
        indexed: 'imports that name no project file', unit: ['import', 'imports'] },
    program: { label: 'Programs run', short: 'Programs', edgeType: 'RUNS', noun: ['program', 'programs'], indexed: 'SPAWNS', unit: PLACES },
    env: { label: 'Environment variables', short: 'Env vars', edgeType: 'READS_ENV', noun: ['variable', 'variables'], indexed: 'CONFIGURES', unit: PLACES },
    request: { label: 'Network requests', short: 'Requests', edgeType: 'REQUESTS', noun: ['address', 'addresses'], indexed: 'HTTP_CALLS and GRAPHQL_CALLS', unit: PLACES },
    image: { label: 'Container images', short: 'Images', edgeType: 'USES_IMAGE', noun: ['image', 'images'], indexed: 'DEPENDS_ON and USAGE', unit: PLACES },
};

/** Box order in the lane: the kinds most code reaches first. */
const KIND_ORDER: ExternalKind[] = ['library', 'program', 'env', 'request', 'image'];

/** One name behind a box or line, with how many places in the code reach it. */
export interface ExternalItem {
    name: string;
    count: number;
}

/** A name as people read it: the index writes "<dynamic>" for a program chosen while the code runs. */
export const externalName = (kind: ExternalKind, name: string) =>
    kind === 'program' && name === '<dynamic>' ? '(chosen at run time)' : name;

/** The kind an External box or a line to it stands for: 'external:env' → 'env'. */
export function externalKindOf(id: string): ExternalKind | undefined {
    const kind = id.startsWith('external:') ? id.slice('external:'.length) : '';
    return Object.hasOwn(EXTERNAL_KINDS, kind) ? kind as ExternalKind : undefined;
}

/** Where an External box stands in its lane: 0 for libraries, the top box. */
export function externalBoxRank(id: string): number {
    const kind = externalKindOf(id);
    return kind ? KIND_ORDER.indexOf(kind) : KIND_ORDER.length;
}

/** "1 program" / "12 programs". */
export const countNoun = (kind: ExternalKind, count: number) =>
    `${count.toLocaleString()} ${EXTERNAL_KINDS[kind].noun[count === 1 ? 0 : 1]}`;

/** How much code reaches a name: "3 places", or "3 imports" for a library (one per importing file). */
export const usesText = (kind: ExternalKind, count: number) =>
    `${count.toLocaleString()} ${EXTERNAL_KINDS[kind].unit[count === 1 ? 0 : 1]}`;

/** Names with their counts, busiest first, then by name. */
function sortedItems(counts: Map<string, number>): ExternalItem[] {
    return [...counts].map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * The External boxes and their lines for one map.
 *
 * partOf names the part of the map a source file belongs to (its area or file box), or
 * undefined when the file is not on this map: inside an opened area, the outside
 * connections of other areas are not this area's.
 */
export function externalParts(links: readonly ExternalLink[], partOf: (file: string) => string | undefined): { nodes: SemanticNode[]; edges: SemanticEdge[] } {
    // kind → name → count over the whole map, and (part, kind) → name → count per line.
    const perKind = new Map<ExternalKind, Map<string, number>>();
    const perLine = new Map<string, { part: string; kind: ExternalKind; names: Map<string, number> }>();
    for (const link of links) {
        const part = partOf(link.source);
        if (!part) continue;
        const name = externalName(link.kind, link.name);
        const names = perKind.get(link.kind) ?? new Map<string, number>();
        names.set(name, (names.get(name) ?? 0) + link.count);
        perKind.set(link.kind, names);
        const key = `${part}→${link.kind}`;
        const line = perLine.get(key) ?? { part, kind: link.kind, names: new Map<string, number>() };
        line.names.set(name, (line.names.get(name) ?? 0) + link.count);
        perLine.set(key, line);
    }
    const nodes: SemanticNode[] = KIND_ORDER.filter(kind => perKind.has(kind)).map(kind => {
        const items = sortedItems(perKind.get(kind)!);
        const uses = items.reduce((sum, item) => sum + item.count, 0);
        return { id: `external:${kind}`, kind: 'external', kindLabel: 'Outside the repository',
            label: `${EXTERNAL_KINDS[kind].label} · ${items.length.toLocaleString()}`,
            shortLabel: `${EXTERNAL_KINDS[kind].short} · ${items.length.toLocaleString()}`,
            detail: `${countNoun(kind, items.length)} · ${usesText(kind, uses)} in the code · from ${EXTERNAL_KINDS[kind].indexed} in the index`,
            position: [0, 0, 0], count: uses, members: [], items };
    });
    const edges: SemanticEdge[] = [...perLine.values()].map(({ part, kind, names }) => {
        const items = sortedItems(names);
        const type = EXTERNAL_KINDS[kind].edgeType;
        return { id: `${part}→${type}→external:${kind}`, source: part, target: `external:${kind}`, type,
            count: items.reduce((sum, item) => sum + item.count, 0), evidence: [], items };
    });
    return { nodes, edges };
}
