/**
 * Generated code: files a tool wrote, which nobody edits by hand (remaining improvement 6).
 * Hotspots hides them by default, and a checkbox shows them again: a tree-sitter parser.c holds
 * functions of thousands of lines that every parse runs through, so they top the hotspot ranking
 * while there is nothing in them to review or change.
 *
 * Decided by the file path alone, because the index keeps no "generated" mark: the
 * "@generated" or "DO NOT EDIT" comment at the top of such a file never reaches the graph.
 */

/** A folder whose name says that a tool wrote what is inside (internal/cbm/lsp/generated/). */
const GENERATED_FOLDER = /(^|\/)(generated|__generated__|auto-generated)\//i;

/**
 * File names that code generators give their output. The protobuf and Go names are the ones the
 * indexer itself treats as generated (src/pipeline/pass_parallel.c); the others are common
 * generators of other languages.
 */
const GENERATED_NAMES = [
    // tree-sitter: the parser of a grammar folder, tree-sitter-<language>/src/parser.c (scanner.c is written by hand)
    /(^|\/)tree-sitter-[^/]+\/src\/parser\.c$/,
    // Protocol buffers and gRPC
    /\.pb\.go$/, /\.pb\.(cc|h)$/, /\.pb-c\.(c|h)$/, /_pb2(_grpc)?\.pyi?$/,
    // Go: Kubernetes deepcopy, go generate
    /(^|\/)zz_generated[^/]*\.go$/, /_generated\.go$/, /\.gen\.go$/,
    // Any language: name.generated.ext, name_generated.ext
    /[._]generated\.[a-z]+$/i,
    // Dart (build_runner, freezed) and C# (designer, source generators)
    /\.g\.dart$/, /\.freezed\.dart$/, /\.designer\.cs$/i, /\.g\.cs$/,
    // lex and yacc/bison
    /(^|\/)lex\.yy\.c$/, /\.tab\.(c|h|cc|hh)$/,
];

/** True when the file was written by a code generator. Without a file nothing is decided. */
export function isGeneratedFile(filePath?: string): boolean {
    if (!filePath) return false;
    return GENERATED_FOLDER.test(filePath) || GENERATED_NAMES.some(pattern => pattern.test(filePath));
}
