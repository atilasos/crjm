import { Board, GridLines, Lance, Vignette, type VignetteProps } from './VignettePrimitives';
// Dominório 8×8, meio-jogo legal: 3 verticais (azul) e 3 horizontais; é a vez do Vertical, que joga (2,3)-(3,3).
type D = readonly [linha: number, coluna: number, vertical: boolean];
const C = 13, M = 8;
function Domino({ d: [l, c, v], cor }: { d: D; cor: string }) {
  const x = M + c * C + 1.5, y = M + l * C + 1.5, w = v ? C - 3 : 2 * C - 3, h = v ? 2 * C - 3 : C - 3;
  const meio = v ? { x1: x + 2, y1: M + (l + 1) * C, x2: x + w - 2, y2: M + (l + 1) * C } : { x1: M + (c + 1) * C, y1: y + 2, x2: M + (c + 1) * C, y2: y + h - 2 };
  return <g><rect x={x} y={y} width={w} height={h} rx={3} fill={cor} /><line {...meio} stroke="var(--papel)" strokeWidth={1} opacity={0.55} /></g>;
}
const HORIZONTAIS: D[] = [[4, 1, false], [6, 4, false], [1, 5, false]];
const VERTICAIS: D[] = [[1, 2, true], [3, 4, true], [5, 1, true]];
export default function DominorioVignette(props: VignetteProps) {
  return <Vignette {...props}>
    <Board x={M} y={M} width={104} height={104} />
    <GridLines a={M} b={M + 104} n={9} stroke="var(--linha)" strokeWidth={0.6} />
    {HORIZONTAIS.map(d => <Domino key={d.join()} d={d} cor="var(--tinta-suave)" />)}
    {VERTICAIS.map(d => <Domino key={d.join()} d={d} cor="var(--jogo-dominorio)" />)}
    <Lance from="translateY(-6px)"><Domino d={[2, 3, true]} cor="var(--jogo-dominorio)" /></Lance>
  </Vignette>;
}
