/*
 * MIT License. Copyright (c) 2025 DeusData.
 *
 * Uebernommen am 2026-08-28 aus DeusData/codebase-memory-mcp, Branch
 * feat/atlas-r1, Datei graph-ui/src/lib/types.ts. Der Lizenztext und die Liste
 * aller uebernommenen Dateien stehen in THIRD_PARTY.md.
 *
 * Aenderungen gegenueber dem Original:
 *  - nur die Typen der Szene behalten: GraphNode, NodeStatus, GraphEdge,
 *    GraphData. Region, RegionEdge, RegionsPayload, Project, SchemaInfo,
 *    TabId, ProcessInfo und RepoInfo gehoeren zu Panels, die dieses Projekt
 *    nicht uebernimmt.
 *  - LinkedProject entfernt. MissedGraph ist als getrennte Coverage-Ebene
 *    wieder verfuegbar, mit eigenen Render-IDs und Auswahl-Callbacks.
 *  - GraphEdge hat seit W9 ein optionales Feld `offset`. Begruendung an dem
 *    Feld selbst und im Kopf von EdgeLines.tsx.
 */

/* Graph data types matching the C layout3d.c JSON output */

export interface GraphNode {
    id: number;
    x: number;
    y: number;
    z: number;
    label: string;
    name: string;
    file_path?: string;
    qualified_name?: string;
    start_line?: number;
    end_line?: number;
    size: number;
    color: string;
    /* Dead-code classification from the backend layout (layout3d.c). */
    status?: NodeStatus;
    in_calls?: number;
    out_calls?: number;
    /** Indexed documentation when supplied by the logical repository map. */
    documentation?: string;
    package_name?: string;
}

export type NodeStatus =
    | 'dead'
    | 'single'
    | 'entry'
    | 'test'
    | 'exported'
    | 'normal'
    | 'structural';

export interface GraphEdge {
    id?: number;
    /** Recorded representative callsite, when present; not the declaration. */
    line?: number;
    /** Resolution provenance supplied by the index, when available. */
    strategy?: string;
    confidence?: number;
    source: number;
    target: number;
    type: string;
    /**
     * Seitlicher Versatz beim Zeichnen, in Welteinheiten (W9, neu).
     *
     * Zwei Symbole koennen mehr als eine Beziehung haben. Ohne Versatz liegt
     * die zweite Linie auf der ersten und mischt sich additiv zu einer Farbe,
     * die keine Legende kennt. Die Layout-Antwort des Servers traegt dieses
     * Feld nicht; gesetzt wird es nur von der Hierarchie-Projektion.
     */
    offset?: number;
}

export interface GraphData {
    nodes: GraphNode[];
    edges: GraphEdge[];
    total_nodes: number;
    /**
     * How the server chose the nodes when the project has more than the budget.
     * 'most_connected': the nodes with the most relationships, after each top folder
     * kept a few of its own. Absent when every node fit, or for a scoped picture.
     */
    node_selection?: string;
    missed_graph?: MissedGraph;
    /**
     * How many relationships of each kind run from one file to another, counted over the
     * whole index (not only the loaded nodes and edges). Present only when the server sent
     * the complete table; the architecture map then counts its lines from it.
     */
    file_links?: FileLink[];
    /**
     * What the code of each file reaches outside the repository, counted over the whole
     * index (repository map only, and only when the server sent the complete table).
     */
    external_links?: ExternalLink[];
}

/** All relationships of one kind from symbols of `source` to symbols of `target`. */
export interface FileLink {
    source: string;
    target: string;
    type: string;
    count: number;
}

/**
 * Something outside the repository that the code of one file reaches:
 *   program  a program it runs (git, make)
 *   env      an environment variable it reads (HOME, CBM_CACHE_DIR)
 *   request  a network address it requests (/api/users, https://…)
 *   image    a container image it builds on or runs (ubuntu)
 *   library  a library it imports (react, stdio.h); counted once per importing file
 */
export type ExternalKind = 'program' | 'env' | 'request' | 'image' | 'library';
export interface ExternalLink {
    /** The file whose code makes the connection. */
    source: string;
    kind: ExternalKind;
    /** The program, variable, address, image or library, as indexed. */
    name: string;
    /** How many places in that file make it (1 for a library the file imports). */
    count: number;
}

/** File skeleton for recorded coverage gaps; reasons and ranges are not part of this layout. */
export interface MissedGraph {
    nodes: GraphNode[];
    edges: GraphEdge[];
    offset: { x: number; y: number; z: number };
}
