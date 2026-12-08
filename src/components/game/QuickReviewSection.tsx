import type { ReactNode } from 'react';
import { useTranslation } from '../../i18n/LanguageProvider';
import { useGamification } from '../gamification/GamificationProvider';
import type { QuickReviewItem } from '../../ai-core/pedagogy-mvp';
import type { GameId } from '../../ai-core/types';

interface ReviewPattern { id: string; title: string; description: string }

/** Per-game palettes; class strings stay literal so Tailwind can see them. */
const REVIEW_THEMES = {
  dominorio: {
    section: 'rounded-xl border px-4 py-3 text-sm order-5 [background:var(--painel)] [border-color:color-mix(in_srgb,var(--jogo-produto)_35%,var(--linha))] [color:var(--tinta)]',
    chip: 'rounded-full px-2 py-0.5 text-xs font-medium [background:color-mix(in_srgb,var(--jogo-produto)_18%,var(--painel))] [color:var(--tinta)]',
    pattern: 'mt-2 rounded-lg px-3 py-2 font-medium [background:color-mix(in_srgb,var(--jogo-produto)_12%,var(--painel))]',
    item: 'rounded-lg border px-3 py-2 [border-color:var(--linha)] [background:var(--fundo)]',
    itemTitle: 'font-semibold [color:var(--tinta)]',
    button: 'mt-3 rounded-lg px-3 py-2 text-sm font-semibold text-white transition-colors [background:var(--jogo-produto)] hover:[background:color-mix(in_srgb,var(--jogo-produto)_85%,black)] disabled:cursor-not-allowed disabled:opacity-50',
    duration: '2-4 min',
  },
  'gatos-caes': {
    section: 'order-4 rounded-xl border [border-color:var(--linha)] [background:var(--painel)] px-4 py-3 text-sm [color:var(--tinta)]',
    chip: 'rounded-full [background:color-mix(in_srgb,var(--ouro)_18%,transparent)] px-2 py-0.5 text-xs font-medium [color:var(--tinta)]',
    pattern: 'mt-2 rounded-lg border [border-color:color-mix(in_srgb,var(--ouro)_45%,var(--linha))] [background:color-mix(in_srgb,var(--ouro)_12%,var(--painel))] px-3 py-2 font-medium',
    item: 'rounded-lg border [border-color:var(--linha)] [background:color-mix(in_srgb,var(--tinta)_4%,var(--painel))] px-3 py-2',
    itemTitle: 'font-medium [color:var(--tinta)]',
    button: 'mt-3 rounded-lg [background:var(--tinta)] px-3 py-2 text-sm font-semibold [color:var(--fundo)] transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-50',
    duration: '2-3 min',
  },
  nex: {
    section: 'order-8 lg:order-none rounded-xl border [border-color:color-mix(in_srgb,var(--sucesso)_40%,var(--linha))] [background:color-mix(in_srgb,var(--sucesso)_10%,var(--painel))] px-4 py-3 text-sm [color:var(--tinta)]',
    chip: 'rounded-full [background:color-mix(in_srgb,var(--sucesso)_18%,var(--painel))] px-2 py-0.5 text-xs font-medium [color:var(--tinta)]',
    pattern: 'mt-2 rounded-lg [background:color-mix(in_srgb,var(--sucesso)_16%,var(--painel))] px-3 py-2 font-medium',
    item: 'rounded-lg border [border-color:var(--linha)] [background:var(--painel)] px-3 py-2',
    itemTitle: 'font-medium [color:var(--tinta)]',
    button: 'mt-3 rounded-lg [background:var(--sucesso)] px-3 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50',
    duration: '2-4 min',
  },
  produto: {
    section: 'rounded-xl border px-4 py-3 text-sm order-8 lg:order-8 [border-color:color-mix(in_srgb,var(--sucesso)_45%,var(--linha))] [background:color-mix(in_srgb,var(--sucesso)_8%,var(--painel))] [color:var(--tinta)]',
    chip: 'rounded-full px-2 py-0.5 text-xs font-medium [background:color-mix(in_srgb,var(--sucesso)_18%,var(--painel))] [color:var(--tinta)]',
    pattern: 'mt-2 rounded-lg px-3 py-2 font-medium [background:color-mix(in_srgb,var(--sucesso)_18%,var(--painel))]',
    item: 'rounded-lg border px-3 py-2 [border-color:var(--linha)] [background:var(--painel)]',
    itemTitle: 'font-medium [color:var(--tinta)]',
    button: 'mt-3 rounded-lg px-3 py-2 text-sm font-semibold text-white transition-colors [background:var(--sucesso)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-100 disabled:[background:var(--linha)] disabled:[color:var(--tinta-suave)]',
    duration: '2-4 min',
  },
  quelhas: {
    section: 'order-7 lg:order-none rounded-xl border px-4 py-3 text-sm [background:var(--painel)] [border-color:color-mix(in_srgb,var(--sucesso)_45%,var(--linha))] [color:var(--tinta)]',
    chip: 'rounded-full px-2 py-0.5 text-xs font-medium [background:color-mix(in_srgb,var(--sucesso)_15%,var(--painel))] [color:var(--sucesso)]',
    pattern: 'mt-2 rounded-lg px-3 py-2 font-medium [background:color-mix(in_srgb,var(--sucesso)_12%,var(--painel))]',
    item: 'rounded-lg border px-3 py-2 [border-color:var(--linha)] [background:var(--fundo)]',
    itemTitle: 'font-medium [color:var(--tinta)]',
    button: 'mt-3 rounded-lg px-3 py-2 text-sm font-semibold text-white transition-[filter] [background:var(--sucesso)] hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50',
    duration: '2-4 min',
  },
} as const;

/** "Marcar revisão concluída" button: records the review and the discovered pattern once. */
export function ReviewRewardButton({ gameId, pattern, rewarded, onRewarded, className }: {
  gameId: GameId;
  pattern: ReviewPattern;
  rewarded: boolean;
  onRewarded: () => void;
  className: string;
}) {
  const { t } = useTranslation();
  const { recordReviewCompleted, recordPatternProgress } = useGamification();
  return (
    <button
      type="button"
      disabled={rewarded}
      onClick={() => {
        if (rewarded) return;
        recordReviewCompleted(gameId);
        recordPatternProgress({
          gameId, patternId: pattern.id, evidence: 'seen', contextId: `review-${Date.now()}`,
        });
        onRewarded();
      }}
      className={className}
    >
      {t(rewarded ? 'Revisão registada' : 'Marcar revisão concluída (+10 XP)')}
    </button>
  );
}

export function PatternDiscoveredNote({ pattern, className }: { pattern: ReviewPattern; className: string }): ReactNode {
  const { t } = useTranslation();
  return <p className={className}>{t("Cartão descoberto: ")}{t(pattern.title)} — {t(pattern.description)}</p>;
}

interface QuickReviewSectionProps {
  gameId: keyof typeof REVIEW_THEMES;
  /** Already-localizable copy telling the student what to look for. */
  description: string;
  items: QuickReviewItem[];
  pattern: ReviewPattern;
  rewarded: boolean;
  onRewarded: () => void;
}

/** Post-game quick review: up to two moments, the discovered pattern and the review reward. */
export function QuickReviewSection({ gameId, description, items, pattern, rewarded, onRewarded }: QuickReviewSectionProps) {
  const { t } = useTranslation();
  const theme = REVIEW_THEMES[gameId];
  return (
    <section className={theme.section}>
      <div className="flex items-center justify-between gap-3">
        <p className="font-semibold">{t("Revisão rápida pós-jogo")}</p>
        <span className={theme.chip}>{t(theme.duration)}</span>
      </div>
      <p className="mt-1 [color:var(--tinta-suave)]">{t(description)}</p>
      <PatternDiscoveredNote pattern={pattern} className={theme.pattern} />
      <div className="mt-2 space-y-2">
        {items.map((item) => (
          <div key={item.title} className={theme.item}>
            <p className={theme.itemTitle}>{t(item.title)}</p>
            <p className="mt-1 [color:var(--tinta-suave)]">{t(item.insight)}</p>
          </div>
        ))}
      </div>
      <ReviewRewardButton gameId={gameId} pattern={pattern} rewarded={rewarded} onRewarded={onRewarded} className={theme.button} />
    </section>
  );
}
