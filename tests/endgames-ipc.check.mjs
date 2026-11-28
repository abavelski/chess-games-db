import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerEndgames } from '../electron/endgames.mjs';

test('Endgames IPC is lazy, authorized and exports only saved histories', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'endgames-ipc-'));
  const handlers = new Map();
  let copied;
  const store = registerEndgames({
    app: {getPath: () => dir}, ipcMain: {handle: (channel, run) => handlers.set(channel, run)},
    authorize: event => event.sender === 1, clipboard: {writeText: text => { copied = text; }},
    dialog: {showSaveDialog: async () => ({canceled: true})}, getWindow: () => null,
  });
  t.after(() => { store.close(); rmSync(dir, {recursive: true, force: true}); });
  const call = (action, input, sender = 1) => handlers.get('endgames:' + action)({sender}, input);
  await assert.rejects(call('list', {}, 0), /denied/);
  assert.equal(existsSync(join(dir, 'endgames.sqlite3')), false);
  await assert.rejects(call('create', {initialFen: 'invalid'}), /FEN needs/);
  assert.equal((await call('list', {})).total, 0);
  const saved = await call('create', {title: 'Endgame', initialFen: '4k3/8/8/8/8/8/8/R3K3 w - - 0 1', humanColor: 'white', engine: 'stockfish', rating: null});
  await assert.rejects(call('copyPgn', {id: saved.id, pgn: 'Injected'}), /Invalid/);
  await call('copyPgn', {id: saved.id});
  assert.match(copied, /\[Event "Endgame"\]/);
  assert.deepEqual(await call('exportPgn', {id: saved.id}), {canceled: true});
});

