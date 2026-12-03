#!/usr/bin/env python3
"""Publique o manifesto v2 a partir de relatórios agregados aprovados pelo árbitro."""

import argparse
import json
from pathlib import Path

from generate_corpus import (
    CORPUS, GENERATION, HERE, ORDER, ROOT, SEALED, commitment_path, part_dir,
    precommit_inputs, require_private_directory, sha256_file,
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(path):
    return json.loads(path.read_text())


def write_once(path, record):
    data = json.dumps(record, indent=1, ensure_ascii=False) + "\n"
    if path.exists():
        require(path.read_text() == data, "artefacto público já existe com outros dados")
        return
    with path.open("x") as stream:
        stream.write(data)


def reference(path):
    return {"file": path.relative_to(ROOT).as_posix(), "sha256": sha256_file(path)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sealed-root", required=True, type=Path)
    parser.add_argument("--retired-root", required=True, type=Path)
    args = parser.parse_args()
    private = require_private_directory(args.sealed_root)
    retired = require_private_directory(args.retired_root)
    validation = read_json(private / "validation-v2.json")
    certificates = read_json(private / "verify-test-reserve-v2.json")
    original_path = CORPUS / "TACTICS-MANIFEST.json"
    original = read_json(original_path)
    precommit_path = commitment_path("seeds")
    precommit = read_json(precommit_path)
    inputs = precommit_inputs()
    archived_generator = sha256_file(retired / "generate_corpus-v1.py")
    require(archived_generator.startswith(original["sources"]["generate_corpus.py"])
            and all(inputs["sources"].get(name) == digest for name, digest in original["sources"].items()
                    if name != "generate_corpus.py"), "proveniência v1 ou solver original divergente")
    require(all(precommit.get(key) == value for key, value in inputs.items()), "entradas do compromisso divergentes")
    require(validation["generation"] == GENERATION and validation["ok"] and not validation["errors"],
            "validação estrutural incompleta")
    require(validation["differential"] == {"ok": sum(row["items"] for row in validation["partitions"].values())},
            "resolução diferencial incompleta")
    require(certificates["total"] == sum(inputs["expectedItems"].values()) and certificates["failed"] == 0
            and certificates["failures"] == [], "verificação de certificados incompleta")

    partitions = {}
    for part in ORDER:
        location = part_dir(part, private)
        checked = validation["partitions"][part]
        items = sha256_file(location / "items.jsonl")
        certs = sha256_file(location / "certs.jsonl.gz")
        require(items == checked["itemsSha256"] and certs == checked["certsSha256"],
                "ficheiros da partição diferem dos verificados")
        if part not in SEALED:
            fixed = original["partitions"][part]
            require(sha256_file(location / "manifest.json") == fixed["manifestSha256"]
                    and items == fixed["itemsSha256"] and certs == fixed["certsSha256"],
                    "a partição pública foi alterada")
            partitions[part] = fixed
            continue
        publication = commitment_path(part)
        commitment = read_json(publication)
        require(commitment["itemsSha256"] == items and commitment["certsSha256"] == certs
                and commitment["seedPrecommitSha256"] == sha256_file(precommit_path)
                and commitment["seedCommitment"] == precommit["seedCommitments"][part],
                "compromisso v2 diverge dos ficheiros verificados")
        partitions[part] = {
            "commitment": publication.relative_to(ROOT).as_posix(), "commitmentSha256": sha256_file(publication),
            "itemsSha256": items, "certsSha256": certs, "items": commitment["itemCount"],
            "countsPerMotif": commitment["countsPerMotif"], "privateDir": str(location),
            "sealed": True, "seedCommitment": commitment["seedCommitment"],
        }

    retired_overlap = {}
    old_partitions = [read_json(retired / part / "families.json") for part in ORDER if part in SEALED]
    for part in ORDER:
        if part in SEALED:
            fresh = read_json(part_dir(part, private) / "families.json")
            retired_overlap[part] = {
                key: len(set(keys).intersection(set().union(*(row[key] for row in old_partitions))))
                for key, keys in fresh.items()
            }
    require(all(row["canon"] == 0 for row in retired_overlap.values()),
            "uma posição canónica v2 coincide com uma posição retirada")
    validation["retiredV1FamilyOverlap"] = retired_overlap
    validator_public = CORPUS / f"validation-{GENERATION}.json"
    certificates_public = CORPUS / f"verify-test-reserve-{GENERATION}.json"
    write_once(validator_public, validation)
    write_once(certificates_public, {"total": certificates["total"], "failed": 0, "failures": [],
                                     "certNodes": certificates["certNodes"]})
    final = {
        "schema": original["schema"], "generation": GENERATION, "rulesVersion": original["rulesVersion"],
        "motifIds": original["motifIds"], "partitionOrder": original["partitionOrder"], "partitions": partitions,
        "sources": inputs["sources"], "publicGenerationSources": original["sources"],
        "publicGenerationGeneratorSha256": archived_generator,
        "generatorSha256": inputs["generatorSha256"], "supersedes": reference(original_path),
        "seedPrecommit": reference(precommit_path), "validation": reference(validator_public),
        "validationCodeSha256": sha256_file(HERE / "validate_corpus.py"),
        "verifyReport": reference(certificates_public), "caps": original["caps"],
        "knownDeviations": original["knownDeviations"][1:],
    }
    output = CORPUS / f"TACTICS-MANIFEST-{GENERATION}.json"
    write_once(output, final)
    print(f"Manifesto táctico {GENERATION}: {sha256_file(output)}")


if __name__ == "__main__":
    main()
