import type { GameMode, Player, GameStatus } from '../../types';

// Atari Go (Capture Go) - Variante simplificada do Go
// - Tabuleiro 9×9 (joga-se nas interseções)
// - Pretas jogam primeiro
// - Objetivo: ser o primeiro a efetuar QUALQUER captura
// - Grupo: conjunto de peças da mesma cor ligadas ortogonalmente
// - Liberdade: interseção vazia adjacente a um grupo
// - Captura: quando um grupo fica com 0 liberdades, é removido
// - Suicídio: proibido colocar peça onde o grupo resultante fica sem liberdades,
//   EXCETO se essa jogada captura peças adversárias

export type Celula = 'vazia' | 'preta' | 'branca';

export interface Posicao {
  linha: number;
  coluna: number;
}

export interface Grupo {
  cor: 'preta' | 'branca';
  pedras: Posicao[];
  liberdades: Posicao[];
}

/**
 * Versão de regras. Ausente = regras de torneio de 7ec367c7 (empate apenas por
 * ausência de lance legal, sem reserva de pedras). `crjm-2027` = convenção de
 * treino do 11.º CRJM: 40 pedras por cor; quem captura com a 40.ª pedra ganha;
 * se o jogador seguinte já gastou as 40 pedras ou não tem colocação legal, é empate.
 * Só o portal e a arena a ativam explicitamente.
 */
export const REGRAS_CRJM_2027 = 'crjm-2027' as const;
export type AtariGoRulesVersion = typeof REGRAS_CRJM_2027;
export const PEDRAS_POR_COR = 40;

/** Motivo do empate nas regras `crjm-2027` (convenção do programa). */
export type MotivoEmpate = 'reserva-esgotada' | 'sem-lance-legal';

export interface AtariGoState {
  tabuleiro: Celula[][];
  modo: GameMode;
  jogadorAtual: Player; // jogador1 = Pretas, jogador2 = Brancas
  estado: GameStatus;
  jogadasValidas: Posicao[];
  ultimaJogada: Posicao | null;
  pedrasCapturadas: {
    pretas: number; // pedras pretas capturadas (pelo branco)
    brancas: number; // pedras brancas capturadas (pelo preto)
  };
  /** Ausente = regras legadas de torneio (ver REGRAS_CRJM_2027). */
  rulesVersion?: AtariGoRulesVersion;
  /** Só definido em empates de partidas `crjm-2027`. */
  motivoEmpate?: MotivoEmpate;
}

export const TAMANHO_TABULEIRO = 9;

