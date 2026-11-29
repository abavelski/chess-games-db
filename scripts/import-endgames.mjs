import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { EndgamesStore } from '../lib/endgames/storage.mjs';
import { decodePgn } from '../lib/game-policy.mjs';
import { extractToStage, headers as pgnHeaders } from '../lib/import/extraction.mjs';

const help = `Import an annotated ChessBase book into Endgames.
Usage: npm run import:endgames -- --input BOOK.cbv --target endgames.sqlite3

--input     A .cbv or .cbh file. Prepare the existing ChessBase tools with setup.py first.
--target    The Endgames SQLite file used by the desktop app.
--title     Book name shown in each study title. Defaults to the source filename.
--charset   ChessBase text encoding (default windows-1251).
--refresh   Replace the PGNs in place for the same complete book and title.
`;

const bookLabel = book => book.replace(/[\x00-\x20]+/g, ' ').trim().slice(0, 72).trimEnd();
function studyTitle(book, key, headers) {
  const names = [headers.White, headers.Black].filter(value => value && value !== '?');
  const description = names.length ? names.join(' – ') : (headers.Event !== '?' ? headers.Event : '');
  return [bookLabel(book), '#' + key, description].filter(Boolean).join(' · ').replace(/[\x00-\x20]+/g, ' ').trim().slice(0, 120);
}

const scoreKey = pgn => createHash('sha256').update(pgn.replace(/^\uFEFF/, '').trim()).digest('hex');

async function run(values, signal) {
  if (!values.target || !values.input) throw Error('Supply both --input and --target.');
  const input = resolve(values.input);
  const format = extname(input).toLowerCase();
  if (!['.cbv', '.cbh'].includes(format)) throw Error('The input must be a .cbv or .cbh file.');
  const book = values.title ?? basename(input, extname(input));
  if (!bookLabel(book)) throw Error('Enter a book title.');
  const target = resolve(values.target);
  const scratch = await mkdtemp(join(tmpdir(), 'endgame-import-'));
  const stagePath = join(scratch, 'records.sqlite3');
  let stage;
  const store = new EndgamesStore(target);
  try {
    const extraction = await extractToStage({ path: input, format }, { includePositions: true, charset: values.charset }, stagePath, signal);
    const { summary, recovery } = extraction;
    if (summary.coverage !== 'full' || !summary.exported) throw Error('Expected a complete ChessBase export with at least one position or game.');
    stage = new Database(stagePath, { readonly: true, fileMustExist: true });
    const excluded = stage.prepare(`SELECT json_extract(data,'$.reason') AS reason, count(*) AS records
      FROM diagnostics GROUP BY reason`).all();
    if (excluded.some(row => row.reason !== 'guiding-text')) throw Error('The export skipped positions or games: ' + JSON.stringify(excluded));
    const records = stage.prepare('SELECT * FROM records ORDER BY sequence').all().map(row => {
      const { headers } = JSON.parse(row.metadata);
      const pgn = decodePgn(row);
      return { key: row.key, title: studyTitle(book, row.key, headers), pgn, hash: scoreKey(pgn) };
    });

    const db = store.open();
    const result = db.transaction(() => {
      const savedHashes = new Set();
      const existing = new Map();
      const prefix = bookLabel(book) + ' · #';
      for (const row of db.prepare('SELECT id, title, revision, pgn FROM attempt_studies JOIN attempts ON id = attemptId').iterate()) {
        if (!values.refresh) savedHashes.add(scoreKey(row.pgn));
        else if (row.title.startsWith(prefix)) {
          const id = pgnHeaders(row.pgn).ChessBaseRecordId;
          if (!id || !(row.title.startsWith(prefix + id + ' · ') || row.title === prefix + id)) continue;
          if (existing.has(id)) throw Error('More than one saved study matches ChessBase record #' + id);
          existing.set(id, { ...row, hash: scoreKey(row.pgn) });
        }
      }
      if (values.refresh && (existing.size !== records.length || records.some(record => !existing.has(record.key)))) {
        throw Error('The selected book and title do not match a complete, previously imported set.');
      }
      const errors = [];
      let imported = 0, refreshed = 0, alreadyPresent = 0;
      for (const record of records) {
        signal.throwIfAborted();
        const previous = existing.get(record.key);
        if (previous?.hash === record.hash || savedHashes.has(record.hash)) {
          alreadyPresent++;
          continue;
        }
        try {
          const study = previous
            ? store.refreshStudy({ id: previous.id, expectedRevision: previous.revision, pgn: record.pgn })
            : store.importStudy({ title: record.title, pgn: record.pgn });
          if (scoreKey(study.studyPgn) !== record.hash) throw Error('Saved score checksum differs from the extracted score.');
          savedHashes.add(record.hash);
          if (previous) refreshed++;
          else imported++;
        } catch (error) { errors.push('#' + record.key + ' ' + error.message); }
      }
      if (errors.length) throw Error(`Could not import ${errors.length} ChessBase records. The batch was rolled back.\n` + errors.join('\n'));
      return { imported, refreshed, alreadyPresent, totalStudies: db.prepare('SELECT count(*) AS count FROM attempt_studies').get().count };
    }).immediate();
    return { target, ...result, scanned: summary.scanned, extracted: summary.exported, excluded, recovery };
  } finally {
    stage?.close();
    store.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}

const abort = new AbortController();
const interrupt = () => abort.abort(Error('Endgame import cancelled.'));
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);
try {
  const { values } = parseArgs({ options: {
    input: { type: 'string' }, target: { type: 'string' },
    title: { type: 'string' }, charset: { type: 'string' }, refresh: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) console.log(help);
  else console.log(JSON.stringify(await run(values, abort.signal), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  process.off('SIGINT', interrupt);
  process.off('SIGTERM', interrupt);
}
