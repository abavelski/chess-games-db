import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { EndgamesStore } from '../lib/endgames/storage.mjs';

if (process.argv.length !== 3 || !existsSync(process.argv[2])) {
  console.error('Usage: node scripts/run-archive-tool.mjs scripts/tag-endgame-pieces.mjs PATH_TO_ENDGAMES_SQLITE3');
  process.exitCode = 1;
} else {
  const store = new EndgamesStore(resolve(process.argv[2]));
  try {
    console.log(JSON.stringify({ database: store.path, ...store.backfillPieceTags() }, null, 2));
  } finally {
    store.close();
  }
}
