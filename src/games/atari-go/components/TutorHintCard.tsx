import { useTranslation } from '../../../i18n/LanguageProvider';
interface TutorHintCardProps {
  insight: string;
  suggestedAction: string;
  hintLevel?: 'H1' | 'H2' | 'H3';
  isLoading?: boolean;
  /** Motor e nível efetivo que calcularam a dica (o tutor pode usar um nível inferior ao jogado). */
  engineNote?: string;
  engineLevel?: number;
}

export function TutorHintCard({
  insight,
  suggestedAction,
  hintLevel = 'H2',
  isLoading = false,
  engineNote,
  engineLevel,
}: TutorHintCardProps) {
  const { t, msg } = useTranslation();
  return (
    <section
      aria-live="polite"
      className="rounded-xl border px-4 py-3 text-sm [border-color:color-mix(in_srgb,var(--jogo-atari)_35%,var(--linha))] [background:color-mix(in_srgb,var(--jogo-atari)_8%,var(--painel))] [color:var(--tinta)]"
    >
      <div className="flex items-center gap-2 font-semibold">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-white [background:var(--jogo-atari)]">{t("IA")}</span>{t("Dica do turno")}<span className="rounded-full px-2 py-0.5 text-xs font-medium [background:color-mix(in_srgb,var(--jogo-atari)_15%,var(--painel))] [color:var(--tinta-suave)]">
          {t(hintLevel)}
        </span>
        {!isLoading && engineLevel !== undefined && (
          <span className="rounded-full border px-2 py-0.5 text-xs font-medium [border-color:var(--linha)]">
            {msg('Nível da dica N{0}', [engineLevel])}
          </span>
        )}
      </div>
      {isLoading ? (
        <p className="mt-2 [color:var(--tinta-suave)]">{t("A analisar a posição...")}</p>
      ) : (
        <div className="mt-2 space-y-2">
          <p>
            <strong>{t("Insight:")}</strong> {t(insight)}
          </p>
          <p>
            <strong>{t("Ação sugerida:")}</strong> {t(suggestedAction)}
          </p>
          {engineNote && (
            <p className="text-xs [color:var(--tinta-suave)]">{engineNote}</p>
          )}
        </div>
      )}
    </section>
  );
}
