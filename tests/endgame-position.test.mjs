import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendEndgameMove, editEndgameBoard, screenshotFen, validateEndgameFen } from '../src/endgame-position.mjs';
import { flipPlacement } from '../node_modules/@scoriiu/fenshot/dist/fen.js';
import { pieceGameOutcome } from '../src/piece-game.mjs';

const root = '4k3/8/8/8/8/8/8/R3K2R b KQ - 97 42';
const current = fen => {
  const parsed = validateEndgameFen(fen);
  assert.equal(parsed.kind, 'valid', parsed.error);
  return parsed.current;
};

test('compose screenshot placement with neutral history and keep incomplete boards displayable', () => {
  const placement = '8/8/8/3k4/8/3K4/4P3/8';
  assert.equal(screenshotFen(placement, 'b'), placement + ' b - - 0 1');
  assert.equal(screenshotFen('r3k2r/8/8/8/8/8/8/R3K2R', 'w'), 'r3k2r/8/8/8/8/8/8/R3K2R w - - 0 1');
  const incomplete = screenshotFen('4k3/8/8/8/8/8/8/8', 'w');
  assert.equal(validateEndgameFen(incomplete).kind, 'position');
  for (const malformed of [
    '8/8/8/8/8/8/8',
    '9/8/8/8/8/8/8/8',
    '8/8/8/8/8/8/8/7X',
    '8/8/8/8/8/8/8/7',
    '8/8/8/8/8/8/8/8 w',
  ]) assert.throws(() => screenshotFen(malformed, 'w'), /Invalid screenshot position/);
  assert.throws(() => screenshotFen(placement, 'x'), /Invalid screenshot position/);
});

test('rotate screenshot placements without swapping colors, including pawnless positions', () => {
  assert.equal(flipPlacement('8/8/8/3k4/8/3K4/4P3/8'), '8/3P4/4K3/8/4k3/8/8/8');
  assert.equal(flipPlacement('4k3/8/8/8/8/8/8/4K3'), '3K4/8/8/8/8/8/8/3k4');
});

test('validate standard setup and preserve root counters and coherent en passant', () => {
  assert.equal(current(root).initialFen, root);
  assert.equal(current(root).turn, 'black');
  for (const fen of [
    '4k3/8/8/8/8/8/8/R3K3 w K - 0 1',
    '4k3/8/8/8/8/8/8/R3K3 w - d6 0 1',
    '8/8/8/8/8/8/4k3/4K3 w - - 0 1',
    '8/8/8/8/8/8/8/R3K3 w - - 0 1',
    'P3k3/8/8/8/8/8/8/4K3 w - - 0 1',
    '4k3/8/8/8/8/8/8/4K3 x - - 0 1',
    '4k3/8/8/8/8/8/8/4K3 w - - 0 0',
    '4k3/8/8/8/8/8/8/4K3 w - -',
  ]) assert.notEqual(validateEndgameFen(fen).kind, 'valid', fen);
  const ep = '4k3/8/8/3p4/8/8/8/4K3 w - d6 0 44';
  assert.equal(current(ep).initialFen, ep);
  assert.equal(appendEndgameMove(current(ep.replace('3p4', '3pP3')), 'e5d6').sans[0], 'exd6');
});

test('free edits invalidate touched rights and moves preserve the immutable source', () => {
  assert.equal(editEndgameBoard(root, { h1: null, h2: 'R' }), '4k3/8/8/8/8/8/7R/R3K3 b Q - 97 42');
  const original = current(root);
  const black = appendEndgameMove(original, 'e8d7');
  assert.equal(black.position.fullmoves, 43);
  const castling = appendEndgameMove(black, 'e1g1');
  assert.deepEqual(castling.moves, ['e8d7', 'e1h1']);
  assert.deepEqual(original.moves, []);
  assert.equal(appendEndgameMove(current('4k3/P7/8/8/8/8/8/R3K3 w - - 0 1'), 'a7a8n').sans[0], 'a8=N');
});

test('derive claimable and automatic draws and reject play after termination', () => {
  let position = current(root);
  for (let cycle = 1; cycle <= 4; cycle++) {
    for (const move of ['e8d7', 'h1h2', 'd7e8', 'h2h1']) position = appendEndgameMove(position, move);
    if (cycle === 3) assert.equal(pieceGameOutcome(position).claim, 'threefold repetition');
  }
  // The first cycle loses the kingside right, so only four repeats have occurred.
  assert.equal(pieceGameOutcome(position).result, '*');
  assert.equal(pieceGameOutcome(current(root.replace('97', '100'))).claim, '50-move rule');
  assert.equal(pieceGameOutcome(current(root.replace('97', '150'))).reason, '75-move rule');
  position = current(root.replace('KQ', '-'));
  for (let cycle = 0; cycle < 4; cycle++)
    for (const move of ['e8d7', 'h1h2', 'd7e8', 'h2h1']) position = appendEndgameMove(position, move);
  assert.equal(pieceGameOutcome(position).reason, 'fivefold repetition');
  assert.throws(() => appendEndgameMove(position, 'e8d7'), /ended/);
  assert.equal(pieceGameOutcome(current('7k/6Q1/6K1/8/8/8/8/8 b - - 150 12')).result, '1-0');
  assert.equal(pieceGameOutcome(current('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).reason, 'stalemate');
});

