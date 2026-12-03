#!/usr/bin/env python3
"""Testes negativos do verificador: certificados adulterados têm de ser rejeitados."""
import copy, gzip, json, random, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from generate_corpus import CORPUS
from verify_certs import verify_item

def main():
    rng = random.Random(7)
    items = [json.loads(l) for l in open(CORPUS / "dev" / "items.jsonl")]
    certs = {}
    with gzip.open(CORPUS / "dev" / "certs.jsonl.gz", "rt") as f:
        for l in f:
            c = json.loads(l); certs[c["id"]] = c["certificate"]
    sample = rng.sample(items, 56)
    stats = {"total": 0, "rejected": 0}
    survivors = []
    for it in sample:
        base = copy.deepcopy(it); base["certificate"] = certs[it["id"]]
        assert verify_item(base)["ok"], "o original tem de passar"
        muts = []
        cert = base["certificate"]
        # 1. inverter a verdade de uma reivindicação
        m1 = copy.deepcopy(base); i = rng.randrange(len(m1["certificate"]["claims"])); m1["certificate"]["claims"][i][3] ^= 1; muts.append(("flip-claim", m1))
        # 2. mudar o lance de um nó W
        m2 = copy.deepcopy(base); ws = [k for k, n in enumerate(m2["certificate"]["nodes"]) if n[0] == 0 and len(n) > 2]
        if ws:
            k = rng.choice(ws); m2["certificate"]["nodes"][k][1] = (m2["certificate"]["nodes"][k][1] + 1) % 81; muts.append(("W-move", m2))
        # 3. remover uma resposta de um nó N (triplo)
        m3 = copy.deepcopy(base); ns = [k for k, n in enumerate(m3["certificate"]["nodes"]) if n[0] == 1]
        if ns:
            k = rng.choice(ns); tr = m3["certificate"]["nodes"][k][1]; del tr[-3:]; muts.append(("N-drop-move", m3))
        # 4. alterar a resposta de refutação de um triplo
        m4 = copy.deepcopy(base)
        if ns:
            k = rng.choice(ns); tr = m4["certificate"]["nodes"][k][1]; j = 3 * rng.randrange(len(tr) // 3) + 1
            tr[j] = (tr[j] + 1) % 81 if tr[j] >= 0 else 0; muts.append(("N-reply", m4))
        # 5. substituir um nó N por «lema» em nós onde não se aplica
        m5 = copy.deepcopy(base)
        if ns:
            k = rng.choice(ns); m5["certificate"]["nodes"][k] = [3]; muts.append(("N-lemma", m5))
        # 6. assinatura declarada adulterada
        m6 = copy.deepcopy(base); mv = rng.choice(m6["moves"]); mv["sig"] = ("W" + mv["sig"][1:]) if mv["sig"][0] != "W" else "O" + mv["sig"][1:]; muts.append(("sig", m6))
        # 7. correctMoves adulterados
        m7 = copy.deepcopy(base); m7["correctMoves"] = m7["correctMoves"][:-1] + [(m7["correctMoves"][-1] + 1) % 81]; muts.append(("correct", m7))
        for name, mu in muts:
            stats["total"] += 1
            r = verify_item(mu)
            if not r["ok"]: stats["rejected"] += 1
            else: survivors.append((it["id"], name))
    print(stats)
    # um nó N substituído por [3] pode, legitimamente, ser válido se o Lema R se aplicar; reportar
    bad = [s for s in survivors if s[1] != "N-lemma"]
    print("sobreviventes (excepto N-lemma legítimos):", bad[:10], "| N-lemma aceites:", sum(1 for s in survivors if s[1] == "N-lemma"))
    return 1 if bad else 0

if __name__ == "__main__":
    sys.exit(main())
