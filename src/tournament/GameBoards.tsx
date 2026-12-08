/**
 * Tabuleiros "puros" do modo campeonato: recebem o estado do jogo por prop, emitem jogadas por
 * `onMove` e não gerem o estado do jogo (é o servidor/mock que manda).
 */
import { useState, useRef, type ReactNode } from 'react';
import { useTranslation } from '../i18n/LanguageProvider';
import { getCorJogador } from '../games/nex/logic';
import { CASAS_CENTRAIS, type GatosCaesState, type Posicao as GatosCaesPosicao } from '../games/gatos-caes/types';
import type { DominorioState, Domino, Posicao as DominorioPosicao } from '../games/dominorio/types';
import { getDominoPreview } from '../games/dominorio/logic';
import type { QuelhasState, Segmento, Posicao as QuelhasPosicao } from '../games/quelhas/types';
import { criarSegmentoEntrePosicoes, getCelulasSegmento } from '../games/quelhas/logic';
import type { ProdutoState, Posicao as ProdutoPosicao } from '../games/produto/types';
import type { AtariGoState, Posicao as AtariGoPosicao } from '../games/atari-go/types';
import type { NexState, Posicao as NexPosicao } from '../games/nex/types';

export type { GatosCaesState, GatosCaesPosicao, DominorioState, Domino, DominorioPosicao, QuelhasState, Segmento, QuelhasPosicao, ProdutoState, ProdutoPosicao, AtariGoState, AtariGoPosicao, NexState, NexPosicao };
export { CASAS_CENTRAIS } from '../games/gatos-caes/types';
export { FaiscaBoard } from '../games/faisca/FaiscaBoard';
export { YTournamentBoard } from './YTournamentBoard';

type Role = 'jogador1' | 'jogador2';
interface BoardProps<S, M> { state: S; isMyTurn: boolean; myRole: Role; onMove: (move: M) => void }
const same = (a: { linha: number; coluna: number } | null | undefined, linha: number, coluna: number) => !!a && a.linha === linha && a.coluna === coluna;
const ACTIVE = '[background:color-mix(in_srgb,var(--ouro)_12%,transparent)] ring-1 ring-[var(--ouro)]';
const CHIP = 'text-[11px] [color:var(--tinta-suave)] [background:var(--fundo)] px-3 py-1 rounded-full border [border-color:var(--linha)]';

/** Cartões dos dois jogadores (o meu fica destacado), estado da vez e dica opcional. */
function Legend({ myRole, isMyTurn, players, hint, children }: {
  myRole: Role; isMyTurn: boolean; players: [ReactNode, string, ReactNode?][]; hint?: string | false; children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-3 text-sm [color:var(--tinta)]">
      <div className="flex justify-center gap-8">
        {players.map(([icon, label, stats], i) => {
          const mine = myRole === (i === 0 ? 'jogador1' : 'jogador2');
          return (
            <div key={label} className={`flex flex-col items-center gap-1 p-2 rounded-lg transition-all ${mine ? ACTIVE : ''}`}>
              <div className="flex items-center gap-2">
                {icon}<span className="font-semibold [color:var(--tinta)]">{t(label)}</span>
                {mine && <span className="text-[10px] [color:var(--tinta-suave)]">{t("(tu)")}</span>}
              </div>
              {stats}
            </div>
          );
        })}
      </div>
      {children}
      <div className="text-xs font-medium">
        {isMyTurn ? <span className="[color:var(--sucesso)] animate-pulse">{t("É a tua vez de jogar!")}</span>
          : <span className="[color:var(--tinta-suave)]">{t("A aguardar pela jogada do adversário...")}</span>}
      </div>
      {isMyTurn && hint && <div className={CHIP}>{t(hint)}</div>}
    </div>
  );
}
const Stat = ({ children, small }: { children: ReactNode; small?: boolean }) => <div className={`${small ? 'text-[10px]' : 'text-xs'} [color:var(--tinta-suave)]`}>{children}</div>;
const Piece = ({ className }: { className: string }) => <div className={`${className} shadow-sm`} />;

/** Grelha quadrada de botões (uma casa por botão). */
function SquareGrid({ rows, className, cell, onMouseLeave }: { rows: unknown[][]; className: string; cell: (linha: number, coluna: number) => ReactNode; onMouseLeave?: () => void }) {
  return <div className={`grid h-full ${className}`} onMouseLeave={onMouseLeave}>{rows.map((linha, l) => linha.map((_, c) => cell(l, c)))}</div>;
}

// ============================================================================
// Gatos & Cães (jogador1 = Gatos, jogador2 = Cães)
// ============================================================================
export function GatosCaesBoard({ state, isMyTurn, myRole, onMove }: BoardProps<GatosCaesState, GatosCaesPosicao>) {
  const { t } = useTranslation();
  const valida = (l: number, c: number) => isMyTurn && state.jogadasValidas.some(j => same(j, l, c));
  return (
    <div className="space-y-4">
      <div className="aspect-square max-w-md mx-auto">
        <SquareGrid rows={state.tabuleiro} className="grid-cols-8 gap-1 bg-amber-900 p-2 rounded-xl" cell={(l, c) => {
          const celula = state.tabuleiro[l]?.[c], ok = valida(l, c);
          const fundo = celula !== 'vazia' ? 'bg-gray-50' : CASAS_CENTRAIS.some(p => same(p, l, c)) ? 'bg-amber-200' : 'bg-gray-100';
          const estado = ok ? 'ring-3 ring-green-400 bg-green-100 cursor-pointer hover:bg-green-200' : celula === 'vazia' ? 'cursor-not-allowed opacity-70' : '';
          return (
            <button key={`${l}-${c}`} onClick={() => ok && onMove({ linha: l, coluna: c })} disabled={!ok}
              className={`aspect-square rounded-md flex items-center justify-center transition-all duration-200 text-3xl md:text-4xl ${fundo} ${estado}`}>
              {celula === 'gato' && <span className="drop-shadow-lg select-none">🐱</span>}
              {celula === 'cao' && <span className="drop-shadow-lg select-none">🐶</span>}
            </button>
          );
        }} />
      </div>
      <Legend myRole={myRole} isMyTurn={isMyTurn} players={[
        [<span className="text-2xl drop-shadow-sm">🐱</span>, 'Gatos (J1)', <Stat>{t("Total: ")}{state.totalGatos}</Stat>],
        [<span className="text-2xl drop-shadow-sm">🐶</span>, 'Cães (J2)', <Stat>{t("Total: ")}{state.totalCaes}</Stat>],
      ]} hint={myRole === 'jogador1'
        ? !state.primeiroGatoColocado ? 'Coloca o primeiro Gato numa casa central (amarela)' : 'Coloca um Gato (não pode ser adjacente a Cães)'
        : !state.primeiroCaoColocado ? 'Coloca o primeiro Cão fora das casas centrais' : 'Coloca um Cão (não pode ser adjacente a Gatos)'}>
        <div className="flex items-center gap-2 text-xs [color:var(--tinta-suave)]">
          <div className="w-4 h-4 bg-amber-200 rounded border border-amber-400/50 shadow-sm" />
          <span>{t("Casas centrais (Obrigatórias no 1.º Gato)")}</span>
        </div>
      </Legend>
    </div>
  );
}

const ORIENTATION_PIECES: [ReactNode, string][] = [[<Piece className="w-3 h-6 bg-pink-500 rounded" />, 'Vertical (J1)'], [<Piece className="w-6 h-3 bg-cyan-500 rounded" />, 'Horizontal (J2)']];
// Classes completas (o Tailwind só gera classes escritas por extenso).
const TINTS = { vertical: { 400: 'bg-pink-400 ring-2 ring-pink-300', 500: 'bg-pink-500 ring-2 ring-pink-300' }, horizontal: { 400: 'bg-cyan-400 ring-2 ring-cyan-300', 500: 'bg-cyan-500 ring-2 ring-cyan-300' } };
const orientationTint = (vertical: boolean, shade: 400 | 500) => TINTS[vertical ? 'vertical' : 'horizontal'][shade];

// ============================================================================
// Dominório (jogador1 = Vertical, jogador2 = Horizontal)
// ============================================================================
export function DominorioBoard({ state, isMyTurn, myRole, onMove }: BoardProps<DominorioState, Domino>) {
  const [preview, setPreview] = useState<Domino | null>(null);
  const inicio = (l: number, c: number) => (isMyTurn && state.jogadasValidas.find(d => same(d.pos1, l, c))) || null;
  const ultima = state.dominosColocados.at(-1) ?? null;
  const cobre = (d: Domino | null, l: number, c: number) => !!d && (same(d.pos1, l, c) || same(d.pos2, l, c));
  const cellClass = (l: number, c: number) => {
    const celula = state.tabuleiro[l]?.[c];
    if (celula === 'vazia') return cobre(preview, l, c) ? orientationTint(myRole === 'jogador1', 400) : 'bg-gray-100 hover:bg-gray-200 cursor-pointer';
    return `${celula === 'ocupada-vertical' ? 'bg-pink-500' : 'bg-cyan-500'} ${cobre(ultima, l, c) ? 'ring-2 ring-yellow-400 ring-offset-1 ring-offset-emerald-800' : ''}`;
  };
  return (
    <div className="space-y-4">
      <div className="aspect-square max-w-md mx-auto">
        <SquareGrid rows={state.tabuleiro} className="grid-cols-8 gap-1 bg-emerald-800 p-2 rounded-xl" onMouseLeave={() => setPreview(null)} cell={(l, c) => (
          <button key={`${l}-${c}`} disabled={!inicio(l, c)} className={`aspect-square rounded-md flex items-center justify-center transition-all duration-150 ${cellClass(l, c)}`}
            onClick={() => { const d = inicio(l, c); if (d) { onMove(d); setPreview(null); } }}
            onMouseEnter={() => isMyTurn && setPreview(getDominoPreview(state, { linha: l, coluna: c }))}>
            {state.tabuleiro[l]?.[c] !== 'vazia' && <div className="w-2 h-2 rounded-full bg-white/50"></div>}
          </button>
        )} />
      </div>
      <Legend myRole={myRole} isMyTurn={isMyTurn} players={ORIENTATION_PIECES}
        hint={myRole === 'jogador1' ? 'Clica para colocar um dominó VERTICAL' : 'Clica para colocar um dominó HORIZONTAL'} />
    </div>
  );
}

// ============================================================================
// Quelhas (misère; segmentos escolhidos por casa inicial e casa final)
// ============================================================================
export function QuelhasBoard({ state, isMyTurn, myRole, onMove, onSwap }: BoardProps<QuelhasState, Segmento> & { onSwap?: () => void }) {
  const { t } = useTranslation();
  const orientacao = myRole === 'jogador1' ? state.orientacaoJogador1 : state.orientacaoJogador2;
  const [inicio, setInicio] = useState<QuelhasPosicao | null>(null);
  const [preview, setPreview] = useState<Segmento | null>(null);
  const startOk = (l: number, c: number) => isMyTurn && state.jogadasValidas.some(s => s.orientacao === orientacao && same(s.inicio, l, c));
  const segmentoAte = (l: number, c: number) => (isMyTurn && inicio ? criarSegmentoEntrePosicoes(state, { linha: inicio.linha, coluna: inicio.coluna }, { linha: l, coluna: c }) : null);
  const cellClass = (l: number, c: number) => {
    if (state.tabuleiro[l]?.[c] === 'ocupada') return 'bg-indigo-600';
    if (same(inicio, l, c)) return `${orientationTint(orientacao === 'vertical', 500)} cursor-pointer scale-110 z-10`;
    if (preview && getCelulasSegmento(preview).some(p => same(p, l, c))) return `${orientationTint(orientacao === 'vertical', 400)} cursor-pointer`;
    return (inicio ? segmentoAte(l, c) : startOk(l, c)) ? 'bg-gray-100 ring-1 ring-white/10 hover:bg-gray-200 cursor-pointer' : 'bg-gray-200 opacity-40';
  };
  const handleClick = (l: number, c: number) => {
    if (!isMyTurn) return;
    if (inicio && same(inicio, l, c)) return setInicio(null); // a mesma casa cancela
    const segmento = segmentoAte(l, c);
    if (segmento) { onMove(segmento); setInicio(null); setPreview(null); return; }
    if (startOk(l, c)) setInicio({ linha: l, coluna: c }); // primeiro clique ou nova casa inicial
  };
  return (
    <div className="space-y-4">
      <div className="rounded-lg p-2 text-center border [border-color:var(--ouro)] [background:color-mix(in_srgb,var(--ouro)_10%,transparent)]">
        <p className="[color:var(--tinta)] font-semibold text-[11px] flex items-center justify-center gap-2"><span>⚠️</span>{t(" MISÈRE: Quem fizer a última jogada PERDE!")}</p>
      </div>
      <div className="aspect-square max-w-md mx-auto relative group">
        <SquareGrid rows={state.tabuleiro} className="grid-cols-10 gap-0.5 bg-gray-600 p-1 rounded-xl shadow-2xl" onMouseLeave={() => setPreview(null)} cell={(l, c) => (
          <button key={`${l}-${c}`} onClick={() => handleClick(l, c)} onMouseEnter={() => { if (inicio) setPreview(segmentoAte(l, c)); }}
            className={`aspect-square rounded-sm flex items-center justify-center transition-all duration-150 text-xs font-bold ${cellClass(l, c)}`}
            disabled={state.tabuleiro[l]?.[c] === 'ocupada'} />
        )} />
      </div>
      <Legend myRole={myRole} isMyTurn={isMyTurn} players={ORIENTATION_PIECES}
        hint={inicio ? 'Clica na casa final para completar o segmento' : `Clica na casa inicial para o teu segmento ${orientacao.toUpperCase()}`}>
      </Legend>
      {state.trocaDisponivel && isMyTurn && onSwap && (
        <div className="flex justify-center">
          <button onClick={onSwap} className="mt-2 px-3 py-1.5 rounded-lg [background:var(--tinta)] [color:var(--fundo)] text-[11px] font-medium hover:[background:var(--tinta-suave)] transition-colors">{t("🔄 Usar regra de troca")}</button>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Produto (hexágono de lado 5, pointy-top)
// ============================================================================
const HEX = 22;
const PRODUTO_CELLS = (() => {
  const cells: { q: number; r: number; x: number; y: number }[] = [];
  for (let q = -4; q <= 4; q++) for (let r = -4; r <= 4; r++) {
    if (Math.abs(q + r) <= 4) cells.push({ q, r, x: HEX * Math.sqrt(3) * (q + r / 2), y: HEX * 1.5 * r });
  }
  const minX = Math.min(...cells.map(c => c.x)) - HEX, minY = Math.min(...cells.map(c => c.y)) - HEX;
  const width = Math.max(...cells.map(c => c.x)) + HEX - minX, height = Math.max(...cells.map(c => c.y)) + HEX - minY;
  return { cells: cells.map(c => ({ ...c, x: c.x - minX, y: c.y - minY })), width, height };
})();
const hexPoints = (x: number, y: number, size: number, rot: number) =>
  Array.from({ length: 6 }, (_, i) => { const a = (Math.PI / 180) * (60 * i + rot); return `${x + size * Math.cos(a)},${y + size * Math.sin(a)}`; }).join(' ');

export function ProdutoBoard({ state, isMyTurn, myRole, onMove }: BoardProps<ProdutoState, ProdutoPosicao>) {
  const { t } = useTranslation();
  const [corSelecao, setCorSelecao] = useState<'preta' | 'branca' | null>(null);
  const valida = (q: number, r: number) => isMyTurn && state.casasVazias.some(j => j.q === q && j.r === r);
  const minhaCor = myRole === 'jogador1' ? 'preta' : 'branca';
  const handleCellClick = (q: number, r: number) => {
    if (!valida(q, r)) return;
    // Na primeira jogada do jogo, a cor tem de ser a do jogador.
    onMove({ pos: { q, r }, cor: state.primeiraJogada ? minhaCor : corSelecao || minhaCor } as any);
  };
  const colorButton = (cor: 'preta' | 'branca', label: string, dot: string) => {
    const blocked = state.primeiraJogada && minhaCor !== cor;
    const selected = (state.primeiraJogada && minhaCor === cor) || corSelecao === cor || (!state.primeiraJogada && !corSelecao && minhaCor === cor);
    return (
      <button onClick={() => !state.primeiraJogada && setCorSelecao(cor)} disabled={blocked}
        className={`flex-1 max-w-[120px] px-3 py-2 rounded-lg border flex items-center justify-center gap-2 transition-all ${selected
          ? '[background:color-mix(in_srgb,var(--ouro)_12%,transparent)] [border-color:var(--ouro)] ring-2 ring-[var(--ouro)] [color:var(--tinta)]'
          : '[background:var(--fundo)] [border-color:var(--linha)] [color:var(--tinta-suave)] grayscale'} ${blocked ? 'opacity-20 cursor-not-allowed' : ''}`}>
        <div className={`w-3 h-3 rounded-full ${dot}`}></div><span className="text-xs font-semibold">{t(label)}</span>
      </button>
    );
  };
  const score = (p: ProdutoState['pontuacaoPretas']) => <Stat small>{t("Grupo: ")}{p.maiorGrupo} / {p.segundoMaiorGrupo}{t(" | Produto: ")}{p.produto}</Stat>;
  const { cells, width, height } = PRODUTO_CELLS;
  return (
    <div className="space-y-4">
      <div className="rounded-xl p-4 border [background:var(--fundo)] [border-color:var(--linha)]">
        <label className="[color:var(--tinta-suave)] text-[10px] font-bold uppercase tracking-wider mb-3 block text-center">{t("Cor da peça a colocar")}</label>
        <div className="flex justify-center gap-4">
          {colorButton('preta', 'Preta', 'bg-gray-900 border border-gray-600')}
          {colorButton('branca', 'Branca', 'bg-indigo-50 border border-indigo-300')}
        </div>
      </div>
      <div className="relative w-full max-w-sm mx-auto flex justify-center py-4">
        <svg width={width + 20} height={height + 20} viewBox={`-10 -10 ${width + 20} ${height + 20}`} className="max-w-full drop-shadow-2xl">
          <defs>
            <linearGradient id="gradPreta" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stopColor="#4b5563" /><stop offset="100%" stopColor="#000000" /></linearGradient>
            <linearGradient id="gradBranca" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stopColor="#ffffff" /><stop offset="100%" stopColor="#cbd5e1" /></linearGradient>
          </defs>
          {cells.map(({ q, r, x, y }) => {
            const celula = state.tabuleiro[`${q},${r}`] || 'vazia';
            const emCurso = state.jogadaEmCurso.pos1?.q === q && state.jogadaEmCurso.pos1?.r === r;
            const preta = celula === 'preta' || (emCurso && state.jogadaEmCurso.cor1 === 'preta');
            const ok = valida(q, r);
            return (
              <g key={`${q},${r}`} onClick={() => handleCellClick(q, r)} className={ok ? 'cursor-pointer group' : ''}>
                <polygon points={hexPoints(x, y, HEX, -90)} fill="#f5f5f5" stroke={emCurso ? '#10b981' : '#d1d5db'} strokeWidth={emCurso ? 3 : 1.5} className="transition-all duration-300 group-hover:fill-gray-200" />
                {(celula !== 'vazia' || emCurso) && <circle cx={x} cy={y} r={HEX * 0.7} fill={preta ? 'url(#gradPreta)' : 'url(#gradBranca)'} stroke={preta ? '#000' : '#94a3b8'} strokeWidth="1" className="drop-shadow-md transition-all duration-500" />}
                {celula === 'vazia' && !emCurso && ok && <circle cx={x} cy={y} r={HEX * 0.4} fill="#10b981" className="opacity-40 filter-none group-hover:opacity-60 transition-opacity animate-pulse" />}
              </g>
            );
          })}
        </svg>
      </div>
      <Legend myRole={myRole} isMyTurn={isMyTurn} players={[
        [<span className="text-xl">🔴</span>, 'Pretas (J1)', score(state.pontuacaoPretas)],
        [<span className="text-xl">🔵</span>, 'Brancas (J2)', score(state.pontuacaoBrancas)],
      ]} hint={state.jogadaEmCurso.pos1 ? 'Coloca a segunda peça' : `Coloca a primeira peça (${state.primeiraJogada ? 'cor obrigatória' : 'qualquer cor'})`} />
    </div>
  );
}

// ============================================================================
// Atari Go (jogador1 = Pretas, jogador2 = Brancas)
// ============================================================================
export function AtariGoBoard({ state, isMyTurn, myRole, onMove }: BoardProps<AtariGoState, AtariGoPosicao>) {
  const { t } = useTranslation();
  const n = state.tabuleiro.length;
  const edge = (i: number, a: string, b: string, c: string) => (i === 0 ? a : i === n - 1 ? b : c);
  return (
    <div className="space-y-4">
      <div className="aspect-square max-w-sm mx-auto p-4 rounded-xl shadow-lg relative bg-amber-200" style={{ backgroundImage: 'linear-gradient(135deg, #f5d89a 0%, #e8c76b 100%)' }}>
        <SquareGrid rows={state.tabuleiro} className="grid-cols-9 w-full" cell={(l, c) => {
          const celula = state.tabuleiro[l]?.[c];
          const ultima = same(state.ultimaJogada, l, c);
          const ok = isMyTurn && state.jogadasValidas.some(j => same(j, l, c));
          const preta = celula === 'preta';
          return (
            <button key={`${l}-${c}`} onClick={() => ok && onMove({ linha: l, coluna: c })} disabled={!ok || !isMyTurn} className={`relative w-full aspect-square ${ok ? 'cursor-pointer' : 'cursor-default'}`}>
              <div className="absolute inset-0 flex items-center justify-center">
                <div className={`absolute h-[2px] bg-gray-800/60 top-1/2 -translate-y-1/2 ${edge(c, 'left-1/2 right-0', 'left-0 right-1/2', 'left-0 right-0')}`} />
                <div className={`absolute w-[2px] bg-gray-800/60 left-1/2 -translate-x-1/2 ${edge(l, 'top-1/2 bottom-0', 'top-0 bottom-1/2', 'top-0 bottom-0')}`} />
              </div>
              {[2, 4, 6].includes(l) && [2, 4, 6].includes(c) && <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 bg-gray-800 rounded-full z-10" />}
              {celula !== 'vazia' && (
                <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[85%] h-[85%] rounded-full z-20 shadow-md ${preta
                  ? 'bg-gradient-to-br from-gray-700 via-gray-900 to-black' : 'bg-gradient-to-br from-white via-gray-100 to-gray-200 border border-gray-300'} ${ultima ? 'ring-2 ring-yellow-400' : ''}`}>
                  <div className={`absolute top-1 left-1 w-2 h-2 rounded-full ${preta ? 'bg-gray-600' : 'bg-white'} opacity-60`} />
                  {ultima && <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full ${preta ? 'bg-white' : 'bg-black'}`} />}
                </div>
              )}
              {celula === 'vazia' && ok && <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[40%] h-[40%] rounded-full bg-green-400 opacity-40 z-10 hover:opacity-70 transition-opacity" />}
            </button>
          );
        }} />
      </div>
      <Legend myRole={myRole} isMyTurn={isMyTurn} players={[
        [<Piece className="w-4 h-4 rounded-full bg-black" />, 'Pretos (J1)', <Stat>{t("Capturas: ")}{state.pedrasCapturadas.brancas}</Stat>],
        [<Piece className="w-4 h-4 rounded-full bg-white border border-gray-300" />, 'Brancos (J2)', <Stat>{t("Capturas: ")}{state.pedrasCapturadas.pretas}</Stat>],
      ]}>
        <div className="px-4 py-1.5 rounded-full text-[11px] flex items-center gap-2 border [border-color:var(--perigo)] [color:var(--perigo)] [background:color-mix(in_srgb,var(--perigo)_10%,transparent)]">
          <span>⚔️</span><span><b>{t("Objetivo:")}</b>{t(" A primeira captura vence o jogo!")}</span>
        </div>
      </Legend>
    </div>
  );
}

// ============================================================================
// Nex (losango 11×11, hexágonos flat-top; colocação ou substituição)
// ============================================================================
const NEX_SIZE = 16, NEX_W = Math.sqrt(3) * NEX_SIZE, NEX_H = 2 * NEX_SIZE;
const NEX_X_RANGE = 21 * NEX_H * 0.75, NEX_Y_RANGE = 11 * NEX_W, NEX_CENTER_Y = NEX_Y_RANGE / 2 + NEX_SIZE * 2;
const NEX_FILL: Record<string, string> = { preta: '#1f2937', branca: '#ffffff', neutra: '#9ca3af' };
type NexSelecao = { posPropria?: NexPosicao; posNeutra?: NexPosicao; neutrasParaProprias: NexPosicao[]; propriaParaNeutra?: NexPosicao };
const toggleClass = (on: boolean, onClass: string, offClass: string) => (on ? onClass : offClass);

export function NexBoard({ state, isMyTurn, myRole: _myRole, onMove }: BoardProps<NexState, NexPosicao>) {
  const { t } = useTranslation();
  const [tipoAcao, setTipoAcao] = useState<'colocacao' | 'substituicao' | null>(null);
  const [selecao, setSelecao] = useState<NexSelecao>({ neutrasParaProprias: [] });
  const [tipoSelecao, setTipoSelecao] = useState<'propria' | 'neutra'>('propria');
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStart = useRef({ x: 0, y: 0 });
  const reset = () => { setSelecao({ neutrasParaProprias: [] }); setTipoAcao(null); };
  const handleCellClick = (x: number, y: number) => {
    if (!isMyTurn) return;
    const celula = state.tabuleiro[x]?.[y];
    if (tipoAcao === 'colocacao') {
      if (celula !== 'vazia') return;
      if (!selecao.posPropria && tipoSelecao === 'propria') setSelecao({ ...selecao, posPropria: { x, y } });
      else if (!selecao.posNeutra && tipoSelecao === 'neutra' && selecao.posPropria) {
        onMove({ tipo: 'colocacao', posPropria: selecao.posPropria, posNeutra: { x, y } } as any);
        reset();
      }
    } else if (tipoAcao === 'substituicao') {
      const { neutrasParaProprias: neutras } = selecao;
      if (tipoSelecao === 'neutra') {
        if (celula === 'neutra' && !neutras.some(p => p.x === x && p.y === y) && neutras.length < 2) setSelecao({ ...selecao, neutrasParaProprias: [...neutras, { x, y }] });
      } else if (celula === getCorJogador(state, state.jogadorAtual) && neutras.length === 2) {
        onMove({ tipo: 'substituicao', neutrasParaProprias: neutras as [NexPosicao, NexPosicao], propriaParaNeutra: { x, y } } as any);
        reset();
      }
    }
  };
  const selectTipo = (tipo: 'colocacao' | 'substituicao') => { setTipoAcao(tipo); setSelecao({ neutrasParaProprias: [] }); setTipoSelecao(tipo === 'colocacao' ? 'propria' : 'neutra'); };
  const isSel = (col: number, row: number) => {
    const at = (p?: NexPosicao) => p?.x === col && p?.y === row;
    return tipoAcao === 'colocacao' ? at(selecao.posPropria) || at(selecao.posNeutra)
      : tipoAcao === 'substituicao' && (selecao.neutrasParaProprias.some(at) || at(selecao.propriaParaNeutra));
  };
  const actionButton = (tipo: 'colocacao' | 'substituicao', label: string) => (
    <button onClick={() => selectTipo(tipo)} className={`px-3 py-1.5 rounded-lg font-medium text-xs transition-all ${toggleClass(tipoAcao === tipo,
      'border border-transparent [background:var(--tinta)] [color:var(--fundo)]', 'border [border-color:var(--linha)] [color:var(--tinta-suave)] hover:[background:color-mix(in_srgb,var(--tinta)_6%,transparent)]')}`}>{t(label)}</button>
  );
  const selButton = (tipo: 'propria' | 'neutra', label: ReactNode) => (
    <button onClick={() => setTipoSelecao(tipo)} className={`px-2 py-1 rounded text-[10px] ${toggleClass(tipoSelecao === tipo,
      '[background:color-mix(in_srgb,var(--tinta)_12%,transparent)] [color:var(--tinta)]', '[background:var(--fundo)] [color:var(--tinta-suave)]')}`}>{label}</button>
  );
  return (
    <div className="space-y-4">
      <div className="rounded-xl p-3 border [background:var(--fundo)] [border-color:var(--linha)]">
        <div className="flex justify-center gap-3 mb-2">
          {actionButton('colocacao', 'Colocação')}
          {actionButton('substituicao', 'Substituição')}
          {state.swapDisponivel && <button onClick={() => onMove({ type: 'nex_swap' } as any)} className="px-3 py-1.5 rounded-lg font-medium text-xs [background:var(--tinta)] [color:var(--fundo)]">{t("🔄 Swap")}</button>}
          {tipoAcao && <button onClick={reset} className="px-2 py-1 [color:var(--perigo)] text-xs underline ml-2">{t("Cancelar")}</button>}
        </div>
        {tipoAcao && (
          <div className="flex justify-center gap-2 mt-2">
            {selButton('propria', t(tipoAcao === 'colocacao' ? 'Própria' : 'Sua (Sacrifício)'))}
            {selButton('neutra', <>{t("Neutras ")}{t(tipoAcao === 'substituicao' && `(${selecao.neutrasParaProprias.length}/2)`)}</>)}
          </div>
        )}
      </div>
      <div className="relative group">
        {(pan.x !== 0 || pan.y !== 0) && <button onClick={() => setPan({ x: 0, y: 0 })} className="absolute top-2 right-2 z-10 px-2 py-1 [background:var(--tinta)] [color:var(--fundo)] text-[10px] rounded-lg [box-shadow:var(--sombra)]">{t("↺ Reset")}</button>}
        <div className="overflow-hidden rounded-xl border [background:var(--fundo)] [border-color:var(--linha)] cursor-grab active:cursor-grabbing"
          onMouseDown={e => {
            const target = e.target as SVGElement;
            if (target.tagName === 'polygon' || target.closest('polygon')) return;
            setIsDragging(true);
            dragStart.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
          }}
          onMouseMove={e => { if (isDragging) setPan({ x: e.clientX - dragStart.current.x, y: e.clientY - dragStart.current.y }); }}
          onMouseUp={() => setIsDragging(false)} onMouseLeave={() => setIsDragging(false)}>
          <div style={{ transform: `translate(${pan.x}px, ${pan.y}px)`, transition: isDragging ? 'none' : 'transform 0.1s' }} className="p-12 inline-block relative">
            {/* Indicadores de canto */}
            <div className="absolute top-0 left-0 w-4 h-4 rounded-full bg-gray-800" />
            <div className="absolute bottom-0 right-0 w-4 h-4 rounded-full bg-gray-800" />
            <div className="absolute top-0 right-0 w-4 h-4 rounded-full bg-white border border-gray-800" />
            <div className="absolute bottom-0 left-0 w-4 h-4 rounded-full bg-white border border-gray-800" />
            <svg width={NEX_X_RANGE + 50} height={NEX_Y_RANGE + 50} viewBox={`-20 ${-NEX_CENTER_Y} ${NEX_X_RANGE + 40} ${NEX_Y_RANGE + 40}`}>
              {Array.from({ length: 121 }, (_, i) => {
                const row = Math.floor(i / 11), col = i % 11, sel = isSel(col, row);
                return <polygon key={`${col}-${row}`} points={hexPoints((row + col) * NEX_H * 0.75, (row - col) * NEX_W / 2, NEX_SIZE - 1, 0)}
                  fill={NEX_FILL[state.tabuleiro[col]?.[row] as string] ?? '#fef3c7'} stroke={sel ? '#4ade80' : '#92400e'} strokeWidth={sel ? 3 : 1}
                  className="cursor-pointer hover:opacity-80" onClick={() => handleCellClick(col, row)} />;
              })}
            </svg>
          </div>
        </div>
      </div>
      <div className="text-center">
        <div className="text-[11px] [color:var(--tinta-suave)] font-medium uppercase tracking-wider mb-2">{t("Legenda")}</div>
        <div className="flex justify-center gap-4 text-xs [color:var(--tinta-suave)]">
          <div className="flex items-center gap-1.5"><div className="w-3 h-3 rounded-full bg-gray-900" />{t(" Pretas (↖↘)")}</div>
          <div className="flex items-center gap-1.5"><div className="w-3 h-3 rounded-full bg-white border border-gray-400" />{t(" Brancas (↗↙)")}</div>
          <div className="flex items-center gap-1.5"><div className="w-3 h-3 rounded-full bg-gray-400" />{t(" Neutras")}</div>
        </div>
      </div>
      <div className="text-center text-xs">
        {isMyTurn ? <span className="[color:var(--sucesso)] font-medium animate-pulse">{t("É a tua vez! ")}{t(tipoAcao ? 'Completa a ação.' : 'Escolhe uma ação.')}</span>
          : <span className="[color:var(--tinta-suave)]">{t("A aguardar adversário...")}</span>}
      </div>
    </div>
  );
}
