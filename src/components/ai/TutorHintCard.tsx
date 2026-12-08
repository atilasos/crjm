import { useTranslation } from '../../i18n/LanguageProvider';

/**
 * Per-game palette. Class strings stay literal so Tailwind can see them.
 * `labels`: Dominório asks "O que deves procurar:"/"Próximo passo:", the others "Insight:"/"Ação sugerida:".
 */
const THEMES = {
  dominorio: {
    section: '[background:var(--painel)] [border-color:color-mix(in_srgb,var(--jogo-dominorio)_35%,var(--linha))]',
    badge: 'text-white [background:var(--jogo-dominorio)]',
    chip: '[background:color-mix(in_srgb,var(--jogo-dominorio)_15%,var(--painel))] [color:var(--tinta)]',
    labels: 'procurar',
  },
  'atari-go': {
    section: '[border-color:color-mix(in_srgb,var(--jogo-atari)_35%,var(--linha))] [background:color-mix(in_srgb,var(--jogo-atari)_8%,var(--painel))]',
    badge: 'text-white [background:var(--jogo-atari)]',
    chip: '[background:color-mix(in_srgb,var(--jogo-atari)_15%,var(--painel))] [color:var(--tinta-suave)]',
    labels: 'insight',
  },
  'gatos-caes': {
    section: '[border-color:var(--linha)] [background:var(--painel)]',
    badge: '[background:var(--tinta)] [color:var(--fundo)]',
    chip: '[background:color-mix(in_srgb,var(--tinta)_8%,transparent)] [color:var(--tinta-suave)]',
    labels: 'insight',
  },
  nex: {
    section: '[border-color:var(--linha)] [background:var(--painel)]',
    badge: '[background:var(--jogo-nex)] text-white',
    chip: '[background:color-mix(in_srgb,var(--jogo-nex)_15%,var(--painel))] [color:color-mix(in_srgb,var(--jogo-nex)_60%,var(--tinta))]',
    labels: 'insight',
  },
  produto: {
    section: '[border-color:color-mix(in_srgb,var(--jogo-produto)_45%,var(--linha))] [background:color-mix(in_srgb,var(--jogo-produto)_8%,var(--painel))]',
    badge: 'text-white [background:var(--jogo-produto)]',
    chip: '[background:color-mix(in_srgb,var(--jogo-produto)_18%,var(--painel))] [color:var(--tinta)]',
    labels: 'insight',
  },
  quelhas: {
    section: '[background:var(--painel)] [border-color:color-mix(in_srgb,var(--jogo-quelhas)_35%,var(--linha))]',
    badge: 'text-white [background:var(--jogo-quelhas)]',
    chip: '[background:color-mix(in_srgb,var(--jogo-quelhas)_15%,var(--painel))] [color:var(--jogo-quelhas)]',
    labels: 'insight',
  },
} as const;

interface TutorHintCardProps {
  game: keyof typeof THEMES;
  insight: string;
  suggestedAction: string;
  hintLevel?: 'H1' | 'H2' | 'H3';
  errorCode?: string;
  isLoading?: boolean;
  /** Motor e nível efetivo que calcularam a dica (o tutor pode usar um nível inferior ao jogado). */
  engineNote?: string;
  engineLevel?: number;
}

export function TutorHintCard({
  game, insight, suggestedAction, hintLevel = 'H2', errorCode, isLoading = false, engineNote, engineLevel,
}: TutorHintCardProps) {
  const { t, msg } = useTranslation();
  const theme = THEMES[game];
  const chip = `rounded-full px-2 py-0.5 text-xs font-medium ${theme.chip}`;
  return (
    <section aria-live="polite" className={`rounded-xl border px-4 py-3 text-sm ${theme.section} [color:var(--tinta)]`}>
      <div className="flex items-center gap-2 font-semibold">
        <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${theme.badge}`}>{t("IA")}</span>{t("Dica do turno")}<span className={chip}>
          {t(hintLevel)}
        </span>
        {errorCode && <span className={chip}>{t(errorCode)}</span>}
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
            <strong>{theme.labels === 'procurar' ? t("O que deves procurar:") : t("Insight:")}</strong> {t(insight)}
          </p>
          <p>
            <strong>{theme.labels === 'procurar' ? t("Próximo passo:") : t("Ação sugerida:")}</strong> {t(suggestedAction)}
          </p>
          {engineNote && <p className="text-xs [color:var(--tinta-suave)]">{engineNote}</p>}
        </div>
      )}
    </section>
  );
}
