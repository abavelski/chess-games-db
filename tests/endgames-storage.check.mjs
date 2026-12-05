import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parsePgn, startingPosition } from 'chessops/pgn';
import { EndgamesStore } from '../lib/endgames/storage.mjs';
import { endgamePgn } from '../lib/endgames/pgn.mjs';

const draft = { title: 'Rooks', initialFen: '4k3/8/8/8/8/8/8/R3K2R b KQ - 9 42', humanColor: 'white', engine: 'maia', rating: 1500 };
const target = attempt => ({ id: attempt.id, expectedRevision: attempt.revision });
const move = (store, attempt, uci, actor, extra = {}) => store.appendMove({
  ...target(attempt), expectedPly: attempt.moves.length, uci, actor, ...extra,
});
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'endgames-'));
  const path = join(dir, 'endgames.sqlite3'), store = new EndgamesStore(path);
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, path, store };
}

test('append, switch opponents, annotate, export and reopen an isolated attempt', async t => {
  const { dir, store } = fixture(t);
  const neighbours = ['archive.sqlite3', 'personal-studies.sqlite3'].map(name => join(dir, name));
  for (const file of neighbours) writeFileSync(file, 'unrelated bytes');
  const root = store.create(draft);
  assert.match(endgamePgn(root), /\*\s*$/);
  assert.throws(() => move(store, root, 'e8d7', 'human'), /Wrong side/);
  assert.throws(() => move(store, root, 'e8d2', 'engine', {engine: 'maia', rating: 1500}), /Illegal/);
  const ply1 = move(store, root, 'e8d7', 'engine', {engine: 'maia', rating: 1500});
  assert.throws(() => move(store, root, 'e8d7', 'engine', {engine: 'maia', rating: 1500}), /Reload/);
  let saved = move(store, ply1, 'e1g1', 'human');
  saved = store.setOpponent({...target(saved), engine: 'stockfish', rating: null});
  saved = move(store, saved, 'd7c6', 'engine', {engine: 'stockfish', rating: null});
  saved = store.setAnnotations({...target(saved), ply: 2, annotation: {note: 'Castling', nags: [2], shapes: [{brush:'blue', orig:'c6'}]}});
  assert.throws(() => store.setAnnotations({...target(saved), ply: 0, annotation: {nags: [2]}}), /Invalid move annotations/);
  const pgn = endgamePgn(saved);
  assert.match(pgn, /42\.\.\. Kd7/);
  assert.match(pgn, /43\. O-O \$2/);
  assert.match(pgn, /Maia 1500/);
  assert.match(pgn, /Stockfish/);
  const [game] = parsePgn(pgn);
  assert.equal(game.headers.get('FEN'), draft.initialFen);
  assert.equal(startingPosition(game.headers).unwrap().fullmoves, 42);
  assert.deepEqual([...game.moves.mainline()].map(ply => ply.san), saved.sans);
  assert.equal(saved.moves[1].uci, 'e1h1');
  assert.equal(store.list({limit: 1}).rows[0].lastEngine, 'stockfish');
  const backupPath = join(dir, 'backup.sqlite3');
  await store.backup(backupPath);
  await assert.rejects(store.backup(backupPath), /EEXIST/);
  const backup = new EndgamesStore(backupPath);
  try { assert.deepEqual(backup.get(saved.id), saved); } finally { backup.close(); }
  store.close();
  assert.deepEqual(store.get(saved.id), saved);
  const copy = store.create(draft);
  assert.notEqual(copy.id, saved.id);
  assert.equal(store.list({limit: 1, offset: 1}).rows.length, 1);
  store.delete(target(saved));
  assert.equal(store.open().prepare('SELECT count(*) AS count FROM attempt_moves').get().count, 0);
  assert.equal(store.open().prepare('SELECT count(*) AS count FROM attempt_annotations').get().count, 0);
  for (const file of neighbours) assert.equal(readFileSync(file, 'utf8'), 'unrelated bytes');
});

test('terminal outcomes and storage failures are atomic', t => {
  const { store } = fixture(t);
  const mate = store.create({...draft, initialFen: '7k/8/5KQ1/8/8/8/8/8 w - - 149 1'});
  const db = store.open();
  db.exec("CREATE TRIGGER fail_save BEFORE UPDATE ON attempts BEGIN SELECT RAISE(ABORT, 'disk simulation'); END");
  assert.throws(() => move(store, mate, 'g6g7', 'human'), /disk simulation/);
  assert.deepEqual(store.get(mate.id), mate);
  db.exec('DROP TRIGGER fail_save');
  const finished = move(store, mate, 'g6g7', 'human');
  assert.equal(finished.result, '1-0');
  assert.equal(finished.reason, 'checkmate');
  assert.throws(() => move(store, finished, 'h8h7', 'engine'), /ended/);
  assert.match(endgamePgn(finished), /\[Result "1-0"\][\s\S]*Qg7# 1-0/);
  const reopened = store.takeBack({...target(finished), expectedPly: 1});
  assert.equal(reopened.state, 'unfinished');
  assert.equal(reopened.result, '*');
  assert.equal(reopened.reason, null);
  assert.equal(reopened.tailFen, mate.initialFen);
  const claimable = store.create({...draft, humanColor: 'black', initialFen: draft.initialFen.replace(' 9 ', ' 100 ')});
  assert.equal(store.finish({...target(claimable), reason: 'claim'}).result, '1/2-1/2');
  const fresh = store.create(draft);
  assert.throws(() => store.finish({...target(fresh), reason: 'claim'}), /cannot be claimed/);
  assert.equal(store.finish({...target(fresh), reason: 'abandon'}).result, '*');
});

test('upgrades existing attempts and saves a custom-FEN study with its original variations', async t => {
  const { dir, store } = fixture(t);
  const existing = store.create(draft);
  store.open().exec('DROP TABLE attempt_favourites; DROP TABLE attempt_tags; DROP TABLE attempt_studies; PRAGMA user_version = 1;');
  store.close();
  assert.deepEqual(store.get(existing.id), existing);

  const pgn = `[Event "Rook study"]
[SetUp "1"]
[FEN "${draft.initialFen}"]

{Start here.} 42... Kd7! {Main line.} (42... Kf7 {[%csl Rf7] Try this defence.}) 43. O-O *`;
  assert.throws(() => store.importStudy({ pgn: pgn.replace('Kf7', 'Kf2') }), /Illegal study move/);
  assert.throws(() => store.importStudy({ pgn: pgn + '\n\n1. e4 *' }), /Only one game/);
  assert.equal(store.list().total, 1);
  const study = store.importStudy({ pgn });
  assert.equal(study.title, 'Rook study');
  assert.equal(study.initialFen, draft.initialFen);
  assert.equal(study.humanColor, 'black');
  assert.equal(endgamePgn(study), pgn);
  const corrected = pgn.replace('Try this defence.', 'Try this defence first.');
  const refreshed = store.refreshStudy({ ...target(study), pgn: corrected });
  assert.equal(refreshed.id, study.id);
  assert.equal(refreshed.revision, study.revision + 1);
  assert.equal(endgamePgn(refreshed), corrected);
  assert.throws(() => store.refreshStudy({ ...target(refreshed), pgn: corrected.replace('Kf7', 'Kf8') }), /move tree/);
  assert.deepEqual(study.moves, []);
  const row = store.list().rows.find(row => row.id === study.id);
  assert.equal(row.isStudy, 1);
  assert.equal(row.plyCount, 2);
  assert.notEqual(row.state, 'unfinished');
  assert.equal(store.importStudy({ pgn: pgn.slice(0, -1) }).studyPgn, pgn.slice(0, -2));

  const backupPath = join(dir, 'backup.sqlite3');
  await store.backup(backupPath);
  const backup = new EndgamesStore(backupPath);
  try { assert.deepEqual(backup.get(study.id), refreshed); } finally { backup.close(); }
  assert.throws(() => store.delete(target(refreshed)), /Only personal practice attempts can be deleted/);
  assert.deepEqual(store.get(study.id), refreshed);
});

test('upgrades version 2 and filters saved studies and practice by editable tags before paging', t => {
  const { store } = fixture(t);
  const practice = store.create(draft);
  const study = store.importStudy({ pgn: `[Event "Rook study"]\n[FEN "${draft.initialFen}"]\n\n42... Kd7 *` });
  store.open().exec('DROP TABLE attempt_favourites; DROP TABLE attempt_tags; PRAGMA user_version = 2;');
  store.close();

  assert.deepEqual(store.get(study.id).tags, []);
  assert.deepEqual(store.get(practice.id).tags, ['My play']);
  const tagged = store.setTags({ ...target(study), tags: ['  Искусство  эндшпиля ', 'ИСКУССТВО ЭНДШПИЛЯ'] });
  assert.deepEqual(tagged.tags, ['Искусство эндшпиля']);
  assert.equal(tagged.studyPgn, study.studyPgn);
  const replay = store.create({ ...draft, tags: tagged.tags });
  const firstPage = store.list({ tag: 'ИСКУССТВО ЭНДШПИЛЯ', limit: 1 });
  const secondPage = store.list({ tag: 'Искусство эндшпиля', limit: 1, offset: 1 });
  assert.equal(firstPage.total, 2);
  assert.deepEqual(new Set([...firstPage.rows, ...secondPage.rows].map(row => row.id)), new Set([study.id, replay.id]));
  assert.deepEqual(store.list({ tag: 'my play' }).rows.map(row => row.id).sort(), [practice.id, replay.id].sort());
  assert.throws(() => store.setTags({ ...target(study), tags: [] }), /Reload/);
  store.setTags({ ...target(tagged), tags: [] });
  store.delete(target(replay));
  assert.equal(store.list({ tag: 'Искусство эндшпиля' }).total, 0);
  assert.deepEqual(store.list().tags, ['My play']);
  const secondStudy = store.importStudy({ pgn: study.studyPgn, title: 'bishop study', tags: ['Book'] });
  assert.equal(store.list({ kind: 'study', limit: 1 }).rows[0].id, secondStudy.id);
  assert.equal(store.list({ kind: 'study', limit: 1, offset: 1 }).rows[0].id, study.id);
  assert.equal(store.list({ kind: 'study', tag: 'Book' }).total, 1);
  assert.deepEqual(store.list({ kind: 'study' }).tags, ['Book']);
  assert.deepEqual(store.list({ kind: 'practice' }).rows.map(row => row.id), [practice.id]);
  assert.deepEqual(store.list({ kind: 'practice' }).tags, ['My play']);
});

test('backfills piece tags and combines exact or inclusive piece filters with book tags', t => {
  const { store } = fixture(t);
  const pgn = fen => `[Event "Material"]\n[FEN "${fen}"]\n\n*`;
  const rooks = store.importStudy({ pgn: pgn(draft.initialFen), tags: ['Book'] });
  const mixed = store.importStudy({ pgn: pgn('4k3/8/8/8/8/8/P7/R3K3 w - - 0 1'), tags: ['Book'] });
  store.open().exec("DELETE FROM attempt_tags WHERE key GLOB 'piece:*'");
  assert.deepEqual(store.backfillPieceTags(), { positions: 2, added: 3 });
  assert.deepEqual(store.backfillPieceTags(), { positions: 2, added: 0 });
  assert.equal(store.list({ kind: 'study', tag: 'Book', pieces: ['r'] }).total, 2);
  assert.deepEqual(store.list({ pieces: ['r'], exactPieces: true }).rows.map(row => row.id), [rooks.id]);
  assert.deepEqual(store.list({ pieces: ['p', 'r'] }).rows.map(row => row.id), [mixed.id]);
  assert.equal(store.list({ pieces: ['q', 'r'] }).total, 0);
  store.setTags({ ...target(mixed), tags: ['Other book'] });
  assert.deepEqual(store.list({ tag: 'Other book', pieces: ['p'] }).rows[0].pieceTags, ['Pawns', 'Rooks']);
  assert.deepEqual(store.list().tags, ['Book', 'Other book']);
});

test('upgrades version 3 and filters persisted favourites without changing play revisions', t => {
  const { store } = fixture(t);
  const practice = store.create(draft);
  const study = store.importStudy({ pgn: `[Event "Rook study"]\n[FEN "${draft.initialFen}"]\n\n*`, tags: ['Book'] });
  store.open().exec('DROP TABLE attempt_favourites; PRAGMA user_version = 3;');
  store.close();
  assert.equal(store.get(study.id).favourite, false);
  assert.equal(store.setFavourite({ id: study.id, favourite: true }), true);
  store.setFavourite({ id: practice.id, favourite: true });
  store.close();
  const page = store.list({ favouritesOnly: true, kind: 'study', tag: 'Book', pieces: ['r'] });
  assert.equal(page.total, 1);
  assert.equal(page.rows[0].favourite, true);
  assert.equal(page.rows[0].id, study.id);
  assert.equal(store.get(practice.id).revision, practice.revision);
  store.setFavourite({ id: study.id, favourite: false });
  assert.equal(store.list({ favouritesOnly: true, kind: 'study' }).total, 0);
  store.delete(target(practice));
  assert.equal(store.list({ favouritesOnly: true }).total, 0);
});

test('take back removes the last player move and its reply but keeps the earlier position and markings', t => {
  const { store } = fixture(t);
  const root = store.create(draft);
  const stepBack = saved => store.takeBack({...target(saved), expectedPly: saved.moves.length});
  const engine = { engine: 'maia', rating: 1500 };
  const opening = move(store, root, 'e8d7', 'engine', engine);
  assert.throws(() => stepBack(opening), /no player move/);
  const marked = store.setAnnotations({...target(opening), ply: 1, annotation: { note: 'Keep' }});
  const player = move(store, marked, 'e1g1', 'human');
  const reply = move(store, player, 'd7c6', 'engine', engine);
  const secondPlayer = move(store, reply, 'a1a2', 'human');
  const annotated = store.setAnnotations({...target(secondPlayer), ply: 4, annotation: { note: 'Remove' }});
  assert.throws(() => stepBack(secondPlayer), /Reload/);
  assert.throws(() => store.takeBack({...target(annotated), expectedPly: 3}), /ply changed/);
  const previous = stepBack(annotated);
  assert.deepEqual(previous.moves, reply.moves);
  const rewound = stepBack(previous);
  assert.deepEqual(rewound.moves, marked.moves);
  assert.equal(rewound.tailFen, marked.tailFen);
  assert.deepEqual(rewound.annotations, marked.annotations);
  assert.equal(rewound.revision, previous.revision + 1);
  store.close();
  assert.deepEqual(store.get(root.id), rewound);
  assert.equal(move(store, rewound, 'a1a2', 'human').moves.length, 2);
});

test('bad schema or non-SQLite files are left intact', t => {
  const { path, store } = fixture(t);
  writeFileSync(path, 'not SQLite');
  assert.throws(() => store.open(), /Cannot open/);
  assert.equal(readFileSync(path, 'utf8'), 'not SQLite');
  writeFileSync(path, '');
  assert.throws(() => store.open(), /Unsupported/);
  assert.equal(readFileSync(path).length, 0);
});

test('rejects damaged actor history and inconsistent saved outcomes', t => {
  const { store } = fixture(t);
  const root = store.create(draft);
  const saved = move(store, root, 'e8d7', 'engine', {engine: 'maia', rating: 1500});
  const database = store.open();
  database.prepare("UPDATE attempt_moves SET actor='human' WHERE attemptId=?").run(saved.id);
  assert.throws(() => store.get(saved.id), /history is damaged/);
  database.prepare("UPDATE attempt_moves SET actor='engine' WHERE attemptId=?").run(saved.id);
  database.prepare("UPDATE attempts SET result='1-0' WHERE id=?").run(saved.id);
  assert.throws(() => store.get(saved.id), /history is damaged/);
});
