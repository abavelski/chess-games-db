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
  let clipboardImage = { isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }), toPNG: () => Buffer.alloc(0) };
  const store = registerEndgames({
    app: {getPath: () => dir}, ipcMain: {handle: (channel, run) => handlers.set(channel, run)},
    authorize: event => event.sender === 1, clipboard: {
      writeText: text => { copied = text; }, readImage: () => clipboardImage,
    },
    dialog: {showSaveDialog: async () => ({canceled: true})}, getWindow: () => null,
  });
  t.after(() => { store.close(); rmSync(dir, {recursive: true, force: true}); });
  const call = (action, input, sender = 1) => handlers.get('endgames:' + action)({sender}, input);
  await assert.rejects(call('list', {}, 0), /denied/);
  assert.equal(await call('readClipboardImage'), null);
  assert.equal(existsSync(join(dir, 'endgames.sqlite3')), false);
  clipboardImage = { isEmpty: () => false, getSize: () => ({ width: 100, height: 80 }), toPNG: () => Buffer.from([137, 80, 78, 71]) };
  assert.deepEqual([...await call('readClipboardImage')], [137, 80, 78, 71]);
  assert.equal(existsSync(join(dir, 'endgames.sqlite3')), false);
  clipboardImage = { isEmpty: () => false, getSize: () => ({ width: 4097, height: 1 }), toPNG: () => Buffer.alloc(1) };
  await assert.rejects(call('readClipboardImage'), /too large/);
  clipboardImage = { isEmpty: () => false, getSize: () => ({ width: 100, height: 80 }), toPNG: () => Buffer.alloc(16 * 1024 * 1024 + 1) };
  await assert.rejects(call('readClipboardImage'), /too large/);
  assert.equal(existsSync(join(dir, 'endgames.sqlite3')), false);
  await assert.rejects(call('readClipboardImage', undefined, 0), /denied/);
  assert.equal(existsSync(join(dir, 'endgames.sqlite3')), false);
  clipboardImage = { isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }), toPNG: () => Buffer.alloc(0) };
  await assert.rejects(call('create', {initialFen: 'invalid'}), /FEN needs/);
  assert.equal((await call('list', {})).total, 0);
  const saved = await call('create', {title: 'Endgame', initialFen: '4k3/8/8/8/8/8/8/R3K3 w - - 0 1', humanColor: 'white', engine: 'stockfish', rating: null});
  await assert.rejects(call('copyPgn', {id: saved.id, pgn: 'Injected'}), /Invalid/);
  await call('copyPgn', {id: saved.id});
  assert.match(copied, /\[Event "Endgame"\]/);
  assert.deepEqual(await call('exportPgn', {id: saved.id}), {canceled: true});
});

