"""Cliente Python do solver C++ (processo persistente, uma linha por pedido)."""
from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
BIN = HERE / "solver" / "atari_cert"


def ensure_built() -> Path:
    if not BIN.exists():
        subprocess.run([str(HERE / "solver" / "build.sh")], check=True)
    return BIN


class Solver:
    def __init__(self, env: dict | None = None):
        ensure_built()
        e = dict(os.environ)
        e.update(env or {})
        self.p = subprocess.Popen([str(BIN)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  text=True, bufsize=1, env=e)
        self.n = 0

    def analyze(self, board: str, to_move: str, hmax: int, cap: int = 200000, cert: bool = False,
                hstar: int = 0, rules: str = "2027") -> dict:
        self.n += 1
        self.p.stdin.write(f"q{self.n} {board} {to_move} {rules} {hmax} {cap} {1 if cert else 0} {hstar}\n")
        self.p.stdin.flush()
        line = self.p.stdout.readline()
        if not line:
            raise RuntimeError("solver terminou inesperadamente")
        return json.loads(line)

    def close(self):
        try:
            self.p.stdin.close()
            self.p.wait(timeout=5)
        except Exception:  # noqa: BLE001
            self.p.kill()

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()
