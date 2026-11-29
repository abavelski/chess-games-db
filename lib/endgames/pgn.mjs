import { defaultGame, extend, makeComment, makePgn } from 'chessops/pgn';
import { encodePgnComment } from '../pgn-comment.mjs';
import { parseSquare } from 'chessops/util';
import { replayPosition } from '../../src/analysis.mjs';

function comments(annotation, move) {
  const { note = '', shapes = [] } = annotation ?? {};
  const text = encodePgnComment(note);
  const manual = makeComment({ text, shapes: shapes.map(({ brush, orig, dest }) => ({
    color: brush, from: parseSquare(orig), to: parseSquare(dest ?? orig),
  })) }).trim();
  const engine = move?.engine === 'maia' ? 'Opponent: Maia ' + move.rating : move?.engine === 'stockfish' ? 'Opponent: Stockfish' : '';
  return [manual, engine].filter(Boolean);
}

export function endgamePgn(attempt, { scoreOnly = false, includeOpponent = true } = {}) {
  if (attempt.studyPgn) return attempt.studyPgn;
  const game = defaultGame();
  const opponent = 'Engine';
  game.headers.set('Event', attempt.title);
  game.headers.set('Date', attempt.createdAt.slice(0, 10).replaceAll('-', '.'));
  game.headers.set('White', attempt.humanColor === 'white' ? 'Player' : opponent);
  game.headers.set('Black', attempt.humanColor === 'black' ? 'Player' : opponent);
  game.headers.set('Result', attempt.result);
  game.headers.set('SetUp', '1');
  game.headers.set('FEN', attempt.initialFen);
  if (!scoreOnly) game.comments = comments(attempt.annotations[0]);
  const { sans } = replayPosition(attempt.initialFen, attempt.moves.map(move => move.uci));
  extend(game.moves, attempt.moves.map((move, i) => ({
    san: sans[i], comments: scoreOnly ? undefined : comments(attempt.annotations[i + 1], includeOpponent ? move : undefined), nags: attempt.annotations[i + 1]?.nags,
  })));
  return makePgn(game);
}
