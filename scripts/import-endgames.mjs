import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { EndgamesStore } from '../lib/endgames/storage.mjs';
import { decodePgn } from '../lib/game-policy.mjs';
import { extractToStage, headers as pgnHeaders } from '../lib/import/extraction.mjs';

const help = `Import annotated studies into Endgames.
Usage: npm run import:endgames -- --input SOURCE --target endgames.sqlite3

--input     A PGN file, a folder of one-position PGNs, or a .cbv or .cbh book.
--target    The Endgames SQLite file used by the desktop app.
--title     Book name used in study titles and as a tag. Defaults to the input name.
--charset   Text encoding (UTF-8 for PGN, windows-1251 for ChessBase by default).
--refresh   Replace the PGNs in place for the same complete ChessBase book and title.
`;

const bookLabel = book => book.replace(/[\x00-\x20]+/g, ' ').trim().slice(0, 72).trimEnd();
function studyTitle(book, key, headers) {
  const names = [headers.White, headers.Black].filter(value => value && value !== '?');
  const description = names.length ? names.join(' – ') : (headers.Event !== '?' ? headers.Event : '');
  return [bookLabel(book), '#' + key, description].filter(Boolean).join(' · ').replace(/[\x00-\x20]+/g, ' ').trim().slice(0, 120);
}

const scoreKey = pgn => createHash('sha256').update(pgn.replace(/^\uFEFF/, '').trim()).digest('hex');

async function chessBaseRecords(input, format, values, signal) {
  const scratch = await mkdtemp(join(tmpdir(), 'endgame-import-'));
  const stagePath = join(scratch, 'records.sqlite3');
  let stage;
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
      return { key: row.key, headers, pgn: decodePgn(row) };
    });
    return { records, scanned: summary.scanned, extracted: summary.exported, excluded, recovery };
  } finally {
    stage?.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function pgnRecords(input, isDirectory, values, signal) {
  const files = isDirectory
    ? (await readdir(input, { withFileTypes: true }))
      .filter(entry => entry.isFile() && extname(entry.name).toLowerCase() === '.pgn')
      .map(entry => join(input, entry.name)).sort()
    : [input];
  if (!files.length) throw Error('No PGN files found.');
  const decoder = new TextDecoder(values.charset ?? 'utf-8', { fatal: true });
  const records = [];
  for (const [index, path] of files.entries()) {
    signal.throwIfAborted();
    try {
      const pgn = decoder.decode(await readFile(path));
      const headers = pgnHeaders(pgn);
      records.push({ key: index + 1, pgn, headers, filename: basename(path) });
    } catch (error) {
      throw Error(`${basename(path)}: ${error.message}`, { cause: error });
    }
  }
  return { records, scanned: files.length, extracted: files.length, excluded: [] };
}

async function run(values, signal) {
  if (!values.target || !values.input) throw Error('Supply both --input and --target.');
  const input = resolve(values.input);
  const isDirectory = (await stat(input)).isDirectory();
  const format = isDirectory ? '.pgn' : extname(input).toLowerCase();
  if (!['.pgn', '.cbv', '.cbh'].includes(format)) throw Error('Supply a PGN file or folder, or a .cbv or .cbh file.');
  if (format === '.pgn' && values.refresh) throw Error('--refresh requires a ChessBase book.');
  const book = values.title ?? basename(input, isDirectory ? '' : extname(input));
  if (!bookLabel(book)) throw Error('Enter a book title.');
  const tag = bookLabel(book).slice(0, 64).trimEnd();
  const { records, ...summary } = format === '.pgn'
    ? await pgnRecords(input, isDirectory, values, signal)
    : await chessBaseRecords(input, format, values, signal);
  const target = resolve(values.target);
  const store = new EndgamesStore(target);
  try {
    const db = store.open();
    const result = db.transaction(() => {
      const savedHashes = new Map();
      const existing = new Map();
      const prefix = bookLabel(book) + ' · #';
      for (const row of db.prepare('SELECT id, title, revision, pgn FROM attempt_studies JOIN attempts ON id = attemptId').iterate()) {
        if (!values.refresh) savedHashes.set(scoreKey(row.pgn), row.id);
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
        const hash = scoreKey(record.pgn);
        const duplicateId = previous?.hash === hash ? previous.id : savedHashes.get(hash);
        try {
          const study = duplicateId ? store.get(duplicateId) : previous
            ? store.refreshStudy({ id: previous.id, expectedRevision: previous.revision, pgn: record.pgn })
            : store.importStudy({ title: studyTitle(book, record.key, record.headers), pgn: record.pgn, tags: [tag] });
          if (scoreKey(study.studyPgn) !== hash) throw Error('Saved score checksum differs from the extracted score.');
          if (!study.tags.some(label => label.toLowerCase() === tag.toLowerCase())) {
            store.setTags({ id: study.id, expectedRevision: study.revision, tags: [...study.tags, tag] });
          }
          if (!values.refresh) savedHashes.set(hash, study.id);
          if (duplicateId) alreadyPresent++;
          else if (previous) refreshed++;
          else imported++;
        } catch (error) { errors.push((record.filename ?? '#' + record.key) + ' ' + error.message); }
      }
      if (errors.length) throw Error(`Could not import ${errors.length} records. The batch was rolled back.\n` + errors.join('\n'));
      return { imported, refreshed, alreadyPresent, totalStudies: db.prepare('SELECT count(*) AS count FROM attempt_studies').get().count };
    }).immediate();
    return { target, ...result, ...summary };
  } finally {
    store.close();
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
