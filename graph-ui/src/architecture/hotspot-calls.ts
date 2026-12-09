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
 *
 * The same reading serves any symbol selected on the map (a function in an opened file, too):
 * whatever part of the index the map loaded, the selected symbol's relationships are counted
 * over the whole index. The same two queries also count its other relationships (imports,
 * usage, inheritance, data flow); those are listed in the panel (OTHER_RELATION_TEXT), not drawn.
 */
import { RpcIntelligenceClient, type RpcClientOptions } from '../provider/rpc-client';
import { escapeLiteral } from '../provider/cypher';
import { areaOf } from './repository-map';
import type { SemanticEdge, SemanticGraph, SemanticNode, SemanticPlatform } from './semantic-graph';

/** The calls between one file and the hotspot. */
export interface CallFile { file: string; count: number }
export type CallSide = 'callers' | 'callees';
/** One kind of relationship other than calls, in one direction, counted per file of the other end. */
export interface RelationFiles { side: CallSide; kind: string; files: CallFile[] }
/**
 * The files that call the symbol and the files it calls, each with its number of calls,
 * and its other relationships (absent when the reader did not ask for them).
 */
export interface HotspotCalls { callers: CallFile[]; callees: CallFile[]; other?: RelationFiles[] }

/** The map's relationship kinds besides calls, in the order the panel lists them. */
export const OTHER_RELATIONS = ['IMPORTS', 'USAGE', 'INHERITS', 'IMPLEMENTS', 'DATA_FLOWS'] as const;
/** How the panel names a kind: from the other file's side (callers) and from the symbol's side (callees). */
export const OTHER_RELATION_TEXT: Record<string, Record<CallSide, string>> = {
    IMPORTS: { callers: 'Imported by', callees: 'Imports' },
    USAGE: { callers: 'Used by', callees: 'Uses' },
    INHERITS: { callers: 'Inherited by', callees: 'Inherits from' },
    IMPLEMENTS: { callers: 'Implemented by', callees: 'Implements' },
    DATA_FLOWS: { callers: 'Data flows in from', callees: 'Data flows out to' },
};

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
    callers: { lane: 'Called from', kindLabel: 'Code that calls the selected symbol', detail: (calls, files) => `${calls} to the selected symbol from ${files}` },
    callees: { lane: 'Calls into', kindLabel: 'Code the selected symbol calls', detail: (calls, files) => `${calls} from the selected symbol into ${files}` },
};

const plural = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`;
const total = (files: readonly CallFile[]) => files.reduce((sum, file) => sum + file.count, 0);
const busiestFirst = (a: CallFile, b: CallFile) => b.count - a.count || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0);

/**
 * One query per direction, counted per file of the other end and per kind of relationship:
 *   MATCH (s)-[r:CALLS|IMPORTS|…]->(t) WHERE t.qualified_name = "…" AND t.file_path = "…"
 *   RETURN s.file_path AS file, type(r) AS kind, count(s) AS calls
 * The file path pins the definition: a header macro can share the qualified name of its function.
 * The answer stays small however big the neighbourhood is: one row per file and kind.
 */
export function hotspotCallQuery(side: CallSide, qualifiedName: string, filePath?: string): string {
    const [self, other] = side === 'callers' ? ['t', 's'] : ['s', 't'];
    const where = [`${self}.qualified_name = "${escapeLiteral(qualifiedName)}"`,
        ...(filePath ? [`${self}.file_path = "${escapeLiteral(filePath)}"`] : [])].join(' AND ');
    const kinds = ['CALLS', ...OTHER_RELATIONS].join('|');
    return `MATCH (s)-[r:${kinds}]->(t) WHERE ${where} RETURN ${other}.file_path AS file, type(r) AS kind, count(${other}) AS calls`;
}

/** Rows "file, kind, calls" of one kind as CallFiles; a row without a file (a call the index could not place) is left out. */
function readKindRows(rows: readonly Record<string, string>[], kind: string): CallFile[] {
    return rows.flatMap(row => {
        const count = Number(row.calls);
        // A row without a kind comes from an answer that counted calls only.
        const rowKind = row.kind || 'CALLS';
        return rowKind === kind && row.file && Number.isSafeInteger(count) && count > 0 ? [{ file: row.file, count }] : [];
    }).sort(busiestFirst);
}

/** The calls among the rows, busiest file first. */
export const readCallRows = (rows: readonly Record<string, string>[]): CallFile[] => readKindRows(rows, 'CALLS');

/** The other kinds among the rows of one side, in OTHER_RELATIONS order; kinds without a file are left out. */
export function readOtherRows(side: CallSide, rows: readonly Record<string, string>[]): RelationFiles[] {
    return OTHER_RELATIONS.flatMap(kind => {
        const files = readKindRows(rows, kind);
        return files.length ? [{ side, kind, files }] : [];
    });
}

/** Reads the calls and other relationships of one symbol from the whole index. */
export async function loadHotspotCalls(project: string, symbol: { qualified_name?: string; file_path?: string },
    options: RpcClientOptions & { client?: Pick<RpcIntelligenceClient, 'queryRows'> } = {}): Promise<HotspotCalls> {
    if (!symbol.qualified_name) return { callers: [], callees: [], other: [] };
    const client = options.client ?? new RpcIntelligenceClient(options);
    const [incoming, outgoing] = await Promise.all((['callers', 'callees'] as const).map(side =>
        client.queryRows(project, hotspotCallQuery(side, symbol.qualified_name!, symbol.file_path))));
    return { callers: readCallRows(incoming), callees: readCallRows(outgoing),
        other: [...readOtherRows('callers', incoming), ...readOtherRows('callees', outgoing)] };
}

/** One sentence with the whole-index counts of a selected symbol, so a symbol with none says so. */
export function relationsText(relations: HotspotCalls): string {
    const sum = (files: readonly { count: number }[]) => files.reduce((total, file) => total + file.count, 0);
    const calledFrom = sum(relations.callers), callsInto = sum(relations.callees);
    const other = (relations.other ?? []).reduce((total, group) => total + sum(group.files), 0);
    if (!calledFrom && !callsInto && !other) return 'No calls, imports, usage or inheritance in the whole index.';
    return `Whole index: called ${calledFrom.toLocaleString()} ${calledFrom === 1 ? 'time' : 'times'} from ${relations.callers.length.toLocaleString()} ${relations.callers.length === 1 ? 'file' : 'files'}, `
        + `calls into ${relations.callees.length.toLocaleString()} ${relations.callees.length === 1 ? 'file' : 'files'}`
        + (other ? `, ${other.toLocaleString()} other ${other === 1 ? 'relationship' : 'relationships'}.` : '.');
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
