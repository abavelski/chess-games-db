import { app, clipboard, dialog } from 'electron';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { EndgamesStore } from '../lib/endgames/storage.mjs';
import { fixtureArchive } from './fixtures/opening-archive.mjs';
import { configureFakeEngines } from './fixtures/fake-engine-config.mjs';
import { desktopTestDirectory, finishDesktopTest } from './fixtures/desktop-test.mjs';

app.setPath('userData', desktopTestDirectory());
configureFakeEngines(desktopTestDirectory(), { maiaFile: 'fake-playing-maia.mjs', stockfishFile: 'fake-playing-maia.mjs' });
const exportPath = join(desktopTestDirectory(), 'review.pgn');
const backupPath = join(desktopTestDirectory(), 'review.sqlite3');
const archivePath = join(desktopTestDirectory(), 'games.sqlite3');
const studyPath = join(desktopTestDirectory(), 'study.pgn');
dialog.showOpenDialog = async (_window, options) => ({ canceled: false,
  filePaths: [options.title === 'Import endgame PGN' ? studyPath : archivePath] });
dialog.showSaveDialog = async (_window, options) => ({ canceled: false,
  filePath: options.defaultPath.endsWith('.pgn') ? exportPath : backupPath });
const root = '4k3/8/8/8/8/8/8/R3K3 b - - 7 42';

async function smoke() {
  let stage = 'start';
  const timeout = setTimeout(() => { console.error('Endgames desktop timed out during ' + stage); app.exit(1); }, 45000);
  let code = 0;
  try {
    const created = once(app, 'browser-window-created');
    await import('../electron/main.mjs');
    const [, window] = await created;
    await once(window.webContents, 'did-finish-load');
    const run = source => window.webContents.executeJavaScript(`(async () => {
      try { return await (${source}); } catch (error) { throw Error(error.stack); }
    })()`);
    const helpers = `(async () => {
      window.waitEndgames = async condition => {
        const end = Date.now() + 8000;
        while (!await condition()) {
          if (Date.now() > end) throw Error('Endgames did not update: ' + condition + ' ' + document.querySelector('.endgames-workspace')?.textContent);
          await new Promise(resolve => setTimeout(resolve, 20));
        }
      };
      window.workspaceButton = label => [...document.querySelectorAll('.workspace-navigation button')].find(button => button.textContent === label);
      window.eg = () => document.querySelector('.endgames-workspace');
      window.egButton = label => Array.from(eg()?.querySelectorAll('button') ?? []).find(button => button.textContent === label || button.getAttribute('aria-label') === label);
      window.egInput = label => [...eg().querySelectorAll('label')].find(node => node.firstChild.textContent === label).querySelector('input, select, textarea');
      window.egSet = (label, value) => {
        const input = egInput(label);
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
        input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', {bubbles:true}));
      };
    })()`;
    await run(helpers);
    if (process.argv.includes('--expect-hidden')) {
      assert.deepEqual(await run(`Array.from(document.querySelectorAll('.workspace-navigation button'), button => button.textContent)`),
        ['Games', 'Openings', 'My Studies', 'Maia']);
      assert.equal(existsSync(join(desktopTestDirectory(), 'endgames.sqlite3')), false);
      console.log('Endgames menu hide smoke passed.');
      return;
    }
    await run(`(async () => {
      if (await chessArchive.getCatalog()) throw Error('Expected no archive');
      workspaceButton('Endgames').click();
      await waitEndgames(() => eg()?.textContent.includes('No saved attempts'));
      const bookFilter = egButton('Book studies');
      if (bookFilter.getAttribute('aria-pressed') !== 'true' || egButton('All')) throw Error('Expected Book studies to be the default view');
      const filterRect = egInput('Filter by tag').getBoundingClientRect();
      const buttonRect = bookFilter.getBoundingClientRect();
      if (filterRect.height !== buttonRect.height || filterRect.top !== buttonRect.top) throw Error('Filter controls are misaligned');
      const pieceMenu = eg().querySelector('.endgame-piece-filter');
      pieceMenu.querySelector('summary').click();
      const pieceChecks = [...pieceMenu.querySelectorAll('input')];
      if (pieceChecks.some(input => input.getBoundingClientRect().left !== pieceChecks[0].getBoundingClientRect().left)) {
        throw Error('Pieces checkboxes are misaligned');
      }
      pieceMenu.querySelector('summary').click();
      egButton('My studies').click();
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
      await waitEndgames(() => egButton('Practice'));
      egButton('Practice').click();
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
      egButton('Edit tags').click();
      await waitEndgames(() => eg().querySelector('dialog[open]'));
      if (egInput('Tags (one per line)').value !== 'My play') throw Error('Missing practice tag');
      egSet('Tags (one per line)', 'My play\\nRook practice');
      egButton('Save tags').click();
      await waitEndgames(() => !eg().querySelector('dialog[open]') &&
        Array.from(egInput('Filter by tag').options).some(option => option.value === 'rook practice'));
      egSet('Filter by tag', 'rook practice');
      await waitEndgames(() => eg().querySelector('.endgame-tags')?.textContent.includes('Rook practice'));
      if (eg().querySelectorAll('.endgame-attempts li').length !== 1) throw Error('Wrong tag filter count');
      egSet('Filter by tag', '');
      workspaceButton('Games').click();
      await waitEndgames(() => eg().closest('.workspace-pane').hidden);
      workspaceButton('Endgames').click();
      await waitEndgames(() => !eg().closest('.workspace-pane').hidden);
    })()`);
    assert.equal(await run('endgames.list({}).then(page => page.total)'), 1);
    window.focus();
    const boardPoint = (file, rank) => run(`(() => {
        const board = eg().querySelector('cg-board').getBoundingClientRect();
        return { x: Math.round(board.left + (${file} + 0.5) * board.width / 8),
          y: Math.round(board.top + (8 - ${rank} + 0.5) * board.height / 8) };
      })()`);
    const squareClick = async (file, rank, button = 'left') => {
      const point = await boardPoint(file, rank);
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
      await waitEndgames(() => !status() && eg().querySelector('.endgame-score [aria-current="step"]'));
      const row = eg().querySelector('.endgame-score .review-mainline-row');
      if (row.children[0].textContent !== '42.' || !row.children[1].matches('.review-empty-move') ||
          !row.children[2].textContent.includes('Stockfish')) throw Error('Black opening move was not in the Black column');
      window.mixedId = (await endgames.list({})).rows.find(row => row.title === 'Mixed practice').id;
      window.mixed = () => endgames.get({ id: mixedId });
    })()`);
    const first = await run('mixed()');
    assert.equal(first.moves.length, 1);
    assert.equal(first.moves[0].engine, 'stockfish');
    assert.equal(first.moves[0].rating, null);
    await run(`waitEndgames(() => {
      const squares = [...eg().querySelectorAll('cg-board square.last-move')].filter(square => square.style.display !== 'none');
      return squares.length === 2 && squares.every(square =>
        ['${first.moves[0].uci.slice(0, 2)}', '${first.moves[0].uci.slice(2, 4)}'].includes(square.cgKey) &&
        getComputedStyle(square).backgroundColor !== 'rgba(0, 0, 0, 0)');
    })`);
    await run(`(async () => {
      egSet('Opponent', 'maia');
      await waitEndgames(async () => (await mixed()).engine === 'maia');
      egSet('Maia strength', '2100');
      await waitEndgames(async () => (await mixed()).rating === 2100);
    })()`);
    const arrowStart = await boardPoint(0, 1), arrowEnd = await boardPoint(0, 2);
    window.webContents.sendInputEvent({ type: 'mouseDown', button: 'right', clickCount: 1, ...arrowStart });
    window.webContents.sendInputEvent({ type: 'mouseMove', button: 'right', modifiers: ['rightButtonDown'], ...arrowEnd });
    await new Promise(resolve => setTimeout(resolve, 75));
    window.webContents.sendInputEvent({ type: 'mouseUp', button: 'right', clickCount: 1, ...arrowEnd });
    await run(`waitEndgames(async () => (await mixed()).annotations[1]?.shapes.some(shape => shape.orig === 'a1' && shape.dest === 'a2'))`);
    await squareClick(0, 1, 'right');
    await run(`waitEndgames(async () => (await mixed()).annotations[1]?.shapes.length === 2)`);
    await squareClick(0, 1);
    await squareClick(0, 2);
    await run(`waitEndgames(async () => (await mixed()).moves.length === 3)`);
    const mixed = await run('mixed()');
    assert.deepEqual(mixed.moves.map(move => [move.actor, move.engine, move.rating]), [
      ['engine', 'stockfish', null], ['human', null, null], ['engine', 'maia', 2100],
    ]);
    await run(`waitEndgames(() => {
      const rows = eg().querySelectorAll('.endgame-score .review-mainline-row');
      return rows.length === 2 && rows[1].children[0].textContent === '43.' &&
        rows[1].children[1].textContent === 'Ra2' && rows[1].children[2].textContent.includes('Maia 2100');
    })`);
    await run(`(async () => {
      egButton('Back to attempts').click();
      await waitEndgames(() => egButton('New position'));
      egButton('New position').click();
      await waitEndgames(() => egButton('Start practice'));
      egSet('Title', 'Underpromotion');
      egSet('Position FEN', '7k/P7/8/8/8/8/8/7K w - - 0 25');
      await waitEndgames(() => !egButton('Start practice').disabled);
      egButton('Start practice').click();
      await waitEndgames(() => egButton('Pause') && !eg().querySelector('.endgame-play-status'));
    })()`);
    await squareClick(0, 7); await squareClick(0, 8);
    await run(`(async () => {
      await waitEndgames(() => egButton('Cancel promotion'));
      egButton('Cancel promotion').click();
      await waitEndgames(() => !egButton('Cancel promotion') &&
        [...eg().querySelectorAll('cg-board square.last-move')].every(square => square.style.display === 'none'));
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
      egButton('Take back').click();
      await waitEndgames(() => egButton('Pause') && egButton('Take back').disabled &&
        eg().querySelector('.endgame-board').dataset.fen === '7k/P7/8/8/8/8/8/7K w - - 0 25' &&
        !eg().querySelector('.endgame-score .review-mainline-row'));
    })()`);
    const rewound = await run(`endgames.get({ id: '${promoted.id}' })`);
    assert.equal(rewound.state, 'unfinished');
    assert.equal(rewound.result, '*');
    assert.deepEqual(rewound.moves, []);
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
    stage = 'backup and workspace isolation';
    const backedUp = new EndgamesStore(backupPath);
    try { assert.deepEqual(backedUp.get(mixed.id).moves, mixed.moves); } finally { backedUp.close(); }

    await run(`(async () => {
      workspaceButton('Openings').click();
      await waitEndgames(() => document.querySelector('.workspace-root').dataset.workspace === 'openings');
      workspaceButton('My Studies').click();
      await waitEndgames(() => document.querySelector('[aria-label="My Studies"][data-active="true"]'));
      await personalStudies.list({});
      workspaceButton('Maia').click();
      await waitEndgames(() => document.querySelector('[aria-label="Maia"][data-active="true"]')?.textContent.includes('Listener:'));
      workspaceButton('Games').click();
      await waitEndgames(() => document.querySelector('.workspace-root').dataset.workspace === 'games');
    })()`);
    fixtureArchive(archivePath, ['1. e4 e5 *']).close();
    await run('chessArchive.openDatabase()');
    const archiveBefore = readFileSync(archivePath);
    const studiesPath = join(desktopTestDirectory(), 'personal-studies.sqlite3');
    assert.ok(existsSync(studiesPath));
    const studiesBefore = await run('personalStudies.list({})');

    stage = 'pause and engine retry';
    const paused = await run(`(async () => {
      const saved = await endgames.create({ title: 'Pause test', initialFen: '${root}', humanColor: 'white', engine: 'stockfish', rating: null });
      workspaceButton('Endgames').click();
      await waitEndgames(() => egButton('Pause test'));
      const row = egButton('Pause test').closest('li');
      [...row.querySelectorAll('button')].find(button => button.textContent === 'Resume').click();
      const status = () => eg().querySelector('.endgame-play-status')?.textContent || '';
      await waitEndgames(() => status().includes('thinking'));
      workspaceButton('Games').click();
      await waitEndgames(() => eg().closest('.workspace-pane').inert);
      await new Promise(resolve => setTimeout(resolve, 400));
      const afterHide = await endgames.get({ id: saved.id });
      if (afterHide.moves.length) throw Error('Hidden practice saved an engine move');
      workspaceButton('Endgames').click();
      await waitEndgames(() => status() === 'Practice paused');
      await new Promise(resolve => setTimeout(resolve, 350));
      if ((await endgames.get({ id: saved.id })).moves.length) throw Error('Returning resumed play automatically');
      const settings = await chessEngine.settings();
      await chessEngine.configure({ ...settings, stockfishPath: '' });
      egButton('Resume').click();
      await waitEndgames(() => egButton('Retry opponent'));
      await chessEngine.configure(settings);
      egButton('Retry opponent').click();
      await waitEndgames(() => !status() && eg().querySelector('.endgame-score [aria-current="step"]'));
      return endgames.get({ id: saved.id });
    })()`);
    assert.equal(paused.moves.length, 1);

    stage = 'minimum layout and setup draft';
    window.setSize(920, 650);
    const layout = await run(`(async () => {
      await new Promise(resolve => setTimeout(resolve, 100));
      const board = eg().querySelector('cg-board').getBoundingClientRect();
      const pane = eg().getBoundingClientRect();
      return { width: board.width, height: board.height, right: pane.right, viewport: innerWidth };
    })()`);
    assert.ok(layout.width >= 230 && Math.abs(layout.width - layout.height) < 2);
    assert.ok(layout.right <= layout.viewport + 1);

    await run(`(async () => {
      egButton('Back to attempts').click();
      await waitEndgames(() => egButton('New position'));
      egButton('New position').click();
      await waitEndgames(() => egButton('Start practice'));
      egSet('Title', 'Unsaved setup');
      await waitEndgames(() => egInput('Title').value === 'Unsaved setup');
      workspaceButton('Openings').click();
      await waitEndgames(() => eg().querySelector('dialog[open][aria-label="Unsaved Endgames changes"]'));
      egButton('Keep editing').click();
      await waitEndgames(() => !eg().querySelector('dialog[open]'));
      if (egInput('Title').value !== 'Unsaved setup') throw Error('Setup draft was lost');
    })()`);
    stage = 'blocked close';
    window.close();
    await run(`waitEndgames(() => eg().querySelector('dialog[open][aria-label="Unsaved Endgames changes"]'))`);
    assert.equal(window.isDestroyed(), false);
    await run(`(async () => {
      egButton('Keep editing').click();
      await waitEndgames(() => !eg().querySelector('dialog[open]'));
      egButton('Back to attempts').click();
      await waitEndgames(() => eg().querySelector('dialog[open]'));
      egButton('Discard and leave').click();
      await waitEndgames(() => egButton('Pause test'));
      egButton('Pause test').click();
      await waitEndgames(() => egButton('Save note'));
      egSet('Position note', 'Unsaved note');
      await waitEndgames(() => !egButton('Save note').disabled);
    })()`);
    stage = 'blocked reload';
    window.reload();
    await run(`waitEndgames(() => eg().querySelector('dialog[open][aria-label="Unsaved Endgames changes"]'))`);
    const reloaded = once(window.webContents, 'did-finish-load');
    await run(`egButton('Discard and leave').click()`);
    stage = 'continuing reload';
    await reloaded;
    await run(helpers);
    await run(`(async () => {
      workspaceButton('Endgames').click();
      await waitEndgames(() => egButton('My studies'));
      egButton('My studies').click();
      await waitEndgames(() => egButton('Pause test'));
      egButton('Pause test').click();
      await waitEndgames(() => egButton('Last'));
      if (eg().querySelector('.endgame-board').dataset.fen !== '${root}') throw Error('Reopened attempt did not show root');
      egButton('Last').click();
      await waitEndgames(() => egButton('Resume'));
    })()`);
    await run(`(async () => {
      const boardFen = eg().querySelector('.endgame-board').dataset.fen;
      workspaceButton('Openings').click();
      await waitEndgames(() => eg().closest('.workspace-pane').inert);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      if (eg().querySelector('.endgame-board').dataset.fen !== boardFen) throw Error('Hidden review reacted to a shortcut');
      workspaceButton('Endgames').click();
      await waitEndgames(() => !eg().closest('.workspace-pane').inert);
      if (eg().querySelector('.endgame-board').dataset.fen !== boardFen) throw Error('Review was not restored');
    })()`);
    assert.deepEqual((await run(`endgames.get({ id: '${paused.id}' })`)).moves, paused.moves);

    stage = 'annotated PGN and practice from a variation';
    window.setSize(1740, 1000);
    const studyPgn = `[Event "Rook defence study"]
[SetUp "1"]
[FEN "${root}"]

{Starting diagram.} 42... Kd7! {[%eval 1.25] Main line.}
(42... Kf7 {[%csl Rf7] Try this defence.} 43. Ra7+) (42... -- {Hypothetical pass.} 43. Ra7) 43. Ra7+ *`;
    writeFileSync(studyPath, studyPgn);
    const study = await run(`(async () => {
      egButton('Back to attempts').click();
      await waitEndgames(() => egButton('Import PGN'));
      egButton('Import PGN').click();
      await waitEndgames(() => egButton('Choose PGN file'));
      egSet('Paste one annotated PGN', '1. e5 *');
      await waitEndgames(() => !egButton('Import and analyse').disabled);
      egButton('Import and analyse').click();
      await waitEndgames(() => eg().querySelector('dialog [role="alert"]')?.textContent.includes('Illegal study move'));
      egButton('Choose PGN file').click();
      await waitEndgames(() => egInput('Paste one annotated PGN').value.startsWith('[Event'));
      egButton('Import and analyse').click();
      await waitEndgames(() => egButton('Practice from start'));
      await waitEndgames(() => {
        const layout = eg().querySelector('.endgame-layout').getBoundingClientRect();
        const panel = eg().querySelector('.endgame-review-details').getBoundingClientRect();
        const transcript = eg().querySelector('.endgame-transcript').getBoundingClientRect();
        const footer = eg().querySelector('.review-board-footer').getBoundingClientRect();
        return layout.left <= 12 && innerWidth - panel.right <= 12 && innerHeight - panel.bottom <= 12 &&
          Math.abs(panel.bottom - footer.bottom) <= 12 && transcript.height >= panel.height * .65 &&
          document.documentElement.scrollHeight <= innerHeight + 1;
      });
      const board = () => eg().querySelector('.endgame-board');
      const fen = () => board().dataset.fen;
      if (fen() !== '${root}' || !eg().textContent.includes('Starting diagram.') ||
          !eg().textContent.includes('Try this defence.') || !eg().textContent.includes('+1.25'))
        throw Error('Imported annotations or starting position are missing');
      const pass = [...eg().querySelectorAll('.review-move.in-variation')].find(move => move.textContent.includes('--'));
      pass.click();
      const passFen = '4k3/8/8/8/8/8/8/R3K3 w - - 8 43';
      await waitEndgames(() => fen() === passFen);
      egButton('Practice from here').click();
      await waitEndgames(() => egButton('Start practice'));
      if (egInput('Position FEN').value !== passFen) throw Error('Incorrect position after hypothetical pass');
      egButton('Back to analysis').click();
      await waitEndgames(() => egButton('Next') && fen() === passFen);
      egButton('Next').click();
      await waitEndgames(() => fen().startsWith('4k3/R7/'));
      const branch = eg().querySelector('.review-move.in-variation');
      branch.click();
      await waitEndgames(() => branch.getAttribute('aria-current') === 'step' && board().querySelector('svg circle'));
      const branchFen = '8/5k2/8/8/8/8/8/R3K3 w - - 8 43';
      if (fen() !== branchFen) throw Error('Selected the wrong variation position');
      egButton('Next').click();
      await waitEndgames(() => fen().startsWith('8/R4k2/'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
      await waitEndgames(() => fen() === branchFen);
      egButton('Practice from start').click();
      await waitEndgames(() => egButton('Start practice'));
      if (egInput('Position FEN').value !== '${root}' || egInput('Play as').value !== 'black') throw Error('Incorrect practice root');
      egButton('Back to analysis').click();
      await waitEndgames(() => egButton('Practice from here') && fen() === branchFen);
      egButton('Practice from here').click();
      await waitEndgames(() => egButton('Start practice'));
      if (egInput('Position FEN').value !== branchFen || egInput('Play as').value !== 'white') throw Error('Incorrect practice variation');
      egButton('Start practice').click();
      await waitEndgames(() => egButton('Pause') && fen() === branchFen);
      const rows = (await endgames.list({})).rows.filter(row => row.title === 'Rook defence study');
      const imported = rows.find(row => row.isStudy);
      const practice = rows.find(row => !row.isStudy);
      if (practice?.initialFen !== branchFen || imported?.plyCount !== 2) throw Error('Practice did not save as a separate attempt');
      egButton('Back to analysis').click();
      await waitEndgames(() => egButton('Practice from here') && fen() === branchFen);
      egButton('Back to attempts').click();
      await waitEndgames(() => egButton('Book studies'));
      const studyCard = () => [...eg().querySelectorAll('.endgame-attempts li')].find(row =>
        row.querySelector('.endgame-title')?.textContent === imported.title && !row.querySelector('button.endgame-danger'));
      egButton('Book studies').click();
      await waitEndgames(() => studyCard() && eg().querySelectorAll('.endgame-attempts li').length === 1);
      if ([...studyCard().querySelectorAll('.eco-tag')].some(tag => tag.textContent === 'Study')) throw Error('Redundant Study badge is visible');
      if (!studyCard().querySelector('.endgame-piece-tag')?.textContent.includes('Rooks')) throw Error('Missing starting-position piece tag');
      const pieceFilter = eg().querySelector('.endgame-piece-filter');
      const pieceButton = pieceFilter.querySelector('summary');
      const pieceButtonWidth = pieceButton.getBoundingClientRect().width;
      pieceButton.click();
      const pieceCheckbox = label => [...pieceFilter.querySelectorAll('label')].find(item => item.textContent === label).querySelector('input');
      pieceCheckbox('Rooks').click();
      await waitEndgames(studyCard);
      if (pieceButton.getBoundingClientRect().width !== pieceButtonWidth) throw Error('Pieces button resized after selection');
      pieceCheckbox('Pawns').click();
      await waitEndgames(() => !studyCard() && eg().textContent.includes('No attempts match these filters.'));
      pieceCheckbox('Pawns').click();
      await waitEndgames(studyCard);
      egButton('My studies').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      if (pieceFilter.open) throw Error('Pieces filter stayed open after an outside click');
      const star = () => studyCard()?.querySelector('.favourite-button');
      star().click();
      await waitEndgames(() => star()?.getAttribute('aria-pressed') === 'true');
      eg().querySelector('.endgame-favourites-filter input').click();
      await waitEndgames(() => star()?.getAttribute('aria-pressed') === 'true');
      studyCard().querySelector('.endgame-title').click();
      const headerStar = () => eg().querySelector('.workspace-heading .favourite-button');
      await waitEndgames(() => headerStar()?.getAttribute('aria-pressed') === 'true');
      headerStar().click();
      await waitEndgames(() => headerStar()?.getAttribute('aria-pressed') === 'false');
      egButton('Back to attempts').click();
      await waitEndgames(() => eg().textContent.includes('No attempts match these filters.'));
      eg().querySelector('.endgame-favourites-filter input').click();
      await waitEndgames(() => star()?.getAttribute('aria-pressed') === 'false');
      egButton('My studies').click();
      await waitEndgames(() => !studyCard() && eg().querySelector('.endgame-attempts li'));
      return endgames.get({ id: imported.id });
    })()`);
    assert.equal(study.studyPgn, studyPgn);
    assert.deepEqual(study.moves, []);
    assert.deepEqual(readFileSync(archivePath), archiveBefore);
    assert.deepEqual(await run('personalStudies.list({})'), studiesBefore);
    console.log('Endgames desktop smoke passed for setup, play, review, annotated PGN import, export, reload and workspace isolation.');
  } catch (error) { console.error('Endgames smoke failed during ' + stage, error); code = 1; }
  finally { clearTimeout(timeout); finishDesktopTest(app, code); }
}

void smoke();
