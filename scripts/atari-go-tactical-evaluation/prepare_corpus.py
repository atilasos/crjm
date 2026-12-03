"""Check corpus commitments and prepare private snapshots for the independent verifier."""
import argparse
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "atari-go-certificates"))
from proposals import board_canon_hash

ORDER = ["dev", "pilot", "test", "reserve"]
RULES = "crjm-2027"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read(path, expected=None):
    raw = path.read_bytes()
    if expected is not None and sha(raw) != expected:
        raise ValueError(f"SHA-256 mismatch at {path}")
    return raw


def items(path, manifest, seen):
    counts = Counter()
    split = manifest["partition"]
    rows = []
    for line in read(path, manifest["itemsSha256"]).splitlines():
        item = json.loads(line)
        motif, side = item["motif"], item["toMove"]
        counts[motif] += 1
        identifier = f"{split}-{motif}-{counts[motif]:03d}"
        if item["schema"] != 1 or item["id"] != identifier or item["split"] != split or item["rulesVersion"] != RULES:
            raise ValueError(f"Invalid item provenance at {item['id']}")
        if side not in ("B", "W") or not re.fullmatch(r"[XO.]{81}", item["board"]):
            raise ValueError(f"Invalid board provenance at {identifier}")
        keys = (item["family"], item["seqKey"], board_canon_hash(item["board"], "BW".index(side)))
        for key, index in zip(keys, seen, strict=True):
            if not isinstance(key, str) or not re.fullmatch(r"[a-f0-9]{16}", key) or key in index:
                raise ValueError(f"Invalid or repeated family key {key} at {identifier}")
            index.add(key)
        rows.append((item, keys[-1], sha(line)))
    committed_counts = manifest.get("countsPerMotif")
    if committed_counts is None:
        committed_counts = {m: count["items"] for m, count in manifest["counts"].items()}
    if not rows or len(rows) != manifest.get("itemCount", manifest.get("items")) or dict(counts) != committed_counts:
        raise ValueError(f"Committed {split} corpus counts differ")
    return rows


def verify_seal(rows, manifest, salt):
    commitments = manifest["itemCommitments"]
    if {item["id"] for item, *_ in rows} != set(commitments):
        raise ValueError("Sealed item ID set differs from the public commitment")
    for item, *_ in rows:
        seed = item["proposal"]["seed"]
        if sha(f"{seed}|{salt}".encode()) != manifest["seedCommitment"]:
            raise ValueError(f"Seed commitment mismatch at {item['id']}")
        original = {key: value for key, value in item.items() if key != "commitment"}
        digest = sha((salt + json.dumps(original, sort_keys=True)).encode())
        if digest != item["commitment"] or digest != commitments[item["id"]]:
            raise ValueError(f"Item commitment mismatch at {item['id']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commitment", required=True, type=Path)
    parser.add_argument("--commitment-sha256", required=True)
    parser.add_argument("--split", required=True, choices=ORDER)
    parser.add_argument("--items", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--prior", action="append", default=[], type=Path, help="directory with the prior manifest and items")
    parser.add_argument("--require-prior", action="store_true")
    parser.add_argument("--pilot-sha256")
    args = parser.parse_args()
    manifest = json.loads(read(args.commitment, args.commitment_sha256))
    sealed = args.split in ("test", "reserve")
    if manifest["schema"] != 1 or manifest["partition"] != args.split or manifest["sealed"] is not sealed:
        raise ValueError("Commitment partition does not match the requested split")
    if not sealed and manifest["rulesVersion"] != RULES:
        raise ValueError("Corpus commitment uses different rules")
    seen = (set(), set(), set())
    prior_paths = []
    for directory in args.prior:
        prior_path = directory / "manifest.json"
        prior_bytes = read(prior_path)
        prior = json.loads(prior_bytes)
        prior_split = prior["partition"]
        if (prior["schema"] != 1 or prior["rulesVersion"] != RULES
                or ORDER.index(prior_split) >= ORDER.index(args.split)
                or any(previous["split"] == prior_split for previous in prior_paths)):
            raise ValueError(f"Invalid prior partition at {prior_path}")
        items(directory / "items.jsonl", prior, seen)
        prior_paths.append({"split": prior_split, "path": str(prior_path.resolve()), "sha256": sha(prior_bytes),
                            "itemsSha256": prior["itemsSha256"]})
    if args.require_prior and {p["split"] for p in prior_paths} != set(ORDER[: ORDER.index(args.split)]):
        raise ValueError(f"{args.split} requires committed manifests and items from all earlier partitions")
    if args.pilot_sha256 and not any(p["split"] == "pilot" and p["sha256"] == args.pilot_sha256 for p in prior_paths):
        raise ValueError("Prior pilot commitment differs from the sizing input")
    rows = items(args.items, manifest, seen)
    if sealed:
        verify_seal(rows, manifest, args.items.with_name("salt.txt").read_text().strip())

    certs_path = args.items.with_name("certs.jsonl.gz")
    certs = {}
    cert_bytes = read(certs_path, manifest["certsSha256"])
    for line in gzip.decompress(cert_bytes).splitlines():
        record = json.loads(line)
        if record["id"] in certs:
            raise ValueError(f"Repeated certificate for {record['id']}")
        certs[record["id"]] = record["certificate"]
    if set(certs) != {item["id"] for item, *_ in rows}:
        raise ValueError("Certificate IDs differ from the committed item IDs")
    args.output.joinpath("items.jsonl").write_bytes(read(args.items, manifest["itemsSha256"]))
    args.output.joinpath("certs.jsonl.gz").write_bytes(cert_bytes)
    with args.output.joinpath("verified-inputs.jsonl").open("w") as out:
        for item, canonical, digest in rows:
            out.write(json.dumps({**item, "canonical": canonical,
                                  "itemSha256": digest}, separators=(",", ":")) + "\n")
    print(json.dumps({"prior": prior_paths}))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError) as exc:
        sys.exit(str(exc))
