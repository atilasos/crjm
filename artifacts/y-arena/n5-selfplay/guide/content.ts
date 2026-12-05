// Texto e esquemas do guia. Os números vêm de summary.json (S) e da geometria.
import { readFileSync } from 'node:fs';
import { VirtualConnection } from '../../../../src/games/y/ai/virtual-connection';
import { load, placementsOf, ring, spine, type Game } from '../analyze';
import { boardAt, forcedInTwo, simpleVirtual, winningCells } from '../mine';
import { bridges, edgeBridges, ids, index, neighbors, sideDistance, sideMask, size } from '../geometry';
import { connects, connectsWith, strategy } from '../templates';
import { boardSvg, stonesFrom, type Diagram, type Stone } from './board-svg';
import { c, check, draft, fig, num, pct, root, S, T } from './lib';

export interface Section { id: string; nav: string; title: string; html: string }
const json = (id: string, value: unknown) => `<script type="application/json" id="${id}">${JSON.stringify(value).replace(/</g, '\\u003c')}</script>`;
const N = S.generatedFrom.natural + S.generatedFrom.forced;

function tabuleiro(): Section {
  const perRing = [1, 2, 3, 4, 5, 6].map(r => ring.filter(value => value === r).length);
  check(perRing.join() === '24,21,18,15,12,3', 'casas por linha');
  const centre = ids.filter((_, node) => ring[node] === 6);
  const viaCentre = Math.min(...centre.map(id => 1 + sideDistance.reduce((sum, d) => sum + d[index.get(id)!]!, 0)));
  const viaSide = Math.min(...ids.map((_, node) => 1 + sideDistance.reduce((sum, d) => sum + d[node]!, 0)));
  check(viaCentre === 17 && viaSide === 9, 'comprimentos mínimos');
  const five = ids.filter((_, node) => neighbors[node]!.length === 5);
  check(five.join() === 'E3,E7,I5', 'casas com cinco vizinhas');
  const lengths = Object.keys(S.spine.lengthHistogram).map(Number);
  const race = S.race[24];
  check(race.aheadWinRate > 45 && race.aheadWinRate < 55 && race.aheadWinRate < 70, 'a contagem de peças em falta deixou de ser um indicador fraco');
  const cells = Object.fromEntries(ids.map((id, node) => [id, { cls: 'r' + ring[node], text: id }]));
  return {
    id: 'tabuleiro', nav: 'Tabuleiro', title: 'O tabuleiro: seis linhas e três lados',
    html: `
<p>O tabuleiro do campeonato tem ${size} casas ligadas por 252 traços. Só os traços contam: duas peças estão ligadas quando há um traço entre as casas delas. Ganha quem tiver um grupo de peças ligadas que toque nos três lados. Os cantos ${c('A1')}, ${c('A9')} e ${c('M1')} pertencem a dois lados ao mesmo tempo.</p>
<figure><div class="board-box scroll">${boardSvg({ title: 'As seis linhas do tabuleiro', desc: 'Cada casa está pintada pela linha a que pertence, da 1.ª (o bordo) à 6.ª (o centro).', cells, sides: true })}</div>
<figcaption>As seis linhas. A 1.ª linha é o bordo e tem ${perRing[0]} casas. Seguem-se linhas de ${perRing.slice(1, 5).join(', ')} casas, e a 6.ª são as três casas do centro: ${centre.map(c).join(', ')}. Num ecrã pequeno, arrasta o desenho para o lado.</figcaption></figure>
<ul class="legend" aria-hidden="true">${[1, 2, 3, 4, 5, 6].map(r => `<li><span class="sw" style="background:var(--r${r})"></span>${r}.ª linha</li>`).join('')}</ul>
<p>Vais ler «linha» muitas vezes neste guia. A linha de uma casa diz a que distância ela está do lado mais próximo: uma peça na 2.ª linha está a um traço do bordo, uma na 3.ª está a dois. Quase todas as casas do interior têm seis vizinhas. As exceções são ${five.map(c).join(', ')}, com cinco.</p>
<div class="note"><p><strong>O caminho mais curto não é o que ganha.</strong></p>
<p>Um lado inteiro, de canto a canto, são ${viaSide} peças e já toca nos três lados. Um Y com os três braços a partir de uma casa do centro precisa de pelo menos ${viaCentre}. Parece que o bordo é o melhor caminho, mas o adversário corta-o com facilidade. Nas ${num(N)} partidas, a cadeia vencedora mais curta teve ${Math.min(...lengths)} peças e a típica teve ${S.spine.medianLength}.</p>
<p>Contar as peças que faltam também engana. Com 24 peças no tabuleiro, quem precisava de menos peças para completar o caminho mais curto só veio a ganhar cerca de metade das partidas em que um dos dois ia à frente nessa conta (${num(race.aheadWins)} de ${num(race.ahead)}). O que decide é ter caminhos que o adversário não consegue cortar. É esse o assunto do próximo capítulo.</p></div>`,
  };
}

function ligacoes(): Section {
  const bridge = bridges.find(b => ids[b.a] === 'D5' && ids[b.b] === 'E6')!;
  check(bridge && bridge.carriers.map(n => ids[n]).sort().join() === 'D6,E5', 'ponte D5–E6');
  const odd = bridges.find(b => ids[b.a] === 'D5' && ids[b.b] === 'E3')!;
  check(odd && odd.carriers.map(n => ids[n]).sort().join() === 'D4,E4', 'ponte D5–E3');
  check(bridges.length === 228 && edgeBridges.length === 24, 'contagem de pontes');
  const b4 = edgeBridges.find(e => ids[e.node] === 'B4')!;
  check(b4.carriers.map(n => ids[n]).sort().join() === 'A4,A5', 'ponte de bordo de B4');
  const b1 = edgeBridges.filter(e => ids[e.node] === 'B1');
  check(b1.length === 2 && b1.every(e => e.carriers.map(n => ids[n]).includes('A1')), 'B1 usa o canto nas duas pontes de bordo');
  const second = ids.filter((_, node) => ring[node] === 2);
  check(second.every(id => edgeBridges.some(e => ids[e.node] === id)), 'todas as casas da 2.ª linha têm ponte de bordo');
  const templates = JSON.parse(readFileSync(root + 'templates.json', 'utf8')) as { node: string; line: number; connected: boolean; zone: string[] }[];
  check(templates.filter(t => t.line === 3).length === 5 && templates.every(t => t.connected), 'ligações de 3.ª linha provadas');
  const zone = ['A4', 'A5', 'A6', 'A7', 'B4', 'B5', 'B6', 'C5'];
  const start = index.get('C4')!, zoneNodes = [start, ...zone.map(id => index.get(id)!)];
  check(connects(start, 0, zoneNodes), 'zona de C4');
  check(zone.every(id => !connects(start, 0, zoneNodes.filter(node => node !== index.get(id)))), 'a zona de C4 é mínima');
  const table = strategy(start, 0, zoneNodes);
  const { seen, repaired } = S.style.intrusion;
  const rate = 100 * repaired / seen;
  check(rate > 70, 'o N5 deixou de reparar a maioria das pontes');
  const intro = 'És o Vermelho. Clica numa casa verde para tentar impedir que a peça azul se ligue ao lado superior.';
  return {
    id: 'ligacoes', nav: 'Ligações', title: 'Ligações que o adversário não consegue cortar',
    html: `
<p>Duas peças vizinhas estão ligadas para sempre. Mas colocar as peças sempre coladas é lento. Os jogadores fortes avançam com ligações que ainda não estão feitas, mas que já não podem ser cortadas. Há três que tens de reconhecer à primeira vista.</p>
<div class="sub"><h3>A ponte</h3>
<p>Duas peças formam uma ponte quando não são vizinhas e têm exatamente duas casas vazias vizinhas de ambas. Se o adversário jogar numa dessas casas, jogas na outra e as peças ficam ligadas. O tabuleiro tem ${bridges.length} pontes possíveis.</p>
<div class="pair">
${fig({ title: 'Ponte entre D5 e E6', stones: stonesFrom(['D5', 'E6'], []), links: [['D5', 'E6']], marks: [{ id: 'D6', kind: 'ghost' }, { id: 'E5', kind: 'ghost' }], labels: ['D5', 'E6', 'D6', 'E5'], crop: ['C4', 'D5', 'E6', 'F5', 'D7', 'E4'] },
    `${c('D5')} e ${c('E6')} têm duas casas comuns livres: ${c('D6')} e ${c('E5')}.`)}
${fig({ title: 'Intrusão em D6 e resposta em E5', stones: stonesFrom(['D5', 'E6', 'E5'], ['D6']), numbers: { D6: 1, E5: 2 }, last: 'E5', labels: ['D5', 'E6', 'D6', 'E5'], crop: ['C4', 'D5', 'E6', 'F5', 'D7', 'E4'] },
    `Vermelho entra em ${c('D6')} (1). Azul responde em ${c('E5')} (2) e a ligação fica feita.`)}
</div>
<p>Neste tabuleiro as pontes não têm todas o mesmo desenho, porque as linhas curvam. Confirma sempre as duas casas comuns seguindo os traços. Por exemplo, ${c('D5')} também faz ponte com ${c('E3')}, através de ${c('D4')} e ${c('E4')}.</p>
<p>Nas partidas analisadas, houve ${num(seen)} jogadas em que o adversário entrou numa ponte de que o N5 precisava para manter dois grupos ligados. Em ${pct(rate)} delas, o N5 respondeu logo na outra casa.</p>
<div class="rule"><h3>Regra da ponte</h3><p>Se entrarem numa ponte de que precisas, responde na outra casa. Passam à frente as duas primeiras perguntas do capítulo 7: as casas vencedoras (jogar a tua, ou tapar a dele) e as jogadas que criam duas ou mais casas vencedoras (jogar a tua, ou tirar-lhe a dele). Há ainda um caso raro em que reparar não chega; está no fim do capítulo 7.</p></div>
</div>
<div class="sub"><h3>A ponte de bordo</h3>
<p>Uma peça na 2.ª linha é vizinha de duas casas do bordo no mesmo lado. Enquanto as duas estiverem livres, a peça está ligada a esse lado: se o adversário ocupar uma, ocupas a outra. Todas as ${second.length} casas da 2.ª linha têm esta ligação.</p>
<div class="pair">
${fig({ title: 'Ponte de bordo de B4', stones: stonesFrom(['B4'], []), marks: [{ id: 'A4', kind: 'ghost' }, { id: 'A5', kind: 'ghost' }], labels: ['B4', 'A4', 'A5'], crop: ['A3', 'A6', 'B3', 'B5', 'C3', 'C4'] },
    `${c('B4')} está ligada ao lado superior por ${c('A4')} ou ${c('A5')}.`)}
${fig({ title: 'B1 junto ao canto A1', stones: stonesFrom(['B1'], []), marks: [{ id: 'A1', kind: 'key' }, { id: 'A2', kind: 'ghost' }, { id: 'D1', kind: 'ghost' }], labels: ['B1', 'A1', 'A2', 'D1'], crop: ['A1', 'A3', 'B2', 'C1', 'D1', 'D2'] },
    `${c('B1')} está a um traço de dois lados, mas as duas pontes de bordo usam o canto ${c('A1')}. Se o adversário jogar em ${c('A1')}, só consegues garantir um dos lados: ${c('A2')} para o superior ou ${c('D1')} para o esquerdo.`)}
</div></div>
<div class="sub"><h3>A ligação de 3.ª linha</h3>
<p>Uma peça na 3.ª linha também fica ligada ao lado, desde que tenha espaço à frente. Provámos por pesquisa exaustiva que, com as oito casas marcadas livres, a peça chega ao lado mesmo que o adversário jogue primeiro. Isto vale para todas as ${ring.filter(r => r === 3).length} casas da 3.ª linha, com a zona equivalente à frente de cada uma. Se o adversário já tiver uma peça dentro da zona, não contes com a ligação sem a verificares.</p>
<div class="widget" id="cutter">
<div class="board-box">${boardSvg({ title: 'Ligação de 3.ª linha de C4 ao lado superior', desc: 'Peça azul em C4 e as oito casas da zona: A4, A5, A6, A7, B4, B5, B6 e C5.', stones: { C4: 'a' }, marks: zone.map(id => ({ id, kind: 'ghost' as const })), labels: ['C4', ...zone], crop: ['A3', 'A8', 'C3', 'C6', 'D5', 'D6'], interactive: true })}</div>
<p class="fb" aria-live="polite">${intro}</p>
<div class="controls"><button type="button" data-reset>Recomeçar</button></div>
${json('cutter-data', { start: 'C4', zone, table, intro })}
</div>
<p>Experimenta todos os cortes. Vais reparar que Azul responde quase sempre com uma ponte ou uma ponte de bordo: a ligação de 3.ª linha é feita das duas ligações anteriores.</p>
</div>
<div class="table-box"><table>
<thead><tr><th>Onde está a peça</th><th>Ligada ao lado?</th><th>Condição</th></tr></thead>
<tbody>
<tr><td>1.ª linha</td><td>Já lá está</td><td></td></tr>
<tr><td>2.ª linha</td><td>Sim</td><td>As duas casas do bordo vizinhas estão livres.</td></tr>
<tr><td>3.ª linha</td><td>Sim</td><td>As oito casas da zona à frente estão livres.</td></tr>
<tr><td>4.ª linha ou mais</td><td>Sem prova</td><td>Não contes com a ligação sem uma peça de apoio.</td></tr>
</tbody></table></div>`,
  };
}


// ---------------------------------------------------------------------------
// Partidas usadas como exemplo
const games = [...load('natural'), ...load('forced')];
const game = (id: string): Game => {
  const found = games.find(g => g.id === id);
  check(found && !found.clockCuts, `partida ${id} em falta`);
  return found!;
};
const movesOf = (g: Game) => placementsOf(g).map(node => ids[node]!);
/** Posição de uma partida após `plies` colocações, sem números de ordem. */
function positionOf(g: Game, plies: number, extra: Partial<Diagram> = {}): Diagram {
  const stones: Record<string, Stone> = Object.fromEntries(movesOf(g).slice(0, plies).map((id, ply) => [id, ply % 2 === 0 ? 'a' : 'v']));
  return { title: `Posição após ${plies} peças`, stones, ...extra };
}
const colour = (code: number) => code === 1 ? 'Azul' : 'Vermelho';
const list = (cells: string[]) => cells.length < 2 ? cells.map(c).join('') : cells.slice(0, -1).map(c).join(', ') + ' e ' + c(cells.at(-1)!);
/** Descrição textual de uma posição, para quem não vê o desenho. */
const describe = (d: Diagram) => {
  const order = (a: string, b: string) => index.get(a)! - index.get(b)!;
  const of = (stone: Stone) => Object.entries(d.stones ?? {}).filter(([, s]) => s === stone).map(([id]) => id).sort(order).join(', ');
  const marks = (d.marks ?? []).filter(m => m.label).map(m => `${m.label} em ${m.id}`).join(', ');
  return `Peças azuis: ${of('a') || 'nenhuma'}. Peças vermelhas: ${of('v') || 'nenhuma'}.${marks ? ` Casas assinaladas: ${marks}.` : ''}`;
};
const quiz = (d: Diagram, question: string, options: { label: string; right?: boolean; fb: string }[], cls = 'narrow') => `
<div class="widget quiz"><div class="board-box ${cls}">${boardSvg({ ...d, desc: d.desc ?? describe(d) })}</div>
<p class="q">${question}</p>
<div class="controls">${options.map(o => `<button type="button" data-right="${o.right ? 1 : 0}" data-fb="${o.fb.replace(/"/g, '&quot;')}">${o.label}</button>`).join('')}</div>
<p class="fb" aria-live="polite" hidden></p></div>`;

interface OpeningClass { rep: string; members: string[]; ring: number; n: number; blueWins: number; blueRate: number; ci: [number, number]; swapN: number; swapYes: number; swapRate: number }
const classes = S.openingClass as OpeningClass[];
const classOfCell = new Map(classes.flatMap(k => k.members.map(id => [id, k] as const)));
// Cores do mapa pelo valor arredondado que a casa mostra.
const valueBin = (rate: number) => { const v = Math.round(rate); return rate < 50 ? 'v4' : v >= 62 ? 'v1' : v >= 55 ? 'v2' : 'v3'; };
type Test = { k: OpeningClass; e: Experiment };
/** A abertura recomendada contra o N5: a de melhor previsão, se a verificação não a desmentir; senão, a que correu melhor. */
function openingAdvice() {
  const tests = x1();
  const predicted = tests[0]!, best = [...tests].sort((a, b) => b.e.firstSeatWins / b.e.n - a.e.firstSeatWins / a.e.n)[0]!;
  const held = predicted.e.firstSeatWins / predicted.e.n >= 0.5;
  const pick = held ? predicted : best;
  return { tests, predicted, best, held, pick, confirmed: pick.e.seatCI[0]! > 0.5, rate: 100 * pick.e.firstSeatWins / pick.e.n };
}
function openingVerdict(predicted: Test, best: Test, pooled: { n: number; wins: number }) {
  const result = (t: Test) => `${t.e.firstSeatWins} de ${t.e.n} partidas (${pct(100 * t.e.firstSeatWins / t.e.n)})`;
  const total = `No conjunto das ${pooled.n} partidas, quem abriu ganhou ${pooled.wins} (${pct(100 * pooled.wins / pooled.n)}).`;
  const rate = predicted.e.firstSeatWins / predicted.e.n;
  if (predicted.e.seatCI[0]! > 0.5) return `A melhor previsão era ${c(predicted.k.rep)}${others(predicted.k)}, e confirmou-se: quem abriu aí ganhou ${result(predicted)}. É a abertura que recomendamos contra o N5. ${total}`;
  if (rate >= 0.5) return `A melhor previsão era ${c(predicted.k.rep)}${others(predicted.k)}: quem abriu aí ganhou ${result(predicted)}. É a nossa recomendação, com uma ressalva: a vantagem é pequena e esta amostra não chega para a garantir. ${total}`;
  return `Nenhuma das cinco mostrou vantagem para quem abre. A melhor previsão era ${c(predicted.k.rep)}: quem abriu aí ganhou ${result(predicted)}. O melhor resultado foi o de ${c(best.k.rep)}, com ${result(best)}, mas os intervalos de confiança sobrepõem-se todos: estas partidas não distinguem as cinco aberturas. ${total}`;
}
/** Valor previsto para quem abre contra o N5: ganha se o N5 trocar uma peça fraca ou deixar ficar uma forte. */
const openerValue = (k: OpeningClass) => { const p = k.blueWins / k.n, s = k.swapYes / k.swapN; return 100 * (s * (1 - p) + (1 - s) * p); };
interface Experiment { prefix: string[]; n: number; blueWins: number; keptBlueWins: number; firstSeatWins: number; swaps: number; ci: number[]; seatCI: number[] }
/** Aberturas testadas contra o N5 em partidas novas, da melhor previsão para a pior. */
const x1 = () => [...classes].filter(k => S.experiments['x1-' + k.rep]).sort((a, b) => openerValue(b) - openerValue(a))
  .map(k => ({ k, e: S.experiments['x1-' + k.rep] as Experiment }));
const range = (ci: number[]) => `${pct(100 * ci[0]!)}–${pct(100 * ci[1]!)}`;
const others = (k: OpeningClass) => k.members.length > 1 ? ` (ou uma casa equivalente: ${list(k.members.filter(id => id !== k.rep))})` : '';

function abertura(): Section {
  check(classes.every(k => k.n >= 72), 'faltam partidas de abertura fixada');
  const nat = S.natural, forced = S.forcedOverall as { n: number; blueWins: number };
  const cells = Object.fromEntries(ids.map(id => {
    const k = classOfCell.get(id)!;
    return [id, { cls: valueBin(k.blueRate), text: String(Math.round(k.blueRate)) }];
  }));
  const perCell = S.generatedFrom.forced / size;
  const byRing = [1, 2, 3, 4, 5, 6].map(r => {
    const ks = classes.filter(k => k.ring === r);
    const n = ks.reduce((sum, k) => sum + k.n, 0), wins = ks.reduce((sum, k) => sum + k.blueWins, 0);
    const sN = ks.reduce((sum, k) => sum + k.swapN, 0), sY = ks.reduce((sum, k) => sum + k.swapYes, 0);
    return { r, n, rate: 100 * wins / n, swap: 100 * sY / sN };
  });
  // A regra da troca: só nas duas casas de cada ponta do bordo o valor fica abaixo de 50%;
  // na terceira (classe de A3) é exatamente 50% e a escolha é indiferente.
  const notWorth = classes.filter(k => k.blueRate < 50), even = classes.filter(k => k.blueWins * 2 === k.n);
  check(notWorth.map(k => k.rep).sort().join() === 'A1,A2' && notWorth.flatMap(k => k.members).length === 9, 'as casas em que não se troca mudaram');
  check(even.map(k => k.rep).join() === 'A3', 'as casas a exatamente 50% mudaram');
  check(classes.every(k => k.ci[1] > 0.5), 'há casas em que ficar com a primeira peça é claramente mau');
  const inside = classes.filter(k => k.ring >= 2);
  check(inside.every(k => k.blueRate > 51), 'há casas do interior em que a troca não compensa');
  const sure = classes.filter(k => k.ci[0] > 0.5);
  check(sure.length >= 5, 'a troca deixou de compensar com segurança em várias casas');
  // Grupos cujo intervalo arredonda para 50% na tabela, embora fique acima.
  const tight = sure.filter(k => Math.round(100 * k.ci[0]) === 50);
  // Só casas com 50% ou mais: abaixo disso o segundo jogador não troca e quem abriu fica com a pior parte.
  const balanced = classes.filter(k => k.blueRate >= 50 && k.blueRate - 50 <= 2.5).sort((a, b) => Math.abs(a.blueRate - 50) - Math.abs(b.blueRate - 50));
  check(balanced.length >= 2, 'faltam casas equilibradas');
  const strongest = [...classes].sort((a, b) => b.blueRate - a.blueRate)[0]!;
  const forcedRate = 100 * forced.blueWins / forced.n;
  check(forcedRate > 54, 'a primeira peça deixou de ser uma vantagem clara');
  // O N5: o que escolhe e quando troca.
  const blueRate = 100 * nat.blueWins / nat.games;
  check(nat.blueCI[0] > 0.5, 'a primeira peça deixou de dar vantagem nas partidas livres');
  const rule = S.secondSeatRule, x2 = S.mapRuleCheck as { n: number; secondSeatWins: number; swaps: number; ci: number[] };
  check(x2.n === nat.games, 'faltam as partidas de verificação da regra da troca');
  const x2Rate = 100 * x2.secondSeatWins / x2.n;
  const ties = S.mapRuleTies as { n: number; secondSeatWins: number; restN: number; restWins: number; restCI: number[] };
  check(x2.ci[0]! > 0.5 && ties.restCI[0]! > 0.5, 'a regra da troca deixou de se confirmar nas partidas novas');
  const x2Text = `o segundo jogador ganhou ${x2.secondSeatWins} (${pct(x2Rate)}; intervalo de confiança de 95%: ${range(x2.ci)}). Nessas partidas também se trocou nas ${ties.n} aberturas em ${c('A3')} e equivalentes, onde o mapa deu exatamente 50%. Sem elas, o segundo jogador ganhou ${ties.restWins} de ${ties.restN} (${pct(100 * ties.restWins / ties.restN)}; ${range(ties.restCI)}). A vantagem confirma-se.`;
  const rarelySwapped = classes.filter(k => k.swapRate < 10 && k.blueRate >= 54).sort((a, b) => b.blueRate - a.blueRate);
  check(rarelySwapped.length > 0, 'o N5 passou a trocar as aberturas fortes do bordo');
  const tests = x1();
  check(tests.length >= 4, 'faltam as partidas de verificação das aberturas');
  const pooled = { n: tests.reduce((sum, t) => sum + t.e.n, 0), wins: tests.reduce((sum, t) => sum + t.e.firstSeatWins, 0) };
  const best = [...tests].sort((a, b) => b.e.firstSeatWins / b.e.n - a.e.firstSeatWins / a.e.n)[0]!;
  const predicted = tests[0]!;
  // Porque falha a previsão: o mapa foi medido com a pesquisa normal a responder à abertura; quando
  // o N5 pode trocar e não troca, responde com a rotina de abertura (level-five.ts → searchOpening).
  const kept = { n: tests.reduce((sum, t) => sum + t.e.n - t.e.swaps, 0), blue: tests.reduce((sum, t) => sum + t.e.keptBlueWins, 0) };
  const swapped = { n: tests.reduce((sum, t) => sum + t.e.swaps, 0), blue: tests.reduce((sum, t) => sum + t.e.blueWins - t.e.keptBlueWins, 0) };
  // Previsão do mapa para as partidas sem troca, ponderada pelo número de partidas de cada abertura.
  const mapForKept = 100 * tests.reduce((sum, t) => sum + (t.e.n - t.e.swaps) * t.k.blueWins / t.k.n, 0) / kept.n;
  const pooledFails = pooled.wins / pooled.n < 0.5 && 100 * kept.blue / kept.n < mapForKept - 4;
  check(pooledFails || draft, 'as aberturas testadas passaram a dar vantagem a quem abre: rever o texto');
  const reply = S.secondReply as { normal: { n: number; edge: number }; openingRoutine: { n: number; edge: number } };
  const edgeNormal = 100 * reply.normal.edge / reply.normal.n, edgeRoutine = 100 * reply.openingRoutine.edge / reply.openingRoutine.n;
  check(reply.openingRoutine.n === kept.n && edgeNormal > 2 * edgeRoutine, 'as respostas à abertura deixaram de diferir entre a pesquisa normal e a rotina de abertura');
  const naturalKept = S.keptVersusMap.kept as { n: number; blueWins: number };
  check(naturalKept.blueWins / naturalKept.n > 0.55, 'as partidas livres sem troca deixaram de contrariar a explicação pela rotina de abertura');
  // As cinco aberturas testadas são as cinco melhores previsões para quem abre.
  check([...classes].sort((a, b) => openerValue(b) - openerValue(a)).slice(0, 5).map(k => k.rep).sort().join() === tests.map(t => t.k.rep).sort().join() && tests.some(t => t.k.rep === 'E3'), 'as aberturas testadas deixaram de ser as cinco melhores previsões');
  const keptText = `A previsão falhou. Encontrámos duas diferenças entre estas partidas e as do mapa, e não medimos quanto pesa cada uma. A primeira está no próprio N5. O mapa foi medido sem troca possível, e aí o N5 responde à abertura com a pesquisa normal. Quando pode trocar e decide não o fazer, a resposta vem de uma rotina própria para a abertura, que joga noutras casas: respondeu no bordo em ${pct(edgeRoutine)} das vezes, contra ${pct(edgeNormal)} da pesquisa normal. A segunda está na escolha das partidas: as ${kept.n} em que o N5 não trocou são só aquelas em que ele preferiu ficar com as vermelhas, e o mapa junta todas as partidas de cada casa. Nessas ${kept.n}, quem abriu ganhou ${kept.blue} (${pct(100 * kept.blue / kept.n)}), quando o mapa dava ${pct(mapForKept)} às mesmas casas. Nas ${swapped.n} em que trocou, quem ficou com a primeira peça ganhou ${swapped.blue} (${pct(100 * swapped.blue / swapped.n)}), como no mapa. E há um resultado que nenhuma das duas explica: nas partidas livres, em que o N5 escolhe a abertura e responde com a mesma rotina, quem abriu ganhou ${naturalKept.blueWins} das ${naturalKept.n} partidas sem troca (${pct(100 * naturalKept.blueWins / naturalKept.n)}). Fica por explicar (capítulo 10).</p><p>Contra o N5, abre numa casa equilibrada como ${c(best.k.rep)} ou equivalente, e não contes com vantagem.`;
  const x1Rows = tests.map(({ k, e }) => `<tr><td>${c(k.rep)}</td><td class="n">${pct(k.blueRate)}</td><td class="n">${pct(k.swapRate)}</td><td class="n">${pct(openerValue(k))}</td><td class="n">${e.firstSeatWins} em ${e.n} (${pct(100 * e.firstSeatWins / e.n)})</td><td class="n">${range(e.seatCI)}</td></tr>`).join('');
  const table = [...classes].sort((a, b) => b.blueRate - a.blueRate).map(k =>
    `<tr><td>${k.members.map(c).join(' ')}</td><td class="n">${k.ring}.ª</td><td class="n">${pct(k.blueRate)}</td><td class="n">${range(k.ci)}</td><td class="n">${pct(k.swapRate)}</td></tr>`).join('');
  return {
    id: 'abertura', nav: 'Abertura e troca', title: 'A primeira peça e a troca',
    html: `
<p>Azul coloca a primeira peça. A seguir, o segundo jogador escolhe: ou joga com as vermelhas, ou troca e fica com as azuis e com a peça que já lá está. A regra existe para que ninguém abra com uma peça forte demais.</p>
<p>Para medir quanto vale cada primeira peça, fixámos a peça azul numa casa, demos a jogada seguinte ao Vermelho e deixámos o N5 jogar o resto pelos dois lados, ${perCell} partidas por casa. Casas simétricas valem o mesmo, por isso cada número junta as partidas das casas equivalentes (${Math.min(...classes.map(k => k.n))} ou ${Math.max(...classes.map(k => k.n))} partidas por número).</p>
<figure><div class="board-box scroll">${boardSvg({ title: 'Valor da primeira peça em cada casa', desc: 'Cada casa mostra a percentagem de vitórias de Azul quando a primeira peça fica nessa casa e Vermelho joga a seguir. Os valores estão na tabela no fim do capítulo.', cells, sides: true })}</div>
<figcaption>Percentagem de partidas ganhas por quem fica com a primeira peça nessa casa, com o adversário a jogar a seguir. Num ecrã pequeno, arrasta o desenho para o lado.</figcaption></figure>
<ul class="legend">
<li><span class="sw" style="background:var(--v1)"></span>62 ou mais: muito forte</li>
<li><span class="sw" style="background:var(--v2)"></span>55 a 61: forte</li>
<li><span class="sw" style="background:var(--v3)"></span>50 a 54: equilibrada ou ligeira vantagem</li>
<li><span class="sw" style="background:var(--v4)"></span>menos de 50: não troques</li></ul>
<p>O resultado mais importante é este: a primeira peça é uma vantagem em quase todo o tabuleiro. Nas ${num(forced.n)} partidas, quem ficou com ela ganhou ${num(forced.blueWins)} (${pct(forcedRate)}). A casa mais forte é ${c(strongest.rep)}, com ${pct(strongest.blueRate)}. Só nas pontas do bordo, junto aos cantos, o valor desce para 50% ou menos.</p>
<div class="table-box"><table>
<thead><tr><th>Linha da primeira peça</th><th class="n">Vitórias de quem fica com ela</th><th class="n">O N5 troca</th></tr></thead>
<tbody>${byRing.map(b => `<tr><td>${b.r}.ª linha${b.r === 1 ? ' (bordo)' : b.r === 6 ? ' (centro)' : ''}</td><td class="n">${pct(b.rate)}</td><td class="n">${pct(b.swap)}</td></tr>`).join('')}</tbody></table></div>
<div class="rule"><h3>Se és o segundo a jogar: na dúvida, troca</h3>
<p>Troca sempre que a peça estiver da 2.ª linha para dentro, ou no meio de um lado. Só não troques quando a peça está numa das duas casas de cada ponta de um lado, como ${c('A1')} e ${c('A2')}: são as casas a laranja no mapa, e valem menos de 50%. Na terceira casa a contar do canto, como ${c('A3')}, o mapa deu exatamente 50% e não indica preferência.</p>
<p>Em ${sure.length} dos ${classes.length} grupos de casas equivalentes, o intervalo de confiança destas partidas fica todo acima de 50%${tight.length ? ` (no grupo de ${list(tight.map(k => k.rep))} por muito pouco: o intervalo começa em ${tight.map(k => (100 * k.ci[0]).toFixed(1).replace('.', ',') + '%').join(' e ')})` : ''}. A regra no seu conjunto foi posta à prova mais abaixo, em partidas novas contra as aberturas do N5.</p></div>
<div class="rule"><h3>Se és o primeiro a jogar contra quem sabe isto</h3>
<p>Abre numa casa equilibrada, para que a escolha dele não valha nada. As que ficam em 50% ou pouco acima são ${balanced.map(k => `${c(k.rep)} (${pct(k.blueRate)})`).join(', ')}, e as casas equivalentes a cada uma.</p></div>
<div class="sub"><h3>O que o N5 faz</h3>
<p>Nas ${nat.games} partidas livres o N5 trocou em ${nat.swaps}, e quem ficou com a primeira peça ganhou ${nat.blueWins} (${pct(blueRate)}). Nas casas fortes do bordo quase nunca troca: ${rarelySwapped.map(k => `em ${c(k.rep)}, que no mapa vale ${pct(k.blueRate)}, trocou em ${pct(k.swapRate)} das vezes`).join('; ')}. Parece um erro que se pode aproveitar. Fomos testar.</p>
<div class="rule"><h3>Quando o N5 abre e tu és o segundo: troca</h3>
<p>Usa a regra de cima. Para a testar, jogámos ${x2.n} partidas novas com as mesmas aberturas que o N5 escolheu nas partidas livres. O segundo jogador trocou sempre que o mapa dá 50% ou mais (${x2.swaps} vezes) e o N5 jogou o resto pelos dois lados: ${x2Text}</p></div>
<div class="rule"><h3>Quando tu abres contra o N5: não encontrámos atalho</h3>
<p>A ideia era abrir numa casa forte que ele não trocasse. Para cada casa, a previsão para quem abre junta as duas coisas: o valor da peça e a frequência com que o N5 troca. Testámos as cinco melhores previsões, entre elas ${c('E3')}, que ele quase nunca troca, em partidas novas: fixámos a abertura, o N5 decidiu a troca e jogou o resto pelos dois lados.</p>
<div class="table-box"><table>
<thead><tr><th>Abertura</th><th class="n">Valor da peça</th><th class="n">O N5 troca</th><th class="n">Previsão para quem abre</th><th class="n">Vitórias de quem abriu</th><th class="n">IC 95%</th></tr></thead>
<tbody>${x1Rows}</tbody></table></div>
<p class="scroll-hint">Desliza a tabela para ver as colunas todas.</p>
<p>${openingVerdict(predicted, best, pooled)}</p>
<p>${keptText}</p></div>
<p>Estes números valem para dois jogadores ao nível do N5. Dizem-te como sair da abertura sem ficar atrás; não jogam o resto da partida por ti.</p>
<details><summary>Todas as casas, da mais forte à mais fraca</summary>
<div class="table-box"><table>
<thead><tr><th>Casas equivalentes</th><th class="n">Linha</th><th class="n">Vitórias de quem fica com a peça</th><th class="n">IC 95%</th><th class="n">O N5 troca</th></tr></thead>
<tbody>${table}</tbody></table></div>
<p class="scroll-hint">Desliza a tabela para ver as colunas todas.</p></details>
</div>`,
  };
}

function plano(): Section {
  const bands = S.style.ringBands as number[][];
  const zoneNames = ['nas 1.ª e 2.ª linhas', 'nas 3.ª e 4.ª linhas', 'nas 5.ª e 6.ª linhas'];
  const labels = ['Peças 2 a 6', 'Peças 7 a 12', 'Peças 13 a 24', 'Peças 25 a 40', 'Peça 41 em diante'];
  const share = bands.map(row => { const total = row.reduce((a, b) => a + b, 0); return [row[0]! + row[1]!, row[2]! + row[3]!, row[4]! + row[5]!].map(v => 100 * v / total); });
  check(share[0]![0]! > 60, 'o N5 deixou de começar junto aos lados');
  check(share[2]![2]! > share[0]![2]! * 2, 'o N5 deixou de ir ao centro mais tarde');
  const second = S.style.secondStone;
  const farShare = 100 * second.far / second.n;
  check(farShare > 70, 'a segunda peça deixou de ser jogada longe da primeira');
  const secondLine = 100 * (bands[0]![1]!) / bands[0]!.reduce((a, b) => a + b, 0);
  const rb = S.style.replyBands as { winnerAdjacent: number; winnerTotal: number; loserAdjacent: number; loserTotal: number }[];
  const adjacentShare = (rows: typeof rb) => 100 * rows.reduce((sum, r) => sum + r.winnerAdjacent + r.loserAdjacent, 0) / rows.reduce((sum, r) => sum + r.winnerTotal + r.loserTotal, 0);
  // Faixas: 0 = peças 2 a 6; 2 e 3 = peças 13 a 40.
  const earlyAdjacent = adjacentShare(rb.slice(0, 1)), midAdjacent = adjacentShare(rb.slice(2, 4));
  const early = S.style.kindEarly;
  check(earlyAdjacent < 40 && midAdjacent > 45 && midAdjacent < 55, 'as respostas coladas por fase mudaram');
  check(Math.abs(rb[0]!.winnerAdjacent / rb[0]!.winnerTotal - rb[0]!.loserAdjacent / rb[0]!.loserTotal) < 0.03, 'nas peças 2 a 6, quem ganha e quem perde deixaram de responder colado na mesma proporção');
  check(early.adjacent / early.total < 0.45 && early.total === 10 * N, 'as primeiras jogadas deixaram de ser espalhadas');
  type Zones = Record<string, { lift: number }>;
  const inv = S.earlyInvestment as { lastPlacement: number; games: number; zones: Zones; byBatch: { natural: Zones; forced: Zones } };
  const pts = (value: number) => (value > 0 ? '+' : '−') + Math.abs(value).toFixed(1).replace('.', ',') + ' pontos';
  // Só se apresentam como tendência as zonas com o mesmo sinal nos dois lotes de partidas.
  const steady = (zone: string, sign: 1 | -1) => [inv.zones, inv.byBatch.natural, inv.byBatch.forced].every(z => sign * z[zone]!.lift > 0);
  check(inv.lastPlacement === 15 && steady('line1', -1) && steady('lines56', 1) && steady('lines34', 1), 'o investimento inicial por zona mudou');
  check(inv.zones.line1!.lift < -8 && inv.zones.lines56!.lift > 6, 'a tendência do bordo ou do centro enfraqueceu');
  check(!steady('line2', 1) && !steady('line2', -1) && steady('corners', -1) && Math.abs(inv.byBatch.natural.corners!.lift) < 1, 'a 2.ª linha passou a ter tendência clara, ou os cantos mudaram');
  const g = game('natural-131');
  const first9 = movesOf(g).slice(0, 9);
  const bases = first9.slice(1).filter(id => ring[index.get(id)!]! <= 2);
  check(bases.length >= 5, 'natural-131 deixou de mostrar bases junto aos lados');
  const numbers = Object.fromEntries(first9.map((id, ply) => [id, ply + 1]));
  const kind = S.style.kind;
  return {
    id: 'plano', nav: 'Plano de jogo', title: 'O plano de uma partida',
    html: `
<p>O N5 não joga as partidas todas da mesma maneira, mas a ordem em que ocupa o tabuleiro repete-se. Começa junto aos lados e só depois vai ao centro.</p>
<figure><div class="bars">
${share.map((row, i) => `<div class="bar-row"><span>${labels[i]}</span><div class="bar" role="img" aria-label="${labels[i]}: ${row.map((v, j) => `${Math.round(v)}% ${zoneNames[j]}`).join(', ')}">${row.map((v, j) => `<span class="b${j + 1}" style="width:${v.toFixed(1)}%">${v >= 8 ? Math.round(v) + '%' : ''}</span>`).join('')}</div></div>`).join('')}
</div>
<ul class="legend"><li><span class="sw" style="background:var(--r2)"></span>1.ª e 2.ª linhas</li><li><span class="sw" style="background:var(--r4)"></span>3.ª e 4.ª linhas</li><li><span class="sw" style="background:var(--r6)"></span>5.ª e 6.ª linhas (centro)</li></ul>
<figcaption>Onde caem as peças do N5 em cada fase da partida, nas ${num(N)} partidas. Nas peças 2 a 6, só ${pct(share[0]![2]!)} vão para o centro.</figcaption></figure>
<ol class="steps">
<li><div><strong>Primeiro, bases junto aos lados.</strong><span>Das peças 2 a 6, ${pct(share[0]![0]!)} ficam nas duas primeiras linhas, e a maior parte na 2.ª linha (${pct(secondLine)} do total). Uma peça na 2.ª linha fica ligada a um lado por uma ponte de bordo, enquanto as duas casas do bordo vizinhas estiverem livres.</span></div></li>
<li><div><strong>Depois, ligar as bases pelo interior.</strong><span>Entre as peças 13 e 40 a luta passa para as linhas 3 a 6. É aqui que as pontes contam: cada jogador tenta ligar as suas bases e separar as do outro.</span></div></li>
<li><div><strong>No fim, fechar.</strong><span>Quando o caminho já não pode ser cortado, a partida está decidida. Vê o capítulo seguinte.</span></div></li>
</ol>
${fig({ title: 'Partida N5 contra N5 após 9 peças', desc: `Azul: ${first9.filter((_, i) => i % 2 === 0).join(', ')}. Vermelho: ${first9.filter((_, i) => i % 2 === 1).join(', ')}.`, stones: Object.fromEntries(first9.map((id, ply) => [id, ply % 2 === 0 ? 'a' : 'v'] as const)), numbers, labels: first9, sides: true }, `Uma partida N5 contra N5 após 9 peças. ${bases.length} das 8 peças que se seguiram à abertura estão nas duas primeiras linhas: ${list(bases)}.`, 'narrow')}
<div class="sub"><h3>Onde vale a pena pôr as primeiras peças</h3>
<p>Imitar o N5 não chega: é preciso saber o que distingue o N5 que ganha do N5 que perde. Em cada partida, contámos onde cada jogador pôs as peças 2 a ${inv.lastPlacement}, sete de cada um. Quem pôs mais peças do que o adversário numa zona ganhou mais vezes, ou menos, do que seria de esperar?</p>
<div class="table-box"><table>
<thead><tr><th>Quem pôs mais peças do que o adversário…</th><th class="n">ganhou, em relação ao esperado</th></tr></thead>
<tbody>
<tr><td>no bordo (1.ª linha)</td><td class="n">${pts(inv.zones.line1!.lift)}</td></tr>
<tr><td>junto aos cantos (a dois traços ou menos de um canto)</td><td class="n">${pts(inv.zones.corners!.lift)}</td></tr>
<tr><td>na 3.ª e 4.ª linhas</td><td class="n">${pts(inv.zones.lines34!.lift)}</td></tr>
<tr><td>na 5.ª e 6.ª linhas (centro)</td><td class="n">${pts(inv.zones.lines56!.lift)}</td></tr>
</tbody></table></div>
<p>Os valores são pontos percentuais, nas ${num(inv.games)} partidas, e o sinal é o mesmo nas partidas livres e nas de primeira peça fixada. A zona dos cantos inclui casas do bordo, por isso repete em parte o efeito do bordo, e nas partidas livres o valor fica perto de zero (${pts(inv.byBatch.natural.corners!.lift)}). Na 2.ª linha não há uma tendência clara: o sinal muda de um grupo de partidas para o outro.</p>
<p>Isto é uma associação, não uma prova. Quem é obrigado a defender-se no bordo já está em dificuldades, e isso também faz baixar o número. Mas aponta num sentido: não ponhas peças no bordo cedo sem um motivo concreto, e procura chegar ao centro antes do adversário. Para as bases, escolhe casas da 2.ª linha com as duas casas do bordo livres: ficam ligadas ao lado sem gastares mais nenhuma peça.</p></div>
<div class="rule"><h3>Nas primeiras peças, espalha</h3>
<p>A segunda peça da partida ficou longe da primeira em ${pct(farShare)} das partidas: nem vizinha, nem à distância de uma ponte. Nas peças 2 a 6, só ${pct(earlyAdjacent)} das respostas são vizinhas da peça que o adversário acabou de jogar, e só ${pct(100 * early.adjacent / early.total)} das peças 3 a 12 ficam coladas a uma peça própria. No início, cada jogador ocupa a sua zona. É o hábito do N5, ganhe ou perca: nas peças 2 a 6, quem veio a ganhar respondeu colado em ${pct(100 * rb[0]!.winnerAdjacent / rb[0]!.winnerTotal)} das vezes e quem veio a perder em ${pct(100 * rb[0]!.loserAdjacent / rb[0]!.loserTotal)}. É um hábito que observámos, não uma vantagem que tenhamos medido.</p></div>
<p>Depois muda. Entre as peças 13 e 40, cerca de metade das respostas do N5 são vizinhas da última peça do adversário (${pct(midAdjacent)}), e no conjunto da partida ${pct(100 * kind.adjacent / kind.total)} das jogadas ficam ligadas a uma peça própria. O meio-jogo decide-se casa a casa, e é por isso que precisas de conhecer bem as ligações do capítulo 2.</p>`,
  };
}

function vitorias(): Section {
  const shape = S.shape, total = S.generatedFrom.natural + S.generatedFrom.forced;
  const place = shape.junctionPlace as { corner: number; interior: number; side: number };
  check(place.corner + place.interior + place.side === total, 'as três formas não somam o total');
  check(place.corner > place.interior && place.interior > place.side, 'a ordem das formas vencedoras mudou');
  // Com várias cadeias mínimas na mesma partida, a forma depende da que se escolhe: limites por forma.
  const span = shape.junctionRange as { ambiguous: number; min: typeof place; max: typeof place };
  check(span.min.corner > span.max.interior && span.min.interior > span.max.side, 'a ordem das formas deixou de resistir à escolha da cadeia mínima');
  check(span.max.corner / total > 0.45 && span.min.corner / total < 0.6 && span.min.interior / total > 0.28 && span.max.interior / total < 0.42, '«cerca de metade» e «cerca de um terço» deixaram de servir');
  const virtual = S.virtual;
  const early = Object.entries(virtual.histogram as Record<string, number>).filter(([k]) => Number(k) >= 4).reduce((sum, [, v]) => sum + v, 0);
  const finals = [
    { id: 'natural-141', text: 'Canto e travessia' },
    { id: 'natural-115', text: 'Canto e travessia, em arco pelo centro' },
    { id: 'natural-8', text: 'Y pelo interior' },
  ].map(item => {
    const g = game(item.id), moves = placementsOf(g), winner = g.winnerColor === 'azul' ? 1 : 2;
    const board = boardAt(g, moves.length), s = spine(board, winner);
    return { ...item, g, s, winner, moves };
  });
  // Os três exemplos pertencem à forma que ilustram, pela mesma regra de analyze.ts.
  const placeOf = (junction: number) => { const d = sideDistance.map(t => t[junction]!).sort((a, b) => a - b); return d[1]! <= 2 ? 'corner' : d[0]! >= 2 ? 'interior' : 'side'; };
  check(finals[0]!.s.nodes.some(n => ids[n] === 'M1') && finals[1]!.s.nodes.some(n => ids[n] === 'A1'), 'exemplos de canto');
  check(['G5', 'F5'].every(id => finals[1]!.s.nodes.some(n => ids[n] === id)), 'a segunda cadeia de exemplo deixou de passar pelo centro');
  check(placeOf(finals[0]!.s.junction) === 'corner' && placeOf(finals[1]!.s.junction) === 'corner' && placeOf(finals[2]!.s.junction) === 'interior', 'forma dos exemplos');
  const figs = finals.map(f => fig(positionOf(f.g, f.moves.length, {
    title: `${f.text}: posição final`, marks: f.s.nodes.map(node => ({ id: ids[node]!, kind: 'key' as const })),
  }), `<strong>${f.text}.</strong> Ganha ${colour(f.winner)} em ${f.moves.length} peças. A cadeia que toca nos três lados (contorno amarelo) tem ${f.s.length} peças.`));
  // Vitória virtual na partida comentada
  const g = game('natural-141');
  const at25 = boardAt(g, 25);
  check(new VirtualConnection().provesWin(at25, 1) && !new VirtualConnection().provesWin(boardAt(g, 23), 1), 'vitória virtual após 25 peças');
  const bridgeC3B5 = bridges.find(b => ids[b.a] === 'B5' && ids[b.b] === 'C3')!;
  check(bridgeC3B5.carriers.map(n => ids[n]).sort().join() === 'B4,C4' && bridgeC3B5.carriers.every(n => !at25[n]), 'ponte C3–B5 livre');
  check(['A5', 'A6'].every(id => !at25[index.get(id)!]) && edgeBridges.some(e => ids[e.node] === 'B5' && e.carriers.map(n => ids[n]).sort().join() === 'A5,A6'), 'ponte de bordo de B5');
  const at27 = boardAt(g, 27);
  check(T.games === total && T.lostToDouble === T.games && T.endings.bySingleMissed === 0, 'as partidas deixaram de acabar todas em dupla ameaça');
  check(T.stopDouble.stopperWon / T.stopDouble.stopped < 0.35, 'impedir a dupla ameaça passou a salvar partidas');
  const threats = winningCells(at27, 1).map(n => ids[n]!).sort();
  check(threats.join() === 'A5,A6', 'dupla ameaça após 27 peças');
  return {
    id: 'vitorias', nav: 'Vitórias', title: 'Como acabam as partidas',
    html: `
<p>A cadeia vencedora típica tem ${S.spine.medianLength} peças, e quem ganha tem tipicamente ${S.spine.medianWinnerStones} peças no tabuleiro. As formas variam, mas há duas que tens de conhecer.</p>
<div class="trio">${figs.join('')}</div>
<p>O que distingue as formas é o sítio onde os três braços da cadeia se encontram.</p>
<p><strong>Canto e travessia.</strong> Um canto toca em dois lados. Um grupo que chega a um canto só precisa de se ligar ao lado oposto. Em cerca de metade das vitórias (${pct(100 * place.corner / total)}), o ponto de encontro fica junto a um canto: a dois traços ou menos de dois lados.</p>
<p><strong>Y pelo interior.</strong> Em cerca de um terço (${pct(100 * place.interior / total)}), o ponto de encontro fica longe dos cantos e a dois traços ou mais de qualquer lado. Nas restantes (${pct(100 * place.side / total)}), fica junto a um só lado.</p>
<p>São valores aproximados. Em ${num(span.ambiguous)} partidas, uma cadeia vencedora de tamanho mínimo pode ter o ponto de encontro em mais do que um sítio, e a forma depende do que se escolhe; classificámos um por partida (capítulo 10). A ordem das três formas não muda.</p>
<div class="note"><p><strong>O que isto muda no teu jogo.</strong></p><p>Um grupo que chega a um canto toca em dois lados, mas não ganha sozinho. Quem pôs mais peças do que o adversário junto aos cantos no início não ganhou mais vezes por isso (capítulo 4). Ganha quem liga esse grupo ao terceiro lado sem ser cortado.</p></div>
<div class="sub"><h3>A vitória virtual</h3>
<p>Uma partida está ganha antes de as peças se tocarem todas. Se a tua cadeia chega aos três lados contando com pontes e pontes de bordo, e nenhuma casa vazia serve a duas dessas ligações ao mesmo tempo, o adversário já não te pode cortar. A cada intrusão respondes na outra casa da ponte. Nas ${num(total)} partidas, o programa encontrou esta posição 4 ou mais peças antes do fim em ${num(early)} delas (cerca de ${pct(100 * early / virtual.games)}). Como há ligações garantidas que ele não reconhece, o número real é igual ou maior.</p>
${fig(positionOf(g, 25, { title: 'Vitória virtual de Azul após 25 peças', desc: 'A cadeia azul vai de M1 a C3. Faltam a ponte C3–B5 e a ponte de bordo de B5.', links: [['C3', 'B5']], marks: [{ id: 'B4', kind: 'ghost' }, { id: 'C4', kind: 'ghost' }, { id: 'A5', kind: 'ghost' }, { id: 'A6', kind: 'ghost' }], labels: ['M1', 'C3', 'B5', 'B4', 'C4', 'A5', 'A6', 'C5'], last: 'B5', sides: true }),
    `Azul acabou de jogar ${c('B5')}. A cadeia azul vem ligada desde o canto ${c('M1')} até ${c('C3')}. ${c('C3')} e ${c('B5')} formam uma ponte (${c('B4')} ou ${c('C4')}), e ${c('B5')} tem a ponte de bordo para o lado superior (${c('A5')} ou ${c('A6')}). São quatro casas diferentes: Azul já ganhou.`, 'narrow')}
</div>
<div class="sub"><h3>A dupla ameaça</h3>
<p>É a maneira de fechar: uma jogada que cria duas casas vencedoras ao mesmo tempo. O adversário só tapa uma.</p>
${fig(positionOf(g, 27, { title: 'Dupla ameaça de Azul após 27 peças', marks: threats.map(id => ({ id, kind: 'key' as const, label: id })), labels: ['B4', 'B5'], last: 'B4', sides: true }),
    `Na mesma partida, duas peças depois. Azul jogou ${c('B4')} e passou a ganhar em ${list(threats)}. Vermelho tapou ${c('A6')}, Azul ganhou em ${c('A5')}.`)}
<p>As ${num(T.games)} partidas acabaram todas assim: o vencido ficou com duas ou mais casas para tapar e só uma jogada. Antes de cada jogada, conta as casas em que ganharias já, e as dele. Se ele não tiver nenhuma e houver uma jogada que te deixe com duas, joga-a. E faz a mesma conta para o adversário: se ele tiver uma jogada assim, tens de a impedir agora.</p>
<p>Mas não contes com isso para te salvares. Das vezes em que um jogador teve de gastar a sua jogada a impedir uma dupla ameaça, só em ${pct(100 * T.stopDouble.stopperWon / T.stopDouble.stopped)} veio a ganhar a partida. Quem chega a esse ponto perde cerca de três vezes em quatro: a partida inclinou-se antes.</p>
</div>`,
  };
}

function partida(): Section {
  const g = game('natural-141');
  check(g.actions.join(' ') === 'C5 swap L3 L2 K4 M1 J3 K3 I7 I6 J4 J5 H6 H5 G6 G5 F5 F4 E5 E4 D5 D4 B3 C3 A4 B5 F8 B4 A6 A5', 'a partida comentada mudou');
  const moves = movesOf(g);
  const has = (a: string, b: string, carriers: string) => bridges.some(x => [ids[x.a], ids[x.b]].sort().join() === [a, b].sort().join() && x.carriers.map(n => ids[n]).sort().join() === carriers);
  check(has('K3', 'I6', 'J4,J5'), 'ponte K3–I6');
  const adjacent = (a: string, b: string) => neighbors[index.get(a)!]!.includes(index.get(b)!);
  // A perseguição: da peça 12 à 21, cada peça vermelha cola à cabeça da cadeia azul e Azul dá mais um passo.
  const head = ['I6', 'H5', 'G5', 'F4', 'E4', 'D4'];
  const chasers = ['H6', 'G6', 'F5', 'E5', 'D5'];
  check(moves.slice(11, 21).join() === chasers.flatMap((red, i) => [red, head[i + 1]!]).join(), 'ordem da perseguição');
  chasers.forEach((red, i) => {
    check(adjacent(red, head[i]!), `vermelho colado em ${red}`);
    check(adjacent(head[i + 1]!, head[i]!), `azul ligado em ${head[i + 1]}`);
  });
  check(sideDistance[0]![index.get('D4')!] === 3, 'D4 a três traços do lado superior');
  const k = classOfCell.get('C5')!;
  const wall = ['I7', 'H6', 'G6', 'F5', 'E5', 'D5'];
  check(wall.every((id, i) => i === 0 || adjacent(id, wall[i - 1]!)), 'parede vermelha ligada');
  check(wall.every(id => sideMask[index.get(id)!] === 0), 'a parede vermelha não toca em nenhum lado');
  // Três experiências distintas, 120 partidas cada, todas N5 contra N5 depois do ponto indicado:
  // x0 recomeça após 7 peças (o N5 escolhe a peça 8); xa após 9 peças (I7 e I6 como na partida);
  // xb após 8 peças, com a peça vermelha posta por nós em I6.
  const x0 = S.experiments['x3-antes'], xa = S.experiments['x3-jogada'], xb = S.experiments['x3-alternativa'];
  check(x0 && xa && xb, 'faltam as continuações da partida comentada');
  check(xa.ci[0] > xb.ci[1] || draft, 'I6 deixou de separar as duas continuações: rever os comentários das peças 8 e 9');
  check(x0.ci[0] > xb.ci[1] || draft, 'a peça vermelha em I6 deixou de mudar o resultado');
  check(adjacent('I6', 'I7'), 'I6 e I7 vizinhas');
  // O que o N5 jogou com as vermelhas quando recomeçou a partir da peça 7.
  const restarts = (load('x-') as (Game & { label: string })[]).filter(x => x.label === 'x3-antes');
  const eighth = (id: string) => { const set = restarts.filter(x => x.actions[8] === id); return { n: set.length, blue: set.filter(x => x.winnerColor === 'azul').length }; };
  const j5 = eighth('J5');
  check(restarts.length === x0.n && eighth('I6').n === 0, 'o N5 passou a jogar I6 na peça 8');
  check(draft || j5.n > x0.n / 2 && j5.blue > j5.n / 2 && xb.blueWins < xb.n / 2 && xa.blueWins > xa.n / 2, 'as três opções da pergunta sobre a peça 8 mudaram de sentido');
  check(has('I6', 'K3', 'J4,J5') && adjacent('J5', 'K3') && adjacent('J5', 'I6'), 'J5 é uma das casas da ponte K3–I6');
  check(adjacent('C3', 'D4') && adjacent('B5', 'C5') && has('C3', 'B5', 'B4,C4') && sideDistance[0]![index.get('C3')!] === 2, 'ligações do fim da partida');
  const eighthQuiz = quiz(positionOf(g, 7, { title: 'A partida comentada após 7 peças', marks: [{ id: 'J5', kind: 'key', label: 'a' }, { id: 'I6', kind: 'key', label: 'b' }, { id: 'I7', kind: 'key', label: 'c' }], labels: ['K3', 'L2', 'M1', 'C5', 'J3', 'K4', 'L3'], last: 'K3', sides: true }),
    'Antes de veres a partida, experimenta. Foram jogadas 7 peças e Azul acabou de jogar K3. Joga Vermelho. Onde jogarias? Cada resposta mostra o que aconteceu nas partidas N5 contra N5 que continuámos a partir daqui, e como foi medido. Só numa delas Vermelho ficou em vantagem.', [
      { label: 'a (J5)', fb: `Não fomos nós que a pusemos: J5 foi a escolha mais frequente do N5 quando recomeçámos ${x0.n} partidas a partir daqui e o deixámos jogar. Escolheu-a ${j5.n} vezes, e Azul ganhou ${j5.blue} dessas ${j5.n}.` },
      { label: 'b (I6)', right: true, fb: `Pusemos nós a peça vermelha em I6 e deixámos o N5 jogar o resto: em ${xb.n} partidas, Azul só ganhou ${xb.blueWins}. I6 é a casa de onde Azul faria ponte com K3 para avançar pelo centro.` },
      { label: 'c (I7)', fb: `I7 foi a jogada da partida, e Azul respondeu em I6, em ponte com K3. Pusemos nós estas duas peças e deixámos o N5 jogar o resto: em ${xa.n} partidas, Azul ganhou ${xa.blueWins}.` },
    ], '');
  const comments = [
    { ply: 0, text: 'Tabuleiro vazio. Avança para ver a primeira peça.' },
    { ply: 1, text: `O primeiro jogador abre em C5, na 3.ª linha. No mapa do capítulo 3 esta casa vale ${Math.round(k.blueRate)}%. O segundo jogador troca: fica com as azuis e com esta peça. A partir daqui, Azul é o segundo jogador.` },
    { ply: 2, text: 'Vermelho começa junto ao canto de baixo, em L3.' },
    { ply: 3, text: 'Azul responde em L2, na 2.ª linha, vizinha do canto M1.' },
    { ply: 4, text: 'Vermelho joga K4, ao lado de L3: as duas peças vermelhas ficam ligadas.' },
    { ply: 5, text: 'Azul ocupa o canto M1. O grupo L2–M1 já toca nos lados esquerdo e direito. Só lhe falta o lado superior, que fica do outro lado do tabuleiro.' },
    { ply: 6, text: 'Vermelho joga J3 e tenta fechar o grupo azul no canto.' },
    { ply: 7, text: 'K3 liga-se a L2 e mete-se entre as peças vermelhas J3 e K4.' },
    { ply: 8, text: 'Vermelho joga I7. É a pergunta que respondeste antes da partida: a casa ao lado, I6, era a que interessava.' },
    { ply: 9, text: `Azul salta para I6, em ponte com K3 (casas J4 e J5). Avança dois traços de uma vez sem perder a ligação. Recomeçámos a partida a partir daqui ${xa.n} vezes, N5 contra N5: Azul ganhou ${xa.blueWins} de ${xa.n}.` },
    { ply: 10, text: 'Vermelho entra na ponte, em J4.' },
    { ply: 11, text: 'Azul responde na outra casa, J5. A regra da ponte: a ligação K3–I6 fica feita e Vermelho não ganhou nada com a intrusão.' },
    { ply: 12, text: 'Começa a perseguição. Vermelho cola em H6, ao lado de I6.' },
    { ply: 13, text: 'Azul dá um passo em frente, H5. Repara no padrão das próximas jogadas: Vermelho cola, Azul avança.' },
    { ply: 14, text: 'A perseguição continua até à peça 21: Vermelho cola, Azul avança.' },
    { ply: 21, text: 'Cinco vezes seguidas Vermelho colou à cabeça da cadeia azul e cinco vezes Azul deu mais um passo. A cadeia atravessou o centro e está em D4, a três traços do lado superior. Vermelho também tem uma parede ligada, de I7 a D5, mas sem nenhum lado por trás.' },
    { ply: 22, text: 'Vermelho bloqueia em B3, entre a cadeia azul e o lado superior.' },
    { ply: 23, text: 'C3 liga-se a D4 e fica a dois traços do lado superior.' },
    { ply: 24, text: 'Vermelho tapa A4 no bordo.' },
    { ply: 25, text: 'B5 faz ponte com C3 (casas B4 e C4) e tem ponte de bordo para o lado superior (A5 e A6). Fica também ligada a C5, a peça da abertura. É a vitória virtual do capítulo 5: Azul já não pode ser cortado.' },
    { ply: 26, text: 'Vermelho joga noutro sítio. Já não há defesa.' },
    { ply: 27, text: 'B4 fecha a ponte e cria a dupla ameaça: A5 e A6.' },
    { ply: 28, text: 'Vermelho tapa A6.' },
    { ply: 29, text: 'A5. A cadeia azul vai do canto M1, que toca nos lados esquerdo e direito, até ao lado superior. Azul ganha em 29 peças, a partida mais curta das partidas livres.' },
  ];
  check(Math.min(...load('natural').map(x => x.placements)) === 29, 'deixou de ser a partida livre mais curta');
  const keys = [[1, 'Abertura e troca'], [5, 'Canto'], [8, 'A casa I6'], [9, 'Ponte'], [21, 'Perseguição'], [25, 'Vitória virtual'], [29, 'Fim']] as const;
  return {
    id: 'partida', nav: 'Partida comentada', title: 'Uma partida comentada',
    html: `
<p>Esta partida N5 contra N5 tem tudo o que viste até aqui: a troca, a base num canto, uma ponte, uma intrusão reparada, a vitória virtual e a dupla ameaça. É a mais curta das partidas livres.</p>
${eighthQuiz}
<p>Agora a partida inteira. Usa os botões ou as setas do teclado para avançar. Os números dentro das peças indicam a ordem das jogadas, e as peças vermelhas têm um aro por dentro.</p>
<div class="widget" id="replay" tabindex="-1">
<div class="board-box">${boardSvg({ title: 'Partida comentada', desc: 'Tabuleiro da partida comentada. O texto por baixo descreve cada jogada.', interactive: true, role: 'img', sides: true, id: 'replay-board' })}</div>
<p class="status" aria-live="polite"></p>
<p class="comment" aria-live="polite"></p>
<div class="controls">
<button type="button" data-go="first" aria-label="Voltar ao início">⏮</button>
<button type="button" data-go="prev">Anterior</button>
<button type="button" class="primary" data-go="next">Seguinte</button>
<button type="button" data-go="last" aria-label="Ir para o fim">⏭</button>
<input type="range" id="replay-range" min="0" max="${moves.length}" value="1" aria-label="Número da peça">
</div>
<div class="controls" aria-label="Momentos-chave">${keys.map(([ply, label]) => `<button type="button" data-ply="${ply}">${label}</button>`).join('')}</div>
${json('replay-data', { moves, comments, start: 1 })}
</div>
<div class="note"><p><strong>O que levar desta partida.</strong></p>
<p>Azul ganhou com duas coisas. Uma base no canto ${c('M1')}, que toca em dois lados. E uma cadeia a sair dela até ao terceiro lado: com uma ponte quando havia espaço, passo a passo quando Vermelho colou.</p>
<p>A peça 8 foi a oportunidade que Vermelho deixou passar. Medimo-la de três maneiras, sempre com ${x0.n} partidas N5 contra N5. A partir da peça 7, com o N5 a escolher a jogada de Vermelho, Azul ganhou ${x0.blueWins} de ${x0.n}, e o N5 não jogou ${c('I6')} nem uma vez. Depois de ${c('I7')} e da ponte em ${c('I6')}, como na partida, Azul ganhou ${xa.blueWins} de ${xa.n}. Com a peça vermelha posta por nós em ${c('I6')}, Azul só ganhou ${xb.blueWins} de ${xb.n}.</p>
<p>É uma só posição, e não prova que o N5 falhe assim noutras. Mas mostra que há jogadas melhores do que as dele, e esta encontrava-se com uma pergunta simples: de que casa precisa o adversário para avançar? Nesta posição, a casa de que Azul precisava deu a Vermelho um resultado muito melhor do que a escolha livre do N5.</p></div>`,
  };
}

function contraN5(): Section {
  const { seen, repaired } = S.style.intrusion;
  const nat = S.natural;
  const advice = openingAdvice();
  const x2 = S.mapRuleCheck as { n: number; secondSeatWins: number };
  // Quando reparar não chega: natural-236 depois da peça 45.
  const trap = T.repairTrap as { quiet: number; repaired: number; trap: number; avoided: number; repairedAnyway: number; avoidedWon: number };
  check(trap.quiet > 10000 && trap.repaired / trap.quiet > 0.7 && trap.trap > 0 && trap.trap / trap.quiet < 0.01 && trap.avoided > trap.repairedAnyway, 'a regra da ponte deixou de ter só exceções raras');
  const gTrap = game('natural-236'), bTrap = boardAt(gTrap, 45);
  const node = (id: string) => index.get(id)!;
  const red = (id: string) => bTrap[node(id)] === 2, movesTrap = movesOf(gTrap);
  check(movesTrap[44] === 'H4' && movesTrap[45] === 'F5' && movesTrap[46] === 'H3' && gTrap.winnerColor === 'vermelho', 'jogadas do exemplo de reparação');
  check(red('G4') && red('I4') && !bTrap[node('H3')] && bridges.some(b => [ids[b.a], ids[b.b]].sort().join() === 'G4,I4' && b.carriers.map(n => ids[n]).sort().join() === 'H3,H4'), 'ponte do exemplo de reparação');
  check([1, 2].every(color => winningCells(bTrap, color).length === 0 && forcedInTwo(bTrap, color).length === 0 && simpleVirtual(bTrap, color) === undefined), 'o exemplo de reparação tem resposta às duas primeiras perguntas');
  const blueVirtualAfter = (redMove: string) => ids.filter((id, n) => {
    if (bTrap[n] || id === redMove) return false;
    bTrap[node(redMove)] = 2; bTrap[n] = 1;
    const found = simpleVirtual(bTrap, 1) !== undefined;
    bTrap[node(redMove)] = 0; bTrap[n] = 0;
    return found;
  });
  check(blueVirtualAfter('H3').join() === 'F5' && blueVirtualAfter('F5').length === 0, 'refutação do exemplo de reparação');
  check(ids.filter((id, n) => !bTrap[n] && blueVirtualAfter(id).length === 0).sort().join() === 'F5,H5,I5', 'jogadas vermelhas que servem no exemplo de reparação');
  check(trap.trap - trap.avoided - trap.repairedAnyway > 0 && trap.avoidedWon < trap.avoided / 2, 'contas do caso raro da reparação');
  bTrap[node('H3')] = 2; bTrap[node('F5')] = 1;
  const trapLinks = simpleVirtual(bTrap, 1)!;
  bTrap[node('H3')] = 0; bTrap[node('F5')] = 0;
  check(trapLinks.length === 2 && trapLinks.every(link => link.kind === 'ponte'), 'ligações do exemplo de reparação');
  const trapBridges = trapLinks.map(link => {
    const found = bridges.filter(b => bTrap[b.a] === 1 && bTrap[b.b] === 1 && link.carriers.every(n => b.carriers.includes(n)));
    check(found.length === 1, 'ponte azul do exemplo de reparação');
    return [ids[found[0]!.a]!, ids[found[0]!.b]!] as [string, string];
  });
  check(T.winInOne.played === T.winInOne.seen && T.blockOne.blocked === T.blockOne.seen && T.doubleThreat.played === T.doubleThreat.seen && T.stopDouble.stopped === T.stopDouble.stoppable, 'o N5 passou a falhar contas de fim de jogo');
  return {
    id: 'n5', nav: 'Contra o N5', title: 'O plano contra o N5',
    html: `
<p>Com a regra da troca, os dois lugares ficam equilibrados quando o N5 joga contra si próprio: nas ${nat.games} partidas livres, o primeiro jogador ganhou ${nat.firstSeatWins}. Não encontrámos um truque que o derrote sempre. O que encontrámos foi uma vantagem para o segundo jogador, que medimos, uma posição em que o N5 falha a jogada certa, e um conjunto de hábitos para não desperdiçares nada disto.</p>
<ol class="steps">
<li><div><strong>Se puderes, sê o segundo e troca.</strong><span>Quando abre o N5, troca, a não ser que a peça esteja numa das duas casas de cada ponta de um lado (como ${c('A1')} e ${c('A2')}, a laranja no mapa): nas partidas de verificação, o segundo jogador ganhou ${pct(100 * x2.secondSeatWins / x2.n)}. Quando abres tu, não encontrámos abertura que te dê vantagem. Joga uma casa equilibrada, como ${c(advice.best.k.rep)} (quem abriu assim ganhou ${advice.best.e.firstSeatWins} de ${advice.best.e.n} partidas), e conta com uma partida igual.</span></div></li>
<li><div><strong>Bases na 2.ª linha, depois o centro.</strong><span>Não gastes peças no bordo cedo sem um motivo concreto: nas peças 2 a 15, quem pôs lá mais peças do que o adversário ganhou menos vezes, e quem pôs mais no centro ganhou mais (capítulo 4).</span></div></li>
<li><div><strong>Avança com pontes e repara-as.</strong><span>O N5 respondeu logo na outra casa em ${pct(100 * repaired / seen)} das vezes em que o adversário lhe entrou numa ponte. Não contes que ele se esqueça: entra numa ponte dele só quando a tua peça também te serve para outra coisa.</span></div></li>
<li><div><strong>Procura a casa de que o adversário precisa.</strong><span>Na partida comentada, o N5 nunca jogou a casa que tirava a ponte ao adversário, e com ela o resultado invertia-se. Antes de cada jogada, pergunta onde é que ele jogaria se fosse a vez dele. Se essa casa também te serve, joga-a.</span></div></li>
<li><div><strong>No fim, conta como ele.</strong><span>Nas ${num(T.games)} partidas, o N5 jogou a casa vencedora nas ${num(T.winInOne.seen)} vezes em que a tinha, tapou as ${num(T.blockOne.seen)} ameaças simples e, nas ${num(T.doubleThreat.seen)} posições em que nenhum dos dois tinha uma casa vencedora e havia uma jogada que criava duas ou mais, jogou-a sempre. Não te vai oferecer a partida no fim. Faz as três perguntas abaixo antes de cada jogada.</span></div></li>
</ol>
<div class="rule"><h3>Três perguntas antes de cada jogada</h3>
<ol class="plain">
<li><strong>Há uma casa vencedora?</strong> Se é tua, joga-a e ganhas. Se é dele, tapa-a.</li>
<li><strong>Há uma jogada que cria duas ou mais casas vencedoras?</strong> Se é tua, joga-a. Se é dele, tens de lha tirar agora. Se ele tiver várias, ocupar uma delas pode não chegar: procura a jogada que as impede todas (exercício 7).</li>
<li><strong>Entraram numa ponte tua?</strong> Se precisas dela, responde na outra casa. Antes de reparar, vê o caso raro que vem a seguir.</li>
</ol>
<p>Só quando as três respostas forem «não» é que escolhes livremente: a jogada que liga duas bases tuas ou que separa duas dele.</p></div>
<div class="sub"><h3>Quando reparar não chega</h3>
<p>Às vezes, a peça que entra na tua ponte prepara outra jogada mais forte do que o corte. Antes de reparares, pergunta: se eu reparar, ele tem uma jogada que lhe dá a vitória virtual (capítulo 5)? Se tiver, e houver uma jogada que lha tire, joga essa em vez de reparar.</p>
${fig(positionOf(gTrap, 45, { title: 'Reparar em H3 perdia', marks: [{ id: 'H3', kind: 'key', label: 'a' }, { id: 'F5', kind: 'key', label: 'b' }], links: trapBridges, labels: ['G4', 'I4', 'H3', 'F5', 'H4', ...trapBridges.flat().filter(id => id !== 'H4')], last: 'H4', sides: true }),
    `Partida N5 contra N5 após 45 peças. Azul acabou de entrar em ${c('H4')}, uma das duas casas da ponte vermelha ${c('G4')}–${c('I4')}. Joga Vermelho. Se reparar em ${c('H3')} (a), Azul joga ${c('F5')} (b) e fica com a vitória virtual: só lhe faltam as duas pontes a tracejado, ${trapBridges.map(pair => pair.map(c).join('–')).join(' e ')}, que não têm casas em comum. Na partida, Vermelho jogou ${c('F5')} (${c('H5')} ou ${c('I5')} também serviam). Azul cortou a ponte em ${c('H3')} e, mesmo assim, Vermelho ganhou na peça ${movesOf(gTrap).length}.`)}
<p>É raro. Nas ${num(trap.quiet)} entradas em pontes em que as duas primeiras perguntas tinham resposta «não», o N5 reparou logo em ${pct(100 * trap.repaired / trap.quiet)}. Só em ${trap.trap} dessas posições é que reparar deixava o adversário a uma jogada da vitória virtual e havia outra jogada que o impedia. O N5 jogou uma dessas em ${trap.avoided}, reparou em ${trap.repairedAnyway} e, nas outras ${trap.trap - trap.avoided - trap.repairedAnyway}, fez outra jogada que também não o impedia. Mesmo nas ${trap.avoided} vezes em que o impediu, só em ${trap.avoidedWon} acabou por ganhar a partida: quem chega a uma posição assim já está em dificuldades.</p></div>`,
  };
}

function exercicios(): Section {
  const items: string[] = [];
  // 1. Ponte
  items.push(quiz({ title: 'Exercício 1', stones: stonesFrom(['G4', 'H5'], ['G5']), last: 'G5', marks: [{ id: 'F4', kind: 'key', label: 'a' }, { id: 'H4', kind: 'key', label: 'b' }, { id: 'I5', kind: 'key', label: 'c' }], labels: ['G4', 'H5', 'G5', 'H4', 'F4', 'I5'], crop: ['F3', 'F5', 'I4', 'I6', 'H6', 'G3'] },
    'Vermelho acabou de jogar G5, entre as tuas peças G4 e H5. Onde respondes?', [
      { label: 'a (F4)', fb: 'F4 não é vizinha de H5. Vermelho joga H4 e as tuas duas peças ficam separadas.' },
      { label: 'b (H4)', right: true, fb: 'G4 e H5 formavam uma ponte com as casas G5 e H4. Vermelho entrou numa, tu ficas com a outra e as peças ficam ligadas.' },
      { label: 'c (I5)', fb: 'I5 não é vizinha de G4. Vermelho joga H4 e as tuas duas peças ficam separadas.' },
    ]));
  check(bridges.some(b => [ids[b.a], ids[b.b]].sort().join() === 'G4,H5' && b.carriers.map(n => ids[n]).sort().join() === 'G5,H4'), 'ponte G4–H5');
  check(!neighbors[index.get('F4')!]!.includes(index.get('H5')!) && !neighbors[index.get('I5')!]!.includes(index.get('G4')!), 'distratores do exercício 1');
  // 2. Ligação de 3.ª linha
  const zone = ['A4', 'A5', 'A6', 'A7', 'B4', 'B5', 'B6', 'C5'];
  const start = index.get('C4')!, zoneNodes = [start, ...zone.map(id => index.get(id)!)];
  const table = strategy(start, 0, zoneNodes);
  check(table['B5'] === 'B4', 'resposta ao corte em B5');
  // Depois de Vermelho B5 e Azul `reply`, a ligação continua garantida dentro da zona? Joga Vermelho.
  const node = (id: string) => index.get(id)!;
  const holds = (reply: string) => connectsWith(start, 0, zoneNodes, [node(reply)], [node('B5')]);
  // O corte que desfaz a garantia depois de uma resposta errada.
  const refutes = (reply: string) => zone.filter(cut => cut !== 'B5' && cut !== reply && !connectsWith(start, 0, zoneNodes, [node(reply)], [node('B5'), node(cut)], false));
  const keeping = zone.filter(id => id !== 'B5' && holds(id));
  check(keeping.join() === 'B4,B6,C5', `respostas que mantêm a ligação: ${keeping}`);
  check(refutes('A5').join() === 'B4' && refutes('A4').join() === 'B4', 'cortes que refutam A5 e A4');
  check(neighbors[node('A5')]!.filter(n => neighbors[start]!.includes(n)).map(n => ids[n]).sort().join() === 'B4,B5', 'A5 liga-se a C4 só por B4 e B5');
  check(edgeBridges.some(e => ids[e.node] === 'B4' && e.side === 0 && e.carriers.map(n => ids[n]).sort().join() === 'A4,A5'), 'ponte de bordo de B4');
  items.push(quiz({ title: 'Exercício 2', stones: stonesFrom(['C4'], ['B5']), last: 'B5', marks: [{ id: 'A5', kind: 'key', label: 'a' }, { id: 'A4', kind: 'key', label: 'b' }, { id: 'B4', kind: 'key', label: 'c' }], labels: ['C4', 'B5', 'B4', 'A5', 'A4'], crop: ['A3', 'A7', 'C3', 'C6', 'D5', 'D6'] },
    'A tua peça C4 está na 3.ª linha. Vermelho cortou em B5. Qual destas três respostas mantém a ligação ao lado superior?', [
      { label: 'a (A5)', fb: 'A5 fica no bordo, mas só se liga a C4 por B4, porque B5 já é vermelha. Vermelho joga B4 e, com as casas da zona, a ligação deixa de estar garantida.' },
      { label: 'b (A4)', fb: 'A4 fica no bordo, mas não é vizinha de C4. Vermelho joga B4 e, com as casas da zona, a ligação deixa de estar garantida.' },
      { label: 'c (B4)', right: true, fb: 'B4 é vizinha de C4 e fica com a ponte de bordo A4/A5. Se Vermelho tapar uma, jogas a outra. C5 e B6 também mantêm a ligação, mas B4 é a resposta mais curta: fica a uma jogada do lado.' },
    ]));
  // 3 e 4. Troca
  const strong = [...classes].filter(k => k.ci[0] > 0.5 || draft).sort((a, b) => b.blueRate - a.blueRate)[0]!;
  const corner = classOfCell.get('A1')!;
  check(strong && corner.blueRate <= 50 && corner.members.includes('M1'), 'faltam casas claras para os exercícios de troca');
  const strongCell = strong.members.at(-1)!;
  items.push(quiz({ title: 'Exercício 3', stones: { [strongCell]: 'a' }, labels: [strongCell], last: strongCell, sides: true },
    `És o segundo jogador. O adversário abriu em ${strongCell}. Trocas?`, [
      { label: 'Troco', right: true, fb: `${strongCell} é equivalente a ${strong.rep}, que no mapa vale ${Math.round(strong.blueRate)}% para quem fica com a peça. É a abertura mais forte: fica com ela.` },
      { label: 'Não troco', fb: `${strongCell} é equivalente a ${strong.rep}, que no mapa vale ${Math.round(strong.blueRate)}% para quem fica com a peça. Ao não trocar, ficas do lado dos ${100 - Math.round(strong.blueRate)}%.` },
    ]));
  items.push(quiz({ title: 'Exercício 4', stones: { M1: 'a' }, labels: ['M1'], last: 'M1', sides: true },
    'És o segundo jogador. O adversário abriu no canto M1. Trocas?', [
      { label: 'Troco', fb: `Um canto toca em dois lados, mas como primeira peça vale só ${Math.round(corner.blueRate)}% para quem fica com ela. Trocar não te dá vantagem: é quase igual, e o mapa até inclina um pouco contra quem fica com a peça.` },
      { label: 'Não troco', right: true, fb: `Um canto toca em dois lados, mas como primeira peça vale só ${Math.round(corner.blueRate)}% para quem fica com ela. É uma das poucas casas em que o mapa não dá vantagem a quem troca. A diferença é pequena: joga a tua peça.` },
    ]));
  // 5. Dupla ameaça numa partida real
  const g5 = game('natural-62'), board = boardAt(g5, 33);
  const solution = forcedInTwo(board, 2).map(n => ids[n]!);
  check(solution.join() === 'E6' && winningCells(board, 2).length === 0 && winningCells(board, 1).length === 0, 'solução do exercício 5');
  check(movesOf(g5)[33] === 'E6' && g5.winnerColor === 'vermelho', 'o N5 jogou a solução do exercício 5');
  board[index.get('E6')!] = 2;
  const wins = winningCells(board, 2).map(n => ids[n]!).sort();
  board[index.get('E6')!] = 0;
  check(wins.length === 2, 'duas casas vencedoras no exercício 5');
  const distractors = wins;
  for (const id of distractors) {
    board[index.get(id)!] = 2;
    check(winningCells(board, 2).length < 2, `o distrator ${id} também criaria dupla ameaça`);
    board[index.get(id)!] = 0;
  }
  items.push(quiz(positionOf(g5, 33, { title: 'Exercício 5', marks: [{ id: wins[0]!, kind: 'key', label: 'a' }, { id: wins[1]!, kind: 'key', label: 'b' }, { id: 'E6', kind: 'key', label: 'c' }], labels: ['E6', ...wins], sides: true }),
    'Posição de uma partida N5 contra N5 após 33 peças. Joga Vermelho. Qual destas jogadas ganha à força?', [
      { label: `a (${wins[0]})`, fb: `${wins[0]} é uma das duas casas finais, mas jogada primeiro cria no máximo uma ameaça e Azul tapa-a. A ordem certa começa em E6.` },
      { label: `b (${wins[1]})`, fb: `${wins[1]} é uma das duas casas finais, mas jogada primeiro cria no máximo uma ameaça e Azul tapa-a. A ordem certa começa em E6.` },
      { label: 'c (E6)', right: true, fb: `Depois de E6, Vermelho ganha em ${wins[0]} ou em ${wins[1]}. Azul só tapa uma. Foi a jogada do N5.` },
    ], ''));
  // 6. Vitória virtual numa partida real: reconhecer a ligação atacada.
  const g6 = game('natural-30'), b6 = boardAt(g6, 33);
  const pending = simpleVirtual(b6, 1);
  check(pending && pending.map(l => l.kind + ' ' + l.carriers.map(n => ids[n]).sort().join('/')).sort().join() === 'bordo K1/L1,ponte H2/H3,ponte J2/J3', 'ligações pendentes do exercício 6');
  check(g6.winnerColor === 'azul' && winningCells(b6, 1).length === 0 && winningCells(b6, 2).length === 0, 'posição do exercício 6');
  const linkEnds = (carriers: string) => { const b = bridges.find(x => x.carriers.map(n => ids[n]).sort().join('/') === carriers && b6[x.a] === 1 && b6[x.b] === 1)!; return [ids[b.a]!, ids[b.b]!].sort(); };
  const hit = linkEnds('J2/J3'), spare = linkEnds('H2/H3');
  const edge = edgeBridges.find(e => b6[e.node] === 1 && e.carriers.map(n => ids[n]).sort().join('/') === 'K1/L1')!;
  check(hit.join() === 'I3,K2' && spare.join() === 'G3,I3' && ids[edge.node] === 'K2', `pontes do exercício 6: ${hit} ${spare} ${ids[edge.node]}`);
  const virtualProof = new VirtualConnection();
  b6[node('J2')] = 2;
  for (const reply of ['J3', 'H3', 'K1']) {
    b6[node(reply)] = 1;
    check((simpleVirtual(b6, 1) !== undefined && virtualProof.provesWin(b6, 1)) === (reply === 'J3'), `resposta ${reply} no exercício 6`);
    b6[node(reply)] = 0;
  }
  b6[node('J2')] = 0;
  const sideName = ['superior', 'esquerdo', 'direito'][edge.side]!;
  items.push(quiz({ ...positionOf(g6, 33, { title: 'Exercício 6', marks: [{ id: 'H3', kind: 'key', label: 'a' }, { id: 'J3', kind: 'key', label: 'b' }, { id: 'K1', kind: 'key', label: 'c' }], labels: ['G3', 'I3', 'K2', 'J2'], last: 'J2', sides: true }), stones: { ...positionOf(g6, 33).stones, J2: 'v' } },
    'Posição de uma partida N5 contra N5 após 33 peças, com mais uma peça vermelha posta por nós. És Azul e tinhas a vitória virtual, com três ligações pendentes. Vermelho acabou de jogar J2. Onde respondes?', [
      { label: 'a (H3)', fb: `H3 pertence a outra ligação, a ponte ${spare.join('–')}, em que Vermelho ainda não entrou. Vermelho joga J3 e corta a ponte ${hit.join('–')}: a vitória deixa de estar garantida.` },
      { label: 'b (J3)', right: true, fb: `J2 e J3 são as duas casas da ponte ${hit.join('–')}. Vermelho entrou numa, tu ficas com a outra. As outras duas ligações continuam com as duas casas livres: a ponte ${spare.join('–')} (H2 e H3) e a ponte de bordo de ${ids[edge.node]} para o lado ${sideName} (K1 e L1).` },
      { label: 'c (K1)', fb: `K1 pertence a outra ligação, a ponte de bordo de ${ids[edge.node]}, em que Vermelho ainda não entrou. Vermelho joga J3 e corta a ponte ${hit.join('–')}: a vitória deixa de estar garantida.` },
    ], ''));
  // 7. Tirar todas as duplas ameaças
  const g7 = game('natural-199'), b7 = boardAt(g7, 41);
  check(forcedInTwo(b7, 1).map(n => ids[n]).sort().join() === 'A5,B4,B5' && winningCells(b7, 1).length === 0 && winningCells(b7, 2).length === 0 && forcedInTwo(b7, 2).length === 0, 'ameaças do exercício 7');
  const after7 = (red: string) => {
    b7[node(red)] = 2;
    const next = forcedInTwo(b7, 1).map(n => ids[n]!);
    let wins7: string[] = [];
    if (next.length) { b7[node(next[0]!)] = 1; wins7 = winningCells(b7, 1).map(n => ids[n]!).sort(); b7[node(next[0]!)] = 0; }
    b7[node(red)] = 0;
    return { next, wins: wins7 };
  };
  const defences = ids.filter((id, n) => !b7[n] && after7(id).next.length === 0);
  check(defences.join() === 'A5' && movesOf(g7)[41] === 'A5' && g7.winnerColor === 'azul', 'defesa única do exercício 7');
  const viaB4 = after7('B4'), viaB5 = after7('B5');
  check(viaB4.next.join() === 'B5' && viaB4.wins.length === 2 && viaB5.next.join() === 'B4' && viaB5.wins.length === 2, 'refutações do exercício 7');
  items.push(quiz(positionOf(g7, 41, { title: 'Exercício 7', marks: [{ id: 'B4', kind: 'key', label: 'a' }, { id: 'B5', kind: 'key', label: 'b' }, { id: 'A5', kind: 'key', label: 'c' }], labels: ['C4', 'A4', 'A6'], last: 'C4', sides: true }),
    'Posição de uma partida N5 contra N5 após 41 peças. Azul acabou de jogar C4 e tem três jogadas que criam uma dupla ameaça: a, b e c. Joga Vermelho. Só uma jogada lhe tira as três. Qual?', [
      { label: 'a (B4)', fb: `Vermelho ocupa uma das casas, mas Azul joga ${viaB4.next[0]} e fica a ganhar em ${viaB4.wins.join(' e em ')}. Vermelho só tapa uma.` },
      { label: 'b (B5)', fb: `Vermelho ocupa uma das casas, mas Azul joga ${viaB5.next[0]} e fica a ganhar em ${viaB5.wins.join(' e em ')}. Vermelho só tapa uma.` },
      { label: 'c (A5)', right: true, fb: `A5 é a casa de que as duplas ameaças de Azul precisam todas. Foi a jogada do N5. Mesmo assim, Azul acabou por ganhar na peça ${movesOf(g7).length}, por outro caminho: quem chega a este ponto já está em dificuldades.` },
    ], ''));
  return {
    id: 'exercicios', nav: 'Exercícios', title: 'Exercícios',
    html: `<p>Escolhe uma resposta em cada posição. Podes experimentar as outras para ver porque falham.</p>${items.join('\n')}`,
  };
}

function treino(): Section {
  return {
    id: 'treino', nav: 'Treino', title: 'Como treinar até à final',
    html: `
<p>A final é a 19 de fevereiro de 2027. O portal tem cinco níveis; os três últimos são os que interessam para a preparar.</p>
<ol class="steps">
<li><div><strong>Ligações, até serem automáticas.</strong><span>Joga contra o N3 Tática até nunca perderes uma ponte nem uma ponte de bordo. Sempre que o adversário entrar numa ponte tua, responde na outra casa, a não ser que uma das duas primeiras perguntas do capítulo 7 tenha resposta «sim»: há uma casa vencedora, tua ou dele, ou uma jogada que cria duas ou mais, tua ou dele. Quando isto já for automático, junta o caso raro do fim do capítulo 7.</span></div></li>
<li><div><strong>Abertura, nos dois lugares.</strong><span>Contra o N4 Estratégia e o N5 Final, alterna: uma partida a abrir, uma partida como segundo. Decide cada troca pelo mapa, até o saberes de cor.</span></div></li>
<li><div><strong>Finais, a contar.</strong><span>Faz as três perguntas antes de cada jogada, sem pressa, e não só no fim: na partida comentada, a vitória virtual chegou na peça 25 e a partida acabou na 29. O N5 não falha estas contas; para lhe ganhar, tu também não podes falhar.</span></div></li>
<li><div><strong>Rever cada derrota.</strong><span>Depois de perderes, procura a jogada em que o adversário ficou com a vitória virtual e recua algumas jogadas. Pergunta de que casa é que ele precisava e que tu podias ter ocupado primeiro.</span></div></li>
</ol>
<p>Regista o resultado de cada partida e o lugar em que jogaste. Passa ao nível seguinte quando ganhares mais de metade das últimas dez partidas, contando os dois lugares.</p>`,
  };
}

function metodo(): Section {
  const clock = S.clock;
  const xCount = (prefix: string) => Object.entries(S.experiments as Record<string, { n: number }>).filter(([label]) => label.startsWith(prefix)).reduce((sum, [, e]) => sum + e.n, 0);
  const xTotal = xCount('x');
  const kv = S.keptVersusMap.kept as { n: number; blueWins: number };
  const span = S.shape.junctionRange as { ambiguous: number; min: { corner: number; interior: number; side: number }; max: { corner: number; interior: number; side: number } };
  // Partidas em que a penúltima jogada do vencedor tapou a única casa vencedora do adversário e criou a dupla ameaça final.
  const blockAndDouble = games.filter(g => {
    const moves = placementsOf(g), n = moves.length, winner = g.winnerColor === 'azul' ? 1 : 2;
    const theirs = winningCells(boardAt(g, n - 3), 3 - winner);
    return theirs.length === 1 && theirs[0] === moves[n - 3] && winningCells(boardAt(g, n - 2), winner).length >= 2;
  }).length;
  check(blockAndDouble === T.games - T.doubleThreat.seen, 'as partidas fora da contagem de duplas ameaças deixaram de ser as que tapam e ameaçam na mesma jogada');
  check(clock.cuts === 0 && clock.experimentGamesWithCuts <= 1 && clock.experimentCuts <= 3, 'há partidas interrompidas pelo relógio');
  return {
    id: 'metodo', nav: 'Método', title: 'Como foi feito e o que fica por saber',
    html: `
<ul class="plain">
<li><strong>Motor.</strong> Todas as partidas usam o N5 publicado no portal, com o mesmo orçamento de trabalho e o teto de 800 ms por jogada. Cada partida tem uma semente registada e pode ser repetida.</li>
<li><strong>Partidas.</strong> ${num(S.generatedFrom.natural)} partidas livres desde o tabuleiro vazio, em que o N5 escolhe a abertura e decide a troca. ${num(S.generatedFrom.forced)} partidas com a primeira peça fixada, ${S.generatedFrom.forced / size} por casa, em que Vermelho joga a seguir sem poder trocar. ${num(S.generatedFrom.swapDecisions)} decisões de troca, 30 por casa. E ${num(xTotal)} partidas de verificação: ${num(xCount('x1-'))} com cinco aberturas fixadas e o N5 a decidir a troca, ${num(xCount('x2-'))} com a regra da troca aplicada às aberturas do N5, e ${num(xCount('x3-'))} a partir de três pontos da partida comentada.</li>
<li><strong>Em paralelo.</strong> As partidas correram seis de cada vez, cada processo preso a um núcleo do processador, para não se atrasarem umas às outras.</li>
<li><strong>Relógio.</strong> Nas partidas livres e de primeira peça fixada, nenhuma decisão foi interrompida pelo teto de tempo: as partidas em que isso aconteceu foram repetidas com a mesma semente. Nas de verificação sobrou ${clock.experimentGamesWithCuts === 1 ? 'uma partida' : clock.experimentGamesWithCuts + ' partidas'} com ${clock.experimentCuts} decisões cortadas, mesmo depois de repetida num núcleo livre. Ficou na amostra, porque o teto faz parte do N5 publicado.</li>
<li><strong>Ligações ao lado.</strong> As ligações de 2.ª e 3.ª linha foram provadas por pesquisa exaustiva de todas as sequências de cortes dentro da zona indicada. Para a 4.ª linha não temos prova.</li>
<li><strong>Pontes.</strong> Contámos as jogadas em que o adversário entrou numa ponte que ligava dois grupos separados do N5. Conta como reparada quando o N5 respondeu logo na outra casa; se a mesma jogada entrou em duas pontes, basta ter reparado uma.</li>
<li><strong>Quando reparar não chega.</strong> Nas entradas em pontes em que nenhum dos dois tinha uma casa vencedora nem uma jogada de dupla ameaça, verificámos se, depois de cada reparação possível, o adversário tinha uma jogada que lhe dava uma vitória virtual, e se havia outra jogada que o impedia. Como o programa só reconhece algumas vitórias virtuais, pode haver mais casos do que os contados.</li>
<li><strong>Vitória virtual.</strong> O programa só reconhece a vitória virtual feita de pontes e pontes de bordo sem casas em comum. Há ligações garantidas de outros tipos que lhe escapam, por isso as contagens são mínimos.</li>
<li><strong>Formas de vitória.</strong> Em cada partida classificámos o ponto de encontro de uma cadeia vencedora com o tamanho mínimo. Em ${num(span.ambiguous)} partidas há outro ponto de encontro possível, na mesma cadeia ou noutra do mesmo tamanho, que cairia noutra forma: conforme a escolha, o canto fica entre ${pct(100 * span.min.corner / N)} e ${pct(100 * span.max.corner / N)}, o interior entre ${pct(100 * span.min.interior / N)} e ${pct(100 * span.max.interior / N)}, e um só lado entre ${pct(100 * span.min.side / N)} e ${pct(100 * span.max.side / N)}.</li>
<li><strong>Primeiras peças.</strong> Para as peças 2 a 15, sete de cada jogador, contámos quantas cada um pôs em cada zona. Em cada zona, comparámos as vitórias de quem pôs lá mais peças do que o adversário com a taxa de vitória que a sua cor tem no conjunto das partidas. Empates na contagem ficam de fora.</li>
<li><strong>Fim de jogo.</strong> Em cada posição a partir da peça 13, calculámos todas as casas que ganhavam numa jogada e todas as jogadas que criavam uma dupla ameaça sem defesa (duas ou mais casas vencedoras), e comparámos com a jogada do N5. As duplas ameaças só se contam nas posições em que nenhum dos dois tinha uma casa vencedora; nas ${num(T.games - T.doubleThreat.seen)} partidas restantes, a jogada que tapou uma casa vencedora criou ela própria a dupla ameaça final.</li>
</ul>
<div class="note"><p><strong>Limites.</strong></p>
<p>Tudo isto mede o N5 contra o N5. Não medimos jogadores humanos, e um finalista pode jogar de outra maneira. As percentagens têm margem de erro: com ${Math.min(...classes.map(k => k.n))} partidas, um valor de 50% tem um intervalo de confiança de cerca de ${Math.round(100 * 1.96 * Math.sqrt(0.25 / Math.min(...classes.map(k => k.n))))} pontos para cada lado. Usa o mapa da abertura como guia e não como tabela exata.</p>
<p>Há um resultado que não sabemos explicar. Nas partidas livres, quem ficou com a primeira peça ganhou ${S.natural.blueWins} de ${S.natural.games}; para as mesmas aberturas, o mapa previa ${Math.round(S.secondSeatRule.expectedBlueWins)}. E nas ${kv.n} partidas livres em que o N5 não trocou, quem abriu ganhou ${kv.blueWins} (${pct(100 * kv.blueWins / kv.n)}), bem mais do que nas partidas de verificação das cinco aberturas, embora a resposta do N5 venha da mesma rotina de abertura. A explicação do capítulo 3 fica, por isso, incompleta. As aberturas não são as mesmas e as amostras são pequenas, mas a diferença é maior do que esperávamos. Por isso a conclusão sobre abrir contra o N5 é só esta: não encontrámos uma abertura que dê vantagem.</p></div>`,
  };
}

export const builders = [tabuleiro, ligacoes, abertura, plano, vitorias, partida, contraN5, exercicios, treino, metodo];
