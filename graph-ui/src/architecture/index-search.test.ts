import { describe, expect, it } from 'vitest';
import { indexHits } from './index-search';

describe('the filter asked of the whole index', () => {
    it('keeps only symbols the map can open: a function, method or type with a qualified name and a file', () => {
        expect(indexHits([
            { name: 'serve', qualified_name: 'p.serve', label: 'Function', file_path: 'src/server.c', start_line: 4 },
            { name: 'README', qualified_name: 'p.README', label: 'Document', file_path: 'README.md' },
            { name: 'count', qualified_name: 'p.count', label: 'Variable', file_path: 'src/server.c' },
            { name: 'Store', qualified_name: 'p.Store', label: 'Struct' },
            { name: 'Store', qualified_name: 'p.Store', label: 'Struct', file_path: 'src/store.h' },
        ])).toEqual([
            { name: 'serve', qualifiedName: 'p.serve', label: 'Function', filePath: 'src/server.c', line: 4 },
            { name: 'Store', qualifiedName: 'p.Store', label: 'Struct', filePath: 'src/store.h', line: undefined },
        ]);
    });
});
