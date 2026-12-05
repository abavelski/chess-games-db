export const pieceTypes = [
  { symbol: 'p', label: 'Pawns' },
  { symbol: 'r', label: 'Rooks' },
  { symbol: 'q', label: 'Queens' },
  { symbol: 'n', label: 'Knights' },
  { symbol: 'b', label: 'Bishops' },
];

export function pieceTags(fen) {
  const placement = fen.split(' ', 1)[0].toLowerCase();
  return pieceTypes.filter(({ symbol }) => placement.includes(symbol))
    .map(({ symbol, label }) => ({ key: 'piece:' + symbol, label }));
}
