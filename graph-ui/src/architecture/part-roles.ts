/**
 * What a part of the repository is for, so that similar parts share one colour on the map.
 *
 * There are three coloured groups and a grey one. Three is the most a 3D map can carry:
 * any two bricks may stand side by side there, and only these three hues stay apart for
 * every pair, colour-blind viewers included (checked with the dataviz palette validator
 * against the scene background). Every brick also carries its name, so the colour
 * groups the parts and never has to identify one on its own.
 */
import type { SemanticNode } from './semantic-graph';
import { measureSourceNode, sourceLanguage, type SourceCatalog } from './source-metrics';

export type PartRole = 'product' | 'tests' | 'tooling' | 'other';

export const PART_ROLES: Record<PartRole, { label: string; color: string }> = {
    product: { label: 'Product code', color: '#338ced' },
    tests: { label: 'Tests', color: '#e76624' },
    tooling: { label: 'Build & tooling', color: '#00a888' },
    other: { label: 'Docs & other', color: '#8e9b95' },
};

/** Legend order: the group most of a repository falls into first. */
export const ROLE_ORDER: PartRole[] = ['product', 'tests', 'tooling', 'other'];

// Names say the most. "tests", "test_ui.py", "a.test.ts", "test-infrastructure" are tests;
// "latest.c" or "testing.c" are not (the word must stand between separators).
const TEST_PATH = /(^|[/._-])(tests?|specs?|__tests__|testdata|fixtures?|e2e)([/._-]|$)/i;
// C and C++ have no test runner that collects files by a "test_" prefix, so there the prefix
// names a feature as often as a test: src/mcp/test_impact.c is product code. A C file is a
// test when a folder on its path says so (tests/test_ui.c) or its name ends with the word
// (parser_test.c, net_unittest.cc), never by the prefix alone.
const C_FAMILY_FILE = /\.(c|cc|cpp|cxx|h|hh|hpp|hxx|m|mm)$/i;
const C_TEST_NAME = /[._-](tests?|specs?|unittests?)\.[^./]+$/i;
const TOOLING_PATH = /(^|\/)(scripts?|tools?|\.github|\.gitlab|\.circleci|ci|deploy|docker|packaging)(\/|$)/i;
const DOCS_PATH = /(^|\/)(docs?|documentation)(\/|$)/i;
// A folder named after an installer or package registry packages the product for it:
// pkg/npm, pkg/homebrew, packaging/winget. Build & tooling, whatever language is inside.
const INSTALLER_PATH = /(^|\/)(npm|pypi|homebrew|chocolatey|scoop|winget|aur|snap|flatpak|debian|rpm|nix|nuget|conda|msi|appimage)(\/|$)/i;
// Without a telling name, the main file type decides.
const TOOLING_TYPES = new Set(['Shell', 'PowerShell', 'YAML', 'TOML', 'JSON', 'Makefile', 'Dockerfile', 'CMake']);
const DOC_TYPES = new Set(['Markdown', 'MDX', 'Text']);
const DATA_TYPES = new Set([...DOC_TYPES, 'JSON', 'YAML', 'TOML', 'XML', 'Unknown']);

/**
 * The role of a folder or file.
 * @param path  the folder or file path, e.g. "src/store" or "tests/test_ui.c"
 * @param mainLanguage  its most common file type by lines (from source-metrics), if known
 */
export function partRole(path: string, mainLanguage?: string): PartRole {
    if (isTestPath(path)) return 'tests';
    if (TOOLING_PATH.test(path) || INSTALLER_PATH.test(path)) return 'tooling';
    if (DOCS_PATH.test(path)) return 'other';
    if (!mainLanguage || mainLanguage === 'Unknown' || DOC_TYPES.has(mainLanguage)) return 'other';
    if (TOOLING_TYPES.has(mainLanguage)) return 'tooling';
    return 'product';
}

/** True when a folder or file path names tests (see TEST_PATH and the C rule above it). */
function isTestPath(path: string): boolean {
    if (!C_FAMILY_FILE.test(path)) return TEST_PATH.test(path);
    const folder = path.slice(0, path.lastIndexOf('/') + 1); // "tests/" keeps its separator
    return TEST_PATH.test(folder) || C_TEST_NAME.test(path);
}

/** The role of a folder or file brick on the map; other parts (symbols, routes) have none. */
export function nodeRole(node: SemanticNode, catalog?: SourceCatalog): PartRole | undefined {
    // A caller or callee box beside a hotspot (hotspot-calls.ts) takes the colour of its busiest file;
    // the box that gathers several quieter areas has no single role.
    const busiest = node.calls?.area ? node.calls.files[0]?.file : undefined;
    if (busiest) return partRole(busiest, sourceLanguage(busiest));
    const path = node.kind === 'area' ? node.areaPath : node.kind === 'file' ? node.filePath : undefined;
    if (!path) return undefined;
    // A folder whose name says nothing (pkg/) but whose files mostly package the product for installers.
    if (node.kind === 'area' && catalog && !isTestPath(path) && mostlyInstallers(path, catalog)) return 'tooling';
    // Data and prose files (lock files, fixtures, docs) often outweigh the code beside them, so
    // the largest code type decides when there is one: graph-ui is TypeScript, not its JSON.
    const languages = (catalog && measureSourceNode(node, catalog)?.languages) || [];
    const main = languages.find(language => !DATA_TYPES.has(language.name)) ?? languages[0];
    return partRole(path, main?.name ?? sourceLanguage(path));
}

/**
 * True when most files of a folder sit in installer folders (pkg/ holding npm/, pypi/ and
 * homebrew/): the folder packages the product. A Go "pkg/" of product code has the same
 * name, so the files inside decide, not the name.
 */
function mostlyInstallers(folder: string, catalog: SourceCatalog): boolean {
    const prefix = `${folder}/`;
    const inside = [...catalog.files.keys()].filter(file => file.startsWith(prefix));
    const packaging = inside.filter(file => INSTALLER_PATH.test(file.slice(prefix.length)));
    return packaging.length * 2 > inside.length;
}
