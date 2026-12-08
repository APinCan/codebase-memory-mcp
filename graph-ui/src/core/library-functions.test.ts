import { expect, it } from 'vitest';
import { isLibraryFunction } from './library-functions';

it('round 2, item 6: names the standard library by the indexer\'s made-up files and by C library names in C sources', () => {
    // Python and Kotlin built-ins get a made-up file from the indexer.
    expect(isLibraryFunction('len', '<python-builtins>')).toBe(true);
    expect(isLibraryFunction('append', '<python-builtins>')).toBe(true);
    expect(isLibraryFunction('println', '<kotlin-builtins>')).toBe(true);
    // A C function named like the library is the library, also where the project defines a stand-in for it.
    expect(isLibraryFunction('strcmp', 'src/foundation/mem_override_libc.c')).toBe(true);
    expect(isLibraryFunction('memcpy', 'include/compat.h')).toBe(true);
    // The project's own functions stay, even with a library-like name in another language or without a file.
    expect(isLibraryFunction('cbm_mkdtemp', 'src/foundation/compat_fs.c')).toBe(false);
    expect(isLibraryFunction('free', 'scripts/pool.py')).toBe(false);
    expect(isLibraryFunction('strcmp')).toBe(false);
});
