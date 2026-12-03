"""Fine-tune the historical N6 on replay and proven three-ply captures."""
from __future__ import annotations

import argparse
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
from time import monotonic

import numpy as np
import torch
from torch.nn import functional as F

from atari_go import rules, tactics
from atari_go.net import AtariGoNet, encode_features
from atari_go.train import _d4

SEED = 52701
HISTORICAL_HASH = "a27901ef01499da222ebe4ef5b4b4323bb5711088e8bcb6a63ac6dc3ce17d651"
REPLAY_FIELDS = ("boards", "to_play", "last_move", "pi", "legal_mask", "z")


def replay(files, count, rng):
    parts = {field: [] for field in REPLAY_FIELDS}
    for path in files:
        with np.load(path) as data:
            idx = rng.choice(len(data["z"]), size=count, replace=False)
            for field in parts:
                parts[field].append(data[field][idx])
    return {field: np.concatenate(samples) for field, samples in parts.items()}


def mask(bits):
    return np.fromiter((bool(bits & (1 << i)) for i in range(81)), dtype=bool, count=81)


def tactical_games(count, rng, seen):
    """Sample distinct random legal trajectories; keep all proven root choices."""
    samples = {field: [] for field in REPLAY_FIELDS}
    while len(samples["z"]) < count:
        board = rules.new_board()
        last_move = -1
        to_play = rules.BLACK
        for ply in range(80):
            position = tactics.Position.from_board(board, to_play, rules.CRJM_2027)
            legal, capture, threats = position.moves()
            if not legal or capture:
                break
            reader = tactics.Reader(float("inf"), 200_000)
            safe = [move for move in tactics.bits(legal)
                    if not reader.moves(position.after(move))[1]]
            if not safe:
                break
            proven = sum(move for move in safe if move & threats
                         and reader.proves(position.after(move), 2, False))
            if proven:
                grid = board.reshape(9, 9)
                key = min(np.rot90(transformed, k).tobytes() for k in range(4)
                          for transformed in (grid, grid[:, ::-1])), to_play
                if key not in seen:
                    seen.add(key)
                    target = mask(proven).astype(np.float32)
                    samples["boards"].append(board.copy())
                    samples["to_play"].append(to_play)
                    samples["last_move"].append(last_move)
                    samples["pi"].append(target / target.sum())
                    samples["legal_mask"].append(mask(legal))
                    samples["z"].append(np.float32(1))
                break
            move = safe[int(rng.integers(len(safe)))]
            last_move = move.bit_length() - 1
            board[last_move] = to_play
            to_play = rules.opponent(to_play)
    return {field: np.asarray(values) for field, values in samples.items()}


def tensors(data):
    features = np.stack([
        encode_features(board, int(player), int(last))
        for board, player, last in zip(data["boards"], data["to_play"], data["last_move"])
    ])
    return tuple(torch.from_numpy(array).cuda()
                 for array in (features, data["pi"], data["legal_mask"], data["z"]))


def losses(net, batch):
    x, pi, legal, outcome = batch
    logits, values = net(x)
    logits = logits.masked_fill(~legal, -1e9)
    policy = -(pi * F.log_softmax(logits, dim=-1)).sum(dim=-1).mean()
    value = F.mse_loss(values, outcome)
    accuracy = pi.gather(1, logits.argmax(dim=1, keepdim=True)).gt(0).float().mean()
    return policy, value, accuracy


def validate(net, sets):
    net.eval()
    metrics = {}
    with torch.inference_mode():
        for name, data in sets.items():
            weighted = torch.zeros(3, device="cuda")
            for start in range(0, len(data[0]), 256):
                batch = tuple(part[start:start + 256] for part in data)
                weighted += torch.stack(losses(net, batch)) * len(batch[0])
            metrics[name] = dict(zip(("policyLoss", "valueLoss", "targetTop1"),
                                     (weighted / len(data[0])).tolist()))
    return metrics


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    checkpoint = args.baseline / "best.pt"
    assert sha256(checkpoint.read_bytes()).hexdigest() == HISTORICAL_HASH
    files = sorted((args.baseline / "selfplay").glob("iter_*.npz"))
    assert len(files) >= 30
    rng = np.random.default_rng(SEED)
    torch.manual_seed(SEED)
    torch.backends.cudnn.deterministic = True
    started = monotonic()
    seen = set()
    tactical_val = tactical_games(256, np.random.default_rng(SEED + 1), seen)
    tactical_train = tactical_games(2048, np.random.default_rng(SEED + 2), seen)
    learning_data = {"replay": replay(files[:-4], 384, rng), "tactical": tactical_train}
    sets = {"replay": replay(files[-4:], 256, rng), "tactical": tactical_val}
    for name, data in sets.items():
        np.savez_compressed(args.out / f"validation-{name}.npz", **data)
    train = {name: tensors(data) for name, data in learning_data.items()}
    val = {name: tensors(data) for name, data in sets.items()}
    net = AtariGoNet().cuda()
    net.load_state_dict(torch.load(checkpoint, map_location="cpu", weights_only=True)["model"])
    baseline = validate(net, val)
    teacher = deepcopy(net).eval()
    report = {
        "seed": SEED, "baselineHash": HISTORICAL_HASH, "device": torch.cuda.get_device_name(),
        "torch": torch.__version__, "optimizer": "AdamW", "learningRate": 0.000025,
        "weightDecay": 0.0001, "batchSize": 128, "tacticalPerBatch": 16,
        "selection": "minimum tactical policy loss with replay policy loss within +0.025 of baseline",
        "replayPolicyMix": {"teacher": 0.9, "historicalVisits": 0.1},
        "replayValueMix": {"teacher": 0.9, "historicalOutcome": 0.1},
        "batchNorm": "preserve historical running statistics",
        "trainCounts": {name: len(data[0]) for name, data in train.items()},
        "validationCounts": {name: len(data[0]) for name, data in val.items()},
        "replayInputs": {path.name: sha256(path.read_bytes()).hexdigest() for path in files},
        "baseline": baseline, "evaluations": [],
    }
    print(json.dumps({"baseline": baseline, "prepSeconds": monotonic() - started}), flush=True)
    optimizer = torch.optim.AdamW(net.parameters(), lr=report["learningRate"], weight_decay=report["weightDecay"])
    best = float("inf")
    for step in range(1, 241):
        # Running moments from the small tactical batch would change
        # opening inference even if the learned parameters barely moved.
        net.eval()
        samples = []
        replay_count = report["batchSize"] - report["tacticalPerBatch"]
        for name, count in (("replay", replay_count), ("tactical", report["tacticalPerBatch"])):
            data = train[name]
            indices = torch.from_numpy(rng.integers(len(data[0]), size=count)).cuda()
            samples.append(tuple(part[indices] for part in data))
        x, pi, legal, value = (torch.cat(parts) for parts in zip(*samples))
        symmetry = int(rng.integers(8))
        x = _d4(x, symmetry)
        pi = _d4(pi.view(-1, 9, 9), symmetry).reshape(-1, 81)
        legal = _d4(legal.view(-1, 9, 9), symmetry).reshape(-1, 81)
        with torch.no_grad():
            teacher_logits, teacher_value = teacher(x[:replay_count])
            teacher_policy = teacher_logits.masked_fill(~legal[:replay_count], -1e9).softmax(dim=-1)
            pi[:replay_count] = 0.9 * teacher_policy + 0.1 * pi[:replay_count]
            value[:replay_count] = 0.9 * teacher_value + 0.1 * value[:replay_count]
        policy_loss, value_loss, _ = losses(net, (x, pi, legal, value))
        optimizer.zero_grad(set_to_none=True)
        (policy_loss + value_loss).backward()
        optimizer.step()
        if step % 40 == 0:
            metrics = validate(net, val)
            event = {"step": step, "trainingPolicyLoss": policy_loss.item(),
                     "trainingValueLoss": value_loss.item(), "validation": metrics}
            report["evaluations"].append(event)
            print(json.dumps(event), flush=True)
            score = metrics["tactical"]["policyLoss"]
            admissible = metrics["replay"]["policyLoss"] <= baseline["replay"]["policyLoss"] + 0.025
            candidate = args.out / f"step-{step:03d}.pt"
            torch.save({"model": {key: value.cpu() for key, value in net.state_dict().items()},
                        "step": step}, candidate)
            if admissible and score < best:
                best = score
                report["selectedStep"] = step
                digest = sha256(candidate.read_bytes()).hexdigest()
                model = args.out / f"{digest}.pt"
                model.write_bytes(candidate.read_bytes())
                model.chmod(0o444)
                report["modelHash"] = digest
    report["seconds"] = round(monotonic() - started, 2)
    (args.out / "training.json").write_text(json.dumps(report, indent=2) + "\n")
    if "modelHash" not in report:
        raise RuntimeError("no checkpoint met the replay-loss bound")


if __name__ == "__main__":
    main()
