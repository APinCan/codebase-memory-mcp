import { describe, expect, it } from 'vitest';
import { journeyChipForm, labelEdges, leaderKind, nameParts, labelInset, labelRect, labelsCollide, placeSceneLabels, placeSecondaryLabels, spotRect, type LabelBox, type LabelRect, type SceneChip, type SecondaryLabel } from './label-space';

// The compact Overview and Endpoints label: padding 5px 7px and a 1px border (spatial-architecture.css).
const compact: LabelBox = { width: 100, height: 24, edgeX: 8, edgeY: 6 };
const style = (values: Record<string, string>) => ({ getPropertyValue: (name: string) => values[name] ?? '' });

describe('label space', () => {
    it('keeps the last characters of a long name apart, so a narrow chip cuts it in the middle', () => {
        expect(nameParts('kt_repair_bodyless_interface_methods')).toEqual(['kt_repair_bodyless_interface', '_methods']);
        expect(nameParts('embedded_assets_generated.c')).toEqual(['embedded_assets_gen', 'erated.c']);
        // A short name stays in one piece.
        expect(nameParts('foundation')).toEqual(['foundation', '']);
    });
    it('reads padding plus border on the thinner side of each axis', () => {
        expect(labelEdges(style({ 'padding-left': '7px', 'padding-right': '9px', 'border-left-width': '1px', 'border-right-width': '1px',
            'padding-top': '5px', 'padding-bottom': '5px', 'border-top-width': '1px', 'border-bottom-width': '0px' }))).toEqual([8, 5]);
        expect(labelEdges(style({}))).toEqual([0, 0]);
    });
    it('lets two neighbours share their padding but never reach into either text', () => {
        const inset = labelInset([compact, compact]);
        expect(inset).toEqual([4, 3]);
        const left = labelRect(100, 50, compact.width, compact.height, inset);
        // The boxes overlap by exactly one label's padding plus border: the neighbour's edge stops where the text begins.
        const touching = labelRect(100 + compact.width - compact.edgeX, 50, compact.width, compact.height, inset);
        expect(labelsCollide(left, touching)).toBe(false);
        expect(labelsCollide(left, labelRect(100 + compact.width - compact.edgeX - 1, 50, compact.width, compact.height, inset))).toBe(true);
        const below = labelRect(100, 50 + compact.height - compact.edgeY, compact.width, compact.height, inset);
        expect(labelsCollide(left, below)).toBe(false);
        expect(labelsCollide(left, labelRect(100, 50 + compact.height - compact.edgeY - 1, compact.width, compact.height, inset))).toBe(true);
    });
    it('takes the thinnest padding when labels differ and keeps a margin around an estimate', () => {
        expect(labelInset([compact, { width: 145, height: 30, edgeX: 13, edgeY: 8 }])).toEqual([4, 3]);
        expect(labelInset([])).toEqual([0, 0]);
        expect(labelRect(100, 50, 80, 38, [-5, 0])).toEqual({ left: 55, right: 145, top: 31, bottom: 69 });
    });
    it('moves a folder or lane name to the next free corner instead of under a chip, and hides it only when no corner is free', () => {
        // "Outsi ◉ (root)": the lane name at its first corner runs into the (root) chip.
        const chip = labelRect(160, 108, 70, 24, [0, 0]);
        const outside = { id: 'hierarchy:outside', width: 44, height: 14, spots: [{ x: 120, y: 100, align: 'start' as const }, { x: 120, y: 30, align: 'start' as const }] };
        expect(placeSecondaryLabels([outside], [chip], 400, 300)).toEqual(new Map([['hierarchy:outside', 1]]));
        expect(labelsCollide(spotRect(outside.spots[1]!, 44, 14), chip)).toBe(false);
        // Two names that want the same corner: the first keeps it, the second takes its other corner.
        const a = { id: 'a', width: 40, height: 14, spots: [{ x: 10, y: 10, align: 'start' as const }] };
        const b = { id: 'b', width: 40, height: 14, spots: [{ x: 20, y: 12, align: 'start' as const }, { x: 200, y: 12, align: 'end' as const }] };
        expect(placeSecondaryLabels([a, b], [], 400, 300)).toEqual(new Map([['a', 0], ['b', 1]]));
        expect(spotRect(b.spots[1]!, 40, 14)).toMatchObject({ left: 160, right: 200 });
        // Covered everywhere or outside the canvas: hidden, never stacked.
        const covered = { id: 'c', width: 40, height: 14, spots: [{ x: 10, y: 10, align: 'start' as const }, { x: 390, y: 10, align: 'start' as const }] };
        expect(placeSecondaryLabels([covered], [labelRect(30, 17, 60, 20, [0, 0])], 400, 300).get('c')).toBe(-1);
    });
    it('keeps every Behavior call name and switches all chips to the compact form when the full ones would overlap', () => {
        const full = { width: 116, height: 58 };
        // handle · loaddata.py in the hand-test window: neighbouring call boxes 60 px apart.
        expect(journeyChipForm([{ x: 500, y: 100 }, { x: 500, y: 160 }, { x: 500, y: 220 }], full)).toBe('compact');
        expect(journeyChipForm([{ x: 500, y: 100 }, { x: 500, y: 180 }, { x: 200, y: 140 }], full)).toBe('full');
    });
    it('leaves folder names where they are while the pointer moves over the chips (Hotspots, Overview)', () => {
        const chips: SceneChip[] = [{ id: 'create', x: 200, y: 100, width: 100, height: 24, measured: true }, { id: 'other', x: 600, y: 300, width: 100, height: 24, measured: true }];
        // The folder name's own corner lies just below the chip, its next corner further away.
        const folders: SecondaryLabel[] = [{ id: 'contrib', width: 60, height: 14, spots: [{ x: 160, y: 125, align: 'start' }, { x: 420, y: 200, align: 'start' }] }];
        const options = { cull: true, width: 800, height: 500, inset: [4, 3] as [number, number] };
        const resting = placeSceneLabels(chips, folders, options);
        expect(resting.folders.get('contrib')).toBe(0);
        // Hovering a chip makes it the priority chip, which is not a reason to move the names around it.
        const hovered = placeSceneLabels(chips, folders, { ...options, priorityId: 'create' });
        expect(hovered.folders).toEqual(resting.folders);
        // Nor to hide its neighbours: only a selected chip grows, a hovered one keeps its size (Hotspots: create hid label_for_field).
        const crowded: SceneChip[] = [...chips, { id: 'label_for_field', x: 230, y: 132, width: 110, height: 24, measured: true }];
        const calm = placeSceneLabels(crowded, [], options);
        expect(calm.visible.size).toBe(3);
        expect([...placeSceneLabels(crowded, [], { ...options, priorityId: 'create' }).visible].sort()).toEqual([...calm.visible].sort());
        // A selected chip opens its extra rows; the name gives way to it.
        expect(placeSceneLabels(chips, folders, { ...options, priorityId: 'create', selectedId: 'create' }).folders.get('contrib')).toBe(1);
    });
    it('remaining improvement 7: a crowded Hotspots chip rises above its part instead of hiding', () => {
        // Three functions of one file sit at one spot (ts_lsp.c): without rising, two of the three names hide.
        const crowded: SceneChip[] = ['bind_parameter', 'process_node', 'ts_eval_expr_type']
            .map((id, index) => ({ id, x: 400 + index * 10, y: 300, width: 120, height: 24, measured: true }));
        const options = { cull: true, width: 800, height: 500, inset: [0, 0] as [number, number] };
        expect(placeSceneLabels(crowded, [], options).visible.size).toBe(1);

        const lifted = placeSceneLabels(crowded, [], { ...options, liftSteps: 4 });
        expect(lifted.visible.size).toBe(3);
        // The first keeps its place; the others stack above it, one chip height plus a 4 px gap apart.
        expect(lifted.lifts).toEqual(new Map([['process_node', 28], ['ts_eval_expr_type', 56]]));
        // A stack reads as a list of names on one spot: no leader lines.
        expect(lifted.leaders.size).toBe(0);

        // Hovering a raised chip keeps it where it rests: it must not drop out from under the pointer.
        expect(placeSceneLabels(crowded, [], { ...options, liftSteps: 4, priorityId: 'process_node' }).lifts.get('process_node')).toBe(28);
        // Selecting it brings it down to its part; the chip that stood there makes room.
        const selected = placeSceneLabels(crowded, [], { ...options, liftSteps: 4, priorityId: 'process_node', selectedId: 'process_node' });
        expect(selected.lifts.has('process_node')).toBe(false);
        expect(selected.visible.has('process_node')).toBe(true);
    });
    it('remaining improvement 7: rising never pushes a chip out of a place it fits in, and stops at the top of the canvas', () => {
        // b is crowded by a; c, placed after b in order, fits at its own part just above a.
        const chips: SceneChip[] = [
            { id: 'a', x: 400, y: 300, width: 120, height: 24, measured: true },
            { id: 'b', x: 410, y: 300, width: 120, height: 24, measured: true },
            { id: 'c', x: 400, y: 272, width: 120, height: 24, measured: true },
        ];
        const options = { cull: true, width: 800, height: 500, inset: [0, 0] as [number, number], liftSteps: 4 };
        const placed = placeSceneLabels(chips, [], options);
        // c keeps its own place; b rises past it to the next free step.
        expect(placed.lifts.has('c')).toBe(false);
        expect(placed.lifts.get('b')).toBe(56);
        // Near the top edge there is no room to rise: the crowded chip hides.
        const top = chips.map(chip => ({ ...chip, y: chip.y - 280 }));
        expect(placeSceneLabels(top, [], options).visible.has('b')).toBe(false);
    });
    it('remaining improvement 7: a chip does not rise where its leader line would read as a relationship', () => {
        // b is crowded by a; mid, a part of its own to the right, blocks the first step. At the
        // second step b's line would run through open space onto the top edge of a, which reads
        // as a line between b and a: b hides instead.
        const chips: SceneChip[] = [
            { id: 'a', x: 400, y: 300, width: 120, height: 24, measured: true },
            { id: 'mid', x: 480, y: 270, width: 120, height: 24, measured: true },
            { id: 'b', x: 410, y: 300, width: 120, height: 24, measured: true },
        ];
        const placed = placeSceneLabels(chips, [], { cull: true, width: 800, height: 500, inset: [0, 0], liftSteps: 4 });
        expect(placed.visible.has('b')).toBe(false);
        expect(placed.lifts.size).toBe(0);
    });
    it('remaining improvement 7: a raised chip says which part it names, by a clear line or as the top of a stack', () => {
        const box = (top: number, bottom: number): LabelRect => ({ left: 350, right: 470, top, bottom });
        // Nothing in the way: a leader line runs down to the part.
        expect(leaderKind(410, 200, 312, [])).toBe('clear');
        // A stack: two chips 4 px apart fill the space down to the part, no line needed.
        expect(leaderKind(410, 256, 312, [box(260, 284), box(288, 312)])).toBe('stacked');
        // Open space, then a chip: a line would end on another chip's edge.
        expect(leaderKind(410, 230, 312, [box(288, 312)])).toBeUndefined();
        // A chip, then open space down to the part: the line would look like that chip's own.
        expect(leaderKind(410, 256, 312, [box(260, 280)])).toBeUndefined();

        // A chip crowded by its neighbour to the left rises one step; nothing lies below it, so it draws a line.
        const side: SceneChip[] = [{ id: 'a', x: 400, y: 300, width: 120, height: 24, measured: true }, { id: 'b', x: 480, y: 300, width: 120, height: 24, measured: true }];
        const placed = placeSceneLabels(side, [], { cull: true, width: 800, height: 500, inset: [0, 0], liftSteps: 4 });
        expect(placed.lifts.get('b')).toBe(28);
        expect(placed.leaders).toEqual(new Set(['b']));
    });
});
