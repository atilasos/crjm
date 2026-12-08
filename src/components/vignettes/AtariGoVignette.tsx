import { Board, Dots, GridLines, Lance, Vignette, type Cell, type VignetteProps } from './VignettePrimitives';
// Atari Go 9×9, posição legal (validada com logic.ts): a branca de (3,5) está em atari;
// no hover as pretas capturam em (4,5) e a pedra esbate-se.
const p = ([l, c]: Cell) => ({ x: 12 + c * 12, y: 12 + l * 12 });
const R = 5, [ax, ay] = [p([3, 5]).x, p([3, 5]).y], lance = p([4, 5]);
const PRETAS: Cell[] = [[2, 5], [3, 4], [3, 6], [6, 2]], BRANCAS: Cell[] = [[1, 3], [5, 3], [5, 4]];
const HOSHI: Cell[] = [[2, 2], [2, 6], [4, 4], [6, 2], [6, 6]];
export default function AtariGoVignette(props: VignetteProps) {
  return <Vignette {...props}>
    <Board x={2} y={2} width={116} height={116} rx={6} />
    <GridLines a={12} b={108} n={9} stroke="var(--tinta-suave)" strokeWidth={0.6} opacity={0.5} />
    <Dots at={HOSHI.map(p)} r={1.3} fill="var(--tinta-suave)" opacity={0.5} />
    <Dots at={PRETAS.map(p)} r={R} fill="var(--jogo-atari)" />
    <g fill="var(--papel)" stroke="var(--jogo-atari)" strokeWidth={1}>
      <Dots at={BRANCAS.map(p)} r={R} /><circle data-atari="" cx={ax} cy={ay} r={R} />
    </g>
    {props.animate !== false && <Lance from="translateY(-4px) scale(0.6)"><circle cx={lance.x} cy={lance.y} r={R} fill="var(--jogo-atari)" /></Lance>}
  </Vignette>;
}
