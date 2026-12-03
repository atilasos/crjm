#!/usr/bin/env python3
"""Relatório agregado de geração/validação do corpus (sem posições das partições seladas)."""
import argparse, json, sys
from collections import Counter, defaultdict
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from generate_corpus import CORPUS, GENERATION, ORDER, part_dir, require_private_directory

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sealed-root", required=True, type=Path)
    args = parser.parse_args()
    root = require_private_directory(args.sealed_root)
    out = ["# Corpus táctico Atari Go (crjm-2027): medições do piloto de geração\n"]
    val = json.loads((CORPUS / f"validation-{GENERATION}.json").read_text())
    out.append(f"Validação estrutural/diferencial: **{'OK' if val['ok'] else 'FALHOU'}**; "
               f"re-resolução sem Lema R nem atalho h=3: {val.get('differential')}.\n")
    out.append("Tetos pré-registados: 200 000 nós/posição, 10 000 propostas por motivo e partição. "
               "Fases por nº de pedras: abertura 8–11, meio-jogo 12–27, final 28–44; quotas 20%/40%/40%.\n")
    for part in ORDER:
        man = json.loads((part_dir(part, root) / "manifest.json").read_text())
        out.append(f"\n## Partição `{part}`{' (selada: só agregados)' if man['sealed'] else ''}\n")
        out.append("| motivo | itens | propostas | aceitação | nós médios | nós máx | interrompidas | tempo (s) | B/W | corner/edge/interior | abertura/meio/final |")
        out.append("|---|---|---|---|---|---|---|---|---|---|---|")
        for motif, st in man["stats"].items():
            c = man["counts"][motif]
            acc = st["accepted"] / st["proposals"] if st["proposals"] else 0
            mean = st["nodesTotal"] / st["proposals"] if st["proposals"] else 0
            out.append(f"| {motif} | {c['items']} | {st['proposalsUsed']} | {acc:.1%} | {mean:.0f} | {st['nodesMax']} | "
                       f"{st['interrupted']} | {st['elapsed']} | {c.get('colour:B',0)}/{c.get('colour:W',0)} | "
                       f"{c.get('zone:corner',0)}/{c.get('zone:edge',0)}/{c.get('zone:interior',0)} | "
                       f"{c.get('phase:opening',0)}/{c.get('phase:middle',0)}/{c.get('phase:late',0)} |")
        agg_n, agg_f, reasons = defaultdict(Counter), defaultdict(Counter), Counter()
        for motif, st in man["stats"].items():
            for k, v in st["nodeHist"].items():
                ph, status, b = k.split("|"); agg_n[(ph, status)][b] += v
            for k, v in st["freeHist"].items():
                ph, status, b = k.split("|"); agg_f[(ph, status)][b] += v
            reasons.update({(motif, r): v for r, v in st["reasons"].items()})
        out.append("\nHistograma de nós (por fase e estado; bins log10):\n")
        out.append("| fase | estado | " + " | ".join(f"{b}" for b in ["0", "1e0", "1e1", "1e2", "1e3", "1e4", "1e5"]) + " |")
        out.append("|---|---|" + "---|" * 7)
        for (ph, status), c in sorted(agg_n.items()):
            out.append(f"| {ph} | {status} | " + " | ".join(str(c.get(b, 0)) for b in ["0", "1e0", "1e1", "1e2", "1e3", "1e4", "1e5"]) + " |")
        out.append("\nInterseções livres (por fase e estado; bins de 10):\n")
        bins = [f"{x}-{x+9}" for x in range(30, 80, 10)]
        out.append("| fase | estado | " + " | ".join(bins) + " |")
        out.append("|---|---|" + "---|" * len(bins))
        for (ph, status), c in sorted(agg_f.items()):
            out.append(f"| {ph} | {status} | " + " | ".join(str(c.get(b, 0)) for b in bins) + " |")
        top = Counter({k: v for k, v in reasons.items() if k[1] != "accepted"}).most_common(14)
        out.append("\nPrincipais exclusões: " + "; ".join(f"{m}:{r}={v}" for (m, r), v in top) + "\n")
    text = "\n".join(out)
    (CORPUS / f"PILOT-REPORT-{GENERATION}.md").write_text(text)
    print(text[:1500])

if __name__ == "__main__":
    main()
