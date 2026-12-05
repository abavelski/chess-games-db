import { useEffect, useMemo, useRef, useState } from 'react';
import { Clipboard, RotateCcw } from 'lucide-react';
import { LichessFlipIcon } from './icons/LichessFlipIcon';
import { makePiece, parseFen } from 'chessops/fen';
import { parseSquare } from 'chessops/util';
import { COLORS, type Color } from 'chessops/types';
import type { Key } from '@lichess-org/chessground/types';
import { EndgameBoard, drawingHelp, endgamePieceDragType } from './EndgameBoard';
import { EndgameBoardLayout } from './EndgameBoardLayout';
import { EndgameColor, EndgameOpponentFields, colorName, emptyEndgameAnnotation } from './EndgameControls';
import { editEndgameBoard, EMPTY_ENDGAME_FEN, screenshotFen, validateEndgameFen } from './endgame-position.mjs';
import {
  clipboardImageBytesToBlob,
  flipPlacement,
  recognizeEndgameScreenshot,
  resolveOrientation,
  validateEndgameScreenshotImage,
  type BoardScanResult,
} from './endgame-screenshot';
import type { EndgameDraft, EndgameOpponent, EndgameShape } from './endgame-types';

const roles = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'] as const;
const palette = COLORS.flatMap(color => roles.map(role => ({
  piece: makePiece({ color, role }),
  color,
  role,
  label: colorName(color) + ' ' + role[0].toUpperCase() + role.slice(1),
})));

type ScreenshotState = {
  url: string;
  rawPlacement: string;
  orientation: Color;
  warning: string;
};

const screenshotWarning = (result: BoardScanResult, checked: ReturnType<typeof validateEndgameFen>) =>
  !result.reliable || !result.plausible || checked.kind !== 'valid'
    ? 'Some pieces may be incorrect. Check and correct the board.'
    : '';

function scanError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (message) return message.replace(/^Error:\s*/, '');
  return 'Could not recognize the screenshot. Try a clearer screenshot of a complete 2D board.';
}

export function EndgameSetup({ initial, active, busy, onStart, onDirty }: {
  initial: EndgameDraft; active: boolean; busy: boolean; onStart: (draft: EndgameDraft) => void; onDirty: () => void;
}) {
  const [fen, setFen] = useState(initial.initialFen);
  const [text, setText] = useState(fen);
  const [title, setTitle] = useState(initial.title);
  const [human, setHuman] = useState<Color | null>(initial.humanColor);
  const [followTurn, setFollowTurn] = useState(initial.initialFen === EMPTY_ENDGAME_FEN);
  const [orientation, setOrientation] = useState<Color>(initial.humanColor);
  const [opponent, setOpponent] = useState<EndgameOpponent>({ engine: initial.engine, rating: initial.rating });
  const [tool, setTool] = useState<string>('move');
  const [shapes, setShapes] = useState<EndgameShape[]>(initial.annotation?.shapes ?? []);
  const [notice, setNotice] = useState('');
  const [screenshot, setScreenshot] = useState<ScreenshotState | null>(null);
  const [screenshotOrientationEnabled, setScreenshotOrientationEnabled] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [cancelRequested, setCancelRequested] = useState(false);
  const [scanStatus, setScanStatus] = useState('');
  const [scanErrorText, setScanErrorText] = useState('');
  const board = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const activeRef = useRef(active);
  const busyRef = useRef(busy);
  const previewUrl = useRef<string | undefined>(undefined);
  const draft = useRef({ fen, turn: 'w' as 'w' | 'b' });
  const checked = useMemo(() => validateEndgameFen(text), [text]);
  const showError = checked.kind !== 'valid' && checked.issue !== 'king-count';
  const [, turn, rights, ep, half, full] = fen.split(' ');
  const turnValue: 'w' | 'b' = turn === 'b' ? 'b' : 'w';
  const humanColor = followTurn ? turnValue === 'b' ? 'black' : 'white' : human ?? 'white';
  activeRef.current = active;
  busyRef.current = busy;
  draft.current = { fen, turn: turnValue };

  useEffect(() => {
    // React Strict Mode can run cleanup and then set up this effect again.
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = undefined;
    };
  }, []);

  useEffect(() => {
    if (active && !busy) return;
    generation.current++;
    if (!active) {
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = undefined;
      setScreenshot(null);
      setScreenshotOrientationEnabled(false);
      setScanStatus('');
      setScanErrorText('');
    }
  }, [active, busy]);

  function invalidateDraft(hideScreenshotOrientation = false) {
    generation.current++;
    if (hideScreenshotOrientation) setScreenshotOrientationEnabled(false);
  }

  function replaceScreenshot(next: ScreenshotState) {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = next.url;
    setScreenshot(next);
  }

  function clearScreenshot() {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = undefined;
    setScreenshot(null);
    setScreenshotOrientationEnabled(false);
  }

  function edit(value: string, source: 'manual' | 'turn' | 'screenshot' = 'manual') {
    invalidateDraft(source === 'manual');
    onDirty();
    setFen(value);
    setText(value);
    setNotice('');
    setScanErrorText('');
  }

  function field(index: number, value: string) {
    const fields = fen.split(' ');
    fields[index] = value;
    if (index === 1) fields[3] = '-';
    edit(fields.join(' '), index === 1 ? 'turn' : 'manual');
  }

  function paste(value: string) {
    invalidateDraft(true);
    onDirty();
    setText(value);
    setNotice('');
    setScanErrorText('');
    const validated = validateEndgameFen(value);
    if (validated.kind === 'valid') setFen(validated.fen);
  }

  function move(from: Key, to: Key) {
    const piece = parseFen(fen.split(' ')[0]).unwrap().board.get(parseSquare(from)!);
    if (piece) edit(editEndgameBoard(fen, { [from]: null, [to]: makePiece(piece) }));
  }

  function draw(next: EndgameShape[]) {
    invalidateDraft();
    onDirty();
    setShapes(next);
  }

  function currentScan(id: number) {
    return mounted.current && activeRef.current && !busyRef.current && generation.current === id;
  }

  async function runScan(load: () => Blob | Promise<Blob | null>) {
    if (!activeRef.current || busyRef.current || inFlight.current) return;
    const id = ++generation.current;
    inFlight.current = true;
    setScanning(true);
    setCancelRequested(false);
    setScanErrorText('');
    setScanStatus('Recognizing position…');
    try {
      const image = await load();
      if (!currentScan(id)) return;
      if (!image) throw new Error('No image found in the clipboard. Copy a chessboard screenshot first.');
      await validateEndgameScreenshotImage(image);
      if (!currentScan(id)) return;
      const result = await recognizeEndgameScreenshot(image);
      if (!currentScan(id)) return;
      if (!result) throw new Error('No chessboard found. Try a clearer screenshot of a complete 2D board.');
      const suggestion = resolveOrientation(result.placement);
      const recognizedFen = screenshotFen(suggestion.placement, draft.current.turn);
      const recognizedCheck = validateEndgameFen(recognizedFen);
      const url = URL.createObjectURL(image);
      if (!currentScan(id)) {
        URL.revokeObjectURL(url);
        return;
      }
      setShapes([]);
      setTool('move');
      edit(recognizedFen, 'screenshot');
      setOrientation(suggestion.orientation);
      replaceScreenshot({
        url,
        rawPlacement: result.placement,
        orientation: suggestion.orientation,
        warning: screenshotWarning(result, recognizedCheck),
      });
      setScreenshotOrientationEnabled(true);
      setNotice('Screenshot recognized.');
      setScanStatus('');
    } catch (error) {
      if (currentScan(id)) setScanErrorText(scanError(error));
    } finally {
      inFlight.current = false;
      if (mounted.current) {
        setScanning(false);
        setCancelRequested(false);
        setScanStatus('');
      }
    }
  }

  function cancelScan() {
    if (!scanning || cancelRequested) return;
    generation.current++;
    setCancelRequested(true);
    setScanStatus('Canceling recognition…');
  }

  function changeScreenshotOrientation(next: Color) {
    if (!screenshot || !screenshotOrientationEnabled || scanning) return;
    const placement = next === 'black' ? flipPlacement(screenshot.rawPlacement) : screenshot.rawPlacement;
    const nextFen = screenshotFen(placement, draft.current.turn);
    const nextCheck = validateEndgameFen(nextFen);
    edit(nextFen, 'screenshot');
    setOrientation(next);
    setScreenshot(current => current ? { ...current, orientation: next, warning: nextCheck.kind !== 'valid'
      ? 'Some pieces may be incorrect. Check and correct the board.' : current.warning } : current);
    setNotice('Screenshot orientation applied.');
  }

  useEffect(() => {
    if (!active || busy) return;
    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data) return;
      const supported = new Set(['image/png', 'image/jpeg']);
      let image: File | null = null;
      for (const item of Array.from(data.items)) {
        if (supported.has(item.type.toLowerCase())) {
          image = item.getAsFile();
          if (image) break;
        }
      }
      if (!image) image = Array.from(data.files).find(file => supported.has(file.type.toLowerCase())) ?? null;
      if (!image) return;
      event.preventDefault();
      if (!inFlight.current) void runScan(() => image!);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [active, busy]);

  function resetBoard() {
    invalidateDraft(true);
    clearScreenshot();
    setShapes(initial.annotation?.shapes ?? []);
    setTool('move');
    setOrientation(initial.humanColor);
    edit(initial.initialFen);
  }

  return <EndgameBoardLayout label="Set up endgame"
    board={<EndgameBoard fen={fen} orientation={orientation} active={active && !busy} free shapes={shapes} onShapes={draw}
        boardRef={board} onDropPiece={(square, piece) => edit(editEndgameBoard(fen, { [square]: piece }))}
        onMove={tool === 'move' ? move : undefined} onPlace={tool !== 'move' ? square => edit(editEndgameBoard(fen, { [square]: tool === 'remove' ? null : tool })) : undefined} />}
    footer={<>
      <div className="endgame-actions">
        <button type="button" className="secondary-button" onClick={() => setOrientation(orientation === 'white' ? 'black' : 'white')}><LichessFlipIcon />Flip board</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => { draw([]); edit('8/8/8/8/8/8/8/8 ' + turnValue + ' - - ' + half + ' ' + full); }}>Clear board</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={resetBoard}><RotateCcw size={15} aria-hidden="true" />Reset board</button>
        <button type="button" className="secondary-button" disabled={busy || !shapes.length} onClick={() => draw([])}>Clear drawings</button>
      </div>
      <p className="endgame-help">{drawingHelp}</p>
    </>}>
    <div className="filters-panel endgame-fields endgame-side-panel">
      <label className="field"><span>Title</span><input maxLength={120} value={title} onChange={event => { invalidateDraft(); onDirty(); setTitle(event.target.value); }} disabled={busy} /></label>
      <div className="endgame-palette" role="group" aria-label="Piece palette">
        {palette.map(({ piece, color, role, label }) => <button type="button" className="secondary-button" key={piece} aria-label={label} aria-pressed={tool === piece}
          title={label} disabled={busy} draggable={!busy}
          onDragStart={event => { event.dataTransfer.setData(endgamePieceDragType, piece); event.dataTransfer.effectAllowed = 'copy'; }}
          onClick={event => {
            setTool(piece);
            if (event.detail === 0) requestAnimationFrame(() => board.current?.focus());
          }}>
          <span className="cg-wrap endgame-palette-preview" aria-hidden="true">
            <span className={'chess-piece-icon ' + role + ' ' + color} />
          </span>
        </button>)}
      </div>
      <div className="endgame-actions"><button type="button" className="secondary-button" aria-pressed={tool === 'move'} onClick={() => setTool('move')}>Move pieces</button>
        <button type="button" className="secondary-button" aria-pressed={tool === 'remove'} onClick={event => {
          setTool('remove');
          if (event.detail === 0) requestAnimationFrame(() => board.current?.focus());
        }}>Remove piece</button></div>
      <div className="endgame-fields-row">
        <EndgameColor label="Side to move" value={turnValue === 'b' ? 'black' : 'white'} onChange={color => field(1, color[0])} />
        <EndgameColor label="Play as" value={humanColor} onChange={color => { invalidateDraft(); onDirty(); setFollowTurn(false); setHuman(color); }} />
      </div>
      <details className="endgame-advanced"><summary className="secondary-button">Advanced FEN fields</summary><div className="endgame-fields-row">
        <label className="field"><span>Castling</span><input value={rights === '-' ? '' : rights} placeholder="KQkq" maxLength={4} onChange={event => field(2, event.target.value || '-')} /></label>
        <label className="field"><span>En passant</span><input value={ep === '-' ? '' : ep} placeholder="–" maxLength={2} onChange={event => field(3, event.target.value || '-')} /></label>
        <label className="field"><span>Halfmove</span><input value={half} inputMode="numeric" maxLength={4} onChange={event => field(4, event.target.value)} /></label>
        <label className="field"><span>Fullmove</span><input value={full} inputMode="numeric" maxLength={4} onChange={event => field(5, event.target.value)} /></label>
      </div></details>
      <label className="field"><span>Position FEN</span><textarea className="endgame-fen" value={text} rows={2} spellCheck={false} maxLength={256}
        aria-invalid={showError} onChange={event => paste(event.target.value)} disabled={busy} /></label>
      {showError && <p role="alert" className="notice error">{checked.error}</p>}
      {checked.kind === 'valid' && checked.outcome.reason && <p role="status">Finished position · {checked.outcome.reason}</p>}
      {screenshot && <section className="endgame-screenshot" aria-label="Screenshot recognition">
        <div className="endgame-screenshot-heading"><strong>Screenshot preview</strong>
          <button type="button" className="subtle-button" onClick={() => { invalidateDraft(); clearScreenshot(); setScanErrorText(''); }}>Dismiss screenshot</button>
        </div>
        <img className="endgame-screenshot-preview" src={screenshot.url} alt="Pasted chessboard screenshot" />
        {screenshotOrientationEnabled && <label className="field"><span>Screenshot orientation</span><select value={screenshot.orientation} disabled={busy || scanning}
          onChange={event => changeScreenshotOrientation(event.target.value as Color)}>
          <option value="white">White at bottom</option><option value="black">Black at bottom</option>
        </select></label>}
        <p className="endgame-help">Check the pieces and board orientation, then select the side to move. A screenshot does not contain move history.</p>
        {screenshot.warning && <p role="alert" className="notice error">{screenshot.warning}</p>}
      </section>}
      {scanErrorText && <p role="alert" className="notice error">{scanErrorText}</p>}
      <div className="endgame-fields-row"><EndgameOpponentFields value={opponent} disabled={busy} onChange={value => { invalidateDraft(); onDirty(); setOpponent(value); }} /></div>
      <div className="endgame-actions">
        <button type="button" className="secondary-button" disabled={busy || scanning} onClick={() => void runScan(async () => {
          const bytes = await window.endgames.readClipboardImage();
          return bytes ? clipboardImageBytesToBlob(bytes) : null;
        })}>{scanning ? (cancelRequested ? 'Canceling…' : 'Recognizing…') : 'Paste screenshot'}</button>
        {scanning && <button type="button" className="secondary-button" disabled={cancelRequested} onClick={cancelScan}>Cancel</button>}
        <button type="button" className="secondary-button" disabled={checked.kind !== 'valid'} onClick={() => {
          if (checked.kind === 'valid') void navigator.clipboard.writeText(checked.fen).then(() => setNotice('FEN copied.'), () => setNotice('Could not copy FEN.'));
        }}><Clipboard size={15} aria-hidden="true" />Copy FEN</button>
        <button type="button" className="primary-button" disabled={busy || checked.kind !== 'valid' || !title.trim()} onClick={() => {
          invalidateDraft();
          if (checked.kind === 'valid') onStart({ ...opponent, title, humanColor, initialFen: checked.fen, tags: initial.tags, annotation: { ...emptyEndgameAnnotation, shapes } });
        }}>{checked.kind === 'valid' && checked.outcome.reason ? 'Save for analysis' : 'Start practice'}</button>
      </div>
      {scanStatus && <p className="notice endgame-feedback" role="status" aria-live="polite">{scanStatus}</p>}
      {notice && <p className="notice endgame-feedback" role="status">{notice}</p>}
    </div>
  </EndgameBoardLayout>;
}
