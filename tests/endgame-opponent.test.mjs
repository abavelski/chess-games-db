import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayPosition } from '../src/analysis.mjs';
import { requestEndgameMove } from '../src/endgame-opponent.mjs';

const fen = '4k3/P7/8/8/8/8/8/R3K2R w KQ - 0 10';
function harness(engine, initialFen = fen, failure) {
  const current = replayPosition(initialFen, []);
  const requests = [], moves = [], errors = [], stops = [];
  const request = { id: 'id', engine, initialFen, moves: [], turn: current.turn, lines: 1, rating: 1500 };
  let receive;
  const stop = requestEndgameMove({
    analyze: async input => { requests.push(input); if (failure) throw Error(failure); },
    onUpdate: listener => { receive = listener; return () => {}; },
    stop: async (...args) => { stops.push(args); },
  }, request, current, move => moves.push(move), error => errors.push(error), () => 0.6);
  const send = (status, fields) => receive?.({ id: 'id', engine, status, ...fields });
  return { send, stop, requests, moves, errors, stops };
}

test('Stockfish uses the final bestmove over PV and commits once', () => {
  const h = harness('stockfish');
  h.send('analyzing', {moves: ['a7a8q']});
  h.send('complete', {id:'old', bestMove:'a7a8r'});
  h.send('complete', {bestMove:'a7a8n'});
  h.send('complete', {bestMove:'a7a8b'});
  assert.deepEqual(h.moves, ['a7a8n']);
  const castle = harness('stockfish');
  castle.send('complete', {bestMove:'e1g1'});
  assert.deepEqual(castle.moves, ['e1h1']);
});

test('Maia samples legal candidates and cancellation ignores late updates', () => {
  const h = harness('maia');
  h.send('analyzing', {candidates: [{move:'a7a8q', probability:0.2}, {move:'a7a8n', probability:0.5}, {move:'a7a5', probability:1}]});
  h.send('complete');
  assert.deepEqual(h.moves, ['a7a8n']);
  const canceled = harness('maia');
  canceled.stop();
  canceled.send('complete');
  assert.deepEqual(canceled.errors, []);
  assert.deepEqual(canceled.stops, [['maia', 'id']]);
});

test('failed start, missing or illegal result and terminal roots', async () => {
  const failed = harness('stockfish', fen, 'not configured');
  await Promise.resolve();
  assert.deepEqual(failed.errors, ['not configured']);
  for (const bestMove of [undefined, 'e1e8']) {
    const h = harness('stockfish');
    h.send('complete', {bestMove});
    assert.equal(h.errors.length, 1);
    assert.equal(h.moves.length, 0);
  }
  const terminal = harness('stockfish', '4k3/8/8/8/8/8/8/4K3 w - - 0 1');
  assert.equal(terminal.requests.length, 0);
});
