"""Place this test's named Agent Browser Hub session in its own CPU scope."""
import json
import os
import subprocess
import sys
from pathlib import Path


def main(session):
    if not session.startswith("crjm-y-mobile-") or not session.replace("-", "").isalnum():
        raise ValueError("Expected the dedicated crjm-y-mobile-* Hub session")
    meta = json.loads((Path.home() / "agent-browser-hub/sessions" / f"{session}.json").read_text())
    pid = meta["pid"]
    process = Path("/proc", str(pid))
    marker = f"--abh-hub-session={session}".encode()
    if process.stat().st_uid != os.getuid() or marker not in process.joinpath("cmdline").read_bytes().split(b"\0"):
        raise ValueError("Browser PID does not match the requested Hub session")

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
    unit = f"{session}-{pid}.scope"
    subprocess.run([
        "busctl", "--user", "call", "org.freedesktop.systemd1", "/org/freedesktop/systemd1",
        "org.freedesktop.systemd1.Manager", "StartTransientUnit", "ssa(sv)a(sa(sv))",
        unit, "fail", "2", "PIDs", "au", str(len(members)), *map(str, members),
        "CPUQuotaPerSecUSec", "t", "1000000", "0",
    ], check=True, stdout=subprocess.DEVNULL)
    print(unit, meta["cdp_url"])


if __name__ == "__main__":
    main(sys.argv[1])
