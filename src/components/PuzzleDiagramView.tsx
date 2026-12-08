import { NOS, LIGACOES } from '../games/y/board';
import { YBoard } from '../games/y/YBoard';
import '../games/y/y.css';
import { useTranslation } from '../i18n/LanguageProvider';
import type { PuzzleDiagram } from '../ai-core/puzzles';

// Cores fixas (independentes do tema): pedras «pretas», «brancas» e neutras com
// rebordo de contraste, legíveis sobre fundo claro ou escuro.
const STONES: Record<string, [string, string]> = { X: ['#1f2733', '#f5f1e6'], O: ['#f5f1e6', '#1f2733'], N: ['#9aa1ab', '#5b6472'] };

function cellContent(symbol: string) {
  const stone = STONES[symbol];
  if (stone) return <span className="block h-4 w-4 rounded-full border" style={{ background: stone[0], borderColor: stone[1] }} aria-hidden="true" />;
  if (symbol === '*') return <span className="text-sm font-black leading-none [color:var(--ouro)]" aria-hidden="true">★</span>;
  if (symbol === '1' || symbol === '2' || symbol === '3') {
    return <span className="flex h-5 w-5 items-center justify-center rounded-full border text-xs font-black [border-color:var(--ouro)] [color:var(--ouro)]" aria-hidden="true">{symbol}</span>;
  }
  return null;
}

export function PuzzleDiagramView({ diagram }: { diagram: PuzzleDiagram }) {
  const { t } = useTranslation();
  return (
    <figure className="mt-5" data-puzzle-diagram>
      {diagram.yState ? <>
        <YBoard state={diagram.yState} />
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer min-h-11">{t('Ligações do tabuleiro (texto)')}</summary>
          <ul>{NOS.map(node => <li key={node.id}>
            {node.id}: {LIGACOES.flatMap(([a, b]) => a === node.id ? [b] : b === node.id ? [a] : []).join(', ')}
          </li>)}</ul>
        </details>
      </> : <div className="inline-block rounded-lg border p-2 [background:var(--papel)] [border-color:var(--linha)]">
        {diagram.rows.map((row, rowIndex) => (
          <div key={rowIndex} className="flex" style={diagram.hexOffset ? { marginLeft: `${rowIndex * 14}px` } : undefined}>
            {[...row].map((symbol, colIndex) => (
              <span key={colIndex} className={`flex h-7 w-7 items-center justify-center ${symbol === '#' ? 'opacity-0' : 'border [background:var(--fundo)] [border-color:var(--linha)]'}`}>
                {cellContent(symbol)}
              </span>
            ))}
          </div>
        ))}
      </div>}
      <figcaption className="mt-2 max-w-xs text-xs leading-relaxed [color:var(--tinta-suave)]">{t(diagram.caption)}</figcaption>
    </figure>
  );
}
