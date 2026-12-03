#!/usr/bin/env python3
"""Verificador independente de certificados do corpus de Atari Go (crjm-2027).

Não consulta o solver C++ nem a tabela do gerador: repete os lances legais com as regras de
`rules_ref.py` (validadas contra a definição na suite `selftest.py`), valida as estratégias de
vitória (todas as respostas legais) e as refutações (todos os lances legais do atacante) e
recalcula a assinatura por lance a partir das reivindicações, antes de aplicar a definição do
motivo (motifs.py) e comparar com o que o item declara.

Formato dos nós (ver solver/atari_cert.cpp):
  [0,m,c1..]  W: o jogador a mover força a captura (h meios-lances); m = lance; ci = nó W por
              resposta legal (ordem crescente do índice do ponto); m captura => sem filhos.
  [1,[m,r,id,...]]  N: o jogador a mover NÃO força a captura; um triplo por lance legal (ordem
              crescente): r = resposta do defensor (-1 = sem resposta legal => empate),
              id = nó N da posição seguinte, ou -2 se a resposta r captura.
  [2]         N trivial: sem lance de captura (h<=2) ou sem lance legal.
  [3]         N pelo Lema R (limite de liberdades + tenuki em pontos livres), h = 3, 5, 7.
  [4,r,id]    B: WIN_m(h) falso — resposta r (captura => id=-2; -1 => sem resposta).
  [5,c1..]    A: WIN_m(h) verdadeiro — um nó W por resposta legal do defensor.
  [6]         B trivial para h=1 (m não captura).
Reivindicações [tipo, m, h, verdade, nó] com tipo 0 = WIN_m(h) (ply 1 = m), 1 = LOSE_m(h).
"""
from __future__ import annotations

import argparse
import gzip
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rules_ref import ALL, CELLS, NEIGH, NBM, board_to_bits, fast_legal_moves, groups, place, pop  # noqa: E402


class VerifyError(Exception):
    pass


class Verifier:
    def __init__(self, nodes: list, rules: str):
        self.nodes = nodes
        self.rules = rules
        self.pos_cache: dict = {}
        self.done: set = set()
        self.steps = 0

    # --- posições
    def _info(self, b: int, w: int):
        k = (b, w)
        v = self.pos_cache.get(k)
        if v is None:
            if len(self.pos_cache) > 200000:
                self.pos_cache.clear()
            v = groups(b, w)
            self.pos_cache[k] = v
        return v

    def legal(self, b: int, w: int, stm: int):
        return fast_legal_moves(b, w, stm, self.rules, self._info(b, w))

    # --- Lema R (implementação própria do verificador)
    def lemma(self, b: int, w: int, stm: int, h: int) -> bool:
        r = (h + 1) // 2
        if r < 2 or r > 4:
            return False
        gs, _ = self._info(b, w)
        d = 1 - stm
        for g in gs:
            if g[0] == d and pop(g[2]) < r + 1:
                return False
        occ = b | w
        cnt = {2: 0, 3: 0, 4: 0}
        emp = ~occ & ALL
        while emp:
            low = emp & -emp
            emp ^= low
            p = low.bit_length() - 1
            if NBM[p] & occ == 0:
                cnt[len(NEIGH[p])] += 1
        for j in range(1, r):
            need = 5 * (2 * j - 1) + 1
            have = sum(cnt[dg] for dg in (2, 3, 4) if dg >= r - j + 1)
            if have < need:
                return False
        return True

    # --- afirmações
    def W(self, b: int, w: int, stm: int, h: int, nid: int):
        """canWin(posição, h) é verdadeiro."""
        if h % 2 == 0:
            h -= 1
        key = (b, w, stm, h, nid, 0)
        if key in self.done:
            return
        node = self.nodes[nid]
        if node[0] != 0:
            raise VerifyError(f"nó {nid}: esperado W, obtido {node[0]}")
        m = node[1]
        legal = dict(self.legal(b, w, stm))
        if m not in legal:
            raise VerifyError(f"W: lance {m} ilegal")
        if legal[m]:
            if len(node) != 2:
                raise VerifyError("W: lance de captura com filhos")
            self.done.add(key)
            return
        if h < 3:
            raise VerifyError("W: sem captura e horizonte < 3")
        nb, nw = place(b, w, stm, m)
        replies = self.legal(nb, nw, 1 - stm)
        if not replies:
            raise VerifyError("W: sem respostas legais (empate)")
        children = node[2:]
        if len(children) != len(replies):
            raise VerifyError("W: número de filhos != respostas legais")
        for (r, rcap), cid in zip(replies, children):
            if rcap:
                raise VerifyError("W: o defensor captura")
            qb, qw = place(nb, nw, 1 - stm, r)
            self.W(qb, qw, stm, h - 2, cid)
        self.done.add(key)

    def N(self, b: int, w: int, stm: int, h: int, nid: int):
        """O jogador a mover NÃO força a captura em h meios-lances."""
        if h % 2 == 0:
            h -= 1
        key = (b, w, stm, h, nid, 1)
        if key in self.done:
            return
        node = self.nodes[nid]
        legal = self.legal(b, w, stm)
        kind = node[0]
        if kind == 2:
            if any(c for _, c in legal):
                raise VerifyError("N[2]: há captura")
            if h >= 3 and legal:
                raise VerifyError("N[2]: horizonte >= 3 com lances legais")
        elif kind == 3:
            if any(c for _, c in legal):
                raise VerifyError("N[3]: há captura")
            if not self.lemma(b, w, stm, h):
                raise VerifyError("N[3]: Lema R não se aplica")
        elif kind == 1:
            if h < 3:
                raise VerifyError("N[1] com h<3")
            tr = node[1]
            if len(tr) != 3 * len(legal):
                raise VerifyError("N: triplos != lances legais")
            for i, (m, cap) in enumerate(legal):
                if cap:
                    raise VerifyError("N: captura disponível")
                if tr[3 * i] != m:
                    raise VerifyError("N: lance fora de ordem")
                r, cid = tr[3 * i + 1], tr[3 * i + 2]
                nb, nw = place(b, w, stm, m)
                self._refute_reply(nb, nw, stm, h, r, cid)
        else:
            raise VerifyError(f"nó {nid}: esperado N, obtido {kind}")
        self.done.add(key)

    def _refute_reply(self, nb: int, nw: int, stm: int, h: int, r: int, cid: int):
        """Após o lance do atacante (nb,nw; defensor a mover): r refuta o horizonte h."""
        replies = dict(self.legal(nb, nw, 1 - stm))
        if r == -1:
            if replies:
                raise VerifyError("refutação: -1 mas há respostas legais")
            return
        if r not in replies:
            raise VerifyError(f"refutação: resposta {r} ilegal")
        if replies[r]:
            return  # o defensor captura
        qb, qw = place(nb, nw, 1 - stm, r)
        self.N(qb, qw, stm, h - 2, cid)

    def A(self, b: int, w: int, stm: int, m: int, h: int, nid: int):
        """WIN_m(h) verdadeiro para m não-captura: nó A."""
        node = self.nodes[nid]
        if node[0] != 5:
            raise VerifyError("A: tipo errado")
        nb, nw = place(b, w, stm, m)
        replies = self.legal(nb, nw, 1 - stm)
        if not replies:
            raise VerifyError("A: sem respostas legais")
        children = node[1:]
        if len(children) != len(replies):
            raise VerifyError("A: filhos != respostas")
        for (r, rcap), cid in zip(replies, children):
            if rcap:
                raise VerifyError("A: o defensor captura")
            qb, qw = place(nb, nw, 1 - stm, r)
            self.W(qb, qw, stm, h - 2, cid)

    def B(self, b: int, w: int, stm: int, m: int, h: int, nid: int):
        """WIN_m(h) falso para m não-captura."""
        node = self.nodes[nid]
        nb, nw = place(b, w, stm, m)
        if node[0] == 6:
            if h != 1:
                raise VerifyError("B[6] só para h=1")
            return
        if node[0] != 4 or h < 3:
            raise VerifyError("B: tipo errado")
        self._refute_reply(nb, nw, stm, h, node[1], node[2])


def derive_sigs(v: Verifier, board: str, stm: int, hmax: int, claims: list):
    b, w = board_to_bits(board)
    legal = v.legal(b, w, stm)
    legal_d = dict(legal)
    wtrue, wfalse, ltrue, lfalse = {}, {}, {}, {}
    for kind, m, h, truth, nid in claims:
        if m not in legal_d:
            raise VerifyError(f"reivindicação com lance ilegal {m}")
        nb, nw = place(b, w, stm, m)
        cap = legal_d[m]
        if kind == 0:
            if truth:
                if cap:
                    if h != 1:
                        raise VerifyError("captura: reivindicação WIN != 1")
                else:
                    if h < 3 or h % 2 == 0:
                        raise VerifyError("WIN verdadeiro com h inválido")
                    v.A(b, w, stm, m, h, nid)
                wtrue[m] = min(wtrue.get(m, 99), h)
            else:
                if cap:
                    raise VerifyError("WIN falso para lance de captura")
                if h % 2 == 0:
                    raise VerifyError("WIN falso com h par")
                v.B(b, w, stm, m, h, nid)
                wfalse[m] = max(wfalse.get(m, 0), h)
        else:
            if cap:
                raise VerifyError("LOSE para lance de captura")
            if h % 2 == 1 or h < 2:
                raise VerifyError("LOSE com h inválido")
            if truth:
                v.W(nb, nw, 1 - stm, h - 1, nid)
                ltrue[m] = min(ltrue.get(m, 99), h)
            else:
                v.N(nb, nw, 1 - stm, h - 1, nid)
                lfalse[m] = max(lfalse.get(m, 0), h)
    h_odd = hmax if hmax % 2 == 1 else hmax - 1
    h_even = hmax if hmax % 2 == 0 else hmax - 1
    sigs: dict[int, str] = {}
    for m, cap in legal:
        dw = wtrue.get(m)
        if cap:
            if dw != 1:
                raise VerifyError("captura sem reivindicação")
        else:
            if dw is None:
                if wfalse.get(m, 0) < h_odd:
                    raise VerifyError(f"lance {m}: WIN não coberto até {h_odd}")
            else:
                if dw > 1 and wfalse.get(m, 0) < dw - 2:
                    raise VerifyError(f"lance {m}: falta WIN falso em {dw - 2}")
        dl = ltrue.get(m)
        if not cap:
            if dl is None:
                if h_even >= 2 and lfalse.get(m, 0) < h_even:
                    raise VerifyError(f"lance {m}: LOSE não coberto até {h_even}")
            else:
                if dl > 2 and lfalse.get(m, 0) < dl - 2:
                    raise VerifyError(f"lance {m}: falta LOSE falso em {dl - 2}")
            if dw is not None and dl is not None:
                raise VerifyError("WIN e LOSE simultâneos")
        s = ""
        for h in range(1, hmax + 1):
            if dw is not None and dw <= h:
                s += "W"
            elif dl is not None and dl <= h:
                s += "L"
            else:
                s += "O"
        sigs[m] = s
    return sigs


def verify_item(item: dict) -> dict:
    """Verifica um item do corpus. Devolve {'ok': bool, 'error': str, 'steps': int}."""
    from motifs import classify
    try:
        board, stm_s, rules = item["board"], item["toMove"], item["rulesVersion"]
        rules = "2027" if rules == "crjm-2027" else "legacy"
        stm = 0 if stm_s == "B" else 1
        cert = item["certificate"]
        v = Verifier(cert["nodes"], rules)
        sigs = derive_sigs(v, board, stm, item["hmax"], cert["claims"])
        for mv in item["moves"]:
            if sigs.get(mv["m"]) != mv["sig"]:
                raise VerifyError(f"assinatura do lance {mv['m']}: {sigs.get(mv['m'])} != {mv['sig']}")
        if len(sigs) != len(item["moves"]):
            raise VerifyError("número de lances legais difere")
        res = classify(item["motif"], board, stm, rules, sigs)
        if not res.get("ok"):
            raise VerifyError(f"motivo não satisfeito: {res.get('reason')}")
        if sorted(res["correct"]) != sorted(item["correctMoves"]):
            raise VerifyError("conjunto de lances correctos difere")
        # histórico legal
        from rules_ref import replay
        b, w, stm_h, state = replay(item["history"], rules)
        if (b, w) != board_to_bits(board) or stm_h != stm or state != "a-jogar":
            raise VerifyError("o histórico não reproduz a posição")
        return {"ok": True, "error": "", "steps": v.steps, "nodes": len(cert["nodes"])}
    except VerifyError as e:
        return {"ok": False, "error": str(e)}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


def _work(line: str):
    item = json.loads(line)
    r = verify_item(item)
    r["id"] = item.get("id")
    return r


def _extra_checks(item: dict) -> str:
    """Coerência dos campos de interface (board/toPlay/lastMove/solutions) com a posição."""
    arr = item["boardArray"]
    if "".join(".XO"[v] for v in arr) != item["board"]:
        return "boardArray != board"
    if item["toPlay"] != (1 if item["toMove"] == "B" else 2):
        return "toPlay incoerente"
    if item["lastMove"] != item["history"][-1]:
        return "lastMove != último lance do historial"
    if item["solutions"] != item["correctMoves"]:
        return "solutions != correctMoves"
    return ""


def load_items(item_files, cert_files):
    certs = {}
    for f in cert_files:
        op = gzip.open if f.endswith(".gz") else open
        with op(f, "rt") as fh:
            for ln in fh:
                if ln.strip():
                    c = json.loads(ln)
                    certs[c["id"]] = c["certificate"]
    lines = []
    for f in item_files:
        with open(f) as fh:
            for ln in fh:
                if not ln.strip():
                    continue
                it = json.loads(ln)
                it["certificate"] = certs[it["id"]]
                lines.append(json.dumps(it, separators=(",", ":")))
    return lines


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dir", action="append", help="directório de partição (items.jsonl + certs.jsonl.gz)")
    ap.add_argument("--items", action="append", default=[])
    ap.add_argument("--certs", action="append", default=[])
    ap.add_argument("--jobs", type=int, default=8)
    ap.add_argument("--report", help="escreve relatório JSON")
    args = ap.parse_args()
    for d in args.dir or []:
        args.items.append(str(Path(d) / "items.jsonl"))
        args.certs.append(str(Path(d) / "certs.jsonl.gz"))
    lines = load_items(args.items, args.certs)
    with ProcessPoolExecutor(args.jobs) as ex:
        results = list(ex.map(_work, lines, chunksize=1))
    for ln, r in zip(lines, results):
        if r["ok"]:
            e = _extra_checks(json.loads(ln))
            if e:
                r.update(ok=False, error=e)
    bad = [r for r in results if not r["ok"]]
    print(f"verificados {len(results)} itens: {len(results) - len(bad)} OK, {len(bad)} falhas")
    for r in bad[:20]:
        print("  FALHA", r["id"], r["error"])
    if args.report:
        Path(args.report).write_text(json.dumps({"total": len(results), "failed": len(bad), "failures": bad,
                                                 "certNodes": sum(r.get("nodes", 0) for r in results)}, indent=1))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
