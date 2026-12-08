import type { CSSProperties, ReactNode, SVGProps } from 'react';
// Primitivas partilhadas das vinhetas decorativas dos cartões de jogo (viewBox 120×120).
// O lance de assinatura ([data-lance]) surge no hover/focus do .game-card, sem JS.
export interface VignetteProps { animate?: boolean; className?: string }
export type Cell = readonly [number, number];
const CSS = `.vig--anim [data-lance]{opacity:0;transform:var(--from,none);transform-box:fill-box;transform-origin:center;transition:opacity 300ms ease,transform 300ms ease}
.vig--anim [data-atari]{transition:opacity 300ms ease}
.game-card:hover .vig--anim [data-lance],.game-card:focus-within .vig--anim [data-lance]{opacity:1;transform:none}
.game-card:hover .vig--anim [data-atari],.game-card:focus-within .vig--anim [data-atari]{opacity:.35}
@media (prefers-reduced-motion:reduce){.vig--anim [data-lance],.vig--anim [data-atari]{opacity:1;transition:none;transform:none}}`;
export function Vignette({ animate = true, className, children }: VignetteProps & { children: ReactNode }) {
  return <svg viewBox="0 0 120 120" width="100%" height="100%" aria-hidden="true" focusable="false"
    className={['vig', animate && 'vig--anim', className].filter(Boolean).join(' ')}>
    {animate && <style>{CSS}</style>}{children}
  </svg>;
}
/** Lance animado; `from` é a transformação inicial antes do hover. */
export const Lance = ({ from, children }: { from?: string; children: ReactNode }) =>
  <g data-lance="" style={from ? { '--from': from } as CSSProperties : undefined}>{children}</g>;
/** Grelha de linhas: `n` linhas igualmente espaçadas entre `a` e `b` em ambos os eixos. */
export function GridLines({ a, b, n, ...rest }: { a: number; b: number; n: number } & SVGProps<SVGGElement>) {
  const step = (b - a) / (n - 1);
  const ps = Array.from({ length: n }, (_, i) => a + i * step);
  return <g {...rest}>{ps.map(p => <line key={`h${p}`} x1={a} y1={p} x2={b} y2={p} />)}
    {ps.map(p => <line key={`v${p}`} x1={p} y1={a} x2={p} y2={b} />)}</g>;
}
export const Board = (p: SVGProps<SVGRectElement>) => <rect rx={4} fill="var(--papel)" stroke="var(--linha)" strokeWidth={1} {...p} />;
/** Vértices de um hexágono em (x, y); `rot` em graus do primeiro vértice. */
export const hexPoints = (x: number, y: number, r: number, rot = 0) => Array.from({ length: 6 }, (_, i) => {
  const a = (Math.PI / 180) * (60 * i + rot);
  return `${(x + r * Math.cos(a)).toFixed(2)},${(y + r * Math.sin(a)).toFixed(2)}`;
}).join(' ');
export const Dots = ({ at, r, ...rest }: { at: { x: number; y: number }[]; r: number } & SVGProps<SVGGElement>) =>
  <g {...rest}>{at.map(({ x, y }) => <circle key={`${x},${y}`} cx={x} cy={y} r={r} />)}</g>;
