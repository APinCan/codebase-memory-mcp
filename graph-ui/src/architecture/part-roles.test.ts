import { describe, expect, it } from 'vitest';
import { partRole } from './part-roles';

describe('part roles: similar parts share a colour', () => {
    it('reads test folders and test files from their names, whatever the language', () => {
        expect(partRole('tests', 'C')).toBe('tests');
        expect(partRole('test-infrastructure', 'Shell')).toBe('tests');
        expect(partRole('tests/test_ui.c', 'C')).toBe('tests');
        expect(partRole('graph-ui/src/architecture/semantic-graph.test.ts', 'TypeScript')).toBe('tests');
        // "test" inside a longer word is not a test.
        expect(partRole('src/foundation/latest.c', 'C')).toBe('product');
        expect(partRole('src/testing.c', 'C')).toBe('product');
    });
    it('puts scripts, tools and CI under build & tooling', () => {
        expect(partRole('scripts', 'Python')).toBe('tooling');
        expect(partRole('tools', 'C')).toBe('tooling');
        expect(partRole('.github', 'YAML')).toBe('tooling');
        // A file named like a folder ("tools.c") is not the tools folder.
        expect(partRole('src/cli/tools.c', 'C')).toBe('product');
    });
    it('falls back to the main file type when the name says nothing', () => {
        expect(partRole('src/store', 'C')).toBe('product');
        expect(partRole('graph-ui', 'TypeScript')).toBe('product');
        expect(partRole('pkg', 'JSON')).toBe('tooling');
        expect(partRole('docs', 'Markdown')).toBe('other');
        expect(partRole('notes', 'Markdown')).toBe('other');
        expect(partRole('assets', 'Unknown')).toBe('other');
        expect(partRole('assets')).toBe('other');
    });
});
