/** Transcribed from Tabuleiro_Y_regras-2.docx, word/media/image1.png.
 * Coordinates use the original 856 × 847 image. See docs/design/y-board-validation.md.
 * IDs label visual bands, NOT a regular grid. Only EDGES define adjacency.
 */
export type Lado = 'superior' | 'esquerdo' | 'direito';
export interface NoY { readonly id: string; readonly x: number; readonly y: number; readonly lados: readonly Lado[] }
const bands = [
  ['A', [[19, 129], [118, 80], [216, 46], [320, 26], [427, 19], [534, 26], [635, 47], [735, 82], [835, 129]]],
  ['B', [[86, 167], [179, 122], [281, 93], [379, 81], [475, 81], [573, 93], [673, 122], [767, 167]]],
  ['C', [[150, 205], [245, 161], [336, 147], [427, 142], [517, 148], [608, 162], [703, 205]]],
  ['D', [[28, 239], [94, 271], [214, 241], [304, 212], [387, 205], [467, 205], [550, 212], [639, 241], [760, 271], [826, 239]]],
  ['E', [[48, 341], [160, 308], [279, 278], [352, 273], [427, 270], [502, 273], [575, 278], [692, 308], [806, 341]]],
  ['F', [[118, 374], [234, 334], [310, 344], [390, 342], [464, 342], [543, 344], [620, 334], [735, 374]]],
  ['G', [[81, 440], [193, 394], [270, 408], [346, 410], [427, 405], [508, 410], [584, 408], [660, 394], [773, 440]]],
  ['H', [[158, 463], [234, 475], [310, 477], [386, 475], [468, 475], [543, 477], [619, 475], [696, 463]]],
  ['I', [[129, 536], [206, 548], [284, 551], [357, 547], [427, 535], [497, 547], [570, 551], [648, 548], [724, 536]]],
  ['J', [[190, 625], [265, 626], [343, 622], [427, 609], [511, 622], [589, 626], [664, 625]]],
  ['K', [[258, 703], [341, 699], [427, 684], [513, 699], [595, 703]]],
  ['L', [[337, 771], [427, 758], [517, 772]]],
  ['M', [[427, 835]]],
] as const;

const sideNodes: Readonly<Record<Lado, readonly string[]>> = {
  superior: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'],
  esquerdo: ['A1', 'D1', 'E1', 'G1', 'I1', 'J1', 'K1', 'L1', 'M1'],
  direito: ['A9', 'D10', 'E9', 'G9', 'I9', 'J7', 'K5', 'L3', 'M1'],
};
const sides = Object.keys(sideNodes) as Lado[];

export const NOS: readonly NoY[] = bands.flatMap(([band, coords]) =>
  coords.map(([x, y], column) => {
    const id = band + (column + 1);
    return { id, x, y, lados: sides.filter(side => sideNodes[side].includes(id)) };
  }),
);

// Each edge is listed once, in the transcribed order.
const edges: readonly (readonly [string, ...string[]])[] = [
  ['A1', 'A2', 'B1', 'D1'],
  ['A2', 'A3', 'B1', 'B2'],
  ['A3', 'A4', 'B2', 'B3'],
  ['A4', 'A5', 'B3', 'B4'],
  ['A5', 'A6', 'B4', 'B5'],
  ['A6', 'A7', 'B5', 'B6'],
  ['A7', 'A8', 'B6', 'B7'],
  ['A8', 'A9', 'B7', 'B8'],
  ['A9', 'B8', 'D10'],
  ['B1', 'B2', 'C1', 'D1', 'D2'],
  ['B2', 'B3', 'C1', 'C2'],
  ['B3', 'B4', 'C2', 'C3'],
  ['B4', 'B5', 'C3', 'C4'],
  ['B5', 'B6', 'C4', 'C5'],
  ['B6', 'B7', 'C5', 'C6'],
  ['B7', 'B8', 'C6', 'C7'],
  ['B8', 'C7', 'D9', 'D10'],
  ['C1', 'C2', 'D2', 'D3', 'E2'],
  ['C2', 'C3', 'D3', 'D4'],
  ['C3', 'C4', 'D4', 'D5'],
  ['C4', 'C5', 'D5', 'D6'],
  ['C5', 'C6', 'D6', 'D7'],
  ['C6', 'C7', 'D7', 'D8'],
  ['C7', 'D8', 'D9', 'E8'],
  ['D1', 'D2', 'E1'],
  ['D2', 'E1', 'E2', 'F1'],
  ['D3', 'D4', 'E2', 'E3', 'F2'],
  ['D4', 'D5', 'E3', 'E4'],
  ['D5', 'D6', 'E4', 'E5'],
  ['D6', 'D7', 'E5', 'E6'],
  ['D7', 'D8', 'E6', 'E7'],
  ['D8', 'E7', 'E8', 'F7'],
  ['D9', 'E8', 'E9', 'F8'],
  ['D10', 'D9', 'E9'],
  ['E1', 'F1', 'G1'],
  ['E2', 'F1', 'F2', 'G2'],
  ['E3', 'E4', 'F2', 'F3'],
  ['E4', 'E5', 'F3', 'F4'],
  ['E5', 'E6', 'F4', 'F5'],
  ['E6', 'E7', 'F5', 'F6'],
  ['E7', 'F6', 'F7'],
  ['E8', 'F7', 'F8', 'G8'],
  ['E9', 'F8', 'G9'],
  ['F1', 'G1', 'G2', 'H1'],
  ['F2', 'F3', 'G2', 'G3'],
  ['F3', 'F4', 'G3', 'G4'],
  ['F4', 'F5', 'G4', 'G5'],
  ['F5', 'F6', 'G5', 'G6'],
  ['F6', 'F7', 'G6', 'G7'],
  ['F7', 'G7', 'G8'],
  ['F8', 'G8', 'G9', 'H8'],
  ['G1', 'H1', 'I1'],
  ['G2', 'G3', 'H1', 'H2'],
  ['G3', 'G4', 'H2', 'H3'],
  ['G4', 'G5', 'H3', 'H4'],
  ['G5', 'G6', 'H4', 'H5'],
  ['G6', 'G7', 'H5', 'H6'],
  ['G7', 'G8', 'H6', 'H7'],
  ['G8', 'H7', 'H8'],
  ['G9', 'H8', 'I9'],
  ['H1', 'H2', 'I1', 'I2'],
  ['H2', 'H3', 'I2', 'I3'],
  ['H3', 'H4', 'I3', 'I4'],
  ['H4', 'H5', 'I4', 'I5'],
  ['H5', 'H6', 'I5', 'I6'],
  ['H6', 'H7', 'I6', 'I7'],
  ['H7', 'H8', 'I7', 'I8'],
  ['H8', 'I8', 'I9'],
  ['I1', 'I2', 'J1'],
  ['I2', 'I3', 'J1', 'J2'],
  ['I3', 'I4', 'J2', 'J3'],
  ['I4', 'I5', 'J3', 'J4'],
  ['I5', 'I6', 'J4'],
  ['I6', 'I7', 'J4', 'J5'],
  ['I7', 'I8', 'J5', 'J6'],
  ['I8', 'I9', 'J6', 'J7'],
  ['I9', 'J7'],
  ['J1', 'J2', 'K1'],
  ['J2', 'J3', 'K1', 'K2'],
  ['J3', 'J4', 'K2', 'K3'],
  ['J4', 'J5', 'K3'],
  ['J5', 'J6', 'K3', 'K4'],
  ['J6', 'J7', 'K4', 'K5'],
  ['J7', 'K5'],
  ['K1', 'K2', 'L1'],
  ['K2', 'K3', 'L1', 'L2'],
  ['K3', 'K4', 'L2'],
  ['K4', 'K5', 'L2', 'L3'],
  ['K5', 'L3'],
  ['L1', 'L2', 'M1'],
  ['L2', 'L3', 'M1'],
  ['L3', 'M1'],
];

export const LIGACOES: readonly (readonly [string, string])[] = edges.flatMap(([from, ...targets]) =>
  targets.map(to => [from, to] as const),
);

export const nodeIndices = new Map(NOS.map((node, index) => [node.id, index]));
export const nodeNeighbors: readonly (readonly number[])[] = (() => {
  const adjacency = NOS.map(() => [] as number[]);
  for (const [a, b] of LIGACOES) {
    const first = nodeIndices.get(a)!;
    const second = nodeIndices.get(b)!;
    adjacency[first]!.push(second);
    adjacency[second]!.push(first);
  }
  return adjacency;
})();
