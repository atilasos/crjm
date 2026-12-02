/** Exercise answers are exact one-ply claims bound to independently checked evidence. */
import { decodeAction, readReplay, snapshot } from './replay';
import { verifyCertificate } from './verify';
import type { ConsequenceCertificate } from './types';

function square(cell: number): string {
  return cell < 0 ? 'livre' : `${String.fromCharCode(97 + cell % 6)}${5 - Math.floor(cell / 6)}`;
}

export function makeExercise(input: unknown, ply: number, choices: number[], certificate: unknown) {
  try {
    const replay = readReplay(input, ply);
    const verification = verifyCertificate(certificate, replay.origin);
    if (!verification.valid || verification.classification !== 'verified-consequence') {
      return { exercise: null, verification, reason: 'É necessária uma consequência imediata verificada para esta pergunta.' };
    }
    // The independent checker has validated every field, transition and the origin.
    const proof = certificate as ConsequenceCertificate;
    if (choices.length !== 2 || new Set(choices).size !== 2) throw new Error('São necessárias duas escolhas distintas.');
    const solutions = choices.map((action, index) => {
      const reply = proof.replies.find(entry => entry.action === action);
      if (!reply) throw new Error('Escolha sem consequência verificada.');
      const move = decodeAction(action);
      const remaining = reply.state.reserves[proof.state.to_play]![move.distancia - 1]!;
      const label = index === 0 ? 'A' : 'B';
      return { label, action, target: reply.state.target, remaining, distance: move.distancia,
        claim: `Na escolha ${label}, a casa obrigatória passa a ${square(reply.state.target)} e ficam ${remaining} peças de distância ${move.distancia} na reserva de quem jogou.`,
        evidence: { kind: proof.kind, claim: proof.claim, action, origin: proof.origin },
        explanation: `A peça em ${square(action / 12 | 0)} aponta ${move.distancia} casa(s) para ${move.direcao}. Usa-se uma peça dessa distância; as outras reservas não mudam.` };
    });
    return { verification, exercise: {
      classification: 'verified-consequence' as const, title: 'Prevê a próxima casa e a reserva',
      board: snapshot(replay.state), origin: replay.origin,
      choices: choices.map((action, index) => ({ label: index === 0 ? 'A' : 'B', action, move: decodeAction(action) })),
      question: 'Compara as escolhas A e B. Depois de cada jogada, qual será a casa obrigatória e quantas peças dessa distância ficam na tua reserva?',
      hints: ['Parte da casa obrigatória (na abertura, da casa indicada na escolha). Segue a direção da seta.',
        'Conta exatamente a distância da peça. Retira uma peça dessa distância da reserva de quem joga.'],
      solutions,
      scope: 'Verifica apenas a casa obrigatória e a reserva após cada escolha. Não afirma qual escolha vence nem uma estratégia geral.',
    } };
  } catch (error) {
    return { exercise: null, verification: { valid: false as const, classification: 'unknown' as const }, reason: String(error) };
  }
}
