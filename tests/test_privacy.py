"""Scan both staged snapshots and project source. Never print matched secrets."""
import os
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# Constructed via concatenation so this test file never triggers its own literal checks.
PATTERNS = [
    r"sk-[A-Za-z0-9]{20,}",
    "gh" + "p_",
    "gh" + "o_",
    "AI" + "zaSy",
    "github" + "_pat_",
    r"Users[\\/]+Admin" + "istrator",
    "Self" + "Life",
    r"[a-z]:[\\/]users[\\/]",
    r"[a-z]:[\\/](?:anaconda|miniconda)",
    r"127\.0\.0\.1:" + "789" + "0",
    r"10\.172\.\d+\.\d+",
    "Z" + "JU",
    "浙江" + "大学",
    "求是" + "飞鹰",
    "Open" + "Sees",
    "有限" + "元",
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
]
PRIVATE = re.compile(
    r"(^|/)(data|audio_cache|__pycache__|\.pytest_cache|\.idea|\.vscode)(/|$)"
    r"|(\.db|\.sqlite\w*|\.pyc|\.pyo|\.log|config\.local\.json|delivery_report.*\.md|\.env(\..*)?)$",
    re.I,
)
BINARY_EXT = {".png", ".jpg", ".jpeg", ".ico", ".webp", ".woff2"}


def git(*args):
    return subprocess.check_output(["git", "-c", "safe.directory=" + ROOT.as_posix(), *args], cwd=ROOT)


def scan(path, data):
    text = path + "\n" + data.decode("utf-8", errors="ignore")
    for pattern in PATTERNS:
        if re.search(pattern, text, re.I):
            raise AssertionError(f"Privacy violation in {path}")


def test_privacy():
    if (ROOT / ".git").exists():
        tracked = git("ls-files", "-z").decode().split("\0")
        for path in filter(None, tracked):
            assert not PRIVATE.search(path) or path == ".env.example", f"Private file tracked: {path}"
            if Path(path).suffix.lower() not in BINARY_EXT:
                scan(path, git("show", ":" + path))
    for folder, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d != ".git" and not PRIVATE.search(d)]
        for filename in files:
            path = Path(folder) / filename
            name = path.relative_to(ROOT).as_posix()
            if not PRIVATE.search(name) or name == ".env.example":
                if path.suffix.lower() not in BINARY_EXT:
                    scan(name, path.read_bytes())
