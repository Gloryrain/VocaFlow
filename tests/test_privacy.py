"""Scan both staged snapshots and project source. Never print matched secrets."""
import os
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PATTERNS = [
    r"sk-[A-Za-z0-9]{20,}", "gh" + "p_", "AI" + "zaSy", "github" + "_pat_",
    r"Users[\\/]+Admin" + "istrator", "Self" + "Life", r"[a-z]:[\\/]users[\\/]",
    r"127\.0\.0\.1:" + "789" + "0", r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
]
PRIVATE = re.compile(r"(^|/)(data|audio_cache|__pycache__|\.pytest_cache|\.idea|\.vscode)(/|$)"
                     r"|(\.db|\.sqlite\w*|\.pyc|\.pyo|\.log|config\.local\.json|\.env(\..*)?)$", re.I)


def git(*args):
    return subprocess.check_output(["git", "-c", "safe.directory=" + ROOT.as_posix(), *args], cwd=ROOT)


def scan(path, data):
    for pattern in PATTERNS:
        if re.search(pattern, path + "\n" + data.decode("utf-8"), re.I):
            raise AssertionError(f"Privacy violation in {path}")


def test_privacy():
    if (ROOT / ".git").exists():
        tracked = git("ls-files", "-z").decode().split("\0")
        for path in filter(None, tracked):
            assert not PRIVATE.search(path) or path == ".env.example"
            scan(path, git("show", ":" + path))
    for folder, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d != ".git" and not PRIVATE.search(d)]
        for filename in files:
            path = Path(folder) / filename
            name = path.relative_to(ROOT).as_posix()
            if not PRIVATE.search(name) or name == ".env.example":
                scan(name, path.read_bytes())
