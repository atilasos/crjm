import { useTranslation } from '../../i18n/LanguageProvider';
import type { AICriticalThreat } from '../../ai-core';

type Severity = 'low' | 'medium' | 'high';

/** Per-game severity palettes; class strings stay literal so Tailwind can see them. */
const THREAT_TONES: Record<string, Record<Severity, string>> = {
  'atari-go': {
    high: '[border-color:color-mix(in_srgb,var(--perigo)_45%,var(--linha))] [background:color-mix(in_srgb,var(--perigo)_12%,var(--painel))] [color:var(--tinta)]',
    medium: '[border-color:color-mix(in_srgb,var(--ouro)_55%,var(--linha))] [background:color-mix(in_srgb,var(--ouro)_12%,var(--painel))] [color:var(--tinta)]',
    low: '[border-color:var(--linha)] [background:var(--painel)] [color:var(--tinta)]',
  },
  dominorio: {
    high: '[background:color-mix(in_srgb,#E5484D_14%,var(--painel))] [border-color:color-mix(in_srgb,#E5484D_45%,var(--linha))] [color:var(--tinta)]',
    medium: '[background:color-mix(in_srgb,var(--ouro)_16%,var(--painel))] [border-color:color-mix(in_srgb,var(--ouro)_50%,var(--linha))] [color:var(--tinta)]',
    low: '[background:var(--painel)] [border-color:var(--linha)] [color:var(--tinta)]',
  },
  'gatos-caes': {
    high: '[border-color:color-mix(in_srgb,#E05252_50%,var(--linha))] [background:color-mix(in_srgb,#E05252_12%,var(--painel))] [color:var(--tinta)]',
    medium: '[border-color:color-mix(in_srgb,var(--ouro)_55%,var(--linha))] [background:color-mix(in_srgb,var(--ouro)_12%,var(--painel))] [color:var(--tinta)]',
    low: '[border-color:color-mix(in_srgb,var(--jogo-dominorio)_45%,var(--linha))] [background:color-mix(in_srgb,var(--jogo-dominorio)_10%,var(--painel))] [color:var(--tinta)]',
  },
  nex: {
    high: '[border-color:color-mix(in_srgb,var(--perigo)_45%,var(--linha))] [background:color-mix(in_srgb,var(--perigo)_12%,var(--painel))] [color:var(--tinta)]',
    medium: '[border-color:color-mix(in_srgb,var(--ouro)_55%,var(--linha))] [background:color-mix(in_srgb,var(--ouro)_14%,var(--painel))] [color:var(--tinta)]',
    low: '[border-color:var(--linha)] [background:var(--painel)] [color:var(--tinta)]',
  },
  produto: {
    high: '[border-color:color-mix(in_srgb,var(--perigo)_55%,var(--linha))] [background:color-mix(in_srgb,var(--perigo)_10%,var(--painel))] [color:var(--tinta)]',
    medium: '[border-color:color-mix(in_srgb,var(--ouro)_55%,var(--linha))] [background:color-mix(in_srgb,var(--ouro)_10%,var(--painel))] [color:var(--tinta)]',
    low: '[border-color:var(--linha)] [background:var(--painel)] [color:var(--tinta)]',
  },
  quelhas: {
    high: '[border-color:var(--perigo)] [background:color-mix(in_srgb,var(--perigo)_12%,var(--painel))] [color:var(--tinta)]',
    medium: '[border-color:var(--ouro)] [background:color-mix(in_srgb,var(--ouro)_14%,var(--painel))] [color:var(--tinta)]',
    low: '[border-color:color-mix(in_srgb,var(--jogo-dominorio)_55%,var(--linha))] [background:color-mix(in_srgb,var(--jogo-dominorio)_10%,var(--painel))] [color:var(--tinta)]',
  },
};

interface CriticalThreatCardProps<M> {
  game: keyof typeof THREAT_TONES;
  threat: AICriticalThreat<M>;
  formatMove: (move: M) => string;
  /** Gatos & Cães opens with "Atenção:" instead of "Ameaça crítica:". */
  softLabel?: boolean;
}

export function CriticalThreatCard<M>({ game, threat, formatMove, softLabel = false }: CriticalThreatCardProps<M>) {
  const { t } = useTranslation();
  return (
    <section className={`rounded-xl border px-4 py-3 text-sm ${THREAT_TONES[game]![threat.severity]}`}>
      <p className="font-semibold">{softLabel ? t("Atenção: ") : t("Ameaça crítica: ")}{t(threat.title)}</p>
      <p className="mt-1">{t(threat.description)}</p>
      {threat.counterMove && (
        <p className="mt-1 font-medium">{t("Resposta mínima: ")}{t(formatMove(threat.counterMove))}</p>
      )}
    </section>
  );
}
