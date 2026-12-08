import { Lance, Vignette, hexPoints, type Cell, type VignetteProps } from './VignettePrimitives';
// Nex 11×11 (mesma projeção do NexGame, hexágonos flat-top), posição legal após 8 turnos
// (cada turno: 1 peça própria + 1 neutra). Âmbar liga NW–SE; no hover joga (4,4) + neutra (8,6).
const R = 3.4, H = Math.sqrt(3) / 2, RP = R * 0.68;
const c = ([x, y]: Cell) => ({ cx: 60 - 15 * R + (x + y) * 1.5 * R, cy: 60 + (y - x) * H * R });
const line = (cells: Cell[]) => cells.map(k => `${c(k).cx.toFixed(2)},${c(k).cy.toFixed(2)}`).join(' ');
function margem(de: Cell, para: Cell, nx: number, ny: number) {
  const a = c(de), b = c(para), len = Math.hypot(b.cx - a.cx, b.cy - a.cy), ux = (b.cx - a.cx) / len, uy = (b.cy - a.cy) / len, o = R + 1.2, e = R / 2;
  return `M ${(a.cx - ux * e + nx * o).toFixed(2)} ${(a.cy - uy * e + ny * o).toFixed(2)} L ${(b.cx + ux * e + nx * o).toFixed(2)} ${(b.cy + uy * e + ny * o).toFixed(2)}`;
}
const Peca = ({ k, tipo }: { k: Cell; tipo: 'ambar' | 'branca' | 'neutra' }) => tipo === 'branca'
  ? <circle cx={c(k).cx} cy={c(k).cy} r={RP} fill="var(--papel)" stroke="var(--tinta-suave)" strokeWidth={0.9} />
  : <circle cx={c(k).cx} cy={c(k).cy} r={RP} fill={tipo === 'ambar' ? 'var(--jogo-nex)' : 'var(--tinta-suave)'} />;
const Fio = ({ cells }: { cells: Cell[] }) => <polyline points={line(cells)} fill="none" stroke="var(--jogo-nex)" strokeWidth={1.1} strokeLinecap="round" strokeLinejoin="round" opacity={0.45} />;
const CAMINHO: Cell[] = [[6, 0], [6, 1], [5, 2], [5, 3]], BRANCAS: Cell[] = [[2, 5], [3, 5], [4, 5], [5, 5]];
const NEUTRAS: Cell[] = [[9, 2], [2, 2], [8, 4], [1, 7], [7, 7], [3, 8], [8, 8], [6, 9]];
const CELULAS = Array.from({ length: 121 }, (_, i) => c([i % 11, Math.floor(i / 11)]));
export default function NexVignette(props: VignetteProps) {
  return <Vignette {...props}>
    <g fill="var(--papel)" stroke="var(--linha)" strokeWidth={0.4} strokeLinejoin="round">
      {CELULAS.map(({ cx, cy }, i) => <polygon key={i} points={hexPoints(cx, cy, R)} />)}
    </g>
    <g fill="none" strokeWidth={1.6} strokeLinecap="round">
      <path d={margem([0, 0], [10, 0], -0.5, -H)} stroke="var(--jogo-nex)" />
      <path d={margem([0, 10], [10, 10], 0.5, H)} stroke="var(--jogo-nex)" />
      <path d={margem([10, 0], [10, 10], 0.5, -H)} stroke="var(--tinta-suave)" opacity={0.55} />
      <path d={margem([0, 0], [0, 10], -0.5, H)} stroke="var(--tinta-suave)" opacity={0.55} />
    </g>
    <Fio cells={CAMINHO} />
    <g opacity={0.8}>{NEUTRAS.map(k => <Peca key={k.join()} k={k} tipo="neutra" />)}</g>
    {BRANCAS.map(k => <Peca key={k.join()} k={k} tipo="branca" />)}
    {CAMINHO.map(k => <Peca key={k.join()} k={k} tipo="ambar" />)}
    <Lance><Fio cells={[[5, 3], [4, 4]]} /><g opacity={0.8}><Peca k={[8, 6]} tipo="neutra" /></g><Peca k={[4, 4]} tipo="ambar" /></Lance>
  </Vignette>;
}
