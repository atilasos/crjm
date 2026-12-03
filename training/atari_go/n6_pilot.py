"""Fixed-simulation development games against the frozen historical service."""
from __future__ import annotations

import argparse
import importlib
import json
import os
from pathlib import Path
import sys
from time import monotonic

import numpy as np

from atari_go import rules, serve, tactics


def import_reference(source):
    current = {name: module for name, module in sys.modules.items()
               if name == "atari_go" or name.startswith("atari_go.")}
    for name in current:
        del sys.modules[name]
    sys.path.insert(0, str(source))
    try:
        return importlib.import_module("atari_go.serve")
    finally:
        sys.path.pop(0)
        for name in list(sys.modules):
            if name == "atari_go" or name.startswith("atari_go."):
                del sys.modules[name]
        sys.modules.update(current)


def opening(rng, used):
    while True:
        board, player, moves = rules.new_board(), rules.BLACK, []
        for _ in range(int(rng.integers(5, 15))):
            move = int(rng.choice(rules.legal_moves(board, player, rules.CRJM_2027)))
            board, status = rules.play(board, player, move, rules.CRJM_2027)
            moves.append(move)
            player = rules.opponent(player)
            if status != rules.ONGOING:
                break
        if status != rules.ONGOING:
            continue
        position = tactics.Position.from_board(board, player, rules.CRJM_2027)
        legal, captures, _ = position.moves()
        reader = tactics.Reader(float("inf"), 200_000)
        if captures or any(reader.proves(position.after(move), 2, False) for move in tactics.bits(legal)):
            continue
        grid = board.reshape(9, 9)
        family = min(np.rot90(transformed, k).tobytes() for k in range(4)
                     for transformed in (grid, grid[:, ::-1])), player
        if family not in used:
            used.add(family)
            return board, player, moves


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--historical-source", type=Path, required=True)
    parser.add_argument("--historical-model", type=Path, required=True)
    parser.add_argument("--candidate-model", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--pairs", type=int, default=12)
    parser.add_argument("--sims", type=int, default=48)
    parser.add_argument("--seed", type=int, default=69116)
    args = parser.parse_args()
    historical = import_reference(args.historical_source)
    os.environ["MODEL_PATH"] = str(args.historical_model)
    baseline = historical.ModelManager()
    os.environ["MODEL_PATH"] = str(args.candidate_model)
    candidate = serve.ModelManager()
    rng = np.random.default_rng(args.seed)
    used = set()
    started = monotonic()
    with args.out.open("x") as log:
        header = {"seed": args.seed, "pairs": args.pairs, "sims": args.sims, "rulesVersion": rules.CRJM_2027,
                  "candidateModelHash": candidate.model_hash, "deviceName": candidate.device_name}
        log.write(json.dumps(header) + "\n")
        for family in range(args.pairs):
            board, player, moves = opening(rng, used)
            for candidate_side in (rules.BLACK, rules.WHITE):
                state, to_play, previous = board, player, moves[-1]
                decisions = []
                while True:
                    if to_play == candidate_side:
                        req = serve.MoveRequest(board=state.tolist(), toPlay=to_play, lastMove=previous,
                                                rulesVersion=rules.CRJM_2027)
                        reply = serve._compute_move(req, candidate, fixed_sims=args.sims)
                        move = reply["move"]
                        tactical = reply["stats"]["tactical"]
                    else:
                        wins, safe, unsafe = historical._tactical_scan(state, to_play)
                        tactical = "immediate-capture" if wins else None
                        if wins:
                            move = wins[0]
                        else:
                            root, _, _ = historical._search(
                                baseline, state, to_play, previous, args.sims, float("inf"),
                                set(safe) if safe and unsafe else None, None,
                            )
                            move = int(root.legal[np.argmax(root.N)])
                    state, status = rules.play(state, to_play, move, rules.CRJM_2027)
                    decisions.append({"move": move, "player": to_play, "tactical": tactical})
                    if status != rules.ONGOING:
                        winner = to_play if status == rules.WIN else 0
                        result = {"family": family, "candidateColor": candidate_side, "winner": winner,
                                  "opening": moves, "decisions": decisions,
                                  "candidatePoints": 0.5 if not winner else int(winner == candidate_side)}
                        log.write(json.dumps(result) + "\n")
                        log.flush()
                        print({k: v for k, v in result.items() if k != "decisions"},
                              "plies", len(moves) + len(decisions), flush=True)
                        break
                    to_play, previous = rules.opponent(to_play), move
        log.write(json.dumps({"seconds": monotonic() - started}) + "\n")


if __name__ == "__main__":
    main()
