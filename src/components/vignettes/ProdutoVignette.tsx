import { gerarPosicoesValidas, posToKey, type Posicao } from '../../games/produto/types';
import { Lance, Vignette, hexPoints, type VignetteProps } from './VignettePrimitives';
// Produto hex-61, posição legal: esmeralda 3×2 = 6, brancas 2×2 = 4; no hover surge (2,2) → 3×3 = 9.
const R = 7, RP = R * 0.6;
const c = ({ q, r }: Posicao) => ({ x: 60 + R * Math.sqrt(3) * (q + r / 2), y: 60 + R * 1.5 * r });
const pos = (l: [number, number][]) => l.map(([q, r]) => ({ q, r }));
const Peca = ({ p, esmeralda }: { p: Posicao; esmeralda?: boolean }) => <circle cx={c(p).x} cy={c(p).y} r={RP}
  fill={esmeralda ? 'var(--jogo-produto)' : 'var(--papel)'} stroke={esmeralda ? 'var(--tinta)' : 'var(--tinta-suave)'} strokeWidth={esmeralda ? 0.75 : 1.5} />;
export default function ProdutoVignette(props: VignetteProps) {
  return <Vignette {...props}>
    <g fill="var(--papel)" stroke="var(--linha)" strokeWidth={0.75}>
      {gerarPosicoesValidas().map(p => <polygon key={posToKey(p)} points={hexPoints(c(p).x, c(p).y, R, -90)} />)}
    </g>
    {pos([[-2, -1], [-1, -2], [0, 2], [1, 2]]).map(p => <Peca key={posToKey(p)} p={p} />)}
    {pos([[-1, 0], [0, 0], [1, -1], [2, 1], [3, 1]]).map(p => <Peca key={posToKey(p)} p={p} esmeralda />)}
    {props.animate !== false && <Lance from="translate(0, -5px)"><Peca p={{ q: 2, r: 2 }} esmeralda /></Lance>}
  </Vignette>;
}
