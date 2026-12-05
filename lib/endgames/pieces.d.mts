export type PieceSymbol = 'p' | 'r' | 'q' | 'n' | 'b';
export const pieceTypes: ReadonlyArray<{ symbol: PieceSymbol; label: string }>;
export function pieceTags(fen: string): Array<{ key: string; label: string }>;
