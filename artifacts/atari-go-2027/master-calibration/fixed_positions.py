"""Compare fixed-simulation choices on independently sampled tactical decisions."""
import json
from hashlib import sha256
from pathlib import Path
from time import monotonic

import numpy as np

from atari_go import rules, serve, tactics

SEED = 640927
CAP = 24
CONFIGS = ((400, False), (400, True), (1600, False), (1600, True))


def positions():
    rng = np.random.default_rng(SEED)
    for game in range(600):
        position = tactics.Position(0, 0, True)
        board = rules.new_board()
        side, history = rules.BLACK, []
        while True:
            legal, captures, _ = position.moves()
            if not legal or captures:
                break
            safe = [move.bit_length() - 1 for move in tactics.bits(legal)
                    if not position.after(move).moves()[1]]
            if not safe:
                break
            if len(history) >= 14 and len(history) % 3 == 2:
                reader = tactics.Reader(float("inf"), 12_000)
                chosen, _, admitted, used = tactics.choose(position, safe, float("inf"), 12_000)
                if chosen is None and len(admitted) > 1 and used <= 12_000:
                    try:
                        losses = [move for move in admitted
                                  if reader.proves(position.after(1 << move), 7, True)]
                    except tactics.LimitReached:
                        losses = []
                    if 0 < len(losses) < len(admitted):
                        yield game, history.copy(), board.copy(), side, losses
                        break
            move = int(rng.choice(safe))
            history.append(move)
            board[move] = side
            position = position.after(1 << move)
            side = rules.opponent(side)


def main():
    manager = serve.ModelManager()
    count = 0
    for game, history, board, side, losses in positions():
        req = serve.MoveRequest(board=board.tolist(), toPlay=side, lastMove=history[-1],
                                rulesVersion=rules.CRJM_2027)
        comparisons = []
        for sims, leaf in CONFIGS:
            serve.LEAF_TACTICS = leaf
            started = monotonic()
            result = serve._compute_move(req, manager, fixed_sims=sims)
            comparisons.append({
                "sims": sims, "leaf": leaf, "move": result["move"],
                "provenLoss": result["move"] in losses,
                "completed": result["stats"]["sims"],
                "ms": round((monotonic() - started) * 1000, 2),
            })
        print(json.dumps({"game": game, "history": history, "side": side,
                          "provenCounterattacks": losses, "comparisons": comparisons,
                          "modelHash": manager.model_hash,
                          "sourceSha256": sha256(Path(serve.__file__).read_bytes()).hexdigest()}), flush=True)
        count += 1
        if count == CAP:
            return
    raise RuntimeError(f"Only {count} qualifying positions")


if __name__ == "__main__":
    main()
