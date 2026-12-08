import { criarEstadoInicial, colocarPeca, getDestino, isJogadaValida } from '../../games/faisca/logic';
import type { Casa, Distancia, Jogada } from '../../games/faisca/types';
import type { StrategySolution } from './strategy-challenges';

const EXAMPLE = ['f3', 'c3', 'c1', 'f1', 'f2', 'c2', 'c5', 'f5', 'f4', 'c4', 'a4', 'a2', 'a5', 'b5', 'b4', 'd4', 'd1', 'e1', 'b1', 'b2', 'b3', 'a3'];
const SITUATIONS = [
  ['opening', 0, [['a1', 'a0'], ['a1', 'b1'], ['f5', 'g5']], 'Abrir com um destino válido', 'A casa inicial é livre, mas a seta também tem de terminar dentro do tabuleiro.', 'Mesmo na abertura, o destino tem de estar vazio e dentro do tabuleiro. Uma seta para fora não inicia a partida.'],
  ['required', 1, [['a1', 'b1'], ['c3', 'f3'], ['c3', 'c1']], 'Respeitar a casa obrigatória', 'A peça anterior indica onde tens de colocar a tua. Depois verifica o destino.', 'A colocação tem de partir da casa obrigatória. Não podes escolher outra casa nem apontar para uma casa ocupada.'],
  ['jump', 11, [['a2', 'a5'], ['a2', 'a4'], ['a2', 'c2']], 'Saltar sobre casas ocupadas', 'Verifica a casa onde a seta termina. As casas intermédias não impedem o salto.', 'É permitido saltar sobre uma peça. O salto de distância 3 passa por uma casa ocupada e termina numa casa vazia.'],
  ['occupied', 5, [['c2', 'c3'], ['c2', 'f2'], ['c2', 'b2']], 'Distinguir passagem de destino', 'Uma casa ocupada pode ficar pelo caminho, mas nunca pode ser o destino.', 'As duas setas para casas ocupadas são inválidas. A seta para a casa vazia deixa lá a próxima colocação obrigatória.'],
  ['inventory', 20, [['b3', 'e3'], ['b3', 'd3'], ['b3', 'b4']], 'Relacionar reservas e distâncias', 'Consulta as reservas de quem joga. Uma seta geométrica possível pode exigir uma peça já esgotada.', 'Azul já gastou as cinco peças de distância 3. A jogada de distância 2 usa uma peça disponível e aponta para uma casa vazia.'],
  ['terminal', 21, [['a3', 'd3'], ['a3', 'a1'], ['a3', 'a4']], 'Deixar o adversário sem resposta', 'Depois de cada seta, procura destinos vazios a distâncias que o adversário ainda tem.', 'A seta de distância 2 deixa Azul sem destino válido com as peças que lhe restam. Vermelho vence; apontar para a outra casa vazia permite continuar.'],
] as const;

const coord = (c: Casa) => `${String.fromCharCode(97 + c.coluna)}${5 - c.linha}`;

export function getFaiscaChallenge(variant: number): StrategySolution {
  const [family, prefix, rawChoices, skill, hint, explanation] = SITUATIONS[variant % SITUATIONS.length]!;
  const ref = Math.floor(variant / SITUATIONS.length);
  const casa = (t: string): Casa => ({ linha: ref & 2 ? Number(t[1]) - 1 : 5 - Number(t[1]), coluna: ref & 1 ? 5 - (t.charCodeAt(0) - 97) : t.charCodeAt(0) - 97 });
  const move = ([from, to]: readonly [string, string]): Jogada => {
    const start = casa(from), end = casa(to);
    return { casa: start, distancia: (Math.abs(end.linha - start.linha) + Math.abs(end.coluna - start.coluna)) as Distancia,
      direcao: end.linha < start.linha ? 'cima' : end.linha > start.linha ? 'baixo' : end.coluna < start.coluna ? 'esquerda' : 'direita' };
  };
  let state = criarEstadoInicial();
  for (let i = 0; i < prefix; i++) {
    const next = colocarPeca(state, move([EXAMPLE[i]!, EXAMPLE[i + 1]!]));
    if (next === state) throw new Error('invalid Faísca learning sequence');
    state = next;
  }
  const moves = rawChoices.map(move), terminal = family === 'terminal';
  const valid = moves.map((a, i) => ({ i, ok: isJogadaValida(state, a) && (!terminal || colocarPeca(state, a).estado !== 'a-jogar') })).filter(x => x.ok);
  if (valid.length !== 1) throw new Error('ambiguous Faísca challenge');
  const answer = valid[0]!.i, next = colocarPeca(state, moves[answer]!);
  const occupied = state.tabuleiro.flatMap((row, linha) => row.flatMap((cell, coluna) => cell ? [coord({ linha, coluna })] : []));
  const res = state.reservas[state.jogadorAtual];
  const rawPreds = terminal ? ['Vermelho vence.', 'Azul vence.', 'A partida continua.'] : [`Próxima casa: ${coord(next.casaObrigatoria!)}.`, `Próxima casa: ${coord(moves[answer]!.casa)}.`, 'A próxima colocação é livre.'];
  const options = moves.map((a, i) => ({ id: String(i), label: `De ${coord(a.casa)} para ${coord(getDestino(a))} (distância ${a.distancia})` }));
  const predictions = rawPreds.map((label, i) => ({ id: String(i), label }));
  if (variant % 2) { options.reverse(); predictions.reverse(); }
  return {
    challenge: {
      id: `strategy-v1:faisca:${variant}`, gameId: 'faisca', familyId: `faisca:${family}`, skill,
      prompt: 'Lê a posição de Faísca, escolhe uma seta e prevê a consequência.',
      facts: [
        state.jogadorAtual === 'jogador1' ? 'Jogas com Azul.' : 'Jogas com Vermelho.',
        state.casaObrigatoria ? `Casa obrigatória: ${coord(state.casaObrigatoria)}.` : 'A primeira colocação é livre.',
        `As tuas reservas: distância 1 = ${res[1]}; distância 2 = ${res[2]}; distância 3 = ${res[3]}.`,
        ...(terminal ? [`Reservas de Azul: distância 1 = ${next.reservas.jogador1[1]}; distância 2 = ${next.reservas.jogador1[2]}; distância 3 = ${next.reservas.jogador1[3]}.`] : []),
        occupied.length ? `Casas ocupadas: ${occupied.join(', ')}.` : 'O tabuleiro está vazio.',
      ],
      question: terminal ? 'Qual destas setas termina a partida com a tua vitória?' : 'Qual destas setas é válida?',
      options, prediction: 'O que acontece depois da seta que escolheste?', predictions,
      diagram: {
        rows: state.tabuleiro.map((row, linha) => row.map((cell, coluna) => cell ? (cell.jogador === 'jogador1' ? 'X' : 'O') : state.casaObrigatoria?.linha === linha && state.casaObrigatoria.coluna === coluna ? '*' : '.').join('')),
        caption: 'Colunas a–f da esquerda para a direita; linhas 5–1 de cima para baixo. Disco escuro = Azul; claro = Vermelho; estrela = casa obrigatória.',
      },
    },
    answer: String(answer), prediction: '0', hint, explanation,
  };
}
