import type { GraphData } from '../galaxy/types';
import type { HotspotCatalog } from './hotspot-map';
import { areaOf, MAP_RELATIONS } from './repository-map';

export interface HotspotArea {
    path: string;
    findings: number;
    files: number;
    dependentFiles: number;
    peakFanIn?: number;
}

/** File-to-file relationships: the server's complete table when sent, else the loaded edges. */
function fileRelations(graph: GraphData): { source?: string; target?: string; type: string }[] {
    if (graph.file_links) return graph.file_links;
    const nodes = new Map(graph.nodes.map(node => [node.id, node]));
    return graph.edges.map(edge => ({ source: nodes.get(edge.source)?.file_path, target: nodes.get(edge.target)?.file_path, type: edge.type }));
}

/** Unique outside files with direct incoming dependencies, never transitive impact or runtime traffic. */
export function hotspotAreas(catalog: HotspotCatalog, graph: GraphData): HotspotArea[] {
    const incoming = new Map<string, Set<string>>();
    for (const { source, target, type } of fileRelations(graph)) {
        if (!(MAP_RELATIONS as readonly string[]).includes(type)) continue;
        if (!source || !target || areaOf(source) === areaOf(target)) continue;
        const area = areaOf(target);
        if (!catalog.byArea.has(area)) continue;
        const files = incoming.get(area) ?? new Set<string>();
        files.add(source); incoming.set(area, files);
    }
    return [...catalog.byArea].sort(([a, first], [b, second]) => second.peakScore - first.peakScore || a.localeCompare(b))
        .map(([path, group]) => ({ path, findings: group.findings.length,
            files: new Set(group.findings.flatMap(finding => finding.filePath ? [finding.filePath] : [])).size,
            dependentFiles: incoming.get(path)?.size ?? 0, peakFanIn: group.maxFanIn }));
}
