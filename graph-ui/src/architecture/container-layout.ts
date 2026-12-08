import type { ContainerTopology } from './container-topology';
import type { SemanticGraph } from './semantic-graph';
import { SCENE_PALETTE } from './scene-palette';
import { OTHER_COLOR, serviceFamilies } from './service-families';
import { architectureText as text } from './strings';

/** One line of the map's colour key: what a colour stands for and how many squares wear it. */
export interface ServiceColorKey { label: string; color: string; count: number }

/** Families of more services than this wrap onto a further line. */
const LONGEST_LINE = 8;

/** Condense cycles before layering. Direction describes callers, not data movement. */
export function layoutContainers(topology: ContainerTopology): { graph: SemanticGraph; cycles: string[][]; colorKey: ServiceColorKey[] } {
    const services = [...topology.services].sort((a, b) => a.id.localeCompare(b.id));
    const ids = new Set(services.map(service => service.id));
    const adjacent = new Map(services.map(service => [service.id, new Set<string>()]));
    for (const edge of topology.connections) if (edge.kind !== 'startup' && ids.has(edge.source) && ids.has(edge.target)) adjacent.get(edge.source)!.add(edge.target);
    const numbers = new Map<string, number>(), low = new Map<string, number>();
    const stack: string[] = [], active = new Set<string>(), groups: string[][] = [];
    const visit = (id: string) => {
        numbers.set(id, numbers.size); low.set(id, numbers.get(id)!); stack.push(id); active.add(id);
        for (const target of [...adjacent.get(id)!].sort()) {
            if (!numbers.has(target)) { visit(target); low.set(id, Math.min(low.get(id)!, low.get(target)!)); }
            else if (active.has(target)) low.set(id, Math.min(low.get(id)!, numbers.get(target)!));
        }
        if (low.get(id) === numbers.get(id)) {
            const group: string[] = []; let next: string;
            do { next = stack.pop()!; active.delete(next); group.push(next); } while (next !== id);
            groups.push(group.sort());
        }
    };
    services.forEach(service => { if (!numbers.has(service.id)) visit(service.id); });
    const membership = new Map(groups.flatMap((group, index) => group.map(id => [id, index] as const)));
    const outgoing = groups.map(() => new Set<number>()), incoming = groups.map(() => 0), layers = groups.map(() => 0);
    for (const [source, targets] of adjacent) for (const target of targets) {
        const a = membership.get(source)!, b = membership.get(target)!;
        if (a !== b && !outgoing[a].has(b)) { outgoing[a].add(b); incoming[b]++; }
    }
    const queue = incoming.flatMap((count, index) => count ? [] : [index]);
    for (let index = 0; index < queue.length; index++) for (const next of outgoing[queue[index]]) {
        layers[next] = Math.max(layers[next], layers[queue[index]] + 1);
        if (--incoming[next] === 0) queue.push(next);
    }
    const rows = new Map<number, typeof services>();
    services.forEach(service => { const layer = layers[membership.get(service.id)!]; rows.set(layer, [...(rows.get(layer) ?? []), service]); });
    // Services named alike form a family (smoke, smoke-amd64, ...): computed over every service, so
    // filtering the map neither moves a square nor changes its colour.
    const families = serviceFamilies(services.map(service => service.name));
    const familyOf = new Map(families.flatMap((family, rank) => family.members.map(name => [name, { family, rank }] as const)));
    const positions = new Map<string, [number, number, number]>();
    let offsetX = 0;
    for (const [, row] of [...rows].sort(([a], [b]) => a - b)) {
        // Each family starts a line of its own, so it reads as one row of squares; the services
        // alone in their family share lines. Pack in two dimensions, reserving the whole region
        // before the next layer so every dependency between condensed cycles still points right.
        const familyGroups = [...new Set(row.map(service => familyOf.get(service.name)!.rank))].sort((a, b) => a - b)
            .map(rank => row.filter(service => familyOf.get(service.name)!.rank === rank));
        const widestFamily = Math.max(0, ...familyGroups.filter(group => familyOf.get(group[0].name)!.family.name).map(group => group.length));
        const columns = Math.max(Math.ceil(Math.sqrt(row.length)), Math.min(widestFamily, LONGEST_LINE));
        const lines = familyGroups.flatMap(group => Array.from({ length: Math.ceil(group.length / columns) }, (_, index) => group.slice(index * columns, (index + 1) * columns)));
        lines.forEach((line, z) => line.forEach((service, x) => positions.set(service.id, [offsetX + x * 28, 0, (z - (lines.length - 1) / 2) * 28])));
        offsetX += (columns - 1) * 28 + 34;
    }
    // The colour: the family, when the names split into more than one group and some group has
    // several services; otherwise (all alike, or all different) built from source or a published image.
    const byFamily = families.length > 1 && families.some(family => family.name);
    const colorOf = (service: typeof services[number]) => byFamily ? familyOf.get(service.name)!.family.color
        : service.sourcePaths.length ? SCENE_PALETTE.serviceSource : SCENE_PALETTE.serviceImage;
    // The key: one line per coloured family, then "other" for every grey square.
    const grey = families.filter(family => family.color === OTHER_COLOR).reduce((sum, family) => sum + family.members.length, 0);
    const colorKey: ServiceColorKey[] = byFamily
        ? [...families.filter(family => family.color !== OTHER_COLOR).map(family => ({ label: family.name!, color: family.color, count: family.members.length })),
            { label: text.otherServices, color: OTHER_COLOR, count: grey }]
        : [{ label: text.builtFromSource, color: SCENE_PALETTE.serviceSource, count: services.filter(service => service.sourcePaths.length).length },
            { label: text.publishedImage, color: SCENE_PALETTE.serviceImage, count: services.filter(service => !service.sourcePaths.length).length }];
    const graph: SemanticGraph = {
        view: 'routes', scopeKey: services.map(service => service.id).join('|'), title: 'Container service map',
        positionMeaning: 'Squares represent declared services. Dependency layers advance left to right; within a layer each family of services named alike (smoke, smoke-amd64) has a line of its own.',
        nodes: services.map(service => ({ id: service.id, kind: 'area', label: service.name,
            detail: `${service.project} · ${service.image ?? 'built from source'}`, position: positions.get(service.id)!,
            count: service.sourcePaths.length, members: [], footprint: [18, 18],
            tint: colorOf(service), kindLabel: 'Declared service' })),
        edges: [...topology.connections].sort((a, b) => a.id.localeCompare(b.id)).map(edge => {
            const type = edge.kind === 'startup' ? 'STARTUP_DEPENDENCY' : edge.kind === 'configuration' ? 'CONFIGURES'
                : /redis|postgres|mysql|database|sql/i.test(edge.protocol) ? 'SERVICE_CALLS'
                    : /grpc/i.test(edge.protocol) ? 'GRPC_CALLS' : /http/i.test(edge.protocol) ? 'HTTP_CALLS' : 'SERVICE_CALLS';
            // A plain service link is the line of this map: the green of the scheme, as in the "Calls" key.
            return { id: edge.id, source: edge.source, target: edge.target, type, count: edge.evidence.length, evidence: [],
                ...(type === 'SERVICE_CALLS' ? { tint: SCENE_PALETTE.call } : {}) };
        }),
        totalNodes: services.length, totalEdges: topology.connections.length, omittedNodes: 0, omittedEdges: 0, warnings: [],
    };
    return { graph, cycles: groups.filter(group => group.length > 1 || adjacent.get(group[0])!.has(group[0])), colorKey: colorKey.filter(entry => entry.count > 0) };
}
