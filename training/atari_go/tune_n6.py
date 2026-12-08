"""Fine-tune the historical N6 on replay and proven three-ply captures."""
from __future__ import annotations

import argparse, json
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
from time import monotonic

import numpy as np
import torch
from torch.nn import functional as F

from atari_go import rules, tactics
from atari_go.net import AtariGoNet, encode_features
from atari_go.train import _d4
from common.selfplay import SAMPLE_KEYS

SEED = 52701
HISTORICAL_HASH = "a27901ef01499da222ebe4ef5b4b4323bb5711088e8bcb6a63ac6dc3ce17d651"


def replay(files, count, rng):
    parts = {f: [] for f in SAMPLE_KEYS}
    for path in files:
        with np.load(path) as data:
            idx = rng.choice(len(data["z"]), size=count, replace=False)
            for f in parts:
                parts[f].append(data[f][idx])
    return {f: np.concatenate(v) for f, v in parts.items()}


def mask(bits):
    return np.fromiter((bool(bits & (1 << i)) for i in range(81)), dtype=bool, count=81)


def tactical_games(count, rng, seen):
    samples = {f: [] for f in SAMPLE_KEYS}
    while len(samples["z"]) < count:
        board, last_move, to_play = rules.new_board(), -1, rules.BLACK
        for _ in range(80):
            pos = tactics.Position.from_board(board, to_play, rules.CRJM_2027)
            legal, capture, threats = pos.moves()
            if not legal or capture:
                break
            reader = tactics.Reader(float("inf"), 200_000)
            safe = [m for m in tactics.bits(legal) if not reader.moves(pos.after(m))[1]]
            if not safe:
                break
            proven = sum(m for m in safe if m & threats and reader.proves(pos.after(m), 2, False))
            if proven:
                grid = board.reshape(9, 9)
                key = min(np.rot90(t, k).tobytes() for k in range(4) for t in (grid, grid[:, ::-1])), to_play
                if key not in seen:
                    seen.add(key)
                    target = mask(proven).astype(np.float32)
                    for f, v in zip(SAMPLE_KEYS, (board.copy(), to_play, last_move, mask(legal), target / target.sum(), np.float32(1))):
                        samples[f].append(v)
                break
            last_move = safe[int(rng.integers(len(safe)))].bit_length() - 1
            board[last_move], to_play = to_play, rules.opponent(to_play)
    return {f: np.asarray(v) for f, v in samples.items()}


def tensors(data):
    feats = np.stack([encode_features(b, int(p), int(lm)) for b, p, lm in zip(data["boards"], data["to_play"], data["last_move"])])
    return tuple(torch.from_numpy(a).cuda() for a in (feats, data["pi"], data["legal_mask"], data["z"]))


def losses(net, batch):
    x, pi, legal, outcome = batch
    logits, values = net(x)
    logits = logits.masked_fill(~legal, -1e9)
    return -(pi * F.log_softmax(logits, dim=-1)).sum(dim=-1).mean(), F.mse_loss(values, outcome), pi.gather(1, logits.argmax(dim=1, keepdim=True)).gt(0).float().mean()


def validate(net, sets):
    net.eval()
    metrics = {}
    with torch.inference_mode():
        for name, data in sets.items():
            w = torch.zeros(3, device="cuda")
            for s in range(0, len(data[0]), 256):
                batch = tuple(part[s:s + 256] for part in data)
                w += torch.stack(losses(net, batch)) * len(batch[0])
            metrics[name] = dict(zip(("policyLoss", "valueLoss", "targetTop1"), (w / len(data[0])).tolist()))
    return metrics


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--baseline", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    checkpoint = args.baseline / "best.pt"
    assert sha256(checkpoint.read_bytes()).hexdigest() == HISTORICAL_HASH
    files = sorted((args.baseline / "selfplay").glob("iter_*.npz"))
    assert len(files) >= 30
    rng, started, seen = np.random.default_rng(SEED), monotonic(), set()
    torch.manual_seed(SEED)
    torch.backends.cudnn.deterministic = True
    sets = {"replay": replay(files[-4:], 256, rng), "tactical": tactical_games(256, np.random.default_rng(SEED + 1), seen)}
    train = {k: tensors(v) for k, v in {"replay": replay(files[:-4], 384, rng), "tactical": tactical_games(2048, np.random.default_rng(SEED + 2), seen)}.items()}
    val = {k: tensors(v) for k, v in sets.items()}
    for name, data in sets.items():
        np.savez_compressed(args.out / f"validation-{name}.npz", **data)
    net = AtariGoNet().cuda()
    net.load_state_dict(torch.load(checkpoint, map_location="cpu", weights_only=True)["model"])
    baseline, teacher = validate(net, val), deepcopy(net).eval()
    report = {
        "seed": SEED, "baselineHash": HISTORICAL_HASH, "device": torch.cuda.get_device_name(), "torch": torch.__version__,
        "optimizer": "AdamW", "learningRate": 0.000025, "weightDecay": 0.0001, "batchSize": 128, "tacticalPerBatch": 16,
        "selection": "minimum tactical policy loss with replay policy loss within +0.025 of baseline",
        "replayPolicyMix": {"teacher": 0.9, "historicalVisits": 0.1}, "replayValueMix": {"teacher": 0.9, "historicalOutcome": 0.1},
        "batchNorm": "preserve historical running statistics",
        "trainCounts": {k: len(v[0]) for k, v in train.items()}, "validationCounts": {k: len(v[0]) for k, v in val.items()},
        "replayInputs": {path.name: sha256(path.read_bytes()).hexdigest() for path in files}, "baseline": baseline, "evaluations": [],
    }
    print(json.dumps({"baseline": baseline, "prepSeconds": monotonic() - started}), flush=True)
    opt, best, rc = torch.optim.AdamW(net.parameters(), lr=report["learningRate"], weight_decay=report["weightDecay"]), float("inf"), 112
    for step in range(1, 241):
        net.eval()
        samples = [tuple(part[torch.from_numpy(rng.integers(len(train[n][0]), size=c)).cuda()] for part in train[n]) for n, c in (("replay", rc), ("tactical", 16))]
        x, pi, legal, value = (torch.cat(parts) for parts in zip(*samples))
        sym = int(rng.integers(8))
        x, pi, legal = _d4(x, sym), _d4(pi.view(-1, 9, 9), sym).reshape(-1, 81), _d4(legal.view(-1, 9, 9), sym).reshape(-1, 81)
        with torch.no_grad():
            tl, tv = teacher(x[:rc])
            pi[:rc] = 0.9 * tl.masked_fill(~legal[:rc], -1e9).softmax(dim=-1) + 0.1 * pi[:rc]
            value[:rc] = 0.9 * tv + 0.1 * value[:rc]
        pl, vl, _ = losses(net, (x, pi, legal, value))
        opt.zero_grad(set_to_none=True)
        (pl + vl).backward()
        opt.step()
        if step % 40 == 0:
            metrics = validate(net, val)
            event = {"step": step, "trainingPolicyLoss": pl.item(), "trainingValueLoss": vl.item(), "validation": metrics}
            report["evaluations"].append(event)
            print(json.dumps(event), flush=True)
            cand = args.out / f"step-{step:03d}.pt"
            torch.save({"model": {k: v.cpu() for k, v in net.state_dict().items()}, "step": step}, cand)
            if metrics["replay"]["policyLoss"] <= baseline["replay"]["policyLoss"] + 0.025 and metrics["tactical"]["policyLoss"] < best:
                best, report["selectedStep"] = metrics["tactical"]["policyLoss"], step
                digest = sha256(cand.read_bytes()).hexdigest()
                model = args.out / f"{digest}.pt"
                model.write_bytes(cand.read_bytes())
                model.chmod(0o444)
                report["modelHash"] = digest
    report["seconds"] = round(monotonic() - started, 2)
    (args.out / "training.json").write_text(json.dumps(report, indent=2) + "\n")
    if "modelHash" not in report:
        raise RuntimeError("no checkpoint met the replay-loss bound")


if __name__ == "__main__":
    main()
