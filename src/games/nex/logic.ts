import { boardRow } from '../board-row';
import { 
  type NexState, type Celula, type Posicao, type Acao, type AcaoColocacao, type AcaoSubstituicao, 
  type AcaoEmCurso, type TipoAcao, LADO_TABULEIRO
} from './types';
import type { GameMode, GameStatus, Player } from '../../types';

// Direções dos 6 vizinhos hexagonais para grelha losango em coordenadas axiais
// Neste sistema (usado no rendering), os vizinhos são constantes para todas as células:
// - O tabuleiro é renderizado com: screen_x = (x+y)*scale, screen_y = (y-x)*scale
// - Isto cria um losango horizontal onde cada célula tem 6 vizinhos fixos
const DIRECOES_HEX = [
  { dx: 1, dy: 0 },   // Este (direita ao longo do eixo x)
  { dx: -1, dy: 0 },  // Oeste (esquerda ao longo do eixo x)
  { dx: 0, dy: 1 },   // Sul (baixo ao longo do eixo y)
  { dx: 0, dy: -1 },  // Norte (cima ao longo do eixo y)
  { dx: 1, dy: -1 },  // Nordeste (diagonal)
  { dx: -1, dy: 1 },  // Sudoeste (diagonal)
];

const SIZE = LADO_TABULEIRO;
const CELLS = SIZE * SIZE;
const xOf = Uint8Array.from({ length: CELLS }, (_, index) => Math.floor(index / SIZE));
const yOf = Uint8Array.from({ length: CELLS }, (_, index) => index % SIZE);
const neighbors = Array.from({ length: CELLS }, (_, index) => {
  const x = xOf[index]!, y = yOf[index]!;
  return getVizinhos({ x, y }).map(pos => pos.x * SIZE + pos.y);
});
const reached = new Uint32Array(CELLS);
const queue = new Uint8Array(CELLS);
let visitStamp = 0;

function startVisit(): number {
  visitStamp = (visitStamp + 1) >>> 0;
  if (visitStamp === 0) {
    reached.fill(0);
    visitStamp = 1;
  }
  return visitStamp;
}

// Obter vizinhos de uma posição
function getVizinhos(pos: Posicao): Posicao[] {
  return DIRECOES_HEX
    .map(dir => ({ x: pos.x + dir.dx, y: pos.y + dir.dy }))
    .filter(p => dentroDoTabuleiro(p));
}

// Verificar se posição está dentro do tabuleiro
function dentroDoTabuleiro(pos: Posicao): boolean {
  return pos.x >= 0 && pos.x < LADO_TABULEIRO && pos.y >= 0 && pos.y < LADO_TABULEIRO;
}

// Criar tabuleiro inicial vazio
export function criarTabuleiroInicial(): Celula[][] {
  return Array(LADO_TABULEIRO)
    .fill(null)
    .map(() => Array(LADO_TABULEIRO).fill('vazia'));
}

// Criar estado inicial do jogo
export function criarEstadoInicial(modo: GameMode): NexState {
  return {
    tabuleiro: criarTabuleiroInicial(),
    modo,
    jogadorAtual: 'jogador1', // Pretas começam
    estado: 'a-jogar',
    primeiraJogada: true,
    swapDisponivel: false,
    swapEfetuado: false,
    acaoEmCurso: criarAcaoEmCursoVazia(),
  };
}

// Criar ação em curso vazia
function criarAcaoEmCursoVazia(): AcaoEmCurso {
  return {
    tipo: null,
    posPropria: null,
    posNeutra: null,
    neutrasParaProprias: [],
    propriaParaNeutra: null,
  };
}

// Obter cor do jogador (considerando swap/pie rule)
export function getCorJogador(state: NexState, jogador: Player): 'preta' | 'branca' {
  if (!state.swapEfetuado) {
    return jogador === 'jogador1' ? 'preta' : 'branca';
  }
  return jogador === 'jogador1' ? 'branca' : 'preta';
}

// Verificar se jogador conectou as suas margens
// Layout do tabuleiro (losango horizontal):
//   - (0,0) está na ESQUERDA (W)
//   - (10,10) está na DIREITA (E)
//   - (10,0) está no TOPO (N)
//   - (0,10) está na BASE (S)
// Margens:
//   - y=0: borda NOROESTE (de W a N)
//   - y=10: borda SUDESTE (de S a E)
//   - x=0: borda SUDOESTE (de W a S)
//   - x=10: borda NORDESTE (de N a E)
// Segundo as regras:
//   - Preto: conecta Noroeste (y=0) a Sudeste (y=10)
//   - Branco: conecta Sudoeste (x=0) a Nordeste (x=10)
export function verificarVitoria(tabuleiro: Celula[][], cor: 'preta' | 'branca'): boolean {
  const mark = startVisit();
  const black = cor === 'preta';
  const goal = black ? yOf : xOf;
  let length = 0;
  for (let i = 0; i < SIZE; i++) {
    if ((black ? boardRow(tabuleiro, i)[0] : boardRow(tabuleiro, 0)[i]) !== cor) continue;
    const index = black ? i * SIZE : i;
    reached[index] = mark;
    queue[length++] = index;
  }
  for (let i = 0; i < length; i++) {
    const index = queue[i]!;
    if (goal[index] === SIZE - 1) return true;
    for (const next of neighbors[index]!) {
      if (reached[next] === mark || boardRow(tabuleiro, xOf[next]!)[yOf[next]!] !== cor) continue;
      reached[next] = mark;
      queue[length++] = next;
    }
  }
  return false;
}

// Executar ação de colocação
export function executarColocacao(state: NexState, acao: AcaoColocacao): NexState {
  const corJogador = getCorJogador(state, state.jogadorAtual);
  const novoTabuleiro = state.tabuleiro.map(linha => [...linha]);
  
  boardRow(novoTabuleiro, acao.posPropria.x)[acao.posPropria.y] = corJogador;
  boardRow(novoTabuleiro, acao.posNeutra.x)[acao.posNeutra.y] = 'neutra';
  
  return finalizarTurno(state, novoTabuleiro);
}

// Executar ação de substituição
export function executarSubstituicao(state: NexState, acao: AcaoSubstituicao): NexState {
  const corJogador = getCorJogador(state, state.jogadorAtual);
  const novoTabuleiro = state.tabuleiro.map(linha => [...linha]);
  
  // 2 neutras viram próprias
  boardRow(novoTabuleiro, acao.neutrasParaProprias[0].x)[acao.neutrasParaProprias[0].y] = corJogador;
  boardRow(novoTabuleiro, acao.neutrasParaProprias[1].x)[acao.neutrasParaProprias[1].y] = corJogador;
  
  // 1 própria vira neutra
  boardRow(novoTabuleiro, acao.propriaParaNeutra.x)[acao.propriaParaNeutra.y] = 'neutra';
  
  return finalizarTurno(state, novoTabuleiro);
}

// Finalizar turno após uma ação
function finalizarTurno(state: NexState, novoTabuleiro: Celula[][]): NexState {
  const corJogador = getCorJogador(state, state.jogadorAtual);
  
  // Verificar vitória
  let novoEstado: GameStatus = 'a-jogar';
  if (verificarVitoria(novoTabuleiro, corJogador)) {
    novoEstado = state.jogadorAtual === 'jogador1' ? 'vitoria-jogador1' : 'vitoria-jogador2';
  }
  
  const proximoJogador: Player = state.jogadorAtual === 'jogador1' ? 'jogador2' : 'jogador1';
  
  // Ativar swap após primeira jogada das Pretas
  const novoSwapDisponivel = state.primeiraJogada && state.jogadorAtual === 'jogador1';
  
  const estadoAposTurno: NexState = {
    ...state,
    tabuleiro: novoTabuleiro,
    jogadorAtual: proximoJogador,
    estado: novoEstado,
    primeiraJogada: false,
    swapDisponivel: novoSwapDisponivel,
    acaoEmCurso: criarAcaoEmCursoVazia(),
  };

  if (novoEstado !== 'a-jogar') return estadoAposTurno;
  return resolverFinalRaro(estadoAposTurno) ?? estadoAposTurno;
}

// Executar swap (trocar de cor)
export function executarSwap(state: NexState): NexState {
  if (!state.swapDisponivel) return state;

  // Regra da Torta (Pie rule): não altera o tabuleiro; troca as cores atribuídas aos jogadores
  // e consome o turno do jogador que escolheu o swap.
  const proximoJogador: Player = state.jogadorAtual === 'jogador1' ? 'jogador2' : 'jogador1';
  return {
    ...state,
    jogadorAtual: proximoJogador,
    swapDisponivel: false,
    swapEfetuado: true,
    acaoEmCurso: criarAcaoEmCursoVazia(),
  };
}

// Recusar swap
export function recusarSwap(state: NexState): NexState {
  if (!state.swapDisponivel) return state;
  
  return {
    ...state,
    swapDisponivel: false,
  };
}

// Selecionar tipo de ação
export function selecionarTipoAcao(state: NexState, tipo: TipoAcao): NexState {
  return {
    ...state,
    acaoEmCurso: {
      ...criarAcaoEmCursoVazia(),
      tipo,
    },
  };
}

// Adicionar posição à ação em curso
export function adicionarPosicaoAcao(state: NexState, pos: Posicao, tipoSelecao: 'propria' | 'neutra'): NexState {
  const acao = state.acaoEmCurso;
  
  if (acao.tipo === 'colocacao') {
    if (tipoSelecao === 'propria' && acao.posPropria === null) {
      return {
        ...state,
        acaoEmCurso: { ...acao, posPropria: pos },
      };
    } else if (tipoSelecao === 'neutra' && acao.posNeutra === null) {
      return {
        ...state,
        acaoEmCurso: { ...acao, posNeutra: pos },
      };
    }
  } else if (acao.tipo === 'substituicao') {
    if (tipoSelecao === 'neutra' && acao.neutrasParaProprias.length < 2) {
      return {
        ...state,
        acaoEmCurso: { 
          ...acao, 
          neutrasParaProprias: [...acao.neutrasParaProprias, pos] 
        },
      };
    } else if (tipoSelecao === 'propria' && acao.propriaParaNeutra === null) {
      return {
        ...state,
        acaoEmCurso: { ...acao, propriaParaNeutra: pos },
      };
    }
  }
  
  return state;
}

// Verificar se ação em curso está completa
export function isAcaoCompleta(acao: AcaoEmCurso): boolean {
  if (acao.tipo === 'colocacao') {
    return acao.posPropria !== null && acao.posNeutra !== null;
  } else if (acao.tipo === 'substituicao') {
    return acao.neutrasParaProprias.length === 2 && acao.propriaParaNeutra !== null;
  }
  return false;
}

// Converter ação em curso para Acao
export function converterAcaoEmCurso(acao: AcaoEmCurso): Acao | null {
  if (!isAcaoCompleta(acao)) return null;
  
  if (acao.tipo === 'colocacao') {
    return {
      tipo: 'colocacao',
      posPropria: acao.posPropria!,
      posNeutra: acao.posNeutra!,
    };
  } else if (acao.tipo === 'substituicao') {
    const [primeiraNeutra, segundaNeutra] = acao.neutrasParaProprias;
    if (primeiraNeutra === undefined || segundaNeutra === undefined) return null;
    return {
      tipo: 'substituicao',
      neutrasParaProprias: [primeiraNeutra, segundaNeutra],
      propriaParaNeutra: acao.propriaParaNeutra!,
    };
  }
  
  return null;
}

// Executar ação completa
export function executarAcao(state: NexState): NexState {
  const acao = converterAcaoEmCurso(state.acaoEmCurso);
  if (!acao) return state;
  
  if (acao.tipo === 'colocacao') {
    return executarColocacao(state, acao);
  } else {
    return executarSubstituicao(state, acao);
  }
}

// Cancelar ação em curso
export function cancelarAcao(state: NexState): NexState {
  return {
    ...state,
    acaoEmCurso: criarAcaoEmCursoVazia(),
  };
}

// Verificar se substituição é possível (existem 2+ neutras e 1+ próprias)
export function podeSubstituir(tabuleiro: Celula[][], jogador: Player, swapEfetuado = false): boolean {
  const corJogador =
    !swapEfetuado
      ? (jogador === 'jogador1' ? 'preta' : 'branca')
      : (jogador === 'jogador1' ? 'branca' : 'preta');
  let neutral = 0;
  let own = false;
  let possible = false;
  for (let x = 0; x < SIZE; x++) {
    const column = boardRow(tabuleiro, x);
    if (possible) continue;
    for (let y = 0; y < SIZE; y++) {
      const cell = column[y];
      if (cell === 'neutra') neutral++;
      else if (cell === corJogador) own = true;
      if (neutral >= 2 && own) {
        possible = true;
        break;
      }
    }
  }
  return possible;
}

// Contar casas vazias
function contarCasasVazias(tabuleiro: Celula[][]): number {
  let count = 0;
  for (let x = 0; x < LADO_TABULEIRO; x++) {
    const coluna = tabuleiro[x];
    if (coluna === undefined) throw new TypeError('Nex board column is missing.');
    for (let y = 0; y < LADO_TABULEIRO; y++) {
      if (coluna[y] === 'vazia') count++;
    }
  }
  return count;
}

function getPosicoesComCelula(tabuleiro: Celula[][], celula: Celula): Posicao[] {
  const posicoes: Posicao[] = [];
  for (let x = 0; x < LADO_TABULEIRO; x++) {
    const coluna = tabuleiro[x];
    if (coluna === undefined) throw new TypeError('Nex board column is missing.');
    for (let y = 0; y < LADO_TABULEIRO; y++) {
      if (coluna[y] === celula) posicoes.push({ x, y });
    }
  }
  return posicoes;
}

/**
 * Aplica uma das três convenções de fim publicadas para o Nex quando já não
 * existe uma ação normal. Devolve null enquanto o jogo puder prosseguir.
 */
export function resolverFinalRaro(state: NexState): NexState | null {
  if (state.estado !== 'a-jogar') return null;

  const vazias = getPosicoesComCelula(state.tabuleiro, 'vazia');
  const neutras = getPosicoesComCelula(state.tabuleiro, 'neutra');
  const isFinalRaro =
    (vazias.length === 1 && neutras.length === 0) ||
    (vazias.length === 0 && neutras.length === 1) ||
    (vazias.length === 1 && neutras.length === 1);

  if (!isFinalRaro) return null;

  const jogadorAtual = state.jogadorAtual;
  const adversario: Player = jogadorAtual === 'jogador1' ? 'jogador2' : 'jogador1';
  const corAtual = getCorJogador(state, jogadorAtual);
  const corAdversario = getCorJogador(state, adversario);
  const tabuleiro = state.tabuleiro.map(linha => [...linha]);

  const primeiraVazia = vazias[0];
  const primeiraNeutra = neutras[0];
  if (vazias.length === 1 && primeiraVazia !== undefined) {
    boardRow(tabuleiro, primeiraVazia.x)[primeiraVazia.y] = corAtual;
  }
  if (neutras.length === 1 && primeiraNeutra !== undefined) {
    boardRow(tabuleiro, primeiraNeutra.x)[primeiraNeutra.y] =
      vazias.length === 1 ? corAdversario : corAtual;
  }

  const vencedor = verificarVitoria(tabuleiro, corAtual)
    ? jogadorAtual
    : verificarVitoria(tabuleiro, corAdversario)
      ? adversario
      : null;

  return {
    ...state,
    tabuleiro,
    estado: vencedor === 'jogador1'
      ? 'vitoria-jogador1'
      : vencedor === 'jogador2'
        ? 'vitoria-jogador2'
        : 'empate',
    swapDisponivel: false,
    acaoEmCurso: criarAcaoEmCursoVazia(),
  };
}

// Verificar se colocação é possível (2+ casas vazias)
export function podeColocar(tabuleiro: Celula[][]): boolean {
  let empty = 0;
  for (let x = 0; x < SIZE; x++) {
    const column = boardRow(tabuleiro, x);
    if (empty === 2) continue;
    for (let y = 0; y < SIZE; y++) {
      if (column[y] === 'vazia' && ++empty === 2) break;
    }
  }
  return empty === 2;
}

const BUCKETS = 101;
const heads = new Int16Array(BUCKETS);
const links = new Int16Array(CELLS);

// Costs depend only on the entered cell. The first relaxation is therefore
// optimal, so each cell enters the circular priority queue at most once.
function calcularDistanciaMinima(tabuleiro: Celula[][], cor: 'preta' | 'branca'): number {
  const mark = startVisit();
  const black = cor === 'preta';
  const goal = black ? yOf : xOf;
  heads.fill(-1);

  for (let i = 0; i < SIZE; i++) {
    const index = black ? i * SIZE : i;
    const cell = boardRow(tabuleiro, xOf[index]!)[yOf[index]!];
    const bucket = cell === cor ? 0 : cell === 'vazia' || cell === 'neutra' ? 1 : 100;
    reached[index] = mark;
    links[index] = heads[bucket]!;
    heads[bucket] = index;
  }

  let pending = SIZE;
  let distance = 0;
  let bucket = 0;
  while (pending) {
    const index = heads[bucket]!;
    if (index < 0) {
      distance++;
      if (++bucket === BUCKETS) bucket = 0;
      continue;
    }
    heads[bucket] = links[index]!;
    pending--;
    if (goal[index] === SIZE - 1) return distance;
    for (const next of neighbors[index]!) {
      if (reached[next] === mark) continue;
      const cell = boardRow(tabuleiro, xOf[next]!)[yOf[next]!];
      let target = bucket + (cell === cor ? 0 : cell === 'vazia' || cell === 'neutra' ? 1 : 100);
      if (target >= BUCKETS) target -= BUCKETS;
      reached[next] = mark;
      links[next] = heads[target]!;
      heads[target] = next;
      pending++;
    }
  }
  return Infinity;
}

// IA do computador para Nex
export function jogadaComputador(state: NexState): NexState {
  const corJogador = getCorJogador(state, state.jogadorAtual);
  const corAdversario = corJogador === 'preta' ? 'branca' : 'preta';
  
  // Se swap disponível, decidir se deve fazer
  if (state.swapDisponivel) {
    // Pie rule: decidir se compensa trocar de cor (ficar com as Pretas)
    const distComoEstou = calcularDistanciaMinima(state.tabuleiro, corJogador);
    const distSeTrocar = calcularDistanciaMinima(state.tabuleiro, corAdversario);

    // Se a cor alternativa está significativamente melhor, fazer swap
    if (distSeTrocar + 1 < distComoEstou) {
      return executarSwap(state);
    }
    return recusarSwap(state);
  }
  
  // Avaliar se colocação ou substituição é melhor
  let melhorAcao: Acao | null = null;
  let melhorPontuacao = -Infinity;
  
  // Recolher todas as posições vazias
  const vazias: Posicao[] = [];
  for (let x = 0; x < LADO_TABULEIRO; x++) {
    for (let y = 0; y < LADO_TABULEIRO; y++) {
      if (boardRow(state.tabuleiro, x)[y] === 'vazia') {
        vazias.push({ x, y });
      }
    }
  }
  
  const tabTemp = state.tabuleiro.map(column => [...column]);
  if (vazias.length >= 2) {
    for (const posPropria of vazias) {
      const col = boardRow(tabTemp, posPropria.x);
      col[posPropria.y] = corJogador;
      const isWin = verificarVitoria(tabTemp, corJogador);
      col[posPropria.y] = 'vazia';
      if (isWin) {
        const posNeutra = (vazias[0] === posPropria ? vazias[1] : vazias[0])!;
        return executarColocacao(state, { tipo: 'colocacao', posPropria, posNeutra });
      }
    }

    const step = Math.ceil(vazias.length / 15);
    const distAdvAntesNeutra = calcularDistanciaMinima(state.tabuleiro, corAdversario);
    const centro = SIZE / 2;
    for (let i = 0; i < vazias.length; i += step) {
      const posPropria = vazias[i]!;
      const column = boardRow(tabTemp, posPropria.x);
      column[posPropria.y] = corJogador;
      // Neutral and empty cells have the same cost for either color.
      const distMinha = calcularDistanciaMinima(tabTemp, corJogador);
      const distAdv = calcularDistanciaMinima(tabTemp, corAdversario);
      column[posPropria.y] = 'vazia';
      const distCentro = Math.abs(posPropria.x - centro) + Math.abs(posPropria.y - centro);
      const base = (distAdv - distMinha) * 10 - distCentro * 0.5 + (distAdv > distAdvAntesNeutra ? 5 : 0);

      for (const posNeutra of vazias) {
        if (posPropria === posNeutra) continue;
        const pontuacao = base + Math.random() * 2;
        if (pontuacao > melhorPontuacao) {
          melhorPontuacao = pontuacao;
          melhorAcao = { tipo: 'colocacao', posPropria, posNeutra };
        }
      }
    }
  }

  // Avaliar substituições (se disponível e melhor que colocação)
  if (podeSubstituir(state.tabuleiro, state.jogadorAtual, state.swapEfetuado) && melhorPontuacao < 9000) {
    const neutras: Posicao[] = [];
    const proprias: Posicao[] = [];
    
    for (let x = 0; x < LADO_TABULEIRO; x++) {
      for (let y = 0; y < LADO_TABULEIRO; y++) {
        if (boardRow(state.tabuleiro, x)[y] === 'neutra') neutras.push({ x, y });
        if (boardRow(state.tabuleiro, x)[y] === corJogador) proprias.push({ x, y });
      }
    }
    
    const sacrifices = proprias.slice(0, 5);
    // Amostrar combinações
    for (const [i, n1] of neutras.entries()) {
      if (i >= 10) break;
      for (const [j, n2] of neutras.entries()) {
        if (j >= 10) break;
        if (j <= i) continue;
        for (const propria of sacrifices) {
          
          // Simular
          boardRow(tabTemp, n1.x)[n1.y] = corJogador;
          boardRow(tabTemp, n2.x)[n2.y] = corJogador;
          boardRow(tabTemp, propria.x)[propria.y] = 'neutra';
          
          // Verificar vitória
          if (verificarVitoria(tabTemp, corJogador)) {
            return executarSubstituicao(state, {
              tipo: 'substituicao',
              neutrasParaProprias: [n1, n2],
              propriaParaNeutra: propria,
            });
          }
          
          const distMinha = calcularDistanciaMinima(tabTemp, corJogador);
          const distAdv = calcularDistanciaMinima(tabTemp, corAdversario);
          boardRow(tabTemp, n1.x)[n1.y] = 'neutra';
          boardRow(tabTemp, n2.x)[n2.y] = 'neutra';
          boardRow(tabTemp, propria.x)[propria.y] = corJogador;
          
          let pontuacao = (distAdv - distMinha) * 10 - 2; // Penalidade pequena vs colocação
          pontuacao += Math.random() * 2;
          
          if (pontuacao > melhorPontuacao) {
            melhorPontuacao = pontuacao;
            melhorAcao = {
              tipo: 'substituicao',
              neutrasParaProprias: [n1, n2],
              propriaParaNeutra: propria,
            };
          }
        }
      }
    }
  }
  
  // Executar melhor ação
  if (melhorAcao) {
    if (melhorAcao.tipo === 'colocacao') {
      return executarColocacao(state, melhorAcao);
    } else {
      return executarSubstituicao(state, melhorAcao);
    }
  }
  
  // Fallback: colocação aleatória (usando o array vazias já calculado)
  const [primeiraVazia, segundaVazia] = vazias;
  if (primeiraVazia !== undefined && segundaVazia !== undefined) {
    return executarColocacao(state, {
      tipo: 'colocacao',
      posPropria: primeiraVazia,
      posNeutra: segundaVazia,
    });
  }
  
  return state;
}

// Exportar para testes
export { getVizinhos, dentroDoTabuleiro, calcularDistanciaMinima };
