import { app, clipboard, dialog } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { configureFakeEngines } from './fixtures/fake-engine-config.mjs';
import { desktopTestDirectory, finishDesktopTest } from './fixtures/desktop-test.mjs';

app.setPath('userData', desktopTestDirectory());
configureFakeEngines(desktopTestDirectory(), { maiaFile: 'fake-playing-maia.mjs', stockfishFile: 'fake-playing-maia.mjs' });
const exportPath = join(desktopTestDirectory(), 'review.pgn');
const backupPath = join(desktopTestDirectory(), 'review.sqlite3');
dialog.showSaveDialog = async (_window, options) => ({ canceled: false,
  filePath: options.defaultPath.endsWith('.pgn') ? exportPath : backupPath });
const root = '4k3/8/8/8/8/8/8/R3K3 b - - 7 42';

async function smoke() {
  const timeout = setTimeout(() => { console.error('Endgames desktop timed out'); app.exit(1); }, 60000);
  let code = 0;
  try {
    const created = once(app, 'browser-window-created');
    await import('../electron/main.mjs');
    const [, window] = await created;
    await once(window.webContents, 'did-finish-load');
    const run = source => window.webContents.executeJavaScript(`(async () => {
      try { return await (${source}); } catch (error) { throw Error(error.stack); }
    })()`);
    await run(`(async () => {
      window.waitEndgames = async condition => {
        const end = Date.now() + 8000;
        while (!await condition()) {
          if (Date.now() > end) throw Error('Endgames did not update: ' + condition + ' ' + document.querySelector('.endgames-workspace')?.textContent);
          await new Promise(resolve => setTimeout(resolve, 20));
        }
      };
      window.workspaceButton = label => [...document.querySelectorAll('.workspace-navigation button')].find(button => button.textContent === label);
      window.eg = () => document.querySelector('.endgames-workspace');
      window.egButton = label => [...eg().querySelectorAll('button')].find(button => button.textContent === label || button.getAttribute('aria-label') === label);
      window.egInput = label => [...eg().querySelectorAll('label')].find(node => node.firstChild.textContent === label).querySelector('input, select, textarea');
      window.egSet = (label, value) => {
        const input = egInput(label);
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
        input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', {bubbles:true}));
      };
      if (await chessArchive.getCatalog()) throw Error('Expected no archive');
      workspaceButton('Endgames').click();
      await waitEndgames(() => eg()?.textContent.includes('No saved attempts'));
      egButton('New position').click();
      await waitEndgames(() => egButton('White King'));
      const board = eg().querySelector('.endgame-board');
      const key = value => board.dispatchEvent(new KeyboardEvent('keydown', {key:value, bubbles:true, cancelable:true}));
      egButton('White King').click(); await waitEndgames(() => board.getAttribute('role') === 'button'); key('Enter');
      await waitEndgames(() => egInput('Position FEN').value.includes('4K3'));
      egButton('Black King').click(); await waitEndgames(() => egButton('Black King').getAttribute('aria-pressed') === 'true'); key('ArrowUp'); key('ArrowUp'); key('Enter');
      await waitEndgames(() => egInput('Position FEN').value.includes('4k3'));
      egButton('Remove piece').click(); await waitEndgames(() => egButton('Remove piece').getAttribute('aria-pressed') === 'true'); key('Enter');
      await waitEndgames(() => !egInput('Position FEN').value.includes('4k3'));
      egButton('Clear board').click();
      await waitEndgames(() => egInput('Position FEN').value.startsWith('8/8/8/8/8/8/8/8'));
      egSet('Position FEN', 'invalid FEN');
      await waitEndgames(() => egInput('Position FEN').getAttribute('aria-invalid') === 'true');
      if (!egButton('Start practice').disabled) throw Error('Invalid FEN can start');
      egSet('Position FEN', '${root}');
      await waitEndgames(() => !egButton('Start practice').disabled);
      if (egInput('Play as').value !== 'black') throw Error('Player color should default to the side to move');
      egButton('Start practice').click();
      await waitEndgames(() => egButton('Back to attempts') && !egButton('Back to attempts').disabled && !egButton('Start practice'));
      egButton('Back to attempts').click();
      await waitEndgames(() => egButton('New position') && egButton('Analyse') && !egButton('Analyse').disabled);
      egButton('Analyse').click();
      await waitEndgames(() => eg().querySelector('.endgame-board')?.dataset.fen === '${root}' && egButton('Back to attempts') && !egButton('Back to attempts').disabled);
      egButton('Back to attempts').click();
      await waitEndgames(() => egButton('Play again'));
      egButton('Play again').click();
      await waitEndgames(() => egButton('Start practice') && !egButton('Start practice').disabled);
      egButton('Start practice').click();
      await waitEndgames(async () => (await endgames.list({})).total === 2 && !egButton('Start practice'));
      egButton('Back to attempts').click();
      await waitEndgames(() => eg().querySelectorAll('.endgame-attempts li').length === 2);
      egButton('Delete').click();
      await waitEndgames(() => eg().querySelector('dialog[open]'));
      egButton('Cancel').click();
      if ((await endgames.list({})).total !== 2) throw Error('Delete was not confirmed');
      egButton('Delete').click();
      await waitEndgames(() => eg().querySelector('dialog[open]'));
      egButton('Delete attempt').click();
      await waitEndgames(() => eg().querySelectorAll('.endgame-attempts li').length === 1);
      workspaceButton('Games').click();
      await waitEndgames(() => eg().closest('.workspace-pane').hidden);
      workspaceButton('Endgames').click();
      await waitEndgames(() => !eg().closest('.workspace-pane').hidden);
    })()`);
    assert.equal(await run('endgames.list({}).then(page => page.total)'), 1);
    window.focus();
    const squareClick = async (file, rank, button = 'left') => {
      const point = await run(`(() => {
        const board = eg().querySelector('cg-board').getBoundingClientRect();
        return { x: Math.round(board.left + (${file} + 0.5) * board.width / 8),
          y: Math.round(board.top + (8 - ${rank} + 0.5) * board.height / 8) };
      })()`);
      window.webContents.sendInputEvent({ type: 'mouseDown', button, clickCount: 1, ...point });
      await new Promise(resolve => setTimeout(resolve, 45));
      window.webContents.sendInputEvent({ type: 'mouseUp', button, clickCount: 1, ...point });
      await new Promise(resolve => setTimeout(resolve, 40));
    };
    await run(`(async () => {
      egButton('New position').click();
      await waitEndgames(() => egButton('Start practice'));
      egSet('Title', 'Mixed practice');
      egSet('Position FEN', '${root}');
      await waitEndgames(() => egInput('Play as').value === 'black');
      egSet('Play as', 'white');
      egSet('Opponent', 'maia');
      await waitEndgames(() => egInput('Play as').value === 'white' && !egButton('Start practice').disabled);
      egButton('Start practice').click();
      const status = () => eg().querySelector('.endgame-play-status')?.textContent || '';
      await waitEndgames(() => status().includes('Maia 1500 is thinking'));
      egSet('Maia strength', '2200');
      await waitEndgames(() => status().includes('Maia 2200 is thinking'));
      egSet('Opponent', 'stockfish');
      await waitEndgames(() => status().includes('Your turn'));
      window.mixedId = (await endgames.list({})).rows.find(row => row.title === 'Mixed practice').id;
      window.mixed = () => endgames.get({ id: mixedId });
    })()`);
    const first = await run('mixed()');
    assert.equal(first.moves.length, 1);
    assert.equal(first.moves[0].engine, 'stockfish');
    assert.equal(first.moves[0].rating, null);
    await run(`(async () => {
      egSet('Opponent', 'maia');
      await waitEndgames(async () => (await mixed()).engine === 'maia');
      egSet('Maia strength', '2100');
      await waitEndgames(async () => (await mixed()).rating === 2100);
    })()`);
    await squareClick(0, 1, 'right');
    await run(`waitEndgames(async () => (await mixed()).annotations[1]?.shapes.length === 1)`);
    await squareClick(0, 1);
    await squareClick(0, 2);
    await run(`waitEndgames(async () => (await mixed()).moves.length === 3)`);
    const mixed = await run('mixed()');
    assert.deepEqual(mixed.moves.map(move => [move.actor, move.engine, move.rating]), [
      ['engine', 'stockfish', null], ['human', null, null], ['engine', 'maia', 2100],
    ]);
    await run(`(async () => {
      egButton('Back to attempts').click();
      await waitEndgames(() => egButton('New position'));
      egButton('New position').click();
      await waitEndgames(() => egButton('Start practice'));
      egSet('Title', 'Underpromotion');
      egSet('Position FEN', '7k/P7/8/8/8/8/8/7K w - - 0 25');
      await waitEndgames(() => !egButton('Start practice').disabled);
      egButton('Start practice').click();
      await waitEndgames(() => eg().querySelector('.endgame-play-status')?.textContent === 'Your turn');
    })()`);
    await squareClick(0, 7); await squareClick(0, 8);
    await run(`(async () => {
      await waitEndgames(() => egButton('Cancel promotion'));
      egButton('Cancel promotion').click();
      await waitEndgames(() => !egButton('Cancel promotion'));
    })()`);
    await squareClick(0, 7); await squareClick(0, 8);
    await run(`(async () => {
      await waitEndgames(() => egButton('knight'));
      egButton('knight').click();
      await waitEndgames(() => eg().querySelector('.endgame-play-status')?.textContent.includes('insufficient material'));
    })()`);
    const promoted = await run(`endgames.list({}).then(page => endgames.get({ id: page.rows.find(row => row.title === 'Underpromotion').id }))`);
    assert.deepEqual(promoted.moves.map(move => move.uci), ['a7a8n']);
    assert.equal(promoted.result, '1/2-1/2');
    await run(`(async () => {
      egButton('Back to attempts').click();
      await waitEndgames(() => egButton('Mixed practice'));
      egButton('Mixed practice').click();
      await waitEndgames(() => eg().querySelector('[aria-label="Endgame analysis"]'));
      if (eg().querySelector('.endgame-board').dataset.fen !== '${root}') throw Error('Review did not open at root');
      if (egButton('Resume')) throw Error('Resume offered before the tail');
      if (!eg().querySelector('.review-row-number')?.textContent.includes('42')) throw Error('Wrong move number');
      egButton('Next').click();
      await waitEndgames(() => eg().querySelector('.endgame-board svg circle'));
      egSet('Position note', 'A {rook} ending');
      await waitEndgames(() => !egButton('Save note').disabled);
      egButton('Save note').click();
      await waitEndgames(async () => (await mixed()).annotations[1]?.note === 'A {rook} ending' && !egButton('Mark mistake (?)').disabled);
      egButton('Mark mistake (?)').click();
      await waitEndgames(async () => (await mixed()).annotations[1]?.nags.includes(2) && !egButton('Clear drawings').disabled);
      egButton('Clear drawings').click();
      await waitEndgames(async () => !(await mixed()).annotations[1]?.shapes.length && !egButton('First').disabled);
      egButton('First').click();
      await waitEndgames(() => eg().querySelector('.endgame-board').dataset.fen === '${root}');
      egButton('Stockfish').click();
      await waitEndgames(() => eg().querySelector('.stockfish-analysis .engine-status')?.textContent.includes('complete'));
      egButton('Maia').click();
      await waitEndgames(() => eg().querySelector('.maia-candidates button'));
      eg().querySelector('.maia-candidates button').click();
      await waitEndgames(() => egButton('Return to played line'));
      if (egInputSafe()) throw Error('A variation can change a recorded note');
      egButton('Return to played line').click();
      await waitEndgames(() => eg().querySelector('.endgame-board').dataset.fen === '${root}');
      egButton('Stockfish').click();
      egButton('Maia').click();
      egButton('Last').click();
      await waitEndgames(() => egButton('Resume'));
      egButton('Copy PGN').click();
      await waitEndgames(() => eg().textContent.includes('PGN copied.'));
      egButton('Export PGN').click();
      await waitEndgames(() => eg().textContent.includes('PGN exported.'));
      egButton('Back to attempts').click();
      await waitEndgames(() => egButton('Back up Endgames'));
      egButton('Back up Endgames').click();
      await waitEndgames(() => eg().textContent.includes('Endgames backup saved.'));
      function egInputSafe() { return [...eg().querySelectorAll('label')].some(label => label.firstChild.textContent === 'Position note'); }
    })()`);
    assert.deepEqual((await run('mixed()')).moves, mixed.moves);
    const pgn = readFileSync(exportPath, 'utf8');
    assert.equal(clipboard.readText(), pgn);
    assert.match(pgn, /42\.\.\. .* \$2/);
    assert.match(pgn, /\[%cbtext /);
    assert.equal(readFileSync(backupPath).subarray(0, 15).toString(), 'SQLite format 3');
    console.log('Endgames desktop smoke passed for setup, live play, review and export.');
  } catch (error) { console.error(error); code = 1; }
  finally { clearTimeout(timeout); finishDesktopTest(app, code); }
}

void smoke();
