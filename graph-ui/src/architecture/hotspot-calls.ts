/**
 * The code that calls a selected hotspot, and the code it calls, drawn beside it.
 *
 * The Hotspots map draws ranked functions, and its lines used to join only two hotspots that
 * call each other inside the loaded sample. That is almost never the case: cbm_mkdtemp has 854
 * calls from 101 files, none of them a drawn hotspot, so the view said "no connections".
 *
 * Selecting a hotspot now reads its calls from the whole index, counted per file (one query
 * each way, loadHotspotCalls), and adds two columns to the map (withHotspotCalls):
 *
 *   Called from              the map               Calls into
 *   [tests      712] ──┐                       ┌──> [src/foundation  3]
 *   [src/store   41] ──┼──>  ◉ cbm_mkdtemp  ───┤
 *   [3 more areas  9] ─┘                       └──> [src/ui          1]
 *
 * One box per area (areaOf: "tests", "src/store"), busiest first, and one line from each box
 * to the hotspot with the number of calls. The box and its line list the files behind them.
 */
import { RpcIntelligenceClient, type RpcClientOptions } from '../provider/rpc-client';
import { escapeLiteral } from '../provider/cypher';
import { areaOf } from './repository-map';
import type { SemanticEdge, SemanticGraph, SemanticNode, SemanticPlatform } from './semantic-graph';

/** The calls between one file and the hotspot. */
export interface CallFile { file: string; count: number }
/** The files that call the hotspot and the files it calls, each with its number of calls. */
export interface HotspotCalls { callers: CallFile[]; callees: CallFile[] }
export type CallSide = 'callers' | 'callees';

/** What a caller or callee box, and its line, stand for. */
export interface CallArea {
    side: CallSide;
    /** The area the files sit in ("tests"); undefined for the box that gathers the quieter areas. */
    area?: string;
    /** The files behind the box, busiest first. */
    files: CallFile[];
    /** All calls between these files and the hotspot. */
    calls: number;
    /** The box that gathers the quieter areas: how many areas it holds. */
    folded?: number;
}

/** Boxes per column; the quieter areas share one more box, so a column never runs off the map. */
const MAX_AREAS = 8;
/**
 * Room between the map and a column, and between two boxes of a column. An area box is only
 * 12 × 8, but the name chips of neighbouring boxes need about 30 to stay apart on screen.
 */
const COLUMN_GAP = 22;
const BOX_SPACING = 30;

const SIDE_TEXT: Record<CallSide, { lane: string; kindLabel: string; detail: (calls: string, files: string) => string }> = {
    callers: { lane: 'Called from', kindLabel: 'Code that calls the hotspot', detail: (calls, files) => `${calls} to the selected hotspot from ${files}` },
    callees: { lane: 'Calls into', kindLabel: 'Code the hotspot calls', detail: (calls, files) => `${calls} from the selected hotspot into ${files}` },
};

const plural = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`;
const total = (files: readonly CallFile[]) => files.reduce((sum, file) => sum + file.count, 0);
const busiestFirst = (a: CallFile, b: CallFile) => b.count - a.count || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0);

/**
 * One query per direction, counted per file of the other end:
 *   MATCH (s)-[r:CALLS]->(t) WHERE t.qualified_name = "…" AND t.file_path = "…" RETURN s.file_path AS file, count(s) AS calls
 * The file path pins the definition: a header macro can share the qualified name of its function.
 */
export function hotspotCallQuery(side: CallSide, qualifiedName: string, filePath?: string): string {
    const [self, other] = side === 'callers' ? ['t', 's'] : ['s', 't'];
    const where = [`${self}.qualified_name = "${escapeLiteral(qualifiedName)}"`,
        ...(filePath ? [`${self}.file_path = "${escapeLiteral(filePath)}"`] : [])].join(' AND ');
    return `MATCH (s)-[r:CALLS]->(t) WHERE ${where} RETURN ${other}.file_path AS file, count(${other}) AS calls`;
}

/** Rows "file, calls" as CallFiles; a row without a file (a call the index could not place) is left out. */
export function readCallRows(rows: readonly Record<string, string>[]): CallFile[] {
    return rows.flatMap(row => {
        const count = Number(row.calls);
        return row.file && Number.isSafeInteger(count) && count > 0 ? [{ file: row.file, count }] : [];
    }).sort(busiestFirst);
}

/** Reads the calls of one hotspot from the whole index. */
export async function loadHotspotCalls(project: string, symbol: { qualified_name?: string; file_path?: string },
    options: RpcClientOptions & { client?: Pick<RpcIntelligenceClient, 'queryRows'> } = {}): Promise<HotspotCalls> {
    if (!symbol.qualified_name) return { callers: [], callees: [] };
    const client = options.client ?? new RpcIntelligenceClient(options);
    const [callers, callees] = await Promise.all((['callers', 'callees'] as const).map(async side =>
        readCallRows(await client.queryRows(project, hotspotCallQuery(side, symbol.qualified_name!, symbol.file_path)))));
    return { callers, callees };
}

/** The files of one side grouped by area, busiest area first; past MAX_AREAS they share one box. */
export function callAreas(side: CallSide, files: readonly CallFile[]): CallArea[] {
    const byArea = new Map<string, CallFile[]>();
    for (const file of files) {
        const area = areaOf(file.file);
        byArea.set(area, [...byArea.get(area) ?? [], file]);
    }
    const areas: CallArea[] = [...byArea].map(([area, members]) => ({ side, area, files: [...members].sort(busiestFirst), calls: total(members) }))
        .sort((a, b) => b.calls - a.calls || (a.area! < b.area! ? -1 : 1));
    if (areas.length <= MAX_AREAS) return areas;
    // Keep MAX_AREAS - 1 areas and fold the rest into the last box.
    const rest = areas.slice(MAX_AREAS - 1);
    const quieter = rest.flatMap(area => area.files).sort(busiestFirst);
    return [...areas.slice(0, MAX_AREAS - 1), { side, files: quieter, calls: total(quieter), folded: rest.length }];
}

/** The id of the box for one area of one side: "callers:tests". */
export const callAreaId = (area: CallArea) => `${area.side}:${area.area ?? '(more areas)'}`;

/**
 * The hotspot map with its focused hotspot's callers on the left and callees on the right.
 * Returns the map unchanged when the hotspot is not on it.
 */
export function withHotspotCalls(model: SemanticGraph, focusId: string, calls: HotspotCalls): SemanticGraph {
    const focus = model.nodes.find(node => node.id === focusId);
    if (!focus) return model;
    // The map's width: every part and folder plate (a part reaches about 12 from its centre).
    const xs = [...model.nodes.flatMap(node => [node.position[0] - 12, node.position[0] + 12]),
        ...(model.platforms ?? []).flatMap(platform => [platform.position[0] - platform.width / 2, platform.position[0] + platform.width / 2])];
    const left = Math.min(...xs) - COLUMN_GAP, right = Math.max(...xs) + COLUMN_GAP;
    const nodes: SemanticNode[] = [], edges: SemanticEdge[] = [], lanes: SemanticPlatform[] = [];
    for (const side of ['callers', 'callees'] as const) {
        const areas = callAreas(side, calls[side]);
        if (!areas.length) continue;
        const x = side === 'callers' ? left : right;
        // The column is centred on the hotspot, so its lines fan out level from it.
        const z = (index: number) => focus.position[2] + (index - (areas.length - 1) / 2) * BOX_SPACING;
        areas.forEach((area, index) => {
            const id = callAreaId(area);
            const label = area.area ?? `${area.folded} more areas`;
            const callText = plural(area.calls, 'call', 'calls'), fileText = plural(area.files.length, 'file', 'files');
            nodes.push({ id, kind: 'area', label, kindLabel: SIDE_TEXT[side].kindLabel,
                detail: SIDE_TEXT[side].detail(callText, fileText), position: [x, 1.68, z(index)], count: area.calls, members: [], calls: area });
            edges.push({ id: `${id}→CALLS`, source: side === 'callers' ? id : focus.id, target: side === 'callers' ? focus.id : id,
                type: 'CALLS', count: area.calls, evidence: [], calls: area });
        });
        lanes.push({ id: `hierarchy:${side}`, path: '', label: SIDE_TEXT[side].lane, position: [x, 1.6, focus.position[2]],
            width: 20, depth: areas.length * BOX_SPACING + 8, level: 1 });
    }
    if (!nodes.length) return model;
    return { ...model, nodes: [...model.nodes, ...nodes], edges: [...model.edges, ...edges], platforms: [...model.platforms ?? [], ...lanes],
        totalEdges: model.totalEdges + edges.length };
}
