import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { engineFailureLogger } from '../electron/engine-log.mjs';
import { fileURLToPath } from 'node:url';
import { EngineManager, UciProcess, enginePosition, engineDefaults, parseEngineInfo, validateSettings, validateRequest } from '../electron/engines.mjs';
const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const request = id => ({ id, engine: 'stockfish', initialFen: fen, moves: [], turn: 'white', lines: 3, rating: 1500 });
const fake = () => new UciProcess(process.execPath, [fileURLToPath(new URL('./fixtures/fake-uci.mjs', import.meta.url))], { startupTimeout: 2000 });

test('settings and requests reject invalid values and protocol injection', () => {
  assert.equal(validateSettings({}).hash, 256);
  assert.throws(() => validateSettings({ budget: 0 }));
  assert.throws(() => validateSettings({ pythonPath: 'python\nquit' }));
  assert.throws(() => validateRequest({ ...request('1'), moves: ['e2e4\nquit'] }));
  assert.throws(() => validateRequest({ ...request('1'), rating: 599 }));
  assert.throws(() => validateSettings({ lc0WeightsPath: 'network\nquit' }));
  assert.throws(() => validateSettings({ lc0Backend: 'cuda-fp16 --weights=x' }));
  assert.throws(() => validateRequest({ ...request('1'), engine: 'lc0', budgetMs: 99 }));
});

test('Leela uses a separate UCI session, weights, backend, and timed MultiPV search', async () => {
  const weights = fileURLToPath(new URL('./fixtures/fake-uci.mjs', import.meta.url));
  const events = [];
  const started = [];
  const manager = new EngineManager({
    stockfishPath: process.execPath, lc0Path: process.execPath, lc0WeightsPath: weights, lc0Backend: 'cuda-fp16',
  }, event => events.push(event), (_command, args) => {
    started.push(args);
    return fake();
  });
  try {
    assert.equal(manager.configuration().lc0Available, true);
    manager.analyze(request('stockfish'));
    manager.analyze({ ...request('leela'), engine: 'lc0', lines: 5, budgetMs: 1000 });
    await Promise.all(manager.queues.values());
    assert.deepEqual(started, [[], ['--weights=' + weights, '--backend=cuda-fp16']]);
    const leela = manager.sessions.get('lc0');
    const commands = leela.trace.filter(entry => entry.stream === 'stdin').map(entry => entry.text);
    assert.ok(commands.includes('setoption name MultiPV value 5'));
    assert.ok(commands.includes('go movetime 1000'));
    assert.ok(!commands.some(command => command.startsWith('setoption name Elo')));
    assert.ok(events.some(event => event.id === 'leela' && event.rank === 5));
    for (const id of ['stockfish', 'leela']) {
      assert.equal(events.filter(event => event.id === id).at(-1).status, 'complete');
    }
    manager.analyze({ ...request('cancelled'), engine: 'lc0' });
    manager.stop('lc0', 'cancelled');
    await manager.queues.get('lc0');
    assert.ok(!events.some(event => event.id === 'cancelled'));
  } finally { manager.close(); }
});
test('UCI scores normalize to White, retaining mate and bounds', () => {
  assert.deepEqual(parseEngineInfo('info depth 20 multipv 2 score cp 32 lowerbound pv e7e5 g1f3', 'black'), { rank: 2, depth: 20, score: { type: 'cp', value: -32, bound: 'upperbound' }, moves: ['e7e5', 'g1f3'] });
  assert.equal(parseEngineInfo('info depth 5 score mate -3 pv e2e4', 'black').score.value, 3);
  assert.equal(parseEngineInfo('info string noise'), null);
});
test('Maia adapter reports genuine policy without renormalizing top candidates', () => {
  assert.deepEqual(parseEngineInfo('info string maia-policy [{"move":"e2e4","probability":0.38}]'), { candidates: [{ move: 'e2e4', probability: 0.38 }] });
  assert.equal(parseEngineInfo('info string maia-policy [{"move":"e2e4","probability":2}]'), null);
});
test('real subprocess handshake, search, stop and shutdown', async () => {
  const engine = fake();
  try {
    await engine.ready;
    const result = engine.wait(line => line.startsWith('info depth'), 2000);
    engine.send('position startpos'); engine.searching = true; engine.send('go infinite');
    assert.match(await result, /score cp 45/);
    await engine.stop(); assert.equal(engine.searching, false);
  } finally { engine.close(); }
  assert.equal(engine.dead, true);
});
test('missing/crashed engines reject startup without hanging', async () => {
  const engine = new UciProcess('/does/not/exist', [], { startupTimeout: 100 });
  await assert.rejects(engine.ready);
  engine.close();
});
test('manager suppresses obsolete results, reuses process and preserves history', async () => {
  const events = []; let created = 0;
  const manager = new EngineManager({ ...engineDefaults, stockfishPath: process.execPath }, event => events.push(event), () => { created++; return fake(); });
  try {
    manager.analyze(request('old')); manager.analyze({ ...request('new'), moves: ['e2e4', 'e7e5'] });
    await manager.queues.get('stockfish');
    assert.equal(events.some(event => event.id === 'old'), false);
    assert.equal(events.at(-1).status, 'complete');
    const seen = [];
    manager.sessions.get('stockfish').on('line', line => seen.push(line));
    manager.analyze({ ...request('third'), moves: ['d2d4', 'd7d5'] });
    await manager.queues.get('stockfish');
    assert.equal(created, 1);
    assert.ok(seen.some(line => line.endsWith('moves d2d4 d7d5')));
    manager.stop('stockfish');
  } finally { manager.close(); }
});
test('invalid positions, impossible histories and incorrect score perspectives are rejected', () => {
  assert.throws(() => validateRequest({ ...request('bad'), initialFen: '8/8/8/8/8/8/8/8 w - - 0 1' }), /Invalid analysis position/);
  assert.throws(() => validateRequest({ ...request('bad'), moves: ['e2e5'] }), /Invalid analysis position/);
  assert.throws(() => validateRequest({ ...request('bad'), moves: ['e2e4'], turn: 'white' }), /Invalid analysis position/);
});
test('startup timeout kills an unresponsive process', async () => {
  const engine = new UciProcess(process.execPath, ['-e', 'process.stdin.resume()'], { startupTimeout: 80 });
  await assert.rejects(engine.ready, /timed out/);
  assert.equal(engine.dead, true);
});
test('replacement during active search drains old output and disabling suppresses completion', async () => {
  const events = [];
  const manager = new EngineManager({ stockfishPath: process.execPath }, event => events.push(event), fake);
  try {
    manager.analyze(request('first'));
    while (!events.some(event => event.id === 'first' && event.moves)) await new Promise(resolve => setTimeout(resolve, 5));
    manager.analyze({ ...request('second'), moves: ['e2e4'], turn: 'black' });
    manager.stop('stockfish', 'first');
    await manager.queues.get('stockfish');
    const last = events.filter(event => event.id === 'second');
    assert.equal(last.at(-1).status, 'complete');
    assert.equal(last.find(event => event.score)?.score.value, -45);
    assert.equal(events.some(event => event.id === 'first' && event.status === 'complete'), false);
    manager.analyze(request('disabled')); manager.stop('stockfish');
    await manager.queues.get('stockfish');
    assert.equal(events.some(event => event.id === 'disabled'), false);
  } finally { manager.close(); }
});
test('terminal mate and drawn positions retain evaluation without a principal variation', () => {
  const matedWhite = parseEngineInfo('info depth 0 score mate 0', 'white');
  assert.equal(matedWhite.score.winner, 'black');
  assert.deepEqual(matedWhite.moves, []);
  assert.equal(parseEngineInfo('info depth 0 score mate 0', 'black').score.winner, 'white');
  assert.equal(parseEngineInfo('info depth 0 score cp 0', 'black').score.value, -0);
});

test('engine history converts castling for both colors and wings without changing book moves', () => {
  const start = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  for (const [moves, expected] of [
    [['e1h1', 'e8a8'], 'e1g1 e8c8'],
    [['e1a1', 'e8h8'], 'e1c1 e8g8'],
    [['e1g1', 'e8c8'], 'e1g1 e8c8'],
  ]) {
    const input = { ...request('castle'), initialFen: start, moves };
    validateRequest(input);
    assert.equal(enginePosition(input), `position fen ${start} moves ${expected}`);
    assert.deepEqual(input.moves, moves);
  }
  const history = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1h1'];
  const input = { ...request('ruy-lopez'), moves: history, turn: 'black' };
  validateRequest(input);
  assert.ok(enginePosition(input).endsWith('g8f6 e1g1'));
});
test('startup failures preserve stdout diagnostics, exit code and local rotated logs', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'chess-engine-log-'));
  const path = join(directory, 'logs', 'engines.log');
  const failures = [];
  const logger = engineFailureLogger(path, 200);
  const manager = new EngineManager({ stockfishPath: process.execPath }, () => {}, () => new UciProcess(process.execPath, ['-e', "console.log('info string CRITICAL ERROR: Illegal move: e1h1'); process.exitCode = 7"]), failure => { failures.push(failure); logger(failure); });
  try {
    manager.analyze(request('failed-position')); await manager.queues.get('stockfish');
    assert.equal(failures.length, 1);
    assert.equal(failures[0].exitCode, 7);
    assert.match(failures[0].message, /CRITICAL ERROR: Illegal move: e1h1/);
    assert.equal(failures[0].request.id, 'failed-position');
    assert.ok(failures[0].trace.some(entry => entry.stream === 'stdout' && entry.text.includes('Illegal move')));
    logger({ engine: 'stockfish', message: 'next failure' });
    assert.match(readFileSync(path + '.1', 'utf8'), /Illegal move/);
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).message, 'next failure');
  } finally { manager.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('completion exposes a legal bestmove on an arbitrary Black root', async () => {
  const events = [];
  const fixture = fileURLToPath(new URL('./fixtures/fake-playing-maia.mjs', import.meta.url));
  const manager = new EngineManager({ stockfishPath: process.execPath }, event => events.push(event),
    () => new UciProcess(process.execPath, [fixture, '--stockfish']));
  try {
    const initialFen = '4k3/8/8/8/8/8/8/R3K3 b - - 0 23';
    manager.analyze({ ...request('custom'), initialFen, turn: 'black', lines: 1 });
    await manager.queues.get('stockfish');
    const final = events.at(-1);
    assert.equal(final.status, 'complete');
    assert.match(final.bestMove, /^e8/);
    validateRequest({ ...request('legal'), initialFen, moves: [final.bestMove] });
  } finally { manager.close(); }
});

test('configuration changes terminate only current requests with a retryable update', async () => {
  const events = [];
  const settings = { stockfishPath: process.execPath };
  const manager = new EngineManager(settings, event => events.push(event), fake);
  try {
    manager.analyze(request('completed'));
    await manager.queues.get('stockfish');
    manager.analyze(request('interrupted'));
    manager.configure(settings);
    await manager.queues.get('stockfish');
    assert.equal(events.filter(event => event.id === 'completed' && event.status === 'error').length, 0);
    assert.deepEqual(events.filter(event => event.id === 'interrupted'), [{
      id: 'interrupted', engine: 'stockfish', status: 'error', error: 'Engine settings changed. Request a fresh search.',
    }]);
    manager.analyze(request('retry'));
    await manager.queues.get('stockfish');
    assert.equal(events.at(-1).status, 'complete');
  } finally { manager.close(); }
});
