"""Runs the part of the drawing reader that opens a stranger's PDF shut in: a process of its own with no keys, no network,
its own folder as the only place it can write, and limits on time and memory (tools/read_drawing.py starts it).

macOS: a sandbox-exec profile. Linux: seccomp (no sockets, no new programs, no looking into other processes) and Landlock
(files), both set by the process on itself before it touches the PDF. Memory is watched from outside, since macOS sets no limit
of its own. A system that offers neither runs with the limits only; `start` says which it got.
"""
import ctypes, os, platform, resource, struct, subprocess, sys, threading, time
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
GB = 1 << 30
MEMORY, CPU, FILE = int(os.environ.get('READER_GB', 6)) * GB, int(os.environ.get('READER_CPU', 1200)), GB // 2  # bytes in memory, seconds of work (a 12-floor set takes 2.3 GB and 40 s), bytes in one file


def readable():
    """What Python and the reader need to read: Python itself, its packages, these tools."""
    own = {Path(p).resolve() for p in (sys.prefix, sys.base_prefix, *(q for q in sys.path if q and 'site-packages' in q))}
    return [str(p) for p in {*own, TOOLS, TOOLS.parent / 'package.json'} if p.exists()]


def start(script, args, folder, extra=(), pass_fds=(), env=None):
    """Start `script` shut in, with `folder` as its only place to write. It must call confine() first of all."""
    cmd = [sys.executable, str(script), *map(str, args)]
    keep = {k: os.environ[k] for k in ('PATH', 'LANG', 'LC_ALL', 'TZ', 'READER_CPU', 'READER_GB') if k in os.environ}  # and nothing else: no keys, no addresses
    if sys.platform == 'darwin' and os.path.exists('/usr/bin/sandbox-exec'):
        q = lambda p: '"' + str(p).replace('\\', '\\\\').replace('"', '\\"') + '"'
        home, read = Path.home().resolve(), ' '.join(f'(subpath {q(p)})' for p in [*readable(), *extra, folder])
        profile = (f'(version 1)(allow default)(deny network*)(deny process-fork)(deny file-write*)'
                   f'(allow file-write* (subpath {q(folder)}) (literal "/dev/null"))'
                   f'(deny file-read-data (subpath {q(home)}))(allow file-read-data {read})')
        cmd = ['/usr/bin/sandbox-exec', '-p', profile, *cmd]
        keep['SHUT_IN'] = 'sandbox-exec'
    return subprocess.Popen(cmd, env={**keep, **(env or {})}, cwd=folder, stdin=subprocess.DEVNULL, pass_fds=pass_fds)


def confine(folder, extra=()):
    """Called inside, before the PDF is opened. There is no way back. Returns what holds it, in words."""
    resource.setrlimit(resource.RLIMIT_CPU, (CPU, CPU + 5))
    resource.setrlimit(resource.RLIMIT_FSIZE, (FILE, FILE))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    if not sys.platform.startswith('linux'):
        return os.environ.get('SHUT_IN') or 'limits only'
    resource.setrlimit(resource.RLIMIT_AS, (3 * MEMORY, 3 * MEMORY))  # addresses, not memory in use: only a sudden leap reaches it
    libc = ctypes.CDLL(None, use_errno=True)
    libc.syscall.restype = ctypes.c_long
    if libc.prctl(38, 1, 0, 0, 0):  # no new privileges, which both of the next need
        return 'limits only'
    held = [_files(libc, folder, [*readable(), *extra]), _calls(libc)]
    return ' and '.join(filter(None, held)) or 'limits only'


def _files(libc, folder, read):
    abi = libc.syscall(444, None, ctypes.c_size_t(0), 1)
    if abi < 1:
        return None
    every = (1 << {1: 13, 2: 14}.get(abi, 15)) - 1  # all that this kernel can refuse: run, write, read, list, make, remove, rename, cut short
    look, change = 0b1100, every & ~1  # read a file and list a folder; everything but running a program
    ruleset = libc.syscall(444, ctypes.byref(ctypes.c_uint64(every)), ctypes.c_size_t(8), 0)
    if ruleset < 0:
        return None
    system = ['/usr', '/lib', '/lib64', '/etc', '/dev/null', '/dev/urandom', '/opt/homebrew', '/nix/store']
    for path, may in [*((p, look) for p in (*system, *read)), (str(folder), change)]:
        try:
            fd = os.open(path, os.O_PATH | os.O_CLOEXEC)
        except OSError:
            continue
        if not os.path.isdir(path):
            may &= 0b110 | (1 << 14 if abi >= 3 else 0)  # a single file has no folder rights
        if libc.syscall(445, ruleset, 1, struct.pack('=Qi', may, fd), 0):
            raise OSError(ctypes.get_errno(), f'could not allow {path}')
        os.close(fd)
    if libc.syscall(446, ruleset, 0):
        raise OSError(ctypes.get_errno(), 'could not close off the files')
    os.close(ruleset)
    return 'Landlock'


def _calls(libc):
    """No sockets (io_uring makes them too), no new programs, no reading of another process's memory."""
    arch, calls = {'x86_64': (0xC000003E, [41, 59, 101, 310, 311, 322, 425]), 'aarch64': (0xC00000B7, [198, 221, 117, 270, 271, 281, 425])}.get(platform.machine(), (0, []))
    if not arch:
        return None
    op = lambda code, jt, jf, k: struct.pack('=HBBI', code, jt, jf, k)
    n = len(calls)
    code = [op(0x20, 0, 0, 4), op(0x15, 0, n + 3, arch), op(0x20, 0, 0, 0), op(0x35, n + 1, 0, 0x40000000),  # another numbering of the calls is refused whole
            *(op(0x15, n - i, 0, c) for i, c in enumerate(calls)), op(0x06, 0, 0, 0x7FFF0000), op(0x06, 0, 0, 0x00050000 | 1)]
    body = b''.join(code)
    buf = ctypes.create_string_buffer(body)
    prog = ctypes.create_string_buffer(struct.pack('@HP', len(code), ctypes.addressof(buf)))
    if libc.syscall({'x86_64': 317, 'aarch64': 277}[platform.machine()], 1, 1, prog):  # filter mode, on every thread
        return None
    return 'seccomp'


def _in_use(pid):
    try:
        if sys.platform.startswith('linux'):
            return int(Path(f'/proc/{pid}/statm').read_text().split()[1]) * os.sysconf('SC_PAGE_SIZE')
        return int(subprocess.run(['/bin/ps', '-o', 'rss=', '-p', str(pid)], capture_output=True, text=True).stdout or 0) * 1024
    except (OSError, ValueError, IndexError):
        return 0


def watch(child, limit=MEMORY):
    """Ends the child when it holds more memory than the limit. Returns a list that then says so."""
    said = []

    def look():
        while child.poll() is None:
            if _in_use(child.pid) > limit:
                said.append('memory')
                child.kill()
                return
            time.sleep(0.25)
    threading.Thread(target=look, daemon=True).start()
    return said
