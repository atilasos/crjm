import { useEffect, useRef, useState } from 'react';
import { ThinkingTutor, useThinkingTutor } from '../../components/tutor/ThinkingTutor';
import { useGamification } from '../../components/gamification/GamificationProvider';
import { useTranslation } from '../../i18n/LanguageProvider';
import { requestFaiscaMove } from './ai/ai-client';
import { FAISCA_DIRECOES, faiscaCoord } from './FaiscaBoard';
import { colocarPeca, getDestino, getJogadasValidas, isJogadaValida } from './logic';
import type { FaiscaState, Jogada } from './types';

const PATTERN = 'faisca:proxima-casa';
export interface FaiscaDecision { state: FaiscaState; move: Jogada; turn: number }

function Consequence({ state, move }: { state: FaiscaState; move: Jogada }) {
  const { t, msg } = useTranslation();
  if (!isJogadaValida(state, move)) return null;
  const next = colocarPeca(state, move);
  return <div className="rounded-lg border p-3 [border-color:var(--linha)]">
    <p>{msg('Colocar em {0}: distância {1}, {2} → {3}.', [faiscaCoord(move.casa), move.distancia, t(FAISCA_DIRECOES[move.direcao].nome), faiscaCoord(getDestino(move))])}</p>
    <p>{msg('Consequência verificada pelas regras: {0} respostas legais para o adversário.', [getJogadasValidas(next).length])}</p>
    <p>{msg('Restam {0} peças de distância {1} na reserva de quem jogou.', [next.reservas[state.jogadorAtual][move.distancia], move.distancia])}</p>
    {next.estado !== 'a-jogar' && <p>{t('Sem resposta legal: esta jogada termina a partida e vence quem a fez.')}</p>}
  </div>;
}

export function FaiscaTutor({ state, turn }: { state: FaiscaState; turn: string }) {
  const { t } = useTranslation();
  const { recordPatternProgress } = useGamification();
  const thinking = useThinkingTutor(turn);
  const [pending, setPending] = useState(false), [error, setError] = useState(false), [example, setExample] = useState<Jogada | null>(null), [retry, setRetry] = useState(0);
  const active = useRef(true), saving = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  async function requestHint() {
    if (saving.current) return;
    saving.current = true; setPending(true); setError(false);
    const saved = await recordPatternProgress({ gameId: 'faisca', patternId: PATTERN, evidence: 'used_with_help', contextId: turn });
    if (!active.current) return;
    saving.current = false; setPending(false);
    if (saved) thinking.requestHint(); else setError(true);
  }

  useEffect(() => {
    if (!thinking.showSolution) return;
    const ctrl = new AbortController();
    setError(false);
    void requestFaiscaMove({ version: '1.0', requestId: crypto.randomUUID(), gameId: 'faisca', mode: 'tutor', state, level: 2, seed: 32 }, ctrl.signal)
      .then(res => { if (!ctrl.signal.aborted) { if (!res.bestMove || !isJogadaValida(state, res.bestMove)) setError(true); else setExample(res.bestMove); } })
      .catch(() => { if (!ctrl.signal.aborted) setError(true); });
    return () => ctrl.abort();
  }, [thinking.showSolution, state, retry]);

  return <div className="my-4" data-faisca-learning>
    <ThinkingTutor gameId="faisca" tutor={{ ...thinking, requestHint }} solutionReady={!!example}>
      {example && <><p>{t('Pista do computador: este exemplo não garante vitória.')}</p><Consequence state={state} move={example} /></>}
    </ThinkingTutor>
    {pending && <p role="status">{t('A guardar a ajuda…')}</p>}
    {error && <div role="alert">
      <p>{t('Não foi possível guardar a atividade ou preparar o exemplo. Tenta novamente.')}</p>
      {thinking.showSolution && <button className="faisca-control" onClick={() => setRetry(v => v + 1)}>{t('Tentar novamente')}</button>}
    </div>}
  </div>;
}

export function FaiscaReview({ decision, matchId }: { decision: FaiscaDecision; matchId: string }) {
  const { t, msg } = useTranslation();
  const { recordReviewCompleted, recordPatternProgress } = useGamification();
  const [saved, setSaved] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState(false);
  const saving = useRef(false), { state, move } = decision;
  const alternative = getJogadasValidas(state).filter(c => JSON.stringify(c) !== JSON.stringify(move))
    .sort((a, b) => getJogadasValidas(colocarPeca(state, a)).length - getJogadasValidas(colocarPeca(state, b)).length)[0];

  async function saveReview() {
    if (saving.current || saved) return;
    saving.current = true; setPending(true); setError(false);
    const ok = (await recordPatternProgress({ gameId: 'faisca', patternId: PATTERN, evidence: 'seen', contextId: matchId })) && await recordReviewCompleted('faisca', matchId);
    setSaved(ok); setError(!ok); setPending(false); saving.current = false;
  }

  return <section data-faisca-learning aria-label={t('Revisão rápida pós-jogo')} className="my-4 rounded-xl border p-4 [border-color:var(--linha)]">
    <h3 className="font-bold">{t('Revisão rápida pós-jogo')}</h3>
    <p>{msg('Decisão da partida: turno {0}, {1}.', [decision.turn, t(state.jogadorAtual === 'jogador1' ? 'Azul' : 'Vermelho')])}</p>
    <details className="my-3">
      <summary className="min-h-11 cursor-pointer">{t('Ver a posição antes da decisão')}</summary>
      <div className="faisca-board" role="group" aria-label={t('Posição antes da decisão')}>
        {state.tabuleiro.flatMap((row, linha) => row.map((piece, coluna) => {
          const obg = state.casaObrigatoria?.linha === linha && state.casaObrigatoria.coluna === coluna;
          const c = faiscaCoord({ linha, coluna });
          return <span role="img" key={`${linha}-${coluna}`} className="faisca-cell" data-player={piece?.jogador}
            aria-label={piece ? msg('{0}: {1}, distância {2}, {3}', [c, t(piece.jogador === 'jogador1' ? 'Azul' : 'Vermelho'), piece.distancia, t(FAISCA_DIRECOES[piece.direcao].nome)]) : msg('{0}: {1}', [c, t(obg ? 'Casa obrigatória' : 'Vazia')])}>
            <span className="faisca-coordinate">{c}</span>
            {piece ? <span className="faisca-piece" aria-hidden="true">{FAISCA_DIRECOES[piece.direcao].simbolo}<small>{piece.distancia}</small></span> : obg ? <span aria-hidden="true">★</span> : null}
          </span>;
        }))}
      </div>
      {(['jogador1', 'jogador2'] as const).map(p => <p key={p}>
        {t(p === 'jogador1' ? 'Azul' : 'Vermelho')}: {([1, 2, 3] as const).map(d => msg('Distância {0}: {1} peças', [d, state.reservas[p][d]])).join(' · ')}
      </p>)}
    </details>
    <h4 className="font-bold mt-3">{t('Jogada realizada')}</h4>
    <Consequence state={state} move={move} />
    {alternative && <>
      <h4 className="font-bold mt-3">{t('Alternativa legal')}</h4>
      <p>{t('Esta alternativa deixa o mínimo de respostas imediatas entre as outras escolhas. É uma pista, não uma garantia de vitória.')}</p>
      <Consequence state={state} move={alternative} />
    </>}
    <p className="my-3">{t('Explica como a próxima casa e as reservas mudam as escolhas. Esta revisão é prática orientada.')}</p>
    <button className="faisca-control" disabled={pending || saved} onClick={saveReview}>
      {t(saved ? 'Revisão registada' : pending ? 'A guardar a revisão…' : 'Marcar revisão concluída (+10 XP)')}
    </button>
    {error && <p role="alert">{t('Não foi possível guardar a atividade ou preparar o exemplo. Tenta novamente.')}</p>}
  </section>;
}
