import { app } from 'electron';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { desktopTestDirectory, finishDesktopTest } from './fixtures/desktop-test.mjs';

app.setPath('userData', desktopTestDirectory());
const root = '4k3/8/8/8/8/8/8/R3K3 b - - 7 42';

async function smoke() {
  const timeout = setTimeout(() => { console.error('Endgames desktop timed out'); app.exit(1); }, 60000);
  let code = 0;
  try {
    const created = once(app, 'browser-window-created');
    await import('../electron/main.mjs');
    const [, window] = await created;
    await once(window.webContents, 'did-finish-load');
    const run = source => window.webContents.executeJavaScript(source);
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
      await waitEndgames(() => egButton('Analyse'));
      egButton('Analyse').click();
      await waitEndgames(() => eg().querySelector('.endgame-board')?.dataset.fen === '${root}' && egButton('Back to attempts'));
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
    console.log('Endgames setup desktop smoke passed.');
  } catch (error) { console.error(error); code = 1; }
  finally { clearTimeout(timeout); finishDesktopTest(app, code); }
}

void smoke();
