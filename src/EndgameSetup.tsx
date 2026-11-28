import { useMemo, useRef, useState } from 'react';
import { Clipboard, RotateCcw } from 'lucide-react';
import { LichessFlipIcon } from './icons/LichessFlipIcon';
import { makePiece, parseFen } from 'chessops/fen';
import { parseSquare } from 'chessops/util';
import { COLORS, type Color } from 'chessops/types';
import type { Key } from '@lichess-org/chessground/types';
import { EndgameBoard, drawingHelp, endgamePieceDragType } from './EndgameBoard';
import { EndgameBoardLayout } from './EndgameBoardLayout';
import { EndgameColor, EndgameOpponentFields, colorName, emptyEndgameAnnotation } from './EndgameControls';
import { editEndgameBoard, EMPTY_ENDGAME_FEN, validateEndgameFen } from './endgame-position.mjs';
import type { EndgameDraft, EndgameOpponent, EndgameShape } from './endgame-types';

const roles = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'] as const;
const palette = COLORS.flatMap(color => roles.map(role => ({
  piece: makePiece({ color, role }),
  color,
  role,
  label: colorName(color) + ' ' + role[0].toUpperCase() + role.slice(1),
})));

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
  const board = useRef<HTMLDivElement>(null);
  const checked = useMemo(() => validateEndgameFen(text), [text]);
  const showError = checked.kind !== 'valid' && checked.issue !== 'king-count';
  const [, turn, rights, ep, half, full] = fen.split(' ');
  const humanColor = followTurn ? turn === 'b' ? 'black' : 'white' : human ?? 'white';

  function edit(value: string) { onDirty(); setFen(value); setText(value); setNotice(''); }
  function field(index: number, value: string) {
    const fields = fen.split(' ');
    fields[index] = value;
    if (index === 1) fields[3] = '-';
    edit(fields.join(' '));
  }
  function paste(value: string) {
    onDirty(); setText(value); setNotice('');
    const validated = validateEndgameFen(value);
    if (validated.kind === 'valid') setFen(validated.fen);
  }
  function move(from: Key, to: Key) {
    const piece = parseFen(fen.split(' ')[0]).unwrap().board.get(parseSquare(from)!);
    if (piece) edit(editEndgameBoard(fen, { [from]: null, [to]: makePiece(piece) }));
  }
  function draw(next: EndgameShape[]) { onDirty(); setShapes(next); }

  return <EndgameBoardLayout label="Set up endgame"
    board={<EndgameBoard fen={fen} orientation={orientation} active={active && !busy} free shapes={shapes} onShapes={draw}
        boardRef={board} onDropPiece={(square, piece) => edit(editEndgameBoard(fen, { [square]: piece }))}
        onMove={tool === 'move' ? move : undefined} onPlace={tool !== 'move' ? square => edit(editEndgameBoard(fen, { [square]: tool === 'remove' ? null : tool })) : undefined} />}
    footer={<>
      <div className="endgame-actions">
        <button type="button" className="secondary-button" onClick={() => setOrientation(orientation === 'white' ? 'black' : 'white')}><LichessFlipIcon />Flip board</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => { draw([]); edit('8/8/8/8/8/8/8/8 ' + turn + ' - - ' + half + ' ' + full); }}>Clear board</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => { draw(initial.annotation?.shapes ?? []); edit(initial.initialFen); }}><RotateCcw size={15} aria-hidden="true" />Reset board</button>
        <button type="button" className="secondary-button" disabled={busy || !shapes.length} onClick={() => draw([])}>Clear drawings</button>
      </div>
      <p className="endgame-help">{drawingHelp}</p>
    </>}>
    <div className="filters-panel endgame-fields endgame-side-panel">
      <label className="field"><span>Title</span><input maxLength={120} value={title} onChange={event => { onDirty(); setTitle(event.target.value); }} disabled={busy} /></label>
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
        <EndgameColor label="Side to move" value={turn === 'b' ? 'black' : 'white'} onChange={color => field(1, color[0])} />
        <EndgameColor label="Play as" value={humanColor} onChange={color => { onDirty(); setFollowTurn(false); setHuman(color); }} />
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
      <div className="endgame-fields-row"><EndgameOpponentFields value={opponent} disabled={busy} onChange={value => { onDirty(); setOpponent(value); }} /></div>
      <div className="endgame-actions">
        <button type="button" className="secondary-button" disabled={checked.kind !== 'valid'} onClick={() => {
          if (checked.kind === 'valid') void navigator.clipboard.writeText(checked.fen).then(() => setNotice('FEN copied.'), () => setNotice('Could not copy FEN.'));
        }}><Clipboard size={15} aria-hidden="true" />Copy FEN</button>
        <button type="button" className="primary-button" disabled={busy || checked.kind !== 'valid' || !title.trim()} onClick={() => {
          if (checked.kind === 'valid') onStart({ ...opponent, title, humanColor, initialFen: checked.fen, annotation: { ...emptyEndgameAnnotation, shapes } });
        }}>{checked.kind === 'valid' && checked.outcome.reason ? 'Save for analysis' : 'Start practice'}</button>
      </div>
      {notice && <p className="notice endgame-feedback" role="status">{notice}</p>}
    </div>
  </EndgameBoardLayout>;
}
