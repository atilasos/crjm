import { Board, GridLines, Lance, Vignette, type Cell, type VignetteProps } from './VignettePrimitives';
// Gatos & Cães 8×8, posição legal (G(3,3) C(1,1) G(4,4) C(6,6) G(2,4) C(1,6) G(4,2)); no hover o cão joga (6,2).
const C = 13, M = 8;
const at = ([l, c]: Cell) => ({ x: M + c * C + C / 2, y: M + l * C + C / 2 });
const Gato = ({ cell }: { cell: Cell }) => {
  const { x, y } = at(cell);
  return <g fill="var(--jogo-gatos)">
    {[-1, 1].map(s => <polygon key={s} points={`${x + s * 4.4},${y - 1.2} ${x + s * 3.6},${y - 6.2} ${x + s * 0.9},${y - 3.6}`} />)}
    <circle cx={x} cy={y} r={4.4} />
  </g>;
};
const Cao = ({ cell }: { cell: Cell }) => <rect x={at(cell).x - 4.2} y={at(cell).y - 4.2} width={8.4} height={8.4} rx={2.6} fill="var(--tinta)" />;
const GATOS: Cell[] = [[3, 3], [4, 4], [2, 4], [4, 2]], CAES: Cell[] = [[1, 1], [6, 6], [1, 6]];
export default function GatosCaesVignette(props: VignetteProps) {
  return <Vignette {...props}>
    <Board x={M} y={M} width={8 * C} height={8 * C} />
    <rect x={M + 3 * C} y={M + 3 * C} width={2 * C} height={2 * C} fill="var(--jogo-gatos)" opacity={0.08} />
    <GridLines a={M} b={M + 8 * C} n={9} stroke="var(--linha)" strokeWidth={0.75} />
    {GATOS.map(c => <Gato key={c.join()} cell={c} />)}
    {CAES.map(c => <Cao key={c.join()} cell={c} />)}
    <Lance from="translateY(5px)"><Cao cell={[6, 2]} /></Lance>
  </Vignette>;
}
