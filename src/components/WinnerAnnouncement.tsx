import { useTranslation } from '../i18n/LanguageProvider';
import { useEffect, useRef } from 'react';
import type { GameStatus, GameMode } from '../types';

interface WinnerAnnouncementProps {
  estado: GameStatus; modo: GameMode; nomeJogador1?: string; nomeJogador2?: string;
  /** Em modo vs-computador, indica qual jogador o humano controla. */
  humanoEhJogador1?: boolean;
  detalhe?: string; onFechar: () => void; onNovoJogo: () => void;
}

export function WinnerAnnouncement({ estado, modo, nomeJogador1 = 'Jogador 1', nomeJogador2 = 'Jogador 2', humanoEhJogador1 = true, detalhe, onFechar, onNovoJogo }: WinnerAnnouncementProps) {
  const { t } = useTranslation();
  const botaoPrimarioRef = useRef<HTMLButtonElement>(null);
  const visivel = estado !== 'a-jogar';

  // Foco inicial no botão primário e Escape para fechar
  useEffect(() => {
    if (!visivel) return;
    botaoPrimarioRef.current?.focus();
    const aoTeclar = (evento: KeyboardEvent) => { if (evento.key === 'Escape') onFechar(); };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [visivel, onFechar]);

  const vitoria = estado === 'vitoria-jogador1' || estado === 'vitoria-jogador2';
  const conteudo: [string, string, string] | null = !visivel ? null
    // Contra o computador: ganhou ou perdeu o humano.
    : modo === 'vs-computador' && vitoria ? ((estado === 'vitoria-jogador1') === humanoEhJogador1 ? ['🎉', 'Parabéns!', 'Ganhaste!'] : ['🤖', 'Perdeste...', 'O computador ganhou!'])
    : vitoria ? ['🎉', 'Parabéns!', `${t(estado === 'vitoria-jogador1' ? nomeJogador1 : modo === 'vs-computador' ? 'Computador' : nomeJogador2)} ganhou!`]
    : estado === 'empate' ? ['🤝', 'Empate!', 'Nenhum jogador ganhou.'] : null;
  if (!conteudo) return null;
  const [emoji, titulo, mensagem] = conteudo;

  return (
    <div className="winner-announcement" onClick={onFechar}>
      <div role="dialog" aria-modal="true" aria-labelledby="winner-titulo" aria-describedby={detalhe ? 'winner-mensagem winner-detalhe' : 'winner-mensagem'}
        className="winner-card" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 text-6xl" aria-hidden="true">{emoji}</div>
        <h2 id="winner-titulo" className="mb-2 text-3xl font-bold [color:var(--tinta)]" style={{ fontFamily: 'var(--font-display)' }}>{t(titulo)}</h2>
        <p id="winner-mensagem" className="mb-6 text-xl [color:var(--tinta-suave)]">{t(mensagem)}</p>
        {detalhe && <p id="winner-detalhe" className="mb-6 [color:var(--tinta-suave)]">{detalhe}</p>}
        <div className="flex justify-center gap-3">
          <button ref={botaoPrimarioRef} onClick={onNovoJogo} className="btn btn-primary">{t("Jogar Novamente")}</button>
          <button onClick={onFechar} className="btn btn-secondary">{t("Fechar")}</button>
        </div>
      </div>
    </div>
  );
}
