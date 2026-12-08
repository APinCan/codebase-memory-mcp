/**
 * Library functions: the language's standard library, which a project calls but does not change
 * (round 2, item 6). Hotspots and Behavior hide them by default, and a checkbox shows them again:
 * "len" or "strcmp" are called from everywhere, so they top any "most referenced" ranking and
 * fill the first page of calls, while telling nothing about the project itself.
 */

/** Every <math.h> and <complex.h> function also comes as name + "f" (float) and name + "l" (long double). */
const withFloatVariants = (names: string): string =>
    names.split(/\s+/).flatMap(name => [name, `${name}f`, `${name}l`]).join(' ');

/**
 * The C standard library (C17 and C23) and POSIX, by the header that declares each function,
 * plus the common glibc, BSD and Windows CRT additions.
 *
 * A library function the project does not define never reaches the map: the indexer draws no call
 * to it (getenv, snprintf). This list matters when the project defines one itself, which in C
 * replaces the library function for every caller: src/foundation/mem_override_libc.c of
 * codebase-memory-mcp defines strcmp, fopen and read, so every call to them lands there.
 *
 * Left out on purpose: names projects often give their own helpers, which compile without the
 * library (index, rindex, basename, dirname, err, warn, and the Bessel functions j0 to yn).
 */
const C_LIBRARY_BY_HEADER: Record<string, string> = {
    // The C standard library
    'assert.h, setjmp.h, signal.h': '__assert_fail setjmp longjmp signal raise',
    'ctype.h': 'isalnum isalpha isblank iscntrl isdigit isgraph islower isprint ispunct isspace isupper isxdigit tolower toupper isascii toascii',
    'fenv.h': 'feclearexcept fegetexceptflag feraiseexcept fesetexceptflag fetestexcept fegetround fesetround fegetenv feholdexcept fesetenv feupdateenv',
    'inttypes.h': 'imaxabs imaxdiv strtoimax strtoumax wcstoimax wcstoumax',
    'locale.h': 'setlocale localeconv newlocale freelocale uselocale duplocale',
    'math.h': withFloatVariants('acos asin atan atan2 cos sin tan acosh asinh atanh cosh sinh tanh exp exp2 expm1 frexp ilogb ldexp log log10 log1p log2 logb modf scalbn scalbln cbrt fabs hypot pow sqrt erf erfc lgamma tgamma ceil floor nearbyint rint lrint llrint round lround llround trunc fmod remainder remquo copysign nan nextafter nexttoward fdim fmax fmin fma'),
    'complex.h': withFloatVariants('cabs cacos cacosh carg casin casinh catan catanh ccos ccosh cexp cimag clog conj cpow cproj creal csin csinh csqrt ctan ctanh'),
    'stdatomic.h': 'atomic_thread_fence atomic_signal_fence atomic_flag_test_and_set atomic_flag_test_and_set_explicit atomic_flag_clear atomic_flag_clear_explicit atomic_init atomic_is_lock_free atomic_load atomic_load_explicit atomic_store atomic_store_explicit atomic_exchange atomic_exchange_explicit atomic_compare_exchange_strong atomic_compare_exchange_strong_explicit atomic_compare_exchange_weak atomic_compare_exchange_weak_explicit atomic_fetch_add atomic_fetch_add_explicit atomic_fetch_sub atomic_fetch_sub_explicit atomic_fetch_or atomic_fetch_or_explicit atomic_fetch_xor atomic_fetch_xor_explicit atomic_fetch_and atomic_fetch_and_explicit',
    'stdio.h': 'remove rename renameat tmpfile tmpnam tempnam fclose fflush fopen freopen fdopen fileno popen pclose setbuf setvbuf fprintf fscanf printf scanf snprintf sprintf sscanf vfprintf vfscanf vprintf vscanf vsnprintf vsprintf vsscanf dprintf vdprintf asprintf vasprintf fgetc fgets fputc fputs getc getchar gets putc putchar puts ungetc getline getdelim fread fwrite fgetpos fseek fsetpos ftell fseeko ftello rewind clearerr feof ferror perror fmemopen open_memstream ctermid flockfile funlockfile ftrylockfile getc_unlocked getchar_unlocked putc_unlocked putchar_unlocked',
    'stdlib.h': 'atof atoi atol atoll strtod strtof strtold strtol strtoll strtoul strtoull rand srand rand_r random srandom initstate setstate drand48 erand48 lrand48 nrand48 mrand48 jrand48 srand48 seed48 lcong48 arc4random arc4random_buf arc4random_uniform aligned_alloc calloc free malloc realloc reallocarray posix_memalign abort atexit at_quick_exit exit _Exit quick_exit getenv secure_getenv setenv unsetenv putenv system bsearch qsort qsort_r abs labs llabs div ldiv lldiv mblen mbtowc wctomb mbstowcs wcstombs mkstemp mkostemp mkdtemp realpath getsubopt grantpt posix_openpt ptsname unlockpt a64l l64a',
    'string.h, strings.h': 'memcpy memmove memset memcmp memchr memccpy memset_explicit strlen strnlen strcpy strncpy strcat strncat strcmp strncmp strcoll strxfrm strchr strrchr strstr strspn strcspn strpbrk strtok strtok_r strdup strndup strerror strerror_r strsignal stpcpy stpncpy strcasecmp strncasecmp ffs bcmp bcopy bzero explicit_bzero strlcpy strlcat strcasestr strsep strchrnul memmem memrchr rawmemchr mempcpy',
    'threads.h': 'thrd_create thrd_join thrd_detach thrd_exit thrd_current thrd_equal thrd_sleep thrd_yield mtx_init mtx_lock mtx_timedlock mtx_trylock mtx_unlock mtx_destroy cnd_init cnd_signal cnd_broadcast cnd_wait cnd_timedwait cnd_destroy tss_create tss_get tss_set tss_delete call_once',
    'time.h': 'clock difftime mktime time timespec_get asctime ctime gmtime localtime strftime clock_gettime clock_settime clock_getres nanosleep gmtime_r localtime_r asctime_r ctime_r strptime tzset timegm timer_create timer_delete timer_settime timer_gettime',
    'uchar.h, wchar.h, wctype.h': 'mbrtoc8 c8rtomb mbrtoc16 c16rtomb mbrtoc32 c32rtomb fwprintf fwscanf swprintf swscanf vfwprintf vfwscanf vswprintf vswscanf vwprintf vwscanf wprintf wscanf fgetwc fgetws fputwc fputws fwide getwc getwchar putwc putwchar ungetwc wcstod wcstof wcstold wcstol wcstoll wcstoul wcstoull wcscpy wcsncpy wmemcpy wmemmove wcscat wcsncat wcscmp wcscoll wcsncmp wcsxfrm wmemcmp wcschr wcscspn wcspbrk wcsrchr wcsspn wcsstr wcstok wmemchr wcslen wcsnlen wmemset wcsftime wcsdup wcscasecmp wcsncasecmp wcwidth wcswidth btowc wctob mbsinit mbrlen mbrtowc wcrtomb mbsrtowcs wcsrtombs iswalnum iswalpha iswblank iswcntrl iswdigit iswgraph iswlower iswprint iswpunct iswspace iswupper iswxdigit iswctype wctype towlower towupper towctrans wctrans',
    // POSIX
    'unistd.h, fcntl.h': 'access faccessat alarm chdir fchdir chown fchown lchown fchownat close confstr dup dup2 dup3 execl execle execlp execv execve execvp _exit fdatasync fsync fork fpathconf pathconf ftruncate truncate getcwd getegid geteuid getgid getgroups gethostname getlogin getopt getopt_long getpgid getpgrp getpid getppid getsid getuid getentropy isatty link linkat lseek nice pause pipe pipe2 pread pwrite read readlink readlinkat rmdir setgid setpgid setsid setuid sleep usleep symlink symlinkat sync sysconf tcgetpgrp tcsetpgrp ttyname unlink unlinkat write open openat creat fcntl posix_fadvise posix_fallocate',
    'sys/stat.h, dirent.h, ftw.h, glob.h, fnmatch.h': 'stat fstat lstat fstatat chmod fchmod fchmodat mkdir mkdirat mkfifo mkfifoat mknod mknodat umask utimensat futimens opendir fdopendir readdir readdir_r closedir rewinddir seekdir telldir scandir alphasort dirfd ftw nftw glob globfree fnmatch',
    'sys/mman.h, sys/wait.h, spawn.h, dlfcn.h': 'mmap munmap mprotect msync madvise posix_madvise mlock munlock mlockall munlockall shm_open shm_unlink wait waitpid waitid posix_spawn posix_spawnp posix_spawn_file_actions_init posix_spawn_file_actions_destroy posix_spawn_file_actions_addopen posix_spawn_file_actions_addclose posix_spawn_file_actions_adddup2 posix_spawnattr_init posix_spawnattr_destroy posix_spawnattr_setflags posix_spawnattr_setsigmask dlopen dlsym dlclose dlerror',
    'pthread.h': 'pthread_create pthread_join pthread_detach pthread_exit pthread_self pthread_equal pthread_once pthread_cancel pthread_kill pthread_sigmask pthread_atfork pthread_setcancelstate pthread_testcancel pthread_setname_np pthread_getname_np pthread_attr_init pthread_attr_destroy pthread_attr_setstacksize pthread_attr_getstacksize pthread_attr_setdetachstate pthread_mutex_init pthread_mutex_destroy pthread_mutex_lock pthread_mutex_trylock pthread_mutex_timedlock pthread_mutex_unlock pthread_mutexattr_init pthread_mutexattr_destroy pthread_mutexattr_settype pthread_cond_init pthread_cond_destroy pthread_cond_wait pthread_cond_timedwait pthread_cond_signal pthread_cond_broadcast pthread_condattr_init pthread_condattr_destroy pthread_condattr_setclock pthread_rwlock_init pthread_rwlock_destroy pthread_rwlock_rdlock pthread_rwlock_wrlock pthread_rwlock_tryrdlock pthread_rwlock_trywrlock pthread_rwlock_unlock pthread_key_create pthread_key_delete pthread_getspecific pthread_setspecific pthread_spin_init pthread_spin_destroy pthread_spin_lock pthread_spin_trylock pthread_spin_unlock pthread_barrier_init pthread_barrier_destroy pthread_barrier_wait',
    'signal.h (POSIX), sched.h, semaphore.h': 'kill killpg sigaction sigemptyset sigfillset sigaddset sigdelset sigismember sigprocmask sigpending sigsuspend sigwait sigaltstack sigsetjmp siglongjmp sched_yield sched_getaffinity sched_setaffinity sem_init sem_destroy sem_open sem_close sem_unlink sem_wait sem_trywait sem_timedwait sem_post sem_getvalue',
    'sockets, netdb.h, arpa/inet.h, poll.h': 'socket socketpair bind listen accept accept4 connect send sendto sendmsg recv recvfrom recvmsg shutdown getsockopt setsockopt getsockname getpeername getaddrinfo freeaddrinfo gai_strerror getnameinfo gethostbyname gethostbyaddr inet_pton inet_ntop inet_addr inet_ntoa htons htonl ntohs ntohl poll select pselect epoll_create epoll_create1 epoll_ctl epoll_wait kqueue kevent',
    'other POSIX headers': 'gettimeofday getrusage getrlimit setrlimit uname getpwnam getpwuid getpwnam_r getpwuid_r getgrnam getgrgid tcgetattr tcsetattr cfmakeraw cfsetispeed cfsetospeed ioctl regcomp regexec regfree regerror openlog syslog closelog iconv iconv_open iconv_close',
    // glibc large-file variants and the Windows C runtime
    'large files (...64)': 'fopen64 freopen64 tmpfile64 fseeko64 ftello64 open64 openat64 creat64 lseek64 pread64 pwrite64 ftruncate64 truncate64 stat64 fstat64 lstat64 readdir64 mmap64',
    'Windows CRT': '_wfopen _wopen _open _close _read _write _lseek _stat _wstat _fstat _access _mkdir _rmdir _getcwd _unlink _fileno _fdopen _isatty _strdup _stricmp _strnicmp _snprintf _vsnprintf _fseeki64 _ftelli64 _beginthreadex _endthreadex fopen_s strcpy_s strncpy_s strcat_s sprintf_s memcpy_s memmove_s',
};

/** The names above as one set, for the lookup below. */
const C_LIBRARY_NAMES = new Set(Object.values(C_LIBRARY_BY_HEADER).flatMap(names => names.split(/\s+/)).filter(name => name.length > 0));

/** C and C++ sources and headers: where a function with a C library name is the library. */
const C_SOURCE = /\.(c|h|cc|cpp|cxx|hh|hpp|hxx|m|mm)$/i;

/**
 * True for a function of the standard library:
 *  - one the indexer made up a file for, because the real one is not in the project:
 *    "<python-builtins>" (len, print, list.append) or "<kotlin-builtins>";
 *  - a C or C++ function named like a C library function (strcmp, sqrtf, pthread_create). Callers
 *    call the library by that name; a project definition of it only stands in for the library.
 * A method (label "Method") is never the C library, even with such a name: File::open or
 * Socket::connect in C++ belong to the project. Nor is a `static` function (isStatic, from
 * the index): it is visible in its own file only, so a static link() is the project's own
 * helper; a global one replaces the library's for the whole program.
 * Without a file the name alone decides nothing: a project may have its own "free" in Python.
 */
export function isLibraryFunction(name: string, filePath?: string, label?: string, isStatic?: boolean): boolean {
    if (!filePath) return false;
    if (filePath.startsWith('<')) return true;
    if (label === 'Method' || isStatic || !C_SOURCE.test(filePath)) return false;
    return C_LIBRARY_NAMES.has(name);
}
