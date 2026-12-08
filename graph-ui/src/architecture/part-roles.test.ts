import { describe, expect, it } from 'vitest';
import type { GraphData, GraphNode } from '../galaxy/types';
import { buildSemanticGraph } from './semantic-graph';
import { collectSourceMetrics } from './source-metrics';
import { nodeRole, partRole } from './part-roles';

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
    it('does not take a "test_" prefix alone as a test in C and C++', () => {
        // The test-impact feature is product code, header included.
        expect(partRole('src/mcp/test_impact.c', 'C')).toBe('product');
        expect(partRole('src/mcp/test_impact_policy.h', 'C / C++')).toBe('product');
        // A test folder or a trailing test word still marks a C test.
        expect(partRole('tests/test_watcher.c', 'C')).toBe('tests');
        expect(partRole('src/net/parser_test.c', 'C')).toBe('tests');
        expect(partRole('src/net/socket_unittest.cc', 'C++')).toBe('tests');
        // pytest collects test_*.py wherever it sits: there the prefix does mean a test.
        expect(partRole('src/pkg/test_utils.py', 'Python')).toBe('tests');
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
    it('lets the code decide when data files outweigh it, as in a front end with a big lock file', () => {
        const module = (id: number, path: string, lines: number): GraphNode => ({ id, label: 'Module', name: path, file_path: path, start_line: 1, end_line: lines, x: 0, y: 0, z: 0, size: 1, color: '' });
        const graph: GraphData = { nodes: [module(1, 'web/package-lock.json', 9000), module(2, 'web/src/app.ts', 400)], edges: [], total_nodes: 2 };
        const area = buildSemanticGraph(graph, { view: 'overview' }).nodes.find(node => node.id === 'area:web')!;
        expect(nodeRole(area, collectSourceMetrics(graph))).toBe('product');
    });
    it('puts installer packaging under build & tooling, but keeps a Go pkg/ of product code', () => {
        expect(partRole('pkg/npm', 'JavaScript')).toBe('tooling');
        expect(partRole('pkg/pypi/src/cli.py', 'Python')).toBe('tooling');
        expect(partRole('pkg/npm/test', 'JavaScript')).toBe('tests');
        const module = (id: number, path: string): GraphNode => ({ id, label: 'Module', name: path, file_path: path, start_line: 1, end_line: 50, x: 0, y: 0, z: 0, size: 1, color: '' });
        const areaRole = (paths: string[], area: string) => {
            const graph: GraphData = { nodes: paths.map((path, index) => module(index + 1, path)), edges: [], total_nodes: paths.length };
            return nodeRole(buildSemanticGraph(graph, { view: 'overview' }).nodes.find(node => node.id === `area:${area}`)!, collectSourceMetrics(graph));
        };
        // pkg/ of this repository: most files package the product for npm, PyPI and Homebrew.
        expect(areaRole(['pkg/npm/bin.js', 'pkg/npm/install.js', 'pkg/pypi/src/cli.py', 'pkg/homebrew/Formula/cbm.rb', 'pkg/go/main.go'], 'pkg')).toBe('tooling');
        // A Go project's pkg/: product code.
        expect(areaRole(['pkg/server/server.go', 'pkg/store/store.go', 'pkg/api/api.go'], 'pkg')).toBe('product');
    });
});
