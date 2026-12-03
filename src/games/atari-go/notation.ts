import { TAMANHO_TABULEIRO, type Posicao } from './types';

export const BOARD_COLUMNS = 'ABCDEFGHI';

export function formatMove({ linha, coluna }: Posicao): string {
  return `${BOARD_COLUMNS[coluna]}${TAMANHO_TABULEIRO - linha}`;
}
