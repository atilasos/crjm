"""Check the evaluator markers and write the A3 chronology."""
import hashlib
import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

private_dir = Path(sys.argv[1])
commit = sys.argv[2]
report_dir = Path(__file__).resolve().parent
freeze_file = report_dir / "freeze.json"
freeze = json.loads(freeze_file.read_bytes())
digest = hashlib.sha256(freeze_file.read_bytes()).hexdigest()
labels = (
    "archive", "n5-n4-empty", "n5-n4-normal", "n5-n4-reduced",
    "reference", "tactics", "tactics-mobile", "tactics-reduced",
)

def marker_time(path):
    if path.read_text() != digest + "\n":
        raise ValueError(f"{path.name} differs from the frozen digest")
    return datetime.fromtimestamp(path.stat().st_mtime, timezone.utc)

seal_time = marker_time(private_dir / "n5-a3-frozen.sha256")
commit_time = datetime.fromisoformat(subprocess.check_output(
    ["git", "show", "-s", "--format=%cI", commit], text=True,
).strip())
if not datetime.fromisoformat(freeze["frozenAt"]) <= seal_time < commit_time + timedelta(seconds=1):
    raise ValueError("Freeze, seal and commit are out of order")
claims = {f"n5-a3-{label}": marker_time(private_dir / f"n5-a3-{label}-started.sha256") for label in labels}
if any(time <= commit_time for time in claims.values()):
    raise ValueError("A claim preceded the freeze commit")
print(json.dumps({
    "freezeSha256": digest,
    "frozenAt": freeze["frozenAt"],
    "privateSealFileMtimeUtc": seal_time.isoformat(),
    "freezeCommit": commit,
    "freezeCommitUtc": commit_time.isoformat(),
    "claims": {name: time.isoformat() for name, time in claims.items()},
}, indent=2))
