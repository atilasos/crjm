"""Place this test's named Agent Browser Hub session in its own CPU scope."""
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path


def wait_for_scope(cgroup, unit):
    deadline = time.monotonic() + 2
    while True:
        if cgroup.read_text().rstrip().endswith("/" + unit):
            return True
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return False
        time.sleep(min(0.05, remaining))


def main(session):
    if not re.fullmatch(r"crjm-y-mobile-[a-zA-Z0-9-]+", session):
        raise ValueError("Expected the dedicated crjm-y-mobile-* Hub session")
    meta = json.loads((Path.home() / "agent-browser-hub/sessions" / f"{session}.json").read_text())
    pid = int(meta["pid"])
    process = Path("/proc", str(pid))
    marker = f"--abh-hub-session={session}".encode()
    if process.stat().st_uid != os.getuid() or marker not in process.joinpath("cmdline").read_bytes().split(b"\0"):
        raise ValueError("Browser PID does not match the requested Hub session")

    unit = f"{session}-{pid}.scope"
    cgroup = process / "cgroup"
    if cgroup.read_text().rstrip().endswith("/" + unit):
        print(unit, meta["cdp_url"])
        return

    children = {}
    for stat in Path("/proc").glob("[0-9]*/stat"):
        try:
            parent = int(stat.read_text().rsplit(")", 1)[1].split()[1])
            children.setdefault(parent, []).append(int(stat.parent.name))
        except (OSError, ValueError, IndexError):
            continue
    members = [pid]
    for parent in members:
        members.extend(children.get(parent, []))
    result = subprocess.run([
        "busctl", "--user", "call", "org.freedesktop.systemd1", "/org/freedesktop/systemd1",
        "org.freedesktop.systemd1.Manager", "StartTransientUnit", "ssa(sv)a(sa(sv))",
        unit, "fail", "2", "PIDs", "au", str(len(members)), *map(str, members),
        "CPUQuotaPerSecUSec", "t", "1000000", "0",
    ], capture_output=True, text=True)
    if not wait_for_scope(cgroup, unit):
        detail = f": {result.stderr.strip()}" if result.returncode else ""
        raise RuntimeError("The Hub browser did not enter the dedicated CPU scope" + detail)
    print(unit, meta["cdp_url"])


if __name__ == "__main__":
    main(sys.argv[1])
