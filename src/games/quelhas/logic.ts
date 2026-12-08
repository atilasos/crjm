import { boardRow } from '../board-row';
import type { QuelhasState, Celula, Posicao, Segmento, Orientacao } from './types';
import type { GameMode, GameStatus, Player } from '../../types';
import { analyzeTurnCounts, searchBestMove } from './ai/engine';

const TAMANHO_TABULEIRO = 10;
const COMPRIMENTO_MINIMO = 2;
// Tempo máximo de pesquisa por jogada (ms) — ~2.5s para deixar margem
const TEMPO_MAXIMO_JOGADA = 2500;

/** Run máximo de células vazias numa coluna (vertical) ou linha (horizontal). */
export interface Bloco {
  inicio: number;        // Linha (vertical) ou coluna (horizontal) inicial
  comprimento: number;
  indiceFixo: number;    // Coluna (vertical) ou linha (horizontal)
  orientacao: Orientacao;
  exclusivo: boolean;    // true se nenhuma célula pertence a blocos do adversário
}

export interface MetricasJogador {
  blocos: Bloco[];
  min: number;           // n.º de blocos (cada um pode ser consumido numa jogada)
  max: number;           // soma de floor(comprimento/2)
  minExclusivo: number;
  maxExclusivo: number;
  minPartilhado: number;
  maxPartilhado: number;
}

export interface MetricasCompletas {
  vertical: MetricasJogador;
  horizontal: MetricasJogador;
}

export interface IntervalosJogadas {
  minJogadasIA: number;
  maxJogadasIA: number;
  minJogadasAdversario: number;
  maxJogadasAdversario: number;
}

const outro = (jogador: Player): Player => (jogador === 'jogador1' ? 'jogador2' : 'jogador1');

/** Casa `pos` da faixa `lane`: vertical percorre colunas, horizontal percorre linhas. */
const celula = (ori: Orientacao, lane: number, pos: number): Posicao =>
  ori === 'vertical' ? { linha: pos, coluna: lane } : { linha: lane, coluna: pos };

const segmento = (ori: Orientacao, lane: number, pos: number, comprimento: number): Segmento =>
  ({ inicio: celula(ori, lane, pos), comprimento, orientacao: ori });

/** Visita cada run vazio (comprimento ≥ 2) por faixa, pela ordem de varrimento. */
function paraCadaRun(tabuleiro: Celula[][], ori: Orientacao, visit: (lane: number, inicio: number, comprimento: number) => void): void {
  const vertical = ori === 'vertical';
  for (let lane = 0; lane < TAMANHO_TABULEIRO; lane++) {
    const row = vertical ? null : boardRow(tabuleiro, lane);
    let inicio = -1;
    for (let pos = 0; pos <= TAMANHO_TABULEIRO; pos++) {
      const vazia = pos < TAMANHO_TABULEIRO && (row ? row[pos] : boardRow(tabuleiro, pos)[lane]) === 'vazia';
      if (vazia && inicio === -1) inicio = pos;
      else if (!vazia && inicio !== -1) {
        if (pos - inicio >= COMPRIMENTO_MINIMO) visit(lane, inicio, pos - inicio);
        inicio = -1;
      }
    }
  }
}

export function extrairBlocos(tabuleiro: Celula[][], orientacao: Orientacao): Bloco[] {
  const blocos: Bloco[] = [];
  paraCadaRun(tabuleiro, orientacao, (indiceFixo, inicio, comprimento) =>
    blocos.push({ inicio, comprimento, indiceFixo, orientacao, exclusivo: false }));
  return blocos;
}

const chavesBloco = (b: Bloco): number[] => Array.from({ length: b.comprimento }, (_, i) => {
  const c = celula(b.orientacao, b.indiceFixo, b.inicio + i);
  return c.linha * TAMANHO_TABULEIRO + c.coluna;
});

/** Um bloco é exclusivo se NENHUMA das suas células pertence a um bloco do adversário. */
export function classificarBlocos(blocosMeus: Bloco[], blocosAdversario: Bloco[]): Bloco[] {
  const ocupadasAdv = new Set(blocosAdversario.flatMap(chavesBloco));
  return blocosMeus.map((bloco) => ({ ...bloco, exclusivo: chavesBloco(bloco).every((k) => !ocupadasAdv.has(k)) }));
}

export function calcularMetricasDeBlocos(blocos: Bloco[]): MetricasJogador {
  const m: MetricasJogador = { blocos, min: 0, max: 0, minExclusivo: 0, maxExclusivo: 0, minPartilhado: 0, maxPartilhado: 0 };
  for (const bloco of blocos) {
    const max = Math.floor(bloco.comprimento / 2);
    m.min += 1;
    m.max += max;
    if (bloco.exclusivo) { m.minExclusivo += 1; m.maxExclusivo += max; }
    else { m.minPartilhado += 1; m.maxPartilhado += max; }
  }
  return m;
}

export function calcularMetricasCompletas(tabuleiro: Celula[][]): MetricasCompletas {
  const v = extrairBlocos(tabuleiro, 'vertical');
  const h = extrairBlocos(tabuleiro, 'horizontal');
  return {
    vertical: calcularMetricasDeBlocos(classificarBlocos(v, h)),
    horizontal: calcularMetricasDeBlocos(classificarBlocos(h, v)),
  };
}

/** '.' = vazia, '#' = ocupada. */
export function parseTabuleiroASCII(ascii: string): Celula[][] {
  const linhas = ascii.trim().split('\n');
  return Array.from({ length: TAMANHO_TABULEIRO }, (_, i) =>
    Array.from({ length: TAMANHO_TABULEIRO }, (_, j): Celula => ((linhas[i] || '')[j] === '#' ? 'ocupada' : 'vazia')));
}

export function criarTabuleiroInicial(): Celula[][] {
  return Array.from({ length: TAMANHO_TABULEIRO }, () => Array<Celula>(TAMANHO_TABULEIRO).fill('vazia'));
}

export function getOrientacaoJogador(state: QuelhasState, jogador: Player): Orientacao {
  return jogador === 'jogador1' ? state.orientacaoJogador1 : state.orientacaoJogador2;
}

export function calcularJogadasValidas(tabuleiro: Celula[][], orientacao: Orientacao): Segmento[] {
  const jogadas: Segmento[] = [];
  paraCadaRun(tabuleiro, orientacao, (lane, inicio, comprimentoMax) => {
    for (let comp = COMPRIMENTO_MINIMO; comp <= comprimentoMax; comp++) {
      for (let start = inicio; start <= inicio + comprimentoMax - comp; start++) {
        jogadas.push(segmento(orientacao, lane, start, comp));
      }
    }
  });
  return jogadas;
}

export function criarEstadoInicial(modo: GameMode): QuelhasState {
  const tabuleiro = criarTabuleiroInicial();
  return {
    tabuleiro,
    modo,
    jogadorAtual: 'jogador1', // Jogador 1 começa (inicialmente Vertical)
    estado: 'a-jogar',
    segmentoPreview: null,
    jogadasValidas: calcularJogadasValidas(tabuleiro, 'vertical'),
    primeiraJogada: true,
    orientacaoJogador1: 'vertical',
    orientacaoJogador2: 'horizontal',
    trocaDisponivel: false,
    trocaEfetuada: false,
  };
}

const mesmoSegmento = (a: Segmento, b: Segmento): boolean =>
  a.inicio.linha === b.inicio.linha && a.inicio.coluna === b.inicio.coluna &&
  a.comprimento === b.comprimento && a.orientacao === b.orientacao;

export function isSegmentoValido(state: QuelhasState, segmento: Segmento): boolean {
  return state.jogadasValidas.some((s) => mesmoSegmento(s, segmento));
}

export function colocarSegmento(state: QuelhasState, segmento: Segmento): QuelhasState {
  if (!isSegmentoValido(state, segmento)) return state;

  const novoTabuleiro = state.tabuleiro.map((linha) => [...linha]);
  for (const c of getCelulasSegmento(segmento)) boardRow(novoTabuleiro, c.linha)[c.coluna] = 'ocupada';

  const proximoJogador = outro(state.jogadorAtual);
  const jogadasProximoJogador = calcularJogadasValidas(novoTabuleiro, getOrientacaoJogador(state, proximoJogador));

  // MISÈRE: se o próximo jogador NÃO tem jogadas, ele GANHA (o atual foi o último a jogar).
  const novoEstado: GameStatus = jogadasProximoJogador.length === 0
    ? (proximoJogador === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2')
    : 'a-jogar';

  // Janela de troca: abre após a 1.ª jogada do jogador1; fecha após a 1.ª do jogador2 se não usada.
  let novaTrocaDisponivel = state.trocaDisponivel;
  if (state.jogadorAtual === 'jogador1' && state.primeiraJogada && !state.trocaEfetuada) novaTrocaDisponivel = true;
  else if (state.jogadorAtual === 'jogador2' && state.trocaDisponivel && !state.trocaEfetuada) novaTrocaDisponivel = false;

  return {
    ...state,
    tabuleiro: novoTabuleiro,
    jogadorAtual: proximoJogador,
    estado: novoEstado,
    segmentoPreview: null,
    jogadasValidas: jogadasProximoJogador,
    primeiraJogada: false,
    trocaDisponivel: novaTrocaDisponivel,
  };
}

export function atualizarPreview(state: QuelhasState, segmento: Segmento | null): QuelhasState {
  return { ...state, segmentoPreview: segmento };
}

/** Segmentos válidos do jogador atual que incluem `pos`. */
function segmentosComPosicao(state: QuelhasState, pos: Posicao): Segmento[] {
  const orientacao = getOrientacaoJogador(state, state.jogadorAtual);
  const vertical = orientacao === 'vertical';
  return state.jogadasValidas.filter((s) => {
    if (s.orientacao !== orientacao) return false;
    if (vertical) return s.inicio.coluna === pos.coluna && pos.linha >= s.inicio.linha && pos.linha < s.inicio.linha + s.comprimento;
    return s.inicio.linha === pos.linha && pos.coluna >= s.inicio.coluna && pos.coluna < s.inicio.coluna + s.comprimento;
  });
}

/** Menor segmento válido que inclui a posição clicada. */
export function getSegmentoParaPosicao(state: QuelhasState, pos: Posicao): Segmento | null {
  return segmentosComPosicao(state, pos).sort((a, b) => a.comprimento - b.comprimento)[0] ?? null;
}

export function isPosicaoInicioValida(state: QuelhasState, pos: Posicao): boolean {
  return segmentosComPosicao(state, pos).length > 0;
}

/** Segmento entre as duas casas clicadas pelo jogador (alinhadas na sua orientação). */
export function criarSegmentoEntrePosicoes(state: QuelhasState, posInicio: Posicao, posFim: Posicao): Segmento | null {
  const orientacao = getOrientacaoJogador(state, state.jogadorAtual);
  const vertical = orientacao === 'vertical';
  const lane = vertical ? posInicio.coluna : posInicio.linha;
  if (lane !== (vertical ? posFim.coluna : posFim.linha)) return null;
  const a = vertical ? posInicio.linha : posInicio.coluna;
  const b = vertical ? posFim.linha : posFim.coluna;
  const comprimento = Math.abs(a - b) + 1;
  if (comprimento < COMPRIMENTO_MINIMO) return null;
  const seg = segmento(orientacao, lane, Math.min(a, b), comprimento);
  return isSegmentoValido(state, seg) ? seg : null;
}

/** Regra de troca: consome o turno de quem a anuncia e passa a vez ao adversário. */
export function trocarOrientacoes(state: QuelhasState): QuelhasState {
  if (!state.trocaDisponivel || state.estado !== 'a-jogar') return state;
  const orientacaoJogador1 = state.orientacaoJogador2;
  const orientacaoJogador2 = state.orientacaoJogador1;
  const jogadorAtual = outro(state.jogadorAtual);
  return {
    ...state,
    jogadorAtual,
    orientacaoJogador1,
    orientacaoJogador2,
    jogadasValidas: calcularJogadasValidas(state.tabuleiro, jogadorAtual === 'jogador1' ? orientacaoJogador1 : orientacaoJogador2),
    segmentoPreview: null,
    trocaDisponivel: false,
    trocaEfetuada: true,
  };
}

export function recusarTroca(state: QuelhasState): QuelhasState {
  return state.trocaDisponivel ? { ...state, trocaDisponivel: false } : state;
}

/** Swapping consumes the turn. Horizontal plays next in either case, but
 * becomes the human's orientation if the computer swaps to vertical.
 */
export function decidirTrocaComputador(state: QuelhasState): boolean {
  if (!state.trocaDisponivel) return false;
  const horizontal = searchBestMove(state.tabuleiro, 'horizontal', {
    timeBudgetMs: 40, maxDepth: 2, topN: 0, scoreDelta: 0,
  });
  return horizontal.score < 0;
}

const encodeMove = (s: Segmento): number =>
  (s.inicio.linha * TAMANHO_TABULEIRO + s.inicio.coluna) | (s.comprimento << 7) | ((s.orientacao === 'vertical' ? 0 : 1) << 11);

const splitScore = (L: number, offset: number, k: number): number => {
  const left = offset;
  const right = L - (offset + k);
  const wasted = (left === 1 ? 1 : 0) + (right === 1 ? 1 : 0);
  return 10 * ((left >= 2 ? 1 : 0) + (right >= 2 ? 1 : 0)) - 3 * wasted - Math.abs(left - right) * 0.2;
};

/**
 * Candidatos estratégicos por bloco (reduz o branching factor): runs pequenos geram tudo;
 * runs longos geram extremidades, quase-totais, o melhor split central e amostras por quartis.
 */
export function gerarCandidatos(tabuleiro: Celula[][], orientacao: Orientacao): Segmento[] {
  const candidatos: Segmento[] = [];
  const vistos = new Set<number>();

  for (const { inicio, comprimento: L, indiceFixo, orientacao: ori } of extrairBlocos(tabuleiro, orientacao)) {
    const add = (offset: number, k: number) => {
      const seg = segmento(ori, indiceFixo, inicio + offset, k);
      const id = encodeMove(seg);
      if (!vistos.has(id)) { vistos.add(id); candidatos.push(seg); }
    };

    if (L <= 6) {
      for (let k = COMPRIMENTO_MINIMO; k <= L; k++) for (let offset = 0; offset <= L - k; offset++) add(offset, k);
      continue;
    }

    for (const k of [2, 3]) { add(0, k); add(L - k, k); }
    add(0, L);
    add(0, L - 1);
    add(1, L - 1);

    let best: { score: number; offset: number; k: number } | null = null;
    for (const k of [2, 3, 4]) {
      const center = Math.floor((L - k) / 2);
      for (const offset of [center - 1, center, center + 1].filter((o) => o >= 0 && o <= L - k)) {
        const score = splitScore(L, offset, k);
        if (!best || score > best.score) best = { score, offset, k };
      }
    }
    if (best) add(best.offset, best.k);

    for (const offset of new Set([0, Math.floor(L / 4), Math.floor(L / 2), Math.floor((3 * L) / 4), L - 2])) {
      for (const k of [2, 3, 4]) if (offset >= 0 && offset <= L - k) add(offset, k);
    }
  }

  return candidatos;
}

export function escolherMelhorJogadaIA(
  tabuleiro: Celula[][],
  orientacaoIA: Orientacao,
  _orientacaoAdv: Orientacao,
  tempoLimiteMs: number = TEMPO_MAXIMO_JOGADA,
): Segmento | null {
  return searchBestMove(tabuleiro, orientacaoIA, { timeBudgetMs: tempoLimiteMs, maxDepth: 18, topN: 0, scoreDelta: 0 }).bestMove;
}

/** IA do computador (misère) — alpha-beta do motor bitboard. */
export function jogadaComputador(state: QuelhasState): QuelhasState {
  const jogadas = state.jogadasValidas;
  if (jogadas.length === 0) return state;
  const minhaOrientacao = getOrientacaoJogador(state, state.jogadorAtual);
  const jogada = jogadas.length === 1
    ? jogadas[0]
    : escolherMelhorJogadaIA(state.tabuleiro, minhaOrientacao, getOrientacaoJogador(state, outro(state.jogadorAtual)))
      ?? gerarCandidatos(state.tabuleiro, minhaOrientacao)[0] ?? jogadas[0];
  if (jogada === undefined) throw new TypeError('Computer move is missing.');
  return colocarSegmento(state, jogada);
}

/** Current turn capacities. Shared runs may change after either player's move. */
export function calcularIntervalosJogadas(
  tabuleiro: Celula[][],
  orientacaoIA: Orientacao,
  orientacaoAdversario: Orientacao,
): IntervalosJogadas {
  const counts = analyzeTurnCounts(tabuleiro);
  return {
    minJogadasIA: counts[orientacaoIA].min,
    maxJogadasIA: counts[orientacaoIA].max,
    minJogadasAdversario: counts[orientacaoAdversario].min,
    maxJogadasAdversario: counts[orientacaoAdversario].max,
  };
}

/**
 * Avaliação misère por métricas de blocos exclusivos/partilhados: quem tem reserva exclusiva
 * ou flexibilidade de paridade obriga o adversário a fazer a última jogada.
 * @returns Pontuação: maior = melhor para a IA.
 */
export function avaliarPosicaoMisere(
  tabuleiroAposJogada: Celula[][],
  orientacaoIA: Orientacao,
  _orientacaoAdversario: Orientacao,
  jogadasImediatasAdv: number,
  jogadasImediatasIA: number,
): number {
  if (jogadasImediatasAdv === 0) return -10000; // IA foi a última a jogar: perde
  if (jogadasImediatasIA === 0) return 10000;   // o adversário fará a última: IA ganha

  const metricas = calcularMetricasCompletas(tabuleiroAposJogada);
  const minha = orientacaoIA === 'vertical' ? metricas.vertical : metricas.horizontal;
  const adv = orientacaoIA === 'vertical' ? metricas.horizontal : metricas.vertical;
  const minhaFlex = minha.max - minha.min;
  const advFlex = adv.max - adv.min;
  let pontuacao = 0;

  // 1. Controlo absoluto: as exclusivas de um cobrem todas as jogadas do outro.
  if (minha.maxExclusivo >= adv.max && minha.maxExclusivo > 0) pontuacao += 8000 + (minha.maxExclusivo - adv.max) * 500;
  else if (adv.maxExclusivo >= minha.max && adv.maxExclusivo > 0) pontuacao -= 8000 + (adv.maxExclusivo - minha.max) * 500;

  // 2–4. Endgame: paridade, pressão de tempo e reserva exclusiva.
  if (minha.max + adv.max <= 20) {
    if (minhaFlex > advFlex) pontuacao += 3000 + (minhaFlex - advFlex) * 200;
    else if (advFlex > minhaFlex) pontuacao -= 3000 + (advFlex - minhaFlex) * 200;
    else if (minhaFlex === 0) pontuacao += (minha.min + adv.min) % 2 === 1 ? -2000 : 2000;

    pontuacao += (adv.min - minha.min) * 400;

    if (minha.minExclusivo > 0 && adv.minExclusivo === 0) pontuacao += 2500;
    else if (adv.minExclusivo > 0 && minha.minExclusivo === 0) pontuacao -= 2500;
  }

  // 5. Heurísticas gerais para posições abertas.
  pontuacao += (minha.maxExclusivo - adv.maxExclusivo) * 80;
  pontuacao += (minhaFlex - advFlex) * 60;
  const eficienciaAdv = adv.min > 0 ? adv.max / adv.min : 0;
  const eficienciaIA = minha.min > 0 ? minha.max / minha.min : 0;
  pontuacao += Math.floor((eficienciaIA - eficienciaAdv) * 30);
  if (minha.maxExclusivo < adv.max) pontuacao -= minha.min * 20;

  return pontuacao;
}

export function getCelulasSegmento(segmento: Segmento): Posicao[] {
  return Array.from({ length: segmento.comprimento }, (_, i) =>
    segmento.orientacao === 'vertical'
      ? { linha: segmento.inicio.linha + i, coluna: segmento.inicio.coluna }
      : { linha: segmento.inicio.linha, coluna: segmento.inicio.coluna + i });
}
