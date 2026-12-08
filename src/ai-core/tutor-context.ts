import type { AIResponseV1 } from './types';

export interface TutorContextItem { label: string; tone: 'info' | 'success' | 'warning' | 'danger'; }

export function buildTutorContextItems<Move, State>(response: AIResponseV1<Move, State> | null): TutorContextItem[] {
  if (!response) return [];
  const items: TutorContextItem[] = [
    response.explainTags?.includes('opening-book') ? { label: 'Livro de abertura', tone: 'info' }
      : response.stats.engine === 'exact-endgame' ? { label: 'Final resolvido', tone: 'success' }
        : response.stats.engine === 'rust-wasm' ? { label: 'Análise WASM', tone: 'success' }
          : { label: 'Fallback TS', tone: 'warning' },
  ];
  if (response.criticalThreats?.length) {
    const severe = response.criticalThreats.some(t => t.severity === 'high');
    items.push({ label: severe ? 'Ameaça crítica' : 'Atenção tática', tone: severe ? 'danger' : 'warning' });
  }
  const c = response.confidence ?? 0;
  items.push(c >= 0.75 ? { label: 'Plano forte', tone: 'success' } : c >= 0.45 ? { label: 'Plano estável', tone: 'info' } : { label: 'Plano frágil', tone: 'warning' });
  if ((response.topMoves?.length ?? 0) >= 3) items.push({ label: '3 opções úteis', tone: 'info' });
  return items;
}
