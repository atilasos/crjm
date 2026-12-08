import { useTranslation } from '../../i18n/LanguageProvider';
import type { AIMoveCandidate } from '../../ai-core';

/** Card backgrounds: most games sit on --fundo; Gatos & Cães uses a soft tint of the ink. */
const CARD_TONES = {
  fundo: 'rounded-lg border px-3 py-2 text-xs [border-color:var(--linha)] [background:var(--fundo)] [color:var(--tinta-suave)]',
  tinta: 'rounded-lg border px-3 py-2 text-xs [border-color:var(--linha)] [background:color-mix(in_srgb,var(--tinta)_5%,var(--painel))] [color:var(--tinta-suave)]',
} as const;

const SECTION = 'rounded-xl border px-4 py-3 [background:var(--painel)] [border-color:var(--linha)]';

interface TopMovesRailProps<M> {
  moves: AIMoveCandidate<M>[];
  isLoading?: boolean;
  formatMove: (move: M) => string;
  /** 'inline': "#n jogada"; 'labelled': "Opção #n" + "Segmento: jogada" (Dominório). */
  layout?: 'inline' | 'labelled';
  tone?: keyof typeof CARD_TONES;
}

export function TopMovesRail<M>({ moves, isLoading = false, formatMove, layout = 'inline', tone = 'fundo' }: TopMovesRailProps<M>) {
  const { t } = useTranslation();
  if (isLoading) {
    return (
      <section className={SECTION}>
        <p className="text-sm [color:var(--tinta-suave)]">{t("A calcular melhores jogadas...")}</p>
      </section>
    );
  }
  if (moves.length === 0) return null;

  return (
    <section className={SECTION}>
      <p className="text-xs font-semibold uppercase tracking-wide [color:var(--tinta-suave)]">{t("Top jogadas")}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {moves.slice(0, 3).map((candidate) => (
          <div key={`${candidate.rank}-${formatMove(candidate.move)}`} className={CARD_TONES[tone]}>
            {layout === 'labelled' ? (
              <>
                <p className="font-semibold [color:var(--tinta)]">{t("Opção #")}{t(candidate.rank)}</p>
                <p className="mt-1 text-[11px] [color:var(--tinta-suave)]">{t("Segmento: ")}{t(formatMove(candidate.move))}</p>
              </>
            ) : (
              <p className="font-semibold [color:var(--tinta)]">#{t(candidate.rank)} {t(formatMove(candidate.move))}</p>
            )}
            {candidate.reasonShort && <p className="mt-1">{t(candidate.reasonShort)}</p>}
          </div>
        ))}
      </div>
    </section>
  );
}
