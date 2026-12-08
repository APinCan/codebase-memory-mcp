/*
 * Review of K42: the line of the service map that got the shared Refresh
 * control still carried "Fit map" as text in the TSX. Visible words live in
 * architecture/strings.ts.
 *
 * Round 2, item 5: the tabs called the same button "Fit map", "Fit view" and "Fit".
 * Now every tab draws it through the shared heading (ArchitectureHeading.tsx),
 * which takes its name from the strings.
 */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { architectureText } from './strings';

const read = (file: string) => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');

it('K42: "Fit map" comes from the strings of Architecture, and every tab shows it through the shared heading', () => {
    expect(architectureText.fitMap).toBe('Fit map');
    expect(read('ArchitectureHeading.tsx')).toContain('{text.fitMap}');
    for (const file of ['ContainerMap.tsx', 'SpatialArchitecture.tsx', 'SystemArchitecture.tsx', 'BehaviorJourney.tsx']) {
        const source = read(file);
        // No tab names the button itself: not "Fit map", nor the older "Fit view" and "Fit".
        expect(source, file).not.toMatch(/>\s*Fit( map| view)?\s*</);
        expect(source, file).toContain('<ArchitectureHeading');
    }
});
