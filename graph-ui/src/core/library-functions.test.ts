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

it('round 2, item 6: knows the whole C standard library and POSIX, not only the common string calls', () => {
    // <math.h> with its float and long double forms, sockets, threads and the glibc ...64 forms.
    for (const name of ['sqrt', 'sqrtf', 'powl', 'connect', 'getaddrinfo', 'thrd_create', 'pthread_rwlock_rdlock', 'fopen64', 'wcslen', '_wfopen']) {
        expect(isLibraryFunction(name, 'src/platform.c'), name).toBe(true);
    }
    // Names projects give their own helpers stay theirs: they are left out of the list on purpose.
    // Also a project's own "pthread_..." function: only the names pthread.h declares are the library.
    for (const name of ['basename', 'dirname', 'index', 'warn', 'path_join', 'pthread_worker']) {
        expect(isLibraryFunction(name, 'src/util.c'), name).toBe(false);
    }
});

it('round 2, item 6: a C++ method with a library name belongs to the project', () => {
    // File::open or Socket::connect: the index labels them "Method", a C function "Function".
    expect(isLibraryFunction('connect', 'src/net/socket.cpp', 'Method')).toBe(false);
    expect(isLibraryFunction('open', 'src/io/file.hpp', 'Method')).toBe(false);
    expect(isLibraryFunction('connect', 'src/net/socket.c', 'Function')).toBe(true);
    // Made-up built-in files stay the library whatever the label: Python's list.append is a Method.
    expect(isLibraryFunction('append', '<python-builtins>', 'Method')).toBe(true);
});

it('remaining improvement 8: a static C function with a library name is the project\'s own helper', () => {
    // static: visible in its own file only, so it cannot be the library's link().
    expect(isLibraryFunction('link', 'src/fs/links.c', 'Function', true)).toBe(false);
    // global: it replaces the library's for the whole program, like the overrides in mem_override_libc.c.
    expect(isLibraryFunction('link', 'src/fs/links.c', 'Function', false)).toBe(true);
    expect(isLibraryFunction('link', 'src/fs/links.c', 'Function')).toBe(true);
});
