/**
 * Service families: services named alike belong together (remaining improvement 2, Routes).
 *
 * "smoke", "smoke-amd64" and "smoke-windows" are one family, "smoke". The Service map puts each
 * family on a line of its own and gives the three largest the three hues of the role colours, so
 * the build, smoke and test services of a CI Compose file read as three groups at a glance.
 */
import { PART_ROLES } from './part-roles';

/**
 * The three hues that stay apart side by side on the scene, colour-blind viewers included
 * (checked for the role colours, part-roles.ts); every further family is grey.
 */
const FAMILY_COLORS = [PART_ROLES.product.color, PART_ROLES.tests.color, PART_ROLES.tooling.color];
/** Grey: the services alone in their family, and the families after the third. */
export const OTHER_COLOR = PART_ROLES.other.color;

export interface ServiceFamily {
    /** The shared first word, "smoke"; undefined for the services that share theirs with nobody. */
    name?: string;
    /** Service names, in name order. */
    members: string[];
    color: string;
}

/** The family of one service: its name up to the first "-", "_" or ".", in lower case. */
export const familyOf = (name: string): string => (name.split(/[-_.]/)[0] || name).toLowerCase();

/**
 * The families of these services: those of two or more services first, the largest first (ties
 * by name), then one family without a name for the services alone in theirs. The first three
 * families get a colour, the rest grey.
 */
export function serviceFamilies(names: string[]): ServiceFamily[] {
    const byFamily = new Map<string, string[]>();
    for (const name of [...names].sort()) byFamily.set(familyOf(name), [...(byFamily.get(familyOf(name)) ?? []), name]);
    const shared = [...byFamily].filter(([, members]) => members.length > 1)
        .sort(([left, a], [right, b]) => b.length - a.length || left.localeCompare(right))
        .map(([name, members], index) => ({ name, members, color: FAMILY_COLORS[index] ?? OTHER_COLOR }));
    const alone = [...byFamily.values()].filter(members => members.length === 1).flat();
    return alone.length ? [...shared, { members: alone, color: OTHER_COLOR }] : shared;
}
