import { Component, Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { PlaceChange, SpatialPlace } from './architecture-history';
import { useLiftedPlace, useOnIdentityChange } from './lifted-place';
import type { ArchitectureHotspot, ArchitectureOverviewDto } from '../core/intelligence-provider';
import type { GraphData, GraphNode } from '../galaxy/types';
import { graphNodeEvidence, useSelectionEvidence, type SelectionEvidenceListener } from '../galaxy/selection-evidence';
import { ArchitectureScene } from './ArchitectureScene';
import { buildSemanticGraph, semanticEntryPoints, type SemanticEdge, type SemanticGraphOptions, type SemanticNode, type SemanticView } from './semantic-graph';
import { bundleEdges, bundleEnds, BUNDLE_STEPS, kindsText, relationName, type EdgeBundle } from './edge-bundles';
import { loadRouteGraph, type RouteGraphSnapshot } from './route-graph-source';
import { areaLevels } from './repository-map';
import { architectureText as text } from './strings';
import { collectSourceMetrics, FLOOR_STEPS, measureSourceNode } from './source-metrics';
import { nodeRole, PART_ROLES, ROLE_ORDER } from './part-roles';
import SourceMetricsDetails from './SourceMetricsDetails';
import type { CoverageIndex } from '../app/tree-model';
import { buildHotspotGraph, collectHotspots, hotspotsForNode, hotspotSignals, hotspotIdentity } from './hotspot-map';
import { hotspotAreas } from './hotspot-areas';
import { loadHotspotCalls, OTHER_RELATION_TEXT, relationsText, withHotspotCalls, type CallArea, type HotspotCalls, type RelationFiles } from './hotspot-calls';
import { useViewPreferences } from '../settings/view-preferences';
import { RefreshControl, useRefreshFeedback } from '../ui/refresh/refresh-feedback';
import ArchitectureHeading from './ArchitectureHeading';
import { isLibraryFunction } from '../core/library-functions';
import { isGeneratedFile } from '../core/generated-code';
import { countNoun, externalKindOf, usesText, type ExternalItem } from './external-links';
import { showSelectionPanel, useOpenedPath, type SelectionPanel } from './repository-source';
import { INDEX_SEARCH_PAGE, useIndexSearch, type IndexHit } from './index-search';
import './spatial-architecture.css';

interface Props {
    project: string; generation?: string; graph: GraphData; overview: ArchitectureOverviewDto;
    /** Short project name for the location bar ("codebase-memory-mcp"); the project name when not given. */
    projectLabel?: string;
    view: SemanticView; filter: string; active: boolean; graphNote?: string;
    onSelect?: (node: GraphNode) => void; onClearSelection?: () => void; selectionPanel?: SelectionPanel;
    onSelectionEvidence?: SelectionEvidenceListener;
    onView: (view: SemanticView) => void;
    /** Routes view: narrows the endpoints, for example to the routes of one group. */
    onFilter?: (filter: string) => void;
    onNavigate: (path: string, line?: number, name?: string) => void;
    coverage?: CoverageIndex;
    /** The opened area or file, the hotspot area and Plan or 3D, lifted to the workspace for Back and Forward (K27). */
    place?: SpatialPlace;
    onPlace?: PlaceChange<SpatialPlace>;
    navigation?: ReactNode;
    /** Routes: the Service map / Endpoints switch and the filter, shown after the location in the first row. */
    scopeTools?: ReactNode;
}

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
    state = { failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    render() {
        return this.state.failed ? <div className="spatial-unavailable" role="status">3D rendering is unavailable. Explore the same nodes and relationships in the lists beside the map.</div> : this.props.children;
    }
}

const viewNotes: Record<SemanticView, string> = {
    overview: 'Where the code lives: folders and how they connect. Select an area to inspect its connections, then open its files.',
    dependencies: 'Follow directed dependencies. Select a connection to see the indexed source behind it.',
    entryPoints: 'Choose a starting point and follow its static call graph. Depth measures call distance, not execution order.',
    routes: 'Explore HTTP and asynchronous connections to indexed endpoints. Registrations without a resolved connection remain visible.',
    hotspots: 'Inspect ranked symbols and their connections. Gravity wells grow with static fan-in; select a finding to read its measured signals.',
};
const relationKinds = ['CALLS', 'IMPORTS', 'USAGE', 'INHERITS', 'IMPLEMENTS', 'DATA_FLOWS'];
/** A library function (strcmp, len): called from everywhere, changed by nobody in the project. */
const isLibraryHotspot = (finding: ArchitectureHotspot) => isLibraryFunction(finding.name, finding.filePath, finding.label, finding.isStatic);
/** Generated code (a tree-sitter parser.c): written by a tool, so there is nothing in it to review. */
const isGeneratedHotspot = (finding: ArchitectureHotspot) => isGeneratedFile(finding.filePath);
const compact = (lines: number) => Intl.NumberFormat('en', { notation: 'compact' }).format(lines);
/** "1, then +1 at 100 · 300 · 1K · 3K · 10K · 30K … lines": the first steps of FLOOR_STEPS. */
const floorStepsText = `1, then +1 at ${FLOOR_STEPS.slice(0, 6).map(compact).join(' · ')} … lines`;

/** All relationships between the selected part and one other part, in one direction. */
interface PartLinks { id: string; edges: SemanticEdge[]; total: number }

/** Groups relationships by the part at their other end (calls, imports and usage to one part make one row), busiest part first. */
function linksByPart(edges: SemanticEdge[], otherEnd: (edge: SemanticEdge) => string): PartLinks[] {
    const parts = new Map<string, PartLinks>();
    for (const edge of [...edges].sort((a, b) => b.count - a.count)) {
        const part = parts.get(otherEnd(edge)) ?? { id: otherEnd(edge), edges: [], total: 0 };
        part.edges.push(edge); part.total += edge.count;
        parts.set(part.id, part);
    }
    return [...parts.values()].sort((a, b) => b.total - a.total);
}

/**
 * What the selected part connects to, in both directions, busiest first (shown in the inspector).
 * "Depends on" = edges that start at the part, "Used by" = edges that end at it.
 * Each row is one other part with its relationship kinds; it selects the busiest of them,
 * which opens its source evidence in the same panel.
 */
function SelectedConnections({ nodeId, edges, labelOf, onPick }: {
    nodeId: string; edges: SemanticEdge[]; labelOf: (id: string) => string; onPick: (edgeId: string) => void;
}) {
    const outgoing = linksByPart(edges.filter(edge => edge.source === nodeId && edge.target !== nodeId), edge => edge.target);
    const incoming = linksByPart(edges.filter(edge => edge.target === nodeId && edge.source !== nodeId), edge => edge.source);
    const inside = edges.filter(edge => edge.source === nodeId && edge.target === nodeId).reduce((sum, edge) => sum + edge.count, 0);
    if (!outgoing.length && !incoming.length) return <p className="spatial-muted">No indexed connections to other parts in this view.</p>;
    // Bars share one scale (the busiest part in either list), so their lengths compare across both lists.
    const busiest = Math.max(...[...outgoing, ...incoming].map(part => part.total));
    const kinds = (part: PartLinks) => part.edges.map(edge => `${relationName(edge.type)} ${edge.count.toLocaleString()}`).join(' · ');
    const list = (title: string, parts: PartLinks[]) => parts.length > 0 && <div className="spatial-links">
        <h4>{title} · {parts.length} {parts.length === 1 ? 'part' : 'parts'}</h4>
        {parts.slice(0, 5).map(part => <button key={part.id} onClick={() => onPick(part.edges[0]!.id)} title="Show the source evidence for the busiest of these relationships">
            <span className="spatial-link-name">{labelOf(part.id)}</span>
            <span className="spatial-link-count">{kinds(part)}</span>
            <i style={{ width: `${Math.max(4, part.total / busiest * 100)}%` }} />
        </button>)}
        {parts.length > 5 && <small>{parts.length - 5} more in the connections list below the map</small>}
    </div>;
    return <>
        {list('Depends on', outgoing)}
        {list('Used by', incoming)}
        {inside > 0 && <small>{inside.toLocaleString()} relationships inside this part</small>}
    </>;
}

/**
 * The names behind an External box or a line to it (git, HOME, /api/users …), busiest
 * first, each with how much code reaches it. The bars share the busiest's scale.
 */
function ExternalItems({ id, items, limit, onMore }: { id: string; items: ExternalItem[]; limit: number; onMore: () => void }) {
    const kind = externalKindOf(id);
    if (!kind || !items.length) return null;
    const busiest = items[0]!.count;
    return <div className="spatial-links spatial-external-items" aria-label="Names outside the repository">
        <h4>{countNoun(kind, items.length)}</h4>
        {items.slice(0, limit).map(item => <div key={item.name} className="spatial-external-item" title={item.name}>
            <span className="spatial-link-name">{item.name}</span>
            <span className="spatial-link-count">{usesText(kind, item.count)}</span>
            <i style={{ width: `${Math.max(4, item.count / busiest * 100)}%` }} />
        </div>)}
        {items.length > limit && <button onClick={onMore}>{items.length - limit} more</button>}
    </div>;
}

/** The files behind a caller or callee box or line beside a selected symbol, busiest first; each opens its source. */
/**
 * The selected symbol's relationships other than calls (imports, usage, inheritance, data flow),
 * counted over the whole index: one list per kind and direction, busiest file first. Each list
 * shows a few files and a button for the next ones, so a long list can be read to its end.
 */
function OtherRelations({ groups, limit, onMore, onOpen }: { groups: RelationFiles[]; limit: number; onMore: () => void; onOpen: (file: string) => void }) {
    return <>{groups.map(group => {
        const name = OTHER_RELATION_TEXT[group.kind]?.[group.side] ?? group.kind;
        const total = group.files.reduce((sum, file) => sum + file.count, 0);
        const busiest = group.files[0]?.count ?? 1;
        return <details key={`${group.side}:${group.kind}`} className="spatial-selection-details">
            <summary>{name} · {total.toLocaleString()} from {group.files.length.toLocaleString()} {group.files.length === 1 ? 'file' : 'files'}</summary>
            <div className="spatial-links" aria-label={name}>
                {group.files.slice(0, limit).map(file => <button key={file.file} title={`Open ${file.file}`} onClick={() => onOpen(file.file)}>
                    <span className="spatial-link-name">{file.file}</span>
                    <span className="spatial-link-count">{file.count.toLocaleString()}</span>
                    <i style={{ width: `${Math.max(4, file.count / busiest * 100)}%` }} />
                </button>)}
                {group.files.length > limit && <button onClick={onMore}>{group.files.length - limit} more</button>}
            </div>
        </details>;
    })}</>;
}

function CallFiles({ area, limit, onMore, onOpen }: { area: CallArea; limit: number; onMore: () => void; onOpen: (file: string) => void }) {
    const busiest = area.files[0]?.count ?? 1;
    return <div className="spatial-links" aria-label={area.side === 'callers' ? 'Files that call the selected symbol' : 'Files the selected symbol calls'}>
        <h4>{area.files.length.toLocaleString()} {area.files.length === 1 ? 'file' : 'files'}</h4>
        {area.files.slice(0, limit).map(file => <button key={file.file} title={`Open ${file.file}`} onClick={() => onOpen(file.file)}>
            <span className="spatial-link-name">{file.file}</span>
            <span className="spatial-link-count">{file.count.toLocaleString()} {file.count === 1 ? 'call' : 'calls'}</span>
            <i style={{ width: `${Math.max(4, file.count / busiest * 100)}%` }} />
        </button>)}
        {area.files.length > limit && <button onClick={onMore}>{area.files.length - limit} more</button>}
    </div>;
}

/**
 * The busiest pairs of parts on the map, the list beside the thickest lines. Shown while
 * nothing is selected; a row selects the busiest relationship of its pair.
 */
function BusiestConnections({ bundles, labelOf, onPick }: {
    bundles: EdgeBundle[]; labelOf: (id: string) => string; onPick: (edgeId: string) => void;
}) {
    if (!bundles.length) return null;
    // Bars share the scale of the busiest pair, as in the lists of a selected part.
    const busiest = bundles[0]!.count;
    return <div className="spatial-links" aria-label="Busiest connections">
        <h4>Busiest connections · {bundles.length} {bundles.length === 1 ? 'pair' : 'pairs'}</h4>
        {bundles.slice(0, 5).map(bundle => {
            const ends = bundleEnds(bundle);
            return <button key={bundle.id} onClick={() => onPick(bundle.edges[0]!.id)} title="Show the source evidence for the busiest of these relationships">
                <span className="spatial-link-name">{labelOf(ends.from)} {ends.arrow} {labelOf(ends.to)}</span>
                <span className="spatial-link-count">{bundle.count.toLocaleString()}</span>
                <small className="spatial-link-kinds">{kindsText(bundle)}</small>
                <i style={{ width: `${Math.max(4, bundle.count / busiest * 100)}%` }} />
            </button>;
        })}
        {bundles.length > 5 && <small>{bundles.length - 5} more in the connections list below the map</small>}
    </div>;
}

export default function SpatialArchitecture({ project, projectLabel, generation, graph: sampleGraph, overview, view, filter, active, graphNote, onSelect, onClearSelection, onSelectionEvidence, selectionPanel, onNavigate, onView, onFilter, coverage, place: liftedPlace, onPlace, navigation, scopeTools }: Props) {
    const [place, changePlace] = useLiftedPlace<SpatialPlace>(liftedPlace, onPlace, () => ({ planar: false }));
    const { planar } = place;
    // The place keeps the opened area or file and the hotspot area for Back and Forward (K27), but only the view
    // that opened them shows them: Entry points and Endpoints draw the same map without an area, and neither the
    // scene nor the selection evidence for the chat may name one there.
    const opensScope = view === 'overview' || view === 'dependencies';
    const areaPath = opensScope ? place.areaPath : undefined;
    const filePath = opensScope ? place.filePath : undefined;
    const hotspotArea = view === 'hotspots' ? place.hotspotArea : undefined;
    // An opened area or file is read from the whole index, not only from the repository sample
    // (repository-source.ts, useOpenedPath); the map then draws everything that lies there.
    const openedPath = useOpenedPath(project, generation, sampleGraph, filePath ?? areaPath, active);
    const graph = openedPath.graph;
    // Overview and Dependencies have a "find a symbol" box that searches the whole index
    // (index-search.ts), not only the map. A picked hit opens its file and is selected there as
    // soon as that file's map holds it. The box does not filter the map itself.
    const [symbolQuery, setSymbolQuery] = useState('');
    const [searchLimit, setSearchLimit] = useState(INDEX_SEARCH_PAGE);
    useEffect(() => setSearchLimit(INDEX_SEARCH_PAGE), [symbolQuery]);
    const indexSearch = useIndexSearch(project, symbolQuery, opensScope && active, searchLimit);
    const [pendingSymbol, setPendingSymbol] = useState<IndexHit>();
    const [entryChoice, setEntryChoice] = useState<{ node: GraphNode; generation?: string }>();
    const [depth, setDepth] = useState(2);
    const [relations, setRelations] = useState<string[]>([]);
    const { preferences, setPreferences } = useViewPreferences(project);
    const { brickHeight: heightMetric, brickColor: colorMetric, fileVisibility, hotspotGravity: showHotspots } = preferences;
    const [inventoryLimit, setInventoryLimit] = useState(24);
    const [resetKey, setResetKey] = useState(0);
    // Part names the scene hides so its labels do not overlap; the caption says how to read them.
    const [hiddenNames, setHiddenNames] = useState(0);
    const [selection, setSelection] = useState<{ scope: string; node?: string; edge?: string }>();
    const [routeReading, setRouteReading] = useState<{ key: string; base?: string; snapshot?: RouteGraphSnapshot; error?: string; refreshing?: boolean }>();
    const [routeRevision, setRouteRevision] = useState(0);
    const [memberLimit, setMemberLimit] = useState(5);
    const [includeTestRoutes, setIncludeTestRoutes] = useState(false);
    /* Library functions (strcmp, len) are hidden from the hotspots unless asked for: they are called from everywhere,
       so they top the ranking without saying anything about the project. The overview's hotspot marks follow the same choice. */
    const [includeLibrary, setIncludeLibrary] = useState(false);
    // Generated code (a tree-sitter parser.c) is hidden the same way, with its own checkbox.
    const [includeGenerated, setIncludeGenerated] = useState(false);
    // Hotspots: the hotspot whose callers and callees stand beside it (hotspot-calls.ts). It stays while
    // one of its caller or callee boxes or lines is inspected, and goes when the selection does.
    const [callFocus, setCallFocus] = useState<{ scope: string; id: string }>();
    const [callReading, setCallReading] = useState<{ key: string; calls?: HotspotCalls; error?: string }>();
    // A reindex clears the hotspot area; a view that mounts again keeps the place it is handed.
    useOnIdentityChange(`${project}:${generation ?? ''}`, () => { if (place.hotspotArea) changePlace({ hotspotArea: undefined }, true); });
    const routeBase = `${project}:${generation ?? ''}`;
    const routeKey = `${routeBase}:${routeRevision}`;
    useEffect(() => {
        if (view !== 'routes' || !active) return;
        const controller = new AbortController();
        // A refresh of the same index keeps the connections on screen until the new ones arrive (hand test 2026-10-04, A3).
        const kept = (current?: typeof routeReading) => current?.base === routeBase && current.snapshot ? { snapshot: current.snapshot } : {};
        setRouteReading(current => ({ key: routeKey, base: routeBase, ...kept(current), refreshing: true }));
        void loadRouteGraph(project, { signal: controller.signal }).then(snapshot => {
            if (!controller.signal.aborted) setRouteReading({ key: routeKey, base: routeBase, snapshot });
        }).catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            if (!controller.signal.aborted) setRouteReading(current => ({ key: routeKey, base: routeBase, ...kept(current), error: message }));
        });
        return () => controller.abort();
    }, [project, routeKey, routeBase, view, active]);
    const routeRefresh = useRefreshFeedback({ key: routeKey, settled: routeReading?.key === routeKey && !routeReading.refreshing,
        value: routeReading?.key === routeKey ? routeReading.snapshot : undefined, error: routeReading?.key === routeKey ? routeReading.error : undefined });
    const entries = useMemo(() => semanticEntryPoints(graph, overview.entryPoints.flatMap(entry => entry.qualifiedName ? [entry.qualifiedName] : [])), [graph, overview.entryPoints]);
    const currentEntry = entries.find(node => entryChoice?.node.qualified_name
        ? node.qualified_name === entryChoice.node.qualified_name && node.file_path === entryChoice.node.file_path
        : entryChoice?.generation === generation && node.id === entryChoice?.node.id && node.file_path === entryChoice.node.file_path) ?? entries[0];
    // A refresh of the same index shows the earlier connections until its own arrive.
    const routeSnapshot = routeReading?.base === routeBase ? routeReading.snapshot : undefined;
    // Which routes are test code is decided by their registration, handler and caller evidence.
    const routesChecking = view === 'routes' && !routeSnapshot && !(routeReading?.key === routeKey && routeReading.error);
    const knownFiles = useMemo(() => [...new Set([...overview.files, ...[...(coverage?.records.values() ?? [])].filter(record => record.kind === 'file').map(record => record.path)])], [overview.files, coverage]);
    const catalog = useMemo(() => collectSourceMetrics(graph, knownFiles), [graph, knownFiles]);
    const libraryHotspots = useMemo(() => overview.hotspots.filter(isLibraryHotspot).length, [overview.hotspots]);
    const generatedHotspots = useMemo(() => overview.hotspots.filter(isGeneratedHotspot).length, [overview.hotspots]);
    const hotspotCatalog = useMemo(() => collectHotspots(overview.hotspots.filter(finding =>
        (includeLibrary || !isLibraryHotspot(finding)) && (includeGenerated || !isGeneratedHotspot(finding))), graph), [overview.hotspots, graph, includeLibrary, includeGenerated]);
    const visibleFiles = useMemo(() => fileVisibility === 'all' || !['overview', 'dependencies'].includes(view) ? undefined : new Set([...catalog.files.values()]
        .filter(file => fileVisibility === 'connected' ? file.connection === 'connected' : file.connection !== 'connected').map(file => file.path)), [catalog, fileVisibility, view]);
    const inventoryFiles = useMemo(() => [...catalog.files.values()].filter(file => !visibleFiles || visibleFiles.has(file.path))
        .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0), [catalog, visibleFiles]);
    const areas = useMemo(() => hotspotAreas(hotspotCatalog, graph), [hotspotCatalog, graph]);
    const focusedHotspots = useMemo(() => hotspotArea ? collectHotspots(hotspotCatalog.byArea.get(hotspotArea)?.findings ?? [], graph) : hotspotCatalog, [hotspotArea, hotspotCatalog, graph]);
    // Everything that shapes the source map except the relationship buttons.
    const sourceOptions = useMemo((): SemanticGraphOptions => ({
        view, areaPath, filePath, entryId: currentEntry?.id, entryQualifiedNames: overview.entryPoints.flatMap(entry => entry.qualifiedName ? [entry.qualifiedName] : []), depth, filter,
        routes: overview.routes, routeSnapshot, knownFiles: [...catalog.files.keys()], visibleFiles, groupRoutes: true, hideTestRoutes: !includeTestRoutes,
    }), [view, areaPath, filePath, currentEntry?.id, depth, filter, overview.routes, overview.entryPoints, routeSnapshot, catalog, visibleFiles, includeTestRoutes]);
    const baseModel = useMemo(() => view === 'hotspots' ? buildHotspotGraph(graph, focusedHotspots, filter) : buildSemanticGraph(graph, { ...sourceOptions, relations }),
        [graph, view, focusedHotspots, filter, sourceOptions, relations]);
    const scope = `${project}:${generation ?? ''}:${baseModel.scopeKey}:${view}:${filter}:${hotspotArea ?? ''}`;
    // The selected symbol's relationships are read from the whole index: the loaded part of the
    // graph may hold few of them. Hotspots does this for every hotspot, Overview and Dependencies
    // for a symbol of an opened file.
    const readsRelations = view === 'hotspots' || opensScope;
    const callFocusId = readsRelations && selection?.scope === scope && callFocus?.scope === scope ? callFocus.id : undefined;
    const callSymbol = callFocusId ? baseModel.nodes.find(node => node.id === callFocusId)?.graphNode : undefined;
    const callKey = callSymbol?.qualified_name ? `${project}:${generation ?? ''}:${callSymbol.qualified_name}@${callSymbol.file_path ?? ''}` : undefined;
    const callName = callSymbol?.qualified_name, callFile = callSymbol?.file_path;
    useEffect(() => {
        // The last answer is kept, so selecting the same hotspot again does not ask again.
        if (!callKey || !active || callReading?.key === callKey) return;
        const controller = new AbortController();
        void loadHotspotCalls(project, { qualified_name: callName, file_path: callFile }, { signal: controller.signal })
            .then(calls => { if (!controller.signal.aborted) setCallReading({ key: callKey, calls }); })
            .catch((error: unknown) => { if (!controller.signal.aborted) setCallReading({ key: callKey, error: error instanceof Error ? error.message : String(error) }); });
        return () => controller.abort();
    }, [project, callKey, callName, callFile, active, callReading?.key]);
    const focusCalls = callFocusId && callReading?.key === callKey ? callReading?.calls : undefined;
    const model = useMemo(() => callFocusId && focusCalls ? withHotspotCalls(baseModel, callFocusId, focusCalls) : baseModel, [baseModel, callFocusId, focusCalls]);
    // The buttons count every kind, also the ones a pressed button hides, so with a filter
    // on they read the counts from the same map built with all kinds.
    const relationCounts = useMemo(() => (relations.length && view !== 'hotspots' ? buildSemanticGraph(graph, sourceOptions) : model).relationCounts ?? {},
        [relations.length, view, graph, sourceOptions, model]);
    // ◉ marks parts holding ranked hotspots; a part without a size shows a % beside its name instead (ArchitectureScene).
    const hotspotMarks = showHotspots && model.nodes.some(node => hotspotsForNode(node, hotspotCatalog));
    const hotspotPercents = hotspotMarks && model.nodes.some(node => node.kind !== 'area' && node.kind !== 'file' && hotspotsForNode(node, hotspotCatalog));
    // The map draws one line per pair of parts on Structure; the lists below follow the same pairs.
    const bundled = view === 'overview' || view === 'dependencies';
    // Every connection between the parts shown: the drawn lines and the least connected pairs the
    // map leaves out to stay readable. The lists, the inspector and the chat use all of them.
    const allEdges = useMemo(() => model.undrawnEdges ? [...model.edges, ...model.undrawnEdges] : model.edges, [model]);
    const pairs = useMemo(() => bundleEdges(allEdges), [allEdges]);
    const drawnPairs = useMemo(() => new Set(bundleEdges(model.edges).map(bundle => bundle.id)), [model.edges]);
    const undrawnPairs = pairs.length - drawnPairs.size;
    const hasSourceBricks = model.nodes.some(node => node.kind === 'area' || node.kind === 'file');
    // The role groups present on this map, for the legend (same rule the scene colours by).
    const shownRoles = useMemo(() => colorMetric !== 'role' ? [] : ROLE_ORDER.filter(role => model.nodes.some(node => nodeRole(node, catalog) === role)), [colorMetric, model.nodes, catalog]);
    const selectedNode = selection?.scope === scope ? model.nodes.find(node => node.id === selection.node) : undefined;
    const selectedEdge = selection?.scope === scope ? allEdges.find(edge => edge.id === selection.edge) : undefined;
    const selectedMeasure = selectedNode ? measureSourceNode(selectedNode, catalog) : undefined;
    // Inside an opened area or file the inspector speaks about that scope, not the repository.
    const openedScope = filePath || areaPath ? filePath
        ? { eyebrow: text.openedFile, title: filePath.split('/').at(-1) ?? filePath, path: filePath, measure: measureSourceNode({ id: `file:${filePath}`, kind: 'file', label: filePath, detail: '', position: [0, 0, 0], count: 0, members: [], filePath }, catalog) }
        : { eyebrow: text.openedArea, title: areaPath!, path: areaPath!, measure: catalog.areas.get(areaPath!) } : undefined;
    const selectedHotspots = selectedNode ? hotspotsForNode(selectedNode, hotspotCatalog) : undefined;
    const nodesById = useMemo(() => new Map(model.nodes.map(node => [node.id, node])), [model.nodes]);
    const edges = selectedNode ? allEdges.filter(edge => edge.source === selectedNode.id || edge.target === selectedNode.id) : allEdges;
    // Pairs of parts: those of the selected part in the list below the map, and the one of the selected line.
    const listedPairs = selectedNode ? pairs.filter(bundle => bundle.a === selectedNode.id || bundle.b === selectedNode.id) : pairs;
    const selectedPair = selectedEdge ? pairs.find(bundle => bundle.edges.includes(selectedEdge)) : undefined;
    // A pair picked from the list that the map leaves out is drawn while it is selected.
    const sceneModel = useMemo(() => selectedPair && !drawnPairs.has(selectedPair.id) ? { ...model, edges: [...model.edges, ...selectedPair.edges] } : model,
        [model, selectedPair, drawnPairs]);
    const pickEdge = (id: string) => { setSelection({ scope, edge: id }); setMemberLimit(5); };
    // The server may send only part of the graph; this says how much, wherever the map relies on it.
    const sampled = graph.total_nodes > graph.nodes.length;
    const sampleText = `${graph.nodes.length.toLocaleString()} of ${graph.total_nodes.toLocaleString()} indexed symbols`;
    // How much of the opened area or file is loaded, for the bottom bar.
    const openedName = filePath ?? areaPath;
    const pathText = !openedName || openedPath.state === 'whole' ? undefined
        : openedPath.state === 'loading' ? text.pathLoading(openedName)
        : openedPath.state === 'complete' ? text.pathComplete(openedName, openedPath.total ?? 0)
        : openedPath.state === 'partial' ? text.pathPartial(openedName, openedPath.total ?? 0)
        : text.pathFailed(openedName, openedPath.error ?? 'unknown error');
    // A caller or callee box or line beside a hotspot, for the chat: which side, the area and its busiest files.
    const callEvidence = (area: CallArea) => ({ side: area.side, area: area.area, calls: area.calls,
        files: area.files.slice(0, 24), omittedFiles: Math.max(0, area.files.length - 24) });
    const nodeEvidence = (node: SemanticNode) => ({ id: node.id, kind: node.kind, label: node.label, detail: node.detail,
        filePath: node.filePath, areaPath: node.areaPath, count: node.count, memberCount: node.members.length,
        members: node.members.slice(0, 24).map(graphNodeEvidence), omittedMembers: Math.max(0, node.members.length - 24),
        ...(node.items ? { outsideNames: node.items.slice(0, 24), omittedNames: Math.max(0, node.items.length - 24) } : {}),
        ...(node.calls ? { hotspotCalls: callEvidence(node.calls) } : {}) });
    const edgeEvidence = (edge: typeof model.edges[number]) => ({ id: edge.id, source: nodesById.get(edge.source)?.label ?? edge.source,
        target: nodesById.get(edge.target)?.label ?? edge.target, type: edge.type, count: edge.count,
        evidence: edge.evidence.slice(0, 24).map(item => ({ ...item, source: graphNodeEvidence(item.source), target: graphNodeEvidence(item.target) })),
        omittedEvidence: Math.max(0, edge.evidence.length - 24),
        ...(edge.items ? { outsideNames: edge.items.slice(0, 24), omittedNames: Math.max(0, edge.items.length - 24) } : {}),
        ...(edge.calls ? { hotspotCalls: callEvidence(edge.calls) } : {}) });
    // Inside an opened area, file or hotspot area with nothing selected, the chat explains that scope (K7):
    // its measure, the parts shown, its hotspot findings and the connections between the parts.
    const openedEvidence = () => {
        const scopeNode = (kind: 'area' | 'file', path: string): SemanticNode => ({ id: `${kind}:${path}`, kind, label: path, detail: '', position: [0, 0, 0], count: 0, members: [],
            ...kind === 'area' ? { areaPath: path } : { filePath: path } });
        // Largest first, areas before files: the first parts named are the ones that make up the area.
        const parts = model.nodes.filter(node => (node.kind === 'area' || node.kind === 'file') && !node.external)
            .map(node => ({ node, measure: measureSourceNode(node, catalog) }))
            .sort((a, b) => a.node.kind !== b.node.kind ? a.node.kind === 'area' ? -1 : 1 : (b.measure?.lines ?? -1) - (a.measure?.lines ?? -1) || (a.node.label < b.node.label ? -1 : 1));
        const links = [...allEdges].sort((a, b) => b.count - a.count);
        const outside = model.nodes.filter(node => node.external);
        return {
            selected: { areaPath, filePath, hotspotArea, measurement: openedScope?.measure,
                hotspots: hotspotArea ? hotspotCatalog.byArea.get(hotspotArea) : filePath ? hotspotsForNode(scopeNode('file', filePath), hotspotCatalog) : areaPath ? hotspotsForNode(scopeNode('area', areaPath), hotspotCatalog) : undefined,
                parts: hotspotArea ? [] : parts.slice(0, 24).map(({ node, measure }) => ({ kind: node.kind, label: node.label, files: measure?.files, lines: measure?.lines })),
                partCount: hotspotArea ? 0 : parts.length, outside: hotspotArea ? [] : outside.slice(0, 24).map(node => node.label), outsideCount: hotspotArea ? 0 : outside.length },
            relationships: hotspotArea ? undefined : { count: links.length, items: links.slice(0, 24).map(edge => ({ source: nodesById.get(edge.source)?.label ?? edge.source,
                target: nodesById.get(edge.target)?.label ?? edge.target, type: edge.type, count: edge.count })), omitted: Math.max(0, links.length - 24) },
        };
    };
    const opened = !selectedNode && !selectedEdge && (areaPath || filePath || hotspotArea) ? openedEvidence() : undefined;
    useSelectionEvidence(onSelectionEvidence, selectedNode || selectedEdge || areaPath || filePath || hotspotArea ? {
        project, generation, view: `architecture-${view}`, source: 'indexed repository graph and architecture summary',
        label: selectedNode?.label ?? (selectedEdge ? `${nodesById.get(selectedEdge.source)?.label} → ${nodesById.get(selectedEdge.target)?.label}` : filePath ?? areaPath ?? hotspotArea ?? model.title),
        selected: selectedEdge ? edgeEvidence(selectedEdge) : selectedNode ? { ...nodeEvidence(selectedNode), measurement: selectedMeasure, hotspots: selectedHotspots } : opened?.selected,
        relationships: selectedNode ? { count: edges.length, items: edges.slice(0, 24).map(edgeEvidence), omitted: Math.max(0, edges.length - 24) } : opened?.relationships,
        scope: { view, areaPath, filePath, hotspotArea, visibleNodes: model.nodes.length, visibleEdges: model.edges.length },
        limitations: { omittedNodes: model.omittedNodes, omittedEdges: model.omittedEdges, warnings: model.warnings,
            graphNote, interpretation: 'Source areas group source locations. Hotspots measure static references, not runtime frequency. Relationships do not prove execution.' },
    } : undefined, active);
    const selectNode = (id: string) => {
        setSelection({ scope, node: id }); setMemberLimit(5);
        const node = nodesById.get(id);
        // A hotspot or a symbol brings its callers and callees; their own boxes keep them; anything else lets them go.
        if (node?.graphNode && (view === 'hotspots' || (opensScope && node.kind === 'symbol'))) setCallFocus({ scope, id });
        else if (!node?.calls) setCallFocus(undefined);
        if (node?.graphNode) onSelect?.(node.graphNode);
    };
    const openIndexHit = (hit: IndexHit) => {
        changePlace({ areaPath: undefined, filePath: hit.filePath });
        setSelection(undefined);
        setPendingSymbol(hit);
        // The symbol is found; the list of matches makes room for its relationships.
        setSymbolQuery('');
    };
    useEffect(() => {
        if (!pendingSymbol || filePath !== pendingSymbol.filePath) return;
        const node = model.nodes.find(candidate => candidate.graphNode?.qualified_name === pendingSymbol.qualifiedName);
        if (!node) return;
        setPendingSymbol(undefined);
        selectNode(node.id);
        // selectNode is rebuilt every render; the symbol and the map are what matter here.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [model, pendingSymbol, filePath]);
    // A caller or callee box opens the area its calls come from; the box of the quieter areas has none.
    const opensGroup = (node: SemanticNode) => node.kind === 'file' || (node.kind === 'area' && Boolean(node.areaPath ?? node.calls?.area));
    const openGroup = (node: SemanticNode) => {
        if (node.kind === 'area') changePlace({ areaPath: node.areaPath ?? node.calls?.area, filePath: undefined });
        else if (node.kind === 'file') changePlace({ filePath: node.filePath });
        if (view === 'routes' || view === 'hotspots') onView('overview');
        setSelection(undefined);
    };
    const clearScope = () => { changePlace({ hotspotArea: undefined, areaPath: undefined, filePath: undefined }); setSelection(undefined); setResetKey(value => value + 1); onClearSelection?.(); };
    const openSource = (node: GraphNode) => node.file_path && onNavigate(node.file_path, node.start_line, node.name);
    const inspectMember = (node: GraphNode) => {
        const current = graph.nodes.find(candidate => candidate.qualified_name && candidate.qualified_name === node.qualified_name && candidate.file_path === node.file_path);
        if (current) onSelect?.(current);
        openSource(node);
    };
    return <>
        {/* The same heading line as every Architecture tab: title, a one-line hint, then Refresh, 3D, Plan and Fit map. */}
        <ArchitectureHeading title={model.title} note={viewNotes[view]} planar={planar} onPlanar={value => changePlace({ planar: value })}
            onFit={() => setResetKey(value => value + 1)}
            refresh={view === 'routes' ? <RefreshControl labels={text.refreshFeedback.routes} feedback={routeRefresh.feedback}
                onRefresh={() => { routeRefresh.begin(); setRouteRevision(value => value + 1); }} /> : undefined} />
        <section className="spatial-architecture" data-testid="spatial-architecture" aria-label="Spatial architecture explorer">
        <div className="spatial-controls">
            <div className="atlas-arch-context">{navigation}
            {(view === 'overview' || view === 'dependencies') && <nav aria-label="Architecture location"><button onClick={clearScope} title={project}>{projectLabel ?? project}</button>
                {areaPath && areaLevels(areaPath).map((level, index, levels) => <Fragment key={level}><span>/</span><button onClick={() => { changePlace({ areaPath: level, filePath: undefined }); setSelection(undefined); }}>{index ? level.slice(levels[index - 1].length + 1) : level}</button></Fragment>)}{filePath && <><span>/</span><span>{filePath.split('/').at(-1)}</span></>}
            </nav>}
            {opensScope && <label className="atlas-arch-filter">
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.5" cy="6.5" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="m10 10 4 4" stroke="currentColor" strokeWidth="1.4" /></svg>
                <input type="search" aria-label={text.findSymbol} placeholder={text.findSymbolPlaceholder} value={symbolQuery} onChange={event => setSymbolQuery(event.target.value)} /></label>}
            {view === 'hotspots' && (hotspotArea ? <nav aria-label="Hotspot area"><button onClick={clearScope}>All hotspots</button><span>/ {hotspotArea}</span></nav> : <span>All hotspots</span>)}
            {view === 'routes' && <span title={filter || undefined}>{filter || 'All endpoints'}</span>}
            {scopeTools}
            </div>
            {['overview', 'dependencies', 'entryPoints'].includes(view) && <div className="spatial-projection-modes" role="group" aria-label="Overview mode"><button aria-pressed={view !== 'entryPoints'} onClick={() => onView('overview')}>Structure</button><button aria-pressed={view === 'entryPoints'} onClick={() => onView('entryPoints')}>Entry points</button></div>}
            {view === 'entryPoints' && <><label>Start <select aria-label="Entry point" value={currentEntry?.id ?? ''} onChange={event => { const node = entries.find(node => node.id === Number(event.target.value)); setEntryChoice(node ? { node, generation } : undefined); setSelection(undefined); }}>
                {!entries.length && <option value="">No indexed entry points</option>}{entries.map(node => <option key={node.id} value={node.id}>{node.name} · {node.file_path}</option>)}
            </select></label><label>Call depth <select aria-label="Call depth" value={depth} onChange={event => setDepth(Number(event.target.value))}>{[1, 2, 3, 4].map(value => <option key={value}>{value}</option>)}</select></label></>}
            {view === 'hotspots' && libraryHotspots > 0 && <label className="spatial-gravity-toggle" title={text.libraryFunctionsHint}><input type="checkbox" checked={includeLibrary}
                onChange={event => { setIncludeLibrary(event.target.checked); setSelection(undefined); }} />{text.includeLibraryFunctions(includeLibrary ? 0 : libraryHotspots)}</label>}
            {view === 'hotspots' && generatedHotspots > 0 && <label className="spatial-gravity-toggle" title={text.generatedCodeHint}><input type="checkbox" checked={includeGenerated}
                onChange={event => { setIncludeGenerated(event.target.checked); setSelection(undefined); }} />{text.includeGeneratedCode(includeGenerated ? 0 : generatedHotspots)}</label>}
            {view === 'routes' && <label className="spatial-gravity-toggle"><input type="checkbox" checked={includeTestRoutes} onChange={event => { setIncludeTestRoutes(event.target.checked); setSelection(undefined); }} />{routesChecking ? text.includeTestRoutesChecking : text.includeTestRoutes(model.hiddenRoutes ?? 0)}</label>}
            {filePath && (view === 'overview' || view === 'dependencies') && <button onClick={() => onNavigate(filePath, 1)}>Read this file</button>}
            {(view === 'overview' || view === 'dependencies') && <div className="spatial-relations" role="group" aria-label="Relationship types">
                <button aria-pressed={!relations.length} onClick={() => setRelations([])}>All</button>
                {relationKinds.map(type => {
                    const count = relationCounts[type] ?? 0, pressed = relations.includes(type);
                    return <button key={type} aria-pressed={pressed} disabled={!count && !pressed} title={`${count.toLocaleString()} ${relationName(type)} relationships in this view`}
                        onClick={() => setRelations(current => current.includes(type) ? current.filter(item => item !== type) : [...current, type])}>
                        {relationName(type)}<small>{compact(count)}</small>
                    </button>;
                })}
            </div>}
            {/* Appearance settings are used rarely, so they sit in a drop-down instead of a second toolbar row. */}
            <details className="spatial-view-options"><summary>View options</summary>
            <div className="spatial-encoding-controls" aria-label="Map appearance">
                {hasSourceBricks && <label>Height <select aria-label="Brick height" value={heightMetric} onChange={event => setPreferences({ brickHeight: event.target.value as 'lines' | 'uniform' })}><option value="lines">Source size</option><option value="uniform">Uniform</option></select></label>}
                <label>Color <select aria-label="Brick color" value={colorMetric} onChange={event => setPreferences({ brickColor: event.target.value as 'role' | 'language' | 'kind' })}><option value="role">Role</option><option value="language">Language</option><option value="kind">Node kind</option></select></label>
                <label className="spatial-gravity-toggle"><input aria-label="Hotspot gravity" type="checkbox" checked={showHotspots} onChange={event => setPreferences({ hotspotGravity: event.target.checked })} />Hotspot gravity</label>
                {(view === 'overview' || view === 'dependencies') && <label>Files <select aria-label="File visibility" value={fileVisibility} onChange={event => { setPreferences({ fileVisibility: event.target.value as typeof fileVisibility }); setSelection(undefined); setInventoryLimit(24); }}><option value="all">All known files</option><option value="connected">With connections</option><option value="unconnected">Without known connections</option></select></label>}
            </div></details>
        </div>
        <div className="spatial-map-layout">
            <div className="spatial-map">
                {/* The legend sits on the map it explains, in the empty top-left corner. */}
                <div className="spatial-map-legend">
                    {colorMetric === 'language' && <div className="spatial-language-legend" aria-label="Language colors">{catalog.total.languages.slice(0, 5).map(language => <span key={language.name}><i style={{ background: language.color }} />{language.name}</span>)}{catalog.total.languages.length > 5 && <span>+{catalog.total.languages.length - 5} types</span>}</div>}
                    {shownRoles.length > 0 && <div className="spatial-language-legend" aria-label="Role colors">{shownRoles.map(role => <span key={role}><i style={{ background: PART_ROLES[role].color }} />{PART_ROLES[role].label}</span>)}</div>}
                    {/* Floors count size in steps of about three times; the selected label and the tooltip give each brick's range. */}
                    {hasSourceBricks && heightMetric === 'lines' && <span className="spatial-legend-floors"><i />Floors: {floorStepsText}</span>}
                    {model.nodes.some(node => node.notLoaded) && <span className="spatial-legend-not-loaded"><i />Dashed: symbols not in the loaded sample</span>}
                    {/* One line per pair of parts; the three bars are the three thicknesses. */}
                    {bundled && pairs.length > 0 && <span className="spatial-legend-lines"><i /><i /><i />Lines: one per pair of parts, thicker from {BUNDLE_STEPS.map(compact).join(' and ')} relationships</span>}
                    {model.nodes.some(node => node.kind === 'external') && <span className="spatial-legend-external"><i />External: libraries, programs, environment variables, network addresses and container images the code reaches</span>}
                    {hotspotMarks && <span className="spatial-legend-hotspots"><b>◉</b>Hotspot: holds some of the most referenced code{hotspotPercents ? ' · % = its references against the top hotspot' : ''}</span>}
                </div>
                <SceneBoundary key={project}>
                {model.nodes.length ? <ArchitectureScene model={sceneModel} selectedId={selectedNode?.id} selectedEdgeId={selectedEdge?.id} onSelect={selectNode}
                    onSelectEdge={pickEdge} onOpen={id => { const node = nodesById.get(id); if (node?.routePrefix) onFilter?.(node.routePrefix); else if (node && opensGroup(node)) openGroup(node); }} onClearSelection={clearScope} active={active} planar={planar} resetKey={resetKey} catalog={catalog} heightMetric={heightMetric} colorMetric={colorMetric} hotspots={hotspotCatalog} showHotspots={showHotspots}
                    adaptiveLabels={view === 'overview' || view === 'dependencies' || view === 'routes'} bundled={bundled} onHiddenNames={setHiddenNames} />
                    : <div className="spatial-unavailable">{filter ? 'No matching graph evidence. Try a broader filter.' : view === 'hotspots' ? 'No ranked hotspot measurements are available in this snapshot.' : view === 'entryPoints' ? 'No indexed entry points in this snapshot.' : view === 'routes' ? 'No endpoint evidence is available in this snapshot.' : filePath ? 'No indexed symbols in this file. Use “Read this file” to inspect its source.' : 'No source nodes are available in this repository snapshot.'}</div>}
            </SceneBoundary><div className="spatial-map-caption"><span title={model.positionMeaning}>{view === 'hotspots' ? 'Gravity: incoming references' : view === 'entryPoints' ? 'Static call paths' : 'Source folders and indexed relationships'}</span>{model.nodes.length > 0 && hiddenNames > 0 && <span className="spatial-hidden-names">{hiddenNames} {hiddenNames === 1 ? 'name' : 'names'} hidden so labels do not overlap · point at a part{planar ? ' or zoom in' : ', zoom in or try Plan'} to read them</span>}<span>{planar ? 'Drag to pan' : 'Drag to orbit'} · scroll to zoom · select to inspect</span></div></div>
            <aside className="spatial-inspector" aria-label="Architecture inspector">
                {indexSearch.query && <section className="spatial-index-search" aria-label="Matches in the whole index">
                    <h4>{text.indexSearchTitle(indexSearch.query)}</h4>
                    <p>{text.indexSearchHint}</p>
                    {indexSearch.error ? <p className="spatial-notice">{text.indexSearchFailed(indexSearch.error)}</p>
                        : !indexSearch.hits.length ? <p role="status">{indexSearch.loading ? text.indexSearchWorking : text.indexSearchEmpty}</p>
                        : <div className="spatial-links">{indexSearch.hits.map(hit => <button key={`${hit.qualifiedName}@${hit.filePath}`} title={`Open ${hit.filePath} and select ${hit.name}`} onClick={() => openIndexHit(hit)}>
                            <span className="spatial-link-name">{hit.name}</span>
                            <span className="spatial-link-count">{hit.filePath}{hit.line ? `:${hit.line}` : ''}</span>
                        </button>)}</div>}
                    {indexSearch.more && !indexSearch.error && <button disabled={indexSearch.loading} onClick={() => setSearchLimit(value => value + INDEX_SEARCH_PAGE)}>{text.indexSearchMore}</button>}
                </section>}
                {selectedEdge ? <><span className="spatial-eyebrow">{selectedEdge.items ? 'Connection outside the repository' : selectedEdge.calls ? 'Calls of the selected symbol' : 'Indexed connection'}</span><h3>{nodesById.get(selectedEdge.source)?.label} <span>→</span> {nodesById.get(selectedEdge.target)?.label}</h3>
                    {selectedEdge.items ? <p>{relationName(selectedEdge.type)} · {usesText(externalKindOf(selectedEdge.target) ?? 'program', selectedEdge.count)} in the code, counted from the whole index</p>
                        : selectedEdge.calls ? <p>{selectedEdge.count.toLocaleString()} {selectedEdge.count === 1 ? 'call' : 'calls'}, counted from the whole index</p>
                        : <p>{selectedEdge.type} · {selectedEdge.count.toLocaleString()} {selectedEdge.count === 1 ? 'relationship' : 'relationships'}{selectedEdge.evidence.length < selectedEdge.count ? ` · ${selectedEdge.evidence.length.toLocaleString()} of them in the loaded sample, listed below` : ''}</p>}
                    {selectedEdge.items && <ExternalItems id={selectedEdge.target} items={selectedEdge.items} limit={memberLimit + 3} onMore={() => setMemberLimit(value => value + 16)} />}
                    {selectedEdge.calls && <CallFiles area={selectedEdge.calls} limit={memberLimit + 3} onMore={() => setMemberLimit(value => value + 16)} onOpen={file => onNavigate(file, 1)} />}
                    {/* A line on the map stands for every kind between the two parts; these switch between them. */}
                    {selectedPair && selectedPair.edges.length > 1 && <div className="spatial-pair-kinds" role="group" aria-label="Relationship kinds between these parts">
                        {selectedPair.edges.map(edge => <button key={edge.id} aria-pressed={edge.id === selectedEdge.id} onClick={() => pickEdge(edge.id)}>
                            {nodesById.get(edge.source)?.label} → {nodesById.get(edge.target)?.label} · {relationName(edge.type)} {edge.count.toLocaleString()}</button>)}
                    </div>}
                    <div className="spatial-evidence">{selectedEdge.evidence.slice(0, memberLimit).map((evidence, index) => <article key={`${evidence.id}:${index}`}>
                        <button disabled={!evidence.source.file_path} onClick={() => openSource(evidence.source)}>{evidence.source.name}</button><span>→ {evidence.type}</span>
                        <button disabled={!evidence.target.file_path} onClick={() => openSource(evidence.target)}>{evidence.target.name}</button>
                        {evidence.routePath && <code>{evidence.routePath}</code>}<small>{evidence.source.file_path}{evidence.source.start_line ? `:${evidence.source.start_line}` : ''}</small>
                        <small>{evidence.id === undefined ? 'Index relationship' : `Edge #${evidence.id}`}{evidence.strategy ? ` · ${evidence.strategy}` : ''}{evidence.via ? ` · ${evidence.via}` : ''}</small>
                    </article>)}</div>{selectedEdge.evidence.length > memberLimit && <button onClick={() => setMemberLimit(value => value + 16)}>More source evidence</button>}
                </> : selectedNode ? <><span className="spatial-eyebrow">{selectedNode.kind === 'area' && !selectedNode.calls ? 'Inferred source area' : selectedNode.kindLabel ?? selectedNode.kind}</span><h3>{selectedNode.label}</h3><p>{selectedNode.detail}</p>
                    {selectedNode.id === callFocusId && callKey && callReading?.key !== callKey && <p role="status" className="spatial-notice">Reading its relationships from the whole index…</p>}
                    {selectedNode.id === callFocusId && callReading?.key === callKey && callReading?.error && <p role="note" className="spatial-notice">Relationships unavailable: {callReading?.error}</p>}
                    {selectedNode.id === callFocusId && focusCalls && <p className="spatial-notice">{relationsText(focusCalls)}</p>}
                    {/* Say plainly why there are no numbers, instead of showing zeros. */}
                    {selectedNode.notLoaded ? <p className="spatial-not-loaded" role="note">The index lists files here, but none of their symbols are in the loaded sample ({sampleText}). {graph.file_links ? 'Its connections are counted from the whole index; its size cannot be drawn: the line count is missing, not zero.' : 'Its connections and size cannot be drawn: the counts are missing, not zero.'}</p>
                        : <SelectedConnections nodeId={selectedNode.id} edges={edges} labelOf={id => nodesById.get(id)?.label ?? id}
                            onPick={pickEdge} />}
                    {selectedMeasure && <details className="spatial-selection-details"><summary>{selectedMeasure.files.toLocaleString()} {selectedMeasure.files === 1 ? 'file' : 'files'} · {selectedMeasure.lines === undefined ? selectedNode.notLoaded ? 'line count not loaded' : 'line count unknown' : `${selectedMeasure.lines.toLocaleString()} indexed lines`}</summary><SourceMetricsDetails measure={selectedMeasure} catalog={catalog} /></details>}
                    {selectedNode.items && <ExternalItems id={selectedNode.id} items={selectedNode.items} limit={memberLimit + 3} onMore={() => setMemberLimit(value => value + 16)} />}
                    {selectedNode.calls && <CallFiles area={selectedNode.calls} limit={memberLimit + 3} onMore={() => setMemberLimit(value => value + 16)} onOpen={file => onNavigate(file, 1)} />}
                    {selectedNode.id === callFocusId && !!focusCalls?.other?.length && <OtherRelations groups={focusCalls.other} limit={memberLimit + 3} onMore={() => setMemberLimit(value => value + 16)} onOpen={file => onNavigate(file, 1)} />}
                    {selectedHotspots && <details className="spatial-hotspot-details"><summary>{selectedHotspots.findings.length} hotspot findings · peak fan-in {selectedHotspots.maxFanIn ?? 'unknown'}</summary><p>Static incoming references, not runtime frequency.</p>{selectedHotspots.findings.slice(0, memberLimit).map(finding => <article key={hotspotIdentity(finding)}><button disabled={!finding.filePath} onClick={() => onNavigate(finding.filePath!, finding.line, finding.name)}>{finding.name}</button><div>{hotspotSignals(finding).map(signal => <span key={signal}>{signal}</span>)}</div></article>)}{selectedHotspots.findings.length > memberLimit && <button onClick={() => setMemberLimit(value => value + 16)}>More hotspot findings</button>}</details>}
                    {opensGroup(selectedNode) && <button className="spatial-primary" onClick={() => openGroup(selectedNode)}>Open {selectedNode.kind === 'area' ? 'area' : 'file symbols'} →</button>}
                    {selectedNode.routePrefix && onFilter && <button className="spatial-primary" onClick={() => onFilter(selectedNode.routePrefix!)}>{text.showRoutes(selectedNode.count)}</button>}
                    {selectedNode.filePath && <button onClick={() => onNavigate(selectedNode.filePath!, selectedNode.line, selectedNode.label)}>Open source</button>}
                    {!!selectedNode.members.length && <details className="spatial-selection-details"><summary>Source members · {selectedNode.members.length}</summary><div className="spatial-members">{selectedNode.members.slice(0, memberLimit).map(node => <button key={`${node.qualified_name}:${node.id}`} onClick={() => inspectMember(node)}>{node.name}<small>{node.file_path}{node.start_line ? `:${node.start_line}` : ''}</small></button>)}</div>
                        {selectedNode.members.length > memberLimit && <button onClick={() => setMemberLimit(value => value + 16)}>More members</button>}</details>}
                    {selectedNode.graphNode && showSelectionPanel(selectionPanel, graph)}
                </> : openedScope ? <><span className="spatial-eyebrow">{openedScope.eyebrow}</span><h3 title={openedScope.path}>{openedScope.title}</h3>
                    {openedScope.measure && <details className="spatial-selection-details"><summary>{text.scopeMeasure(openedScope.measure.files, openedScope.measure.lines)}</summary><SourceMetricsDetails measure={openedScope.measure} catalog={catalog} /></details>}
                    <p>{text.openedScopeHint}</p>
                    {bundled && <BusiestConnections bundles={pairs} labelOf={id => nodesById.get(id)?.label ?? id} onPick={pickEdge} />}
                </> : <><span className="spatial-eyebrow">{view === 'hotspots' ? 'Review areas' : 'Repository'}</span><h3>{view === 'hotspots' ? `${hotspotCatalog.findings.length} hotspot findings` : `${catalog.files.size.toLocaleString()} files`}</h3>
                    {view === 'hotspots' ? <><p>Grouped by source area. Outside dependents are distinct files with direct incoming relationships {graph.file_links ? 'in the whole index' : 'in the loaded graph'}.</p><div className="spatial-area-summary" aria-label="Hotspots by source area">{areas.slice(0, 5).map(area => <button key={area.path} aria-pressed={hotspotArea === area.path} onClick={() => { changePlace({ hotspotArea: area.path }); setSelection(undefined); setResetKey(value => value + 1); }}><strong>{area.path}</strong><small>{area.findings} findings · {area.files} files</small><small>{area.dependentFiles} outside dependent files</small></button>)}</div>{areas.length > 5 && <details className="spatial-selection-details"><summary>{areas.length - 5} more areas</summary><div className="spatial-area-summary">{areas.slice(5).map(area => <button key={area.path} onClick={() => { changePlace({ hotspotArea: area.path }); setSelection(undefined); setResetKey(value => value + 1); }}><strong>{area.path}</strong><small>{area.findings} findings · {area.dependentFiles} outside dependent files</small></button>)}</div></details>}</>
                        : <><p>Select a part or connection to inspect it. Open an area to explore its files.</p>
                            {bundled && <BusiestConnections bundles={pairs} labelOf={id => nodesById.get(id)?.label ?? id} onPick={pickEdge} />}</>}
                </>}
                <details className="spatial-node-list"><summary>Browse map · {model.nodes.length} parts</summary>{model.nodes.map(node => <button key={node.id} aria-pressed={selectedNode?.id === node.id} onClick={() => selectNode(node.id)}><span>{node.label}</span><small>{node.kind} · {node.notLoaded ? 'not loaded' : node.count}</small></button>)}</details>
            </aside>
        </div>
        <div className="spatial-bottom"><span>{model.nodes.length} parts · {pairs.length} connections{undrawnPairs > 0 ? ` (${text.drawnConnections(drawnPairs.size)})` : ''}{pathText ? ` · ${pathText}` : ''}{sampled ? graph.file_links ? ` · connections counted from the whole index · examples from a sample of ${sampleText}` : ` · built from a sample of ${sampleText}` : ''}</span>
            <span>{model.omittedNodes || model.omittedEdges ? 'Partial map · open an area to see more' : undrawnPairs > 0 ? text.undrawnConnections(undrawnPairs) : 'Select to inspect · double-click to explore'}</span></div>
        {view === 'routes' && !routeSnapshot && <p role="status" className="spatial-notice">{routeReading?.key === routeKey && routeReading.error ? `Connections unavailable: ${routeReading.error}` : 'Reading indexed endpoint connections…'}</p>}
        <details className="spatial-map-details"><summary>Browse files, connections and map details</summary>
        <details className="spatial-file-inventory"><summary>File inventory · {catalog.files.size.toLocaleString()} known files</summary>
            <p>Every returned file remains reachable here, even without connections or outside the 3D display limit. Unindexed folders may contain additional files that the index has not listed.</p>
            <div className="spatial-inventory-list">{inventoryFiles.slice(0, inventoryLimit).map(file => <article key={file.path}><button onClick={() => { changePlace({ areaPath: undefined, filePath: file.path }); setSelection(undefined); onView('overview'); }}>{file.path}</button><small>{file.language} · {file.lines === undefined ? 'size unknown' : `${file.lines.toLocaleString()} indexed lines`} · {file.connection === 'connected' ? 'connected' : file.connection === 'none' ? 'no indexed connections' : 'connections unknown'}{coverage?.records.get(file.path) ? ` · ${coverage.records.get(file.path)!.state}` : ''}</small><button aria-label={`Read ${file.path}`} onClick={() => onNavigate(file.path, 1)}>Read source</button></article>)}</div>
            <small>{Math.min(inventoryLimit, inventoryFiles.length)} / {inventoryFiles.length} files</small>{inventoryLimit < inventoryFiles.length && <button onClick={() => setInventoryLimit(value => value + 24)}>More files</button>}
            {(overview.symbolKinds.find(kind => kind.kind === 'File')?.count ?? 0) > overview.files.length && <p className="spatial-notice">The file inventory query is limited. Additional files are available through the explorer tree.</p>}
            {coverage?.truncations.map(note => <p key={note} className="spatial-notice">{note}</p>)}
        </details>
        {!!(model.omittedNodes || model.omittedEdges) && <p className="spatial-notice">The map is bounded for readability. {model.omittedNodes} nodes and {model.omittedEdges} connections are outside this view; open an area to inspect a smaller scope.</p>}
        {model.warnings.map(warning => <p className="spatial-notice" key={warning}>{warning}</p>)}
        {/* One row per pair of parts, as on the map; a row selects the busiest relationship of its pair. */}
        <details className="spatial-relationship-list"><summary>Connections{selectedNode ? ` for ${selectedNode.label}` : ''} · {listedPairs.length}</summary><div aria-label="Architecture relationships">
            {!listedPairs.length && <p>No matching indexed connections in this view.</p>}{listedPairs.map(bundle => {
                const ends = bundleEnds(bundle);
                return <button key={bundle.id} aria-pressed={selectedPair?.id === bundle.id} onClick={() => pickEdge(bundle.edges[0]!.id)}>
                    <span>{nodesById.get(ends.from)?.label} {ends.arrow} {nodesById.get(ends.to)?.label}</span><small>{bundle.count.toLocaleString()} · {kindsText(bundle)}{drawnPairs.has(bundle.id) ? '' : ` · ${text.notDrawn}`}</small></button>;
            })}
        </div></details>
        <p className="spatial-measure-note">{heightMetric === 'lines' ? `Height counts source size in floors: ${floorStepsText}.` : 'Heights are uniform.'} {colorMetric === 'role' ? 'Color groups parts by role, from folder and file names, then the main file type.' : colorMetric === 'language' ? 'Color follows file type.' : 'Color follows node kind.'} Gravity represents static fan-in. {catalog.total.measuredFiles.toLocaleString()} / {catalog.total.files.toLocaleString()} files have line measurements{catalog.partial ? '; totals cover measured files only' : ''}.</p>
        {graphNote && <details className="spatial-coverage"><summary>Index coverage and limits</summary><p>{graphNote}</p></details>}
        </details>
    </section></>;
}
