import { Chess, normalizeMove } from 'chessops/chess';
import { makeBoardFen, makeFen, parseFen, parsePiece } from 'chessops/fen';
import { makeUci, parseSquare, parseUci } from 'chessops/util';
import { replayPosition } from './analysis.mjs';
import { pieceGameOutcome } from './piece-game.mjs';

export const EMPTY_ENDGAME_FEN = '8/8/8/8/8/8/8/8 w - - 0 1';
export const EXAMPLE_ENDGAME_FEN = '8/8/8/3k4/8/3K4/4P3/8 w - - 0 1';

const rightsSquares = { K: [4, 7], Q: [4, 0], k: [60, 63], q: [60, 56] };
const invalid = (kind, error) => ({ kind, error });

export function screenshotFen(placement, turn) {
  if (typeof placement !== 'string' || !/^[wb]$/.test(turn)) throw new Error('Invalid screenshot position.');
  const ranks = placement.split('/');
  if (ranks.length !== 8 || ranks.some(rank => !/^[prnbqkPRNBQK1-8]+$/.test(rank) ||
    [...rank].reduce((sum, square) => sum + (Number(square) || 1), 0) !== 8))
    throw new Error('Invalid screenshot position.');
  return `${placement} ${turn} - - 0 1`;
}

export function validateEndgameFen(input) {
  if (typeof input !== 'string' || input.length > 256) return invalid('syntax', 'Enter a six-field FEN of at most 256 characters.');
  const fields = input.trim().split(/\s+/);
  const [pieces, turn, rights, ep, half, full] = fields;
  if (fields.length !== 6) return invalid('syntax', 'FEN needs piece placement, turn, castling, en passant, halfmove and fullmove fields.');
  const ranks = pieces.split('/');
  if (ranks.length !== 8 || ranks.some(rank => !/^[prnbqkPRNBQK1-8]+$/.test(rank) ||
    [...rank].reduce((sum, square) => sum + (Number(square) || 1), 0) !== 8)) return invalid('syntax', 'Enter eight ranks with eight squares each.');
  if (!/^[wb]$/.test(turn)) return invalid('syntax', 'Set the side to move to w or b.');
  if (!/^(?:-|(?=.)K?Q?k?q?)$/.test(rights)) return invalid('syntax', 'Use standard castling rights in KQkq order, or -.');
  if (!/^(?:-|[a-h][36])$/.test(ep)) return invalid('syntax', 'Use an en passant target on rank 3 or 6, or -.');
  if (!/^\d{1,4}$/.test(half) || !/^\d{1,4}$/.test(full) || Number(full) < 1)
    return invalid('syntax', 'Use a halfmove counter from 0 to 9999 and a fullmove counter from 1 to 9999.');
  const setup = parseFen(fields.join(' ')).unwrap();
  const { board } = setup;
  for (const color of ['white', 'black']) {
    if (board.pieces(color, 'king').size() !== 1)
      return { kind: 'position', issue: 'king-count', error: 'Place exactly one king of each color.' };
    if (board[color].size() > 16 || board.pieces(color, 'pawn').size() > 8)
      return invalid('position', 'Use at most 16 pieces and eight pawns per side.');
  }
  if (/[pP]/.test(ranks[0] + ranks[7])) return invalid('position', 'Move pawns off the first and eighth ranks.');
  for (const right of rights === '-' ? [] : rights) {
    const [king, rook] = rightsSquares[right];
    const color = right === right.toUpperCase() ? 'white' : 'black';
    if (!board.pieces(color, 'king').has(king) || !board.pieces(color, 'rook').has(rook))
      return invalid('position', 'Castling rights require the matching king and rook on their starting squares.');
  }
  const square = setup.epSquare;
  if (square !== undefined) {
    const forward = turn === 'w' ? 8 : -8;
    const opponent = turn === 'w' ? 'black' : 'white';
    if (ep[1] !== (turn === 'w' ? '6' : '3') || board.occupied.has(square) ||
        board.occupied.has(square + forward) || !board.pieces(opponent, 'pawn').has(square - forward) || setup.halfmoves !== 0)
      return invalid('position', 'En passant requires a matching double pawn push and a zero halfmove counter.');
  }
  if (Chess.fromSetup(setup).isErr) return invalid('position', 'The kings must be separated and only the side to move may be in check.');
  // Preserve coherent EP targets and both counters even when chessops omits or caps them in toSetup().
  const fen = makeFen(setup);
  const current = replayPosition(fen, []);
  return { kind: 'valid', fen, current, outcome: pieceGameOutcome(current) };
}

export function editEndgameBoard(fen, changes) {
  const [pieces, turn, rights, ep, half, full] = fen.split(' ');
  const { board } = parseFen(pieces).unwrap();
  const touched = [];
  for (const [name, symbol] of Object.entries(changes)) {
    const square = parseSquare(name);
    const piece = symbol && parsePiece(symbol);
    if (square === undefined || (symbol && (!piece || piece.promoted))) throw new Error('Invalid board edit');
    if (piece) board.set(square, piece);
    else board.take(square);
    touched.push(square);
  }
  const retained = [...rights].filter(right => right !== '-' && !rightsSquares[right]?.some(square => touched.includes(square))).join('');
  return [makeBoardFen(board), turn, retained || '-', touched.length ? '-' : ep, half, full].join(' ');
}

export function appendEndgameMove(current, uci) {
  if (pieceGameOutcome(current).result !== '*') throw new Error('This position has ended.');
  const move = typeof uci === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci) && parseUci(uci);
  if (!move || !current.position.isLegal(move)) throw new Error('Illegal endgame move.');
  return replayPosition(current.initialFen, [...current.moves, makeUci(normalizeMove(current.position, move))]);
}
