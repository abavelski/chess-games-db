import { app, clipboard, nativeImage } from 'electron';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { desktopTestDirectory, finishDesktopTest } from './fixtures/desktop-test.mjs';

app.setPath('userData', desktopTestDirectory());
const fixturePath = resolve('tests/fixtures/endgame-screenshot.png');
const fixturePlacement = '8/8/8/3k4/8/3K4/4P3/8';
const fixtureFen = fixturePlacement + ' w - - 0 1';
const rotatedFen = '8/3P4/4K3/8/4k3/8/8/8 w - - 0 1';
const samplePath = process.argv.find(arg => arg.startsWith('--sample='))?.slice('--sample='.length);
const errors = [];

app.on('browser-window-created', (_event, window) => {
  window.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  window.webContents.on('preload-error', (_event, _path, error) => errors.push(error.message));
});

async function smoke() {
  const timeout = setTimeout(() => { console.error('Endgames screenshot smoke timed out.'); app.exit(1); }, 60000);
  let code = 0;
  try {
    assert.ok(existsSync(fixturePath), 'The deterministic screenshot fixture is missing');
    clipboard.writeImage(nativeImage.createFromPath(fixturePath));
    assert.equal(existsSync(join(desktopTestDirectory(), 'endgames.sqlite3')), false);
    const packaged = process.argv.includes('--packaged');
    const entry = packaged
      ? pathToFileURL(join(resolve('release/win-unpacked/resources/app.asar'), 'electron/main.mjs')).href
      : '../electron/main.mjs';
    if (packaged) assert.ok(existsSync(resolve('release/win-unpacked/Annotated Games Explorer.exe')), 'Packaged Electron binary is missing');
    const created = once(app, 'browser-window-created');
    await import(entry);
    const [, window] = await created;
    await once(window.webContents, 'did-finish-load');
    const run = source => window.webContents.executeJavaScript(`(async () => {
      try { return await (${source}); } catch (error) { throw Error(error.stack); }
    })()`);
    await run(`(async () => {
      window.waitScreenshot = async condition => {
        const end = Date.now() + 30000;
        while (!await condition()) {
          if (Date.now() > end) throw Error('Screenshot recognition did not update: ' + document.querySelector('.endgames-workspace')?.textContent);
          await new Promise(resolve => setTimeout(resolve, 25));
        }
      };
      window.workspaceButton = label => [...document.querySelectorAll('.workspace-navigation button')].find(button => button.textContent === label);
      window.eg = () => document.querySelector('.endgames-workspace');
      window.egButton = label => Array.from(eg()?.querySelectorAll('button') ?? []).find(button => button.textContent === label || button.getAttribute('aria-label') === label);
      window.egInput = label => [...eg().querySelectorAll('label')].find(node => node.firstChild.textContent === label)?.querySelector('input, select, textarea');
      window.egSet = (label, value) => {
        const input = egInput(label);
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
        input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', {bubbles:true}));
      };
    })()`);
    assert.equal(await run('window.endgames.readClipboardImage().then(bytes => bytes?.byteLength > 1000)'), true);
    assert.equal(existsSync(join(desktopTestDirectory(), 'endgames.sqlite3')), false, 'Clipboard read must not create the Endgames database');
    await run(`(async () => {
      workspaceButton('Endgames').click();
      await waitScreenshot(() => eg()?.textContent.includes('No saved attempts'));
      egButton('New position').click();
      await waitScreenshot(() => egButton('Paste screenshot'));
      const beforeCancel = egInput('Position FEN').value;
      const canceled = new Promise(resolve => {
        const observer = new MutationObserver(() => {
          const cancel = egButton('Cancel');
          if (!cancel) return;
          observer.disconnect();
          cancel.click();
          resolve();
        });
        observer.observe(eg(), { childList: true, subtree: true });
      });
      egButton('Paste screenshot').click();
      await canceled;
      await waitScreenshot(() => egButton('Paste screenshot'));
      if (egInput('Position FEN').value !== beforeCancel || eg().querySelector('.endgame-screenshot-preview'))
        throw Error('Canceled scan changed the draft');
      egButton('Paste screenshot').click();
      await waitScreenshot(() => egInput('Position FEN')?.value === '${fixtureFen}' && !!eg().querySelector('.endgame-screenshot-preview'));
      if (!eg().textContent.includes('Check the pieces and board orientation, then select the side to move. A screenshot does not contain move history.'))
        throw Error('Screenshot instruction is missing');
      if (eg().querySelector('.endgame-board')?.dataset.fen !== '${fixtureFen}') throw Error('Board did not receive the detected FEN');
      if (egInput('Screenshot orientation')?.value !== 'white') throw Error('White-bottom suggestion was not selected');
      egSet('Screenshot orientation', 'black');
      await waitScreenshot(() => egInput('Position FEN')?.value === '${rotatedFen}' && egInput('Screenshot orientation')?.value === 'black');
      const beforeFlip = egInput('Position FEN').value;
      egButton('Flip board').click();
      await waitScreenshot(() => egInput('Position FEN').value === beforeFlip);
      const corrected = '7k/6Q1/6K1/8/8/8/8/8 b - - 0 1';
      egSet('Position FEN', corrected);
      await waitScreenshot(() => egInput('Position FEN')?.value === corrected && !egInput('Screenshot orientation'));
      if (!eg().querySelector('.endgame-screenshot-preview')) throw Error('Manual FEN edit removed the screenshot preview');
      egButton('Dismiss screenshot').click();
      await waitScreenshot(() => !eg().querySelector('.endgame-screenshot-preview'));
    })()`);
    if (samplePath) {
      const sample = nativeImage.createFromPath(resolve(samplePath));
      assert.ok(!sample.isEmpty(), 'Could not load the supplied sample');
      clipboard.writeImage(sample);
      const result = await run(`(async () => {
        egButton('Paste screenshot').click();
        await waitScreenshot(() => eg().querySelector('.endgame-screenshot-preview, [role="alert"]'));
        if (!eg().querySelector('.endgame-screenshot-preview'))
          throw Error(eg().querySelector('[role="alert"]')?.textContent || 'Sample did not produce a preview');
        const fen = egInput('Position FEN').value;
        egButton('Dismiss screenshot').click();
        return fen;
      })()`);
      console.log('Sample screenshot FEN:', result);
    }
    clipboard.clear();
    await run(`(async () => {
      const before = egInput('Position FEN').value;
      egButton('Paste screenshot').click();
      await waitScreenshot(() => eg().textContent.includes('No image found in the clipboard'));
      if (egInput('Position FEN').value !== before) throw Error('No-image scan changed the draft');
    })()`);
    clipboard.writeImage(nativeImage.createFromPath(fixturePath));
    await run(`(async () => {
      egButton('Paste screenshot').click();
      egButton('Reset board').click();
      await waitScreenshot(() => egInput('Position FEN')?.value === '8/8/8/8/8/8/8/8 w - - 0 1' && !eg().querySelector('.endgame-screenshot-preview'));
      await new Promise(resolve => setTimeout(resolve, 500));
      if (egInput('Position FEN').value !== '8/8/8/8/8/8/8/8 w - - 0 1') throw Error('Late screenshot result resurrected a reset draft');
      await waitScreenshot(() => !!egButton('Paste screenshot'));
      egButton('Paste screenshot').click();
      await waitScreenshot(() => egInput('Position FEN')?.value === '${fixtureFen}');
      const bytes = await window.endgames.readClipboardImage();
      const file = new File([bytes], 'fixture.png', { type: 'image/png' });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const textarea = egInput('Position FEN');
      textarea.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
      await waitScreenshot(() => egInput('Position FEN')?.value === '${fixtureFen}' && !!eg().querySelector('.endgame-screenshot-preview'));
      const textTransfer = new DataTransfer();
      textTransfer.setData('text/plain', '${fixtureFen}');
      textarea.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: textTransfer }));
      egSet('Position FEN', '${fixtureFen}');
      await waitScreenshot(() => egInput('Position FEN')?.value === '${fixtureFen}');
      egSet('Position FEN', '7k/6Q1/6K1/8/8/8/8/8 b - - 0 1');
      await waitScreenshot(() => egButton('Save for analysis') && !egButton('Save for analysis').disabled);
      egButton('Save for analysis').click();
      await waitScreenshot(() => eg().querySelector('[aria-label="Endgame analysis"]'));
      const page = await window.endgames.list({});
      const saved = await window.endgames.get({ id: page.rows[0].id });
      if (saved.initialFen !== '7k/6Q1/6K1/8/8/8/8/8 b - - 0 1' || saved.moves.length) throw Error('Screenshot draft did not persist through Save for analysis');
    })()`);
    assert.deepEqual(errors, [], 'Built Electron screenshot flow emitted renderer errors');
    console.log(`Endgames screenshot smoke passed${packaged ? ' from packaged ASAR' : ''}: local fixture recognition, orientation, manual edits, clipboard paste, cancellation, reset and persistence.`);
  } catch (error) {
    console.error(error);
    code = 1;
  } finally {
    clearTimeout(timeout);
    finishDesktopTest(app, code);
  }
}

void smoke();
