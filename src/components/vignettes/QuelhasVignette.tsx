import { Board, Dots, Lance, Vignette, type VignetteProps } from './VignettePrimitives';
// Quelhas 10×10 (um ponto por célula), posição legal alcançável começando pelo Vertical;
// o lance animado é a jogada seguinte do Horizontal (linha 2, colunas 4–5).
type S = readonly [linha: number, coluna: number, comprimento: number, vertical: boolean];
const P = 10, M = 15;
const Seg = ({ s: [l, c, n, v] }: { s: S }) => {
  const x = M + c * P, y = M + l * P, d = (n - 1) * P;
  return <line x1={x} y1={y} x2={v ? x : x + d} y2={v ? y + d : y} stroke="var(--jogo-quelhas)" strokeWidth={5} strokeLinecap="round" strokeOpacity={v ? 1 : 0.65} />;
};
const SEGMENTOS: S[] = [[1, 2, 4, true], [5, 0, 3, false], [0, 7, 3, true], [8, 6, 3, false], [6, 4, 4, true]];
const PONTOS = Array.from({ length: 100 }, (_, i) => ({ x: M + (i % 10) * P, y: M + Math.floor(i / 10) * P }));
export default function QuelhasVignette(props: VignetteProps) {
  return <Vignette {...props}>
    <Board x={5.5} y={5.5} width={109} height={109} rx={12} />
    <Dots at={PONTOS} r={1.1} fill="var(--tinta-suave)" fillOpacity={0.45} />
    {SEGMENTOS.map(s => <Seg key={s.join()} s={s} />)}
    <Lance from="translateX(-6px)"><Seg s={[2, 4, 2, false]} /></Lance>
  </Vignette>;
}
