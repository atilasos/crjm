"""Valida rules.py contra os traces gerados pelas regras TypeScript.

Replay campo a campo de training/traces/atari-go-traces.jsonl:
- board do trace == board reconstruído em Python (continuidade entre plies)
- toPlay esperado (pretas começam, alternância)
- legal_moves == legalMoves do trace (comparação como conjuntos)
- play(board, toPlay, movePlayed) -> status/captured coincidem
- crjm-2027: tabuleiro pós-jogada, pedras removidas, vencedor,
  motivo do empate e posições de referência

Uso (a partir de training/): python -m atari_go.rules_test [--traces caminho]
Sai com código 1 e detalhe do primeiro mismatch se houver divergência.
"""

from __future__ import annotations

import argparse
from collections import Counter
import json
import sys
from pathlib import Path

import numpy as np

from atari_go import rules

DEFAULT_TRACES = Path(__file__).resolve().parents[1] / "traces" / "atari-go-traces.jsonl"


def fail(msg: str) -> None:
    print(f"DIVERGÊNCIA: {msg}", file=sys.stderr)
    sys.exit(1)


def compare_move(t: dict, board: np.ndarray, to_play: int, ctx: str) -> tuple[np.ndarray, str]:
    version = t.get("rulesVersion")
    if version not in (None, rules.CRJM_2027):
        fail(f"{ctx}: versão de regras desconhecida {version!r}")

    py_legal = rules.legal_moves(board, to_play, version).tolist()
    if py_legal != sorted(t["legalMoves"]):
        fail(
            f"{ctx}: legal_moves divergentes; "
            f"só python={sorted(set(py_legal) - set(t['legalMoves']))}, "
            f"só trace={sorted(set(t['legalMoves']) - set(py_legal))}"
        )
    move = t["movePlayed"]
    if move not in py_legal:
        fail(f"{ctx}: movePlayed={move} não é legal em python")

    new_board, status = rules.play(board, to_play, move, version)
    if (status == rules.WIN) != t["captured"]:
        fail(f"{ctx}: captured python={status == rules.WIN}, trace={t['captured']}")
    if status != t["status"]:
        fail(f"{ctx}: status python={status}, trace={t['status']}")

    if version == rules.CRJM_2027:
        next_side = rules.opponent(to_play)
        draw_reason = None
        if status == rules.DRAW:
            draw_reason = "reserve" if rules.reserve_exhausted(new_board, next_side, version) else "no-legal-moves"
        checks = {
            "nextBoard": new_board.tolist(),
            "capturedStones": np.flatnonzero((board != rules.EMPTY) & (new_board == rules.EMPTY)).tolist(),
            "winner": to_play if status == rules.WIN else 0,
            "drawReason": draw_reason,
        }
        for field, value in checks.items():
            if value != t[field]:
                fail(f"{ctx}: {field} python={value!r}, trace={t[field]!r}")
        if t.get("fixture") == "diagram-1-d3":
            stones, liberties = rules.group_and_liberties(new_board, move)
            if len(stones) != 9 or liberties != 10:
                fail(f"{ctx}: grupo de D3 com {len(stones)} pedras e {liberties} liberdades")

    return new_board, status


def main() -> None:
    parser = argparse.ArgumentParser(description="Replay dos traces TS sobre rules.py")
    parser.add_argument("--traces", type=Path, default=DEFAULT_TRACES)
    parser.add_argument("--json", action="store_true", help="Escreve o resumo em JSON")
    args = parser.parse_args()

    if not args.traces.exists():
        fail(f"ficheiro de traces não encontrado: {args.traces}")

    board = rules.new_board()
    expected_to_play = rules.BLACK
    prev_game = -1
    prev_status = None
    expected_ply = 0
    game_version = None
    games = 0
    plies = 0
    game_outcomes: Counter[str] = Counter()
    fixtures = []

    with args.traces.open() as fh:
        for line_no, line in enumerate(fh, start=1):
            line = line.strip()
            if not line:
                continue
            t = json.loads(line)
            trace_board = np.asarray(t["board"], dtype=np.int8)
            if "fixture" in t:
                name = t["fixture"]
                compare_move(t, trace_board, t["toPlay"], f"linha {line_no} ({name})")
                fixtures.append(name)
                continue

            game, ply = t["game"], t["ply"]
            ctx = f"linha {line_no} (game={game}, ply={ply})"

            if game != prev_game:
                if prev_game >= 0 and prev_status == rules.ONGOING:
                    fail(f"{ctx}: jogo {prev_game} terminou o trace com status 'ongoing'")
                if ply != 0:
                    fail(f"{ctx}: novo jogo não começa em ply 0")
                board = rules.new_board()
                expected_to_play = rules.BLACK
                expected_ply = 0
                game_version = t.get("rulesVersion")
                prev_game = game
                games += 1
            elif prev_status != rules.ONGOING:
                fail(f"{ctx}: jogada após o fim do jogo")

            if ply != expected_ply or t.get("rulesVersion") != game_version:
                fail(f"{ctx}: esperava ply={expected_ply} e rulesVersion={game_version!r}")
            if not np.array_equal(board, trace_board):
                diff = np.flatnonzero(board != trace_board)
                fail(
                    f"{ctx}: board divergente nas células {diff.tolist()} "
                    f"(python={board[diff].tolist()}, trace={trace_board[diff].tolist()})"
                )

            if t["toPlay"] != expected_to_play:
                fail(f"{ctx}: toPlay={t['toPlay']}, esperado {expected_to_play}")

            if ply >= 81:
                fail(f"{ctx}: mais de 81 plies")

            board, status = compare_move(t, board, expected_to_play, ctx)
            expected_to_play = rules.opponent(expected_to_play)
            expected_ply += 1
            prev_status = status
            plies += 1
            if status != rules.ONGOING:
                game_outcomes[t.get("drawReason") or status] += 1

    if prev_game >= 0 and prev_status == rules.ONGOING:
        fail(f"jogo {prev_game} terminou o trace com status 'ongoing'")

    if args.json:
        print(json.dumps({
            "games": games, "plies": plies, "gameOutcomes": game_outcomes,
            "fixtures": fixtures, "divergences": 0,
        }, sort_keys=True))
    else:
        positions = f", {len(fixtures)} posições de referência" if fixtures else ""
        print(f"OK: {games} jogos, {plies} plies{positions}, 0 divergências")


if __name__ == "__main__":
    main()
