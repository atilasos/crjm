/**
 * Garantias de tipo do protocolo do torneio, verificadas por `bun run typecheck`.
 * Falha recorrente observada: corrigir o serializador mas deixar o campo no tipo público.
 */
import type { Player, TournamentState } from './protocol';

type Assert<T extends true> = T;
type Lacks<T, K extends PropertyKey> = K extends keyof T ? false : true;

// O estado difundido a todos os alunos não pode transportar credenciais de outros jogadores.
export type PlayerHasNoReconnectionCode = Assert<Lacks<Player, 'reconnectionCode'>>;
export type StateHasNoReconnectionCode = Assert<Lacks<TournamentState, 'reconnectionCode'>>;
