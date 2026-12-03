// Utilitários partilhados pelo gerador do guia.
import { readFileSync } from 'node:fs';
import { boardSvg, type Diagram } from './board-svg';

export const root = 'artifacts/y-arena/n5-selfplay/';
export const S = JSON.parse(readFileSync(root + 'summary.json', 'utf8'));
/** Medições de fim de jogo (tactics.ts). */
export const T = JSON.parse(readFileSync(root + 'tactics.json', 'utf8'));
/** As frases qualitativas do guia dependem destas verificações. */
export const draft = Boolean(process.env.GUIA_RASCUNHO);
// No rascunho, as experiências ainda por correr aparecem a zeros para se poder rever a página.
if (draft) S.experiments = new Proxy(S.experiments ?? {}, { get: (target, key) => target[key as string] ?? { prefix: [], n: 1, blueWins: 0, firstSeatWins: 0, swaps: 0, ci: [0, 0], seatCI: [0, 0] } });
export const check = (condition: unknown, message: string) => {
  if (condition) return;
  if (!draft) throw new Error('Guia desatualizado: ' + message);
  console.warn('RASCUNHO, verificação falhada: ' + message);
};
export const c = (id: string) => `<span class="c">${id}</span>`;
export const pct = (value: number, digits = 0) => value.toFixed(digits).replace('.', ',') + '%';
export const num = (value: number) => value >= 10000 ? String(value).replace(/\B(?=(\d{3})+$)/g, ' ') : String(value);
export const fig = (d: Diagram, caption: string, cls = '') =>
  `<figure><div class="board-box ${cls}">${boardSvg(d)}</div><figcaption>${caption}</figcaption></figure>`;
