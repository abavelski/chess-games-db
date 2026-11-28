import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEndgameSession } from '../src/endgame-session.mjs';

const fen = '4k3/8/8/8/8/8/8/R3K3 b - - 7 42';
const immediate = () => new Promise(resolve => setImmediate(resolve));
function harness({ humanColor = 'white', engine = 'stockfish', initialFen = fen } = {}) {
  let saved = { initialFen, id: 'attempt', revision: 1, humanColor, engine, rating: engine === 'maia' ? 1500 : null, state: 'unfinished', moves: [], annotations: {} };
  const requests = [], stops = [], listeners = new Set(), writes = [];
  const store = {
    get: async () => saved,
    appendMove: async move => {
      assert.equal(move.expectedRevision, saved.revision);
      assert.equal(move.expectedPly, saved.moves.length);
      writes.push(move);
      saved = { ...saved, moves: [...saved.moves, move], revision: saved.revision + 1 };
      return saved;
    },
    takeBack: async ({ expectedRevision, expectedPly }) => {
      assert.equal(expectedRevision, saved.revision);
      assert.equal(expectedPly, saved.moves.length);
      const remaining = saved.moves.findLastIndex(move => move.actor === 'human');
      saved = { ...saved, moves: saved.moves.slice(0, remaining), revision: saved.revision + 1 };
      return saved;
    },
    setAnnotations: async ({ ply, annotation, expectedRevision }) => {
      assert.equal(expectedRevision, saved.revision);
      const { note, nags, shapes } = annotation;
      saved = { ...saved, annotations: { ...saved.annotations, [ply]: { note, nags, shapes } }, revision: saved.revision + 1 };
      return saved;
    },
    setOpponent: async value => {
      assert.equal(value.expectedRevision, saved.revision);
      saved = { ...saved, engine: value.engine, rating: value.rating, revision: saved.revision + 1 };
      return saved;
    },
  };
  const session = createEndgameSession(saved, store, {
    onUpdate: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    analyze: async request => { requests.push(request); },
    stop: async (...args) => { stops.push(args); },
  });
  const send = (request, status, fields) => {
    for (const listener of [...listeners]) listener({ id: request.id, engine: request.engine, status, ...fields });
  };
  return { store, session, requests, stops, send, writes };
}

test('switch engines and rating on the same engine ply, then ignore old and duplicate replies', async () => {
  const { session, requests, stops, send, writes } = harness();
  session.resume();
  const [stockfish] = requests;
  session.setOpponent({engine:'maia', rating:1500});
  await immediate();
  const maia = requests.at(-1);
  session.setOpponent({engine:'maia', rating:2200});
  await immediate();
  const rated = requests.at(-1);
  assert.equal(rated.rating, 2200);
  assert.deepEqual(rated.moves, []);
  assert.deepEqual(stops, [['stockfish', stockfish.id], ['maia', maia.id]]);
  send(stockfish, 'complete', {bestMove:'e8d7'});
  send(maia, 'complete');
  send(rated, 'analyzing', {candidates:[{move:'e8f7', probability:1}]});
  send(rated, 'complete');
  send(rated, 'complete');
  await immediate();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].uci, 'e8f7');
  assert.equal(writes[0].rating, 2200);
  session.setOpponent({engine:'stockfish', rating:null});
  await immediate();
  assert.equal(requests.length, 3);
});

test('durable human move precedes engine; settings queue while saving; pause discards a late reply', async () => {
  const { store, session, requests, send, writes } = harness({humanColor: 'black'});
  const append = store.appendMove;
  let release;
  store.appendMove = async value => {
    await new Promise(resolve => { release = resolve; });
    return append(value);
  };
  session.resume();
  session.play('e8d7');
  assert.equal(requests.length, 0);
  session.setOpponent({engine:'maia', rating:1500});
  session.setOpponent({engine:'maia', rating:1800});
  release();
  await immediate();
  const maia = requests.at(-1);
  assert.equal(maia.rating, 1800);
  assert.deepEqual(maia.moves, ['e8d7']);
  session.pause();
  send(maia, 'analyzing', {candidates:[{move:'a1a2', probability:1}]});
  send(maia, 'complete');
  assert.equal(writes.length, 1);
  session.resume();
  assert.notEqual(requests.at(-1).id, maia.id);
  assert.deepEqual(requests.at(-1).moves, maia.moves);
});

test('recover an uncertain write without duplicating the human move', async () => {
  const { store, session, requests, writes } = harness({humanColor: 'black'});
  const append = store.appendMove;
  store.appendMove = async value => { await append(value); throw Error('Lost acknowledgement'); };
  session.resume();
  session.play('e8d7');
  await immediate();
  assert.equal(session.snapshot().failedWrite, true);
  assert.equal(requests.length, 0);
  session.retry();
  await immediate();
  assert.equal(writes.length, 1);
  assert.equal(session.snapshot().failedWrite, false);
  assert.deepEqual(requests.at(-1).moves, ['e8d7']);
});

test('failed engine response retries the same position and a terminal root issues no search', () => {
  const { session, requests, send } = harness();
  session.resume();
  const first = requests.at(-1);
  send(first, 'error', {error:'Engine timed out'});
  assert.match(session.snapshot().error, /timed out/);
  session.retry();
  assert.notEqual(requests.at(-1).id, first.id);
  assert.deepEqual(requests.at(-1).moves, []);
  const terminal = harness({initialFen:'4k3/8/8/8/8/8/8/4K3 b - - 0 1'});
  terminal.session.resume();
  assert.equal(terminal.requests.length, 0);
});

test('annotation recovery compares saved content regardless of IPC field order', async () => {
  const { store, session } = harness({ humanColor: 'black' });
  const write = store.setAnnotations;
  store.setAnnotations = async value => { await write(value); throw Error('Lost acknowledgement'); };
  session.resume();
  session.setShapes([{ brush: 'green', orig: 'd4' }]);
  await immediate();
  assert.equal(session.snapshot().failedWrite, true);
  session.retry();
  await immediate();
  assert.equal(session.snapshot().failedWrite, false);
  assert.equal(session.snapshot().saved.revision, 2);
});

test('taking back a move cancels a pending reply and recovers a lost save acknowledgement', async () => {
  const { store, session, requests, stops, send, writes } = harness({ humanColor: 'black' });
  const takeBack = store.takeBack;
  store.takeBack = async input => { await takeBack(input); throw Error('Lost acknowledgement'); };
  session.resume();
  session.play('e8d7');
  await immediate();
  const [reply] = requests;
  session.takeBack();
  send(reply, 'complete', { bestMove: 'a1a2' });
  await immediate();
  assert.deepEqual(stops, [['stockfish', reply.id]]);
  assert.equal(session.snapshot().failedWrite, true);
  session.retry();
  await immediate();
  assert.equal(session.snapshot().failedWrite, false);
  assert.deepEqual(session.snapshot().saved.moves, []);
  assert.equal(requests.length, 1);
  assert.equal(writes.length, 1);
  session.play('e8f7');
  await immediate();
  assert.deepEqual(requests.at(-1).moves, ['e8f7']);
});
