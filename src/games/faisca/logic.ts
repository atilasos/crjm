import type { Casa, Direcao, FaiscaState, Jogada } from './types';

const PASSOS: Record<Direcao, Casa> = {
  cima: { linha: -1, coluna: 0 }, direita: { linha: 0, coluna: 1 },
  baixo: { linha: 1, coluna: 0 }, esquerda: { linha: 0, coluna: -1 },
};

const DIRECOES = Object.keys(PASSOS) as Direcao[];
const DISTANCIAS = [1, 2, 3] as const;

export function criarEstadoInicial(): FaiscaState {
  return {
    tabuleiro: Array.from({ length: 5 }, () => Array(6).fill(null)),
    reservas: { jogador1: { 1: 5, 2: 5, 3: 5 }, jogador2: { 1: 5, 2: 5, 3: 5 } },
    jogadorAtual: 'jogador1', casaObrigatoria: null, estado: 'a-jogar',
  };
}

export function getDestino(jogada: Jogada): Casa {
  const passo = PASSOS[jogada.direcao];
  return {
    linha: jogada.casa.linha + passo.linha * jogada.distancia,
    coluna: jogada.casa.coluna + passo.coluna * jogada.distancia,
  };
}

export function colocarPeca(state: FaiscaState, jogada: Jogada): FaiscaState {
  if (!isJogadaValida(state, jogada)) return state;
  const tabuleiro = state.tabuleiro.map(row => [...row]);
  tabuleiro[jogada.casa.linha]![jogada.casa.coluna] = {
    jogador: state.jogadorAtual, distancia: jogada.distancia, direcao: jogada.direcao,
  };
  const next: FaiscaState = {
    ...state, tabuleiro, casaObrigatoria: getDestino(jogada),
    jogadorAtual: state.jogadorAtual === 'jogador1' ? 'jogador2' : 'jogador1',
    reservas: {
      ...state.reservas,
      [state.jogadorAtual]: { ...state.reservas[state.jogadorAtual], [jogada.distancia]: state.reservas[state.jogadorAtual][jogada.distancia] - 1 },
    },
  };
  if (!movesFrom(next, next.casaObrigatoria!, null)) next.estado = state.jogadorAtual === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2';
  return next;
}

export function isJogadaValida(state: FaiscaState, jogada: Jogada): boolean {
  if (state.estado !== 'a-jogar' || !PASSOS[jogada.direcao] || ![1, 2, 3].includes(jogada.distancia)) return false;
  const livre = (casa: Casa) => Number.isInteger(casa.linha) && Number.isInteger(casa.coluna)
    && state.tabuleiro[casa.linha]?.[casa.coluna] === null;
  if (!livre(jogada.casa) || !livre(getDestino(jogada))) return false;
  if (state.casaObrigatoria && (jogada.casa.linha !== state.casaObrigatoria.linha || jogada.casa.coluna !== state.casaObrigatoria.coluna)) return false;
  return state.reservas[state.jogadorAtual][jogada.distancia] > 0;
}

// A null output is a mobility check and stops at the first legal arrow.
function movesFrom(state: FaiscaState, casa: Casa, moves: Jogada[] | null): boolean {
  const { linha, coluna } = casa;
  if (!Number.isInteger(linha) || !Number.isInteger(coluna) || state.tabuleiro[linha]?.[coluna] !== null) return false;
  const reserve = state.reservas[state.jogadorAtual];
  for (const distancia of DISTANCIAS) {
    if (!(reserve[distancia] > 0)) continue;
    for (const direcao of DIRECOES) {
      const passo = PASSOS[direcao];
      if (state.tabuleiro[linha + passo.linha * distancia]?.[coluna + passo.coluna * distancia] !== null) continue;
      if (!moves) return true;
      moves.push({ casa, distancia, direcao });
    }
  }
  return false;
}

export function getJogadasValidas(state: FaiscaState): Jogada[] {
  const moves: Jogada[] = [];
  if (state.estado !== 'a-jogar') return moves;
  if (state.casaObrigatoria) {
    movesFrom(state, state.casaObrigatoria, moves);
  } else {
    state.tabuleiro.forEach((row, linha) => {
      for (let coluna = 0; coluna < row.length; coluna++) {
        if (row[coluna] === null) movesFrom(state, { linha, coluna }, moves);
      }
    });
  }
  return moves;
}
