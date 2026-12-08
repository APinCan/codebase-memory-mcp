import { describe, expect, it } from 'vitest';
import { PART_ROLES } from './part-roles';
import { familyOf, OTHER_COLOR, serviceFamilies } from './service-families';

describe('service families', () => {
    it('groups services by the first word of their name', () => {
        expect(['smoke', 'smoke-amd64', 'Smoke_windows', 'test.unit'].map(familyOf)).toEqual(['smoke', 'smoke', 'smoke', 'test']);
    });

    it('colours the largest families first and keeps lone services grey', () => {
        const families = serviceFamilies(['test-unit', 'db', 'smoke-amd64', 'build', 'smoke', 'test', 'build-arm', 'smoke-windows']);
        expect(families.map(family => [family.name, family.members, family.color])).toEqual([
            ['smoke', ['smoke', 'smoke-amd64', 'smoke-windows'], PART_ROLES.product.color],
            // Two families of two: in name order.
            ['build', ['build', 'build-arm'], PART_ROLES.tests.color],
            ['test', ['test', 'test-unit'], PART_ROLES.tooling.color],
            [undefined, ['db'], OTHER_COLOR],
        ]);
    });

    it('greys every family after the third', () => {
        const families = serviceFamilies(['a-1', 'a-2', 'b-1', 'b-2', 'c-1', 'c-2', 'd-1', 'd-2']);
        expect(families.map(family => family.color)).toEqual([PART_ROLES.product.color, PART_ROLES.tests.color, PART_ROLES.tooling.color, OTHER_COLOR]);
        // No lone services: no unnamed family at the end.
        expect(families.every(family => family.name)).toBe(true);
    });
});
