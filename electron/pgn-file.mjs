import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { MAX_PGN_BYTES } from '../lib/personal-studies/validation.mjs';

export async function openPgnFile(dialog, window, title) {
  const answer = await dialog.showOpenDialog(window, {
    title, properties: ['openFile'], filters: [{ name: 'PGN', extensions: ['pgn'] }],
  });
  if (answer.canceled || !answer.filePaths.length) return { canceled: true };
  const fd = openSync(answer.filePaths[0], 'r');
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || file.size > MAX_PGN_BYTES) throw Error('Select a PGN file up to 2 MiB.');
    const data = Buffer.alloc(MAX_PGN_BYTES + 1);
    let size = 0, read;
    while (size < data.length && (read = readSync(fd, data, size, data.length - size, null)) > 0) size += read;
    if (size > MAX_PGN_BYTES) throw Error('PGN file exceeds 2 MiB.');
    try { return { canceled: false, pgn: new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, size)) }; }
    catch { throw Error('PGN file must use UTF-8 encoding.'); }
  } finally { closeSync(fd); }
}
