import { useTranslation } from '../../i18n/LanguageProvider';
import { LIGACOES, NOS } from './board';
import type { YState } from './types';

const BY_ID = new Map(NOS.map(no => [no.id, no]));
const SIDE_KEYS = { superior: 'Lado superior', esquerdo: 'Lado esquerdo', direito: 'Lado direito' } as const;

export function YBoard({ state, disabled = false, onPlace }: { state: YState; disabled?: boolean; onPlace?: (node: string) => void }) {
  const { t } = useTranslation();
  const Node = onPlace ? 'button' : 'span';
  return (
    <div className="y-board-viewport" role="region" aria-label={t('Tabuleiro de Y')} tabIndex={0}>
      <div className="y-board" role="group" aria-label={t('Intersecções de Y')}>
        <svg viewBox="-25 -15 900 900" aria-hidden="true">
          {LIGACOES.map(([a, b]) => {
            const s = BY_ID.get(a)!, e = BY_ID.get(b)!;
            return <line key={`${a}-${b}`} x1={s.x} y1={s.y} x2={e.x} y2={e.y} stroke="currentColor" strokeWidth={s.lados.some(l => e.lados.includes(l)) ? 5 : 1.5} />;
          })}
        </svg>
        {NOS.map(no => {
          const piece = state.tabuleiro[no.id];
          const sides = no.lados.map(l => t(SIDE_KEYS[l])).join(', ');
          return <Node key={no.id} type={onPlace ? 'button' : undefined} className="y-node" role={onPlace ? undefined : 'img'} data-color={piece ?? 'empty'}
            style={{ left: `${(no.x + 25) / 9}%`, top: `${(no.y + 15) / 9}%` }} disabled={onPlace ? disabled || !!piece : undefined}
            aria-label={`${no.id}: ${piece ? t(piece === 'azul' ? 'Azul' : 'Vermelho') : t('Vazia')}${sides ? `; ${sides}` : ''}`}
            onClick={() => onPlace?.(no.id)}>
            {piece && <span aria-hidden="true">{piece === 'azul' ? '●' : '◆'}</span>}
            <small>{no.id}</small>
          </Node>;
        })}
      </div>
    </div>
  );
}
