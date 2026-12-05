import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { EndgamesStore, ENDGAMES_SCHEMA_VERSION } from '../lib/endgames/storage.mjs';
import { requestFields } from '../lib/endgames/validation.mjs';
import { endgamePgn } from '../lib/endgames/pgn.mjs';
import { openPgnFile } from './pgn-file.mjs';

export function registerEndgames({ app, ipcMain, dialog, clipboard, getWindow, authorize }) {
  const store = new EndgamesStore(join(app.getPath('userData'), 'endgames.sqlite3'));
  const readClipboardImage = () => {
    const image = clipboard.readImage();
    if (image.isEmpty()) return null;
    const { width, height } = image.getSize();
    if (width > 4096 || height > 4096 || width * height > 16 * 1024 * 1024)
      throw Error('Screenshot is too large. Copy a smaller crop (maximum 4096×4096 and 16 megapixels).');
    const png = image.toPNG();
    if (png.length > 16 * 1024 * 1024)
      throw Error('Screenshot data is too large. Copy a smaller crop (maximum 16 MiB).');
    return png.length ? Uint8Array.from(png) : null;
  };
  const get = request => { requestFields(request, ['id']); return store.get(request.id); };
  const save = async (title, defaultPath, extension, write) => {
    const answer = await dialog.showSaveDialog(getWindow(), { title, defaultPath, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
    if (answer.canceled || !answer.filePath) return { canceled: true };
    await write(answer.filePath);
    return { canceled: false };
  };
  const actions = {
    status: () => { store.open(); return { schemaVersion: ENDGAMES_SCHEMA_VERSION }; },
    readClipboardImage,
    list: input => store.list(input),
    get,
    create: input => store.create(input),
    openPgn: () => openPgnFile(dialog, getWindow(), 'Import endgame PGN'),
    importStudy: input => store.importStudy(input),
    setTags: input => store.setTags(input),
    setFavourite: input => store.setFavourite(input),
    appendMove: input => store.appendMove(input),
    takeBack: input => store.takeBack(input),
    setOpponent: input => store.setOpponent(input),
    setAnnotations: input => store.setAnnotations(input),
    finish: input => store.finish(input),
    delete: input => store.delete(input),
    copyPgn: input => { clipboard.writeText(endgamePgn(get(input))); return true; },
    exportPgn: input => {
      const pgn = endgamePgn(get(input));
      return save('Export endgame PGN', 'endgame.pgn', 'pgn', path => writeFileSync(path, pgn, { flag: 'wx' }));
    },
    backup: () => save('Back up Endgames', 'endgames-backup.sqlite3', 'sqlite3', path => store.backup(path)),
  };
  for (const [action, run] of Object.entries(actions)) {
    ipcMain.handle('endgames:' + action, async (event, input) => {
      if (!authorize(event)) throw Error('Endgames access denied.');
      try { return await run(input); }
      catch (error) {
        if (error.code === 'EEXIST') throw Error('That file already exists. Choose a new filename.');
        if (error.code) throw Error('Endgames storage operation failed. Check disk space and permissions, then retry.');
        throw error;
      }
    });
  }
  return { close: () => store.close() };
}
