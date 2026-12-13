"""How a command is started inside the sandbox — not what the command means.

Both kernels need this: the short path wraps a human command string, the verify
path wraps either a resolved argv or the same human string. It used to live in
``run_verify`` because that kernel was once its own tool; the ``run`` face
imported it back out, which put the lowest knowledge in the highest module.

Values here are literal: launcher policy must match
``resolve_run_shell`` / desktop ``resolveRunShell`` (Git Bash, skip the WSL
trampoline; else powershell then pwsh). Never ``cmd`` / never
``list2cmdline`` + ``shell=True`` on a whole string.
"""

from __future__ import annotations

import shlex


def parse_command(command: str) -> list[str] | None:
    text = command.strip()
    if not text:
        return None
    try:
        argv = shlex.split(text, posix=True)
    except ValueError:
        return None
    return argv or None


def argv_to_shell(argv: list[str]) -> str:
    return " ".join(shlex.quote(arg) for arg in argv)


def python_argv_runner(
    argv: list[str],
    *,
    chdir: str | None = None,
) -> str:
    """Run ``argv`` under Python — profile-resolved checks stay argv, no shell wrap.

    ``.cmd``/``.bat`` start as ``[cmd, /d, /c, launcher, *args]`` (CreateProcess
    list, no ``shell=True`` on the whole string).
    """
    chdir_block = f"os.chdir({chdir!r})\n" if chdir else ""
    return (
        "import os\n"
        "import shutil\n"
        "import subprocess\n"
        "import sys\n"
        f"{chdir_block}"
        f"argv = {list(argv)!r}\n"
        "resolved = shutil.which(argv[0])\n"
        "if resolved:\n"
        "    argv = [resolved, *argv[1:]]\n"
        "if sys.platform == 'win32' and argv[0].lower().endswith(('.cmd', '.bat')):\n"
        "    comspec = os.environ.get('ComSpec', 'cmd.exe')\n"
        "    argv = [comspec, '/d', '/c', argv[0], *argv[1:]]\n"
        "completed = subprocess.run(argv)\n"
        "raise SystemExit(completed.returncode)\n"
    )


def shell_command_runner(command: str, *, chdir: str | None = None) -> str:
    """Run the raw command string in bash -lc, or PowerShell when bash is absent."""
    chdir_block = f"os.chdir({chdir!r})\n" if chdir else ""
    return (
        "import os\n"
        "import shutil\n"
        "import subprocess\n"
        "import sys\n"
        f"{chdir_block}"
        f"command = {command!r}\n"
        "def _is_wsl_bash_trampoline(path):\n"
        "    norm = path.replace('/', '\\\\').lower()\n"
        "    return norm.endswith('\\\\system32\\\\bash.exe') or norm.endswith(\n"
        "        '\\\\syswow64\\\\bash.exe'\n"
        "    )\n"
        "def resolve_bash_launcher():\n"
        "    if sys.platform != 'win32':\n"
        "        return shutil.which('bash')\n"
        "    for candidate in (\n"
        "        r'C:\\Program Files\\Git\\bin\\bash.exe',\n"
        "        r'C:\\Program Files (x86)\\Git\\bin\\bash.exe',\n"
        "    ):\n"
        "        if os.path.isfile(candidate):\n"
        "            return candidate\n"
        "    local = os.environ.get('LOCALAPPDATA', '')\n"
        "    if local:\n"
        "        p = os.path.join(local, 'Programs', 'Git', 'bin', 'bash.exe')\n"
        "        if os.path.isfile(p):\n"
        "            return p\n"
        "    path_env = os.environ.get('PATH', '')\n"
        "    for directory in path_env.split(os.pathsep):\n"
        "        if not directory:\n"
        "            continue\n"
        "        for name in ('bash.exe', 'bash'):\n"
        "            candidate = os.path.join(directory, name)\n"
        "            if os.path.isfile(candidate) and not _is_wsl_bash_trampoline(\n"
        "                candidate\n"
        "            ):\n"
        "                return candidate\n"
        "    return None\n"
        "bash = resolve_bash_launcher()\n"
        "if bash:\n"
        "    argv = [bash, '-lc', command]\n"
        "else:\n"
        "    ps = shutil.which('powershell') or shutil.which('pwsh')\n"
        "    if not ps:\n"
        "        sys.stderr.write('找不到可用的 bash 或 PowerShell，无法执行命令。\\n')\n"
        "        raise SystemExit(127)\n"
        "    argv = [ps, '-NoProfile', '-NonInteractive', '-Command', command]\n"
        "env = os.environ.copy()\n"
        "if sys.platform == 'win32':\n"
        "    env['CHERE_INVOKING'] = '1'\n"
        "completed = subprocess.run(argv, env=env)\n"
        "raise SystemExit(completed.returncode)\n"
    )
