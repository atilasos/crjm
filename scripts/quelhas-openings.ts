import { calcularJogadasValidas, colocarSegmento, criarEstadoInicial, getOrientacaoJogador } from '../src/games/quelhas/logic';

export function seededOpening(seed: number) {
  let rng = seed >>> 0;
  const random = () => {
    rng = (rng + 0x6d2b79f5) >>> 0;
    let value = rng;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };

  let state = criarEstadoInicial('vs-computador');
  let plies = 0;
  while (plies < 4 && state.estado === 'a-jogar') {
    const legal = calcularJogadasValidas(state.tabuleiro, getOrientacaoJogador(state, state.jogadorAtual));
    if (legal.length === 0) break;
    const next = colocarSegmento(state, legal[Math.floor(random() * legal.length)]!);
    if (next.estado !== 'a-jogar') break;
    state = next;
    plies += 1;
  }
  return { state, plies };
}
