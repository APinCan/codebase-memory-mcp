import { expect, it } from 'vitest';
import { isGeneratedFile } from './generated-code';

it('remaining improvement 6: knows generated code by its folder and by the names generators give their files', () => {
    for (const path of [
        'tools/tree-sitter-arkts/src/parser.c',           // tree-sitter
        'internal/cbm/lsp/generated/go_stdlib_data.c',    // a generated/ folder
        'web/src/__generated__/schema.ts',
        'api/v1/user.pb.go', 'proto/user.pb.cc', 'proto/user_pb2.py', 'proto/user_pb2_grpc.py',
        'pkg/apis/v1/zz_generated.deepcopy.go', 'client/mock_generated.go', 'client/api.gen.go',
        'src/schema.generated.ts', 'lib/user.g.dart', 'lib/user.freezed.dart', 'Forms/Main.Designer.cs',
        'grammar/lex.yy.c', 'grammar/calc.tab.c',
    ]) {
        expect(isGeneratedFile(path), path).toBe(true);
    }
});

it('remaining improvement 6: keeps code written by hand, also next to generated code', () => {
    for (const path of [
        'tools/tree-sitter-arkts/src/scanner.c',          // the hand-written part of a grammar
        'src/parser.c', 'internal/cbm/lsp/ts_lsp.c', 'src/generator.ts', 'src/codegen/emit.c', 'docs/generated-code.md',
    ]) {
        expect(isGeneratedFile(path), path).toBe(false);
    }
    expect(isGeneratedFile(undefined)).toBe(false);
});
