"""
Samajh Desktop App Launcher (Windows)
Opens Samajh in a standalone desktop app window (Edge/Chrome App Mode),
starting the local backend and frontend servers automatically if needed.
"""
from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser
from pathlib import Path

APP_URL = "http://localhost:5500"
API_HEALTH_URL = "http://127.0.0.1:8000/health"


def _port_open(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.5):
            return True
    except OSError:
        return False


def _find_project_root() -> Path | None:
    here = Path(__file__).resolve().parent
    for candidate in [
        here.parent,
        here,
        Path.home() / "Downloads" / "samajh-final" / "samajh",
        Path.home() / "Downloads" / "samajh",
    ]:
        if (candidate / "backend" / "main.py").is_file() and (candidate / "frontend" / "index.html").is_file():
            return candidate
    return None


def _ensure_servers() -> None:
    root = _find_project_root()
    if not root:
        return

    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    python_exe = sys.executable
    if python_exe.lower().endswith("pythonw.exe"):
        candidate_py = Path(python_exe).with_name("python.exe")
        if candidate_py.is_file():
            python_exe = str(candidate_py)

    if not _port_open("127.0.0.1", 8000):
        subprocess.Popen(
            [python_exe, "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "8000"],
            cwd=str(root / "backend"),
            creationflags=creation_flags,
        )

    if not _port_open("127.0.0.1", 5500):
        subprocess.Popen(
            [python_exe, "-m", "http.server", "5500"],
            cwd=str(root / "frontend"),
            creationflags=creation_flags,
        )

    deadline = time.time() + 10
    while time.time() < deadline:
        if _port_open("127.0.0.1", 5500) and _port_open("127.0.0.1", 8000):
            break
        time.sleep(0.25)


def _find_app_browser() -> str | None:
    for exe in ("msedge", "chrome"):
        found = shutil.which(exe)
        if found:
            return found

    program_files = [
        os.environ.get("PROGRAMFILES", r"C:\Program Files"),
        os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
        os.environ.get("LOCALAPPDATA", ""),
    ]
    rel_paths = [
        Path("Microsoft") / "Edge" / "Application" / "msedge.exe",
        Path("Google") / "Chrome" / "Application" / "chrome.exe",
    ]
    for base in program_files:
        if not base:
            continue
        for rel in rel_paths:
            candidate = Path(base) / rel
            if candidate.is_file():
                return str(candidate)
    return None


def main() -> None:
    _ensure_servers()
    browser = _find_app_browser()
    if browser:
        subprocess.Popen([browser, f"--app={APP_URL}"])
    else:
        webbrowser.open(APP_URL)


if __name__ == "__main__":
    main()
