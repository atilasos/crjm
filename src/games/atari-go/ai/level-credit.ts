/**
 * Crédito de nível de uma partida contra o computador: o MENOR nível efetivamente
 * enfrentado em qualquer lance (um recuo N6→N5, ou uma mudança de nível a meio,
 * baixa o crédito). Qualquer lance de uma política TS sem prova («Treino
 * assistido») retira o crédito por nível a toda a partida.
 */
export interface EffectiveMove {
  effectiveLevel: number;
  assisted: boolean;
}

export interface LevelCreditSnapshot {
  moves: number;
  minEffectiveLevel: number | null;
  assisted: boolean;
}

export class LevelCreditTracker {
  private moves = 0;
  private minLevel: number | null = null;
  private assistedMove = false;

  record(move: EffectiveMove): void {
    this.moves += 1;
    this.minLevel = this.minLevel === null ? move.effectiveLevel : Math.min(this.minLevel, move.effectiveLevel);
    if (move.assisted) this.assistedMove = true;
  }

  reset(): void {
    this.moves = 0;
    this.minLevel = null;
    this.assistedMove = false;
  }

  /** Nível a creditar (1..6) ou `undefined` se a partida for assistida / sem lances de IA. */
  credit(): number | undefined {
    if (this.assistedMove || this.minLevel === null) return undefined;
    return this.minLevel;
  }

  get snapshot(): LevelCreditSnapshot {
    return { moves: this.moves, minEffectiveLevel: this.minLevel, assisted: this.assistedMove };
  }
}
