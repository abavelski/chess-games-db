import { Chess, normalizeMove } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { makeUci, parseUci } from 'chessops/util';
import { parseSearchPosition } from '../lib/position-hash.mjs';
import { replayPosition } from './analysis.mjs';

export function startPieceGame(originalFen, pieces, turn, touched = []) {
  const original = parseFen(originalFen).unwrap();
  if (!['white', 'black'].includes(turn)) throw new Error('Invalid side to move');
  const setup = parseFen(`${pieces} ${turn === 'white' ? 'w' : 'b'} - - 0 ${original.fullmoves}`).unwrap();
  setup.castlingRights = original.castlingRights;
  // Free moves cannot retain castling rights for a king/rook that was moved,
  // captured or replaced, even if the pieces were later put back.
  for (const square of touched) {
    setup.castlingRights = setup.castlingRights.without(square);
    if (square === 4) setup.castlingRights = setup.castlingRights.without(0).without(7);
    if (square === 60) setup.castlingRights = setup.castlingRights.without(56).without(63);
  }
  if (pieces === originalFen.split(' ')[0] && turn === original.turn && !touched.length) {
    setup.epSquare = original.epSquare;
    setup.halfmoves = original.halfmoves;
  }
  const position = Chess.fromSetup(setup).unwrap();
  const fen = makeFen(position.toSetup());
  parseSearchPosition(fen);
  return replayPosition(fen, []);
}

export function chooseMaiaMove(current, candidates, random = Math.random) {
  const legal = candidates.filter(candidate => {
    const move = parseUci(candidate.move);
    return move && current.position.isLegal(move) && Number.isFinite(candidate.probability) && candidate.probability > 0;
  });
  const total = legal.reduce((sum, candidate) => sum + candidate.probability, 0);
  if (!total) throw new Error('Maia returned no legal moves. Retry or return to free mode.');
  let sample = random() * total;
  const chosen = legal.find(candidate => (sample -= candidate.probability) < 0) ?? legal.at(-1);
  const move = makeUci(normalizeMove(current.position, parseUci(chosen.move)));
  return replayPosition(current.initialFen, [...current.moves, move]);
}

export function countPieceGamePosition(position, occurrences) {
  const key = makeFen(position.toSetup(), { epd: true });
  const repetitions = (occurrences.get(key) ?? 0) + 1;
  occurrences.set(key, repetitions);
  return repetitions;
}

export function pieceGameOutcomeAt(position, repetitions) {
  if (position.isCheckmate()) return { result: position.turn === 'white' ? '0-1' : '1-0', reason: 'checkmate', claim: null };
  if (position.isStalemate()) return { result: '1/2-1/2', reason: 'stalemate', claim: null };
  if (position.isInsufficientMaterial()) return { result: '1/2-1/2', reason: 'insufficient material', claim: null };
  if (position.halfmoves >= 150) return { result: '1/2-1/2', reason: '75-move rule', claim: null };
  if (repetitions >= 5) return { result: '1/2-1/2', reason: 'fivefold repetition', claim: null };
  return { result: '*', reason: null, claim: repetitions >= 3 ? 'threefold repetition' : position.halfmoves >= 100 ? '50-move rule' : null };
}

export function pieceGameOutcome(current) {
  const occurrences = new Map();
  const replay = Chess.fromSetup(parseFen(current.initialFen).unwrap()).unwrap();
  let repetitions = countPieceGamePosition(replay, occurrences);
  for (const uci of current.moves) {
    replay.play(parseUci(uci));
    repetitions = countPieceGamePosition(replay, occurrences);
  }
  return pieceGameOutcomeAt(current.position, repetitions);
}

export function pieceGameResult(current) {
  const { result, reason, claim } = pieceGameOutcome(current);
  const white = current.turn === 'white';
  const text = reason === 'checkmate' ? `Checkmate — ${white ? 'Black' : 'White'} wins.`
    : reason ? `Draw — ${reason}.`
    : `${white ? 'White' : 'Black'} to move${current.position.isCheck() ? ' — check' : ''}.`;
  return { ended: result !== '*', text, claim };
}
