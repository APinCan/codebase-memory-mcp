import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Edges, Html, OrbitControls, OrthographicCamera } from '@react-three/drei';
import { Box3, Color, CubicBezierCurve3, MOUSE, TOUCH, OrthographicCamera as ThreeOrthographicCamera, QuadraticBezierCurve3, Vector2, Vector3 } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { SemanticEdge, SemanticGraph, SemanticNode, SemanticPlatform } from './semantic-graph';
import { floorRange, FLOOR_HEIGHT, languageColor, measureSourceNode, scopeBricks, sourceLanguage, sourceNodeSizePercent, type SourceCatalog, type SourceMeasure } from './source-metrics';
import { nodeRole, PART_ROLES, type PartRole } from './part-roles';
import { gravityPercent, gravityStrength, hotspotsForNode, type HotspotCatalog, type HotspotGroup } from './hotspot-map';
import { labelEdges, labelInset, nameParts, placeSceneLabels, type LabelBox, type SceneChip, type SecondaryLabel } from './label-space';
import { edgeColor, isDirectedEdge } from '../graph/edge-style';
import { bundleEdges, bundleWeight, CLEAR_BUNDLES, kindsText, type EdgeBundle } from './edge-bundles';
import { EdgePulseLayer } from '../graph/EdgePulseLayer';
import './architecture-scene.css';
import { useGraphBackgroundReset } from '../graph/useGraphBackgroundReset';
import { SCENE_MAX_TILT, SCENE_PALETTE } from './scene-palette';

export interface ArchitectureSceneProps {
    model: SemanticGraph;
    selectedId?: string;
    selectedEdgeId?: string;
    onSelect: (id: string) => void;
    onSelectEdge: (id: string) => void;
    onOpen?: (id: string) => void;
    onClearSelection?: () => void;
    active?: boolean;
    planar?: boolean;
    resetKey?: number;
    catalog?: SourceCatalog;
    heightMetric?: 'lines' | 'uniform';
    colorMetric?: 'role' | 'language' | 'kind';
    /** Draw one line per pair of parts instead of one per relationship kind (edge-bundles.ts). */
    bundled?: boolean;
    hotspots?: HotspotCatalog;
    showHotspots?: boolean;
    adaptiveLabels?: boolean;
    /** Told how many part names are hidden so labels do not overlap (0 when all show). */
    onHiddenNames?: (count: number) => void;
}

interface RenderNode extends SemanticNode {
    height?: number;
    /** Size in countable floors (see FLOOR_STEPS); unset when the height is not drawn as floors. */
    floors?: number;
    /** What the part is for, when the map is coloured by role. */
    role?: PartRole;
    tint?: string; measure?: SourceMeasure; hotspot?: HotspotGroup; gravity?: number; sizePercent?: number; gravityPercent?: number;
}
type RenderGraph = Omit<SemanticGraph, 'nodes'> & { nodes: RenderNode[] };

/** Node kind colours; 'external' (outside the repository) takes a hue no role or kind uses. */
const PALETTE = { area: '#69e5bc', file: '#8ccff1', symbol: '#c2afff', route: '#ffc98b', external: '#d77fc4' } as const;

function dimensions(node: RenderNode): [number, number, number] {
    if (node.footprint) return [node.footprint[0], node.height ?? 1.1, node.footprint[1]];
    if (node.kind === 'area') return [12, node.height ?? 0.9, 8];
    if (node.kind === 'file') return [5.5, node.height ?? 2.5, 4];
    if (node.kind === 'route') return [4.5, 2.5, 4.5];
    if (node.kind === 'external') return [7, 2.4, 7];
    return [3.2, 3.2, 3.2];
}

/**
 * Each name chip stands on the top of its brick: anchored just above the roof and
 * lifted by its own height plus a few pixels on screen, so it never covers the
 * brick (and its floors) at any zoom.
 */
const LABEL_GAP = 6;
const labelAnchorY = (node: RenderNode) => dimensions(node)[1] + 0.3;
const LABEL_STYLE = { transform: `translate3d(-50%, calc(-100% - ${LABEL_GAP}px), 0)` };
/** How many of its own heights a crowded chip may rise before it hides: the free space above a dense cluster. */
const LIFT_STEPS = 4;
/**
 * Maps whose crowded chips rise instead of hiding: Hotspots, and Overview, where an opened
 * area packs its files tightly (src/mcp hid 17 of its 40 names). The other maps keep hiding them.
 */
const liftsLabels = (view: string) => view === 'hotspots' || view === 'overview' || view === 'dependencies';
/** A chip raised `lift` pixels above its usual place to clear a crowded spot (label-space.ts placeSceneLabels). */
const liftedStyle = (lift: number) => ({ transform: `translate3d(-50%, calc(-100% - ${LABEL_GAP + lift}px), 0)` });

function centerOf(node: RenderNode): Vector3 {
    return new Vector3(...node.position).add(new Vector3(0, dimensions(node)[1] / 2, 0));
}

/**
 * The corners a platform name may take, relative to the platform centre: the
 * front-left corner first (where it always sat), then the others. The label
 * manager picks the first one no chip or other name covers.
 */
function folderSpots(platform: SemanticPlatform): { local: [number, number, number]; align: 'start' | 'end' }[] {
    const x = platform.width / 2 - 3, front = platform.depth / 2 - 2, back = -platform.depth / 2 + 2;
    return [{ local: [-x, 0.12, front], align: 'start' }, { local: [-x, 0.12, back], align: 'start' },
        { local: [x, 0.12, front], align: 'end' }, { local: [x, 0.12, back], align: 'end' }];
}

/** Folder containment is scenery, never an extra dependency or selectable symbol. */
function FolderPlatform({ platform, spot = 0 }: { platform: SemanticPlatform; spot?: number }) {
    const place = folderSpots(platform)[Math.max(0, spot)]!;
    return <group position={platform.position}>
        <mesh position={[0, -0.225, 0]} raycast={() => null}>
            <boxGeometry args={[platform.width, 0.45, platform.depth]} />
            <meshStandardMaterial color={SCENE_PALETTE.plate} roughness={0.95} transparent opacity={0.11 + platform.level * 0.015} depthWrite={false} />
            <Edges color={SCENE_PALETTE.plateEdge} transparent opacity={0.3} />
        </mesh>
        <Html position={place.local} zIndexRange={[5, 1]} style={{ pointerEvents: 'none' }}>
            <span className={`architecture-folder-label${spot < 0 ? ' is-hidden' : ''}`} data-folder-id={platform.id} data-folder-path={platform.path} data-level={platform.level}
                data-position={platform.position.join(',')} data-width={platform.width} data-depth={platform.depth} data-align={place.align}
                title={platform.path}>{platform.path ? platform.path.split('/').at(-1) : platform.label}</span>
        </Html>
    </group>;
}

function GravityWell({ node, floorY, dimmed }: { node: RenderNode; floorY: number; dimmed: boolean }) {
    const strength = node.gravity ?? 0;
    const radius = 1.2 + strength * 8.3;
    const depth = 0.35 + strength * 6.65;
    const profile = useMemo(() => [new Vector2(0.25, -depth), new Vector2(radius * 0.2, -depth * 0.85),
        new Vector2(radius * 0.45, -depth * 0.35), new Vector2(radius * 0.7, -depth * 0.08), new Vector2(radius, 0)], [depth, radius]);
    return <group position={[node.position[0], floorY - 0.1, node.position[2]]}>
        <mesh raycast={() => null}><latheGeometry args={[profile, 24]} /><meshBasicMaterial color="#8e8270" wireframe transparent opacity={dimmed ? 0.025 : 0.1 + strength * 0.12} depthWrite={false} /></mesh>
        {[0.45, 0.7, 1].map((fraction, index) => <mesh key={fraction} position={[0, -depth * [0.35, 0.08, 0][index], 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
            <ringGeometry args={[radius * fraction - 0.04, radius * fraction + 0.04, 48]} /><meshBasicMaterial color="#aea08b" transparent opacity={dimmed ? 0.06 : 0.2 + strength * 0.3} depthWrite={false} />
        </mesh>)}
    </group>;
}

/** Base edges and the batched pulses share a single source-to-target curve. */
function relationshipGeometry(source: RenderNode, target: RenderNode, laneOffset: number) {
    const start = centerOf(source), end = centerOf(target), delta = end.clone().sub(start), distance = delta.length();
    // Height is routing clearance, never a measurement or an extra dependency.
    const perpendicular = new Vector3(-delta.z, 0, delta.x).normalize();
    const midpoint = start.clone().lerp(end, 0.5)
        .add(new Vector3(0, Math.min(10, 3 + distance * 0.1), 0))
        .addScaledVector(perpendicular, Math.min(4, distance * 0.09) + laneOffset);
    const curve = source.id === target.id
        ? new CubicBezierCurve3(start.clone().add(new Vector3(1, 1, 0)), start.clone().add(new Vector3(10 + laneOffset, 10, 7)), start.clone().add(new Vector3(-10 - laneOffset, 10, 7)), end.clone().add(new Vector3(-1, 1, 0)))
        : new QuadraticBezierCurve3(start, midpoint, end);
    return { curve, points: curve.getPoints(32), labelPosition: curve.getPoint(0.5) };
}

/** Direction comes from relationship semantics, never navigation or selection. */
function Relationship({ edge, geometry, selected, emphasized, dimmed, showLabel, onSelect, onHover }: {
    edge: SemanticEdge; geometry: ReturnType<typeof relationshipGeometry>;
    selected: boolean; emphasized: boolean; dimmed: boolean; showLabel: boolean;
    onSelect: () => void; onHover: (id?: string) => void;
}) {
    const { curve, labelPosition } = geometry;
    const color = edge.tint ?? edgeColor(edge.type);
    const opacity = dimmed ? 0.06 : selected ? 1 : emphasized ? 0.95 : 0.55;
    return <group>
        <mesh onClick={event => { event.stopPropagation(); onSelect(); }}
            onPointerOver={event => { event.stopPropagation(); onHover(edge.id); }}
            onPointerOut={() => onHover()}>
            <tubeGeometry args={[curve, 24, 0.34, 4, false]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
        <mesh raycast={() => null}>
            {/* Connections of the selected or hovered part are drawn about twice as thick, so they stand out.
                The calls of a selected hotspot (hotspot-calls.ts) step up with their number, as Overview's lines do. */}
            <tubeGeometry args={[curve, 24, edge.calls ? BUNDLE_RADIUS[bundleWeight(edge.count)]! * (selected ? 1.4 : 1.2)
                : selected ? 0.16 : emphasized ? 0.12 : 0.055, 4, false]} />
            <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
        </mesh>
        {showLabel && !dimmed && <Html position={labelPosition} center zIndexRange={[30, 20]}>
            <button type="button" className="architecture-edge-label" onClick={onSelect}
                style={{ borderColor: color }} aria-label={`Inspect ${edge.type} relationship, ${edge.count} indexed edges`}>
                {edge.type.replaceAll('_', ' ').toLowerCase()}{edge.count > 1 && <span> ×{edge.count}</span>}
            </button>
        </Html>}
    </group>;
}

/**
 * Tube radius per bundleWeight step: under 100, from 100 and from 1,000 relationships.
 * An area brick is 12 units wide and about 36 pixels on the overview, so these come to
 * roughly 1, 2.5 and 5 pixels there: three widths that tell apart at a glance.
 */
const BUNDLE_RADIUS = [0.15, 0.4, 0.85];

/** A bundle is in focus when one of its ends is the selected or hovered part, or one of its relationships is. */
const bundleInFocus = (bundle: EdgeBundle, focusId?: string, focusEdgeId?: string) =>
    bundle.a === focusId || bundle.b === focusId || bundle.edges.some(edge => edge.id === focusEdgeId);

/**
 * All relationships between two parts as one line. It gets thicker in steps with the
 * number of relationships; while in focus, its label names their kinds.
 */
function ConnectionBundle({ bundle, geometry, color, selected, emphasized, dimmed, faint, showLabel, labelOf, onSelect, onHover }: {
    bundle: EdgeBundle; geometry: ReturnType<typeof relationshipGeometry>; color: string;
    selected: boolean; emphasized: boolean; dimmed: boolean;
    /** Not among the busiest few while nothing is in focus: drawn faintly, so the strong links stand out. */
    faint: boolean;
    showLabel: boolean; labelOf: (id: string) => string;
    onSelect: () => void; onHover: (edgeId?: string) => void;
}) {
    const { curve, labelPosition } = geometry;
    const radius = BUNDLE_RADIUS[bundleWeight(bundle.count)]! * (selected ? 1.4 : emphasized ? 1.2 : 1);
    const opacity = dimmed ? 0.05 : selected ? 1 : emphasized ? 0.9 : faint ? 0.1 : 0.6;
    return <group>
        {/* A wider invisible tube makes even the thinnest line easy to hover and click. */}
        <mesh onClick={event => { event.stopPropagation(); onSelect(); }}
            onPointerOver={event => { event.stopPropagation(); onHover(bundle.edges[0]!.id); }}
            onPointerOut={() => onHover()}>
            <tubeGeometry args={[curve, 24, Math.max(0.34, radius + 0.15), 4, false]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
        <mesh raycast={() => null}>
            <tubeGeometry args={[curve, 24, radius, 6, false]} />
            <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
        </mesh>
        {showLabel && !dimmed && <Html position={labelPosition} center zIndexRange={[30, 20]}>
            <button type="button" className="architecture-edge-label" onClick={onSelect} style={{ borderColor: color }}
                aria-label={`Inspect ${bundle.count.toLocaleString()} relationships between ${labelOf(bundle.a)} and ${labelOf(bundle.b)}`}>
                {kindsText(bundle)}
            </button>
        </Html>}
    </group>;
}

function ArchitectureNode({ node, linkCount, selected, highlighted, dimmed, labelVisible = true, labelLift = 0, labelLeader = false, onSelect, onOpen, onHover }: {
    node: RenderNode; selected: boolean; highlighted: boolean; dimmed: boolean;
    /** Relationships between this part and the selected part (both directions); unset when not connected. */
    linkCount?: number;
    labelVisible?: boolean;
    /** Pixels the chip rose above its part to find a free place (label-space.ts placeSceneLabels). */
    labelLift?: number;
    /** The raised chip draws a thin line down to its part: nothing lies between them. */
    labelLeader?: boolean;
    onSelect: () => void; onHover: (id?: string) => void;
    onOpen?: () => void;
}) {
    const color = node.tint ?? PALETTE[node.kind];
    const fill = useMemo(() => new Color(SCENE_PALETTE.body).lerp(new Color(color), selected ? 0.5 : highlighted ? 0.42 : 0.34), [color, selected, highlighted]);
    const lighterFill = useMemo(() => fill.clone().lerp(new Color(color), 0.35), [fill, color]);
    const size = dimensions(node);
    const measure = node.measure;
    const lineText = measure?.lines === undefined ? 'Lines unavailable'
        : `${measure.measuredFiles < measure.files ? '≥ ' : ''}${measure.lines.toLocaleString()} indexed lines`;
    const mixed = Boolean(measure && measure.languages.length > 1);
    // Language stripes on the roof belong to the language colouring; a role colour already says what the part is.
    const roofLanguages = node.tint && !node.role && mixed ? measure!.languages.slice(0, 4) : [];
    const roofTotal = measure?.lines || measure?.files || 1;
    let roofOffset = -size[0] / 2;
    // Labels name a part relative to the opened area; the tooltip keeps its full path.
    const path = node.kind === 'area' || node.kind === 'file' ? node.filePath ?? node.areaPath : undefined;
    const floors = node.floors ?? 0;
    // A name too long for its chip is cut in the middle: its start ends in "…", its end stays.
    const [nameStart, nameEnd] = nameParts(node.shortLabel ?? node.label);
    // Body colour and outline, shared by a whole brick and by each of its floors.
    const body = <>
        <meshStandardMaterial color={fill} roughness={0.85} metalness={0.05}
            emissive={color} emissiveIntensity={selected ? 0.08 : highlighted ? 0.035 : 0.008}
            transparent opacity={dimmed ? 0.14 : selected ? 0.7 : highlighted ? 0.62 : 0.52} depthWrite={false} />
        <Edges color={selected ? SCENE_PALETTE.selected : color} transparent opacity={dimmed ? 0.12 : selected ? 1 : highlighted ? 0.85 : 0.6} />
    </>;
    const lighterBody = <>
        <meshStandardMaterial color={lighterFill} roughness={0.85} metalness={0.05}
            emissive={color} emissiveIntensity={selected ? 0.08 : highlighted ? 0.035 : 0.008}
            transparent opacity={dimmed ? 0.14 : selected ? 0.8 : highlighted ? 0.72 : 0.64} depthWrite={false} />
        <Edges color={selected ? SCENE_PALETTE.selected : color} transparent opacity={dimmed ? 0.12 : selected ? 1 : highlighted ? 0.85 : 0.6} />
    </>;
    return <group position={node.position}>
        <mesh position={[0, size[1] / 2, 0]}
            onClick={event => { event.stopPropagation(); onSelect(); }}
            onDoubleClick={event => { event.stopPropagation(); onOpen?.(); }}
            onPointerOver={event => { event.stopPropagation(); onHover(node.id); }}
            onPointerOut={() => onHover()}>
            {node.kind === 'symbol' ? <icosahedronGeometry args={[1.6, 1]} />
                : node.kind === 'route' ? <cylinderGeometry args={[2.2, 2.2, size[1], 6]} />
                    // Something outside the repository is round, unlike the square bricks of its source.
                    : node.kind === 'external' ? <cylinderGeometry args={[size[0] / 2, size[0] / 2, size[1], 28]} />
                        : <boxGeometry args={size} />}
            {/* With floors this box only catches the pointer; the floors below draw the brick. */}
            {floors ? <meshBasicMaterial transparent opacity={0} depthWrite={false} /> : body}
        </mesh>
        {/* One slab per floor with a gap between them, so the floors can be counted; every other floor is a shade lighter. */}
        {Array.from({ length: floors }, (_, floor) => <mesh key={floor} position={[0, (floor + 0.5) * FLOOR_HEIGHT, 0]} raycast={() => null}>
            <boxGeometry args={[size[0], FLOOR_HEIGHT - 0.45, size[2]]} />
            {floor % 2 ? lighterBody : body}
        </mesh>)}
        {roofLanguages.map(language => {
            const width = size[0] * (measure?.lines ? language.lines : language.files) / roofTotal;
            const x = roofOffset + width / 2; roofOffset += width;
            return width > 0 ? <mesh key={language.name} position={[x, size[1] + 0.025, size[2] / 2 - 0.45]} raycast={() => null}>
                <boxGeometry args={[width, 0.06, 0.9]} /><meshBasicMaterial color={language.color} transparent opacity={dimmed ? 0.1 : selected ? 0.6 : 0.38} depthWrite={false} />
            </mesh> : null;
        })}
        {selected && <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
            <ringGeometry args={[Math.max(size[0], size[2]) * 0.65, Math.max(size[0], size[2]) * 0.65 + 0.12, 64]} />
            <meshBasicMaterial color={SCENE_PALETTE.selected} transparent opacity={0.85} depthWrite={false} />
        </mesh>}
        <Html position={[0, labelAnchorY(node), 0]} style={labelLift ? liftedStyle(labelLift) : LABEL_STYLE} zIndexRange={selected ? [60, 50] : [20, 10]}>
            <button type="button" className={`architecture-node-label${selected ? ' is-selected' : ''}${dimmed ? ' is-dimmed' : ''}${labelVisible ? '' : ' is-hidden'}${labelLeader ? ' has-leader' : ''}${node.notLoaded ? ' is-not-loaded' : ''}`}
                style={labelLeader ? { '--label-leader': `${labelLift + LABEL_GAP}px` } as CSSProperties : undefined} data-lift={labelLift || undefined}
                data-kind={node.kind} aria-pressed={selected} onClick={onSelect} onDoubleClick={onOpen}
                data-node-id={node.id} data-position={node.position.join(',')} data-label-visible={labelVisible}
                data-lines={measure?.lines} data-height={size[1]} data-floors={node.floors} data-role={node.role} data-language={measure?.languages[0]?.name} data-gravity={node.gravity ?? 0} data-size-percent={node.sizePercent} data-gravity-percent={node.gravityPercent}
                onPointerEnter={() => onHover(node.id)} onPointerLeave={() => onHover()}
                title={`${node.label}${path && path !== node.label ? `\n${path}` : ''}\n${node.detail}${node.role ? `\n${PART_ROLES[node.role].label}` : ''}${floors ? `\n${floors} ${floors === 1 ? 'floor' : 'floors'}: ${floorRange(floors)}` : ''}${measure ? `\n${lineText}\n${measure.languages.map(language => language.name).join(', ')} (from file types)` : ''}`}>
                {selected && <span className="architecture-node-kind"><i style={{ background: color }} />{node.kindLabel ?? (node.kind === 'area' ? 'Source area' : node.kind)}{node.role ? ` · ${PART_ROLES[node.role].label}` : ''}</span>}
                <span className="architecture-node-title"><strong>{node.hotspot && <span className="architecture-hotspot-mark" title={`${node.hotspot.findings.length} ranked hotspots; strongest measured fan-in ${node.hotspot.maxFanIn ?? 'unavailable'}${node.gravityPercent === undefined ? '' : `; gravity ${Number(node.gravityPercent.toFixed(1))}%`}`}>◉ </span>}<span className="architecture-node-name-start">{nameStart}</span>{nameEnd && <span>{nameEnd}</span>}</strong>{linkCount !== undefined && <small className="architecture-node-links" title={`${linkCount.toLocaleString()} indexed relationships with the selected part (both directions)`}>×{linkCount.toLocaleString()}</small>}{!measure && node.gravityPercent !== undefined && <small className="architecture-node-size" title="Gravity relative to strongest hotspot">{node.gravityPercent > 0 && node.gravityPercent < 0.1 ? '<0.1' : Number(node.gravityPercent.toFixed(1))}%</small>}</span>
                {selected && measure && <span className="architecture-node-metric"><i style={{ background: color }} />{measure.lines === undefined
                    // No line count: say why in words instead of showing "? lines".
                    ? node.notLoaded ? 'lines not loaded' : 'lines unknown'
                    : `${measure.measuredFiles < measure.files ? '≥' : ''}${Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(measure.lines)} lines`}{floors ? ` · ${floors} ${floors === 1 ? 'floor' : 'floors'}` : ''}{mixed ? ' · mixed' : ''}</span>}
                {selected && <span className="architecture-node-detail">{node.detail}</span>}
            </button>
        </Html>
    </group>;
}

/** Folder names claim space outermost first; the lanes (Outside, External, and the callers and callees of a hotspot) first of all. */
const LANES = new Set(['hierarchy:outside', 'hierarchy:external', 'hierarchy:callers', 'hierarchy:callees']);
const isLane = (platform: SemanticPlatform) => LANES.has(platform.id);
const folderPriority = (a: SemanticPlatform, b: SemanticPlatform) => Number(isLane(b)) - Number(isLane(a))
    || a.level - b.level || b.width * b.depth - a.width * a.depth || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Screen-space label density changes with zoom; source positions never do.
 * Label boxes are measured once per model, so culling follows the CSS of the
 * map that shows them (the compact Overview labels are far smaller than the
 * service map's); the estimate only covers a label not laid out yet.
 *
 * Without culling every chip stays, but the folder names still go where no
 * chip and no other name lies: the chips are placed first, then each folder
 * name takes a free corner of its platform or hides.
 */
function SceneLabels({ model, priorityId, selectedId, preferredIds, cull, lift, onVisible, onFolders }: {
    model: RenderGraph; priorityId?: string; selectedId?: string;
    /** Parts connected to the selection: their labels claim space before unrelated ones. */
    preferredIds?: ReadonlySet<string>;
    cull: boolean;
    /** A crowded chip may rise above its part, up to LIFT_STEPS of its own height, before it hides. */
    lift?: boolean;
    /** The chips shown, how many pixels each raised chip rose, and the raised chips that draw a leader line. */
    onVisible: (ids: Set<string>, lifts: Map<string, number>, leaders: Set<string>) => void; onFolders: (spots: Map<string, number>) => void;
}) {
    const { camera, size, gl, events, invalidate } = useThree();
    // Html labels mount where drei puts them: the event source, else the canvas parent.
    const labelHost = (events.connected as HTMLElement | undefined) ?? gl.domElement.parentElement;
    const previous = useRef('');
    const previousFolders = useRef('');
    const boxes = useRef(new Map<string, LabelBox>());
    const folderBoxes = useRef(new Map<string, { width: number; height: number }>());
    const attempts = useRef(0);
    // A new selection adds link-count badges to some labels, so their sizes are measured again too.
    useEffect(() => { boxes.current.clear(); folderBoxes.current.clear(); attempts.current = 0; }, [model, selectedId]);
    useFrame(() => {
        const platforms = model.platforms ?? [];
        const unmeasured = () => model.nodes.some(node => !boxes.current.has(node.id)) || platforms.some(platform => !folderBoxes.current.has(platform.id));
        if (unmeasured()) {
            labelHost?.querySelectorAll<HTMLElement>('.architecture-node-label[data-node-id]').forEach(label => {
                // A selected label carries extra rows; it is the priority label and keeps its reserve below.
                if (!label.offsetWidth || label.classList.contains('is-selected')) return;
                const [edgeX, edgeY] = labelEdges(getComputedStyle(label));
                boxes.current.set(label.dataset.nodeId!, { width: label.offsetWidth, height: label.offsetHeight, edgeX, edgeY });
            });
            labelHost?.querySelectorAll<HTMLElement>('.architecture-folder-label[data-folder-id]').forEach(label => {
                if (label.offsetWidth) folderBoxes.current.set(label.dataset.folderId!, { width: label.offsetWidth, height: label.offsetHeight });
            });
        }
        // A measured label may overlap a neighbour by its padding, never by its text.
        const inset = labelInset(boxes.current.values());
        // Neighbours of the selection first (so you can read what it connects to), then hotspot wells,
        // then larger parts: by lines of code where measured (the floors you see), else by indexed nodes.
        // When names do not all fit, the smallest parts lose theirs first.
        const preferred = (node: RenderNode) => Number(preferredIds?.has(node.id) ?? false);
        const lines = (node: RenderNode) => node.measure?.lines ?? 0;
        const chips: SceneChip[] = [...model.nodes].sort((a, b) => preferred(b) - preferred(a) || (b.gravity ?? 0) - (a.gravity ?? 0)
            || lines(b) - lines(a) || b.count - a.count).map(node => {
            const point = new Vector3(...node.position).add(new Vector3(0, labelAnchorY(node), 0)).project(camera);
            const box = boxes.current.get(node.id);
            const height = box?.height ?? 38;
            // The chip sits above its anchor (see LABEL_STYLE); the selected one reserves 96 px for its extra rows.
            const shownHeight = node.id === selectedId ? 96 : height;
            return { id: node.id, x: (point.x + 1) * size.width / 2, y: (1 - point.y) * size.height / 2 - LABEL_GAP - shownHeight / 2,
                width: box?.width ?? Math.min(178, Math.max(78, (node.shortLabel ?? node.label).length * 7 + (node.gravityPercent === undefined ? 26 : 68))),
                height, measured: Boolean(box) };
        });
        const names: SecondaryLabel[] = [...platforms].sort(folderPriority).map(platform => {
            const measured = folderBoxes.current.get(platform.id);
            const text = platform.path ? platform.path.split('/').at(-1) ?? '' : platform.label;
            return { id: platform.id, width: measured?.width ?? Math.min(150, text.length * 6.5 + 4), height: measured?.height ?? 14,
                spots: folderSpots(platform).map(({ local, align }) => {
                    const point = new Vector3(...platform.position).add(new Vector3(...local)).project(camera);
                    return { x: (point.x + 1) * size.width / 2, y: (1 - point.y) * size.height / 2, align };
                }) };
        });
        const { visible: ids, lifts, leaders, folders: spots } = placeSceneLabels(chips, names,
            { priorityId, selectedId, cull, width: size.width, height: size.height, inset, liftSteps: lift ? LIFT_STEPS : 0 });
        // Rounded so a sub-pixel change of a measured height does not render the scene again.
        const key = [...ids].sort().map(id => `${id}:${Math.round(lifts.get(id) ?? 0)}${leaders.has(id) ? '/' : ''}`).join('|');
        if (previous.current !== key) { previous.current = key; onVisible(ids, lifts, leaders); }
        const folderKey = [...spots].map(([id, spot]) => `${id}:${spot}`).join('|');
        if (previousFolders.current !== folderKey) { previousFolders.current = folderKey; onFolders(spots); }
        // Labels mount a moment after the scene; a few extra frames pick up their real size.
        if (unmeasured() && attempts.current++ < 8) invalidate();
    });
    return null;
}

function FitArchitecture({ model, planar, resetKey, controls, active }: {
    model: RenderGraph; planar: boolean; resetKey: number;
    controls: RefObject<OrbitControlsImpl | null>; active: boolean;
}) {
    const { camera, size, invalidate } = useThree();
    const layoutKey = model.nodes.map(node => `${node.id}:${node.position.join(',')}:${dimensions(node)[1]}:${node.gravity ?? 0}`).join('|')
        + (model.platforms ?? []).map(platform => `${platform.id}:${platform.position.join(',')}:${platform.width}:${platform.depth}`).join('|');
    const nodesRef = useRef(model.nodes);
    nodesRef.current = model.nodes;
    const platformsRef = useRef(model.platforms);
    platformsRef.current = model.platforms;
    useEffect(() => {
        if (!(camera instanceof ThreeOrthographicCamera) || size.width < 1 || size.height < 1) return;
        const bounds = new Box3();
        for (const node of nodesRef.current) {
            const center = centerOf(node);
            const half = new Vector3(...dimensions(node)).multiplyScalar(0.5).addScalar(2);
            if (node.gravity) { half.x = Math.max(half.x, 10); half.z = Math.max(half.z, 10); bounds.expandByPoint(new Vector3(node.position[0], -8, node.position[2])); }
            bounds.expandByPoint(center.clone().sub(half));
            bounds.expandByPoint(center.clone().add(half));
        }
        for (const platform of platformsRef.current ?? []) {
            const [x, y, z] = platform.position;
            bounds.expandByPoint(new Vector3(x - platform.width / 2 - 2, y - 0.45, z - platform.depth / 2 - 2));
            bounds.expandByPoint(new Vector3(x + platform.width / 2 + 2, y + 1, z + platform.depth / 2 + 2));
        }
        if (bounds.isEmpty()) bounds.set(new Vector3(-12, -2, -12), new Vector3(12, 5, 12));
        const target = bounds.getCenter(new Vector3());
        const reach = Math.max(30, bounds.getSize(new Vector3()).length());
        camera.up.set(0, planar ? 0 : 1, planar ? -1 : 0);
        camera.position.copy(target).addScaledVector(new Vector3(...(planar ? [0, 1, 0] : [0.8, 1.15, 1.05]) as [number, number, number]).normalize(), reach * 2);
        camera.near = 0.1;
        camera.far = Math.max(1000, reach * 6);
        camera.lookAt(target);
        camera.updateMatrixWorld();
        const projected = new Box3();
        for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
            projected.expandByPoint(new Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse));
        }
        const span = projected.getSize(new Vector3());
        // Keep readable labels inside the canvas, including its narrow inspector layout.
        camera.zoom = Math.max(0.4, Math.min(Math.max(80, size.width - 160) / Math.max(1, span.x), Math.max(80, size.height - 150) / Math.max(1, span.y)));
        camera.updateProjectionMatrix();
        if (controls.current) {
            controls.current.target.copy(target);
            controls.current.update();
        }
        invalidate();
    }, [camera, controls, invalidate, layoutKey, model.scopeKey, planar, resetKey, size.width, size.height]);
    useEffect(() => { if (active) invalidate(); }, [active, invalidate]);
    return null;
}

export function ArchitectureScene({ model: graphModel, selectedId, selectedEdgeId, onSelect, onSelectEdge, onOpen, onClearSelection, active = true, planar = false, resetKey = 0, catalog, heightMetric = 'uniform', colorMetric = 'kind', hotspots, showHotspots = true, adaptiveLabels = false, bundled = false, onHiddenNames }: ArchitectureSceneProps) {
    const model: RenderGraph = useMemo(() => {
        const measures = new Map(graphModel.nodes.map(node => [node.id, catalog ? measureSourceNode(node, catalog) : undefined]));
        const bricks = catalog && heightMetric === 'lines' ? scopeBricks(graphModel.nodes, node => measures.get(node.id)?.lines) : undefined;
        return { ...graphModel, nodes: graphModel.nodes.map(node => {
            const measure = measures.get(node.id);
            const sizePercent = catalog ? sourceNodeSizePercent(node, catalog) : undefined;
            const language = measure?.languages[0]?.name ?? (node.filePath ? sourceLanguage(node.filePath) : undefined);
            const hotspot = showHotspots && hotspots ? hotspotsForNode(node, hotspots) : undefined;
            const role = colorMetric === 'role' ? nodeRole(node, catalog) : undefined;
            const brick = bricks?.get(node.id);
            return { ...node, measure, sizePercent, hotspot, gravity: hotspot && hotspots ? gravityStrength(hotspot.maxFanIn, hotspots.maxFanIn) : 0,
                gravityPercent: hotspot && hotspots ? gravityPercent(hotspot.maxFanIn, hotspots.maxFanIn) : undefined,
                height: brick?.height, floors: brick?.floors, role,
                tint: node.tint ?? (role ? PART_ROLES[role].color : colorMetric === 'language' && node.kind !== 'route' && node.kind !== 'external' ? languageColor(language ?? 'Unknown') : undefined) };
        }) };
    }, [graphModel, catalog, heightMetric, colorMetric, hotspots, showHotspots]);
    const [hoveredId, setHoveredId] = useState<string>();
    const [hoveredEdgeId, setHoveredEdgeId] = useState<string>();
    const [visibleHotspotLabels, setVisibleHotspotLabels] = useState<Set<string>>();
    // Raised chips (Hotspots): how far each rose, and which draw a leader line down to their part.
    const [raised, setRaised] = useState<{ lifts: Map<string, number>; leaders: Set<string> }>();
    const showLabels = useCallback((ids: Set<string>, lifts: Map<string, number>, leaders: Set<string>) => {
        setVisibleHotspotLabels(ids); setRaised({ lifts, leaders });
    }, []);
    const culling = adaptiveLabels || model.view === 'hotspots';
    const hiddenNames = culling && visibleHotspotLabels ? model.nodes.filter(node => !visibleHotspotLabels.has(node.id)).length : 0;
    useEffect(() => { onHiddenNames?.(hiddenNames); }, [hiddenNames, onHiddenNames]);
    const [folderSpotsShown, setFolderSpotsShown] = useState<Map<string, number>>();
    const background = useGraphBackgroundReset(() => { setHoveredId(undefined); setHoveredEdgeId(undefined); onClearSelection?.(); });
    const controls = useRef<OrbitControlsImpl | null>(null);
    const nodesById = useMemo(() => new Map(model.nodes.map(node => [node.id, node])), [model.nodes]);
    const edgeOffsets = useMemo(() => {
        const lanes = new Map<string, number>(); const offsets = new Map<string, number>();
        for (const edge of [...model.edges].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
            const pair = `${edge.source}→${edge.target}`; const lane = lanes.get(pair) ?? 0;
            offsets.set(edge.id, lane * 2.5); lanes.set(pair, lane + 1);
        }
        return offsets;
    }, [model.edges]);
    const edgeGeometry = useMemo(() => {
        const result = new Map<string, ReturnType<typeof relationshipGeometry>>();
        for (const edge of bundled ? [] : model.edges) {
            const source = nodesById.get(edge.source), target = nodesById.get(edge.target);
            if (source && target) result.set(edge.id, relationshipGeometry(source, target, edgeOffsets.get(edge.id) ?? 0));
        }
        return result;
    }, [bundled, model.edges, nodesById, edgeOffsets]);
    // Bundled maps draw one line per pair of parts, busiest pair first.
    const bundles = useMemo(() => bundled ? bundleEdges(model.edges) : [], [bundled, model.edges]);
    const bundleGeometry = useMemo(() => {
        const result = new Map<string, ReturnType<typeof relationshipGeometry>>();
        for (const bundle of bundles) {
            const a = nodesById.get(bundle.a), b = nodesById.get(bundle.b);
            if (a && b) result.set(bundle.id, relationshipGeometry(a, b, 0));
        }
        return result;
    }, [bundles, nodesById]);
    // Lines are neutral, so they never read as a role colour of the bricks, also when the
    // relationship buttons leave a single kind: the calls hue is close to the product blue.
    // The pressed button says which kind the lines are.
    const bundleColor = SCENE_PALETTE.bundle;
    const candidateId = hoveredId ?? selectedId;
    const focusId = candidateId && nodesById.has(candidateId) ? candidateId : undefined;
    const candidateEdgeId = hoveredEdgeId ?? selectedEdgeId;
    const focusEdgeId = model.edges.some(edge => edge.id === candidateEdgeId) ? candidateEdgeId : undefined;
    const related = useMemo(() => {
        const ids = new Set<string>();
        if (focusId) ids.add(focusId);
        for (const edge of model.edges) {
            if (edge.source === focusId || edge.target === focusId || edge.id === focusEdgeId) {
                ids.add(edge.source); ids.add(edge.target);
            }
        }
        return ids;
    }, [model.edges, focusId, focusEdgeId]);
    // With a part selected, every connected part shows how many relationships link it to the selection ("×2,851").
    // The badge sits on that part's own label, which the label layout already keeps free of overlaps.
    const linkCounts = useMemo(() => {
        const counts = new Map<string, number>();
        if (!selectedId) return counts;
        for (const edge of model.edges) {
            if (edge.source === edge.target) continue;
            const other = edge.source === selectedId ? edge.target : edge.target === selectedId ? edge.source : undefined;
            if (other) counts.set(other, (counts.get(other) ?? 0) + edge.count);
        }
        return counts;
    }, [model.edges, selectedId]);
    const pulsePaths = useMemo(() => bundled
        // Bundled maps: arrows run only along the lines in focus, one per direction that has
        // relationships, so a map at rest stays still and the selection shows which way it flows.
        ? bundles.flatMap(bundle => {
            const geometry = bundleGeometry.get(bundle.id);
            if (!geometry || !bundleInFocus(bundle, focusId, focusEdgeId)) return [];
            const forward = bundle.edges.find(edge => edge.source === bundle.a);
            const backward = bundle.edges.find(edge => edge.source !== bundle.a);
            return [
                ...(forward ? [{ id: `${bundle.id}:forward`, type: forward.type, points: geometry.points, color: bundleColor, opacity: 0.85 }] : []),
                ...(backward ? [{ id: `${bundle.id}:backward`, type: backward.type, points: [...geometry.points].reverse(), color: bundleColor, opacity: 0.85 }] : []),
            ];
        })
        : model.edges.flatMap(edge => {
            const geometry = edgeGeometry.get(edge.id);
            if (!geometry || !isDirectedEdge(edge.type)) return [];
            const emphasized = edge.id === focusEdgeId || edge.source === focusId || edge.target === focusId;
            return [{ id: edge.id, type: edge.type, points: geometry.points, color: edge.tint,
                opacity: related.size > 0 && !emphasized ? 0.04 : edge.id === selectedEdgeId ? 0.95 : emphasized ? 0.8 : 0.65 }];
        }), [bundled, bundles, bundleGeometry, bundleColor, model.edges, edgeGeometry, focusEdgeId, focusId, related, selectedEdgeId]);
    const floorY = Math.min(0, ...model.nodes.map(node => node.position[1])) - 0.14;
    const extent = Math.max(120, ...model.nodes.map(node => Math.max(Math.abs(node.position[0]), Math.abs(node.position[2])) * 2 + 40));
    return <div className="architecture-scene" data-testid="architecture-scene" data-projection={planar ? 'plan' : '3d'} data-view={model.view}
        style={{ cursor: hoveredId || hoveredEdgeId ? 'pointer' : 'grab' }}>
        <Canvas {...background} frameloop={active ? 'demand' : 'never'} dpr={[1, 1.5]}
            gl={{ antialias: true, alpha: false, powerPreference: 'low-power' }}
            role="img" aria-label={`${model.title}. ${model.positionMeaning}. Use the adjacent list to select nodes and inspect relationships.`}>
            <color attach="background" args={[SCENE_PALETTE.background]} />
            <OrthographicCamera makeDefault position={[80, 100, 100]} near={0.1} far={2000} zoom={5} />
            <ambientLight intensity={1.6} />
            <directionalLight position={[30, 80, 20]} intensity={2.4} color={SCENE_PALETTE.keyLight} />
            <directionalLight position={[-20, 20, -30]} intensity={1.2} color={SCENE_PALETTE.fillLight} />
            <gridHelper args={[extent, Math.min(80, Math.ceil(extent / 12)), SCENE_PALETTE.gridMajor, SCENE_PALETTE.gridMinor]} position={[0, floorY, 0]} />
            {model.platforms?.map(platform => <FolderPlatform key={platform.id} platform={platform} spot={folderSpotsShown?.get(platform.id)} />)}
            {model.nodes.filter(node => node.gravity).map(node => <GravityWell key={`gravity:${node.id}`} node={node} floorY={floorY} dimmed={related.size > 0 && !related.has(node.id)} />)}
            {bundles.map((bundle, index) => {
                const geometry = bundleGeometry.get(bundle.id);
                if (!geometry) return null;
                const emphasized = bundleInFocus(bundle, focusId, focusEdgeId);
                return <ConnectionBundle key={bundle.id} bundle={bundle} geometry={geometry} color={bundleColor}
                    selected={bundle.edges.some(edge => edge.id === selectedEdgeId)} emphasized={emphasized}
                    dimmed={related.size > 0 && !emphasized} faint={index >= CLEAR_BUNDLES}
                    showLabel={bundle.edges.some(edge => edge.id === focusEdgeId)} labelOf={id => nodesById.get(id)?.label ?? id}
                    onSelect={() => onSelectEdge(bundle.edges[0]!.id)} onHover={setHoveredEdgeId} />;
            })}
            {!bundled && model.edges.map(edge => {
                const geometry = edgeGeometry.get(edge.id);
                if (!geometry) return null;
                const emphasized = edge.id === focusEdgeId || edge.source === focusId || edge.target === focusId;
                return <Relationship key={edge.id} edge={edge} geometry={geometry}
                    selected={edge.id === selectedEdgeId} emphasized={emphasized} showLabel={edge.id === focusEdgeId}
                    dimmed={related.size > 0 && !emphasized} onSelect={() => onSelectEdge(edge.id)} onHover={setHoveredEdgeId} />;
            })}
            <EdgePulseLayer paths={pulsePaths} active={active} />
            {model.nodes.map(node => <ArchitectureNode key={node.id} node={node} linkCount={linkCounts.get(node.id)}
                selected={node.id === selectedId} highlighted={related.has(node.id)} dimmed={related.size > 0 && !related.has(node.id)}
                labelVisible={(!adaptiveLabels && model.view !== 'hotspots') || visibleHotspotLabels === undefined || visibleHotspotLabels.has(node.id) || node.id === selectedId || (adaptiveLabels && node.id === hoveredId)}
                labelLift={raised?.lifts.get(node.id)} labelLeader={raised?.leaders.has(node.id)}
                onSelect={() => onSelect(node.id)} onOpen={onOpen ? () => onOpen(node.id) : undefined} onHover={setHoveredId} />)}
            <OrbitControls ref={controls} makeDefault enabled={active} enableRotate={!planar} enableDamping={false}
                mouseButtons={{ LEFT: planar ? MOUSE.PAN : MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }}
                touches={{ ONE: planar ? TOUCH.PAN : TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN }}
                minZoom={0.15} maxZoom={60} rotateSpeed={0.5} zoomSpeed={0.8} maxPolarAngle={SCENE_MAX_TILT} zoomToCursor />
            <FitArchitecture model={model} planar={planar} resetKey={resetKey} controls={controls} active={active} />
            <SceneLabels model={model} priorityId={selectedId ?? hoveredId} selectedId={selectedId} preferredIds={related} cull={culling}
                lift={liftsLabels(model.view)} onVisible={showLabels} onFolders={setFolderSpotsShown} />
        </Canvas>
        <div className="architecture-scene-guide" aria-hidden="true"><span>{planar ? 'PLAN' : '3D MAP'}</span>{planar ? 'Drag to pan · Scroll to zoom' : 'Drag to orbit · Right-drag to pan · Scroll to zoom'}</div>
    </div>;
}
