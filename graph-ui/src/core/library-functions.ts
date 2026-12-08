/**
 * Library functions: the language's standard library, which a project calls but does not change
 * (round 2, item 6). Hotspots and Behavior hide them by default, and a checkbox shows them again:
 * "len" or "strcmp" are called from everywhere, so they top any "most referenced" ranking and
 * fill the first page of calls, while telling nothing about the project itself.
 */

/** The C standard library and the common POSIX calls, by name. */
const C_LIBRARY_NAMES = new Set([
    // <string.h>
    'memcpy', 'memmove', 'memset', 'memcmp', 'memchr', 'strlen', 'strnlen', 'strcmp', 'strncmp', 'strcasecmp', 'strncasecmp',
    'strcpy', 'strncpy', 'strcat', 'strncat', 'strchr', 'strrchr', 'strstr', 'strdup', 'strndup', 'strtok', 'strtok_r',
    'strspn', 'strcspn', 'strpbrk', 'strerror', 'strcoll', 'strxfrm',
    // <stdlib.h>
    'malloc', 'calloc', 'realloc', 'free', 'aligned_alloc', 'abort', 'exit', 'atexit', 'getenv', 'setenv', 'unsetenv',
    'qsort', 'bsearch', 'abs', 'labs', 'llabs', 'atoi', 'atol', 'atoll', 'strtol', 'strtoll', 'strtoul', 'strtoull',
    'strtod', 'strtof', 'rand', 'srand', 'system',
    // <stdio.h>
    'printf', 'fprintf', 'sprintf', 'snprintf', 'vprintf', 'vfprintf', 'vsprintf', 'vsnprintf', 'scanf', 'sscanf', 'fscanf',
    'puts', 'fputs', 'fputc', 'putc', 'putchar', 'getc', 'getchar', 'fgetc', 'fgets', 'fopen', 'fclose', 'fread', 'fwrite',
    'fflush', 'fseek', 'ftell', 'rewind', 'feof', 'ferror', 'perror', 'remove', 'rename', 'setvbuf',
    // <ctype.h> and <time.h>
    'isalpha', 'isdigit', 'isalnum', 'isspace', 'isupper', 'islower', 'isxdigit', 'ispunct', 'isprint', 'tolower', 'toupper',
    'time', 'clock', 'difftime', 'mktime', 'localtime', 'gmtime', 'strftime',
    // POSIX files, directories and threads
    'open', 'close', 'read', 'write', 'pread', 'pwrite', 'lseek', 'stat', 'fstat', 'lstat', 'access', 'unlink', 'mkdir',
    'rmdir', 'opendir', 'readdir', 'closedir', 'getcwd', 'chdir',
    'pthread_create', 'pthread_join', 'pthread_mutex_lock', 'pthread_mutex_unlock', 'pthread_mutex_init', 'pthread_mutex_destroy',
]);

/** C and C++ sources and headers: where a function with a C library name is the library. */
const C_SOURCE = /\.(c|h|cc|cpp|cxx|hh|hpp|hxx|m|mm)$/i;

/**
 * True for a function of the standard library:
 *  - one the indexer made up a file for, because the real one is not in the project:
 *    "<python-builtins>" (len, print, list.append) or "<kotlin-builtins>";
 *  - a C or C++ function named like a C library function (strcmp, memcpy). Callers call the
 *    library by that name; a project definition of it only stands in for the library, such as
 *    the counting wrappers in src/foundation/mem_override_libc.c of codebase-memory-mcp.
 * Without a file the name alone decides nothing: a project may have its own "free" in Python.
 */
export function isLibraryFunction(name: string, filePath?: string): boolean {
    if (!filePath) return false;
    if (filePath.startsWith('<')) return true;
    return C_SOURCE.test(filePath) && C_LIBRARY_NAMES.has(name);
}
