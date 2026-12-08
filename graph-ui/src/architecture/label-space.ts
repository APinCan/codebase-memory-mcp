/** Screen space in canvas pixels. */
export interface LabelRect { left: number; right: number; top: number; bottom: number }
/** A label laid out in the DOM: its size, and the padding plus border between its edge and its text. */
export interface LabelBox { width: number; height: number; edgeX: number; edgeY: number }

/** The padding plus border of a laid-out label on its thinner side, per axis. */
export function labelEdges(style: Pick<CSSStyleDeclaration, 'getPropertyValue'>): [number, number] {
    const side = (name: string) => (parseFloat(style.getPropertyValue(`padding-${name}`)) || 0)
        + (parseFloat(style.getPropertyValue(`border-${name}-width`)) || 0);
    return [Math.min(side('left'), side('right')), Math.min(side('top'), side('bottom'))];
}

/**
 * How far a measured label may reach under a neighbour: half of the thinnest
 * padding plus border among the labels, so two neighbours together never
 * reach the text of either.
 */
export function labelInset(boxes: Iterable<LabelBox>): [number, number] {
    let x = Infinity, y = Infinity;
    for (const box of boxes) { x = Math.min(x, box.edgeX); y = Math.min(y, box.edgeY); }
    return [Number.isFinite(x) ? x / 2 : 0, Number.isFinite(y) ? y / 2 : 0];
}

/** The space a label centred at (x, y) claims; a negative inset keeps a margin around an estimate. */
export function labelRect(x: number, y: number, width: number, height: number, [insetX, insetY]: [number, number]): LabelRect {
    return { left: x - width / 2 + insetX, right: x + width / 2 - insetX, top: y - height / 2 + insetY, bottom: y + height / 2 - insetY };
}

export const labelsCollide = (a: LabelRect, b: LabelRect): boolean =>
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** Where a folder or lane name may sit: its top-left ('start') or top-right ('end') corner on the point. */
export interface LabelSpot { x: number; y: number; align: 'start' | 'end' }
export interface SecondaryLabel { id: string; width: number; height: number; spots: readonly LabelSpot[] }

export function spotRect(spot: LabelSpot, width: number, height: number): LabelRect {
    const left = spot.align === 'start' ? spot.x : spot.x - width;
    return { left, right: left + width, top: spot.y, bottom: spot.y + height };
}

/**
 * Folder and lane names come after the chips. Each takes the first of its
 * spots that stays inside the canvas and touches no label placed before it
 * (with a small margin), or stays hidden: a name under a chip reads as
 * "Outsi ◉ (root)", two names on one corner as "djdbmodels". Returns the
 * chosen spot per label, -1 for hidden.
 */
export function placeSecondaryLabels(labels: readonly SecondaryLabel[], occupied: readonly LabelRect[], width: number, height: number, margin = 3): Map<string, number> {
    const taken = [...occupied];
    const result = new Map<string, number>();
    for (const label of labels) {
        const chosen = label.spots.findIndex(spot => {
            const rect = spotRect(spot, label.width, label.height);
            const padded = { left: rect.left - margin, right: rect.right + margin, top: rect.top - margin, bottom: rect.bottom + margin };
            return rect.left >= 0 && rect.top >= 0 && rect.right <= width && rect.bottom <= height && !taken.some(other => labelsCollide(padded, other));
        });
        result.set(label.id, chosen);
        if (chosen >= 0) taken.push(spotRect(label.spots[chosen]!, label.width, label.height));
    }
    return result;
}

/** A map chip at its projected anchor; an unmeasured one carries an estimate and keeps a margin. */
export interface SceneChip { id: string; x: number; y: number; width: number; height: number; measured: boolean }
export interface SceneLabelOptions {
    /** The chip that claims space first and is never culled: the selected one, else the one under the pointer. */
    priorityId?: string;
    /** The selected chip, which shows its extra rows. */
    selectedId?: string;
    cull: boolean; width: number; height: number;
    /** labelInset of the measured chips. */
    inset: [number, number];
    /**
     * How many steps a crowded chip may rise above its part before it hides, each step its own
     * height plus LIFT_GAP (Hotspots: functions of one file sit side by side and share one spot).
     * Unset or 0: a crowded chip hides at once.
     */
    liftSteps?: number;
}

/** Pixels between a raised chip and the chip below it. */
const LIFT_GAP = 4;
/** A bit of leader line this short between two chips of a stack reads as a gap, not as a line. */
const STACK_GAP = 8;

/**
 * How a raised chip, at x from `top` (its bottom) down to `bottom` (its part), still says which
 * part it names:
 *  - 'clear': nothing lies between the chip and its part, and a leader line runs down to it;
 *  - 'stacked': the chips below fill the space but for small gaps, a stack of names on one spot
 *    (the functions of one file) that reads as a list without any line;
 *  - undefined: neither. A line would run from the chip onto the edge of another chip, which
 *    reads as a relationship between the two, so the chip stays hidden.
 */
export function leaderKind(x: number, top: number, bottom: number, boxes: readonly LabelRect[]): 'clear' | 'stacked' | undefined {
    const covers = boxes.filter(box => box.left <= x && box.right >= x && box.top < bottom && box.bottom > top)
        .map(box => [Math.max(top, box.top), Math.min(bottom, box.bottom)] as const)
        .sort((a, b) => a[0] - b[0]);
    if (!covers.length) return 'clear';
    let reached = top;
    for (const [from, to] of covers) {
        if (from - reached > STACK_GAP) return undefined;
        reached = Math.max(reached, to);
    }
    return bottom - reached <= STACK_GAP ? 'stacked' : undefined;
}

/**
 * Where the chips went: the ids shown, how many pixels each raised chip rose above its part, and
 * the raised chips that draw a leader line down to it (a stacked chip needs none, see leaderKind).
 */
export interface ScenePlacement { visible: Set<string>; lifts: Map<string, number>; leaders: Set<string>; folders: Map<string, number> }

/**
 * Chips first, in the given order with the priority chip in front: with
 * `cull` a chip that leaves the canvas or meets one placed before it is
 * crowded. Every chip that fits at its part is placed before any crowded one
 * moves, so raising a chip never pushes another out of its own place. A
 * crowded chip then rises in steps (liftSteps) to the first free place above
 * its part that still says which part it names (leaderKind): a clear column,
 * where a leader line ties it to the part (ArchitectureScene), or the top of
 * a stack of names on one spot. It hides when there is none.
 *
 * Only the selected chip reserves the 96 px its extra rows take; a hovered
 * chip goes first but keeps its size and its resting height, so hovering a
 * shown chip hides none of its neighbours and never moves it out from under
 * the pointer, and hovering a box reveals its hidden chip. Folder names then
 * take the free corners (placeSecondaryLabels), placed around the chips as
 * they lie without the pointer: hovering must not make the names beside a
 * chip jump to another corner and back.
 */
export function placeSceneLabels(chips: readonly SceneChip[], folders: readonly SecondaryLabel[], options: SceneLabelOptions): ScenePlacement {
    // The space a chip claims when raised by `lift` pixels; an unmeasured one keeps a margin.
    const rectOf = (chip: SceneChip, height: number, lift: number) =>
        labelRect(chip.x, chip.y - lift, chip.width, height, chip.measured ? options.inset : [-5, 0]);
    const place = (priorityId: string | undefined, resting?: { lifts: ReadonlyMap<string, number>; leaders: ReadonlySet<string> }) => {
        const occupied: LabelRect[] = [], boxes: LabelRect[] = [], visible = new Set<string>(), lifts = new Map<string, number>(), leaders = new Set<string>();
        const fits = (rect: LabelRect) => rect.right >= 0 && rect.left <= options.width && rect.bottom >= 0 && rect.top <= options.height
            && !occupied.some(other => labelsCollide(rect, other));
        const claim = (chip: SceneChip, height: number, lift: number, leader: boolean) => {
            visible.add(chip.id);
            occupied.push(rectOf(chip, height, lift));
            // A folder name may not sit under any part of a chip: its whole box counts.
            boxes.push(labelRect(chip.x, chip.y - lift, chip.width, height, [0, 0]));
            if (lift) lifts.set(chip.id, lift);
            if (!leader) return;
            // A leader line is kept free too: no later chip or name may cover it.
            leaders.add(chip.id);
            const line = { left: chip.x - 1, right: chip.x + 1, top: chip.y - lift + height / 2, bottom: chip.y + height / 2 };
            occupied.push(line); boxes.push(line);
        };
        const ordered = [...chips].sort((a, b) => Number(b.id === priorityId) - Number(a.id === priorityId));
        const crowded: SceneChip[] = [];
        for (const chip of ordered) {
            const height = chip.id === options.selectedId ? 96 : chip.height;
            // The hovered chip stays where it rests; the selected one comes down to its part.
            const lift = chip.id === options.selectedId ? 0 : resting?.lifts.get(chip.id) ?? 0;
            if (options.cull && chip.id !== priorityId && !fits(rectOf(chip, height, lift))) crowded.push(chip);
            else claim(chip, height, lift, lift > 0 && Boolean(resting?.leaders.has(chip.id)));
        }
        for (const chip of crowded) {
            for (let step = 1; step <= (options.liftSteps ?? 0); step++) {
                const rise = step * (chip.height + LIFT_GAP);
                if (!fits(rectOf(chip, chip.height, rise))) continue;
                const kind = leaderKind(chip.x, chip.y - rise + chip.height / 2, chip.y + chip.height / 2, boxes);
                if (kind) { claim(chip, chip.height, rise, kind === 'clear'); break; }
            }
        }
        return { visible, lifts, leaders, boxes };
    };
    const resting = place(options.selectedId);
    const shown = options.priorityId === options.selectedId ? resting : place(options.priorityId, resting);
    return { visible: shown.visible, lifts: shown.lifts, leaders: shown.leaders, folders: placeSecondaryLabels(folders, resting.boxes, options.width, options.height) };
}

/**
 * Behavior call boxes never lose their name to a neighbour. When the full
 * chips (kind, name, file) would overlap at this zoom, every chip switches to
 * the compact form with the name alone; the tooltip keeps the rest.
 */
export function journeyChipForm(centres: readonly { x: number; y: number }[], full: { width: number; height: number }, gap = 4): 'full' | 'compact' {
    const rects = centres.map(({ x, y }) => labelRect(x, y, full.width + gap, full.height + gap, [0, 0]));
    return rects.some((rect, index) => rects.slice(index + 1).some(other => labelsCollide(rect, other))) ? 'compact' : 'full';
}

/**
 * Splits a name for a chip that may be too narrow for it: the start can shrink to "…",
 * the last few characters always stay. Too narrow a chip then shows
 * "kt_repair_bodyle…_methods" instead of "kt_repair_bodyle…": both ends stay readable,
 * and the end of a name tells as much as its start ("_type", "_decl", ".c"). CSS does the
 * shrinking (architecture-scene.css), so the cut always fits the chip's real width.
 */
export function nameParts(name: string, end = 8): [start: string, end: string] {
    return name.length > end + 4 ? [name.slice(0, -end), name.slice(-end)] : [name, ''];
}
