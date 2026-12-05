import Database from 'better-sqlite3';
import { existsSync, linkSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { normalizeMove } from 'chessops/chess';
import { makeUci } from 'chessops/util';
import { INITIAL_FEN } from 'chessops/fen';
import { replayPosition } from '../../src/analysis.mjs';
import { reviewPgn } from '../../src/pgn.mjs';
import { appendEndgameMove, validateEndgameFen } from '../../src/endgame-position.mjs';
import { countPieceGamePosition, pieceGameOutcomeAt, pieceGameOutcome } from '../../src/piece-game.mjs';
import { annotation, integer, MAX_PLIES, opponent, requestFields, titleText } from './validation.mjs';
import { tags as normalizeTags, validatePgn } from '../personal-studies/validation.mjs';
import { pieceTags, pieceTypes } from './pieces.mjs';

const APPLICATION_ID = 0x454e4447;
export const ENDGAMES_SCHEMA_VERSION = 4;
const myPlay = 'My play';
const myPlayTag = normalizeTags([myPlay])[0];
function endgameTags(value, practice = false) {
  // Keep the automatic tag outside the limit on custom tags.
  if (value !== undefined && (!Array.isArray(value) || value.length > 65)) throw Error('Invalid Endgames tags.');
  const labels = value ?? [];
  const custom = labels.filter(label => typeof label !== 'string' ||
    label.trim().replace(/\s+/g, ' ').toLowerCase() !== myPlayTag.key);
  const tags = normalizeTags(custom);
  if (tags.some(({ key }) => key.startsWith('piece:'))) throw Error('Tags starting with "piece:" are reserved for piece types.');
  if (practice || custom.length !== labels.length) tags.push(myPlayTag);
  return tags;
}
const tagSchema = `
  CREATE TABLE attempt_tags (
    attemptId TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    key TEXT NOT NULL, label TEXT NOT NULL, PRIMARY KEY (attemptId, key)
  ) STRICT;
  CREATE INDEX attempt_tags_key ON attempt_tags(key, attemptId);
`;
const favouriteSchema = `
  CREATE TABLE attempt_favourites (
    attemptId TEXT PRIMARY KEY REFERENCES attempts(id) ON DELETE CASCADE
  ) STRICT;
`;
const studySchema = `
  CREATE TABLE attempt_studies (
    attemptId TEXT PRIMARY KEY REFERENCES attempts(id) ON DELETE CASCADE,
    pgn TEXT NOT NULL, plyCount INTEGER NOT NULL CHECK (plyCount >= 0)
  ) STRICT;
`;
const schema = `
  CREATE TABLE attempts (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, initialFen TEXT NOT NULL,
    humanColor TEXT NOT NULL CHECK (humanColor IN ('white', 'black')),
    engine TEXT NOT NULL CHECK (engine IN ('stockfish', 'maia')), rating INTEGER,
    revision INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('unfinished', 'finished', 'abandoned')),
    result TEXT NOT NULL CHECK (result IN ('*', '1-0', '0-1', '1/2-1/2')), reason TEXT
  ) STRICT;
  CREATE INDEX attempts_updated ON attempts(updatedAt DESC, id);
  CREATE TABLE attempt_moves (
    attemptId TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    ply INTEGER NOT NULL CHECK (ply > 0), uci TEXT NOT NULL,
    actor TEXT NOT NULL CHECK (actor IN ('human', 'engine')),
    engine TEXT, rating INTEGER, createdAt TEXT NOT NULL, PRIMARY KEY (attemptId, ply)
  ) STRICT;
  CREATE TABLE attempt_annotations (
    attemptId TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    ply INTEGER NOT NULL CHECK (ply >= 0), value TEXT NOT NULL, PRIMARY KEY (attemptId, ply)
  ) STRICT;
`;
const versionFields = ['id', 'expectedRevision'];
const now = () => new Date().toISOString();
const identifier = id => {
  if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw Error('Invalid attempt ID.');
  return id;
};

function verify(db, check, allowPrevious = false) {
  const version = db.pragma('user_version', { simple: true });
  if (db.pragma('application_id', { simple: true }) !== APPLICATION_ID ||
      (version !== ENDGAMES_SCHEMA_VERSION && !(allowPrevious && version >= 1 && version < ENDGAMES_SCHEMA_VERSION)))
    throw Error('Unsupported Endgames database. Use a compatible app or restore a verified backup.');
  if (db.pragma(check, { simple: true }) !== 'ok' || db.pragma('foreign_key_check').length)
    throw Error('Endgames database is damaged. Restore a verified backup.');
  db.prepare('SELECT initialFen, revision FROM attempts LIMIT 0').all();
  db.prepare('SELECT attemptId, ply, uci FROM attempt_moves LIMIT 0').all();
  db.prepare('SELECT attemptId, ply, value FROM attempt_annotations LIMIT 0').all();
  if (version >= 2) db.prepare('SELECT attemptId, pgn, plyCount FROM attempt_studies LIMIT 0').all();
  if (version >= 3) db.prepare('SELECT attemptId, key, label FROM attempt_tags LIMIT 0').all();
  if (version >= 4) db.prepare('SELECT attemptId FROM attempt_favourites LIMIT 0').all();
}

function studyScore(source) {
  const game = validatePgn(source, { allowFen: true, allowMissingResult: true, allowNullMoves: true });
  const root = validateEndgameFen(game.headers.get('FEN') ?? INITIAL_FEN);
  if (root.kind !== 'valid') throw Error(root.error);
  const pgn = source.replace(/^\uFEFF/, '').trim();
  // Use the review parser before writing so an undisplayable score never reaches the list.
  const review = reviewPgn(pgn, true, { allowNullMoves: true });
  return { root, pgn, event: game.headers.get('Event')?.trim(), plyCount: [...game.moves.mainline()].length, review };
}

function studyMoves(review) {
  return JSON.stringify(review.tokens.filter(token => token.type === 'move')
    .map(({ path, san, nags, ply, depth }) => [path, san, nags, ply, depth]));
}

export class EndgamesStore {
  constructor(path) { this.path = path; this.db = null; }

  open() {
    if (this.db) return this.db;
    let db;
    try {
      const existing = existsSync(this.path);
      if (existing) {
        db = new Database(this.path, { readonly: true, fileMustExist: true });
        verify(db, 'quick_check', true);
        db.close();
        db = null;
      }
      db = new Database(this.path);
      db.pragma('foreign_keys = ON');
      if (db.pragma('user_version', { simple: true }) < ENDGAMES_SCHEMA_VERSION) db.transaction(() => {
        // Recheck after acquiring the write lock in case another connection migrated first.
        const version = db.pragma('user_version', { simple: true });
        if (version === ENDGAMES_SCHEMA_VERSION) return;
        if (!existing && version === 0) {
          db.exec(schema);
          db.pragma('application_id = ' + APPLICATION_ID);
        }
        if (version < 2) db.exec(studySchema);
        if (version < 3) {
          db.exec(tagSchema);
          db.prepare(`INSERT INTO attempt_tags (attemptId, key, label)
            SELECT id, ?, ? FROM attempts WHERE NOT EXISTS (SELECT 1 FROM attempt_studies WHERE attemptId = id)
          `).run(myPlayTag.key, myPlayTag.label);
        }
        db.exec(favouriteSchema);
        db.pragma('user_version = ' + ENDGAMES_SCHEMA_VERSION);
      }).immediate();
      db.pragma('journal_mode = WAL');
      this.db = db;
      return db;
    } catch (error) {
      db?.close();
      if (/Endgames database/.test(error.message)) throw error;
      throw Error('Cannot open Endgames storage. Check disk permissions or restore a verified backup.', { cause: error });
    }
  }

  close() { this.db?.close(); this.db = null; }

  async backup(destination) {
    const db = this.open();
    const temporary = destination + '.' + randomUUID() + '.partial';
    writeFileSync(temporary, '', { flag: 'wx' });
    try {
      await db.backup(temporary);
      const backup = new Database(temporary, { readonly: true, fileMustExist: true });
      try { verify(backup, 'integrity_check'); } finally { backup.close(); }
      linkSync(temporary, destination);
    } finally { unlinkSync(temporary); }
  }

  list(input = {}) {
    requestFields(input, ['offset', 'limit', 'tag', 'kind', 'pieces', 'exactPieces', 'favouritesOnly']);
    const limit = integer(input.limit ?? 30, 'page size', 1, 100);
    const offset = integer(input.offset ?? 0, 'page offset', 0, 1_000_000);
    const tag = input.tag === undefined ? null : normalizeTags([input.tag])[0].key;
    const kind = input.kind ?? 'all';
    if (!['all', 'practice', 'study'].includes(kind)) throw Error('Invalid Endgames record type.');
    const { pieces = [], exactPieces = false, favouritesOnly = false } = input;
    if (typeof favouritesOnly !== 'boolean') throw Error('Invalid Endgames favourites filter.');
    if (!Array.isArray(pieces) || pieces.length > pieceTypes.length ||
        pieces.some(value => !pieceTypes.some(({ symbol }) => symbol === value)) || typeof exactPieces !== 'boolean')
      throw Error('Invalid Endgames piece filter.');
    const keys = [...new Set(pieces)].map(piece => 'piece:' + piece);
    const matchPieces = keys.length && `a.id IN (SELECT attemptId FROM attempt_tags
      WHERE key IN (${keys.map(() => '?').join(', ')}) GROUP BY attemptId HAVING count(*) = ?)`;
    const matchExact = keys.length && exactPieces &&
      "(SELECT count(*) FROM attempt_tags WHERE attemptId = a.id AND key GLOB 'piece:*') = ?";
    const kindFilter = kind === 'all' ? '' : kind === 'study' ? 's.attemptId IS NOT NULL' : 's.attemptId IS NULL';
    const conditions = [
      kindFilter,
      tag === null ? '' : "a.id IN (SELECT attemptId FROM attempt_tags WHERE key = ? AND key NOT GLOB 'piece:*')",
      matchPieces,
      matchExact,
      favouritesOnly && 'a.id IN (SELECT attemptId FROM attempt_favourites)',
    ].filter(Boolean);
    const filter = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const params = tag === null ? [] : [tag];
    if (matchPieces) params.push(...keys, keys.length);
    if (matchExact) params.push(keys.length);
    const db = this.open();
    return db.transaction(() => {
      const rows = db.prepare(`
        SELECT a.*, (s.attemptId IS NOT NULL) AS isStudy,
          EXISTS (SELECT 1 FROM attempt_favourites WHERE attemptId=a.id) AS favourite,
          coalesce(s.plyCount, (SELECT count(*) FROM attempt_moves WHERE attemptId=a.id)) AS plyCount,
          coalesce((SELECT createdAt FROM attempt_moves WHERE attemptId=a.id ORDER BY ply DESC LIMIT 1), a.createdAt) AS lastPlayedAt,
          (SELECT engine FROM attempt_moves WHERE attemptId=a.id AND actor='engine' ORDER BY ply DESC LIMIT 1) AS lastEngine,
          (SELECT rating FROM attempt_moves WHERE attemptId=a.id AND actor='engine' ORDER BY ply DESC LIMIT 1) AS lastRating,
          (SELECT json_group_array(label ORDER BY key) FROM attempt_tags WHERE attemptId=a.id AND key NOT GLOB 'piece:*') AS tags,
          (SELECT json_group_array(label ORDER BY key) FROM attempt_tags WHERE attemptId=a.id AND key GLOB 'piece:*') AS pieceTags
        FROM attempts a LEFT JOIN attempt_studies s ON s.attemptId=a.id
        ${filter}
        ORDER BY isStudy, CASE WHEN s.attemptId IS NULL THEN a.updatedAt END DESC,
          CASE WHEN s.attemptId IS NOT NULL THEN a.title END COLLATE NOCASE, a.id
        LIMIT ? OFFSET ?
      `).all(...params, limit, offset).map(row => ({
        ...row, favourite: Boolean(row.favourite), tags: JSON.parse(row.tags), pieceTags: JSON.parse(row.pieceTags),
      }));
      const tags = db.prepare(`
        SELECT min(t.label) FROM attempt_tags t LEFT JOIN attempt_studies s ON s.attemptId = t.attemptId
        WHERE t.key NOT GLOB 'piece:*' ${kindFilter ? 'AND ' + kindFilter : ''} GROUP BY t.key ORDER BY t.key
      `).pluck().all();
      const total = db.prepare(`
        SELECT count(*) AS count FROM attempts a LEFT JOIN attempt_studies s ON s.attemptId = a.id ${filter}
      `).get(...params).count;
      return { rows, offset, limit, total, tags };
    })();
  }

  get(id) {
    const db = this.open();
    return db.transaction(() => this.readAttempt(db, id))();
  }

  readAttempt(db, id) {
    const row = db.prepare('SELECT * FROM attempts WHERE id = ?').get(identifier(id));
    if (!row) throw Error('Attempt not found. Refresh the list.');
    const moves = db.prepare(`SELECT ply, uci, actor, engine, rating, createdAt
      FROM attempt_moves WHERE attemptId = ? ORDER BY ply LIMIT ?`).all(id, MAX_PLIES + 1);
    const annotations = Object.fromEntries(db.prepare(`SELECT ply, value FROM attempt_annotations
      WHERE attemptId = ? ORDER BY ply`).all(id).map(({ ply, value }) => [ply, annotation(JSON.parse(value), ply)]));
    const root = validateEndgameFen(row.initialFen);
    if (root.kind !== 'valid' || root.fen !== row.initialFen || moves.length > MAX_PLIES ||
        moves.some((move, i) => move.ply !== i + 1) || Object.keys(annotations).some(ply => Number(ply) > moves.length))
      throw Error('Endgames attempt history is damaged.');
    const damaged = () => Error('Endgames attempt history is damaged. Restore a verified backup.');
    const occurrences = new Map();
    const outcomeAt = position => pieceGameOutcomeAt(position, countPieceGamePosition(position, occurrences));
    let current;
    try {
      current = replayPosition(row.initialFen, moves.map(move => move.uci), (position, move, index) => {
        const { actor, uci, engine, rating } = moves[index];
        if (outcomeAt(position).result !== '*' || uci !== makeUci(normalizeMove(position, move)) ||
            actor !== (position.turn === row.humanColor ? 'human' : 'engine')) throw damaged();
        if (actor === 'engine') opponent(engine, rating);
        else if (engine !== null || rating !== null) throw damaged();
      });
      opponent(row.engine, row.rating);
    } catch { throw damaged(); }
    const terminal = outcomeAt(current.position);
    const resigned = row.result === (row.humanColor === 'white' ? '0-1' : '1-0') && row.reason === 'resignation';
    const claimed = row.result === '1/2-1/2' && terminal.claim && row.reason === terminal.claim && current.turn === row.humanColor;
    const consistent = terminal.result !== '*' ? row.state === 'finished' && row.result === terminal.result && row.reason === terminal.reason
      : row.state === 'finished' ? resigned || claimed
      : row.result === '*' && row.reason === (row.state === 'unfinished' ? null : 'practice ended');
    if (!consistent) throw damaged();
    const study = db.prepare('SELECT pgn FROM attempt_studies WHERE attemptId = ?').get(id);
    const tags = db.prepare("SELECT label FROM attempt_tags WHERE attemptId = ? AND key NOT GLOB 'piece:*' ORDER BY key").pluck().all(id);
    const favourite = Boolean(db.prepare('SELECT 1 FROM attempt_favourites WHERE attemptId = ?').get(id));
    return { ...row, moves, annotations, tags, favourite, sans: current.sans, tailFen: moves.length ? current.fen : row.initialFen,
      ...(study ? { studyPgn: study.pgn } : {}) };
  }

  create(input) {
    requestFields(input, ['title', 'initialFen', 'humanColor', 'engine', 'rating', 'annotation', 'tags']);
    return this.insert(input);
  }

  importStudy(input) {
    requestFields(input, ['pgn', 'title', 'tags']);
    if (input.title !== undefined && typeof input.title !== 'string') throw Error('Enter a title on one line.');
    const { root, pgn, plyCount, event } = studyScore(input.pgn);
    const title = input.title?.trim() || (event && event !== '?' ? event.replace(/\s+/g, ' ').slice(0, 120) : 'Imported endgame');
    return this.insert({ title, initialFen: root.fen, humanColor: root.current.turn, engine: 'stockfish', rating: null, tags: input.tags },
      { pgn, plyCount });
  }

  refreshStudy(input) {
    return this.mutate(input, ['pgn'], (db, attempt) => {
      if (!attempt.studyPgn) throw Error('Only imported studies can be refreshed.');
      const { root, pgn, plyCount, review } = studyScore(input.pgn);
      const previous = reviewPgn(attempt.studyPgn, true, { allowNullMoves: true });
      if (root.fen !== attempt.initialFen || JSON.stringify(previous.headers) !== JSON.stringify(review.headers)
          || studyMoves(previous) !== studyMoves(review)) throw Error('The refreshed score changes the source headers or move tree.');
      db.prepare('UPDATE attempt_studies SET pgn = ?, plyCount = ? WHERE attemptId = ?').run(pgn, plyCount, attempt.id);
    });
  }

  insert(input, study) {
    const root = validateEndgameFen(input.initialFen);
    if (root.kind !== 'valid') throw Error(root.error);
    const title = titleText(input.title);
    const { humanColor } = input;
    if (!['white', 'black'].includes(humanColor)) throw Error('Choose White or Black for the player.');
    const { engine, rating } = opponent(input.engine, input.rating);
    const rootAnnotation = annotation(input.annotation ?? {}, 0);
    const tags = endgameTags(input.tags, !study);
    const { result, reason } = root.outcome;
    const state = result !== '*' ? 'finished' : study ? 'abandoned' : 'unfinished';
    const db = this.open(), id = randomUUID(), date = now();
    return db.transaction(() => {
      db.prepare(`INSERT INTO attempts (id,title,initialFen,humanColor,engine,rating,createdAt,updatedAt,state,result,reason)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, title, root.fen, humanColor, engine, rating, date, date, state, result,
        state === 'abandoned' ? 'practice ended' : reason);
      if (study) db.prepare('INSERT INTO attempt_studies VALUES (?,?,?)').run(id, study.pgn, study.plyCount);
      this.putTags(db, id, tags);
      this.putPieceTags(db.prepare('INSERT OR IGNORE INTO attempt_tags VALUES (?, ?, ?)'), id, root.fen);
      if (rootAnnotation.shapes.length || rootAnnotation.note) this.putAnnotation(db, id, 0, rootAnnotation);
      return this.readAttempt(db, id);
    }).immediate();
  }

  putTags(db, id, tags) {
    const insert = db.prepare('INSERT INTO attempt_tags (attemptId, key, label) VALUES (?, ?, ?)');
    for (const { key, label } of tags) insert.run(id, key, label);
  }

  putPieceTags(insert, id, fen) {
    let added = 0;
    for (const { key, label } of pieceTags(fen)) added += insert.run(id, key, label).changes;
    return added;
  }

  backfillPieceTags() {
    const db = this.open();
    return db.transaction(() => {
      const insert = db.prepare('INSERT OR IGNORE INTO attempt_tags VALUES (?, ?, ?)');
      let positions = 0, added = 0;
      for (const { id, initialFen } of db.prepare('SELECT id, initialFen FROM attempts').all()) {
        added += this.putPieceTags(insert, id, initialFen);
        positions++;
      }
      return { positions, added };
    }).immediate();
  }

  setTags(input) {
    return this.mutate(input, ['tags'], (db, { id }) => {
      if (input.tags === undefined) throw Error('Supply the updated tags.');
      const tags = endgameTags(input.tags);
      db.prepare("DELETE FROM attempt_tags WHERE attemptId = ? AND key NOT GLOB 'piece:*'").run(id);
      this.putTags(db, id, tags);
    });
  }

  setFavourite(input) {
    requestFields(input, ['id', 'favourite']);
    const id = identifier(input.id);
    if (typeof input.favourite !== 'boolean') throw Error('Invalid Endgames favourite value.');
    const db = this.open();
    return db.transaction(() => {
      if (!db.prepare('SELECT 1 FROM attempts WHERE id = ?').get(id)) throw Error('Attempt not found. Refresh the list.');
      const sql = input.favourite ? 'INSERT OR IGNORE INTO attempt_favourites VALUES (?)'
        : 'DELETE FROM attempt_favourites WHERE attemptId = ?';
      db.prepare(sql).run(id);
      return input.favourite;
    }).immediate();
  }

  mutate(input, fields, change) {
    requestFields(input, [...versionFields, ...fields]);
    const { id } = input;
    const revision = integer(input.expectedRevision, 'revision', 1);
    const db = this.open();
    return db.transaction(() => {
      const attempt = this.readAttempt(db, id);
      if (attempt.revision !== revision) throw Error('Attempt changed. Reload the saved attempt before retrying.');
      if (change(db, attempt) === 'deleted') return true;
      db.prepare('UPDATE attempts SET revision = revision + 1, updatedAt = ? WHERE id = ?').run(now(), id);
      return this.readAttempt(db, id);
    }).immediate();
  }

  appendMove(input) {
    return this.mutate(input, ['expectedPly', 'uci', 'actor', 'engine', 'rating'], (db, attempt) => {
      if (attempt.state !== 'unfinished') throw Error('This attempt has ended.');
      const { id, initialFen, moves, humanColor } = attempt;
      if (integer(input.expectedPly, 'ply', 0, MAX_PLIES - 1) !== moves.length) throw Error('Attempt ply changed. Reload before retrying.');
      const current = replayPosition(initialFen, moves.map(move => move.uci));
      const actor = current.turn === humanColor ? 'human' : 'engine';
      if (input.actor !== actor) throw Error('Wrong side to move.');
      let engine = null, rating = null;
      if (actor === 'engine') {
        ({ engine, rating } = opponent(input.engine, input.rating));
        if (engine !== attempt.engine || rating !== attempt.rating) throw Error('Opponent changed. Request a new move.');
      } else if (input.engine != null || input.rating != null) throw Error('A human move cannot have engine metadata.');
      const next = appendEndgameMove(current, input.uci);
      db.prepare('INSERT INTO attempt_moves VALUES (?,?,?,?,?,?,?)').run(id, next.moves.length, next.moves.at(-1), actor, engine, rating, now());
      const { result, reason } = pieceGameOutcome(next);
      if (result !== '*') db.prepare("UPDATE attempts SET state = 'finished', result = ?, reason = ? WHERE id = ?").run(result, reason, id);
    });
  }

  takeBack(input) {
    return this.mutate(input, ['expectedPly'], (db, { id, moves }) => {
      if (integer(input.expectedPly, 'ply', 0, MAX_PLIES) !== moves.length) throw Error('Attempt ply changed. Reload before retrying.');
      const remaining = moves.findLastIndex(move => move.actor === 'human');
      if (remaining < 0) throw Error('There is no player move to take back.');
      db.prepare('DELETE FROM attempt_annotations WHERE attemptId = ? AND ply > ?').run(id, remaining);
      db.prepare('DELETE FROM attempt_moves WHERE attemptId = ? AND ply > ?').run(id, remaining);
      db.prepare("UPDATE attempts SET state = 'unfinished', result = '*', reason = NULL WHERE id = ?").run(id);
    });
  }

  setOpponent(input) {
    return this.mutate(input, ['engine', 'rating'], (db, attempt) => {
      if (attempt.state !== 'unfinished') throw Error('This attempt has ended.');
      const { engine, rating } = opponent(input.engine, input.rating);
      db.prepare('UPDATE attempts SET engine = ?, rating = ? WHERE id = ?').run(engine, rating, attempt.id);
    });
  }

  putAnnotation(db, id, ply, value) {
    if (!value.note && !value.nags.length && !value.shapes.length) {
      db.prepare('DELETE FROM attempt_annotations WHERE attemptId = ? AND ply = ?').run(id, ply);
    } else {
      db.prepare(`INSERT INTO attempt_annotations VALUES (?,?,?)
        ON CONFLICT(attemptId, ply) DO UPDATE SET value = excluded.value`).run(id, ply, JSON.stringify(value));
    }
  }

  setAnnotations(input) {
    return this.mutate(input, ['ply', 'annotation'], (db, attempt) => {
      if (attempt.studyPgn) throw Error('Imported annotations are part of the study score.');
      const ply = integer(input.ply, 'annotation ply', 0, attempt.moves.length);
      this.putAnnotation(db, attempt.id, ply, annotation(input.annotation, ply));
    });
  }

  finish(input) {
    return this.mutate(input, ['reason'], (db, attempt) => {
      if (attempt.state !== 'unfinished') throw Error('This attempt has ended.');
      let state = 'finished', result, reason;
      switch (input.reason) {
        case 'claim': {
          const current = replayPosition(attempt.initialFen, attempt.moves.map(move => move.uci));
          ({ claim: reason } = pieceGameOutcome(current));
          if (current.turn !== attempt.humanColor || !reason) throw Error('A draw cannot be claimed at this position.');
          result = '1/2-1/2';
          break;
        }
        case 'resign':
          reason = 'resignation';
          result = attempt.humanColor === 'white' ? '0-1' : '1-0';
          break;
        case 'abandon':
          state = 'abandoned';
          reason = 'practice ended';
          result = '*';
          break;
        default: throw Error('Choose claim, resign or end practice.');
      }
      db.prepare('UPDATE attempts SET state = ?, result = ?, reason = ? WHERE id = ?').run(state, result, reason, attempt.id);
    });
  }

  delete(input) {
    return this.mutate(input, [], (db, attempt) => {
      if (attempt.studyPgn !== undefined) throw Error('Only personal practice attempts can be deleted.');
      db.prepare('DELETE FROM attempts WHERE id = ?').run(attempt.id);
      return 'deleted';
    });
  }
}
