"""Fixed-simulation development games against the frozen historical service."""
from __future__ import annotations

import argparse, importlib, json, os, sys
from pathlib import Path
from time import monotonic

import numpy as np

from atari_go import rules, serve, tactics


def import_reference(source):
    current = {n: m for n, m in sys.modules.items() if n == "atari_go" or n.startswith("atari_go.")}
    for n in current:
        del sys.modules[n]
    sys.path.insert(0, str(source))
    try:
        return importlib.import_module("atari_go.serve")
    finally:
        sys.path.pop(0)
        for n in [n for n in sys.modules if n == "atari_go" or n.startswith("atari_go.")]:
            del sys.modules[n]
        sys.modules.update(current)


def opening(rng, used):
    while True:
        board, player, moves, status = rules.new_board(), rules.BLACK, [], rules.ONGOING
        for _ in range(int(rng.integers(5, 15))):
            move = int(rng.choice(rules.legal_moves(board, player, rules.CRJM_2027)))
            board, status = rules.play(board, player, move, rules.CRJM_2027)
            moves.append(move)
            player = rules.opponent(player)
            if status != rules.ONGOING:
                break
        if status != rules.ONGOING:
            continue
        pos = tactics.Position.from_board(board, player, rules.CRJM_2027)
        legal, captures, _ = pos.moves()
        reader = tactics.Reader(float("inf"), 200_000)
        if captures or any(reader.proves(pos.after(m), 2, False) for m in tactics.bits(legal)):
            continue
        grid = board.reshape(9, 9)
        family = min(np.rot90(t, k).tobytes() for k in range(4) for t in (grid, grid[:, ::-1])), player
        if family not in used:
            used.add(family)
            return board, player, moves


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for f in ("--historical-source", "--historical-model", "--candidate-model", "--out"):
        p.add_argument(f, type=Path, required=True)
    for f, d in (("--pairs", 12), ("--sims", 48), ("--seed", 69116)):
        p.add_argument(f, type=int, default=d)
    args = p.parse_args()
    historical = import_reference(args.historical_source)
    os.environ["MODEL_PATH"] = str(args.historical_model)
    baseline = historical.ModelManager()
    os.environ["MODEL_PATH"] = str(args.candidate_model)
    candidate = serve.ModelManager()
    rng, used, started = np.random.default_rng(args.seed), set(), monotonic()
    with args.out.open("x") as log:
        log.write(json.dumps({"seed": args.seed, "pairs": args.pairs, "sims": args.sims, "rulesVersion": rules.CRJM_2027,
                              "candidateModelHash": candidate.model_hash, "deviceName": candidate.device_name}) + "\n")
        for family in range(args.pairs):
            board, player, moves = opening(rng, used)
            for cand_side in (rules.BLACK, rules.WHITE):
                state, to_play, prev, decisions = board, player, moves[-1], []
                while True:
                    if to_play == cand_side:
                        rep = serve._compute_move(serve.MoveRequest(board=state.tolist(), toPlay=to_play, lastMove=prev, rulesVersion=rules.CRJM_2027), candidate, fixed_sims=args.sims)
                        move, tactical = rep["move"], rep["stats"]["tactical"]
                    else:
                        wins, safe, unsafe = historical._tactical_scan(state, to_play)
                        tactical = "immediate-capture" if wins else None
                        if wins:
                            move = wins[0]
                        else:
                            root, _, _ = historical._search(baseline, state, to_play, prev, args.sims, float("inf"), set(safe) if safe and unsafe else None, None)
                            move = int(root.legal[np.argmax(root.N)])
                    state, status = rules.play(state, to_play, move, rules.CRJM_2027)
                    decisions.append({"move": move, "player": to_play, "tactical": tactical})
                    if status != rules.ONGOING:
                        winner = to_play if status == rules.WIN else 0
                        res = {"family": family, "candidateColor": cand_side, "winner": winner, "opening": moves,
                               "decisions": decisions, "candidatePoints": 0.5 if not winner else int(winner == cand_side)}
                        log.write(json.dumps(res) + "\n")
                        log.flush()
                        print({k: v for k, v in res.items() if k != "decisions"}, "plies", len(moves) + len(decisions), flush=True)
                        break
                    to_play, prev = rules.opponent(to_play), move
        log.write(json.dumps({"seconds": monotonic() - started}) + "\n")


if __name__ == "__main__":
    main()
