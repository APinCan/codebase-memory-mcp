import { expect, it } from 'vitest';
import type { ArchitectureHotspot } from '../core/intelligence-provider';
import { CbmRpcProvider, withinProjectLimit } from './cbm-rpc-provider';
import { COLUMNS } from './cypher';
import { RpcIntelligenceClient } from './rpc-client';
import { FakeRpc, RECORDED_PROJECT, RECORDED_ROOT, listProjectsRoute, queryContains, rowsText } from '../test-support/rpc-recordings';

const own = (name: string): ArchitectureHotspot => ({ name, filePath: `src/${name}.c`, complexity: 10 });
const library = (name: string): ArchitectureHotspot => ({ name, filePath: 'src/foundation/mem_override_libc.c', fanIn: 3000 });

it('round 2, item 6: library functions do not take a place among the hotspots, and keep their rank for the checkbox', () => {
    const ranked = [library('strcmp'), own('a'), library('strlen'), own('b'), own('c'), library('memset')];
    // Two places: two of the project's own, with the library ones ranked among them kept where they are.
    expect(withinProjectLimit(ranked, 2).map(hotspot => hotspot.name)).toEqual(['strcmp', 'a', 'strlen', 'b']);
    expect(withinProjectLimit(ranked, 10).map(hotspot => hotspot.name)).toEqual(['strcmp', 'a', 'strlen', 'b', 'c', 'memset']);
});

it('remaining improvement 6: generated code does not take a place among the hotspots either', () => {
    const generated: ArchitectureHotspot = { name: 'ts_lex', filePath: 'tools/tree-sitter-arkts/src/parser.c', complexity: 900 };
    expect(withinProjectLimit([generated, own('a'), own('b'), own('c')], 2).map(hotspot => hotspot.name)).toEqual(['ts_lex', 'a', 'b']);
});

/** The columns of a hotspot reading: name, qualified name, file, line, the readings, then is_static. */
const HOTSPOT_COLUMNS = [...COLUMNS.hotspots];
const reading = (name: string, file: string, isStatic = false) =>
    [name, `${RECORDED_PROJECT}.${name}`, file, '"3"', '"1"', '"0"', '"0"', '"0"', '"0"', 'false', isStatic ? 'true' : '-'];

it('round 2, item 6: a hotspot the sweep did not reach is read by name, so its file says it is a library function', async () => {
    // The summary names strcmp without its file, and the sweep (its first rows of each label) only reached handle.
    const rpc = new FakeRpc([
        listProjectsRoute(),
        {
            tool: 'get_architecture',
            json: {
                project: RECORDED_PROJECT,
                hotspots: { cols: ['qn', 'fan_in'], rows: [[`${RECORDED_PROJECT}.strcmp`, 3000], [`${RECORDED_PROJECT}.handle`, 40]] },
            },
        },
        // Asked by name: only strcmp, the one the sweep missed.
        { tool: 'query_graph', when: queryContains('WHERE'), text: rowsText(HOTSPOT_COLUMNS, [reading('strcmp', 'src/libc.c')]) },
        { tool: 'query_graph', when: queryContains('MATCH (n:Function)'), text: rowsText(HOTSPOT_COLUMNS, [reading('handle', 'src/app.c')]) },
        { tool: 'query_graph', text: rowsText(['n.file_path'], []) },
    ]);
    const provider = new CbmRpcProvider(new RpcIntelligenceClient({ fetch: rpc.fetch }), { generation: 0 });

    const overview = await provider.architectureOverview(RECORDED_ROOT);

    const strcmp = overview.hotspots.find(hotspot => hotspot.name === 'strcmp');
    expect(strcmp).toMatchObject({ filePath: 'src/libc.c', fanIn: 3000 });
    const byName = rpc.callsTo('query_graph').map(call => String(call.args['query'])).filter(query => query.includes('WHERE'));
    expect(byName.join('\n')).toContain('strcmp');
    expect(byName.join('\n')).not.toContain('.handle"');
});

it('remaining improvement 9: with files in the summary, only C library names are read again', async () => {
    // A current server names each hotspot's file and label: handle needs no second read,
    // strcmp does, because only the index's is_static can say whether it is the library's.
    const rpc = new FakeRpc([
        listProjectsRoute(),
        {
            tool: 'get_architecture',
            json: {
                project: RECORDED_PROJECT,
                hotspots: { cols: ['qn', 'fan_in', 'file', 'label'], rows: [
                    [`${RECORDED_PROJECT}.strcmp`, 3000, 'src/libc.c', 'Function'],
                    [`${RECORDED_PROJECT}.handle`, 40, 'src/app.c', 'Function']] },
            },
        },
        { tool: 'query_graph', when: queryContains('WHERE'), text: rowsText(HOTSPOT_COLUMNS, [reading('strcmp', 'src/libc.c')]) },
        { tool: 'query_graph', when: queryContains('MATCH (n:Function)'), text: rowsText(HOTSPOT_COLUMNS, []) },
        { tool: 'query_graph', text: rowsText(['n.file_path'], []) },
    ]);
    const provider = new CbmRpcProvider(new RpcIntelligenceClient({ fetch: rpc.fetch }), { generation: 0 });

    const overview = await provider.architectureOverview(RECORDED_ROOT);

    expect(overview.hotspots.find(hotspot => hotspot.name === 'handle')).toMatchObject({ filePath: 'src/app.c', label: 'Function', fanIn: 40 });
    const byName = rpc.callsTo('query_graph').map(call => String(call.args['query'])).filter(query => query.includes('WHERE'));
    expect(byName.join('\n')).toContain('strcmp');
    expect(byName.join('\n')).not.toContain('handle');
});

it('remaining improvement 8: a static function with a C library name is the project\'s own, not the library', () => {
    const helper: ArchitectureHotspot = { name: 'link', filePath: 'src/fs/links.c', label: 'Function', isStatic: true, complexity: 10 };
    const override: ArchitectureHotspot = { name: 'link', filePath: 'src/foundation/mem_override_libc.c', label: 'Function', complexity: 10 };
    // The static helper takes a place; the global override is passed over like any library function.
    expect(withinProjectLimit([override, helper, own('a')], 1).map(hotspot => hotspot.filePath)).toEqual(['src/foundation/mem_override_libc.c', 'src/fs/links.c']);
});
