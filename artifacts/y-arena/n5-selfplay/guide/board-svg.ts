// Desenho do tabuleiro oficial em SVG, a partir das coordenadas e ligações de board.ts.
import { LIGACOES, NOS } from '../../../../src/games/y/board';

const BY_ID = new Map(NOS.map(node => [node.id, node]));
export type Stone = 'a' | 'v';
export interface Mark { id: string; kind: 'key' | 'safe' | 'danger' | 'ghost'; label?: string }
export interface Diagram {
  stones?: Record<string, Stone>;
  /** Número de ordem escrito dentro da peça. */
  numbers?: Record<string, number>;
  marks?: Mark[];
  /** Pontes ou ligações a destacar com traço interrompido. */
  links?: [string, string][];
  /** Casas pintadas: classe CSS e texto opcional. */
  cells?: Record<string, { cls: string; text?: string }>;
  /** Casas cujo nome aparece por baixo. 'all' mostra todas. */
  labels?: 'all' | string[];
  /** Recorta o desenho à volta destas casas. */
  crop?: string[];
  sides?: boolean;
  last?: string;
  title: string;
  desc?: string;
  /** Atributos extra por casa (para os desenhos interativos). */
  interactive?: boolean;
  /** Papel acessível; por omissão, 'group' se for interativo e 'img' se não. */
  role?: 'group' | 'img';
  id?: string;
}

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function boardSvg(d: Diagram): string {
  // A altura deixa espaço para o nome da casa M1, que fica por baixo do canto inferior.
  let box = d.sides ? [-45, -92, 944, 992] : [-25, -15, 904, 905];
  if (d.crop) {
    const nodes = d.crop.map(id => BY_ID.get(id)!);
    const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y);
    const pad = 72;
    // Os nomes das casas do bordo ficam por fora do tabuleiro: folga extra em cima e em baixo.
    const extra = d.labels ? 30 : 0;
    box = [Math.min(...xs) - pad, Math.min(...ys) - pad - extra, Math.max(...xs) - Math.min(...xs) + 2 * pad, Math.max(...ys) - Math.min(...ys) + 2 * pad + extra + (d.labels ? 14 : 0)];
  }
  const inside = (x: number, y: number) => x >= box[0]! - 40 && x <= box[0]! + box[2]! + 40 && y >= box[1]! - 40 && y <= box[1]! + box[3]! + 40;
  const out: string[] = [];
  const uid = d.id ?? 'd' + Math.abs([...d.title].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)).toString(36);
  // Um tabuleiro com casas clicáveis é um grupo de controlos, não uma imagem.
  // Em desenhos largos (o tabuleiro inteiro), nomes e letras maiores para se lerem num telemóvel.
  const big = box[2]! > 600;
  out.push(`<svg class="board${big ? ' big' : ''}" viewBox="${box.join(' ')}" role="${d.role ?? (d.interactive ? 'group' : 'img')}" aria-labelledby="${uid}-t${d.desc ? ` ${uid}-d` : ''}"${d.id ? ` id="${d.id}"` : ''}>`);
  out.push(`<title id="${uid}-t">${esc(d.title)}</title>`);
  if (d.desc) out.push(`<desc id="${uid}-d">${esc(d.desc)}</desc>`);
  out.push('<use href="#yb"/>');
  for (const [a, b] of d.links ?? []) {
    const s = BY_ID.get(a)!, e = BY_ID.get(b)!;
    out.push(`<line class="link" x1="${s.x}" y1="${s.y}" x2="${e.x}" y2="${e.y}"/>`);
  }
  if (d.sides && !d.crop) {
    out.push('<text class="side-name" x="427" y="-66" text-anchor="middle">lado superior</text>');
    out.push('<text class="side-name" x="112" y="585" text-anchor="middle" transform="rotate(60 112 585)">lado esquerdo</text>');
    out.push('<text class="side-name" x="742" y="585" text-anchor="middle" transform="rotate(-60 742 585)">lado direito</text>');
  }
  const labelled = new Set(d.labels === 'all' ? NOS.map(n => n.id) : d.labels ?? []);
  const marks = new Map((d.marks ?? []).map(mark => [mark.id, mark]));
  for (const node of NOS) {
    if (!inside(node.x, node.y)) continue;
    const stone = d.stones?.[node.id];
    const cell = d.cells?.[node.id];
    const mark = marks.get(node.id);
    const parts: string[] = [];
    if (cell) {
      parts.push(`<circle class="cell ${cell.cls}" r="24"/>`);
      if (cell.text) parts.push(`<text class="cell-text ${cell.cls}" y="6" text-anchor="middle">${esc(cell.text)}</text>`);
    } else if (stone) {
      parts.push(`<circle class="stone ${stone === 'a' ? 'azul' : 'verm'}" r="20"/>`);
      if (stone === 'v' && d.numbers?.[node.id] === undefined) parts.push('<path class="stone-mark" d="M0-8 8 0 0 8-8 0Z"/>');
      if (d.numbers?.[node.id] !== undefined) {
        // Com número não cabe o losango: as vermelhas distinguem-se por um aro por dentro.
        if (stone === 'v') parts.push('<circle class="stone-ring" r="16.5"/>');
        parts.push(`<text class="stone-num" y="6.5" text-anchor="middle">${d.numbers[node.id]}</text>`);
      }
      if (d.last === node.id) parts.push('<circle class="last" r="26"/>');
    } else if (mark && mark.kind !== 'ghost') {
      parts.push(`<circle class="mark ${mark.kind}" r="${big ? 21 : 17}"/>`);
      if (mark.label) parts.push(`<text class="mark-text" y="${big ? 7.5 : 6}" text-anchor="middle">${esc(mark.label)}</text>`);
    } else if (mark) {
      parts.push('<circle class="dot ghost" r="11"/>');
    }
    if (stone && mark) parts.push(`<circle class="ring ${mark.kind}" r="27"/>`);
    if (labelled.has(node.id)) {
      // No bordo o nome fica para fora do tabuleiro, longe dos traços grossos.
      const far = (stone || cell || mark ? 40 : 26) + (big ? 7 : 0);
      const dx = node.x - 427, dy = node.y - 440, length = Math.hypot(dx, dy) || 1;
      const [lx, ly] = node.lados.length ? [far * dx / length, far * dy / length + 5] : [0, far + 3];
      parts.push(`<text class="node-id" x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle">${node.id}</text>`);
    }
    const attrs = d.interactive ? ` data-n="${node.id}"` : '';
    if (!parts.length && !d.interactive) continue;
    out.push(`<g transform="translate(${node.x} ${node.y})"${attrs}>${parts.join('')}</g>`);
  }
  out.push('</svg>');
  return out.join('');
}

export const stonesFrom = (blue: string[], red: string[]): Record<string, Stone> =>
  Object.fromEntries([...blue.map(id => [id, 'a'] as const), ...red.map(id => [id, 'v'] as const)]);

/** Grelha partilhada por todos os desenhos: traços e casas vazias, definida uma vez. */
export function gridDefs(): string {
  const lines = LIGACOES.map(([a, b]) => {
    const s = BY_ID.get(a)!, e = BY_ID.get(b)!;
    const boundary = s.lados.some(lado => e.lados.includes(lado));
    return `<line class="${boundary ? 'edge side' : 'edge'}" x1="${s.x}" y1="${s.y}" x2="${e.x}" y2="${e.y}"/>`;
  });
  const dots = NOS.map(node => `<circle class="dot" cx="${node.x}" cy="${node.y}" r="7"/>`);
  return `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs><g id="yb">${lines.join('')}${dots.join('')}</g></defs></svg>`;
}
